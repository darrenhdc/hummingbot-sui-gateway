import { Cetus } from '../../../src/connectors/cetus/cetus';
import { NETWORKS } from '../../../src/connectors/cetus/core/config';
import type { PoolSnapshot } from '../../../src/connectors/cetus/core/types';
import {
  alignDown,
  alignUp,
  planTicks,
  priceToTick,
  quotePosition,
} from '../../../src/connectors/cetus/clmm-routes/quotePosition';

const POOL = NETWORKS.mainnet.pools.usdcSui.objectId;
const Q64 = 1n << 64n;

const snapshot: PoolSnapshot = {
  objectId: POOL,
  version: '1',
  digest: 'd',
  initialSharedVersion: 1,
  type: '0x1eab::pool::Pool<0x2::sui::SUI, 0x2::sui::SUI>',
  coinTypeA: NETWORKS.mainnet.pools.usdcSui.coinTypeA,
  coinTypeB: NETWORKS.mainnet.pools.usdcSui.coinTypeB,
  tickSpacing: 60,
  feeRate: 2500,
  liquidity: 1_000_000_000n,
  currentTick: 0,
  currentSqrtPrice: Q64,
  rewardCoinTypes: [],
};

const mockCetus = (overrides: Partial<PoolSnapshot> = {}) => {
  const cetus = {
    network: 'mainnet',
    core: NETWORKS.mainnet,
    isPoolAllowed: jest.fn().mockReturnValue(true),
    getPoolSnapshot: jest.fn().mockResolvedValue({ ...snapshot, ...overrides }),
    sui: {
      getToken: jest.fn().mockImplementation(async (type: string) => ({ decimals: type.includes('usdc') ? 6 : 9 })),
    },
  };
  jest.spyOn(Cetus, 'getInstance').mockReturnValue(cetus as any);
  return cetus;
};

describe('priceToTick', () => {
  it('maps the decimal-adjusted parity price to tick 0', () => {
    expect(priceToTick(0.001, 6, 9)).toBe(0);
  });

  it('increases monotonically with price', () => {
    expect(priceToTick(0.002, 6, 9)).toBeGreaterThan(priceToTick(0.001, 6, 9));
    expect(priceToTick(0.0005, 6, 9)).toBeLessThan(0);
  });

  it('clamps to the supported tick range', () => {
    expect(priceToTick(1e9, 6, 9)).toBeLessThanOrEqual(443636);
    expect(priceToTick(1e-9, 6, 9)).toBeGreaterThanOrEqual(-443636);
  });

  it('rejects non-positive prices', () => {
    expect(() => priceToTick(0, 6, 9)).toThrow('Invalid price');
    expect(() => priceToTick(-1, 6, 9)).toThrow('Invalid price');
  });
});

describe('tick alignment', () => {
  it('aligns down and up to the spacing', () => {
    expect(alignDown(74261, 60)).toBe(74220);
    expect(alignUp(74261, 60)).toBe(74280);
  });

  it('plans a range onto aligned ticks', () => {
    expect(planTicks(0.0009, 0.0011, 6, 9, 60)).toEqual({
      lowerTick: alignDown(priceToTick(0.0009, 6, 9), 60),
      upperTick: alignUp(priceToTick(0.0011, 6, 9), 60),
    });
  });

  it('rejects an inverted range', () => {
    expect(() => planTicks(0.0011, 0.0009, 6, 9, 60)).toThrow('lowerPrice must map to a tick below upperPrice');
  });
});

describe('quotePosition', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('quotes an in-range position from the base amount', async () => {
    mockCetus();
    const quote = await quotePosition('mainnet', 0.0009, 0.0011, POOL, 0.01, undefined, 1);
    expect(quote.baseLimited).toBe(true);
    expect(quote.liquidity).toBeGreaterThan(0);
    expect(quote.baseTokenAmount).toBeGreaterThan(0);
    expect(quote.quoteTokenAmount).toBeGreaterThan(0);
    expect(quote.baseTokenAmountMax).toBeGreaterThanOrEqual(quote.baseTokenAmount);
    expect(quote.quoteTokenAmountMax).toBeGreaterThanOrEqual(quote.quoteTokenAmount);
  });

  it('returns a coin-A-only quote when the range is above the current price', async () => {
    mockCetus();
    // Range entirely above the current price (0.001): only coin A is deposited.
    const quote = await quotePosition('mainnet', 0.0011, 0.002, POOL, 0.01, undefined, 1);
    expect(quote.baseTokenAmount).toBeGreaterThan(0);
    expect(quote.quoteTokenAmount).toBe(0);
  });

  it('rejects a coin-A quote when the range is below the current price', async () => {
    mockCetus();
    // Range entirely below the current price: the position would be coin-B only, so a
    // coin-A-denominated quote is impossible.
    await expect(quotePosition('mainnet', 0.0005, 0.0009, POOL, 0.01, undefined, 1)).rejects.toThrow(
      'Cannot quote position at this price',
    );
  });

  it('rejects a quote with no amounts', async () => {
    mockCetus();
    await expect(quotePosition('mainnet', 0.0009, 0.0011, POOL, 0, 0, 1)).rejects.toThrow(
      'At least one of baseTokenAmount or quoteTokenAmount',
    );
  });

  it('rejects an inverted price range', async () => {
    mockCetus();
    await expect(quotePosition('mainnet', 0.0011, 0.0009, POOL, 0.01, undefined, 1)).rejects.toThrow(
      'lowerPrice must map to a tick below upperPrice',
    );
  });
});
