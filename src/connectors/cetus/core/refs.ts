import type { SuiGraphQLClient } from '@mysten/sui/graphql';

import type { SuiObjectRef, SuiSharedRef } from './types';

interface ObjectOwnerQueryResult {
  object?: {
    address: string;
    version: number | string;
    digest: string;
    owner?: { __typename?: string; initialSharedVersion?: number };
  } | null;
}

/**
 * Resolve an owned object to the explicit `{ objectId, version, digest }` reference that
 * `tx.objectRef` needs. The 1.45.2 gRPC client cannot resolve object ids itself, so every
 * owned input has to be resolved before the PTB is built.
 */
export async function getOwnedObjectRef(client: SuiGraphQLClient, objectId: string): Promise<SuiObjectRef> {
  const response = await client.query<ObjectOwnerQueryResult>({
    query: `
      query ObjectRef($id: SuiAddress!) {
        object(address: $id) {
          address
          version
          digest
          owner { __typename }
        }
      }
    `,
    variables: { id: objectId },
  });
  if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
  const object = response.data?.object;
  if (!object) throw new Error(`Object not found: ${objectId}`);
  if (object.owner?.__typename !== 'AddressOwner' && object.owner?.__typename !== 'ObjectOwner') {
    throw new Error(`Object ${objectId} is not owned (${object.owner?.__typename ?? 'unknown'})`);
  }
  return { objectId: object.address, version: String(object.version), digest: object.digest };
}

/**
 * Resolve a shared object to the explicit `{ objectId, initialSharedVersion }` reference
 * that `tx.sharedObjectRef` needs. The GraphQL `Object` type does not expose
 * `initialSharedVersion` at the top level; it lives on the `Shared` owner fragment.
 */
export async function getSharedObjectRef(
  client: SuiGraphQLClient,
  objectId: string,
  mutable = true,
): Promise<SuiSharedRef> {
  const response = await client.query<ObjectOwnerQueryResult>({
    query: `
      query SharedRef($id: SuiAddress!) {
        object(address: $id) {
          address
          owner {
            __typename
            ... on Shared { initialSharedVersion }
          }
        }
      }
    `,
    variables: { id: objectId },
  });
  if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
  const object = response.data?.object;
  if (!object) throw new Error(`Object not found: ${objectId}`);
  if (object.owner?.__typename !== 'Shared' || object.owner.initialSharedVersion == null) {
    throw new Error(`Object ${objectId} is not shared (${object.owner?.__typename ?? 'unknown'})`);
  }
  return {
    objectId: object.address,
    initialSharedVersion: Number(object.owner.initialSharedVersion),
    mutable,
  };
}
