import { Transaction } from '@mysten/sui/transactions';

import { Cetus } from '../../../src/connectors/cetus/cetus';
import * as cetusRoutes from '../../../src/connectors/cetus/clmm-routes';
import { addLiquidity } from '../../../src/connectors/cetus/clmm-routes/addLiquidity';
import { closePosition } from '../../../src/connectors/cetus/clmm-routes/closePosition';
import { collectFees } from '../../../src/connectors/cetus/clmm-routes/collectFees';
import { computeAmountLimit, executeSwap } from '../../../src/connectors/cetus/clmm-routes/executeSwap';
import { openPosition } from '../../../src/connectors/cetus/clmm-routes/openPosition';
import { getSwapQuote } from '../../../src/connectors/cetus/clmm-routes/quoteSwap';
import { removeLiquidity } from '../../../src/connectors/cetus/clmm-routes/removeLiquidity';
import { NETWORKS } from '../../../src/connectors/cetus/core/config';
import type { OwnedPosition, PoolSnapshot } from '../../../src/connectors/cetus/core/types';
import { ConfigManagerV2 } from '../../../src/services/config-manager-v2';

const POOL = NETWORKS.mainnet.pools.usdcSui.objectId;
const USDC = NETWORKS.mainnet.pools.usdcSui.coinTypeA;
const SUI = NETWORKS.mainnet.pools.usdcSui.coinTypeB;
const OWNER = '0x1111111111111111111111111111111111111111111111111111111111111111';
const Q64 = 1n << 64n;

const snapshot: PoolSnapshot = {
  objectId: POOL,
  version: '1',
  digest: '1'.repeat(32),
  initialSharedVersion: 373623018,
  type: '0x1eab::pool::Pool<0x2::sui::SUI, 0x2::sui::SUI>',
  coinTypeA: USDC,
  coinTypeB: SUI,
  tickSpacing: 60,
  feeRate: 2500,
  liquidity: 1_000_000_000n,
  currentTick: 0,
  currentSqrtPrice: Q64,
  rewardCoinTypes: ['0x000000000000000000000000000000000000000000000000000000000000000c::coin::C'],
};

