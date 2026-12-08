import { chainRoutes } from '../../../src/chains/chain.routes';
import { Sui } from '../../../src/chains/sui/sui';
import { TransactionStatusCode } from '../../../src/schemas/chain-schema';
import { fastifyWithTypeProvider } from '../../utils/testUtils';

const buildApp = async () => {
  const app = fastifyWithTypeProvider();
  await app.register(require('@fastify/sensible'));
  await app.register(chainRoutes, { prefix: '/chains' });
  return app;
};

describe('Sui chain poll route', () => {
  afterEach(() => jest.restoreAllMocks());

  it('serializes bigint fields in a found transaction', async () => {
    const transaction = {
      digest: 'test-digest',
      checkpoint: 123n,
      effects: {
        status: { success: true },
        gasUsed: { computationCost: '1000', storageCost: '2000', storageRebate: '500' },
      },
      transaction: { value: 9_007_199_254_740_993n },
    };
    jest.spyOn(Sui, 'getInstance').mockReturnValue({
      getTransaction: jest.fn().mockResolvedValue(transaction),
      getCurrentBlockNumber: jest.fn().mockResolvedValue(456),
      getTransactionStatusCode: jest.fn().mockReturnValue(TransactionStatusCode.CONFIRMED),
    } as any);
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/chains/sui/poll',
      payload: { network: 'mainnet', signature: 'test-digest' },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      currentBlock: 456,
      signature: 'test-digest',
      txBlock: 123,
      txStatus: TransactionStatusCode.CONFIRMED,
      fee: 0.0000025,
      txData: {
        digest: 'test-digest',
        checkpoint: '123',
        transaction: { value: '9007199254740993' },
      },
    });
  });

  it('keeps an unknown digest as NOT_FOUND with null txData', async () => {
    jest.spyOn(Sui, 'getInstance').mockReturnValue({
      getTransaction: jest.fn().mockResolvedValue(null),
      getCurrentBlockNumber: jest.fn().mockResolvedValue(456),
    } as any);
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/chains/sui/poll',
      payload: { network: 'mainnet', signature: 'unknown' },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ txStatus: TransactionStatusCode.NOT_FOUND, txData: null });
  });
});
