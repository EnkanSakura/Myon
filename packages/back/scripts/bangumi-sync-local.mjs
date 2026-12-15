#!/usr/bin/env node
/**
 * 本地调试用 Bangumi 同步脚本（不参与部署）。
 *
 * 生产同步仍然由 Worker 的 Cron 直连 api.bgm.tv（packages/back/src/bangumi.ts），
 * 本脚本只是为了在本地通过 HTTP 代理访问 api.bgm.tv，并把结果写进本地 D1：
 *   node:http 发 CONNECT 建隧道 → node:tls 包装 socket 发 HTTPS 请求。
 *
 * 用法：
 *   pnpm bangumi:sync:local                 # 走默认代理，拉取收藏与详情并写本地 D1
 *   pnpm bangumi:sync:local --dry-run       # 只拉取并打印映射 / SQL，不写库
 *   pnpm bangumi:sync:local --self-test     # 内置 fixture 跑映射断言，不联网
 *   pnpm bangumi:sync:local --limit 100     # 最多拉取 100 条（默认 1000）
 *
 * 凭据：环境变量 BANGUMI_ACCESS_TOKEN / BANGUMI_USERNAME 优先，
 *       否则读 apps/web/.dev.vars（该文件已被 git 忽略）。
 * 代理：默认 http://127.0.0.1:7890，可用 BANGUMI_PROXY 覆盖；
 *       BANGUMI_PROXY= 表示直连。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../../..');
const WEB_DIR = path.join(REPO_ROOT, 'apps/web');
const DEV_VARS_PATH = path.join(WEB_DIR, '.dev.vars');
const TEMP_SQL_NAME = '.bangumi-sync.tmp.sql';
const TEMP_SQL_PATH = path.join(WEB_DIR, TEMP_SQL_NAME);

const API_HOST = 'api.bgm.tv';
const API_PORT = 443;
const PAGE_SIZE = 100;
const MAX_FETCH = 1000;
const DEFAULT_PROXY = 'http://127.0.0.1:7890';
const USER_AGENT = 'myon-blog/1.0 (https://myon.top)';
const CONNECT_TIMEOUT_MS = 15000;
const REQUEST_TIMEOUT_MS = 20000;
const META_ENRICH_CONCURRENCY = 3;
const RATE_LIMIT_RETRY_MS = 1500;
const RATE_LIMIT_MAX_RETRIES = 2;

/** Bangumi 收藏类型 → 本站状态（与 packages/back/src/bangumi.ts 保持一致）。 */
const STATUS_BY_TYPE = {
  1: 'wish',
  2: 'collect',
  3: 'do',
  4: 'on_hold',
  5: 'dropped',
};

/* -------------------------------------------------------------------------- */
/* 参数                                                                       */
/* -------------------------------------------------------------------------- */

function printUsage() {
  console.log(`Bangumi 本地同步（调试用，不参与部署）

用法：
  pnpm bangumi:sync:local [选项]

选项：
  --dry-run     只拉取并打印映射结果 / SQL，不写本地 D1
  --self-test   用内置 fixture 跑映射与 SQL 断言，不联网、不读写 D1
  --limit N     最多拉取 N 条（1–1000，默认 1000）
  -h, --help    显示本帮助

凭据（二选一）：
  1. 环境变量 BANGUMI_ACCESS_TOKEN / BANGUMI_USERNAME
  2. apps/web/.dev.vars 里的同名变量（该文件不入库）

代理：
  默认 http://127.0.0.1:7890；用 BANGUMI_PROXY 覆盖。
  BANGUMI_PROXY= （空）表示直连 api.bgm.tv。`);
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    selfTest: false,
    limit: MAX_FETCH,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--self-test') {
      options.selfTest = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--limit' || arg.startsWith('--limit=')) {
      let raw;
      if (arg === '--limit') {
        index += 1;
        raw = argv[index];
      } else {
        raw = arg.slice('--limit='.length);
      }
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1 || value > MAX_FETCH) {
        throw new Error(
          `--limit 需要是 1 到 ${MAX_FETCH} 的整数，收到：${raw || '(空)'}`,
        );
      }
      options.limit = value;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return options;
}

/* -------------------------------------------------------------------------- */
/* 凭据                                                                       */
/* -------------------------------------------------------------------------- */

/** 极简 .dev.vars 解析：KEY=VALUE，忽略空行与 # 注释。 */
function loadDevVars(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    vars[match[1]] = value;
  }
  return vars;
}