const position = (overrides: Record<string, unknown> = {}): OwnedPosition => ({
  objectId: '0x' + '5'.repeat(64),
  version: '2',
  digest: '2'.repeat(32),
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

const makeCetus = () => {
  const graphql = {
    query: jest.fn().mockImplementation(async ({ query }: any) => {
      if (query.includes('SharedRef')) {
        return {
          data: {
            object: { address: '0x' + '3'.repeat(64), owner: { __typename: 'Shared', initialSharedVersion: 1574190 } },
          },
        };
      }
      if (query.includes('Coins')) {
        return {
          data: {
            objects: {
              nodes: [
                {
                  address: '0x' + '4'.repeat(64),
                  version: 3,
                  digest: '3'.repeat(32),
                  asMoveObject: { contents: { json: { balance: '10000000' } } },
                },
              ],
            },
          },
        };
      }
      return { data: {} };
    }),
  };

  const sui = {
    graphql,
    getToken: jest.fn().mockImplementation(async (addressOrSymbol: string) => {
      const needle = addressOrSymbol.toLowerCase();
      if (needle === 'usdc' || needle === USDC.toLowerCase()) return { address: USDC, decimals: 6 };
      if (needle === 'sui' || needle === SUI.toLowerCase()) return { address: SUI, decimals: 9 };
      return null;
    }),
    sendAndConfirmTransactionForWallet: jest.fn().mockResolvedValue({ signature: '0xdigest', fee: 0.001 }),
    simulateTransaction: jest.fn(),
    getTransaction: jest.fn(),
  };

  const cetus = {
    network: 'mainnet',
    core: NETWORKS.mainnet,
    sui,
    isPoolAllowed: jest.fn().mockReturnValue(true),
    getPoolSnapshot: jest.fn().mockResolvedValue(snapshot),
    getPosition: jest.fn().mockResolvedValue(position()),
  };
  jest.spyOn(Cetus, 'getInstance').mockReturnValue(cetus as any);
  return cetus as any;
};

const moveCallTargets = (tx: Transaction) =>
  ((tx.getData() as any).commands as any[])
    .map((command) => command.MoveCall ?? command)
    .filter((command) => command && command.function)
    .map((command) => `${command.module}::${command.function}`);

const pureInputs = (tx: Transaction): string[] =>
  ((tx.getData() as any).inputs as any[]).filter((input) => input.Pure).map((input) => input.Pure.bytes);

const u64 = (value: bigint): string => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes.toString('base64');
};

const moveCallInputs = (tx: Transaction, functionName: string): any[] => {
  const data = tx.getData() as any;
  const call = data.commands
    .map((command: any) => command.MoveCall ?? command)
    .find((command: any) => command?.function === functionName);
  return call.arguments.map((argument: any) => data.inputs[argument.Input]);
};

describe('clmm-routes barrel', () => {
  it('re-exports every public route', () => {
    expect(Object.keys(cetusRoutes).sort()).toEqual([
      'addLiquidity',
      'closePosition',
      'collectFees',
      'executeSwap',
      'getPoolInfo',
      'getPositionInfo',
      'getPositionsOwned',
      'getSwapQuote',
      'openPosition',
      'quotePosition',
      'removeLiquidity',
    ]);
  });
});

describe('openPosition', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('builds, signs and reports the created position', async () => {
    const cetus = makeCetus();
    cetus.sui.getTransaction.mockResolvedValue({
      effects: {
        changedObjects: [
          {
            idOperation: 2,
            objectId: '0x' + '6'.repeat(64),
            objectType: '0x1eab::position::Position<0x2::sui::SUI, 0x2::sui::SUI>',
            outputOwner: { kind: 1, address: OWNER },
          },
        ],
      },
    });

    const result = await openPosition('mainnet', OWNER, 0.0009, 0.0011, POOL, 0.01, undefined, 1);

    expect(result.signature).toBe('0xdigest');
    expect(result.data.positionAddress).toBe('0x' + '6'.repeat(64));
    expect(result.data.poolAddress).toBe(POOL);
    expect(Number(result.data.baseTokenAmountAdded)).toBe(0.01);
    expect(Number(result.data.quoteTokenAmountAdded)).toBeGreaterThan(0);

    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toContain('pool_script_v2::open_position_with_liquidity_by_fix_coin');
  });

  it('falls back to the first created object when the position type is absent', async () => {
    const cetus = makeCetus();
    cetus.sui.getTransaction.mockResolvedValue({
      effects: {
        changedObjects: [{ idOperation: 2, objectId: '0x' + '7'.repeat(64), outputOwner: { kind: 1, address: OWNER } }],
      },
    });
    const result = await openPosition('mainnet', OWNER, 0.0009, 0.0011, POOL, 0.01, undefined, 1);
    expect(result.data.positionAddress).toBe('0x' + '7'.repeat(64));
  });

  it('returns an empty position id when no object was created', async () => {
    makeCetus();
    const result = await openPosition('mainnet', OWNER, 0.0009, 0.0011, POOL, 0.01, undefined, 1);
    expect(result.data.positionAddress).toBe('');
  });

  it('rejects a single-sided open with no amounts', async () => {
    makeCetus();
    await expect(openPosition('mainnet', OWNER, 0.0009, 0.0011, POOL, 0, 0, 1)).rejects.toThrow(
      'At least one of baseTokenAmount or quoteTokenAmount',
    );
  });
});

describe('closePosition', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('runs the full remove -> collect -> close sequence', async () => {
    const cetus = makeCetus();
    const result = await closePosition('mainnet', OWNER, '0xpos');

    expect(result.signature).toBe('0xdigest');
    expect(result.data.positionAddress).toBe('0x' + '5'.repeat(64));

    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toEqual([
      'pool_script::remove_liquidity',
      'coin::zero',
      'coin::zero',
      'pool_script_v2::collect_fee',
      'coin::zero',
      'pool_script_v2::collect_reward',
      'pool_script::close_position',
    ]);
  });

  it('reads the pool from pool_address when pool is absent', async () => {
    const cetus = makeCetus();
    cetus.getPosition.mockResolvedValue({
      ...position(),
      fields: { ...(position().fields as any), pool: undefined, pool_address: POOL },
    });
    const result = await closePosition('mainnet', OWNER, '0xpos');
    expect(result.signature).toBe('0xdigest');
  });

  it('rejects a position with no liquidity', async () => {
    const cetus = makeCetus();
    cetus.getPosition.mockResolvedValue(position({ liquidity: '0' }));
    await expect(closePosition('mainnet', OWNER, '0xpos')).rejects.toThrow('no liquidity');
  });
});

