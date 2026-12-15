import { z } from 'zod';
import {
  type BangumiCategoryConfigItem,
  bangumiCategoriesSchema,
  defaultBangumiCategories,
  parseBangumiCategories,
} from './bangumi';
import { defaultLocale, getMessages, type Locale } from './i18n';
import { iconifyNamePattern, isIconifyIconName } from './icons';
import {
  type HomeLink,
  type HomeStatView,
  staticHomeStats,
} from './site-config';

/**
 * 站点设置的键、默认值与校验。后台可改，前台与 API 共读同一份。
 *
 * 这里只放「部署后可能还会改」的运行配置（站点身份、页脚、首页图片、联系方式、后记、维护开关）。
 * 首页固定文案、页头标签/说明、统计块、尾页标题/导语都不再进 KV：
 * 文案在 `i18n/zh-CN/`，结构在 `site.config.json`，改文案走代码发布。
 */

export const siteSettingKeys = [
  'site_name',
  'site_subtitle',
  'site_description',
  'site_author',
  'theme_color',
  'footer_tech',
  'footer_icp',
  'footer_rss',
  'footer_email',
  'home_links',
  'home_cover_image',
  'home_p2_figure_a',
  'home_p2_figure_b',
  'home_afterword_body',
  'home_afterword_sign',
  'home_afterword_next',
  'maintenance_enabled',
  'bangumi_categories',
] as const;

export type SiteSettingKey = (typeof siteSettingKeys)[number];
export type SiteSettings = { [K in SiteSettingKey]: string };

/** 站点设置在 Workers KV 里的键：值是一份 { key: value } JSON。 */
export const siteSettingsKvKey = 'site-settings:v1';

/** 默认主题色。改它等于改设计基线，一般只在后台覆盖。 */
export const defaultThemeColor = '#EC88C2';

const homeMessages = getMessages().home;
const homeDefaults = homeMessages.defaults;

/** 首页联系方式默认值：标签、链接与图标都随数组存在 KV 里，后台可改。 */
export const defaultHomeLinks: HomeLink[] = [
  { label: homeDefaults.linkEmailLabel, href: 'mailto:hi@myon.studio' },
  { label: 'GitHub', href: '#' },
  { label: 'Bangumi', href: '#' },
  { label: 'RSS', href: '/articles' },
];

export const defaultSiteSettings: SiteSettings = {
  site_name: homeMessages.title,
  site_subtitle: homeDefaults.siteSubtitle,
  site_description: homeDefaults.siteDescription,
  site_author: homeMessages.title,
  theme_color: defaultThemeColor,
  footer_tech: 'Astro · Cloudflare Workers · D1 · R2',
  footer_icp: homeDefaults.footerIcp,
  footer_rss: '/rss.xml',
  footer_email: 'hi@myon.studio',
  home_links: JSON.stringify(defaultHomeLinks),
  home_cover_image: '/media/cabinet.jpg',
  // 第 2 页两张装饰图：留空表示沿用封面图，保证旧设置视觉零变化。
  home_p2_figure_a: '',
  home_p2_figure_b: '',
  home_afterword_body: homeDefaults.afterwordBody,
  home_afterword_sign: homeDefaults.afterwordSign,
  home_afterword_next: homeDefaults.afterwordNext,
  maintenance_enabled: 'false',
  bangumi_categories: JSON.stringify(defaultBangumiCategories),
};

const text = (max: number) => z.string().max(max);

/** 第 2 页装饰图的路径：留空表示沿用封面图，非空必须是站内路径或 http(s) 链接。 */
const optionalFigurePath = z
  .string()
  .max(300)
  .refine(
    (value) => value === '' || /^(\/|https?:\/\/)/.test(value),
    '装饰图需要是 / 开头的站内路径或 http(s):// 链接；留空则沿用封面图',
  );

/** JSON 数组字符串的校验：后台用行编辑器，最终仍以字符串存 KV。 */
const jsonArrayText = <T extends z.ZodTypeAny>(item: T, maxItems: number) =>
  z
    .string()
    .max(3000)
    .refine((raw) => {
      try {
        const parsed = JSON.parse(raw);
        return (
          Array.isArray(parsed) &&
          parsed.length <= maxItems &&
          parsed.every((entry) => item.safeParse(entry).success)
        );
      } catch {
        return false;
      }
    }, '需要是 JSON 数组');

