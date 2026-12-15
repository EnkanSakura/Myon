import {
  bangumiFeaturedPutSchema,
  bangumiRankingPutSchema,
  defaultBangumiCategories,
  defaultBangumiRankTiers,
} from '@myon/shared';
import { describe, expect, it } from 'vitest';
import app from '../../src/app';
import type { AppBindings } from '../../src/types';

interface ShowStub {
  id: string;
  subjectType: string;
  title: string;
}

/** 轻量 D1 桩：针对追番推荐与排行榜表按 SQL 路由，验证契约与校验逻辑。 */
function createCurationEnv(shows: ShowStub[], adminToken = 'secret-token') {
  const showRows = shows.map((s) => [
    s.id,
    s.subjectType,
    1001,
    s.title,
    s.title,
    s.title,
    null,
    null,
    null,
    null,
    null,
    'collect',
    12,
    12,
    9,
    null,
    null,
    null,
    null,
    '2026-12-13T00:00:00.000Z',
  ]);
  const statements: string[] = [];
  const kvStore = new Map<string, string>();

  const statement = (sql: string) => {
    const normalized = sql.toLowerCase();
    let currentParams: unknown[] = [];
    const stmt = {
      bind: (...params: unknown[]) => {
        currentParams = params;
        return stmt;
      },
      first: async () => null,
      all: async () => ({ results: [], success: true, meta: {} }),
      raw: async () => {
        if (
          normalized.includes('from "bangumi_shows"') &&
          normalized.includes('in (')
        ) {
          const wanted = new Set(currentParams.map(String));
          return showRows.filter((row) => wanted.has(String(row[0])));
        }
        return [];
      },
      run: async () => ({ success: true, meta: {} }),
    };
    return stmt;
  };

  return {
    DB: {
      prepare: (sql: string) => {
        statements.push(sql);
        return statement(sql);
      },
    },
    SETTINGS: {
      get: async (key: string, type?: string) => {
        const value = kvStore.get(key);
        if (value === undefined) return null;
        return type === 'json' ? JSON.parse(value) : value;
      },
      put: async (key: string, value: string) => {
        kvStore.set(key, value);
      },
      delete: async (key: string) => {
        kvStore.delete(key);
      },
    },
    ENVIRONMENT: 'test',
    ADMIN_TOKEN: adminToken,
    statements,
  } as unknown as AppBindings & { statements: string[] };
}

const emptyByType = { anime: [], book: [], music: [], game: [], real: [] };
const authHeaders = {
  'x-admin-token': 'secret-token',
  'content-type': 'application/json',
};

describe('bangumi featured & ranking schemas', () => {
  it('enforces max 6 items per featured scope', () => {
    const seven = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];
    expect(
      bangumiFeaturedPutSchema.safeParse({
        overview: [],
        byType: { ...emptyByType, anime: seven },
      }).success,
    ).toBe(false);
    expect(
      bangumiFeaturedPutSchema.safeParse({
        overview: ['a1'],
        byType: { ...emptyByType, anime: ['a1'] },
      }).success,
    ).toBe(true);
  });

  it('enforces 1..10 tiers and non-empty tier names', () => {
    expect(
      bangumiRankingPutSchema.safeParse({
        tiers: [],
        byType: emptyByType,
      }).success,
    ).toBe(false);

    const eleven = Array.from({ length: 11 }, (_, idx) => ({
      id: `t_${idx}`,
      name: `档位${idx}`,
    }));
    expect(
      bangumiRankingPutSchema.safeParse({
        tiers: eleven,
        byType: emptyByType,
      }).success,
    ).toBe(false);

    expect(
      bangumiRankingPutSchema.safeParse({
        tiers: [{ id: 'tier_1', name: '   ' }],
        byType: emptyByType,
      }).success,
    ).toBe(false);
  });
});

describe('GET /api/v1/bangumi/featured & /ranking', () => {
  it('returns empty featured lists and default 5 rank tiers on empty DB', async () => {
    const env = createCurationEnv([]);

    const featuredRes = await app.request('/api/v1/bangumi/featured', {}, env);
    expect(featuredRes.status).toBe(200);
    expect(await featuredRes.json()).toEqual({
      overview: [],
      byType: emptyByType,
    });

    const rankingRes = await app.request('/api/v1/bangumi/ranking', {}, env);
    expect(rankingRes.status).toBe(200);
    const rankingBody = (await rankingRes.json()) as {
      tiers: Array<{ id: string; name: string; position: number }>;
      byType: Record<string, Array<{ tier: { id: string }; items: unknown[] }>>;
    };
    expect(rankingBody.tiers).toEqual([...defaultBangumiRankTiers]);
    expect(rankingBody.byType.anime).toHaveLength(
      defaultBangumiRankTiers.length,
    );
  });
});

