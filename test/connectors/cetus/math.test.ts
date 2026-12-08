import {
  estimateLiquidityAndCoinAmountsFromOneAmount,
  estimateLiquidityForCoinA,
  estimateLiquidityForCoinB,
  getCoinAmountFromLiquidity,
} from '../../../src/connectors/cetus/core/math/liquidity';
import {
  MAX_TICK_INDEX,
  MIN_TICK_INDEX,
  tickIndexToSqrtPriceX64,
  sqrtPriceX64ToTickIndex,
} from '../../../src/connectors/cetus/core/math/sqrt-price';
import {
  alignTickDown,
  alignTickUp,
  assertTickSpacing,
  tickToU32,
  u32ToTick,
} from '../../../src/connectors/cetus/core/math/tick';

const Q64 = 1n << 64n;

describe('cetus tick math', () => {
  it('aligns ticks down and up to the pool spacing', () => {
    expect(alignTickDown(74261, 60)).toBe(74220);
    expect(alignTickUp(74261, 60)).toBe(74280);
    expect(alignTickDown(-74261, 60)).toBe(-74280);
    expect(alignTickUp(-74261, 60)).toBe(-74220);
    // A tick of 0 must not collapse to -0.
    expect(Object.is(alignTickDown(0, 60), 0)).toBe(true);
  });

  it('rejects non-positive or fractional spacing', () => {
    expect(() => assertTickSpacing(0)).toThrow('Invalid tick spacing');
    expect(() => assertTickSpacing(-1)).toThrow('Invalid tick spacing');
    expect(() => assertTickSpacing(1.5)).toThrow('Invalid tick spacing');
  });

  it("encodes ticks as u32 two's complement and back", () => {
    expect(tickToU32(0)).toBe(0);
    expect(tickToU32(74261)).toBe(74261);
    expect(tickToU32(-1)).toBe(4294967295);
    expect(u32ToTick(4294967295)).toBe(-1);
    for (const tick of [-443636, -60, -1, 0, 1, 60, 443636]) {
      expect(u32ToTick(tickToU32(tick))).toBe(tick);
    }
  });

  it('rejects unsafe integers', () => {
    expect(() => tickToU32(1.5)).toThrow('safe integer');
  });
});

describe('cetus sqrt price math', () => {
  it('maps tick 0 to 2^64', () => {
    expect(tickIndexToSqrtPriceX64(0)).toBe(Q64);
  });

  it('maps a positive tick to the published constant', () => {
    // sqrt(1.0001) * 2^64, matching the Cetus tick-math table.
    expect(tickIndexToSqrtPriceX64(1)).toBe(18447666387855959850n);
    // Negative ticks mirror the positive path.
    expect(tickIndexToSqrtPriceX64(-1)).toBe(18445821805675392311n);
  });

  it('round-trips tick -> sqrt price -> tick across the range', () => {
    for (const tick of [MIN_TICK_INDEX, -100000, -1000, -60, -1, 0, 1, 60, 1000, 74261, 100000, MAX_TICK_INDEX]) {
      const sqrtPrice = tickIndexToSqrtPriceX64(tick);
      expect(sqrtPriceX64ToTickIndex(sqrtPrice)).toBe(tick);
    }
  });

  it('rejects ticks outside the supported range', () => {
    expect(() => tickIndexToSqrtPriceX64(MAX_TICK_INDEX + 1)).toThrow('out of range');
    expect(() => tickIndexToSqrtPriceX64(MIN_TICK_INDEX - 1)).toThrow('out of range');
    expect(() => tickIndexToSqrtPriceX64(1.5)).toThrow('integer');
  });

  it('rejects sqrt prices outside the supported range', () => {
    expect(() => sqrtPriceX64ToTickIndex(0n)).toThrow('outside the supported range');
    expect(() => sqrtPriceX64ToTickIndex(1n << 200n)).toThrow('outside the supported range');
  });
});

