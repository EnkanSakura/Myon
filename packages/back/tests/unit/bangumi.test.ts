import { bangumiSubjectTypes } from '@myon/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  enrichBangumiMetadata,
  mapBangumiCollections,
  nextAirAtForWeekday,
  parseBangumiSubjectMetadata,
  parseBangumiSubjectStudio,
  syncBangumi,
} from '../../src/bangumi';
import type { AppBindings } from '../../src/types';

/** 够用的 D1 桩：只记录 prepare 过的 SQL，够同步的写入路径跑完。 */
function createEnv(): AppBindings {
  const statement = () => {
    const stmt = {
      bind: () => stmt,
      first: async () => null,
      all: async () => ({ results: [], success: true, meta: {} }),
      raw: async () => [],
      run: async () => ({ success: true, meta: {} }),
    };
    return stmt;
  };

  return {
    DB: { prepare: () => statement() },
    BANGUMI_ACCESS_TOKEN: 'token',
    BANGUMI_USERNAME: 'myon',
  } as unknown as AppBindings;
}

describe('mapBangumiCollections', () => {
  it('maps a bgm collection entry into a database row', () => {
    const rows = mapBangumiCollections([
      {
        subject_id: 400602,
        subject: {
          name: 'Sousou no Frieren 2nd Season',
          name_cn: '葬送的芙莉莲 第二季',
          eps: 12,
        },
        type: 3,
        rate: 9,
        ep_status: 7,
        updated_at: '2026-10-20T19:02:00.000Z',
      },
    ]);

    expect(rows[0]).toMatchObject({
      id: 'bg_400602',
      subjectType: 'anime',
      bangumiId: 400602,
      title: '葬送的芙莉莲 第二季',
      originalTitle: 'Sousou no Frieren 2nd Season',
      nameCn: '葬送的芙莉莲 第二季',
      status: 'do',
      totalEps: 12,
      watchedEps: 7,
      score: 9,
      comment: null,
    });
  });

  it('classifies rows by the response subject_type', () => {
    const ids: Record<string, number> = {
      book: 1,
      anime: 2,
      music: 3,
      game: 4,
      real: 6,
    };
    for (const subjectType of bangumiSubjectTypes) {
      const rows = mapBangumiCollections([
        {
          subject_id: 10,
          subject_type: ids[subjectType],
          subject: { name: 'title', eps: 12 },
          type: 3,
          ep_status: 2,
        },
      ]);
      expect(rows[0]?.subjectType).toBe(subjectType);
    }
  });

  it('keeps my comment, rating and cover source', () => {
    const rows = mapBangumiCollections([
      {
        subject_id: 11,
        subject_type: 2,
        subject: {
          name: '动画',
          eps: 12,
          images: {
            large: 'https://lain.bgm.tv/pic/cover/l/aa/bb/11.jpg',
            small: 'https://lain.bgm.tv/r/200/pic/cover/l/aa/bb/11.jpg',
          },
        },
        type: 2,
        rate: 8,
        comment: '  这一季的作画很稳。  ',
      },
    ]);
    expect(rows[0]?.score).toBe(8);
    expect(rows[0]?.comment).toBe('这一季的作画很稳。');
    expect(rows[0]?.coverSource).toBe(
      'https://lain.bgm.tv/pic/cover/l/aa/bb/11.jpg',
    );
  });

  it('uses vol_status for books and values as the total', () => {
    const rows = mapBangumiCollections(
      [
        {
          subject_id: 2,
          subject: { name: '书籍', eps: 200, volumes: 10 },
          type: 2,
          vol_status: 4,
          ep_status: 120,
        },
      ],
      'book',
    );

    expect(rows[0]?.subjectType).toBe('book');
    expect(rows[0]?.totalEps).toBe(10);
    expect(rows[0]?.watchedEps).toBe(4);
  });

  it('falls back to ep_status for books without vol_status', () => {
    const rows = mapBangumiCollections(
      [
        {
          subject_id: 3,
          subject: { name: '书籍', eps: 12 },
          type: 3,
          ep_status: 5,
        },
      ],
      'book',
    );

    expect(rows[0]?.totalEps).toBe(12);
    expect(rows[0]?.watchedEps).toBe(5);
  });

  it('ignores vol_status for non-book types', () => {
    const rows = mapBangumiCollections(
      [
        {
          subject_id: 4,
          subject: { name: '动画', eps: 12 },
          type: 3,
          vol_status: 3,
          ep_status: 5,
        },
      ],
      'anime',
    );

    expect(rows[0]?.watchedEps).toBe(5);
  });

  it('falls back to the original title and clamps progress', () => {
    const rows = mapBangumiCollections([
      { subject_id: 1, subject: { name: 'Mushishi' }, type: 2, ep_status: 99 },
    ]);

    expect(rows[0]?.title).toBe('Mushishi');
    expect(rows[0]?.status).toBe('collect');
    expect(rows[0]?.totalEps).toBe(0);
    expect(rows[0]?.score).toBeNull();
  });

  it('maps all five bangumi collection types to distinct statuses', () => {
    const rows = mapBangumiCollections([
      { subject_id: 1, type: 1 },
      { subject_id: 2, type: 2 },
      { subject_id: 3, type: 3 },
      { subject_id: 4, type: 4 },
      { subject_id: 5, type: 5 },
    ]);
    expect(rows.map((row) => row.status)).toEqual([
      'wish',
      'collect',
      'do',
      'on_hold',
      'dropped',
    ]);
  });

  it('maps unknown collection types to wish', () => {
    const rows = mapBangumiCollections([{ subject_id: 2, type: 99 }]);
    expect(rows[0]?.status).toBe('wish');
    expect(rows[0]?.title).toBe('未命名');
  });

  it('fills nextAirAt for watching anime from the airing calendar', () => {
    // 2026-10-26 08:30（上海，周一）
    const now = new Date('2026-10-26T00:30:00.000Z');
    const airWeekdays = new Map<number, number>([
      [400602, 1],
      [463733, 6],
    ]);
    const rows = mapBangumiCollections(
      [
        {
          subject_id: 400602,
          subject_type: 2,
          subject: { name: '周一档' },
          type: 3,
        },
        {
          subject_id: 463733,
          subject_type: 2,
          subject: { name: '周六档' },
          type: 3,
        },
        {
          subject_id: 999,
          subject_type: 2,
          subject: { name: '已完结' },
          type: 2,
        },
      ],
      'anime',
      { airWeekdays, now },
    );

    expect(rows[0]?.nextAirAt).toBe('2026-10-25T16:00:00.000Z');
    expect(rows[1]?.nextAirAt).toBe('2026-10-30T16:00:00.000Z');
    // 已看过的动画不再需要下一话时间
    expect(rows[2]?.nextAirAt).toBeNull();
  });

  it('leaves nextAirAt undefined when the calendar is unavailable', () => {
    const rows = mapBangumiCollections([
      { subject_id: 1, subject_type: 2, subject: { name: '番' }, type: 3 },
    ]);
    expect(rows[0]?.nextAirAt).toBeUndefined();
  });

  it('only enriches anime rows in the calendar', () => {
    const rows = mapBangumiCollections(
      [{ subject_id: 2, subject_type: 1, subject: { name: '书' }, type: 3 }],
      'book',
      {
        airWeekdays: new Map([[2, 3]]),
        now: new Date('2026-10-26T00:30:00.000Z'),
      },
    );
    expect(rows[0]?.subjectType).toBe('book');
    expect(rows[0]?.nextAirAt).toBeUndefined();
  });
});

