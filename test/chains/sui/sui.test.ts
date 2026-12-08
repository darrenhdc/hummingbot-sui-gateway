import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';

import { Sui } from '../../../src/chains/sui/sui';
import { TransactionStatusCode } from '../../../src/schemas/chain-schema';

const OWNER = '0x011e5206fddf671c7bbe98683c5ebc035592144f8405caf13503d7e6fcece473';
const GAS_COIN = '0x0000000000000000000000000000000000000000000000000000000000000001';

const graphqlWith = (data: any, errors?: any[]) => ({ query: jest.fn().mockResolvedValue({ data, errors }) });

const freshSui = () => {
  (Sui as any)._instances = {};
  return Sui.getInstance('mainnet');
};

const gasNode = (balance: string, address = GAS_COIN) => ({
  address,
  version: 7,
  // A 32-byte base58 digest is required by the BCS encoder.
  digest: '1'.repeat(32),
  asMoveObject: { contents: { json: { balance } } },
});

describe('Sui.validateAddress', () => {
  it('accepts and canonicalizes valid addresses', () => {
    expect(Sui.validateAddress('0xabc')).toBe(`0x${'0'.repeat(61)}abc`);
    expect(Sui.validateAddress(OWNER)).toBe(OWNER);
  });

  it('rejects malformed addresses', () => {
    expect(() => Sui.validateAddress('abc')).toThrow('Invalid Sui address');
    expect(() => Sui.validateAddress('0xzz')).toThrow('Invalid Sui address');
    expect(() => Sui.validateAddress('')).toThrow('Invalid Sui address');
  });
});

describe('Sui token balances', () => {
  let sui: Sui;

  beforeEach(() => {
    sui = freshSui();
    jest.spyOn(sui, 'getTokenList').mockResolvedValue([
      { chainId: 1, address: '0x2::sui::SUI', name: 'Sui', symbol: 'SUI', decimals: 9 },
      { chainId: 1, address: '0xdba34672::usdc::USDC', name: 'USD Coin', symbol: 'USDC', decimals: 6 },
    ] as any);
  });

  it('aggregates coin balances and applies token decimals', async () => {
    (sui as any).graphql = graphqlWith({
      address: {
        balances: {
          nodes: [
            {
              coinType: { repr: '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI' },
              totalBalance: '7430197323',
            },
            {
              coinType: { repr: '0x00000000000000000000000000000000000000000000000000000000dba34672::usdc::USDC' },
              totalBalance: '3391739',
            },
          ],
        },
      },
    });

    const balances = await sui.getTokenBalances(OWNER);
    expect(balances).toEqual([
      { key: 'SUI', symbol: 'SUI', address: '0x2::sui::SUI', balance: 7.430197323 },
      { key: 'USDC', symbol: 'USDC', address: '0xdba34672::usdc::USDC', balance: 3.391739 },
    ]);
    expect(await sui.getSuiBalance(OWNER)).toBe(7.430197323);
  });

  it('returns zero for tokens with no balance', async () => {
    (sui as any).graphql = graphqlWith({ address: { balances: { nodes: [] } } });
    const balances = await sui.getTokenBalances(OWNER);
    expect(balances.map((entry) => entry.balance)).toEqual([0, 0]);
  });

  it('surfaces GraphQL errors', async () => {
    (sui as any).graphql = graphqlWith({ address: null }, [{ message: 'balance boom' }]);
    await expect(sui.getTokenBalances(OWNER)).rejects.toThrow('balance boom');
  });

  it('limits the response to the requested tokens', async () => {
    (sui as any).graphql = graphqlWith({ address: { balances: { nodes: [] } } });
    const balances = await sui.getTokenBalances(OWNER, ['USDC']);
    expect(balances).toHaveLength(1);
    expect(balances[0].symbol).toBe('USDC');
  });
});