function resolveCredentials() {
  const devVars = loadDevVars(DEV_VARS_PATH);
  const envToken = (process.env.BANGUMI_ACCESS_TOKEN || '').trim();
  const envUsername = (process.env.BANGUMI_USERNAME || '').trim();
  const devToken = (devVars.BANGUMI_ACCESS_TOKEN || '').trim();
  const devUsername = (devVars.BANGUMI_USERNAME || '').trim();

  const token = envToken || devToken;
  const username = envUsername || devUsername;
  const sources = [];
  if (envToken || envUsername) sources.push('环境变量');
  if (devToken || devUsername) sources.push('apps/web/.dev.vars');

  return { token, username, source: sources.join(' + ') || '未配置' };
}

function printMissingCredentials(credentials) {
  const missing = [];
  if (!credentials.token) missing.push('BANGUMI_ACCESS_TOKEN');
  if (!credentials.username) missing.push('BANGUMI_USERNAME');
  console.error(`✗ 缺少 Bangumi 凭据：${missing.join('、')}`);
  console.error('');
  console.error('  二选一配置（两种文件的同名变量不要提交进仓库）：');
  console.error('  1. 环境变量：');
  console.error(
    '       BANGUMI_ACCESS_TOKEN=xxx BANGUMI_USERNAME=xxx pnpm bangumi:sync:local',
  );
  console.error('  2. 写入 apps/web/.dev.vars（已被 git 忽略）：');
  console.error('       BANGUMI_ACCESS_TOKEN=xxx');
  console.error('       BANGUMI_USERNAME=xxx');
  console.error('');
  console.error('  --self-test 不需要凭据，可以先用它验证映射逻辑。');
}

/* -------------------------------------------------------------------------- */
/* 代理                                                                       */
/* -------------------------------------------------------------------------- */

function resolveProxy() {
  const configured = process.env.BANGUMI_PROXY;
  const raw = configured === undefined ? DEFAULT_PROXY : String(configured);
  const value = raw.trim();
  if (value === '') return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`BANGUMI_PROXY 不是合法的 URL：${value}`);
  }
  if (url.protocol !== 'http:') {
    throw new Error(
      `BANGUMI_PROXY 目前只支持 http:// 代理（CONNECT 隧道），收到：${value}`,
    );
  }
  const port = Number(url.port || 80);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`BANGUMI_PROXY 的端口不合法：${value}`);
  }
  const auth = url.username
    ? `Basic ${Buffer.from(
        `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`,
      ).toString('base64')}`
    : null;
  return { raw: value, host: url.hostname, port, auth };
}

