import {
  Contract,
  SorobanRpc,
  TransactionBuilder,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  GovernorConfig,
  GovernorSettings,
  GovernorSettingsValidationLimits,
  VoteSupport,
  VoteType,
  Proposal,
  ProposalState,
  ProposalVotes,
  CanProposeResult,
  VotingHistoryEntry,
  CommitVoteParams,
  CommitmentResult,
  CommitRevealStatus,
} from "../types";

import { GovernorError, GovernorErrorCode, parseGovernorError } from "../errors";
import { createRetry, hexToBytes32, type RetryFunction } from "../utils";
import { getRpcUrl, getNetworkPassphrase } from "../network";

// Import standalone functions for method delegation
import {
  propose as _propose,
  proposeWithSign as _proposeWithSign,
  simulateTargetInvocation as _simulateTargetInvocation,
  simulateProposal as _simulateProposal,
  estimateProposeResources as _estimateProposeResources,
  cancel as _cancel,
  cancelByGovernance as _cancelByGovernance,
  cancelByGovernanceWithSign as _cancelByGovernanceWithSign,
  waitForProposalState as _waitForProposalState,
  getProposal as _getProposal,
  getQueueTime as _getQueueTime,
  getQueuedOpIds as _getQueuedOpIds,
  getTimelockInfo as _getTimelockInfo,
  getProposalsBatch as _getProposalsBatch,
  getProposalExpiryLedger as _getProposalExpiryLedger,
  buildUpdateConfigProposal as _buildUpdateConfigProposal,
} from "./proposals";
import {
  estimateVoteGas as _estimateVoteGas,
  castVote as _castVote,
  castVoteWithSign as _castVoteWithSign,
  castVoteWithReason as _castVoteWithReason,
  castVoteWithReasonAndSign as _castVoteWithReasonAndSign,
  getProposalVotes as _getProposalVotes,
  hasVoted as _hasVoted,
  canPropose as _canPropose,
  getVotingHistory as _getVotingHistory,
  getVotesCastByAddress as _getVotesCastByAddress,
  getReceipt as _getReceipt,
  getVoteReason as _getVoteReason,
} from "./voting";
import {
  isPaused as _isPaused,
  proposalThreshold as _proposalThreshold,
  getSettings as _getSettings,
  getProposalState as _getProposalState,
  getQuorum as _getQuorum,
  isQuorumReached as _isQuorumReached,
  getLatestLedger as _getLatestLedger,
  proposalCount as _proposalCount,
  getProposalsSummaryBatch as _getProposalsSummaryBatch,
} from "./queries";
import {
  getProposalsForAddress as _getProposalsForAddress,
} from "./events";
import {
  generateCommitment as _generateCommitment,
  commitVote as _commitVote,
  revealVote as _revealVote,
  hasCommitted as _hasCommitted,
  getCommitDeadline as _getCommitDeadline,
  getRevealDeadline as _getRevealDeadline,
  getCommitRevealStatus as _getCommitRevealStatus,
} from "./commitReveal";

const DEFAULT_MAX_VOTING_DELAY = 1_209_600;
const DEFAULT_MIN_VOTING_PERIOD = 1;

export function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string") return BigInt(value);
  return 0n;
}

export function simulationCostValue(
  cost: unknown,
  ...keys: string[]
): bigint | undefined {
  if (!cost || typeof cost !== "object") return undefined;
  const record = cost as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return toBigInt(value);
  }
  return undefined;
}

export function scVecAddress(addrs: string[]): xdr.ScVal {
  return xdr.ScVal.scvVec(
    addrs.map((a) => nativeToScVal(a, { type: "address" })),
  );
}

export function scVecSymbol(syms: string[]): xdr.ScVal {
  return xdr.ScVal.scvVec(
    syms.map((s) => nativeToScVal(s.trim(), { type: "symbol" })),
  );
}

export function scVecBytes(blobs: (Buffer | Uint8Array)[]): xdr.ScVal {
  return xdr.ScVal.scvVec(
    blobs.map((b) => nativeToScVal(b, { type: "bytes" })),
  );
}

/**
 * GovernorClient — interact with a deployed NebGov governor contract.
 *
 * Reads and submissions go through `retry` (transient network errors only).
 * Submissions are simulated before broadcast, and every failure — simulation,
 * submission, on-chain failure, or confirmation timeout — surfaces as a typed
 * {@link GovernorError}.
 */
