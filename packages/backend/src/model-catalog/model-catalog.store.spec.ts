import { ModelCatalogStore } from './model-catalog.store';

describe('ModelCatalogStore', () => {
  const url = 'https://catalog.example/v1/catalog';
  const signed = { body: '{"name":"é"}', signature: 'ed25519:a:b', etag: '"1"' };

  it('gives back the document byte for byte, compressed in between', async () => {
    const upsert = jest.fn();
    const findOne = jest.fn(async () => upsert.mock.calls[0]?.[0] ?? null);
    const store = new ModelCatalogStore({ upsert, findOne } as never);
    expect(await store.load(url, 1000)).toBeNull();
    await store.save(url, signed);
    expect(upsert.mock.calls[0][0].body.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    expect(upsert.mock.calls[0][1]).toEqual(['id']);
    expect(await store.load(url, 1000)).toEqual(signed);
    expect(findOne).toHaveBeenLastCalledWith({ where: { id: 'current', url } });
  });

  it('refuses a stored document larger than the limit', async () => {
    const upsert = jest.fn();
    const store = new ModelCatalogStore({
      upsert,
      findOne: async () => upsert.mock.calls[0][0],
    } as never);
    await store.save(url, { ...signed, body: 'x'.repeat(5000) });
    await expect(store.load(url, 1000)).rejects.toThrow();
  });
});
