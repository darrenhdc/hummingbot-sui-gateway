import { Transaction } from '@mysten/sui/transactions';

import {
  buildAddLiquidity,
  buildCollectFee,
  buildCollectReward,
  buildRemoveLiquidity,
} from '../../../src/connectors/cetus/core/ptb/liquidity';
import {
  buildClosePosition,
  buildClosePositionFull,
  buildOpenPositionWithLiquidityByFixCoin,
} from '../../../src/connectors/cetus/core/ptb/position';
import { buildCalculateSwapResult, buildSwap } from '../../../src/connectors/cetus/core/ptb/swap';
import type { PackageConfig, PoolSnapshot, SuiObjectRef, SuiSharedRef } from '../../../src/connectors/cetus/core/types';

const hex = (seed: string) => '0x' + seed.padStart(64, '0');
const integrate: PackageConfig = { packageId: hex('1'), publishedAt: hex('2') };
const globalConfig: SuiSharedRef = { objectId: hex('3'), initialSharedVersion: 1574190, mutable: true };
const globalVault: SuiSharedRef = { objectId: hex('4'), initialSharedVersion: 1574191, mutable: true };
const position: SuiObjectRef = { objectId: hex('5'), version: '12', digest: 'position-digest' };

const pool: PoolSnapshot = {
  objectId: hex('6'),
  version: '1134485062',
  digest: 'pool-digest',
  initialSharedVersion: 373623018,
  type: '0x1eab::pool::Pool<0xa::A,0x2::sui::SUI>',
  coinTypeA: hex('a') + '::coin::A',
  coinTypeB: hex('2') + '::sui::SUI',
  tickSpacing: 60,
  feeRate: 2500,
  liquidity: 1_000_000n,
  currentTick: 0,
  currentSqrtPrice: 1n << 64n,
  rewardCoinTypes: [hex('c') + '::coin::C'],
};

interface MoveCall {
  package: string;
  module: string;
  function: string;
  typeArguments: string[];
  arguments: unknown[];
}

/** Flatten a Transaction into its MoveCall commands (zero-coin helpers included). */
function moveCalls(tx: Transaction): MoveCall[] {
  const commands = ((tx.getData() as any).commands as any[]).map((command) => command.MoveCall ?? command);
  return commands
    .filter((command) => command && command.package)
    .map((command) => ({
      package: command.package,
      module: command.module,
      function: command.function,
      typeArguments: command.typeArguments,
      arguments: command.arguments,
    }));
}

const targets = (tx: Transaction) => moveCalls(tx).map((call) => `${call.module}::${call.function}`);

describe('buildOpenPositionWithLiquidityByFixCoin', () => {
  it('targets the v2 open entry with the pool types and every argument', () => {
    const tx = new Transaction();
    buildOpenPositionWithLiquidityByFixCoin({
      integrate,
      globalConfig,
      pool,
      tickLower: -120,
      tickUpper: 120,
      coinA: txArg(tx),
      coinB: txArg(tx),
      amountA: 100n,
      amountB: 200n,
      fixAmountA: true,
      transaction: tx,
    });

    const [call] = moveCalls(tx);
    expect(call.package).toBe(hex('2'));
    expect(call.module).toBe('pool_script_v2');
    expect(call.function).toBe('open_position_with_liquidity_by_fix_coin');
    expect(call.typeArguments).toEqual([pool.coinTypeA, pool.coinTypeB]);
    // globalConfig, pool, tickLower, tickUpper, coinA, coinB, amountA, amountB, fixAmountA, clock
    expect(call.arguments).toHaveLength(10);
  });

  it('rejects ticks that are not aligned to the pool spacing', () => {
    const tx = new Transaction();
    expect(() =>
      buildOpenPositionWithLiquidityByFixCoin({
        integrate,
        globalConfig,
        pool,
        tickLower: -121,
        tickUpper: 120,
        coinA: txArg(tx),
        coinB: txArg(tx),
        amountA: 1n,
        amountB: 1n,
        fixAmountA: true,
      }),
    ).toThrow('aligned to the pool tick spacing');
  });

  it('rejects an inverted tick range', () => {
    const tx = new Transaction();
    expect(() =>
      buildOpenPositionWithLiquidityByFixCoin({
        integrate,
        globalConfig,
        pool,
        tickLower: 120,
        tickUpper: -120,
        coinA: txArg(tx),
        coinB: txArg(tx),
        amountA: 1n,
        amountB: 1n,
        fixAmountA: true,
      }),
    ).toThrow('tickLower must be below tickUpper');
  });
});