export class GovernorClient {
  readonly config: GovernorConfig;
  readonly server: SorobanRpc.Server;
  readonly contract: Contract;
  readonly networkPassphrase: string;
  readonly retry: RetryFunction;

  constructor(config: GovernorConfig) {
    this.config = config;
    const rpcUrl = getRpcUrl(config.network, config.rpcUrl);
    this.server = new SorobanRpc.Server(rpcUrl, { allowHttp: false });
    this.contract = new Contract(config.governorAddress);
    this.networkPassphrase = getNetworkPassphrase(config.network);
    this.retry = createRetry(config, {
      onRetry: (attempt, error) => {
        console.debug(`[GovernorClient] Retry attempt ${attempt} due to error:`, error);
      },
    });
  }

  isNetworkError(e: unknown): boolean {
    if (e instanceof Error) {
      const msg = e.message.toLowerCase();
      if (
        msg.includes("fetch") ||
        msg.includes("network") ||
        msg.includes("timeout") ||
        msg.includes("aborted") ||
        msg.includes("connection refused") ||
        msg.includes("econnrefused") ||
        msg.includes("500") ||
        msg.includes("502") ||
        msg.includes("503") ||
        msg.includes("504")
      ) {
        return true;
      }
    }
    return false;
  }

  isRetryableSubmissionError(e: unknown): boolean {
    // Typed errors (contract, simulation, failed or unconfirmed transaction) are
    // final: retrying would re-broadcast a transaction that already reached a verdict.
    if (e instanceof GovernorError) return false;
    return this.isNetworkError(e);
  }

  readAccount(sourceAccount?: string): string {
    return (
      sourceAccount ??
      this.config.simulationAccount ??
      this.config.governorAddress
    );
  }

  async pollForConfirmation(
    hash: string,
    retries = 10,
    delayMs = 2000,
  ): Promise<SorobanRpc.Api.GetSuccessfulTransactionResponse> {
    for (let i = 0; i < retries; i++) {
      await new Promise((r) => setTimeout(r, delayMs));
      const status = await this.server.getTransaction(hash);
      if (status.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
        return status as SorobanRpc.Api.GetSuccessfulTransactionResponse;
      }
      if (status.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
        throw new GovernorError(
          GovernorErrorCode.TransactionFailed,
          `Transaction failed: ${hash}`,
        );
      }
    }
    throw new GovernorError(
      GovernorErrorCode.TransactionTimeout,
      `Transaction not confirmed after ${retries} retries`,
    );
  }

  /**
   * Simulates a single contract call, rejects on a simulation error, then
   * assembles, signs, broadcasts, and waits for confirmation. Retries only
   * transient network failures.
   */
  private async simulateAndSubmit(
    signer: Keypair,
    fnName: string,
    ...args: xdr.ScVal[]
  ): Promise<void> {
    return this.retry(async () => {
      const account = await this.server.getAccount(signer.publicKey());
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(this.contract.call(fnName, ...args))
        .setTimeout(30)
        .build();

      const simResult = await this.server.simulateTransaction(tx);
      if (SorobanRpc.Api.isSimulationError(simResult)) {
        const errStr = (simResult as SorobanRpc.Api.SimulateTransactionErrorResponse).error ?? "";
        throw parseGovernorError(errStr);
      }

      const assembled = SorobanRpc.assembleTransaction(
        tx,
        simResult as SorobanRpc.Api.SimulateTransactionSuccessResponse,
      ).build();
      assembled.sign(signer);

      const result = await this.server.sendTransaction(assembled);
      if (result.status === "ERROR") {
        throw parseGovernorError((result as unknown as { error?: string }).error ?? "");
      }
      await this.pollForConfirmation(result.hash);
    }, (e) => this.isRetryableSubmissionError(e));
  }

  async execute(signer: Keypair, proposalId: bigint): Promise<void> {
    return this.simulateAndSubmit(signer, "execute", nativeToScVal(proposalId, { type: "u64" }));
  }

  async listProposals(from: number, count: number): Promise<Proposal[]> {
    const account = await this.server.getAccount(this.readAccount());

    const listTx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        this.contract.call(
          "get_proposal_list",
          nativeToScVal(from, { type: "u32" }),
          nativeToScVal(count, { type: "u32" }),
        ),
      )
      .setTimeout(30)
      .build();

