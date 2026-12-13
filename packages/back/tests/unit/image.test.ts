import { describe, expect, it } from 'vitest';
import {
  BANGUMI_COVER_R2_PREFIX,
  bangumiCoverR2Key,
  bangumiUpstreamCandidates,
  isBangumiCoverContentType,
  isBangumiCoverHost,
  normalizeBangumiCoverUrl,
  parseBangumiCoverWidth,
} from '../../src/image';

describe('Bangumi cover URL validation', () => {
  it('accepts Bangumi image hosts over http(s) and strips query/hash', () => {
    expect(
      normalizeBangumiCoverUrl(
        'https://lain.bgm.tv/pic/cover/l/aa/bb/123.jpg?rnd=1#top',
      ),
    ).toBe('https://lain.bgm.tv/pic/cover/l/aa/bb/123.jpg');
    expect(normalizeBangumiCoverUrl('http://bgm.tv/a.jpg')).toContain(
      'http://bgm.tv/a.jpg',
    );
    expect(normalizeBangumiCoverUrl('https://bangumi.tv/a.jpg')).toContain(
      'https://bangumi.tv/a.jpg',
    );
  });

  it('rejects non-Bangumi hosts and unsafe protocols', () => {
    expect(normalizeBangumiCoverUrl('https://evil.example/a.jpg')).toBeNull();
    expect(
      normalizeBangumiCoverUrl('https://bgm.tv.evil.example/a.jpg'),
    ).toBeNull();
    expect(normalizeBangumiCoverUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBangumiCoverUrl('')).toBeNull();
    expect(
      normalizeBangumiCoverUrl('https://user:pass@lain.bgm.tv/pic/a.jpg'),
    ).toBeNull();
    expect(
      normalizeBangumiCoverUrl('https://lain.bgm.tv:8443/pic/a.jpg'),
    ).toBeNull();
  });

  it('matches only exact/subdomain hosts', () => {
    expect(isBangumiCoverHost('bgm.tv')).toBe(true);
    expect(isBangumiCoverHost('lain.bgm.tv')).toBe(true);
    expect(isBangumiCoverHost('bangumi.tv')).toBe(true);
    expect(isBangumiCoverHost('notbgm.tv')).toBe(false);
  });
});

describe('Bangumi cover resize & cache helpers', () => {
  it('validates the cover width whitelist', () => {
    expect(parseBangumiCoverWidth(undefined)).toEqual({
      ok: true,
      width: null,
    });
    expect(parseBangumiCoverWidth('')).toEqual({ ok: true, width: null });
    expect(parseBangumiCoverWidth('240')).toEqual({ ok: true, width: 240 });
    expect(parseBangumiCoverWidth('120')).toEqual({ ok: false });
    expect(parseBangumiCoverWidth('999')).toEqual({ ok: false });
    expect(parseBangumiCoverWidth('abc')).toEqual({ ok: false });
  });

  it('prefers /r/400/ thumbnail before original when width is requested', () => {
    const src = 'https://lain.bgm.tv/pic/cover/l/aa/bb/123.jpg';
    expect(bangumiUpstreamCandidates(src, 240)).toEqual([
      'https://lain.bgm.tv/r/400/pic/cover/l/aa/bb/123.jpg',
      src,
    ]);
    expect(bangumiUpstreamCandidates(src, null)).toEqual([src]);
    const medium = 'https://lain.bgm.tv/pic/cover/m/aa/bb/123.jpg';
    expect(bangumiUpstreamCandidates(medium, 240)).toEqual([medium]);
  });

  it('builds deterministic R2 keys under the internal cache prefix', async () => {
    const src = 'https://lain.bgm.tv/pic/cover/l/aa/bb/123.jpg';
    const key = await bangumiCoverR2Key(src, 240);
    expect(key).toMatch(
      new RegExp(`^${BANGUMI_COVER_R2_PREFIX}[0-9a-f]{64}-w240\\.webp$`),
    );
    expect(await bangumiCoverR2Key(src, 240)).toBe(key);
  });
});

describe('Bangumi cover content type', () => {
  it('accepts image responses and missing content-type', () => {
    expect(isBangumiCoverContentType('image/jpeg')).toBe(true);
    expect(isBangumiCoverContentType('image/webp; charset=binary')).toBe(true);
    expect(isBangumiCoverContentType(null)).toBe(true);
  });

  it('rejects non-image responses', () => {
    expect(isBangumiCoverContentType('text/html')).toBe(false);
    expect(isBangumiCoverContentType('application/json')).toBe(false);
  });
});