describe('cetus liquidity math', () => {
  const lower = tickIndexToSqrtPriceX64(-60);
  const upper = tickIndexToSqrtPriceX64(60);
  const liquidity = 1_000_000n;

  it('prices a range position below the current price as coin A only', () => {
    const { coinA, coinB } = getCoinAmountFromLiquidity(liquidity, lower - 1n, lower, upper, false);
    expect(coinA).toBeGreaterThan(0n);
    expect(coinB).toBe(0n);
  });

  it('prices a range position above the current price as coin B only', () => {
    const { coinA, coinB } = getCoinAmountFromLiquidity(liquidity, upper + 1n, lower, upper, false);
    expect(coinA).toBe(0n);
    expect(coinB).toBeGreaterThan(0n);
  });

  it('prices an in-range position as both coins', () => {
    const { coinA, coinB } = getCoinAmountFromLiquidity(liquidity, Q64, lower, upper, true);
    expect(coinA).toBeGreaterThan(0n);
    expect(coinB).toBeGreaterThan(0n);
  });

  it('rounds up and down on request', () => {
    const down = getCoinAmountFromLiquidity(liquidity, Q64, lower, upper, false);
    const up = getCoinAmountFromLiquidity(liquidity, Q64, lower, upper, true);
    expect(up.coinA).toBeGreaterThanOrEqual(down.coinA);
    expect(up.coinB).toBeGreaterThanOrEqual(down.coinB);
  });

  it('rejects invalid inputs', () => {
    expect(() => getCoinAmountFromLiquidity(-1n, Q64, lower, upper, false)).toThrow('non-negative');
    expect(() => getCoinAmountFromLiquidity(1n, Q64, upper, lower, false)).toThrow('below upperSqrtPrice');
  });

  it('estimates liquidity from either coin side', () => {
    expect(estimateLiquidityForCoinA(lower, upper, 1_000_000n)).toBeGreaterThan(0n);
    expect(estimateLiquidityForCoinB(lower, upper, 1_000_000n)).toBeGreaterThan(0n);
    expect(estimateLiquidityForCoinA(lower, lower, 1_000_000n)).toBe(0n);
    expect(estimateLiquidityForCoinB(lower, lower, 1_000_000n)).toBe(0n);
    expect(estimateLiquidityForCoinA(lower, upper, 0n)).toBe(0n);
  });

  it('estimates both amounts from one side in range', () => {
    const estimate = estimateLiquidityAndCoinAmountsFromOneAmount(-60, 60, 1_000_000n, true, Q64, 0.01);
    expect(estimate.liquidity).toBeGreaterThan(0n);
    expect(estimate.coinA).toBeGreaterThan(0n);
    expect(estimate.coinB).toBeGreaterThan(0n);
    expect(estimate.tokenMaxA).toBeGreaterThan(estimate.coinA);
    expect(estimate.tokenMaxB).toBeGreaterThan(estimate.coinB);
  });

  it('handles one-sided ranges', () => {
    const below = estimateLiquidityAndCoinAmountsFromOneAmount(-60, 60, 1_000_000n, true, lower - 1n, 0);
    expect(below.coinB).toBe(0n);
    const above = estimateLiquidityAndCoinAmountsFromOneAmount(-60, 60, 1_000_000n, false, upper + 1n, 0);
    expect(above.coinA).toBe(0n);
  });

  it('rejects impossible one-sided requests', () => {
    expect(() => estimateLiquidityAndCoinAmountsFromOneAmount(-60, 60, 1n, false, lower - 1n, 0)).toThrow(
      'below-range liquidity cannot be estimated from coin B',
    );
    expect(() => estimateLiquidityAndCoinAmountsFromOneAmount(-60, 60, 1n, true, upper + 1n, 0)).toThrow(
      'above-range liquidity cannot be estimated from coin A',
    );
    expect(() => estimateLiquidityAndCoinAmountsFromOneAmount(60, -60, 1n, true, Q64, 0)).toThrow(
      'tickLower must be below',
    );
    expect(() => estimateLiquidityAndCoinAmountsFromOneAmount(-60, 60, 1n, true, Q64, -1)).toThrow('non-negative');
  });
});
