import { describe, it, expect, vi, afterEach } from 'vitest';
import type { AssetRef } from '@vn-engine/shared-types';
import { ForeignAssetBlobCache } from '../src/adapters/PreviewBridgeAdapter';

const PLAYER_ORIGIN = 'http://localhost:3000';

function makeAsset(id: string, storageUrl: string): AssetRef {
  return {
    id,
    category: 'background',
    ext: 'png',
    storageUrl,
    sizeBytes: 128,
  };
}

function setupUrlMocks() {
  if (typeof URL.createObjectURL !== 'function') {
    URL.createObjectURL = vi.fn();
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    URL.revokeObjectURL = vi.fn();
  }
  let counter = 0;
  const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    counter += 1;
    return `${'blob:' + PLAYER_ORIGIN}/local-${counter}`;
  });
  const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  return { createObjectURLSpy, revokeObjectURLSpy };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('ForeignAssetBlobCache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('BC-01: hydrate cùng danh sách 2 lần chỉ gọi requestAssetBlob 1 lần mỗi asset, lần 2 trả cùng URL cục bộ', async () => {
    const { createObjectURLSpy, revokeObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const assets = [
      makeAsset('bg_room', 'blob:http://localhost:3001/room-1'),
      makeAsset('spr_alice', 'blob:http://localhost:3001/alice-1'),
    ];
    const bridge = {
      requestAssetBlob: vi.fn(
        async (assetId: string) => new Blob([assetId], { type: 'image/png' }),
      ),
    };

    const first = await cache.hydrate(assets, bridge, PLAYER_ORIGIN);
    const second = await cache.hydrate(assets, bridge, PLAYER_ORIGIN);

    expect(bridge.requestAssetBlob).toHaveBeenCalledTimes(2);
    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();

    expect(first[0]?.storageUrl).toBe(`blob:${PLAYER_ORIGIN}/local-1`);
    expect(first[1]?.storageUrl).toBe(`blob:${PLAYER_ORIGIN}/local-2`);
    expect(second[0]?.storageUrl).toBe(first[0]?.storageUrl);
    expect(second[1]?.storageUrl).toBe(first[1]?.storageUrl);
  });

  it('BC-02: hai lần hydrate chạy song song cùng khoá chỉ gọi requestAssetBlob 1 lần', async () => {
    const { createObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const deferred = createDeferred<Blob | null>();
    const bridge = {
      requestAssetBlob: vi.fn(() => deferred.promise),
    };
    const assets = [makeAsset('bg_shared', 'blob:http://localhost:3001/shared-1')];

    const firstPromise = cache.hydrate(assets, bridge, PLAYER_ORIGIN);
    const secondPromise = cache.hydrate(assets, bridge, PLAYER_ORIGIN);

    expect(bridge.requestAssetBlob).toHaveBeenCalledTimes(1);

    deferred.resolve(new Blob(['shared'], { type: 'image/png' }));
    const [first, second] = await Promise.all([firstPromise, secondPromise]);

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(first[0]?.storageUrl).toBe(second[0]?.storageUrl);
    expect(first[0]?.storageUrl).toBe(`blob:${PLAYER_ORIGIN}/local-1`);
  });

  it('BC-03: đổi storageUrl của một asset (đổi file) thì tải lại asset đó và thu hồi URL cục bộ cũ của nó', async () => {
    const { revokeObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const bridge = {
      requestAssetBlob: vi.fn(
        async (assetId: string) => new Blob([assetId], { type: 'image/png' }),
      ),
    };

    const first = await cache.hydrate(
      [makeAsset('bg_room', 'blob:http://localhost:3001/v1')],
      bridge,
      PLAYER_ORIGIN,
    );
    const oldLocalUrl = first[0]?.storageUrl;

    const second = await cache.hydrate(
      [makeAsset('bg_room', 'blob:http://localhost:3001/v2')],
      bridge,
      PLAYER_ORIGIN,
    );
    const newLocalUrl = second[0]?.storageUrl;

    expect(bridge.requestAssetBlob).toHaveBeenCalledTimes(2);
    expect(newLocalUrl).not.toBe(oldLocalUrl);
    expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith(oldLocalUrl);
  });

  it('BC-04: asset bị bỏ khỏi danh sách thì URL cục bộ của nó bị thu hồi', async () => {
    const { revokeObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const bridge = {
      requestAssetBlob: vi.fn(
        async (assetId: string) => new Blob([assetId], { type: 'image/png' }),
      ),
    };

    const assetKeep = makeAsset('bg_keep', 'blob:http://localhost:3001/keep');
    const assetDrop = makeAsset('bg_drop', 'blob:http://localhost:3001/drop');

    const first = await cache.hydrate([assetKeep, assetDrop], bridge, PLAYER_ORIGIN);
    const keepUrl = first[0]?.storageUrl;
    const dropUrl = first[1]?.storageUrl;

    await cache.hydrate([assetKeep], bridge, PLAYER_ORIGIN);

    expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith(dropUrl);
    expect(revokeObjectURLSpy).not.toHaveBeenCalledWith(keepUrl);
  });

  it('BC-05: requestAssetBlob trả null thì asset giữ storageUrl gốc và lần sau gọi lại', async () => {
    const { createObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const originalUrl = 'blob:http://localhost:3001/retry-asset';
    const assets = [makeAsset('bg_retry', originalUrl)];

    const bridge = {
      requestAssetBlob: vi
        .fn<() => Promise<Blob | null>>()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(new Blob(['ok'], { type: 'image/png' })),
    };

    const first = await cache.hydrate(assets, bridge, PLAYER_ORIGIN);
    expect(first[0]?.storageUrl).toBe(originalUrl);
    expect(createObjectURLSpy).not.toHaveBeenCalled();

    const second = await cache.hydrate(assets, bridge, PLAYER_ORIGIN);
    expect(bridge.requestAssetBlob).toHaveBeenCalledTimes(2);
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(second[0]?.storageUrl).toBe(`blob:${PLAYER_ORIGIN}/local-1`);
  });

  it('BC-06: lần hydrate cũ xong sau lần mới (lần mới không chứa asset X nhưng lần cũ có, hoặc ngược lại) không thu hồi URL mà lần mới đang dùng', async () => {
    const { revokeObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const slowDeferred = createDeferred<Blob | null>();

    const assetX = makeAsset('bg_x', 'blob:http://localhost:3001/x');
    const assetY = makeAsset('bg_y', 'blob:http://localhost:3001/y');

    const bridge = {
      requestAssetBlob: vi.fn((assetId: string) => {
        if (assetId === 'bg_x') {
          return slowDeferred.promise;
        }
        return Promise.resolve(new Blob([assetId], { type: 'image/png' }));
      }),
    };

    // Lần cũ (chứa X) chạy chậm hơn lần mới (chứa Y, không chứa X)
    const oldPromise = cache.hydrate([assetX], bridge, PLAYER_ORIGIN);
    const newResult = await cache.hydrate([assetY], bridge, PLAYER_ORIGIN);
    const localUrlY = newResult[0]?.storageUrl;

    expect(localUrlY).toBe(`blob:${PLAYER_ORIGIN}/local-1`);
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();

    slowDeferred.resolve(new Blob(['x'], { type: 'image/png' }));
    await oldPromise;

    // Lần cũ hoàn tất muộn không được thu hồi URL của lần mới
    expect(revokeObjectURLSpy).not.toHaveBeenCalledWith(localUrlY);
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();
  });

  it('BC-07: asset có storageUrl không phải blob ngoại (http, data:, blob cùng origin) không gọi requestAssetBlob và không bị thu hồi', async () => {
    const { createObjectURLSpy, revokeObjectURLSpy } = setupUrlMocks();
    const cache = new ForeignAssetBlobCache();
    const bridge = {
      requestAssetBlob: vi.fn(async () => new Blob(['unused'], { type: 'image/png' })),
    };

    const httpUrl = 'https://cdn.example.com/bg.png';
    const dataUrl = 'data:image/png;base64,AAAA';
    const sameOriginBlobUrl = `blob:${PLAYER_ORIGIN}/same-origin-1`;

    const assets = [
      makeAsset('bg_http', httpUrl),
      makeAsset('bg_data', dataUrl),
      makeAsset('bg_local', sameOriginBlobUrl),
      makeAsset('bg_empty', ''),
    ];

    const first = await cache.hydrate(assets, bridge, PLAYER_ORIGIN);
    await cache.hydrate([], bridge, PLAYER_ORIGIN);

    expect(bridge.requestAssetBlob).not.toHaveBeenCalled();
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();

    expect(first[0]?.storageUrl).toBe(httpUrl);
    expect(first[1]?.storageUrl).toBe(dataUrl);
    expect(first[2]?.storageUrl).toBe(sameOriginBlobUrl);
    expect(first[3]?.storageUrl).toBe('');
  });
});
