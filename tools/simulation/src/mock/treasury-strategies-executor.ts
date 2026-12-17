/**
 * Mock replica of `contracts/treasury-strategies/src/lib.rs` implementing
 * governance-controlled yield strategy allocation.
 *
 * Integrates with strategy adapters (here, a simple fixed-APY mock) to allocate
 * idle treasury funds. Withdrawals proceed through a request → cooldown → claim
 * lifecycle to decouple execution from claiming.
 */

import { LedgerClock } from "../ledger";
import { TreasuryStrategy, TreasuryAllocation, TreasuryWithdrawal, MockLedgerStore } from "./store";
import { MockContractError } from "./errors";

/** Error codes mirroring `contracts/treasury-strategies/src/lib.rs::TreasuryStrategiesError`. */
export const TreasuryStrategiesContractError = {
  AlreadyInitialized: 1,
  NotAdmin: 2,
  NotTreasury: 3,
  StrategyNotFound: 4,
  NoActiveStrategy: 5,
  AllocationCapExceeded: 6,
  InsufficientAllocation: 7,
  WithdrawalNotFound: 8,
  WithdrawalAlreadyClaimed: 9,
  WithdrawalNotYetClaimable: 10,
  InvalidAmount: 11,
  InvalidBps: 12,
  NotInitialized: 13,
} as const;

const BPS_DENOMINATOR = 10_000n;
const FIXED_APY_BPS = 500n; // 5% annual yield in mock adapter

function validateAmount(amount: bigint): void {
  if (amount <= 0n) {
    throw new MockContractError(TreasuryStrategiesContractError.InvalidAmount, "amount must be positive");
  }
}

function validateBps(bps: number): void {
  if (bps < 0 || bps > 10_000) {
    throw new MockContractError(TreasuryStrategiesContractError.InvalidBps, "bps must be in range [0, 10000]");
  }
}

function mustGetStrategy(store: MockLedgerStore, strategyId: bigint): TreasuryStrategy {
  const key = `strategy:${strategyId}`;
  const strategy = store.treasuryStrategies.strategies.get(key);
  if (!strategy) {
    throw new MockContractError(TreasuryStrategiesContractError.StrategyNotFound, `strategy ${strategyId} not found`);
  }
  return strategy;
}

function mustGetWithdrawal(store: MockLedgerStore, withdrawalId: bigint): TreasuryWithdrawal {
  const key = `withdrawal:${withdrawalId}`;
  const withdrawal = store.treasuryStrategies.withdrawals.get(key);
  if (!withdrawal) {
    throw new MockContractError(
      TreasuryStrategiesContractError.WithdrawalNotFound,
      `withdrawal ${withdrawalId} not found`,
    );
  }
  return withdrawal;
}

export function deposit(
  store: MockLedgerStore,
  clock: LedgerClock,
  caller: string,
  token: string,
  amount: bigint,
): void {
  if (caller !== store.treasuryStrategies.treasury) {
    throw new MockContractError(TreasuryStrategiesContractError.NotTreasury, "only treasury may deposit");
  }

  validateAmount(amount);

  // Find an active strategy for this token
  let selectedStrategy: TreasuryStrategy | null = null;
  for (const strategy of store.treasuryStrategies.strategies.values()) {
    if (strategy.token === token && strategy.active) {
      selectedStrategy = strategy;
      break;
    }
  }

  if (!selectedStrategy) {
    throw new MockContractError(TreasuryStrategiesContractError.NoActiveStrategy, `no active strategy for ${token}`);
  }

  // Check allocation cap
  const tokenTotal = store.treasuryStrategies.tokenBalances.get(token) ?? 0n;
  const maxAllocation = (tokenTotal + amount) > 0n ? ((tokenTotal + amount) * BigInt(selectedStrategy.maxAllocationBps)) / BPS_DENOMINATOR : 0n;

  const allocKey = `alloc:${selectedStrategy.id}`;
  const existingAlloc = store.treasuryStrategies.allocations.get(allocKey);
  const currentAmount = existingAlloc?.amount ?? 0n;

  if (currentAmount + amount > maxAllocation) {
    throw new MockContractError(
      TreasuryStrategiesContractError.AllocationCapExceeded,
      `deposit would exceed allocation cap`,
    );
  }

  // Record allocation
  if (existingAlloc) {
    existingAlloc.amount += amount;
  } else {
    store.treasuryStrategies.allocations.set(allocKey, {
      strategyId: selectedStrategy.id,
      amount,
      depositedLedger: clock.currentLedger,
    });
  }

  // Update token balance (simulating the token transfer)
  store.treasuryStrategies.tokenBalances.set(token, tokenTotal + amount);
}

