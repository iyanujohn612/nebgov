import { SignalAnchorService, computeResultHash } from "../jobs/signal-anchor";
import pool from "../db/pool";
import { computeWeightedTally } from "../signaling/tally";
import { jobHealthTracker } from "../jobs/health-tracker";

jest.mock("../db/pool", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../cache", () => ({ invalidate: jest.fn() }));
jest.mock("../routes/signaling", () => ({ resultsCacheKey: (id: number) => `poll:${id}` }));
jest.mock("../signaling/tally", () => ({ computeWeightedTally: jest.fn() }));
jest.mock("../logger", () => ({ logger: { info: jest.fn(), error: jest.fn() } }));
jest.mock("../jobs/health-tracker", () => ({
  jobHealthTracker: { registerJob: jest.fn(), markJobStart: jest.fn(), markJobSuccess: jest.fn(), markJobError: jest.fn() },
}));
jest.mock("@stellar/stellar-sdk", () => {
  const prepared = { sign: jest.fn() };
  return {
    Contract: jest.fn().mockImplementation(() => ({ call: jest.fn() })),
    Keypair: { fromSecret: jest.fn(() => ({ publicKey: () => "GTEST" })) },
    Networks: { PUBLIC: "public", TESTNET: "testnet", FUTURENET: "futurenet" },
    BASE_FEE: "100",
    TransactionBuilder: jest.fn().mockImplementation(() => ({
      addOperation() { return this; }, setTimeout() { return this; }, build() { return {}; },
    })),
    nativeToScVal: jest.fn(),
    rpc: { Server: jest.fn().mockImplementation(() => ({
      getAccount: jest.fn().mockResolvedValue({}),
      prepareTransaction: jest.fn().mockResolvedValue(prepared),
      sendTransaction: jest.fn().mockResolvedValue({ status: "PENDING", hash: "tx-hash" }),
    })) },
  };
});

const query = pool.query as jest.Mock;
const tally = computeWeightedTally as jest.Mock;
const results = { choices: ["yes", "no"], totals: ["5", "2"], totalVotes: 2, totalWeight: "7" };
const poll = { id: 7, choices: ["yes", "no"], snapshot_ledger: 123, anchor_attempts: 0 };
const tick = (service: SignalAnchorService) => (service as any).tick() as Promise<void>;

describe("signal anchor job", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SIGNAL_ANCHOR_CONTRACT_ID = "contract";
    process.env.RELAYER_SECRET_KEY = "secret";
    process.env.SIGNAL_ANCHOR_ON_CHAIN = "true";
    tally.mockResolvedValue(results);
    query.mockReset().mockResolvedValueOnce({ rows: [poll] }).mockResolvedValue({ rows: [] });
  });

  afterEach(() => {
    delete process.env.SIGNAL_ANCHOR_CONTRACT_ID;
    delete process.env.RELAYER_SECRET_KEY;
    delete process.env.SIGNAL_ANCHOR_ON_CHAIN;
  });

  it("finalizes without submitting on chain when anchoring is disabled", async () => {
    process.env.SIGNAL_ANCHOR_ON_CHAIN = "false";
    await tick(new SignalAnchorService());
    expect(query.mock.calls[1][1]).toEqual([computeResultHash(7, results), null, 7]);
    expect(jobHealthTracker.markJobSuccess).toHaveBeenCalledWith("signal-anchor");
  });

  it("anchors a closed poll and records its transaction hash", async () => {
    await tick(new SignalAnchorService());
    expect(query.mock.calls[1][1]).toEqual([computeResultHash(7, results), "tx-hash", 7]);
    expect(jobHealthTracker.markJobStart).toHaveBeenCalledWith("signal-anchor");
    expect(jobHealthTracker.markJobSuccess).toHaveBeenCalledWith("signal-anchor");
  });

  it("only selects unfinalized, unanchored polls that are due", async () => {
    query.mockReset().mockResolvedValue({ rows: [] });
    await tick(new SignalAnchorService());
    expect(query.mock.calls[0][0]).toContain("finalized = FALSE AND anchored_tx_hash IS NULL");
    expect(query.mock.calls[0][0]).toContain("end_time <= NOW()");
    expect(tally).not.toHaveBeenCalled();
  });

  it("schedules backoff when submission cannot be configured", async () => {
    delete process.env.RELAYER_SECRET_KEY;
    await tick(new SignalAnchorService());
    expect(query.mock.calls[1][1]).toEqual([computeResultHash(7, results), 1, "30000", 7]);
    expect(query.mock.calls[1][0]).toContain("next_anchor_at");
  });

  it("records a job-level error when selecting polls fails", async () => {
    query.mockReset().mockRejectedValueOnce(new Error("database unavailable"));
    await tick(new SignalAnchorService());
    expect(jobHealthTracker.markJobError).toHaveBeenCalledWith("signal-anchor", "database unavailable");
    expect(jobHealthTracker.markJobSuccess).not.toHaveBeenCalled();
  });
});