    const listResult = await this.server.simulateTransaction(listTx);
    if (!SorobanRpc.Api.isSimulationError(listResult)) {
      const raw = (listResult as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
      return raw ? (scValToNative(raw) as Proposal[]) : [];
    }

    // Fallback: fetch proposal_count then individual proposals
    const countTx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.contract.call("proposal_count"))
      .setTimeout(30)
      .build();

    const countResult = await this.server.simulateTransaction(countTx);
    if (SorobanRpc.Api.isSimulationError(countResult)) return [];

    const countRaw = (countResult as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    const total = countRaw ? Number(scValToNative(countRaw)) : 0;

    const proposals: Proposal[] = [];
    for (let i = from + 1; i <= Math.min(from + count, total); i++) {
      const proposalTx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(
          this.contract.call("get_proposal", nativeToScVal(BigInt(i), { type: "u64" })),
        )
        .setTimeout(30)
        .build();

      const proposalResult = await this.server.simulateTransaction(proposalTx);
      if (SorobanRpc.Api.isSimulationError(proposalResult)) continue;

      const proposalRaw = (proposalResult as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
      if (proposalRaw) {
        proposals.push(scValToNative(proposalRaw) as Proposal);
      }
    }
    return proposals;
  }

  // ── Proposal methods ──────────────────────────────────────────────────────

  async propose(
    signer: Keypair,
    description: string,
    descriptionHashOrTargets: string | string[],
    metadataUriOrFnNames: string | string[],
    targetsOrCalldatas: string[] | (Buffer | Uint8Array)[],
    fnNamesArg?: string[],
    calldatasArg?: (Buffer | Uint8Array)[],
  ): Promise<bigint> {
    return _propose(this, signer, description, descriptionHashOrTargets, metadataUriOrFnNames, targetsOrCalldatas, fnNamesArg, calldatasArg);
  }

  async proposeWithSign(
    signerPublicKey: string,
    description: string,
    descriptionHash: string,
    metadataUri: string,
    targets: string[],
    fnNames: string[],
    calldatas: (Buffer | Uint8Array)[],
    signUnsignedXdr: (xdr: string) => Promise<string>,
  ): Promise<{ proposalId: bigint; txHash: string }> {
    return _proposeWithSign(this, signerPublicKey, description, descriptionHash, metadataUri, targets, fnNames, calldatas, signUnsignedXdr);
  }

  async simulateTargetInvocation(
    footprintSourceAccount: string,
    contractId: string,
    functionName: string,
    args: xdr.ScVal[],
  ): Promise<{ ok: boolean; error?: string; cpuInsns?: string; memBytes?: string }> {
    return _simulateTargetInvocation(this, footprintSourceAccount, contractId, functionName, args);
  }

  async estimateProposeResources(
    proposer: string,
    description: string,
    descriptionHash: string,
    metadataUri: string,
    targets: string[],
    fnNames: string[],
    calldatas: (Buffer | Uint8Array)[],
  ): Promise<{ ok: boolean; error?: string; cpuInsns?: string; memBytes?: string }> {
    return _estimateProposeResources(this, proposer, description, descriptionHash, metadataUri, targets, fnNames, calldatas);
  }

  async waitForProposalState(proposalId: bigint, targetState: ProposalState, opts?: { timeoutMs?: number; pollIntervalMs?: number }): Promise<void> {
    return _waitForProposalState(this, proposalId, targetState, opts);
  }

  async getProposal(proposalId: bigint): Promise<Proposal> {
    return _getProposal(this, proposalId);
  }

  async getProposalsBatch(proposalIds: bigint[], concurrency = 10): Promise<Array<{ id: bigint; proposal?: Proposal; error?: Error }>> {
    return _getProposalsBatch(this, proposalIds, concurrency);
  }

  async getProposalExpiryLedger(proposalId: bigint): Promise<number> {
    return _getProposalExpiryLedger(this, proposalId);
  }

  buildUpdateConfigProposal(
    newSettings: GovernorSettings,
    limits?: GovernorSettingsValidationLimits,
  ): { target: string; fnName: string; calldata: Uint8Array } {
    return _buildUpdateConfigProposal(this, newSettings, limits);
  }

  async queue(signer: Keypair, proposalId: bigint): Promise<void> {
    return this.simulateAndSubmit(signer, "queue", nativeToScVal(proposalId, { type: "u64" }));
  }

  // ── Voting methods ────────────────────────────────────────────────────────

  async estimateVoteGas(voter: string, proposalId: bigint, support: VoteSupport): Promise<{ ok: boolean; error?: string; cpuInsns?: string; memBytes?: string; estimatedFeeStroops?: string }> {
    return _estimateVoteGas(this, voter, proposalId, support);
  }

  async castVote(signer: Keypair, proposalId: bigint, support: VoteSupport): Promise<string> {
    return _castVote(this, signer, proposalId, support);
  }

  async castVoteWithSign(signerPublicKey: string, proposalId: bigint, support: VoteSupport, signUnsignedXdr: (xdr: string) => Promise<string>): Promise<void> {
    return _castVoteWithSign(this, signerPublicKey, proposalId, support, signUnsignedXdr);
  }

  async getProposalVotes(proposalId: bigint): Promise<ProposalVotes> {
    return _getProposalVotes(this, proposalId);
  }

  async hasVoted(proposalId: bigint, voter: string): Promise<boolean> {
    return _hasVoted(this, proposalId, voter);
  }

  async getReceipt(
    proposalId: bigint,
    voter: string,
  ): Promise<{ hasVoted: boolean; support: VoteSupport; weight: bigint; reason: string }> {
    return _getReceipt(this, proposalId, voter);
  }

  async canPropose(proposer: string): Promise<CanProposeResult> {
    return _canPropose(this, proposer);
  }

  async getVotingHistory(voter: string, opts?: { fromLedger?: number; limit?: number }): Promise<VotingHistoryEntry[]> {
    return _getVotingHistory(this, voter, opts);
  }

  async getVotesCastByAddress(voter: string, opts?: { fromLedger?: number; limit?: number }): Promise<VotingHistoryEntry[]> {
    return _getVotesCastByAddress(this, voter, opts);
  }

  // ── Commit-reveal voting methods (Issue #766) ───────────────────────────────

  generateCommitment(params: CommitVoteParams): CommitmentResult {
    return _generateCommitment(params);
  }

  async commitVote(signer: Keypair, proposalId: bigint, commitment: Buffer): Promise<string> {
    return _commitVote(this, signer, proposalId, commitment);
  }

  async revealVote(signer: Keypair, params: { proposalId: bigint; support: VoteSupport; weightSeed: bigint; salt: Buffer }): Promise<string> {
    return _revealVote(this, signer, params);
  }

  async hasCommitted(proposalId: bigint, voter: string): Promise<boolean> {
    return _hasCommitted(this, proposalId, voter);
  }

  async getCommitDeadline(proposalId: bigint): Promise<number> {
    return _getCommitDeadline(this, proposalId);
  }

  async getRevealDeadline(proposalId: bigint): Promise<number> {
    return _getRevealDeadline(this, proposalId);
  }

  async getCommitRevealStatus(proposalId: bigint): Promise<CommitRevealStatus> {
    return _getCommitRevealStatus(this, proposalId);
  }

  // ── Query methods ─────────────────────────────────────────────────────────

  async proposalThreshold(): Promise<bigint> {
    return _proposalThreshold(this);
  }

  /** Read whether governance actions are paused. */
  async isPaused(): Promise<boolean> {
    return _isPaused(this);
  }

  async getSettings(sourceAccount?: string): Promise<GovernorSettings> {
    return _getSettings(this, sourceAccount);
  }

  async getProposalState(proposalId: bigint): Promise<ProposalState> {
    return _getProposalState(this, proposalId);
  }

  async getQuorum(proposalId: bigint): Promise<bigint> {
    return _getQuorum(this, proposalId);
  }

  async isQuorumReached(proposalId: bigint): Promise<boolean> {
    return _isQuorumReached(this, proposalId);
  }

  async getLatestLedger(): Promise<number> {
    return _getLatestLedger(this);
  }

  async proposalCount(): Promise<bigint> {
    return _proposalCount(this);
  }

  async getProposalsSummaryBatch(proposalIds: bigint[], concurrency = 10): Promise<Array<{ id: bigint; state?: ProposalState; votes?: ProposalVotes; error?: Error }>> {
    return _getProposalsSummaryBatch(this, proposalIds, concurrency);
  }

  // ── Event methods ─────────────────────────────────────────────────────────

  async getProposalsForAddress(proposer: string, opts?: { fromLedger?: number; limit?: number }): Promise<Array<{ id: bigint; proposal: Proposal; state: ProposalState }>> {
    return _getProposalsForAddress(this, proposer, opts);
  }
}