export function requestWithdrawal(
  store: MockLedgerStore,
  clock: LedgerClock,
  caller: string,
  strategyId: bigint,
  amount: bigint,
): bigint {
  if (caller !== store.treasuryStrategies.treasury) {
    throw new MockContractError(TreasuryStrategiesContractError.NotTreasury, "only treasury may request withdrawal");
  }

  validateAmount(amount);

  const strategy = mustGetStrategy(store, strategyId);

  // Check allocation exists and has sufficient balance
  const allocKey = `alloc:${strategyId}`;
  const alloc = store.treasuryStrategies.allocations.get(allocKey);

  if (!alloc || alloc.amount < amount) {
    throw new MockContractError(TreasuryStrategiesContractError.InsufficientAllocation, "insufficient allocation balance");
  }

  // Simulate yield accrual: add fixed APY to allocation
  const ledgersElapsed = clock.currentLedger - alloc.depositedLedger;
  const yield_ = (alloc.amount * FIXED_APY_BPS * BigInt(ledgersElapsed)) / (BPS_DENOMINATOR * 365_000n);
  alloc.amount += yield_;

  // Create withdrawal request
  const withdrawalId = store.treasuryStrategies.nextWithdrawalId;
  store.treasuryStrategies.nextWithdrawalId += 1n;

  const claimableLedger = clock.currentLedger + strategy.withdrawalCooldownLedgers;

  const withdrawalKey = `withdrawal:${withdrawalId}`;
  store.treasuryStrategies.withdrawals.set(withdrawalKey, {
    id: withdrawalId,
    strategyId,
    amount,
    requestedLedger: clock.currentLedger,
    claimableLedger,
    claimed: false,
  });

  // Deduct from allocation
  alloc.amount -= amount;

  return withdrawalId;
}

export function claimWithdrawal(
  store: MockLedgerStore,
  clock: LedgerClock,
  withdrawalId: bigint,
): void {
  const withdrawal = mustGetWithdrawal(store, withdrawalId);

  if (withdrawal.claimed) {
    throw new MockContractError(TreasuryStrategiesContractError.WithdrawalAlreadyClaimed, "withdrawal already claimed");
  }

  if (clock.currentLedger < withdrawal.claimableLedger) {
    throw new MockContractError(
      TreasuryStrategiesContractError.WithdrawalNotYetClaimable,
      `withdrawal not yet claimable until ledger ${withdrawal.claimableLedger}`,
    );
  }

  withdrawal.claimed = true;

  // Simulate token transfer back to treasury by decrementing the strategy's balance
  const strategy = mustGetStrategy(store, withdrawal.strategyId);
  const currentBalance = store.treasuryStrategies.tokenBalances.get(strategy.token) ?? 0n;
  if (currentBalance >= withdrawal.amount) {
    store.treasuryStrategies.tokenBalances.set(strategy.token, currentBalance - withdrawal.amount);
  }
}

export function registerStrategy(
  store: MockLedgerStore,
  caller: string,
  adapter: string,
  token: string,
  maxAllocationBps: number,
  withdrawalCooldownLedgers: number,
): bigint {
  if (caller !== store.treasuryStrategies.admin) {
    throw new MockContractError(TreasuryStrategiesContractError.NotAdmin, "only admin may register strategies");
  }

  validateBps(maxAllocationBps);

  const strategyId = store.treasuryStrategies.nextStrategyId;
  store.treasuryStrategies.nextStrategyId += 1n;

  const strategy: TreasuryStrategy = {
    id: strategyId,
    adapter,
    token,
    maxAllocationBps,
    withdrawalCooldownLedgers,
    active: true,
  };

  const key = `strategy:${strategyId}`;
  store.treasuryStrategies.strategies.set(key, strategy);

  return strategyId;
}

export function deactivateStrategy(store: MockLedgerStore, caller: string, strategyId: bigint): void {
  if (caller !== store.treasuryStrategies.admin) {
    throw new MockContractError(TreasuryStrategiesContractError.NotAdmin, "only admin may deactivate strategies");
  }

  const strategy = mustGetStrategy(store, strategyId);
  strategy.active = false;
}