describe('PUT /api/v1/admin/bangumi/featured', () => {
  it('requires admin auth', async () => {
    const env = createCurationEnv([]);
    const res = await app.request(
      '/api/v1/admin/bangumi/featured',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ overview: [], byType: emptyByType }),
      },
      env,
    );
    expect(res.status).toBe(401);
  });

  it('rejects overview picks not present in any category featured list', async () => {
    const env = createCurationEnv([
      { id: 'bg_1', subjectType: 'anime', title: '动画一' },
    ]);
    const res = await app.request(
      '/api/v1/admin/bangumi/featured',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ overview: ['bg_1'], byType: emptyByType }),
      },
      env,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'overview_must_be_in_category_featured',
    );
  });

  it('rejects shows assigned to a mismatched category', async () => {
    const env = createCurationEnv([
      { id: 'bg_book', subjectType: 'book', title: '书籍一' },
    ]);
    const res = await app.request(
      '/api/v1/admin/bangumi/featured',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          overview: [],
          byType: { ...emptyByType, anime: ['bg_book'] },
        }),
      },
      env,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'show_type_mismatch',
    );
  });

  it('writes featured rows when category and overview invariants hold', async () => {
    const env = createCurationEnv([
      { id: 'bg_a1', subjectType: 'anime', title: '动画一' },
      { id: 'bg_b1', subjectType: 'book', title: '书籍一' },
    ]);
    const res = await app.request(
      '/api/v1/admin/bangumi/featured',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          overview: ['bg_b1', 'bg_a1'],
          byType: {
            ...emptyByType,
            anime: ['bg_a1'],
            book: ['bg_b1'],
          },
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(
      env.statements.some((s) =>
        s.toLowerCase().includes('insert into "bangumi_featured"'),
      ),
    ).toBe(true);
  });
});

describe('PUT /api/v1/admin/bangumi/ranking', () => {
  it('requires admin auth', async () => {
    const env = createCurationEnv([]);
    const res = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tiers: [{ id: 'tier_1', name: '夯' }],
          byType: emptyByType,
        }),
      },
      env,
    );
    expect(res.status).toBe(401);
  });

  it('rejects duplicate tier IDs and duplicate ranked shows', async () => {
    const env = createCurationEnv([
      { id: 'bg_a1', subjectType: 'anime', title: '动画一' },
    ]);

    const dupTier = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          tiers: [
            { id: 'tier_1', name: '夯' },
            { id: 'tier_1', name: '拉' },
          ],
          byType: emptyByType,
        }),
      },
      env,
    );
    expect(dupTier.status).toBe(400);
    expect(((await dupTier.json()) as { error: string }).error).toBe(
      'duplicate_tier_id',
    );

    const dupShow = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          tiers: [
            { id: 'tier_1', name: '夯' },
            { id: 'tier_2', name: '拉' },
          ],
          byType: {
            ...emptyByType,
            anime: [
              { tierId: 'tier_1', showIds: ['bg_a1'] },
              { tierId: 'tier_2', showIds: ['bg_a1'] },
            ],
          },
        }),
      },
      env,
    );
    expect(dupShow.status).toBe(400);
    expect(((await dupShow.json()) as { error: string }).error).toBe(
      'duplicate_ranked_show',
    );
  });

  it('persists custom tiers and category entries', async () => {
    const env = createCurationEnv([
      { id: 'bg_a1', subjectType: 'anime', title: '动画一' },
      { id: 'bg_b1', subjectType: 'book', title: '书籍一' },
    ]);

    const res = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          tiers: [
            { id: 'tier_s', name: '神中神' },
            { id: 'tier_c', name: '纯拉' },
          ],
          byType: {
            ...emptyByType,
            anime: [{ tierId: 'tier_s', showIds: ['bg_a1'] }],
            book: [{ tierId: 'tier_c', showIds: ['bg_b1'] }],
          },
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(
      env.statements.some((s) =>
        s.toLowerCase().includes('insert into "bangumi_rank_tiers"'),
      ),
    ).toBe(true);
    expect(
      env.statements.some((s) =>
        s.toLowerCase().includes('insert into "bangumi_rank_entries"'),
      ),
    ).toBe(true);
  });

  it('persists boundaryShowIds and rejects boundary entries on the last tier or duplicated across tier/boundary', async () => {
    const env = createCurationEnv([
      { id: 'bg_a1', subjectType: 'anime', title: '动画一' },
      { id: 'bg_a2', subjectType: 'anime', title: '动画二' },
    ]);

    const okRes = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          tiers: [
            { id: 'tier_s', name: '神中神' },
            { id: 'tier_c', name: '纯拉' },
          ],
          byType: {
            ...emptyByType,
            anime: [
              {
                tierId: 'tier_s',
                showIds: ['bg_a1'],
                boundaryShowIds: ['bg_a2'],
              },
              { tierId: 'tier_c', showIds: [] },
            ],
          },
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);

    const lastTierErr = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          tiers: [
            { id: 'tier_s', name: '神中神' },
            { id: 'tier_c', name: '纯拉' },
          ],
          byType: {
            ...emptyByType,
            anime: [
              { tierId: 'tier_s', showIds: ['bg_a1'] },
              {
                tierId: 'tier_c',
                showIds: [],
                boundaryShowIds: ['bg_a2'],
              },
            ],
          },
        }),
      },
      env,
    );
    expect(lastTierErr.status).toBe(400);
    expect(((await lastTierErr.json()) as { error: string }).error).toBe(
      'boundary_on_last_tier',
    );

    const dupAcrossErr = await app.request(
      '/api/v1/admin/bangumi/ranking',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          tiers: [
            { id: 'tier_s', name: '神中神' },
            { id: 'tier_c', name: '纯拉' },
          ],
          byType: {
            ...emptyByType,
            anime: [
              {
                tierId: 'tier_s',
                showIds: ['bg_a1'],
                boundaryShowIds: ['bg_a1'],
              },
            ],
          },
        }),
      },
      env,
    );
    expect(dupAcrossErr.status).toBe(400);
    expect(((await dupAcrossErr.json()) as { error: string }).error).toBe(
      'duplicate_ranked_show',
    );
  });
});