const homeLinkSchema = z.object({
  label: text(24),
  // 旧版本存过说明文字，校验时继续接受，输出时丢弃
  value: text(60).optional(),
  icon: z
    .string()
    .max(80)
    .regex(iconifyNamePattern, '图标需要是 Iconify 名称，例如 ri:rss-fill')
    .optional(),
  href: z
    .string()
    .max(300)
    .regex(
      /^(\/|https?:\/\/|mailto:|#)/,
      '链接需要是站内路径、http(s)、mailto 或 # 开头',
    ),
});

export const siteSettingsPatchSchema = z
  .object({
    site_name: text(60),
    site_subtitle: text(60),
    site_description: text(200),
    site_author: text(60),
    theme_color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, '主题色需要是 #RRGGBB 形式的十六进制颜色'),
    // 技术支持与备案号允许写多个 <a>，后端白名单过滤后再输出
    footer_tech: text(500),
    footer_icp: text(300),
    footer_rss: z
      .string()
      .max(300)
      .regex(
        /^(\/|https?:\/\/)/,
        'RSS 地址需要是以 / 开头的站内路径或 http(s) 链接',
      ),
    footer_email: text(120),
    home_links: jsonArrayText(homeLinkSchema, 6),
    home_cover_image: z
      .string()
      .max(300)
      .regex(/^(\/|https?:\/\/)/, '封面图需要是站内路径或 http(s) 链接'),
    home_p2_figure_a: optionalFigurePath,
    home_p2_figure_b: optionalFigurePath,
    home_afterword_body: text(600),
    home_afterword_sign: text(120),
    home_afterword_next: text(80),
    maintenance_enabled: z.enum(['true', 'false']),
    bangumi_categories: z
      .string()
      .max(1000)
      .refine((raw) => {
        try {
          return bangumiCategoriesSchema.safeParse(JSON.parse(raw)).success;
        } catch {
          return false;
        }
      }, '作品类别配置格式无效'),
  })
  .partial();

export type SiteSettingsPatch = z.infer<typeof siteSettingsPatchSchema>;

/**
 * 页面 head-title 的统一格式：`页面名 · 站点名 副标题`。
 * 例：首页 · Myon 同人志。
 */
export function formatPageTitle(
  page: string,
  site: Pick<PublicSiteSettings, 'name' | 'subtitle'>,
): string {
  const tail = [site.name, site.subtitle].filter(Boolean).join(' ');
  return tail ? `${page} · ${tail}` : page;
}

/** 首页封面配置：固定文案来自静态资源，图片路径仍来自后台设置。 */
export interface HomeCoverSettings {
  title: string;
  lead: string;
  /** 七页的主标签，长度固定为 7。 */
  pages: string[];
  /** 第 2–6 页页头说明（顺序固定 5 项）；空字符串表示该页不显示。 */
  pageNotes: string[];
  stats: HomeStatView[];
  links: HomeLink[];
  cover: { image: string; badge: string; note: string };
  /** 第 2 页右侧的两张装饰图；后台留空时已回退为封面图。 */
  figures: { a: string; b: string };
}

/** 前台真正需要的那一小部分：站点信息 + 主题色 + 页脚 + 首页封面。 */
export interface PublicSiteSettings {
  /** 站点名，例如 Myon。 */
  name: string;
  /** 作者，页脚版权与后记落款使用。 */
  author: string;
  /** 维护模式：开启后前台返回维护页。 */
  maintenanceEnabled: boolean;
  /** 站点副标题（后台可改），例如 同人志。 */
  subtitle: string;
  /** 站点描述，用于 head-description / SEO。 */
  description: string;
  themeColor: string;
  footerCopyright: string;
  footerTech: string;
  footerIcp: string;
  footerRss: string;
  footerEmail: string;
  home: HomeCoverSettings;
  /** 尾页 / 后记文案。 */
  end: HomeEndSettings;
  /** 追番作品类别的自定义排序与可见性。 */
  bangumiCategories: BangumiCategoryConfigItem[];
}

/** 尾页：左侧感谢语（静态）+ 后记正文（后台可改）。 */
export interface HomeEndSettings {
  title: string;
  lead: string;
  afterword: { body: string; sign: string; next: string };
}

function parseJsonArray<T>(raw: string, fallback: T[]): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0
      ? (parsed as T[])
      : fallback;
  } catch {
    return fallback;
  }
}

function normalizeLinks(links: HomeLink[]): HomeLink[] {
  return links.slice(0, 6).map((link) => {
    // 兼容改版前的数据：图标名曾被填在 iconHtml 字段里（只认 Iconify 名称）。
    const legacy = link as HomeLink & { iconHtml?: unknown };
    const rawIcon = isIconifyIconName(link.icon)
      ? link.icon
      : isIconifyIconName(legacy.iconHtml)
        ? legacy.iconHtml
        : '';
    const icon = rawIcon ? rawIcon.trim().toLowerCase() : '';
    return {
      label: typeof link.label === 'string' ? link.label : '',
      href: typeof link.href === 'string' ? link.href : '#',
      ...(icon ? { icon } : {}),
    };
  });
}