describe('buildClosePosition / buildClosePositionFull', () => {
  it('emits the single close_position call', () => {
    const tx = buildClosePosition({ integrate, globalConfig, pool, position, minAmountA: 5n, minAmountB: 6n });
    expect(targets(tx)).toEqual(['pool_script::close_position']);
    const [call] = moveCalls(tx);
    expect(call.arguments).toHaveLength(6);
  });

  it('emits remove -> collect_fee -> collect_reward xN -> close in order', () => {
    const tx = buildClosePositionFull({
      integrate,
      globalConfig,
      pool,
      position,
      liquidity: 999n,
      rewardCoinTypes: pool.rewardCoinTypes,
      globalVault,
    });

    expect(targets(tx)).toEqual([
      'pool_script::remove_liquidity',
      'coin::zero',
      'coin::zero',
      'pool_script_v2::collect_fee',
      'coin::zero',
      'pool_script_v2::collect_reward',
      'pool_script::close_position',
    ]);

    const collectReward = moveCalls(tx).find((call) => call.function === 'collect_reward')!;
    expect(collectReward.typeArguments).toEqual([pool.coinTypeA, pool.coinTypeB, pool.rewardCoinTypes[0]]);
  });

  it('handles pools with no rewarders', () => {
    const tx = buildClosePositionFull({
      integrate,
      globalConfig,
      pool: { ...pool, rewardCoinTypes: [] },
      position,
      liquidity: 1n,
      rewardCoinTypes: [],
      globalVault,
    });
    expect(targets(tx)).toEqual([
      'pool_script::remove_liquidity',
      'coin::zero',
      'coin::zero',
      'pool_script_v2::collect_fee',
      'pool_script::close_position',
    ]);
  });

  it('rejects zero liquidity', () => {
    expect(() =>
      buildClosePositionFull({
        integrate,
        globalConfig,
        pool,
        position,
        liquidity: 0n,
        rewardCoinTypes: [],
        globalVault,
      }),
    ).toThrow('liquidity must be positive');
  });
});

describe('liquidity PTBs', () => {
  it('builds add_liquidity_by_fix_coin with the position ref', () => {
    const tx = new Transaction();
    buildAddLiquidity({
      integrate,
      globalConfig,
      pool,
      position,
      coinA: txArg(tx),
      coinB: txArg(tx),
      amountA: 10n,
      amountB: 20n,
      fixAmountA: false,
      transaction: tx,
    });
    expect(targets(tx)).toEqual(['pool_script_v2::add_liquidity_by_fix_coin']);
    expect(moveCalls(tx)[0].arguments).toHaveLength(9);
  });

  it('builds remove_liquidity with a u128 delta', () => {
    const tx = buildRemoveLiquidity({
      integrate,
      globalConfig,
      pool,
      position,
      liquidity: 123456789012345678901234567890n,
    });
    expect(targets(tx)).toEqual(['pool_script::remove_liquidity']);
    expect(moveCalls(tx)[0].arguments).toHaveLength(7);
  });

  it('rejects a non-positive liquidity delta', () => {
    expect(() => buildRemoveLiquidity({ integrate, globalConfig, pool, position, liquidity: 0n })).toThrow(
      'liquidity must be positive',
    );
  });

  it('builds collect_fee with two zero-coin changemakers', () => {
    const tx = buildCollectFee({ integrate, globalConfig, pool, position });
    expect(targets(tx)).toEqual(['coin::zero', 'coin::zero', 'pool_script_v2::collect_fee']);
    const zeroTypes = moveCalls(tx)
      .filter((call) => call.function === 'zero')
      .map((call) => call.typeArguments[0]);
    expect(zeroTypes).toEqual([pool.coinTypeA, pool.coinTypeB]);
  });

  it('builds collect_reward with the global vault and reward type', () => {
    const tx = buildCollectReward({
      integrate,
      globalConfig,
      pool,
      position,
      rewardCoinType: pool.rewardCoinTypes[0],
      globalVault,
    });
    const [call] = moveCalls(tx).filter((c) => c.function === 'collect_reward');
    expect(call.typeArguments).toEqual([pool.coinTypeA, pool.coinTypeB, pool.rewardCoinTypes[0]]);
    expect(call.arguments).toHaveLength(6);
  });
});

describe('swap PTBs', () => {
  it('builds calculate_swap_result for quoting', () => {
    const tx = buildCalculateSwapResult({ integrate, pool, a2b: true, byAmountIn: true, amount: 1000n });
    expect(targets(tx)).toEqual(['fetcher_script::calculate_swap_result']);
    expect(moveCalls(tx)[0].arguments).toHaveLength(4);
  });

  it('chooses swap_a2b vs swap_b2a by direction', () => {
    const txA2B = new Transaction();
    const txB2A = new Transaction();
    const a2b = buildSwap({
      integrate,
      globalConfig,
      pool,
      a2b: true,
      byAmountIn: true,
      amount: 1n,
      amountLimit: 1n,
      sqrtPriceLimit: 0n,
      coinA: txArg(txA2B),
      coinB: txArg(txA2B),
      transaction: txA2B,
    });
    const b2a = buildSwap({
      integrate,
      globalConfig,
      pool,
      a2b: false,
      byAmountIn: true,
      amount: 1n,
      amountLimit: 1n,
      sqrtPriceLimit: 0n,
      coinA: txArg(txB2A),
      coinB: txArg(txB2A),
      transaction: txB2A,
    });
    expect(targets(a2b)).toEqual(['pool_script_v2::swap_a2b']);
    expect(targets(b2a)).toEqual(['pool_script_v2::swap_b2a']);
    expect(moveCalls(a2b)[0].arguments).toHaveLength(9);
  });
});

/** A stand-in for a TransactionArgument produced by `spendCoin`, bound to the same tx. */
function txArg(tx: Transaction) {
  return tx.pure.u64(0);
}