/** 通过 HTTP 代理建立到 api.bgm.tv:443 的 TLS 隧道。 */
function openProxyTunnel(proxy) {
  return new Promise((resolve, reject) => {
    const headers = { host: `${API_HOST}:${API_PORT}` };
    if (proxy.auth) headers['proxy-authorization'] = proxy.auth;

    const request = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${API_HOST}:${API_PORT}`,
      headers,
      agent: false,
      timeout: CONNECT_TIMEOUT_MS,
    });

    request.on('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`代理 CONNECT 失败：HTTP ${response.statusCode}`));
        return;
      }
      const tlsSocket = tls.connect({ socket, servername: API_HOST }, () =>
        resolve(tlsSocket),
      );
      tlsSocket.on('error', reject);
    });
    request.on('timeout', () => {
      request.destroy(
        new Error(`连接代理超时（${CONNECT_TIMEOUT_MS / 1000}s）`),
      );
    });
    request.on('error', reject);
    request.end();
  });
}

/** BANGUMI_PROXY= 时直连 api.bgm.tv。 */
function openDirectTls() {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      { host: API_HOST, port: API_PORT, servername: API_HOST },
      () => resolve(socket),
    );
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
      socket.destroy(
        new Error(`连接 ${API_HOST} 超时（${CONNECT_TIMEOUT_MS / 1000}s）`),
      );
    });
    socket.on('error', reject);
  });
}

/* -------------------------------------------------------------------------- */
/* HTTP/1.1：在已经建立的 TLS socket 上发请求并解析响应                        */
/* -------------------------------------------------------------------------- */

function decodeChunked(buffer) {
  const parts = [];
  let offset = 0;
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    const size = Number.parseInt(
      buffer.subarray(offset, lineEnd).toString('ascii').split(';')[0],
      16,
    );
    if (!Number.isFinite(size) || size === 0) break;
    const start = lineEnd + 2;
    parts.push(buffer.subarray(start, start + size));
    offset = start + size + 2;
  }
  return Buffer.concat(parts);
}

function parseResponse(buffer) {
  const headerEnd = buffer.indexOf('\r\n\r\n');
  if (headerEnd < 0) throw new Error('api.bgm.tv 响应格式异常：缺少响应头');
  const headerLines = buffer
    .subarray(0, headerEnd)
    .toString('utf8')
    .split('\r\n');
  const statusMatch = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(headerLines[0] || '');
  const status = statusMatch ? Number(statusMatch[1]) : 0;
  const headers = {};
  for (const line of headerLines.slice(1)) {
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    headers[line.slice(0, separator).trim().toLowerCase()] = line
      .slice(separator + 1)
      .trim();
  }
  let body = buffer.subarray(headerEnd + 4);
  if ((headers['transfer-encoding'] || '').toLowerCase().includes('chunked')) {
    body = decodeChunked(body);
  }
  return { status, headers, body: body.toString('utf8') };
}

function requestOnTlsSocket(socket, requestPath, token) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      callback(value);
    };

    socket.setTimeout(REQUEST_TIMEOUT_MS, () => {
      finish(
        reject,
        new Error(`请求 api.bgm.tv 超时（${REQUEST_TIMEOUT_MS / 1000}s）`),
      );
    });
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => {
      try {
        finish(resolve, parseResponse(Buffer.concat(chunks)));
      } catch (error) {
        finish(reject, error);
      }
    });
    socket.on('error', (error) => finish(reject, error));

    const lines = [
      `GET ${requestPath} HTTP/1.1`,
      `Host: ${API_HOST}`,
      'accept: application/json',
      `authorization: Bearer ${token}`,
      `user-agent: ${USER_AGENT}`,
      'connection: close',
      '',
      '',
    ];
    socket.write(lines.join('\r\n'));
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestApi(requestPath, token, proxy) {
  const socket = proxy ? await openProxyTunnel(proxy) : await openDirectTls();
  return requestOnTlsSocket(socket, requestPath, token);
}

async function requestJson(requestPath, token, proxy) {
  const response = await requestApi(requestPath, token, proxy);
  if (response.status !== 200) {
    const detail = response.body.replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(
      `api.bgm.tv 返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`,
    );
  }
  try {
    return JSON.parse(response.body);
  } catch {
    throw new Error('api.bgm.tv 返回的不是合法 JSON');
  }
}

async function fetchSubjectDetail(bangumiId, token, proxy) {
  try {
    const response = await requestApi(
      `/v0/subjects/${bangumiId}`,
      token,
      proxy,
    );
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if (response.status !== 200) return { kind: 'failed' };
    return { kind: 'ok', detail: JSON.parse(response.body) };
  } catch {
    return { kind: 'failed' };
  }
}

async function fetchSubjectPersons(bangumiId, token, proxy) {
  try {
    const response = await requestApi(
      `/v0/subjects/${bangumiId}/persons`,
      token,
      proxy,
    );
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 429) return { kind: 'rate_limited' };
    if (response.status !== 200) return { kind: 'failed' };
    const payload = JSON.parse(response.body);
    return { kind: 'ok', persons: Array.isArray(payload) ? payload : [] };
  } catch {
    return { kind: 'failed' };
  }
}

async function fetchWithRateLimitRetry(fn) {
  for (let attempt = 0; attempt <= RATE_LIMIT_MAX_RETRIES; attempt += 1) {
    const result = await fn();
    if (result.kind !== 'rate_limited' || attempt === RATE_LIMIT_MAX_RETRIES) {
      return result;
    }
    await sleep(RATE_LIMIT_RETRY_MS * (attempt + 1));
  }
  return { kind: 'rate_limited' };
}

/* -------------------------------------------------------------------------- */
/* 拉取 / 映射 / SQL                                                          */
/* -------------------------------------------------------------------------- */

async function fetchCollections({ token, username, proxy, limit }) {
  const entries = [];
  let pageCount = 0;
  for (let offset = 0; offset < limit; offset += PAGE_SIZE) {
    const requestPath =
      `/v0/users/${encodeURIComponent(username)}/collections` +
      `?limit=${PAGE_SIZE}&offset=${offset}`;
    const payload = await requestJson(requestPath, token, proxy);
    pageCount += 1;
    const page = Array.isArray(payload?.data) ? payload.data : [];
    entries.push(...page);
    if (entries.length >= limit) {
      entries.length = limit;
      break;
    }
    const total = Number(payload?.total ?? entries.length);
    if (page.length < PAGE_SIZE || entries.length >= total) break;
  }
  return { entries, pageCount };
}

const SUBJECT_TYPE_BY_ID = {
  1: 'book',
  2: 'anime',
  3: 'music',
  4: 'game',
  6: 'real',
};

const AUTHOR_KEYS_BY_TYPE = {
  book: ['作者', '原作', '作画', '脚本', '插图'],
  anime: ['原作', '作者', '导演', '监督'],
  music: ['艺术家', '作曲', '编曲', '作词', '演唱', '演奏'],
  game: ['开发', '发行', '剧本', '原画', '作者'],
  real: ['导演', '编剧', '原作', '主演', '作者'],
};

/** 与 packages/back/src/bangumi.ts 的 mapBangumiCollections 保持一致。 */
function mapCollections(entries) {
  const rows = [];
  for (const entry of entries) {
    const subject = entry.subject ?? {};
    const subjectType = SUBJECT_TYPE_BY_ID[entry.subject_type] ?? 'anime';
    const totalEps =
      subjectType === 'book' &&
      typeof subject.volumes === 'number' &&
      subject.volumes > 0
        ? subject.volumes
        : typeof subject.eps === 'number' && subject.eps > 0
          ? subject.eps
          : 0;
    const progress =
      subjectType === 'book' && typeof entry.vol_status === 'number'
        ? entry.vol_status
        : entry.ep_status;
    const watched = typeof progress === 'number' ? Math.max(0, progress) : 0;
    const originalTitle =
      typeof subject.name === 'string' && subject.name.trim() !== ''
        ? subject.name.trim().slice(0, 200)
        : null;
    const nameCn =
      typeof subject.name_cn === 'string' && subject.name_cn.trim() !== ''
        ? subject.name_cn.trim().slice(0, 200)
        : null;
    rows.push({
      id: `bg_${entry.subject_id}`,
      subjectType,
      bangumiId: entry.subject_id,
      title: nameCn || originalTitle || '未命名',
      originalTitle,
      nameCn,
      aliases: null,
      author: null,
      publisher: null,
      studio: null,
      metaSyncedAt: null,
      status: STATUS_BY_TYPE[entry.type ?? 0] ?? 'wish',
      totalEps,
      watchedEps: totalEps > 0 ? Math.min(watched, totalEps) : watched,
      score:
        typeof entry.rate === 'number' && entry.rate > 0
          ? Math.round(entry.rate)
          : null,
      comment:
        typeof entry.comment === 'string' && entry.comment.trim() !== ''
          ? entry.comment.trim().slice(0, 500)
          : null,
      coverSource:
        subject.images?.large ||
        subject.images?.medium ||
        subject.images?.common ||
        null,
      updatedAt: entry.updated_at || new Date().toISOString(),
    });
  }
  return rows;
}

/** 提取单个 infobox 项的所有非空字符串值（与 packages/back/src/bangumi.ts 一致）。 */
function extractInfoboxValues(item) {
  if (typeof item?.value === 'string') {
    const trimmed = item.value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(item?.value)) return [];
  const out = [];
  for (const entry of item.value) {
    if (entry && typeof entry.v === 'string') {
      const trimmed = entry.v.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

/** 按候选 key 优先级从 infobox 中提取字段并拼接为紧凑文本。 */
function pickInfoboxField(byKey, keys, maxLength = 240) {
  for (const key of keys) {
    const values = byKey.get(key);
    if (!values || values.length === 0) continue;
    const unique = [...new Set(values)];
    if (unique.length > 0) return unique.join(' / ').slice(0, maxLength);
  }
  return null;
}

/** 从 /v0/subjects/{id}/persons 提取 relation === "动画制作" 的制作公司名。 */
function parseSubjectStudio(persons) {
  const studios = [];
  const seen = new Set();
  for (const person of persons ?? []) {
    if (typeof person?.relation !== 'string') continue;
    if (person.relation.trim() !== '动画制作') continue;
    const name = typeof person.name === 'string' ? person.name.trim() : '';
    if (!name) continue;
    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    studios.push(name);
  }
  return studios.length > 0 ? studios.join(' / ').slice(0, 240) : null;
}

/**
 * 从 /v0/subjects/{id}（与动画的 /v0/subjects/{id}/persons）解析元数据；
 * 与 packages/back/src/bangumi.ts 的 parseBangumiSubjectMetadata 保持一致。
 */
function parseSubjectMetadata(detail, subjectType, persons = []) {
  const originalTitle =
    typeof detail?.name === 'string' && detail.name.trim() !== ''
      ? detail.name.trim().slice(0, 200)
      : null;
  const nameCn =
    typeof detail?.name_cn === 'string' && detail.name_cn.trim() !== ''
      ? detail.name_cn.trim().slice(0, 200)
      : null;

  const byKey = new Map();
  for (const item of detail?.infobox ?? []) {
    const key = typeof item?.key === 'string' ? item.key.trim() : '';
    if (!key) continue;
    const values = extractInfoboxValues(item);
    if (values.length === 0) continue;
    const existing = byKey.get(key);
    if (existing) existing.push(...values);
    else byKey.set(key, [...values]);
  }

  const excludedTitles = new Set(
    [originalTitle, nameCn].filter(Boolean).map((v) => v.toLowerCase()),
  );
  const aliasSet = new Set();
  const aliases = [];
  for (const raw of byKey.get('别名') ?? []) {
    const cleaned = raw.trim().slice(0, 120);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (excludedTitles.has(lower) || aliasSet.has(lower)) continue;
    aliasSet.add(lower);
    aliases.push(cleaned);
    if (aliases.length >= 20) break;
  }

  const authorKeys =
    AUTHOR_KEYS_BY_TYPE[subjectType] ?? AUTHOR_KEYS_BY_TYPE.anime;
  let author = pickInfoboxField(byKey, authorKeys);
  if (subjectType === 'book' && !byKey.has('作者')) {
    const combined = [
      ...(byKey.get('原作') ?? []),
      ...(byKey.get('作画') ?? []),
    ];
    if (combined.length > 0) {
      author = [...new Set(combined)].join(' / ').slice(0, 240);
    }
  }

  const publisher =
    subjectType === 'book'
      ? pickInfoboxField(byKey, ['出版社', '连载杂志'])
      : null;
  const studio = subjectType === 'anime' ? parseSubjectStudio(persons) : null;

  return {
    originalTitle,
    nameCn,
    aliases,
    author,
    publisher,
    studio,
  };
}

/**
 * 分批补全条目详情（/v0/subjects/{id}）与动画制作公司（/v0/subjects/{id}/persons）。
 * 遇 429 先退避重试；仍限流时提前结束详情拉取，已补全条目正常写入，未拉取条目保留库中原值。
 */
async function enrichRowsMetadata(rows, { token, proxy }) {
  let enriched = 0;
  let failed = 0;
  let animePersonsFetched = 0;
  let rateLimited = false;

  for (let i = 0; i < rows.length; i += META_ENRICH_CONCURRENCY) {
    if (rateLimited) break;
    const slice = rows.slice(i, i + META_ENRICH_CONCURRENCY);
    const results = await Promise.all(
      slice.map(async (row) => {
        if (!Number.isFinite(row.bangumiId)) {
          return { row, detailRes: null, personsRes: null };
        }
        const isAnime = row.subjectType === 'anime';
        const [detailRes, personsRes] = await Promise.all([
          fetchWithRateLimitRetry(() =>
            fetchSubjectDetail(row.bangumiId, token, proxy),
          ),
          isAnime
            ? fetchWithRateLimitRetry(() =>
                fetchSubjectPersons(row.bangumiId, token, proxy),
              )
            : Promise.resolve(null),
        ]);
        return { row, detailRes, personsRes };
      }),
    );

    const now = new Date().toISOString();
    for (const { row, detailRes, personsRes } of results) {
      if (!detailRes) continue;
      if (
        detailRes.kind === 'rate_limited' ||
        personsRes?.kind === 'rate_limited'
      ) {
        rateLimited = true;
        break;
      }
      if (detailRes.kind === 'not_found') {
        row.metaSyncedAt = now;
        enriched += 1;
        continue;
      }
      if (detailRes.kind !== 'ok') {
        failed += 1;
        continue;
      }

      const isAnime = row.subjectType === 'anime';
      const personsKnown =
        !isAnime ||
        personsRes?.kind === 'ok' ||
        personsRes?.kind === 'not_found';
      if (isAnime && !personsKnown) {
        failed += 1;
        continue;
      }
      if (isAnime && personsRes?.kind === 'ok') {
        animePersonsFetched += 1;
      }

      const persons = personsRes?.kind === 'ok' ? personsRes.persons : [];
      const meta = parseSubjectMetadata(
        detailRes.detail,
        row.subjectType,
        persons,
      );
      row.originalTitle = row.originalTitle || meta.originalTitle;
      row.nameCn = row.nameCn || meta.nameCn;
      row.aliases = meta.aliases.length > 0 ? meta.aliases : null;
      row.author = meta.author;
      row.publisher = meta.publisher;
      row.studio = meta.studio;
      row.metaSyncedAt = now;
      enriched += 1;
    }

    const done = Math.min(i + slice.length, rows.length);
    if (done === rows.length || done % 15 === 0 || rateLimited) {
      console.log(
        `  详情进度：${done}/${rows.length}（已补全 ${enriched} 条）`,
      );
    }
  }

  return { enriched, failed, animePersonsFetched, rateLimited };
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlNullableString(value) {
  return value ? sqlString(value) : 'NULL';
}

function sqlNumber(value) {
  return Number.isFinite(value) ? String(value) : 'NULL';
}

/**
 * 生成 upsert SQL：
 * - next_air_at / cover_key 只参与 INSERT（新行为 NULL），ON CONFLICT 不更新，保留本地值；
 * - aliases / author / publisher / studio 仅在本次拉取了详情（excluded.meta_synced_at 非空）时覆盖，
 *   避免单条详情失败或被限流时抹掉库里已有的元数据。
 */
function buildSql(rows) {
  const tuples = rows.map((row) => {
    const aliasesJson =
      Array.isArray(row.aliases) && row.aliases.length > 0
        ? JSON.stringify(row.aliases)
        : null;
    const values = [
      sqlString(row.id),
      sqlString(row.subjectType),
      sqlNumber(row.bangumiId),
      sqlString(row.title),
      sqlNullableString(row.originalTitle),
      sqlNullableString(row.nameCn),
      sqlNullableString(aliasesJson),
      sqlNullableString(row.author),
      sqlNullableString(row.publisher),
      sqlNullableString(row.studio),
      sqlNullableString(row.metaSyncedAt),
      sqlString(row.status),
      sqlNumber(row.totalEps),
      sqlNumber(row.watchedEps),
      row.score === null || row.score === undefined
        ? 'NULL'
        : sqlNumber(row.score),
      sqlNullableString(row.comment),
      sqlNullableString(row.coverSource),
      'NULL',
      'NULL',
      sqlString(row.updatedAt),
    ];
    return `(${values.join(', ')})`;
  });

  return [
    'INSERT INTO bangumi_shows (id, subject_type, bangumi_id, title, original_title, name_cn, aliases, author, publisher, studio, meta_synced_at, status, total_eps, watched_eps, score, comment, cover_source, next_air_at, cover_key, updated_at) VALUES',
    `  ${tuples.join(',\n  ')}`,
    'ON CONFLICT(id) DO UPDATE SET subject_type = excluded.subject_type, title = excluded.title, original_title = excluded.original_title, name_cn = excluded.name_cn, aliases = CASE WHEN excluded.meta_synced_at IS NOT NULL THEN excluded.aliases ELSE bangumi_shows.aliases END, author = CASE WHEN excluded.meta_synced_at IS NOT NULL THEN excluded.author ELSE bangumi_shows.author END, publisher = CASE WHEN excluded.meta_synced_at IS NOT NULL THEN excluded.publisher ELSE bangumi_shows.publisher END, studio = CASE WHEN excluded.meta_synced_at IS NOT NULL THEN excluded.studio ELSE bangumi_shows.studio END, meta_synced_at = COALESCE(excluded.meta_synced_at, bangumi_shows.meta_synced_at), status = excluded.status, total_eps = excluded.total_eps, watched_eps = excluded.watched_eps, score = excluded.score, comment = excluded.comment, cover_source = excluded.cover_source, updated_at = excluded.updated_at;',
    '',
  ].join('\n');
}

/* -------------------------------------------------------------------------- */
/* self-test                                                                  */
/* -------------------------------------------------------------------------- */

function runSelfTest() {
  let checks = 0;
  const is = (actual, expected, label) => {
    assert.deepStrictEqual(actual, expected, label);
    checks += 1;
  };
  const ok = (condition, label) => {
    assert.ok(condition, label);
    checks += 1;
  };

  const fixtures = [
    {
      subject_id: 101,
      subject_type: 2,
      subject: { name: 'Naruto', name_cn: '火影忍者', eps: 220 },
      type: 3,
      rate: 8,
      ep_status: 50,
      updated_at: '2026-01-02T03:04:05.000Z',
    },
    {
      subject_id: 102,
      subject_type: 2,
      subject: { name: 'Mushishi', eps: 26 },
      type: 2,
      rate: 0,
      ep_status: 30,
    },
    {
      subject_id: 103,
      subject_type: 6,
      subject: { name_cn: '', name: 'Mono', eps: 0 },
      type: 5,
      ep_status: 3,
    },
    {
      subject_id: 104,
      subject_type: 3,
      subject: { name: 'X', eps: 12 },
      type: 99,
      rate: 7.6,
      ep_status: 0,
    },
    {
      subject_id: 105,
      subject_type: 2,
      subject: { name_cn: "测试'引号", name: 'Q', eps: 12 },
      type: 1,
      ep_status: -1,
    },
    {
      subject_id: 106,
      subject_type: 4,
      type: 2,
      rate: 9.9,
      ep_status: 5,
    },
  ];

  const rows = mapCollections(fixtures);
  is(rows.length, fixtures.length, '条目数量');
  is(
    rows[0],
    {
      id: 'bg_101',
      subjectType: 'anime',
      bangumiId: 101,
      title: '火影忍者',
      originalTitle: 'Naruto',
      nameCn: '火影忍者',
      aliases: null,
      author: null,
      publisher: null,
      studio: null,
      metaSyncedAt: null,
      status: 'do',
      totalEps: 220,
      watchedEps: 50,
      score: 8,
      comment: null,
      coverSource: null,
      updatedAt: '2026-01-02T03:04:05.000Z',
    },
    'name_cn 优先 / 原名与中文名 / 在看 / 评分取整前',
  );
  is(rows[1].title, 'Mushishi', '缺少 name_cn 时用 name');
  is(rows[1].originalTitle, 'Mushishi', '缺少 name_cn 时保留 originalTitle');
  is(rows[1].nameCn, null, '缺少 name_cn 时 nameCn 为 null');
  is(rows[1].status, 'collect', 'type=2 → collect');
  is(rows[1].watchedEps, 26, 'ep_status 超过总集数时钳制');
  is(rows[1].score, null, 'rate=0 → null');
  ok(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(rows[1].updatedAt),
    '缺少 updated_at 时补当前时间',
  );
  is(rows[2].title, 'Mono', 'name_cn 为空串时回退 name');
  is(rows[2].nameCn, null, 'name_cn 为空串时 nameCn 为 null');
  is(rows[2].status, 'dropped', 'type=5 → dropped');
  is(rows[2].totalEps, 0, 'eps<=0 → 0');
  is(rows[2].watchedEps, 3, '总集数未知时不钳制');
  is(rows[3].status, 'wish', '未知 type → wish');
  is(rows[3].score, 8, 'rate=7.6 → round 8');
  is(rows[4].title, "测试'引号", '带单引号的标题保留');
  is(rows[4].watchedEps, 0, '负 ep_status → 0');
  is(rows[5].title, '未命名', '没有 subject 时用未命名');
  is(rows[5].originalTitle, null, '没有 subject 时 originalTitle 为 null');
  is(rows[5].score, 10, 'rate=9.9 → round 10');
  is(rows[5].watchedEps, 5, '总集数 0 时保留已看数');

  is(
    parseSubjectStudio([
      { relation: '导演', name: '山田尚子' },
      { relation: '动画制作', name: '京都アニメーション' },
      { relation: ' 动画制作 ', name: '京都アニメーション' },
      { relation: '动画制作', name: 'Science SARU' },
    ]),
    '京都アニメーション / Science SARU',
    '/persons 提取并去重动画制作公司',
  );
  is(
    parseSubjectStudio([{ relation: '原作', name: '岸本齐史' }]),
    null,
    '/persons 无动画制作条目时返回 null',
  );

  const animeMeta = parseSubjectMetadata(
    {
      name: 'Naruto',
      name_cn: '火影忍者',
      infobox: [
        {
          key: '别名',
          value: [
            { v: '火影' },
            { v: 'Naruto' },
            { v: '火影忍者' },
            { v: "Narut'o" },
          ],
        },
        { key: '原作', value: '岸本斉史' },
        { key: '动画制作', value: 'ShouldBeIgnored' },
      ],
    },
    'anime',
    [{ relation: '动画制作', name: 'studioぴえろ' }],
  );
  is(
    animeMeta,
    {
      originalTitle: 'Naruto',
      nameCn: '火影忍者',
      aliases: ['火影', "Narut'o"],
      author: '岸本斉史',
      publisher: null,
      studio: 'studioぴえろ',
    },
    '动画元数据：studio 仅取 /persons，别名去重排除原名与中文名',
  );

  const bookMeta = parseSubjectMetadata(
    {
      name: 'Death Note',
      name_cn: '死亡笔记',
      infobox: [
        { key: '原作', value: '大場つぐみ' },
        { key: '作画', value: '小畑健' },
        { key: '出版社', value: '集英社' },
      ],
    },
    'book',
    [{ relation: '动画制作', name: 'MADHOUSE' }],
  );
  is(
    bookMeta,
    {
      originalTitle: 'Death Note',
      nameCn: '死亡笔记',
      aliases: [],
      author: '大場つぐみ / 小畑健',
      publisher: '集英社',
      studio: null,
    },
    '书籍元数据：合并原作与作画、提取出版社、studio 恒为 null',
  );

  rows[0].aliases = animeMeta.aliases;
  rows[0].author = animeMeta.author;
  rows[0].studio = animeMeta.studio;
  rows[0].metaSyncedAt = '2026-01-02T04:00:00.000Z';

  const sql = buildSql(rows);
  ok(
    sql.startsWith(
      'INSERT INTO bangumi_shows (id, subject_type, bangumi_id, title, original_title, name_cn, aliases, author, publisher, studio, meta_synced_at,',
    ),
    'SQL 表头包含全部元数据列',
  );
  ok(sql.includes("'测试''引号'"), 'SQL 单引号转义');
  ok(sql.includes('\'["火影","Narut\'\'o"]\''), 'SQL 别名 JSON 与单引号转义');
  ok(sql.includes("'studioぴえろ'"), 'SQL 写入 studio');
  ok(sql.includes("'未命名'"), 'SQL 中文标题');
  ok(sql.includes("'bg_101', 'anime', 101"), 'SQL 写入类型');
  ok(
    sql.includes(
      'ON CONFLICT(id) DO UPDATE SET subject_type = excluded.subject_type, title = excluded.title, original_title = excluded.original_title, name_cn = excluded.name_cn,',
    ),
    'upsert 冲突更新包含原名与中文名',
  );
  ok(
    sql.includes(
      'studio = CASE WHEN excluded.meta_synced_at IS NOT NULL THEN excluded.studio ELSE bangumi_shows.studio END',
    ),
    'upsert 仅在 meta_synced_at 非空时更新详情字段',
  );
  ok(
    !sql.includes('next_air_at = excluded.next_air_at') &&
      !sql.includes('cover_key = excluded.cover_key'),
    'upsert 保留 next_air_at / cover_key',
  );

  console.log(
    `✓ self-test 通过：${checks} 项断言（映射 / 原名与元数据 / /persons studio / SQL 转义 / upsert）`,
  );
}

/* -------------------------------------------------------------------------- */
/* 写本地 D1                                                                  */
/* -------------------------------------------------------------------------- */

function writeLocalD1(rows) {
  const sql = buildSql(rows);
  fs.writeFileSync(TEMP_SQL_PATH, sql, 'utf8');
  try {
    console.log(
      `  写入：wrangler d1 execute myon-blog --local --file=${TEMP_SQL_NAME}`,
    );
    // 命令全部由脚本常量拼成（没有用户输入），用 shell 是为了在 Windows 上找到 pnpm.cmd；
    // 传单个命令字符串而不是 args 数组，避免 Node 的 DEP0190 提示。
    const command = [
      'pnpm exec wrangler d1 execute myon-blog --local',
      `--file=${TEMP_SQL_NAME}`,
    ].join(' ');
    const result = spawnSync(command, {
      cwd: WEB_DIR,
      encoding: 'utf8',
      shell: true,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      if (result.stdout) console.error(result.stdout.trim());
      if (result.stderr) console.error(result.stderr.trim());
      throw new Error(`wrangler 写入本地 D1 失败（exit ${result.status}）`);
    }
  } finally {
    fs.rmSync(TEMP_SQL_PATH, { force: true });
  }
}

/* -------------------------------------------------------------------------- */
/* main                                                                       */
/* -------------------------------------------------------------------------- */

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`✗ ${error.message}`);
    printUsage();
    process.exit(1);
  }

  if (options.help) {
    printUsage();
    return;
  }
  if (options.selfTest) {
    try {
      runSelfTest();
    } catch (error) {
      console.error(`✗ self-test 失败：${error.message}`);
      process.exit(1);
    }
    return;
  }

  console.log('Bangumi 本地同步（调试用，不参与部署）');

  const credentials = resolveCredentials();
  if (!credentials.token || !credentials.username) {
    printMissingCredentials(credentials);
    process.exit(1);
  }

  const proxy = resolveProxy();
  console.log(
    `  凭据：BANGUMI_USERNAME=${credentials.username}（来源：${credentials.source}）`,
  );
  console.log(`  代理：${proxy ? proxy.raw : '直连（BANGUMI_PROXY 为空）'}`);
  console.log(`  上限：最多 ${options.limit} 条`);

  const { entries, pageCount } = await fetchCollections({
    token: credentials.token,
    username: credentials.username,
    proxy,
    limit: options.limit,
  });
  console.log(`  拉取：${entries.length} 条（${pageCount} 页）`);

  const rows = mapCollections(entries);
  console.log(`  映射：${rows.length} 条`);

  if (rows.length === 0) {
    console.log('  写入：没有记录，跳过本地 D1');
    return;
  }

  const metaStats = await enrichRowsMetadata(rows, {
    token: credentials.token,
    proxy,
  });
  console.log(
    `  详情：补全 ${metaStats.enriched}/${rows.length} 条（动画 /persons ${metaStats.animePersonsFetched} 条，失败/跳过 ${metaStats.failed} 条）`,
  );
  if (metaStats.rateLimited) {
    console.warn(
      '  ⚠ 触发 api.bgm.tv 限流（429），已保留已拉取的详情，其余条目将保留库中原值',
    );
  }

  if (options.dryRun) {
    console.log('  写入：dry-run，未写本地 D1（SQL 预览如下）');
    console.log(
      buildSql(rows)
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n'),
    );
    return;
  }

  writeLocalD1(rows);
  console.log(
    `  写入完成：${rows.length} 条（next_air_at / cover_key 保留原有值）`,
  );
}

main().catch((error) => {
  console.error(`✗ 同步失败：${error.message}`);
  process.exit(1);
});