describe('Sui gas coin selection', () => {
  let sui: Sui;

  beforeEach(() => {
    sui = freshSui();
  });

  it('picks the largest SUI coin object', async () => {
    (sui as any).graphql = graphqlWith({ objects: { nodes: [gasNode('100', '0x1'), gasNode('900', '0x2')] } });
    await expect(sui.getGasCoinRef(OWNER)).resolves.toMatchObject({ objectId: '0x2', version: '7' });
  });

  it('filters out coins below the requested balance', async () => {
    (sui as any).graphql = graphqlWith({ objects: { nodes: [gasNode('100', '0x1'), gasNode('900', '0x2')] } });
    await expect(sui.getGasCoinRef(OWNER, 500n)).resolves.toMatchObject({ objectId: '0x2' });
  });

  it('throws when no coin can cover the gas', async () => {
    (sui as any).graphql = graphqlWith({ objects: { nodes: [gasNode('1', '0x1')] } });
    await expect(sui.getGasCoinRef(OWNER, 1000n)).rejects.toThrow('No SUI gas coin');
  });

  it('surfaces GraphQL errors', async () => {
    (sui as any).graphql = graphqlWith({ objects: { nodes: [] } }, [{ message: 'gas boom' }]);
    await expect(sui.getGasCoinRef(OWNER)).rejects.toThrow('gas boom');
  });
});

describe('Sui chain status', () => {
  it('reports chain, network, checkpoint height and swap provider', async () => {
    const sui = freshSui();
    (sui as any).graphql = graphqlWith({ checkpoints: { nodes: [{ sequenceNumber: 123456 }] } });
    const status = await sui.getStatus();
    expect(status).toMatchObject({
      chain: 'sui',
      network: 'mainnet',
      currentBlockNumber: 123456,
      nativeCurrency: 'SUI',
      swapProvider: 'cetus',
      rpcProvider: 'sui-graphql',
    });
    expect(status.rpcUrl).toContain('mainnet');
  });

  it('falls back to zero when no checkpoint is returned', async () => {
    const sui = freshSui();
    (sui as any).graphql = graphqlWith({ checkpoints: { nodes: [] } });
    expect((await sui.getStatus()).currentBlockNumber).toBe(0);
  });

  it('surfaces checkpoint query errors', async () => {
    const sui = freshSui();
    (sui as any).graphql = graphqlWith({ checkpoints: { nodes: [] } }, [{ message: 'checkpoint boom' }]);
    await expect(sui.getCurrentBlockNumber()).rejects.toThrow('checkpoint boom');
  });
});

describe('Sui gas estimation', () => {
  it('converts the reference gas price into a fee', async () => {
    const sui = freshSui();
    (sui as any).grpc = { core: { getReferenceGasPrice: jest.fn().mockResolvedValue({ referenceGasPrice: 1000n }) } };
    const estimate = await sui.estimateGas();
    expect(estimate.feePerComputeUnit).toBe(1000);
    expect(estimate.computeUnits).toBe(10_000_000);
    // 1000 MIST/unit * 10M units = 10 SUI
    expect(estimate.fee).toBeCloseTo(10, 12);
    expect(estimate.feeAsset).toBe('SUI');
  });

  it('accepts a bare bigint gas price', async () => {
    const sui = freshSui();
    (sui as any).grpc = { core: { getReferenceGasPrice: jest.fn().mockResolvedValue(250n) } };
    expect((await sui.estimateGas()).feePerComputeUnit).toBe(250);
  });
});

describe('Sui transaction status', () => {
  it('maps effects to the shared status codes', () => {
    const sui = freshSui();
    expect(sui.getTransactionStatusCode(null)).toBe(TransactionStatusCode.NOT_FOUND);
    expect(sui.getTransactionStatusCode({ effects: { status: { success: true } } })).toBe(
      TransactionStatusCode.CONFIRMED,
    );
    expect(sui.getTransactionStatusCode({ effects: { status: { success: false } } })).toBe(
      TransactionStatusCode.FAILED,
    );
  });
});

