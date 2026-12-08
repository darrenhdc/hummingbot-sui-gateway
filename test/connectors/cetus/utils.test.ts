import { Transaction } from '@mysten/sui/transactions';

import { Cetus } from '../../../src/connectors/cetus/cetus';
import { NETWORKS } from '../../../src/connectors/cetus/core/config';
import {
  assertPoolAllowed,
  coinDecimals,
  fromRawAmount,
  positionLiquidity,
  readPoolSnapshot,
  readPosition,
  spendCoin,
  toRawAmount,
  withStaleObjectRetry,
  zeroCoinArg,
} from '../../../src/connectors/cetus/clmm-routes/utils';

const POOL = NETWORKS.mainnet.pools.usdcSui.objectId;
const USDC = NETWORKS.mainnet.pools.usdcSui.coinTypeA;
const OWNER = '0x011e5206fddf671c7bbe98683c5ebc035592144f8405caf13503d7e6fcece473';

const graphqlWith = (data: any, errors?: any[]) => ({ query: jest.fn().mockResolvedValue({ data, errors }) });

const freshCetus = (data: any, errors?: any[]) => {
  (Cetus as any)._instances = {};
  const cetus = Cetus.getInstance('mainnet');
  (cetus as any).sui = { graphql: graphqlWith(data, errors), getToken: jest.fn() };
  return cetus;
};

const commands = (tx: Transaction) => (tx.getData() as any).commands as any[];

