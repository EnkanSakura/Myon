import type {
  KVNamespace,
  R2Bucket,
  R2Object,
} from '@cloudflare/workers-types';
import { describe, expect, it } from 'vitest';
import {
  decodeMediaId,
  encodeMediaId,
  MAX_UPLOAD_BYTES,
  type MediaError,
  readMediaCount,
  storeMedia,
} from '../../src/media';
import type { AppBindings } from '../../src/types';

/** 够用的 R2 桩：readMediaCount 只需要 list；KV 用于数量缓存。 */
function createMediaEnv(keys: string[] = []) {
  const objects = keys.map(
    (key) =>
      ({
        key,
        size: 100,
        uploaded: new Date('2026-10-20T00:00:00.000Z'),
        httpMetadata: { contentType: 'image/png' },
      }) as unknown as R2Object,
  );
  const kvData = new Map<string, string>();

  const bucket = {
    list: async () => ({ objects, truncated: false }),
  };
  const settings = {
    get: async (key: string, type?: string) => {
      const raw = kvData.get(key);
      if (raw === undefined) return null;
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    put: async (key: string, value: string) => {
      kvData.set(key, value);
    },
    delete: async (key: string) => {
      kvData.delete(key);
    },
  };

  return {
    env: {
      MEDIA: bucket as unknown as R2Bucket,
      SETTINGS: settings as unknown as KVNamespace,
    } as unknown as AppBindings,
    kvData,
  };
}

describe('media id encoding', () => {
  it('round-trips keys through a URL-safe id', () => {
    const key = 'uploads/202610/鬼之根付.webp';
    const id = encodeMediaId(key);
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeMediaId(id)).toBe(key);
  });

  it('returns null for malformed ids', () => {
    expect(decodeMediaId('***')).toBeNull();
  });
});

describe('storeMedia validation', () => {
  it('rejects empty, unsupported and oversized files before touching R2 / D1', async () => {
    const env = {} as AppBindings;
    await expect(
      storeMedia(env, new File([], 'empty.webp', { type: 'image/webp' })),
    ).rejects.toMatchObject({
      code: 'empty_file',
    } satisfies Partial<MediaError>);
    await expect(
      storeMedia(env, new File(['x'], 'note.txt', { type: 'text/plain' })),
    ).rejects.toMatchObject({
      code: 'unsupported_type',
    } satisfies Partial<MediaError>);
    await expect(
      storeMedia(env, new File(['x'], 'photo.jpg', { type: 'image/jpeg' })),
    ).rejects.toMatchObject({
      code: 'unsupported_type',
    } satisfies Partial<MediaError>);
    await expect(
      storeMedia(env, new File(['x'], 'anim.gif', { type: 'image/gif' })),
    ).rejects.toMatchObject({
      code: 'unsupported_type',
    } satisfies Partial<MediaError>);

    const huge = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    await expect(
      storeMedia(env, new File([huge], 'huge.webp', { type: 'image/webp' })),
    ).rejects.toMatchObject({
      code: 'too_large',
    } satisfies Partial<MediaError>);
  });

  it('rejects spoofed WebP/AVIF bytes and invalid SVG markup', async () => {
    const env = {} as AppBindings;
    await expect(
      storeMedia(
        env,
        new File(['not-a-webp'], 'fake.webp', { type: 'image/webp' }),
      ),
    ).rejects.toMatchObject({
      code: 'unsupported_type',
    } satisfies Partial<MediaError>);

    await expect(
      storeMedia(
        env,
        new File(['not-an-avif-payload'], 'fake.avif', { type: 'image/avif' }),
      ),
    ).rejects.toMatchObject({
      code: 'unsupported_type',
    } satisfies Partial<MediaError>);

    await expect(
      storeMedia(
        env,
        new File(['<html><body>hi</body></html>'], 'bad.svg', {
          type: 'image/svg+xml',
        }),
      ),
    ).rejects.toMatchObject({
      code: 'unsupported_type',
    } satisfies Partial<MediaError>);
  });

  it('sanitizes SVG uploads before storing to R2', async () => {
    let storedBytes: ArrayBuffer | null = null;
    const bucket = {
      put: async (_key: string, value: ArrayBuffer) => {
        storedBytes = value;
      },
    };
    const db = {
      prepare: () => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ success: true, meta: {} }),
          all: async () => ({ results: [], success: true, meta: {} }),
          raw: async () => [],
          first: async () => null,
        };
        return stmt;
      },
    };
    const settings = {
      delete: async () => {},
    };
    const env = {
      MEDIA: bucket,
      DB: db,
      SETTINGS: settings,
    } as unknown as AppBindings;

    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)"><script>alert(2)</script><path d="M0 0h24v24H0z" onclick="alert(3)"/></svg>';
    const record = await storeMedia(
      env,
      new File([dirtySvg], 'icon.svg', { type: 'image/svg+xml' }),
    );
    expect(record.mime).toBe('image/svg+xml');
    expect(storedBytes).not.toBeNull();
    const cleaned = new TextDecoder().decode(
      storedBytes as unknown as ArrayBuffer,
    );
    expect(cleaned).not.toContain('<script');
    expect(cleaned).not.toContain('onload');
    expect(cleaned).not.toContain('onclick');
    expect(cleaned).toContain('<path');
    expect(record.size).toBe(new TextEncoder().encode(cleaned).byteLength);
  });
});

describe('readMediaCount', () => {
  it('caches the R2 object count in KV', async () => {
    const { env, kvData } = createMediaEnv(['a.png', 'b.png']);

    expect(await readMediaCount(env)).toBe(2);
    expect(kvData.get('media:count')).toBe('2');

    kvData.set('media:count', '7');
    expect(await readMediaCount(env)).toBe(7);
  });
});
