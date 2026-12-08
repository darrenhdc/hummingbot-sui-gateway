export type NetworkName = 'mainnet' | 'testnet';

export interface PackageConfig {
  packageId: string;
  publishedAt: string;
}

export interface PoolConfig {
  objectId: string;
  coinTypeA: string;
  coinTypeB: string;
  tickSpacing: number;
}

export interface NetworkConfig {
  network: NetworkName;
  graphqlUrl: string;
  grpcUrl: string;
  integrate: PackageConfig;
  clmmPool: PackageConfig & {
    globalConfigId: string;
    positionType: string;
    /** `global_vault_id` of the Cetus clmm config, required by `collect_reward`. */
    globalVaultId: string;
  };
  pools: {
    usdcSui: PoolConfig;
  };
  usdcFaucet?: {
    packageId: string;
    supplyId: string;
  };
}

export interface PoolSnapshot {
  objectId: string;
  version: string;
  digest: string;
  initialSharedVersion: number;
  type: string;
  coinTypeA: string;
  coinTypeB: string;
  tickSpacing: number;
  feeRate: number;
  liquidity: bigint;
  currentTick: number;
  currentSqrtPrice: bigint;
  /** Rewarder coin types configured on the pool, from `rewarder_manager.rewarders`. */
  rewardCoinTypes: string[];
}

export interface OwnedPosition {
  objectId: string;
  version: string;
  digest: string;
  type: string;
  fields: Record<string, unknown>;
}

/** A fully-resolved owned object reference, accepted by `tx.objectRef(...)`. */
export interface SuiObjectRef {
  objectId: string;
  version: string;
  digest: string;
}

/** A shared object reference, accepted by `tx.sharedObjectRef(...)`. */
export interface SuiSharedRef {
  objectId: string;
  initialSharedVersion: number;
  mutable: boolean;
}
