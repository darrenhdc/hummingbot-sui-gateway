import { FastifyInstance } from 'fastify';

import { PositionInfo } from '../../../schemas/clmm-schema';
import { httpErrors } from '../../../services/error-handler';

import { getPositionInfo } from './positionInfo';
import { resolveCetus } from './utils';

export async function getPositionsOwned(
  fastify: FastifyInstance,
  network: string,
  walletAddress: string,
): Promise<PositionInfo[]> {
  try {
    const cetus = await resolveCetus(network);
    const owner = walletAddress;
    const owned = await cetus.getPositionsOwned(owner);

    const results: PositionInfo[] = [];
    for (const position of owned) {
      try {
        results.push(await getPositionInfo(fastify, network, position.objectId));
      } catch {
        // A position whose pool is not whitelisted is skipped rather than failing the whole
        // listing; the caller still gets every position it is allowed to act on.
      }
    }
    return results;
  } catch (error: any) {
    if (error?.statusCode) throw error;
    throw httpErrors.badRequest(`Invalid wallet address: ${walletAddress}`);
  }
}
