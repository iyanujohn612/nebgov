/**
 * Mock replica of `contracts/voting-rewards/src/lib.rs`.
 *
 * Simplified scope: epoch lifecycle, claims tracking, and pool accounting.
 * Merkle root verification and actual reward calculations are mocked —
 * only the structure and state transitions are tested.
 */
import { LedgerClock } from "../ledger";
import { VotingRewardsState } from "./store";
import { MockContractError } from "./errors";

export interface EpochInfo {
  epochId: bigint;
  startLedger: number;
  endLedger: number;
  merkleRoot: string | null;
  totalRewardAmount: bigint;
  publishedLedger: number | null;
}

export interface ClaimProof {
  claimant: string;
  amount: bigint;
  proof: string[];
}

function getCurrentEpochId(state: VotingRewardsState, currentLedger: number): bigint {
  if (state.currentEpochId === undefined) return 0n;
  let epochId = state.currentEpochId;
  while (true) {
    const nextStartLedger =
      state.epochs.get(epochId)?.endLedger ?? 0 + 1;
    if (nextStartLedger > currentLedger) break;
    epochId += 1n;
  }
  return epochId;
}

export const votingRewardsExecutor = {
  initialize(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): void {
    const [admin, rewardToken, epochDurationLedgers] = args as [
      string,
      string,
      number,
    ];

    if (state.admin !== undefined) {
      throw new MockContractError(1, "already initialized");
    }

    state.admin = admin;
    state.rewardToken = rewardToken;
    state.epochDurationLedgers = epochDurationLedgers;
    state.currentEpochId = 0n;
    state.availablePool = 0n;

    const epoch: EpochInfo = {
      epochId: 0n,
      startLedger: clock.sequence,
      endLedger: clock.sequence + epochDurationLedgers,
      merkleRoot: null,
      totalRewardAmount: 0n,
      publishedLedger: null,
    };
    state.epochs.set(0n, epoch);
  },

  start_next_epoch(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): bigint {
    if (!state.admin) {
      throw new MockContractError(1, "not initialized");
    }

    const currentEpochId = getCurrentEpochId(state, clock.sequence);
    const currentEpoch = state.epochs.get(currentEpochId);

    if (!currentEpoch || clock.sequence < currentEpoch.endLedger) {
      throw new MockContractError(1, "current epoch not ended");
    }

    const nextEpochId = currentEpochId + 1n;
    const nextEpoch: EpochInfo = {
      epochId: nextEpochId,
      startLedger: currentEpoch.endLedger + 1,
      endLedger: currentEpoch.endLedger + 1 + state.epochDurationLedgers,
      merkleRoot: null,
      totalRewardAmount: 0n,
      publishedLedger: null,
    };
    state.epochs.set(nextEpochId, nextEpoch);
    state.currentEpochId = nextEpochId;

    return nextEpochId;
  },

  publish_epoch_root(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): void {
    if (caller !== state.admin) {
      throw new MockContractError(1, "only admin can publish root");
    }

    const [epochId, merkleRoot, totalRewardAmount] = args as [
      bigint,
      string,
      bigint,
    ];

    const epoch = state.epochs.get(epochId);
    if (!epoch) {
      throw new MockContractError(1, "epoch not found");
    }

    if (epoch.merkleRoot !== null) {
      throw new MockContractError(1, "root already published");
    }

    if (totalRewardAmount > state.availablePool) {
      throw new MockContractError(1, "insufficient pool balance");
    }

    epoch.merkleRoot = merkleRoot;
    epoch.totalRewardAmount = totalRewardAmount;
    epoch.publishedLedger = clock.sequence;
    state.availablePool -= totalRewardAmount;
  },

  claim(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): bigint {
    const [epochId, claimant, amount, proof] = args as [
      bigint,
      string,
      bigint,
      string[],
    ];

    const epoch = state.epochs.get(epochId);
    if (!epoch) {
      throw new MockContractError(1, "epoch not found");
    }

    if (!epoch.merkleRoot) {
      throw new MockContractError(1, "root not published");
    }

    const claimKey = `${epochId}:${claimant}`;
    if (state.claims.has(claimKey)) {
      throw new MockContractError(1, "already claimed");
    }

    state.claims.set(claimKey, true);
    return amount;
  },

  fund_pool(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): void {
    const [funder, amount] = args as [string, bigint];

    if (amount <= 0n) {
      throw new MockContractError(1, "amount must be positive");
    }

    state.availablePool += amount;
  },

  sweep_epoch(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): bigint {
    if (caller !== state.admin) {
      throw new MockContractError(1, "only admin can sweep");
    }

    const [epochId] = args as [bigint];

    const epoch = state.epochs.get(epochId);
    if (!epoch) {
      throw new MockContractError(1, "epoch not found");
    }

    if (!epoch.publishedLedger) {
      throw new MockContractError(1, "root not published");
    }

    const unclaimedAmount = epoch.totalRewardAmount;
    state.availablePool += unclaimedAmount;

    return unclaimedAmount;
  },

  get_epoch(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): EpochInfo | null {
    const [epochId] = args as [bigint];
    return state.epochs.get(epochId) ?? null;
  },

  get_current_epoch_id(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): bigint {
    return state.currentEpochId ?? 0n;
  },

  get_admin(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): string {
    return state.admin ?? "";
  },

  has_claimed(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): boolean {
    const [epochId, claimant] = args as [bigint, string];
    return state.claims.has(`${epochId}:${claimant}`);
  },

  get_available_pool(
    state: VotingRewardsState,
    clock: LedgerClock,
    caller: string,
    args: unknown[],
  ): bigint {
    return state.availablePool;
  },
};
