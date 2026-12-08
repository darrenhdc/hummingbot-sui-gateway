import { normalizeStructTag } from '@mysten/sui/utils';

import { Sui } from '../../chains/sui/sui';
import { getNetworkConfig } from '../../chains/sui/sui.config';
import { logger } from '../../services/logger';

import { NETWORKS } from './core/config';
import { readPool, listPositionsOwned } from './core/ptb/pool';
import type { NetworkName, NetworkConfig, OwnedPosition, PoolSnapshot } from './core/types';
import { CetusConfigDefaults } from './cetus.config';

/**
 * Cetus CLMM connector.
 *
 * This class deliberately contains no protocol SDK. Every write path is a raw Programmable
 * Transaction Block built from the Move surface documented in `docs/01-cetus-move-surface.md`,
 * which keeps the connector independent of `@cetusprotocol/cetus-sui-clmm-sdk` (unmaintained
 * since 2025-02 and bound to the retired JSON-RPC stack).
 */
export class Cetus {
  private static _instances: Record<string, Cetus> = {};

  public network: string;
  public sui: Sui;
  public core: NetworkConfig;

  private constructor(network: string) {
    this.network = network;
    this.sui = Sui.getInstance(network);
    this.core = NETWORKS[network as NetworkName];
    if (!this.core) throw new Error(`Unsupported Cetus network: ${network}`);
  }

  public static getInstance(network: string): Cetus {
    if (!Cetus._instances[network]) {
      Cetus._instances[network] = new Cetus(network);
    }
    return Cetus._instances[network];
  }

  /** Effective network config, validated against the chain config for this network. */
  public getNetwork(): NetworkConfig {
    // Touch the chain config so a mis-typed network fails loudly at construction time.
    getNetworkConfig(this.network);
    return this.core;
  }

  public isPoolAllowed(poolAddress: string): boolean {
    const settings = CetusConfigDefaults.networks[this.network];
    if (!settings) return false;
    return settings.allowedPools.some((allowed) => allowed.toLowerCase() === poolAddress.toLowerCase());
  }

  /**
   * Sui object ids are canonical 32-byte values; accepting short forms and returning the
   * canonical form keeps the whitelist check meaningful.
   */
  public static normalizeObjectId(id: string): string {
    return `0x${id.replace(/^0x/, '').padStart(64, '0').toLowerCase()}`;
  }

  public static normalizeCoinType(coinType: string): string {
    return normalizeStructTag(coinType);
  }

  public async getPoolSnapshot(poolAddress: string): Promise<PoolSnapshot> {
    return readPool(this.sui.graphql, Cetus.normalizeObjectId(poolAddress));
  }

  public async getPositionsOwned(owner: string): Promise<OwnedPosition[]> {
    return listPositionsOwned(this.sui.graphql, Sui.validateAddress(owner), this.core.clmmPool.positionType);
  }

  public async getPosition(positionAddress: string): Promise<OwnedPosition | null> {
    const all = await this.getPositionsOwnedByObject(positionAddress);
    return all;
  }

  /** Direct object read, used when a caller already knows the Position object id. */
  private async getPositionsOwnedByObject(positionAddress: string): Promise<OwnedPosition | null> {
    const query = `
      query Position($id: SuiAddress!) {
        object(address: $id) {
          address
          version
          digest
          asMoveObject { contents { type { repr } json } }
        }
      }
    `;
    const response = await this.sui.graphql.query<any>({
      query,
      variables: { id: Cetus.normalizeObjectId(positionAddress) },
    });
    if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
    const object = response.data?.object;
    const contents = object?.asMoveObject?.contents;
    if (!object || !contents) return null;
    return {
      objectId: object.address,
      version: String(object.version),
      digest: object.digest,
      type: contents.type.repr,
      fields: contents.json ?? {},
    };
  }

  public logPrefix(): string {
    return `[cetus:${this.network}]`;
  }

  public debug(message: string): void {
    logger.debug(`${this.logPrefix()} ${message}`);
  }
}
