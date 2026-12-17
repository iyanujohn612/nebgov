/**
 * Mock replica of `contracts/liquidity/src/lib.rs` implementing constant-product
 * automated market maker (AMM) logic for two-asset pools.
 *
 * Uses the standard Uniswap V2 formula: `(x + dx) * (y - dy) = x * y` where dx/dy
 * are deposit/withdrawal amounts and fees are deducted from swap inputs.
 * LP tokens are minted/burned proportionally to liquidity shares.
 */

import { LedgerClock } from "../ledger";
import { LiquidityPool, LiquidityState, MockLedgerStore } from "./store";
import { MockContractError } from "./errors";

/** Error codes mirroring `contracts/liquidity/src/lib.rs::LiquidityError`. */
export const LiquidityContractError = {
  InvalidAmount: 1,
  InsufficientShares: 2,
  ImbalancedDeposit: 3,
  ArithmeticOverflow: 4,
  PoolNotFound: 5,
  InsufficientReserves: 6,
  SameOutcome: 7,
  BelowMinLiquidity: 8,
  AlreadyInitialized: 9,
  FeeTooHigh: 10,
  Unauthorized: 11,
} as const;

const MIN_LIQUIDITY = 1_000n;
const I128_MAX = (1n << 127n) - 1n;

function poolKey(outcomeA: number, outcomeB: number): string {
  return `${outcomeA}:${outcomeB}`;
}

function positionKey(provider: string, outcomeA: number, outcomeB: number): string {
  return `${provider}:${outcomeA}:${outcomeB}`;
}

function mustGetPool(store: MockLedgerStore, outcomeA: number, outcomeB: number): LiquidityPool {
  const key = poolKey(outcomeA, outcomeB);
  const pool = store.liquidity.pools.get(key);
  if (!pool) {
    throw new MockContractError(LiquidityContractError.PoolNotFound, `pool not found for (${outcomeA}, ${outcomeB})`);
  }
  return pool;
}

function validateAmount(amount: bigint): void {
  if (amount <= 0n) {
    throw new MockContractError(LiquidityContractError.InvalidAmount, "amount must be positive");
  }
}

function validateOutcomesDifferent(outcomeA: number, outcomeB: number): void {
  if (outcomeA === outcomeB) {
    throw new MockContractError(LiquidityContractError.SameOutcome, "input and output outcomes must differ");
  }
}

/** Compute the amount out for a given input, applying constant-product formula with fee. */
function getAmountOutInternal(
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  feeBps: number,
): bigint {
  if (reserveIn === 0n || reserveOut === 0n) {
    throw new MockContractError(LiquidityContractError.InsufficientReserves, "insufficient reserves");
  }

  const feeAmount = (amountIn * BigInt(feeBps)) / 10_000n;
  const amountInAfterFee = amountIn - feeAmount;
  const numerator = amountInAfterFee * reserveOut;
  const denominator = reserveIn + amountInAfterFee;

  return numerator / denominator;
}

export function getAmountOut(
  store: MockLedgerStore,
  outcomeIn: number,
  outcomeOut: number,
  amountIn: bigint,
): { amountOut: bigint; fee: bigint } {
  validateOutcomesDifferent(outcomeIn, outcomeOut);
  validateAmount(amountIn);

  const pool = mustGetPool(store, outcomeIn, outcomeOut);
  const feeAmount = (amountIn * BigInt(pool.feeBps)) / 10_000n;
  const amountOut = getAmountOutInternal(amountIn, pool.reserveA, pool.reserveB, pool.feeBps);

  return { amountOut, fee: feeAmount };
}

