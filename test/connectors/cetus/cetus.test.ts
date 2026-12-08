import { Cetus } from '../../../src/connectors/cetus/cetus';
import { NETWORKS } from '../../../src/connectors/cetus/core/config';

const POOL = NETWORKS.mainnet.pools.usdcSui.objectId;
const OWNER = '0x011e5206fddf671c7bbe98683c5ebc035592144f8405caf13503d7e6fcece473';

const graphqlWith = (data: any, errors?: any[]) => ({ query: jest.fn().mockResolvedValue({ data, errors }) });

const fakeCetus = (network = 'mainnet') => {
  const cetus = Cetus.getInstance(network);
  (cetus as any).sui = { graphql: graphqlWith({}) };
  return cetus;
};

describe('Cetus static helpers', () => {
  it('pads short object ids and lowercases them', () => {
    expect(Cetus.normalizeObjectId('0xabc')).toBe(`0x${'0'.repeat(61)}abc`);
    expect(Cetus.normalizeObjectId('0xABC')).toBe(`0x${'0'.repeat(61)}abc`);
    expect(Cetus.normalizeObjectId(POOL)).toBe(POOL);
  });

  it('normalizes coin types', () => {
    expect(Cetus.normalizeCoinType('0x2::sui::SUI')).toBe(
      '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI',
    );
    expect(Cetus.normalizeCoinType('0x2::coin::Coin<0x2::sui::SUI>')).toBe(
      '0x0000000000000000000000000000000000000000000000000000000000000002::coin::Coin<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI>',
    );
  });
});

describe('Cetus.getInstance', () => {
  beforeEach(() => {
    (Cetus as any)._instances = {};
  });

  it('caches one instance per network', () => {
    const a = Cetus.getInstance('mainnet');
    const b = Cetus.getInstance('mainnet');
    expect(a).toBe(b);
    expect(Cetus.getInstance('testnet')).not.toBe(a);
  });

  it('rejects unsupported networks', () => {
    expect(() => Cetus.getInstance('devnet')).toThrow('Unsupported Cetus network');
  });

  it('returns the effective network config', () => {
    expect(Cetus.getInstance('mainnet').getNetwork()).toBe(NETWORKS.mainnet);
  });
});

describe('Cetus pool whitelist', () => {
  it('accepts the configured pool case-insensitively', () => {
    const cetus = fakeCetus();
    expect(cetus.isPoolAllowed(POOL)).toBe(true);
    expect(cetus.isPoolAllowed(POOL.toUpperCase())).toBe(true);
    expect(cetus.isPoolAllowed('0xdead')).toBe(false);
  });
});

describe('Cetus reads', () => {
  it('reads a pool snapshot through the Sui GraphQL client', async () => {
    const cetus = fakeCetus();
    (cetus as any).sui.graphql = graphqlWith({
      object: {
        address: POOL,
        version: 1,
        digest: 'd',
        owner: { __typename: 'Shared', initialSharedVersion: 7 },
        asMoveObject: {
          contents: {
            type: { repr: `0x1eab::pool::Pool<0x2::sui::SUI, 0x2::sui::SUI>` },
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

    const snapshot = await cetus.getPoolSnapshot(POOL);
    expect(snapshot.objectId).toBe(POOL);
    expect(cetus.sui.graphql.query).toHaveBeenCalledTimes(1);
  });

  it('lists owned positions', async () => {
    const cetus = fakeCetus();
    (cetus as any).sui.graphql = graphqlWith({
      address: {
        objects: {
          nodes: [
            {
              address: '0xpos',
              version: 2,
              digest: 'd',
              contents: { type: { repr: 'pos' }, json: { liquidity: '5' } },
            },
          ],
        },
      },
    });

    const owned = await cetus.getPositionsOwned(OWNER);
    expect(owned).toEqual([{ objectId: '0xpos', version: '2', digest: 'd', type: 'pos', fields: { liquidity: '5' } }]);
  });

  it('reads a single position object', async () => {
    const cetus = fakeCetus();
    (cetus as any).sui.graphql = graphqlWith({
      object: {
        address: '0xpos',
        version: 3,
        digest: 'd',
        asMoveObject: { contents: { type: { repr: 'pos' }, json: { liquidity: '9' } } },
      },
    });

    await expect(cetus.getPosition('0xpos')).resolves.toEqual({
      objectId: '0xpos',
      version: '3',
      digest: 'd',
      type: 'pos',
      fields: { liquidity: '9' },
    });
  });

  it('returns null when the position object does not exist', async () => {
    const cetus = fakeCetus();
    (cetus as any).sui.graphql = graphqlWith({ object: null });
    await expect(cetus.getPosition('0xmissing')).resolves.toBeNull();
  });

  it('surfaces GraphQL errors from position reads', async () => {
    const cetus = fakeCetus();
    (cetus as any).sui.graphql = graphqlWith({ object: null }, [{ message: 'position boom' }]);
    await expect(cetus.getPosition('0xpos')).rejects.toThrow('position boom');
  });

  it('prefixes log lines with the network', () => {
    const cetus = fakeCetus('testnet');
    expect(cetus.logPrefix()).toBe('[cetus:testnet]');
  });
});