describe('addLiquidity / removeLiquidity / collectFees', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('adds liquidity to an existing position', async () => {
    const cetus = makeCetus();
    const result = await addLiquidity('mainnet', OWNER, '0xpos', 0.01, 0.02, 1);
    expect(result.signature).toBe('0xdigest');
    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toContain('pool_script_v2::add_liquidity_by_fix_coin');
  });

  it('funds the quote side when only quoteTokenAmount is supplied', async () => {
    const cetus = makeCetus();
    const result = await addLiquidity('mainnet', OWNER, '0xpos', 0, 0.02, 1);
    expect(result.signature).toBe('0xdigest');
    expect(Number(result.data.baseTokenAmountAdded)).toBe(0);
    expect(Number(result.data.quoteTokenAmountAdded)).toBe(0.02);
  });

  it('reads the pool from pool_address when pool is absent', async () => {
    const cetus = makeCetus();
    cetus.getPosition.mockResolvedValue({
      ...position(),
      fields: { ...(position().fields as any), pool: undefined, pool_address: POOL },
    });
    expect((await addLiquidity('mainnet', OWNER, '0xpos', 0.01, 0, 1)).signature).toBe('0xdigest');
    expect((await removeLiquidity('mainnet', OWNER, '0xpos', 50)).signature).toBe('0xdigest');
    expect((await collectFees('mainnet', OWNER, '0xpos')).signature).toBe('0xdigest');
  });

  it('skips the transaction when the removal percentage rounds to zero', async () => {
    const cetus = makeCetus();
    const result = await removeLiquidity('mainnet', OWNER, '0xpos', 0);
    expect(result.signature).toBe('');
    expect(cetus.sui.sendAndConfirmTransactionForWallet).not.toHaveBeenCalled();
  });

  it('removes a fraction of the position liquidity', async () => {
    const cetus = makeCetus();
    const result = await removeLiquidity('mainnet', OWNER, '0xpos', 50);
    expect(result.signature).toBe('0xdigest');
    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toEqual(['pool_script::remove_liquidity']);
  });

  it('collects fees', async () => {
    const cetus = makeCetus();
    const result = await collectFees('mainnet', OWNER, '0xpos');
    expect(result.signature).toBe('0xdigest');
    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toContain('pool_script_v2::collect_fee');
  });
});

describe('computeAmountLimit', () => {
  it('derives the a2b limit from the pool price', () => {
    // tick 0 -> price 0.001 SUI per USDC
    const { amountLimit, expectedOut } = computeAmountLimit(snapshot, 6, 9, true, 0.01, 1);
    expect(expectedOut).toBeCloseTo(0.000009975, 15);
    expect(amountLimit).toBe(9875n);
  });

  it('derives the b2a limit from the pool price instead of assuming 1:1', () => {
    // 0.01 SUI buys ~10 USDC at 0.001 SUI/USDC; a 1:1 floor would be far below the real
    // output and abort the swap.
    const { amountLimit, expectedOut } = computeAmountLimit(snapshot, 6, 9, false, 0.01, 1);
    expect(expectedOut).toBeCloseTo(9.975, 12);
    expect(amountLimit).toBe(9_875_250n);
  });

  it('applies the requested slippage', () => {
    expect(computeAmountLimit(snapshot, 6, 9, true, 0.01, 5).amountLimit).toBe(9476n);
  });

  it('bounds the maximum input for an exact-out swap', () => {
    const quote = computeAmountLimit(snapshot, 6, 9, false, 0.01, 1, false);
    expect(quote.expectedIn).toBeCloseTo(0.0000100250626566, 15);
    expect(quote.expectedOut).toBe(0.01);
    expect(quote.amountLimit).toBe(10_125n);
  });
});

