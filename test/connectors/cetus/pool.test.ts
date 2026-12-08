import { listPositionsOwned, readPool } from '../../../src/connectors/cetus/core/ptb/pool';

const POOL_TYPE =
  '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool<0x00000000000000000000000000000000000000000000000000000000dba34672::usdc::USDC, 0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI>';

const poolJson = {
  tick_spacing: 60,
  fee_rate: '2500',
  liquidity: '263248137891872',
  current_sqrt_price: '755913846251495227392',
  current_tick_index: { bits: '4294893032' },
  rewarder_manager: {
    rewarders: [
      { reward_coin: '06864a6f921804860930db6ddbe2e16acdf8504495ea7481637a1c8b9a8fe54b::cetus::CETUS' },
      { reward_coin: '0000000000000000000000000000000000000000000000000000000000000002::sui::SUI' },
    ],
  },
};

const clientWith = (data: any) => ({ query: jest.fn().mockResolvedValue({ data, errors: undefined }) });

describe('readPool', () => {
  it('parses types, ticks, rewards and shared metadata from the on-chain object', async () => {
    const client = clientWith({
      object: {
        address: '0xpool',
        version: 1134485062,
        digest: 'pool-digest',
        owner: { __typename: 'Shared', initialSharedVersion: 373623018 },
        asMoveObject: { contents: { type: { repr: POOL_TYPE }, json: poolJson } },
      },
    });

    const snapshot = await readPool(client as any, '0xpool');

    expect(snapshot).toMatchObject({
      objectId: '0xpool',
      version: '1134485062',
      digest: 'pool-digest',
      initialSharedVersion: 373623018,
      coinTypeA: '0x00000000000000000000000000000000000000000000000000000000dba34672::usdc::USDC',
      coinTypeB: '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI',
      tickSpacing: 60,
      feeRate: 2500,
      liquidity: 263248137891872n,
      currentSqrtPrice: 755913846251495227392n,
    });
    // 4294893032 as u32 -> -74264
    expect(snapshot.currentTick).toBe(-74264);
    expect(snapshot.rewardCoinTypes).toEqual([
      '0x06864a6f921804860930db6ddbe2e16acdf8504495ea7481637a1c8b9a8fe54b::cetus::CETUS',
      '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI',
    ]);
  });

  it('rejects an unknown pool object', async () => {
    const client = clientWith({ object: null });
    await expect(readPool(client as any, '0xmissing')).rejects.toThrow('Pool object not found');
  });

  it('rejects a pool whose type has no coin parameters', async () => {
    const client = clientWith({
      object: {
        address: '0xpool',
        version: 1,
        digest: 'd',
        owner: { __typename: 'Shared', initialSharedVersion: 1 },
        asMoveObject: { contents: { type: { repr: '0x1eab::pool::Pool' }, json: {} } },
      },
    });
    await expect(readPool(client as any, '0xpool')).rejects.toThrow('Invalid pool type');
  });

  it('surfaces GraphQL errors', async () => {
    const client = { query: jest.fn().mockResolvedValue({ data: null, errors: [{ message: 'bad pool' }] }) };
    await expect(readPool(client as any, '0xpool')).rejects.toThrow('bad pool');
  });
});

describe('listPositionsOwned', () => {
  it('maps owned position nodes into refs with fields', async () => {
    const client = clientWith({
      address: {
        objects: {
          nodes: [
            {
              address: '0xpos',
              version: 3,
              digest: 'pos-digest',
              contents: {
                type: { repr: '0x1eab::position::Position<0xa::A, 0x2::sui::SUI>' },
                json: { liquidity: '123' },
              },
            },
          ],
        },
      },
    });

    const owned = await listPositionsOwned(
      client as any,
      '0xowner',
      '0x1eab::position::Position<0xa::A, 0x2::sui::SUI>',
    );
    expect(owned).toEqual([
      {
        objectId: '0xpos',
        version: '3',
        digest: 'pos-digest',
        type: '0x1eab::position::Position<0xa::A, 0x2::sui::SUI>',
        fields: { liquidity: '123' },
      },
    ]);
  });

  it('returns an empty list when the wallet owns no positions', async () => {
    const client = clientWith({ address: { objects: { nodes: [] } } });
    await expect(listPositionsOwned(client as any, '0xowner', '0xpos')).resolves.toEqual([]);
  });

  it('surfaces GraphQL errors', async () => {
    const client = { query: jest.fn().mockResolvedValue({ data: null, errors: [{ message: 'bad positions' }] }) };
    await expect(listPositionsOwned(client as any, '0xowner', '0xpos')).rejects.toThrow('bad positions');
  });
});
