import { getOwnedObjectRef, getSharedObjectRef } from '../../../src/connectors/cetus/core/refs';

const REF = { address: '0xobj', version: 7, digest: 'digest' };

const clientWith = (data: any, errors?: any[]) => ({
  query: jest.fn().mockResolvedValue({ data, errors }),
});

describe('getOwnedObjectRef', () => {
  it('returns a fully-resolved ref for an address-owned object', async () => {
    const client = clientWith({ object: { ...REF, owner: { __typename: 'AddressOwner' } } });
    await expect(getOwnedObjectRef(client as any, '0xobj')).resolves.toEqual({
      objectId: '0xobj',
      version: '7',
      digest: 'digest',
    });
  });

  it('accepts objects owned by another object', async () => {
    const client = clientWith({ object: { ...REF, owner: { __typename: 'ObjectOwner' } } });
    await expect(getOwnedObjectRef(client as any, '0xobj')).resolves.toMatchObject({ objectId: '0xobj' });
  });

  it('rejects shared objects', async () => {
    const client = clientWith({ object: { ...REF, owner: { __typename: 'Shared' } } });
    await expect(getOwnedObjectRef(client as any, '0xobj')).rejects.toThrow('is not owned');
  });

  it('rejects missing objects', async () => {
    const client = clientWith({ object: null });
    await expect(getOwnedObjectRef(client as any, '0xobj')).rejects.toThrow('Object not found');
  });

  it('surfaces GraphQL errors', async () => {
    const client = clientWith({ object: REF }, [{ message: 'boom' }]);
    await expect(getOwnedObjectRef(client as any, '0xobj')).rejects.toThrow('boom');
  });
});

describe('getSharedObjectRef', () => {
  it('returns the initial shared version and mutability flag', async () => {
    const client = clientWith({
      object: { address: '0xshared', owner: { __typename: 'Shared', initialSharedVersion: 1574190 } },
    });
    await expect(getSharedObjectRef(client as any, '0xshared', true)).resolves.toEqual({
      objectId: '0xshared',
      initialSharedVersion: 1574190,
      mutable: true,
    });
    await expect(getSharedObjectRef(client as any, '0xshared', false)).resolves.toMatchObject({ mutable: false });
  });

  it('rejects objects that are not shared', async () => {
    const client = clientWith({ object: { address: '0xobj', owner: { __typename: 'AddressOwner' } } });
    await expect(getSharedObjectRef(client as any, '0xobj')).rejects.toThrow('is not shared');
  });

  it('rejects shared objects without an initial version', async () => {
    const client = clientWith({ object: { address: '0xobj', owner: { __typename: 'Shared' } } });
    await expect(getSharedObjectRef(client as any, '0xobj')).rejects.toThrow('is not shared');
  });

  it('rejects missing objects', async () => {
    const client = clientWith({ object: null });
    await expect(getSharedObjectRef(client as any, '0xobj')).rejects.toThrow('Object not found');
  });

  it('surfaces GraphQL errors', async () => {
    const client = clientWith({ object: { address: '0xobj' } }, [{ message: 'nope' }]);
    await expect(getSharedObjectRef(client as any, '0xobj')).rejects.toThrow('nope');
  });
});
