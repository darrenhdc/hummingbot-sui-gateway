/**
 * CLMM liquidity <-> coin amount math, expressed with exact bigint arithmetic.
 *
 * Formulas follow the standard concentrated-liquidity relations used by the Cetus CLMM
 * (identical to Uniswap V3):
 *
 *   amountA = L * (sqrtUpper - sqrtLower) / (sqrtLower * sqrtUpper)      (Q64.64 sqrt prices)
 *   amountB = L * (sqrtUpper - sqrtLower) / 2^64
 *
 * All operations are integer and rounding is explicit (floor or ceil), matching the on-chain
 * `clmm_pool::pool_math` behavior closely enough for min/max amounts used in position calls.
 */

import { tickIndexToSqrtPriceX64 } from './sqrt-price';

function divFloor(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('division by non-positive denominator');
  return numerator / denominator;
}

function divCeil(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('division by non-positive denominator');
  return (numerator + denominator - 1n) / denominator;
}

function divRound(numerator: bigint, denominator: bigint, roundUp: boolean): bigint {
  return roundUp ? divCeil(numerator, denominator) : divFloor(numerator, denominator);
}

/**
 * Coin amounts locked in a position with the given liquidity between two sqrt prices
 * (Q64.64), evaluated at `currentSqrtPrice`.
 */
export function getCoinAmountFromLiquidity(
  liquidity: bigint,
  currentSqrtPrice: bigint,
  lowerSqrtPrice: bigint,
  upperSqrtPrice: bigint,
  roundUp: boolean,
): { coinA: bigint; coinB: bigint } {
  if (liquidity < 0n) throw new Error('liquidity must be non-negative');
  if (lowerSqrtPrice >= upperSqrtPrice) throw new Error('lowerSqrtPrice must be below upperSqrtPrice');

  let coinA = 0n;
  let coinB = 0n;
  if (currentSqrtPrice < lowerSqrtPrice) {
    // Amounts in coin A only.
    coinA = divRound(
      liquidity * (upperSqrtPrice - lowerSqrtPrice) * (1n << 64n),
      lowerSqrtPrice * upperSqrtPrice,
      roundUp,
    );
  } else if (currentSqrtPrice < upperSqrtPrice) {
    coinA = divRound(
      liquidity * (upperSqrtPrice - currentSqrtPrice) * (1n << 64n),
      currentSqrtPrice * upperSqrtPrice,
      roundUp,
    );
    coinB = divRound(liquidity * (currentSqrtPrice - lowerSqrtPrice), 1n << 64n, roundUp);
  } else {
    coinB = divRound(liquidity * (upperSqrtPrice - lowerSqrtPrice), 1n << 64n, roundUp);
  }
  return { coinA, coinB };
}

/** Max liquidity supported by a coin A amount over a sqrt-price range. */
export function estimateLiquidityForCoinA(sqrtPriceA: bigint, sqrtPriceB: bigint, coinAmount: bigint): bigint {
  const lower = sqrtPriceA < sqrtPriceB ? sqrtPriceA : sqrtPriceB;
  const upper = sqrtPriceA < sqrtPriceB ? sqrtPriceB : sqrtPriceA;
  const denominator = upper - lower;
  if (coinAmount === 0n || denominator === 0n) return 0n;
  return divFloor(coinAmount * upper * lower, denominator * (1n << 64n));
}

/** Max liquidity supported by a coin B amount over a sqrt-price range. */
export function estimateLiquidityForCoinB(sqrtPriceA: bigint, sqrtPriceB: bigint, coinAmount: bigint): bigint {
  const lower = sqrtPriceA < sqrtPriceB ? sqrtPriceA : sqrtPriceB;
  const upper = sqrtPriceA < sqrtPriceB ? sqrtPriceB : sqrtPriceA;
  const delta = upper - lower;
  if (delta === 0n) return 0n;
  return (coinAmount << 64n) / delta;
}

export interface OneAmountEstimate {
  liquidity: bigint;
  coinA: bigint;
  coinB: bigint;
  /** Coin amounts padded by `slippage`, as max inputs for a fix-coin add-liquidity call. */
  tokenMaxA: bigint;
  tokenMaxB: bigint;
}

/**
 * Estimate liquidity and both coin amounts from a single-sided amount, mirroring the
 * `estLiquidityAndcoinAmountFromOneAmounts` semantics used by the Cetus reference client.
 */
export function estimateLiquidityAndCoinAmountsFromOneAmount(
  tickLower: number,
  tickUpper: number,
  coinAmount: bigint,
  fixAmountA: boolean,
  currentSqrtPrice: bigint,
  slippage: number,
): OneAmountEstimate {
  if (tickLower >= tickUpper) throw new Error('tickLower must be below tickUpper');
  if (slippage < 0) throw new Error('slippage must be non-negative');
  const lowerSqrtPrice = tickIndexToSqrtPriceX64(tickLower);
  const upperSqrtPrice = tickIndexToSqrtPriceX64(tickUpper);

  let liquidity: bigint;
  if (currentSqrtPrice < lowerSqrtPrice) {
    if (!fixAmountA) throw new Error('below-range liquidity cannot be estimated from coin B');
    liquidity = estimateLiquidityForCoinA(lowerSqrtPrice, upperSqrtPrice, coinAmount);
  } else if (currentSqrtPrice > upperSqrtPrice) {
    if (fixAmountA) throw new Error('above-range liquidity cannot be estimated from coin A');
    liquidity = estimateLiquidityForCoinB(upperSqrtPrice, lowerSqrtPrice, coinAmount);
  } else {
    liquidity = fixAmountA
      ? estimateLiquidityForCoinA(currentSqrtPrice, upperSqrtPrice, coinAmount)
      : estimateLiquidityForCoinB(currentSqrtPrice, lowerSqrtPrice, coinAmount);
  }

  const { coinA, coinB } = getCoinAmountFromLiquidity(
    liquidity,
    currentSqrtPrice,
    lowerSqrtPrice,
    upperSqrtPrice,
    true,
  );
  // Pad the required amounts by slippage to get the max inputs for a fix-coin call.
  const pad = (value: bigint): bigint => {
    const scaled = (value * BigInt(Math.round((1 + slippage) * 1_000_000))) / 1_000_000n;
    return scaled === value && slippage > 0 ? value + 1n : scaled;
  };
  return { liquidity, coinA, coinB, tokenMaxA: pad(coinA), tokenMaxB: pad(coinB) };
}