describe('withStaleObjectRetry', () => {
  it('returns the result without retrying when the operation succeeds', async () => {
    const op = jest.fn().mockResolvedValue('ok');
    await expect(withStaleObjectRetry(op)).resolves.toBe('ok');
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('re-reads and retries on a stale object version', async () => {
    const op = jest
      .fn()
      .mockRejectedValueOnce(new Error('object 0x1 version 0x2 is unavailable for consumption, current version: 0x3'))
      .mockResolvedValueOnce('ok');
    await expect(withStaleObjectRetry(op, { retries: 2 })).resolves.toBe('ok');
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('decodes URL-encoded node errors before matching', async () => {
    const op = jest
      .fn()
      .mockRejectedValueOnce(
        new Error('object%200x1%20is%20unavailable%20for%20consumption,%20current%20version:%200x3'),
      )
      .mockResolvedValueOnce('ok');
    await expect(withStaleObjectRetry(op, { retries: 1 })).resolves.toBe('ok');
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('does not retry unrelated failures', async () => {
    const op = jest.fn().mockRejectedValue(new Error('insufficient gas'));
    await expect(withStaleObjectRetry(op, { retries: 2 })).rejects.toThrow('insufficient gas');
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('gives up after the configured retries', async () => {
    const op = jest.fn().mockRejectedValue(new Error('object 0x1 is unavailable for consumption'));
    await expect(withStaleObjectRetry(op, { retries: 1 })).rejects.toThrow('unavailable for consumption');
    expect(op).toHaveBeenCalledTimes(2);
  });
});

describe('toRawAmount / fromRawAmount', () => {
  it('converts human units to raw integer units', () => {
    expect(toRawAmount(0.01, 6)).toBe(10_000n);
    expect(toRawAmount(1, 9)).toBe(1_000_000_000n);
    expect(toRawAmount(0, 6)).toBe(0n);
  });

  it('rounds half away from zero like the reference client', () => {
    expect(toRawAmount(1.5, 0)).toBe(2n);
    expect(toRawAmount(2.5, 0)).toBe(3n);
  });

  it('rejects negative and non-finite amounts', () => {
    expect(() => toRawAmount(-1, 6)).toThrow('Invalid amount');
    expect(() => toRawAmount(Number.NaN, 6)).toThrow('Invalid amount');
    expect(() => toRawAmount(Number.POSITIVE_INFINITY, 6)).toThrow('Invalid amount');
  });

  it('converts back to human units', () => {
    expect(fromRawAmount(10_000n, 6)).toBe(0.01);
    expect(fromRawAmount('1000000000', 9)).toBe(1);
    expect(fromRawAmount(0, 6)).toBe(0);
  });
});

describe('positionLiquidity', () => {
  it('accepts decimal strings, numbers and {bits} objects', () => {
    expect(positionLiquidity({ fields: { liquidity: '123' } } as any)).toBe(123n);
    expect(positionLiquidity({ fields: { liquidity: 456 } } as any)).toBe(456n);
    expect(positionLiquidity({ fields: { liquidity: { bits: '789' } } } as any)).toBe(789n);
  });

  it('returns zero when the field is absent', () => {
    expect(positionLiquidity({ fields: {} } as any)).toBe(0n);
    expect(positionLiquidity({ fields: { liquidity: null } } as any)).toBe(0n);
  });
});

describe('zeroCoinArg', () => {
  it('emits coin::zero with the normalized coin type', () => {
    const tx = new Transaction();
    zeroCoinArg(tx, '0x2::sui::SUI');
    const [call] = commands(tx).map((command) => command.MoveCall ?? command);
    expect(`${call.package}::${call.module}::${call.function}`).toBe(
      '0x0000000000000000000000000000000000000000000000000000000000000002::coin::zero',
    );
    expect(call.typeArguments).toEqual([
      '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI',
    ]);
  });
});

describe('assertPoolAllowed / readPoolSnapshot', () => {
  it('accepts a whitelisted pool and normalizes the id', () => {
    const cetus = freshCetus({});
    expect(assertPoolAllowed(cetus, POOL)).toBe(POOL);
  });

  it('rejects a pool outside the whitelist', () => {
    const cetus = freshCetus({});
    expect(() => assertPoolAllowed(cetus, '0xdead')).toThrow('not whitelisted');
  });

  it('wraps chain read failures as not-found', async () => {
    const cetus = freshCetus({ object: null });
    await expect(readPoolSnapshot(cetus, POOL)).rejects.toThrow('Pool not found');
  });

  it('returns the snapshot for a whitelisted pool', async () => {
    const cetus = freshCetus({
      object: {
        address: POOL,
        version: 1,
        digest: 'd',
        owner: { __typename: 'Shared', initialSharedVersion: 1 },
        asMoveObject: {
          contents: {
            type: { repr: '0x1eab::pool::Pool<0x2::sui::SUI, 0x2::sui::SUI>' },
            json: {
              tick_spacing: 60,
              fee_rate: '2500',
              liquidity: '1',
              current_sqrt_price: '1',
              current_tick_index: { bits: '0' },
            },
          },
        },
      },
    });
    const snapshot = await readPoolSnapshot(cetus, POOL);
    expect(snapshot.objectId).toBe(POOL);
  });
});

describe('readPosition', () => {
  it('wraps a missing position as not-found', async () => {
    const cetus = freshCetus({ object: null });
    await expect(readPosition(cetus, '0xmissing')).rejects.toThrow('Position not found');
  });

  it('wraps chain errors as not-found', async () => {
    const cetus = freshCetus({ object: null }, [{ message: 'boom' }]);
    await expect(readPosition(cetus, '0xpos')).rejects.toThrow('Position not found');
  });

  it('returns the position object', async () => {
    const cetus = freshCetus({
      object: {
        address: '0xpos',
        version: 1,
        digest: 'd',
        asMoveObject: { contents: { type: { repr: 'pos' }, json: { liquidity: '1' } } },
      },
    });
    await expect(readPosition(cetus, '0xpos')).resolves.toMatchObject({ objectId: '0xpos' });
  });
});

describe('coinDecimals', () => {
  it('uses the token list and falls back to 9 decimals', async () => {
    const cetus = freshCetus({});
    (cetus.sui as any).getToken = jest.fn().mockResolvedValueOnce({ decimals: 6 }).mockResolvedValueOnce(null);
    await expect(coinDecimals(cetus.sui, USDC)).resolves.toBe(6);
    await expect(coinDecimals(cetus.sui, '0x2::sui::SUI')).resolves.toBe(9);
  });
});

describe('spendCoin', () => {
  it('uses the gas coin for native SUI', async () => {
    const cetus = freshCetus({});
    const tx = new Transaction();
    const zero = await spendCoin(cetus, tx, OWNER, '0x2::sui::SUI', 0n);
    expect(zero).toMatchObject({ $kind: 'GasCoin' });
  });

  it('splits native SUI off the gas coin', async () => {
    const cetus = freshCetus({});
    const tx = new Transaction();
    await spendCoin(cetus, tx, OWNER, '0x2::sui::SUI', 1_000_000n);
    expect(commands(tx).map((command) => Object.keys(command)[0])).toEqual(['SplitCoins']);
  });

  it('rejects negative amounts', async () => {
    const cetus = freshCetus({});
    const tx = new Transaction();
    await expect(spendCoin(cetus, tx, OWNER, USDC, -1n)).rejects.toThrow('Invalid coin amount');
  });

  it('rejects when the wallet has no coin objects of that type', async () => {
    const cetus = freshCetus({ objects: { nodes: [] } });
    const tx = new Transaction();
    await expect(spendCoin(cetus, tx, OWNER, USDC, 1n)).rejects.toThrow('coin objects available to spend');
  });

  it('merges owned coins and splits the requested amount', async () => {
    const cetus = freshCetus({
      objects: {
        nodes: [
          { address: '0xc1', version: 1, digest: 'd1', asMoveObject: { contents: { json: { balance: '100' } } } },
          { address: '0xc2', version: 2, digest: 'd2', asMoveObject: { contents: { json: { balance: '200' } } } },
        ],
      },
    });
    const tx = new Transaction();
    await spendCoin(cetus, tx, OWNER, USDC, 150n);
    expect(commands(tx).map((command) => Object.keys(command)[0])).toEqual(['MergeCoins', 'SplitCoins']);
  });
});