describe('executeSwap', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('swaps base for quote when selling', async () => {
    const cetus = makeCetus();
    const result = await executeSwap('mainnet', OWNER, POOL, USDC, 'SELL', 0.01, 1);
    expect(result.signature).toBe('0xdigest');
    expect(result.data.tokenIn).toBe(USDC);
    expect(Number(result.data.amountIn)).toBe(0.01);
    expect(result.data.amountOut).toBe(0);
    expect(Number(result.data.baseTokenBalanceChange)).toBe(-0.01);
    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toContain('pool_script_v2::swap_a2b');
  });

  it('swaps quote for base when buying', async () => {
    const cetus = makeCetus();
    const result = await executeSwap('mainnet', OWNER, POOL, USDC, 'BUY', 0.01, 1);
    expect(Number(result.data.amountIn)).toBeCloseTo(0.0000100250626566, 15);
    expect(result.data.amountOut).toBe(0.01);
    expect(Number(result.data.quoteTokenBalanceChange)).toBeCloseTo(-0.0000100250626566, 15);

    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    expect(moveCallTargets(tx)).toContain('pool_script_v2::swap_b2a');
    const args = moveCallInputs(tx, 'swap_b2a');
    expect(args[4].Pure.bytes).toBe('AA==');
    expect(args[5].Pure.bytes).toBe(u64(10_000n));
    expect(args[6].Pure.bytes).toBe(u64(10_125n));
  });

  it('resolves a base symbol that is coin B in the pool', async () => {
    const cetus = makeCetus();
    const result = await executeSwap('mainnet', OWNER, POOL, 'SUI', 'SELL', 0.000001, 1);
    expect(result.data.tokenIn).toBe(SUI);
    expect(result.data.tokenOut).toBe(USDC);
    expect(Number(result.data.baseTokenBalanceChange)).toBeCloseTo(-0.000001, 12);

    const tx = cetus.sui.sendAndConfirmTransactionForWallet.mock.calls[0][0];
    const args = moveCallInputs(tx, 'swap_b2a');
    expect(args[4].Pure.bytes).toBe('AQ==');
    expect(args[5].Pure.bytes).toBe(u64(1_000n));
    expect(args[6].Pure.bytes).toBe(u64(988n));
  });

  it('rejects non-positive amounts', async () => {
    makeCetus();
    await expect(executeSwap('mainnet', OWNER, POOL, USDC, 'SELL', 0, 1)).rejects.toThrow(
      'amount must be greater than 0',
    );
  });
});

