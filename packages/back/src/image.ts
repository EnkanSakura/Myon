import { bangumiCoverWidth, mediaImageQuality } from '@myon/shared';

/** Bangumi 封面代理：只放行 Bangumi 自己的图片域名，避免变成开放代理。 */
const BANGUMI_COVER_HOSTS = ['bgm.tv', 'bangumi.tv'];

/** 上游封面大小上限；超过时拒绝，避免 Worker 内存被异常图片拖垮。 */
export const MAX_BANGUMI_COVER_BYTES = 8 * 1024 * 1024;

/** 封面 URL 内容寻址，可以放心让浏览器与边缘缓存保留一年。 */
export const BANGUMI_COVER_CACHE_SECONDS = 365 * 24 * 60 * 60;

/** 转换不可用时的短缓存：等 Images 绑定就绪后尽快升级到 WebP。 */
export const BANGUMI_COVER_FALLBACK_CACHE_SECONDS = 300;

/** 允许的封面缩放宽度白名单：前后台统一尺寸，避免参数枚举刷爆 R2 / Images 额度。 */
export const BANGUMI_COVER_ALLOWED_WIDTHS: readonly number[] = [
  bangumiCoverWidth,
];

/** 封面缩放导出质量（WebP）。 */
export const BANGUMI_COVER_QUALITY = mediaImageQuality;

/** 内部 R2 派生缓存前缀：媒体库对齐与 /media/* 出口均忽略该前缀。 */
export const INTERNAL_R2_CACHE_PREFIX = '_cache/';

/** 追番封面在 R2 中的二层持久化缓存前缀。 */
export const BANGUMI_COVER_R2_PREFIX = `${INTERNAL_R2_CACHE_PREFIX}bangumi/`;

export function isBangumiCoverHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return BANGUMI_COVER_HOSTS.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

/**
 * 校验并规范化封面源 URL；非 http(s) 或非 Bangumi 域名返回 null。
 * 丢弃查询串与锚点，避免外部拼接随机参数绕过缓存键。
 */
export function normalizeBangumiCoverUrl(
  raw: string | null | undefined,
): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;
  if (!isBangumiCoverHost(url.hostname)) return null;
  url.search = '';
  url.hash = '';
  return url.toString();
}

export type BangumiCoverWidthResult =
  | { ok: true; width: number | null }
  | { ok: false };

/** 解析可选宽度参数 `w`：未传返回 null（保留 v1 原图行为），非白名单返回 ok:false。 */
export function parseBangumiCoverWidth(
  raw: string | null | undefined,
): BangumiCoverWidthResult {
  const value = (raw ?? '').trim();
  if (!value) return { ok: true, width: null };
  if (!/^\d{1,4}$/.test(value)) return { ok: false };
  const width = Number.parseInt(value, 10);
  if (!BANGUMI_COVER_ALLOWED_WIDTHS.includes(width)) return { ok: false };
  return { ok: true, width };
}

/**
 * 计算回源候选 URL：请求缩略尺寸且原图为 Bangumi `/pic/cover/l/` 大图时，
 * 优先向上游拉 400px 缩略图以减少回源带宽与冷启动耗时，失败再回退原图。
 */
export function bangumiUpstreamCandidates(
  target: string,
  width: number | null,
): string[] {
  if (width === null) return [target];
  try {
    const url = new URL(target);
    if (
      url.hostname.toLowerCase() === 'lain.bgm.tv' &&
      url.pathname.startsWith('/pic/cover/l/')
    ) {
      const thumb = new URL(target);
      thumb.pathname = `/r/400${url.pathname}`;
      return [thumb.toString(), target];
    }
  } catch {
    return [target];
  }
  return [target];
}

/** 生成 R2 封面缓存键（按规范化源 URL 的 SHA-256 哈希 + 目标宽度寻址）。 */
export async function bangumiCoverR2Key(
  target: string,
  width: number,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(target),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `${BANGUMI_COVER_R2_PREFIX}${hex}-w${width}.webp`;
}

/** 上游可能返回 image/*，也可能没有 Content-Type；其他类型一律拒绝。 */
export function isBangumiCoverContentType(
  contentType: string | null | undefined,
): boolean {
  if (!contentType) return true;
  return /^(?:image\/|application\/octet-stream)/i.test(contentType);
}