export function addLiquidity(
  store: MockLedgerStore,
  provider: string,
  outcomeA: number,
  outcomeB: number,
  amountA: bigint,
  amountB: bigint,
): bigint {
  validateAmount(amountA);
  validateAmount(amountB);

  const key = poolKey(outcomeA, outcomeB);
  let pool = store.liquidity.pools.get(key);

  if (!pool) {
    // Create new pool on first add_liquidity
    if (amountA < MIN_LIQUIDITY || amountB < MIN_LIQUIDITY) {
      throw new MockContractError(LiquidityContractError.BelowMinLiquidity, "initial liquidity below minimum");
    }
    const lpTokens = calculateLpTokensForInitial(amountA, amountB);
    pool = {
      reserveA: amountA,
      reserveB: amountB,
      totalLpSupply: lpTokens,
      feeBps: 25, // default fee
    };
    store.liquidity.pools.set(key, pool);

    // Record provider position
    const posKey = positionKey(provider, outcomeA, outcomeB);
    store.liquidity.positions.set(posKey, {
      provider,
      outcomeA,
      outcomeB,
      lpTokens,
    });

    return lpTokens;
  }

  // Validate deposit maintains reserve ratio
  const ratioA = (amountA * 10_000n) / pool.reserveA;
  const ratioB = (amountB * 10_000n) / pool.reserveB;
  if (ratioA > ratioB + 1n || ratioB > ratioA + 1n) {
    throw new MockContractError(LiquidityContractError.ImbalancedDeposit, "deposit does not maintain pool ratio");
  }

  // Calculate LP tokens: share of new liquidity
  const lpTokens = (amountA * pool.totalLpSupply) / pool.reserveA;

  pool.reserveA += amountA;
  pool.reserveB += amountB;
  pool.totalLpSupply += lpTokens;

  // Update or create provider position
  const posKey = positionKey(provider, outcomeA, outcomeB);
  const existing = store.liquidity.positions.get(posKey);
  if (existing) {
    existing.lpTokens += lpTokens;
  } else {
    store.liquidity.positions.set(posKey, {
      provider,
      outcomeA,
      outcomeB,
      lpTokens,
    });
  }

  return lpTokens;
}

export function removeLiquidity(
  store: MockLedgerStore,
  provider: string,
  outcomeA: number,
  outcomeB: number,
  lpTokens: bigint,
): { amountA: bigint; amountB: bigint } {
  validateAmount(lpTokens);

  const pool = mustGetPool(store, outcomeA, outcomeB);
  const posKey = positionKey(provider, outcomeA, outcomeB);
  const position = store.liquidity.positions.get(posKey);

  if (!position || position.lpTokens < lpTokens) {
    throw new MockContractError(LiquidityContractError.InsufficientShares, "insufficient LP tokens");
  }

  // Calculate amounts to withdraw
  const amountA = (lpTokens * pool.reserveA) / pool.totalLpSupply;
  const amountB = (lpTokens * pool.reserveB) / pool.totalLpSupply;

  if (amountA === 0n || amountB === 0n) {
    throw new MockContractError(LiquidityContractError.BelowMinLiquidity, "withdrawn liquidity below minimum");
  }

  pool.reserveA -= amountA;
  pool.reserveB -= amountB;
  pool.totalLpSupply -= lpTokens;

  position.lpTokens -= lpTokens;
  if (position.lpTokens === 0n) {
    store.liquidity.positions.delete(posKey);
  }

  return { amountA, amountB };
}

export function swap(
  store: MockLedgerStore,
  trader: string,
  outcomeIn: number,
  outcomeOut: number,
  amountIn: bigint,
): bigint {
  validateOutcomesDifferent(outcomeIn, outcomeOut);
  validateAmount(amountIn);

  const pool = mustGetPool(store, outcomeIn, outcomeOut);
  const amountOut = getAmountOutInternal(amountIn, pool.reserveA, pool.reserveB, pool.feeBps);

  if (amountOut === 0n) {
    throw new MockContractError(LiquidityContractError.InsufficientReserves, "swap yields zero tokens");
  }

  pool.reserveA += amountIn;
  pool.reserveB -= amountOut;

  return amountOut;
}

export function getLpPosition(
  store: MockLedgerStore,
  provider: string,
  outcomeA: number,
  outcomeB: number,
): bigint {
  const posKey = positionKey(provider, outcomeA, outcomeB);
  const position = store.liquidity.positions.get(posKey);
  return position?.lpTokens ?? 0n;
}

export function getPoolSafe(
  store: MockLedgerStore,
  outcomeA: number,
  outcomeB: number,
): LiquidityPool | null {
  const key = poolKey(outcomeA, outcomeB);
  return store.liquidity.pools.get(key) ?? null;
}

export function getPrice(store: MockLedgerStore, outcomeA: number, outcomeB: number): bigint {
  const pool = mustGetPool(store, outcomeA, outcomeB);
  if (pool.reserveA === 0n) {
    throw new MockContractError(LiquidityContractError.InsufficientReserves, "insufficient reserves for price");
  }
  return (pool.reserveB * 10_000n) / pool.reserveA;
}

function calculateLpTokensForInitial(amountA: bigint, amountB: bigint): bigint {
  // Geometric mean: sqrt(amountA * amountB)
  const product = amountA * amountB;
  // Simple integer square root approximation
  let x = product;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + product / x) / 2n;
  }
  return x;
}
