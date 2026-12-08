import { Cetus } from '../../../src/connectors/cetus/cetus';
import { NETWORKS } from '../../../src/connectors/cetus/core/config';
import type { OwnedPosition, PoolSnapshot } from '../../../src/connectors/cetus/core/types';
import { getPoolInfo, poolPrice, sqrtPriceToPrice } from '../../../src/connectors/cetus/clmm-routes/poolInfo';
import { getPositionInfo, toPositionInfo } from '../../../src/connectors/cetus/clmm-routes/positionInfo';
import { getPositionsOwned } from '../../../src/connectors/cetus/clmm-routes/positionsOwned';
import { HttpError } from '../../../src/services/error-handler';

const POOL = NETWORKS.mainnet.pools.usdcSui.objectId;
const USDC = NETWORKS.mainnet.pools.usdcSui.coinTypeA;
const SUI = NETWORKS.mainnet.pools.usdcSui.coinTypeB;
const Q64 = 1n << 64n;

const snapshot: PoolSnapshot = {
  objectId: POOL,
  version: '1',
  digest: 'd',
  initialSharedVersion: 1,
  type: '0x1eab::pool::Pool<0x2::sui::SUI, 0x2::sui::SUI>',
  coinTypeA: USDC,
  coinTypeB: SUI,
  tickSpacing: 60,
  feeRate: 2500,
  liquidity: 1_000_000_000n,
  currentTick: 0,
  currentSqrtPrice: Q64,
  rewardCoinTypes: [],
};

const position = (overrides: Record<string, unknown> = {}): OwnedPosition => ({
  objectId: '0xpos',
  version: '2',
  digest: 'pos-digest',
  type: '0x1eab::position::Position<0x2::sui::SUI, 0x2::sui::SUI>',
  fields: {
    pool: POOL,
    tick_lower_index: { bits: String(BigInt.asUintN(32, BigInt(-60))) },
    tick_upper_index: { bits: '60' },
    liquidity: '1000000',
    fee_owned_a: { bits: '10' },
    fee_owned_b: '20',
    ...overrides,
  },
});

const fastify = {
  httpErrors: {
    badRequest: (message: string) => new HttpError(400, message),
    internalServerError: (message: string) => new HttpError(500, message),
    notFound: (message: string) => new HttpError(404, message),
  },
} as any;

const mockCetus = (
  overrides: { snapshot?: Partial<PoolSnapshot>; position?: OwnedPosition; allowed?: boolean } = {},
) => {
  const cetus = {
    network: 'mainnet',
    core: NETWORKS.mainnet,
    isPoolAllowed: jest.fn().mockReturnValue(overrides.allowed ?? true),
    getPoolSnapshot: jest.fn().mockResolvedValue({ ...snapshot, ...(overrides.snapshot ?? {}) }),
    getPosition: jest.fn().mockResolvedValue(overrides.position ?? position()),
    getPositionsOwned: jest.fn().mockResolvedValue([]),
    sui: { getToken: jest.fn().mockImplementation(async (type: string) => ({ decimals: type === USDC ? 6 : 9 })) },
  };
  jest.spyOn(Cetus, 'getInstance').mockReturnValue(cetus as any);
  return cetus;
};

describe('sqrtPriceToPrice / poolPrice', () => {
  it('converts Q64.64 sqrt price into a decimal-adjusted price', () => {
    expect(sqrtPriceToPrice(Q64, 6, 9)).toBeCloseTo(0.001, 12);
    expect(sqrtPriceToPrice(2n * Q64, 6, 9)).toBeCloseTo(0.004, 12);
  });

  it('reads the price off a pool snapshot', () => {
    expect(poolPrice(snapshot, 6, 9)).toBeCloseTo(0.001, 12);
  });
});

describe('getPoolInfo', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('maps a pool snapshot to the shared PoolInfo shape', async () => {
    mockCetus();
    const info = await getPoolInfo(fastify, 'mainnet', POOL);
    expect(info).toMatchObject({
      address: POOL,
      baseTokenAddress: USDC,
      quoteTokenAddress: SUI,
      feePct: 0.25,
      activeBinId: 0,
    });
    expect(info.price).toBeCloseTo(0.001, 12);
    expect(Number(info.baseTokenAmount)).toBeGreaterThan(0);
    expect(Number(info.quoteTokenAmount)).toBeGreaterThan(0);
  });

  it('requires a pool address', async () => {
    await expect(getPoolInfo(fastify, 'mainnet', '')).rejects.toThrow('Pool address is required');
  });
});