describe('getSwapQuote', () => {
  beforeEach(() => jest.restoreAllMocks());

  it('parses the calculate_swap_result event into a quote', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockResolvedValue({
      events: { events: [{ json: { data: { amount_in: '9975', amount_out: '20000000', fee_amount: '25' } } }] },
    });

    const quote = await getSwapQuote('mainnet', 'USDC', 'SUI', 0.01, 'SELL', POOL, 1);
    expect(quote.tokenIn).toBe(USDC);
    expect(quote.tokenOut).toBe(SUI);
    expect(quote.amountIn).toBe(0.01);
    expect(quote.amountOut).toBe(0.02);
    expect(quote.price).toBeCloseTo(2, 12);
    expect(quote.minAmountOut).toBeCloseTo(0.0198, 12);

    const tx = cetus.sui.simulateTransaction.mock.calls[0][0];
    expect(pureInputs(tx)).toEqual(['AQ==', 'AQ==', u64(10_000n)]);
  });

  it('sells SUI as coin B instead of assuming the base is coin A', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockResolvedValue({
      events: { events: [{ json: { data: { amount_in: '1000000000', amount_out: '598800', fee_amount: '25' } } }] },
    });

    const quote = await getSwapQuote('mainnet', 'SUI', 'USDC', 1, 'SELL', POOL, 1);
    expect(quote.tokenIn).toBe(SUI);
    expect(quote.tokenOut).toBe(USDC);
    expect(quote.amountIn).toBe(1);
    expect(quote.amountOut).toBe(0.5988);
    expect(quote.price).toBeCloseTo(0.5988, 12);
    expect(quote.minAmountOut).toBeCloseTo(0.592812, 12);
    expect(quote.maxAmountIn).toBe(1);

    const tx = cetus.sui.simulateTransaction.mock.calls[0][0];
    expect(pureInputs(tx)).toEqual(['AA==', 'AQ==', u64(1_000_000_000n)]);
  });

  it('quotes BUY as exact-out base with quote-side input and slippage on max input', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockResolvedValue({
      events: { events: [{ json: { data: { amount_in: '598800', amount_out: '1000000000', fee_amount: '25' } } }] },
    });

    const quote = await getSwapQuote('mainnet', 'SUI', 'USDC', 1, 'BUY', POOL, 1);
    expect(quote.tokenIn).toBe(USDC);
    expect(quote.tokenOut).toBe(SUI);
    expect(quote.amountIn).toBe(0.598825);
    expect(quote.amountOut).toBe(1);
    expect(quote.price).toBeCloseTo(0.598825, 12);
    expect(quote.minAmountOut).toBe(1);
    expect(quote.maxAmountIn).toBeCloseTo(0.60481325, 12);

    const tx = cetus.sui.simulateTransaction.mock.calls[0][0];
    expect(pureInputs(tx)).toEqual(['AQ==', 'AA==', u64(1_000_000_000n)]);
  });

  it('quotes BUY when base is coin A', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockResolvedValue({
      events: { events: [{ json: { data: { amount_in: '1000000000', amount_out: '598800', fee_amount: '25' } } }] },
    });

    const quote = await getSwapQuote('mainnet', 'USDC', 'SUI', 0.5988, 'BUY', POOL, 1);
    expect(quote.tokenIn).toBe(SUI);
    expect(quote.tokenOut).toBe(USDC);
    expect(quote.amountIn).toBe(1.000000025);
    expect(quote.amountOut).toBe(0.5988);
    expect(quote.price).toBeCloseTo(1.000000025 / 0.5988, 12);
    expect(quote.minAmountOut).toBe(0.5988);
    expect(quote.maxAmountIn).toBeCloseTo(1.01000002525, 12);

    const tx = cetus.sui.simulateTransaction.mock.calls[0][0];
    expect(pureInputs(tx)).toEqual(['AA==', 'AA==', u64(598_800n)]);
  });

  it('rejects a pair that does not match the pinned pool', async () => {
    makeCetus();
    await expect(getSwapQuote('mainnet', 'USDC', 'USDC', 1, 'SELL', POOL, 1)).rejects.toThrow('does not match pool');
  });

  it('decodes protobuf Struct events across every value kind', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockResolvedValue({
      events: {
        events: [
          {
            json: {
              fields: {
                data: {
                  fields: {
                    amount_in: { kind: { oneofKind: 'stringValue', stringValue: '10000' } },
                    amount_out: { kind: { oneofKind: 'numberValue', numberValue: 20000000 } },
                    fee_amount: { kind: { oneofKind: 'stringValue', stringValue: '25' } },
                    flag: { kind: { oneofKind: 'boolValue', boolValue: false } },
                    nested: {
                      kind: {
                        oneofKind: 'listValue',
                        listValue: { values: [{ kind: { oneofKind: 'nullValue' } }] },
                      },
                    },
                    unknown: { kind: { oneofKind: 'somethingElse' } },
                  },
                },
              },
            },
          },
        ],
      },
    });

    const quote = await getSwapQuote('mainnet', 'USDC', 'SUI', 0.01, 'SELL', POOL, 1);
    expect(quote.amountIn).toBe(0.01);
    expect(quote.amountOut).toBe(0.02);
  });

  it('requires a default wallet for simulation', async () => {
    makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(undefined) } as any);
    await expect(getSwapQuote('mainnet', 'USDC', 'SUI', 0.01, 'SELL', POOL, 1)).rejects.toThrow(
      'No default Sui wallet',
    );
  });

  it('wraps simulation failures as a bad request', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockRejectedValue(new Error('node down'));
    await expect(getSwapQuote('mainnet', 'USDC', 'SUI', 0.01, 'SELL', POOL, 1)).rejects.toThrow(
      'quote simulation failed',
    );
  });

  it('rejects a simulation without a quote event', async () => {
    const cetus = makeCetus();
    jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({ get: jest.fn().mockReturnValue(OWNER) } as any);
    cetus.sui.simulateTransaction.mockResolvedValue({ events: { events: [] } });
    await expect(getSwapQuote('mainnet', 'USDC', 'SUI', 0.01, 'SELL', POOL, 1)).rejects.toThrow(
      'no calculate_swap_result',
    );
  });
});
