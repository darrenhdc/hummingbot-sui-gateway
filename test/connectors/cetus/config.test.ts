import { NETWORKS, SUI_COIN_TYPE } from '../../../src/connectors/cetus/core/config';
import { CetusConfigDefaults } from '../../../src/connectors/cetus/cetus.config';
import { getDefaultNetwork, getDefaultWallet, getNetworkConfig, suiNetworks } from '../../../src/chains/sui/sui.config';
import { ConfigManagerV2 } from '../../../src/services/config-manager-v2';

describe('Cetus network config', () => {
  it('keeps mainnet and testnet package pairs internally consistent', () => {
    for (const network of ['mainnet', 'testnet'] as const) {
      const config = NETWORKS[network];
      // Every publishedAt must be a canonical 32-byte object id.
      expect(config.integrate.publishedAt).toMatch(/^0x[0-9a-f]{64}$/);
      expect(config.clmmPool.publishedAt).toMatch(/^0x[0-9a-f]{64}$/);
      expect(config.clmmPool.globalConfigId).toMatch(/^0x[0-9a-f]{64}$/);
      expect(config.clmmPool.globalVaultId).toMatch(/^0x[0-9a-f]{64}$/);
      // The Position type is defined by the clmm_pool package.
      expect(config.clmmPool.positionType).toContain(config.clmmPool.packageId);
      expect(config.clmmPool.positionType).toContain('::position::Position');
      // Pool sides are USDC and native SUI.
      expect(config.pools.usdcSui.coinTypeA).toContain('::usdc::USDC');
      expect(config.pools.usdcSui.coinTypeB).toBe(SUI_COIN_TYPE);
      expect(config.pools.usdcSui.tickSpacing).toBeGreaterThan(0);
    }
  });

  it('never mixes mainnet and testnet object ids', () => {
    expect(NETWORKS.mainnet.pools.usdcSui.objectId).not.toBe(NETWORKS.testnet.pools.usdcSui.objectId);
    expect(NETWORKS.mainnet.clmmPool.globalConfigId).not.toBe(NETWORKS.testnet.clmmPool.globalConfigId);
    expect(NETWORKS.mainnet.integrate.publishedAt).not.toBe(NETWORKS.testnet.integrate.publishedAt);
  });

  it('points both networks at distinct GraphQL and gRPC endpoints', () => {
    expect(NETWORKS.mainnet.graphqlUrl).toContain('mainnet');
    expect(NETWORKS.testnet.graphqlUrl).toContain('testnet');
    expect(NETWORKS.mainnet.grpcUrl).not.toBe(NETWORKS.testnet.grpcUrl);
  });
});

describe('CetusConfigDefaults', () => {
  it('scopes the pool whitelist per network', () => {
    expect(CetusConfigDefaults.networks.mainnet.allowedPools).toEqual([NETWORKS.mainnet.pools.usdcSui.objectId]);
    expect(CetusConfigDefaults.networks.testnet.allowedPools).toEqual([NETWORKS.testnet.pools.usdcSui.objectId]);
    expect(CetusConfigDefaults.networks.mainnet.allowedPools).not.toEqual(
      CetusConfigDefaults.networks.testnet.allowedPools,
    );
    expect(CetusConfigDefaults.networks.devnet.allowedPools).toEqual([]);
  });

  it('exposes sane defaults', () => {
    expect(CetusConfigDefaults.slippagePct).toBeGreaterThan(0);
    expect(CetusConfigDefaults.minGasReserveSui).toBeGreaterThan(0);
    expect(CetusConfigDefaults.maxPositionNotionalUsd).toBeGreaterThan(0);
  });
});

describe('Sui network config', () => {
  it('lists mainnet, testnet and devnet', () => {
    expect(suiNetworks).toEqual(['mainnet', 'testnet', 'devnet']);
  });

  it('returns endpoint config for each network and rejects unknown ones', () => {
    expect(getNetworkConfig('mainnet').numericChainId).toBe(1);
    expect(getNetworkConfig('testnet').numericChainId).toBe(2);
    expect(getNetworkConfig('devnet').numericChainId).toBe(3);
    expect(() => getNetworkConfig('regnet')).toThrow('Unsupported Sui network');
  });

  it('defaults to mainnet when no default network is configured', () => {
    expect(getDefaultNetwork()).toBe('mainnet');
  });

  it('reads the configured default network and wallet', () => {
    const spy = jest.spyOn(ConfigManagerV2, 'getInstance').mockReturnValue({
      get: jest.fn().mockImplementation((key: string) => (key === 'sui.defaultWallet' ? '0xwallet' : 'testnet')),
    } as any);
    expect(getDefaultNetwork()).toBe('testnet');
    expect(getDefaultWallet()).toBe('0xwallet');
    spy.mockRestore();
  });

  it('returns no default wallet when the setting is blank', () => {
    const spy = jest
      .spyOn(ConfigManagerV2, 'getInstance')
      .mockReturnValue({ get: jest.fn().mockReturnValue('') } as any);
    expect(getDefaultWallet()).toBeUndefined();
    spy.mockRestore();
  });
});