describe('toPositionInfo / getPositionInfo', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('converts raw position fields into PositionInfo', async () => {
    const info = await toPositionInfo(position(), snapshot, 6, 9);
    expect(info.address).toBe('0xpos');
    expect(info.poolAddress).toBe(POOL);
    expect(info.lowerBinId).toBe(-60);
    expect(info.upperBinId).toBe(60);
    expect(Number(info.baseTokenAmount)).toBeGreaterThan(0);
    expect(Number(info.quoteTokenAmount)).toBeGreaterThan(0);
    expect(Number(info.baseFeeAmount)).toBeCloseTo(0.00001, 12);
    expect(Number(info.quoteFeeAmount)).toBeCloseTo(0.00000002, 12);
    expect(info.lowerPrice).toBeLessThan(info.upperPrice);
  });

  it('accepts ticks already encoded as plain numbers', async () => {
    const info = await toPositionInfo(
      position({ tick_lower_index: String(BigInt.asUintN(32, BigInt(-60))), tick_upper_index: '60' }),
      snapshot,
      6,
      9,
    );
    expect(info.lowerBinId).toBe(-60);
    expect(info.upperBinId).toBe(60);
  });

  it('accepts legacy tick fields without bits', async () => {
    const info = await toPositionInfo(
      position({
        tick_lower_index: undefined,
        tick_upper_index: undefined,
        tick_lower: { bits: String(BigInt.asUintN(32, BigInt(-60))) },
        tick_upper: { bits: '60' },
      }),
      snapshot,
      6,
      9,
    );
    expect(info.lowerBinId).toBe(-60);
    expect(info.upperBinId).toBe(60);
  });

  it('reads a position from the chain', async () => {
    mockCetus();
    const info = await getPositionInfo(fastify, 'mainnet', '0xpos');
    expect(info.address).toBe('0xpos');
    expect(info.poolAddress).toBe(POOL);
  });

  it('requires a position address', async () => {
    await expect(getPositionInfo(fastify, 'mainnet', '')).rejects.toThrow('Position address is required');
  });

  it('rejects a position without a pool reference', async () => {
    mockCetus({ position: position({ pool: undefined }) });
    await expect(getPositionInfo(fastify, 'mainnet', '0xpos')).rejects.toThrow('has no pool reference');
  });
});

describe('getPositionsOwned', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('returns every position the wallet owns', async () => {
    const cetus = mockCetus();
    cetus.getPositionsOwned.mockResolvedValue([position()]);
    const infos = await getPositionsOwned(fastify, 'mainnet', '0xowner');
    expect(infos).toHaveLength(1);
    expect(infos[0].address).toBe('0xpos');
  });

  it('skips positions whose pool is not whitelisted', async () => {
    const cetus = mockCetus();
    const other: OwnedPosition = {
      ...position(),
      objectId: '0xother',
      fields: { ...(position().fields as any), pool: '0xnotwhitelisted' },
    };
    cetus.getPositionsOwned.mockResolvedValue([position(), other]);
    cetus.getPosition.mockImplementation(async (id: string) => (id === '0xother' ? other : position()));
    cetus.isPoolAllowed.mockImplementation((pool: string) => !pool.includes('notwhitelisted'));
    const infos = await getPositionsOwned(fastify, 'mainnet', '0xowner');
    expect(infos).toHaveLength(1);
    expect(infos[0].address).toBe('0xpos');
  });

  it('rethrows HTTP errors unchanged', async () => {
    const cetus = mockCetus();
    cetus.getPositionsOwned.mockRejectedValue(new HttpError(418, 'teapot'));
    await expect(getPositionsOwned(fastify, 'mainnet', '0xowner')).rejects.toThrow('teapot');
  });

  it('wraps unknown failures as a bad request', async () => {
    const cetus = mockCetus();
    cetus.getPositionsOwned.mockRejectedValue(new Error('bad address'));
    await expect(getPositionsOwned(fastify, 'mainnet', '0xowner')).rejects.toThrow('Invalid wallet address');
  });
});