describe('Sui transaction simulation and execution', () => {
  let sui: Sui;
  let keypair: Ed25519Keypair;

  beforeEach(() => {
    sui = freshSui();
    keypair = Ed25519Keypair.generate();
    jest.spyOn(sui, 'getWallet').mockResolvedValue(keypair);
    (sui as any).graphql = graphqlWith({ objects: { nodes: [gasNode('50000000')] } });
    (sui as any).grpc = {
      core: { getReferenceGasPrice: jest.fn().mockResolvedValue({ referenceGasPrice: 1000n }) },
      transactionExecutionService: {
        simulateTransaction: jest.fn(),
        executeTransaction: jest.fn(),
      },
      ledgerService: { getTransaction: jest.fn() },
    };
  });

  it('simulates a transaction and returns the effects', async () => {
    (sui as any).grpc.transactionExecutionService.simulateTransaction.mockResolvedValue({
      response: {
        transaction: { digest: '0xdigest', effects: { status: { success: true }, gasUsed: { computationCost: 1n } } },
      },
    });

    const tx = new Transaction();
    const result = await sui.simulateTransaction(tx, OWNER);
    expect(result.effects.status.success).toBe(true);
    expect((sui as any).grpc.transactionExecutionService.simulateTransaction).toHaveBeenCalledTimes(1);
  });

  it('throws when simulation reports a failure', async () => {
    (sui as any).grpc.transactionExecutionService.simulateTransaction.mockResolvedValue({
      response: { transaction: { effects: { status: { success: false, error: 'MoveAbort' } } } },
    });
    await expect(sui.simulateTransaction(new Transaction(), OWNER)).rejects.toThrow('MoveAbort');
  });

  it('throws when simulation returns no transaction', async () => {
    (sui as any).grpc.transactionExecutionService.simulateTransaction.mockResolvedValue({ response: {} });
    await expect(sui.simulateTransaction(new Transaction(), OWNER)).rejects.toThrow('no transaction');
  });

  it('signs, executes and reports the digest and net fee', async () => {
    (sui as any).grpc.transactionExecutionService.executeTransaction.mockResolvedValue({
      response: {
        transaction: {
          digest: '0xdigest',
          effects: {
            status: { success: true },
            gasUsed: { computationCost: 100n, storageCost: 200n, storageRebate: 50n },
          },
        },
      },
    });

    const { signature, fee } = await sui.sendAndConfirmTransactionForWallet(new Transaction(), OWNER);
    expect(signature).toBe('0xdigest');
    expect(fee).toBeCloseTo(250 / 1e9, 15);
  });

  it('throws when execution reports a failure', async () => {
    (sui as any).grpc.transactionExecutionService.executeTransaction.mockResolvedValue({
      response: { transaction: { effects: { status: { success: false, error: 'insufficient gas' } } } },
    });
    await expect(sui.sendAndConfirmTransactionForWallet(new Transaction(), OWNER)).rejects.toThrow('insufficient gas');
  });

  it('throws when execution returns no transaction', async () => {
    (sui as any).grpc.transactionExecutionService.executeTransaction.mockResolvedValue({ response: {} });
    await expect(sui.sendAndConfirmTransactionForWallet(new Transaction(), OWNER)).rejects.toThrow('no transaction');
  });
});

describe('Sui.getTransaction', () => {
  it('returns the transaction when the ledger has it', async () => {
    const sui = freshSui();
    const getTransaction = jest.fn().mockResolvedValue({ response: { transaction: { digest: '0xdigest' } } });
    (sui as any).grpc = { ledgerService: { getTransaction } };
    expect(await sui.getTransaction('0xdigest')).toEqual({ digest: '0xdigest' });
    expect(getTransaction.mock.calls[0][0].readMask.paths).toContain('checkpoint');
  });

  it('returns null when the ledger lookup fails', async () => {
    const sui = freshSui();
    (sui as any).grpc = { ledgerService: { getTransaction: jest.fn().mockRejectedValue(new Error('not found')) } };
    expect(await sui.getTransaction('0xmissing')).toBeNull();
  });
});

describe('Sui wallet secrets', () => {
  it('round-trips a secret through encrypt/decrypt', async () => {
    const sui = freshSui();
    const encrypted = await sui.encrypt('super-secret', 'passphrase');
    expect(encrypted).not.toContain('super-secret');
    await expect(sui.decrypt(encrypted, 'passphrase')).resolves.toBe('super-secret');
  });

  it('rejects a wrong passphrase', async () => {
    const sui = freshSui();
    const encrypted = await sui.encrypt('super-secret', 'passphrase');
    await expect(sui.decrypt(encrypted, 'wrong')).rejects.toBeDefined();
  });

  it('throws when no wallet file exists for an address', async () => {
    const sui = freshSui();
    await expect(sui.getWallet('0x000000000000000000000000000000000000000000000000000000000000dead')).rejects.toThrow(
      'No Sui wallet found',
    );
  });

  it('detects legacy keystores', () => {
    const sui = freshSui();
    expect(typeof sui.isLegacyKeystore('{}')).toBe('boolean');
  });
});