describe('GET /api/v1/bangumi/categories & PUT /api/v1/admin/bangumi/categories', () => {
  it('returns default categories and persists custom order & visibility', async () => {
    const env = createCurationEnv([]);

    const initialRes = await app.request('/api/v1/bangumi/categories', {}, env);
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({
      categories: [...defaultBangumiCategories],
    });

    const unauth = await app.request(
      '/api/v1/admin/bangumi/categories',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ categories: defaultBangumiCategories }),
      },
      env,
    );
    expect(unauth.status).toBe(401);

    const allHidden = await app.request(
      '/api/v1/admin/bangumi/categories',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          categories: defaultBangumiCategories.map((c) => ({
            ...c,
            visible: false,
          })),
        }),
      },
      env,
    );
    expect(allHidden.status).toBe(400);

    const custom = [
      { type: 'book', visible: true },
      { type: 'anime', visible: true },
      { type: 'game', visible: false },
      { type: 'music', visible: true },
      { type: 'real', visible: false },
    ];
    const saveRes = await app.request(
      '/api/v1/admin/bangumi/categories',
      {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ categories: custom }),
      },
      env,
    );
    expect(saveRes.status).toBe(200);
    expect(await saveRes.json()).toEqual({ categories: custom });

    const reloaded = await app.request('/api/v1/bangumi/categories', {}, env);
    expect(reloaded.status).toBe(200);
    expect(await reloaded.json()).toEqual({ categories: custom });
  });

  it('validates phase and limit query params on POST /api/v1/admin/bangumi/sync', async () => {
    const env = createCurationEnv([]);

    const badPhase = await app.request(
      '/api/v1/admin/bangumi/sync?phase=unknown',
      { method: 'POST', headers: authHeaders },
      env,
    );
    expect(badPhase.status).toBe(400);

    const badLimit = await app.request(
      '/api/v1/admin/bangumi/sync?phase=metadata&limit=99',
      { method: 'POST', headers: authHeaders },
      env,
    );
    expect(badLimit.status).toBe(400);

    const okNotConfigured = await app.request(
      '/api/v1/admin/bangumi/sync?phase=collections',
      { method: 'POST', headers: authHeaders },
      env,
    );
    expect(okNotConfigured.status).toBe(200);
    expect(await okNotConfigured.json()).toEqual({
      ok: true,
      synced: 0,
      reason: 'not_configured',
    });
  });
});