export function toPublicSiteSettings(
  settings: SiteSettings,
  locale: Locale = defaultLocale,
): PublicSiteSettings {
  const messages = getMessages(locale);
  // 兼容旧设置里的 /assets/<key>：图片现在只从 R2 出。
  const coverImage = settings.home_cover_image.replace(
    /^\/assets\//,
    '/media/',
  );
  // 第 2 页装饰图留空时沿用封面图，旧 KV 里没有这两个键时不会变形。
  const figureA =
    settings.home_p2_figure_a.replace(/^\/assets\//, '/media/') || coverImage;
  const figureB =
    settings.home_p2_figure_b.replace(/^\/assets\//, '/media/') || coverImage;
  const author = settings.site_author;
  const footerCopyright = ['©', String(new Date().getFullYear()), author]
    .filter(Boolean)
    .join(' ');

  return {
    name: settings.site_name,
    author,
    maintenanceEnabled: settings.maintenance_enabled === 'true',
    subtitle: settings.site_subtitle,
    description: settings.site_description,
    themeColor: settings.theme_color,
    // 版权不再单独配置：由作者 + 当前年份生成（与前台底栏一致）。
    footerCopyright,
    footerTech: settings.footer_tech,
    footerIcp: settings.footer_icp,
    footerRss: settings.footer_rss,
    footerEmail: settings.footer_email,
    home: {
      title: messages.home.title,
      lead: messages.home.lead,
      // 七页主标签统一取自 common.chapters，与各子路由页 .room-kicker 共用唯一数据源。
      pages: [
        messages.common.chapters.cover,
        messages.common.chapters.articles,
        messages.common.chapters.moments,
        messages.common.chapters.gallery,
        messages.common.chapters.bangumi,
        messages.common.chapters.tools,
        messages.common.chapters.afterword,
      ],
      pageNotes: [...messages.home.pageNotes],
      stats: staticHomeStats(locale),
      links: normalizeLinks(
        parseJsonArray(settings.home_links, defaultHomeLinks),
      ),
      cover: {
        image: coverImage,
        badge: messages.home.coverBadge,
        note: messages.home.coverNote,
      },
      // 第 2 页两张装饰图：后台留空时回退封面图，前台不需要再判空。
      figures: { a: figureA, b: figureB },
    },
    end: {
      title: messages.home.endTitle,
      lead: messages.home.endLead,
      afterword: {
        body: settings.home_afterword_body,
        sign: settings.home_afterword_sign,
        next: settings.home_afterword_next,
      },
    },
    bangumiCategories: parseBangumiCategories(settings.bangumi_categories),
  };
}

// ---------------------------------------------------------------------------
// 主题色 → 一组设计变量
// ---------------------------------------------------------------------------

export interface ThemePalette {
  pink: string;
  pinkSoft: string;
  pinkWash: string;
  pinkDeep: string;
  onPink: string;
}

/** 与 public/css/v2.css 里的默认粉完全一致，保证不改配置时视觉零变化。 */
const DEFAULT_PALETTE: ThemePalette = {
  pink: '#EC88C2',
  pinkSoft: '#F6BEDC',
  pinkWash: 'rgba(236,136,194,0.18)',
  pinkDeep: '#A93B75',
  onPink: '#17131A',
};

const INK = '#17131A';
const PAPER = '#F7F3EF';

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function mix(
  from: [number, number, number],
  to: [number, number, number],
  amount: number,
) {
  return [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * amount) as [
    number,
    number,
    number,
  ];
}

/** 底色亮就用墨色字，暗就用纸色字。 */
function readableInk(rgb: [number, number, number]): string {
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return luminance > 150 ? INK : PAPER;
}

/**
 * 由主题色推导整套粉系变量。
 * 默认色走写死的原值，其余颜色按同样的明暗关系推导。
 */
export function themePalette(themeColor: string): ThemePalette {
  const rgb = parseHex(themeColor);
  if (!rgb) return DEFAULT_PALETTE;
  if (themeColor.trim().toUpperCase() === defaultThemeColor)
    return DEFAULT_PALETTE;

  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];
  return {
    pink: toHex(rgb),
    pinkSoft: toHex(mix(rgb, white, 0.55)),
    pinkWash: `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.18)`,
    pinkDeep: toHex(mix(rgb, black, 0.34)),
    onPink: readableInk(rgb),
  };
}

/** 与默认主题色是否一致；一致时前台不必注入覆盖样式。 */
export function isDefaultThemeColor(themeColor: string): boolean {
  return themeColor.trim().toUpperCase() === defaultThemeColor;
}
