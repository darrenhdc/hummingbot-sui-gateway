import type { SuiGraphQLClient } from '@mysten/sui/graphql';
import { normalizeStructTag, parseStructTag } from '@mysten/sui/utils';
import { u32ToTick } from '../math/tick';
import type { OwnedPosition, PoolSnapshot } from '../types';

interface PoolQueryResult {
  object?: {
    address: string;
    version: number | string;
    digest: string;
    owner?: { __typename?: string; initialSharedVersion?: number };
    asMoveObject?: {
      contents?: {
        type: { repr: string };
        json: Record<string, any>;
      };
    };
  } | null;
}

export async function readPool(client: SuiGraphQLClient, poolId: string): Promise<PoolSnapshot> {
  const response = await client.query<PoolQueryResult>({
    query: `
      query ReadPool($id: SuiAddress!) {
        object(address: $id) {
          address
          version
          digest
          owner {
            __typename
            ... on Shared { initialSharedVersion }
          }
          asMoveObject { contents { type { repr } json } }
        }
      }
    `,
    variables: { id: poolId },
  });
  if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
  const object = response.data?.object;
  const contents = object?.asMoveObject?.contents;
  if (!object || !contents) throw new Error(`Pool object not found: ${poolId}`);

  const parsedType = parseStructTag(contents.type.repr);
  const [coinTypeA, coinTypeB] = parsedType.typeParams.map((type) =>
    typeof type === 'string' ? type : normalizeStructTag(type),
  );
  if (!coinTypeA || !coinTypeB) throw new Error(`Invalid pool type: ${contents.type.repr}`);

  // `rewarder_manager.rewarders[].reward_coin` is the reward coin type of each configured
  // rewarder; a full close must collect every one of them before `close_position` succeeds.
  const rewarders = contents.json.rewarder_manager?.rewarders ?? [];
  const rewardCoinTypes: string[] = rewarders.map((rewarder: { reward_coin: string }) =>
    normalizeStructTag(`0x${rewarder.reward_coin.replace(/^0x/, '')}`),
  );

  return {
    objectId: object.address,
    version: String(object.version),
    digest: object.digest,
    initialSharedVersion: Number(object.owner?.initialSharedVersion ?? 0),
    type: contents.type.repr,
    coinTypeA,
    coinTypeB,
    tickSpacing: Number(contents.json.tick_spacing),
    feeRate: Number(contents.json.fee_rate),
    liquidity: BigInt(contents.json.liquidity),
    currentTick: u32ToTick(BigInt(contents.json.current_tick_index.bits)),
    currentSqrtPrice: BigInt(contents.json.current_sqrt_price),
    rewardCoinTypes,
  };
}

interface PositionsQueryResult {
  address?: {
    objects?: {
      nodes: Array<{
        address: string;
        version: number | string;
        digest: string;
        // `objects(filter: { type })` returns MoveObject nodes, which expose `contents` directly
        // (unlike `object(address:)`, which returns the Object union and needs `asMoveObject`).
        contents?: {
          type: { repr: string };
          json: Record<string, unknown>;
        };
      }>;
    };
  } | null;
}

export async function listPositionsOwned(
  client: SuiGraphQLClient,
  owner: string,
  positionType: string,
): Promise<OwnedPosition[]> {
  const response = await client.query<PositionsQueryResult>({
    query: `
      query PositionsOwned($owner: SuiAddress!, $type: String!) {
        address(address: $owner) {
          objects(first: 50, filter: { type: $type }) {
            nodes {
              address
              version
              digest
              contents { type { repr } json }
            }
          }
        }
      }
    `,
    variables: { owner, type: positionType },
  });
  if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
  return (response.data?.address?.objects?.nodes ?? []).map((object) => ({
    objectId: object.address,
    version: String(object.version),
    digest: object.digest,
    type: object.contents?.type.repr ?? '',
    fields: object.contents?.json ?? {},
  }));
}