describe('nextAirAtForWeekday', () => {
  const now = new Date('2026-10-26T00:30:00.000Z'); // 上海 2026-10-26 周一 08:30

  it('picks the same day for today', () => {
    expect(nextAirAtForWeekday(1, now)).toBe('2026-10-25T16:00:00.000Z');
  });

  it('picks the next occurrence for later weekdays', () => {
    expect(nextAirAtForWeekday(6, now)).toBe('2026-10-30T16:00:00.000Z');
    expect(nextAirAtForWeekday(7, now)).toBe('2026-10-31T16:00:00.000Z');
  });

  it('returns null for unknown weekday ids', () => {
    expect(nextAirAtForWeekday(0, now)).toBeNull();
    expect(nextAirAtForWeekday(9, now)).toBeNull();
  });
});

describe('syncBangumi', () => {
  it('skips without credentials', async () => {
    const result = await syncBangumi({} as AppBindings);
    expect(result).toEqual({
      ok: true,
      synced: 0,
      reason: 'not_configured',
    });
  });

  it('fetches all collections once and classifies them locally', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/calendar')) {
        return new Response(
          JSON.stringify([{ weekday: { id: 3 }, items: [{ id: 2 }] }]),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      expect(url.searchParams.get('subject_type')).toBeNull();
      const entries = [
        {
          subject_id: 1,
          subject_type: 1,
          subject: { name: '书', volumes: 6 },
          type: 3,
          vol_status: 2,
        },
        {
          subject_id: 2,
          subject_type: 2,
          subject: { name: '番', eps: 12 },
          type: 3,
          ep_status: 3,
        },
        {
          subject_id: 3,
          subject_type: 3,
          subject: { name: '曲', eps: 10 },
          type: 2,
          ep_status: 10,
        },
        {
          subject_id: 4,
          subject_type: 4,
          subject: { name: '游戏', eps: 0 },
          type: 1,
        },
        {
          subject_id: 5,
          subject_type: 6,
          subject: { name: '剧', eps: 3 },
          type: 2,
          ep_status: 3,
        },
      ];
      return new Response(
        JSON.stringify({ data: entries, total: entries.length, limit: 100 }),
        {
          headers: { 'content-type': 'application/json' },
        },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await syncBangumi(createEnv());
      // 收藏 + 放送日历各一次
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        ok: true,
        synced: 5,
        byType: { anime: 1, book: 1, music: 1, game: 1, real: 1 },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('still syncs metadata when the airing calendar fails', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/calendar')) {
        return new Response('', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              subject_id: 2,
              subject_type: 2,
              subject: { name: '番', eps: 12 },
              type: 3,
              ep_status: 3,
            },
          ],
          total: 1,
          limit: 100,
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await syncBangumi(createEnv());
      expect(result.ok).toBe(true);
      expect(result.synced).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports the upstream failure without partial writes', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await syncBangumi(createEnv());
      expect(result).toEqual({ ok: false, synced: 0, reason: 'bgm_500' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('parseBangumiSubjectMetadata & enrichBangumiMetadata', () => {
  it('extracts studio strictly from /persons 动画制作 and infobox metadata for book/anime', () => {
    expect(
      parseBangumiSubjectStudio([
        { relation: '原作', name: '仲谷鳰' },
        { relation: '动画制作', name: 'TROYCA' },
        { relation: '动画制作', name: 'TROYCA' },
        { relation: '动画制作', name: 'A-1 Pictures' },
      ]),
    ).toBe('TROYCA / A-1 Pictures');

    const animeMeta = parseBangumiSubjectMetadata(
      {
        id: 400602,
        name: '葬送のフリーレン',
        name_cn: '葬送的芙莉莲',
        infobox: [
          {
            key: '别名',
            value: [
              { k: '英文名', v: 'Frieren: Beyond Journey’s End' },
              { k: '简称', v: '芙莉莲' },
              { k: '重复', v: '葬送的芙莉莲' },
            ],
          },
          { key: '原作', value: '山田钟人 / 阿部司' },
          // infobox 里的 动画制作 不再作为 studio 来源，统一由 /persons 提供
          { key: '动画制作', value: 'INFOBOX_IGNORED' },
        ],
      },
      'anime',
      [
        { relation: '导演', name: '斋藤圭一郎' },
        { relation: '动画制作', name: 'MADHOUSE' },
      ],
    );
    expect(animeMeta).toEqual({
      originalTitle: '葬送のフリーレン',
      nameCn: '葬送的芙莉莲',
      aliases: ['Frieren: Beyond Journey’s End', '芙莉莲'],
      author: '山田钟人 / 阿部司',
      publisher: null,
      studio: 'MADHOUSE',
    });

    const bookMeta = parseBangumiSubjectMetadata(
      {
        id: 1001,
        name: 'よつばと!',
        name_cn: '四叶妹妹！',
        infobox: [
          { key: '别名', value: 'Yotsuba&!' },
          { key: '作者', value: 'あずまきよひこ' },
          { key: '出版社', value: 'KADOKAWA' },
        ],
      },
      'book',
      [{ relation: '动画制作', name: 'SHOULD_BE_NULL_FOR_BOOK' }],
    );
    expect(bookMeta).toEqual({
      originalTitle: 'よつばと!',
      nameCn: '四叶妹妹！',
      aliases: ['Yotsuba&!'],
      author: 'あずまきよひこ',
      publisher: 'KADOKAWA',
      studio: null,
    });
  });

  it('fetches /persons for anime studio and stops cleanly on 429', async () => {
    const updates: Array<{ sql: string; params: unknown[] }> = [];
    const pendingRows = [
      ['bg_1', 101, 'anime', null, null],
      ['bg_2', 102, 'book', 'Orig Book', '中文书名'],
      ['bg_3', 103, 'anime', 'Rate Limited', null],
    ];

    const env = {
      DB: {
        prepare: (sql: string) => {
          let params: unknown[] = [];
          const normalized = sql.toLowerCase();
          const stmt = {
            bind: (...args: unknown[]) => {
              params = args;
              return stmt;
            },
            raw: async () => {
              if (
                normalized.includes('from "bangumi_shows"') &&
                normalized.includes('is null')
              ) {
                return pendingRows;
              }
              return [];
            },
            run: async () => {
              if (normalized.startsWith('update "bangumi_shows"')) {
                updates.push({ sql: normalized, params });
              }
              return { success: true, meta: {} };
            },
          };
          return stmt;
        },
      },
    } as unknown as AppBindings;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/101')) {
        return new Response(
          JSON.stringify({
            id: 101,
            name: 'Orig Anime',
            name_cn: '中文动画',
            infobox: [
              { key: '别名', value: [{ v: 'Alias A' }] },
              { key: '原作', value: '某原作' },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/101/persons')) {
        return new Response(
          JSON.stringify([
            { relation: '导演', name: '某监督' },
            { relation: '动画制作', name: 'TROYCA' },
          ]),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/102')) {
        return new Response('', { status: 404 });
      }
      return new Response('', { status: 429 });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const res = await enrichBangumiMetadata(env, 'token', 10);
      expect(res).toEqual({
        enriched: 2,
        processed: 2,
        remaining: 1,
        nextCursor: null,
        rateLimited: true,
      });
      expect(updates).toHaveLength(2);
      expect(updates[0]?.params).toContain('TROYCA');
      // 书籍条目不会多请求 /persons
      expect(
        fetchMock.mock.calls.some((call) =>
          String(call[0]).includes('/102/persons'),
        ),
      ).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports phased sync: collections phase + cursor-paginated metadata refresh', async () => {
    const allRows = [
      ['bg_10', 10, 'anime', 'Orig 10', '动画 10'],
      ['bg_20', 20, 'book', 'Orig 20', '书籍 20'],
      ['bg_30', 30, 'anime', 'Orig 30', '动画 30'],
    ];
    const updatedIds: string[] = [];

    const env = {
      DB: {
        prepare: (sql: string) => {
          let params: unknown[] = [];
          const normalized = sql.toLowerCase();
          const stmt = {
            bind: (...args: unknown[]) => {
              params = args;
              return stmt;
            },
            raw: async () => {
              if (normalized.includes('count(*)')) {
                const cursor =
                  normalized.includes('"bangumi_shows"."id" >') &&
                  typeof params[0] === 'string'
                    ? params[0]
                    : null;
                const matched = cursor
                  ? allRows.filter((r) => String(r[0]) > cursor)
                  : allRows;
                return [[matched.length]];
              }
              if (normalized.includes('from "bangumi_shows"')) {
                const cursor =
                  normalized.includes('"bangumi_shows"."id" >') &&
                  typeof params[0] === 'string'
                    ? params[0]
                    : null;
                const limit = Number(params[params.length - 1]) || 20;
                const matched = cursor
                  ? allRows.filter((r) => String(r[0]) > cursor)
                  : allRows;
                return matched.slice(0, limit);
              }
              return [];
            },
            run: async () => {
              if (normalized.startsWith('update "bangumi_shows"')) {
                updatedIds.push(String(params[params.length - 1]));
              }
              return { success: true, meta: {} };
            },
          };
          return stmt;
        },
      },
      BANGUMI_ACCESS_TOKEN: 'token',
      BANGUMI_USERNAME: 'myon',
    } as unknown as AppBindings;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/calendar')) {
        return new Response(JSON.stringify([]), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/collections')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                subject_id: 10,
                subject_type: 2,
                subject: { name: 'Orig 10' },
                type: 2,
              },
              {
                subject_id: 20,
                subject_type: 1,
                subject: { name: 'Orig 20' },
                type: 2,
              },
              {
                subject_id: 30,
                subject_type: 2,
                subject: { name: 'Orig 30' },
                type: 2,
              },
            ],
            total: 3,
            limit: 100,
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/persons')) {
        return new Response(
          JSON.stringify([{ relation: '动画制作', name: 'ROLL2' }]),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          name: 'Orig',
          name_cn: '中文',
          infobox: [{ key: '作者', value: '某作者' }],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const colRes = await syncBangumi(env, { phase: 'collections' });
      expect(colRes).toMatchObject({
        ok: true,
        synced: 3,
        metadataTotal: 3,
        metadataRemaining: 3,
      });

      const batch1 = await syncBangumi(env, { phase: 'metadata', limit: 2 });
      expect(batch1).toEqual({
        ok: true,
        synced: 0,
        metadataEnriched: 2,
        metadataProcessed: 2,
        metadataRemaining: 1,
        nextCursor: 'bg_20',
      });

      const batch2 = await syncBangumi(env, {
        phase: 'metadata',
        cursor: batch1.nextCursor ?? undefined,
        limit: 2,
      });
      expect(batch2).toEqual({
        ok: true,
        synced: 0,
        metadataEnriched: 1,
        metadataProcessed: 1,
        metadataRemaining: 0,
        nextCursor: null,
      });

      expect(updatedIds).toEqual(['bg_10', 'bg_20', 'bg_30']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
