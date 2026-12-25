/*
 * One way to call Claude, with every call's tokens and cost logged (BLK-147, docs/decisions/claude.md).
 * From AutoDealer's lib/claudeCall.js and Project Hub's agents/ai-client.ts.
 *
 *   import Anthropic from '@anthropic-ai/sdk';
 *   import { createClaude, pgClaudeLog, claudeLogSchemaSql, answerJson, claudeFailure } from '@mn/blocks/server/claude';
 *   await pool.query(claudeLogSchemaSql());
 *   const claude = createClaude({ Anthropic, apiKey: () => process.env.ANTHROPIC_API_KEY, log: pgClaudeLog(pool) });
 *   const res = await claude.create({ model: 'claude-haiku-5-5', max_tokens: 500, system, messages }, { kind: 'reply' });
 *   res.via, res.cost_usd;   answerText(res);   answerJson(res)
 *   const stream = await claude.stream(params, { kind: 'mechanic' });       // the SDK's own stream, logged when it ends
 *   await claude.usage({ days: 30 });                                        // totals by kind and by model
 *
 * - The app passes its own Anthropic class, so Blocks never decides the SDK's version.
 * - `route` is somewhere to try first (Project Hub on the Mac mini, a subscription). When it fails the API key
 *   answers, and the route is left alone for cooldownMs so each click doesn't wait on it again. `useRoute`
 *   turns it off from a setting. hubRoute() is the one for Project Hub.
 * - The log keeps the kind, model, tokens, time and cost. Never the prompt or the answer.
 * - Cost is worked out from CLAUDE_PRICES; a model that isn't there is logged with no cost and counted as
 *   `unpriced`, never as free. Pass `prices` to add one.
 * - A log that can't be written never fails the call.
 */
import { ident, pgRunner, sqliteRunner } from './sqlKit.js';

/**
 * US dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-25.
 * cacheRead is a share of the input price; cache writes are 1.25x (5 minutes) and 2x (1 hour) for every model.
 * `long`: the prices for a prompt over that many tokens.
 */
export const CLAUDE_PRICES = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.025 },
  'claude-mythos-5-2': { input: 8, output: 40, cacheRead: 0.025 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.025 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.025 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 0.1 },
  'claude-mythos-5': { input: 10, output: 50, cacheRead: 0.1 },
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.05 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.05 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.1 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.1 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.1 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.1 },
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.1 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.05 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.05 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.1, long: { over: 100_000, input: 0.5, output: 2.5 } },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1 },
};
const WEB_SEARCH_USD = 0.01;

/** The price row for a model id, dated or not ("claude-haiku-4-5-20251001"), or null. */
export function priceFor(model, prices = CLAUDE_PRICES) {
  const id = String(model ?? '');
  return prices[id] ?? prices[id.replace(/-\d{8}$/, '')] ?? null;
}

const num = (v) => Number(v) || 0;

/** The tokens of an API answer's `usage`, split the way they are billed. */
export function tokensOf(usage) {
  const u = usage || {};
  const written = num(u.cache_creation_input_tokens);
  const hour = num(u.cache_creation?.ephemeral_1h_input_tokens);
  return {
    input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens),
    cacheWrite5m: Math.max(0, written - hour), cacheWrite1h: hour, webSearches: num(u.server_tool_use?.web_search_requests),
  };
}

/** What one answer cost in dollars, or null when it isn't known (no price for the model, or no usage in the answer). `params` is the request (fast mode and US-only cost more). */
export function claudeCost(model, usage, { params = {}, prices = CLAUDE_PRICES } = {}) {
  const p = priceFor(model, prices);
  if (!p || !usage) return null;
  const t = tokensOf(usage);
  const prompt = t.input + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;
  const { input, output } = p.long && prompt > p.long.over ? p.long : p;
  const tokens = (t.input + t.cacheRead * (p.cacheRead ?? 0.1) + t.cacheWrite5m * 1.25 + t.cacheWrite1h * 2) * input + t.output * output;
  const times = (params.speed === 'fast' ? 2 : 1) * (params.inference_geo === 'us' ? 1.1 : 1);
  return (tokens * times) / 1_000_000 + t.webSearches * WEB_SEARCH_USD;
}

/** Why an answer can't be used. `reason`: 'refusal' | 'cut_off' | 'empty' | 'not_json'. */
export class ClaudeAnswerError extends Error {
  constructor(reason, message) { super(message); this.name = 'ClaudeAnswerError'; this.reason = reason; }
}

/** The answer's text; throws ClaudeAnswerError for a refusal or an empty answer. */
export function answerText(res) {
  if (res?.stop_reason === 'refusal') throw new ClaudeAnswerError('refusal', 'Claude declined to answer this.');
  const text = (res?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (!text.trim()) throw new ClaudeAnswerError('empty', 'Claude returned nothing.');
  return text;
}

/** The answer read as JSON (a request with output_config.format); an answer cut off by max_tokens says so. */
export function answerJson(res) {
  const text = answerText(res);
  try { return JSON.parse(text); } catch {
    if (res.stop_reason === 'max_tokens') throw new ClaudeAnswerError('cut_off', 'Claude’s answer was cut off. Raise max_tokens.');
    throw new ClaudeAnswerError('not_json', 'Claude’s answer was not in the expected shape.');
  }
}

/**
 * { status, error } to send a person. Never Anthropic's own status: its 401 would read as a signed-out session.
 */
export function claudeFailure(err) {
  if (err instanceof ClaudeAnswerError) return { status: 502, error: err.message };
  if (err?.code === 'no_key') return { status: 503, error: err.message };
  const s = Number(err?.status);
  if (s === 401 || s === 403) return { status: 502, error: 'Claude refused the API key. Check it in Settings.' };
  if (s === 429 || s === 529) return { status: 503, error: 'Claude is busy. Try again in a minute.' };
  if (s === 400 || s === 413 || s === 422) return { status: 502, error: 'Claude couldn’t take this request.' };
  return { status: 502, error: 'Claude didn’t answer. Try again.' };
}

/** What a route throws: `refused` means it won't take this request (no reason to stop using it). */
export class RouteError extends Error {
  constructor(message, { refused = false } = {}) { super(message); this.name = 'RouteError'; this.refused = refused; }
}

// Turned away before any work: free. A timeout, or an answer the SDK couldn't read, may have been billed.
const refusedUnbilled = (err) => Number(err?.status) >= 400;

const wantsJson = (params) => Boolean(params?.output_config?.format?.schema);

/**
 * @param {{Anthropic?: any, apiKey?: string | (() => any), client?: any, route?: any, useRoute?: () => any, cooldownMs?: number, timeoutMs?: number, maxRetries?: number, beta?: boolean, log?: any, prices?: Record<string, any>, now?: () => number, logger?: any}} [options]
 */
export function createClaude({
  Anthropic, apiKey, client = null, route = null, useRoute = () => true, cooldownMs = 5 * 60_000,
  timeoutMs = 60_000, maxRetries = 1, beta = false, log = null, prices = {}, now = () => Date.now(), logger = console,
} = {}) {
  if (!client && !Anthropic && !route) throw new Error('createClaude needs Anthropic (the SDK class) or a client');
  const table = { ...CLAUDE_PRICES, ...prices };
  let routeDownUntil = 0;
  let made = null; // { key, sdk }

  const readKey = async () => {
    const k = typeof apiKey === 'function' ? await apiKey() : apiKey;
    return String(k ?? '').trim() || null;
  };
  async function sdk() {
    if (client) return client;
    const key = await readKey();
    if (!key || !Anthropic) return null;
    if (made?.key !== key) made = { key, sdk: new Anthropic({ apiKey: key }) };
    return made.sdk;
  }
  const messagesOf = (c) => (beta ? c.beta.messages : c.messages);
  const noKey = (msg) => Object.assign(new Error(msg), { code: 'no_key' });

  async function record(row) {
    if (!log) return;
    try { await log.add({ at: now(), ...row }); } catch (err) { logger.warn?.(`[claude] could not log the call: ${err?.message || err}`); }
  }
  const row = (kind, params, res, t0, more) => {
    const t = tokensOf(res?.usage);
    return {
      kind, model: String(res?.model || params.model || ''), ms: now() - t0, ok: true, fallback: false, error: null,
      inTokens: t.input, outTokens: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite5m + t.cacheWrite1h, ...more,
    };
  };
  const costOf = (params, res) => claudeCost(params.model, res?.usage, { params, prices: table });

  async function routeReady(params, hasKey) {
    if (!route || (hasKey && now() < routeDownUntil)) return false;
    if (route.canSend && !route.canSend(params)) return false;
    try { return Boolean(await useRoute()); } catch { return true; }
  }

  async function viaApi(c, method, params, { kind, timeoutMs: ms, signal, fallback }) {
    const t0 = now();
    try {
      // After the route failed, the person has already waited: one try.
      const res = await messagesOf(c)[method](params, { timeout: ms ?? timeoutMs, maxRetries: fallback ? 0 : maxRetries, ...(signal ? { signal } : {}) });
      const cost = costOf(params, res);
      await record(row(kind, params, res, t0, { via: 'api', fallback, costUsd: cost }));
      // Defined on the SDK's own object, so its getters (parsed_output) keep working.
      return Object.assign(res, { via: 'api', fallback, cost_usd: cost });
    } catch (err) {
      await record(row(kind, params, null, t0, { via: 'api', fallback, ok: false, costUsd: refusedUnbilled(err) ? 0 : null, error: `${err?.status ?? ''} ${err?.name ?? 'Error'}`.trim() }));
      throw err;
    }
  }

  async function call(method, params, { kind = 'other', label, timeoutMs: ms, signal } = {}) {
    if (params?.stream) throw new Error('claude.create can’t stream; use claude.stream');
    const c = await sdk();
    let fallback = false;
    if (method === 'create' && await routeReady(params, Boolean(c))) {
      const t0 = now();
      try {
        const res = await route.send(params, { kind, label, signal });
        // An answer that isn't what was asked for counts as a failure, so the key still answers.
        if (wantsJson(params) && res.stop_reason !== 'refusal') answerJson(res);
        // Not billed to the key: the cost is what it would have been.
        const cost = res.cost_usd ?? costOf(params, res);
        await record(row(kind, params, res, t0, { via: route.name || 'route', costUsd: cost }));
        return { ...res, via: route.name || 'route', fallback: false, cost_usd: cost };
      } catch (err) {
        const why = String(err?.message || err).slice(0, 200);
        await record(row(kind, params, null, t0, { via: route.name || 'route', ok: false, costUsd: 0, error: why }));
        // Stopped by the person: not an outage, and nothing to answer any more.
        if (signal?.aborted) throw err;
        if (err?.refused) logger.error?.(`[claude] ${route.name || 'route'} refused the request: ${why}`);
        else {
          routeDownUntil = now() + cooldownMs;
          logger.warn?.(`[claude] ${route.name || 'route'} didn't answer${c ? '; using the API key' : ''}: ${why}`);
        }
        if (!c) throw Object.assign(noKey(`${route.label || 'The other computer'} didn’t answer and no Claude API key is set.`), { cause: err });
        fallback = true;
      }
    }
    if (!c) throw noKey('No Claude API key is set. Add one in Settings.');
    return viaApi(c, method, params, { kind, timeoutMs: ms, signal, fallback });
  }

  return {
    /** The Messages API's create: same params, same answer, plus via, fallback and cost_usd. */
    create: (params, options) => call('create', params, options),
    /** The SDK's messages.parse (parsed_output). Always on the API key. */
    parse: (params, options) => call('parse', params, options),
    /** The SDK's own message stream, always on the API key. Logged when it ends, however it ends. */
    async stream(params, { kind = 'other', signal } = {}) {
      const c = await sdk();
      if (!c) throw noKey('No Claude API key is set. Add one in Settings.');
      const t0 = now();
      const s = messagesOf(c).stream(params, signal ? { signal } : undefined);
      s.finalMessage().then(
        (res) => record(row(kind, params, res, t0, { via: 'api', costUsd: costOf(params, res) })),
        // Tokens sent before a stop are still billed, and not known here: no cost, so it counts as unpriced.
        (err) => record(row(kind, params, null, t0, { via: 'api', ok: false, costUsd: null, error: String(err?.name || 'Error') })),
      );
      return s;
    },
    /** Whether a call could run at all: a key, a test client, or a route that is turned on. */
    async available() {
      if (await sdk()) return true;
      try { return Boolean(route && await useRoute()); } catch { return false; }
    },
    /** { days, total, byKind, byModel }: calls, errors, tokens and dollars. costUsd is what the key was billed; otherUsd is what the route saved. */
    async usage({ days = 30 } = {}) {
      if (!log) return { days, ...summarise([]) };
      return { days, ...summarise(await log.groups(now() - days * 86_400_000)) };
    },
    /** Ends a cooldown (after a good test of the route). */
    resetRoute() { routeDownUntil = 0; },
  };
}

function summarise(groups) {
  const blank = () => ({ calls: 0, errors: 0, inTokens: 0, outTokens: 0, costUsd: 0, otherUsd: 0, unpriced: 0 });
  const add = (a, g) => {
    a.calls += g.calls; a.errors += g.errors; a.inTokens += g.inTokens; a.outTokens += g.outTokens; a.unpriced += g.unpriced;
    if (g.via === 'api') a.costUsd += g.costUsd; else a.otherUsd += g.costUsd;
  };
  const total = blank();
  const by = (key) => {
    const m = new Map();
    for (const g of groups) { if (!m.has(g[key])) m.set(g[key], { [key]: g[key], ...blank() }); add(m.get(g[key]), g); }
    return [...m.values()].sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls);
  };
  for (const g of groups) add(total, g);
  return { total, byKind: by('kind'), byModel: by('model') };
}

// ---- Project Hub as a route ---------------------------------------------------------------

// Plain http only reaches this machine, the LAN or the tailnet: the token rides in a header.
const PRIVATE_HOST = /^(localhost|host\.docker\.internal|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[::1\]|[a-z0-9-]+(\.[a-z0-9-]+)*\.(ts\.net|local|internal))$/i;

/**
 * Sends a call to Project Hub, which runs it on the Claude subscription. null when url or token is missing or
 * unsafe (http to a public address), so it can go straight into createClaude({ route }).
 *   hubRoute({ url: process.env.PROJECTHUB_AI_URL, token: process.env.PROJECTHUB_AI_TOKEN, path: '/api/autodealer/ai', header: 'x-autodealer-token' })
 * It takes one user message (text and JPEG photos) with a JSON Schema; anything else goes to the API key.
 * @param {{url?: string, token?: string, path?: string, header?: string, name?: string, label?: string, timeoutMs?: number | ((kind: string) => number), fetch?: any}} [options]
 */
export function hubRoute({ url, token, path, header, name = 'hub', label = 'The Mac mini', timeoutMs = 50_000, fetch: fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  const key = String(token || '').trim();
  let base;
  try { base = new URL(String(url || '').trim()); } catch { return null; }
  if (key.length < 24 || !path || !header) return null;
  if (base.protocol === 'http:' ? !PRIVATE_HOST.test(base.hostname) : base.protocol !== 'https:') return null;

  const blocksOf = (params) => {
    const [m] = params.messages || [];
    return typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : m?.content || [];
  };
  const isPhoto = (b) => b.type === 'image' && b.source?.type === 'base64' && b.source.media_type === 'image/jpeg';
  return {
    name, label,
    canSend: (params) => params.messages?.length === 1 && params.messages[0].role === 'user' && wantsJson(params)
      && !params.tools?.length && blocksOf(params).every((b) => b.type === 'text' || isPhoto(b)),
    async send(params, { kind, label: what, signal } = {}) {
      const blocks = blocksOf(params);
      const sys = params.system;
      const limit = AbortSignal.timeout(typeof timeoutMs === 'function' ? timeoutMs(kind) : timeoutMs);
      const res = await fetchFn(`${base.origin}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [header]: key },
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
        body: JSON.stringify({
          kind, model: params.model, maxTokens: params.max_tokens,
          system: Array.isArray(sys) ? sys.map((b) => b.text).join('\n\n') : sys || '',
          text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n'),
          images: blocks.filter(isPhoto).map((b) => b.source.data),
          schema: params.output_config.format.schema,
          ...(params.output_config.effort ? { effort: params.output_config.effort } : {}),
          ...(what ? { label: String(what).slice(0, 200) } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status !== 200 || typeof data?.text !== 'string') {
        throw new RouteError(`answered ${res.status}${data?.error ? `: ${String(data.error).slice(0, 200)}` : ''}`, { refused: res.status === 400 || res.status === 413 });
      }
      return {
        type: 'message', role: 'assistant', model: params.model, content: [{ type: 'text', text: data.text }],
        stop_reason: data.stop_reason ?? 'end_turn', usage: data.usage ?? null, // unknown, not zero
      };
    },
  };
}

// ---- log: add(row), groups(since) ------------------------------------------------------------

/** CREATE TABLE for Postgres and SQLite. Idempotent. */
export function claudeLogSchemaSql({ table = 'claude_calls' } = {}) {
  const t = ident(table);
  return `
CREATE TABLE IF NOT EXISTS ${t} (
  at BIGINT NOT NULL,
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  via TEXT NOT NULL,
  fallback INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  ms INTEGER NOT NULL DEFAULT 0,
  in_tokens BIGINT NOT NULL DEFAULT 0,
  out_tokens BIGINT NOT NULL DEFAULT 0,
  cache_read BIGINT NOT NULL DEFAULT 0,
  cache_write BIGINT NOT NULL DEFAULT 0,
  cost_usd DOUBLE PRECISION,
  error TEXT
);
CREATE INDEX IF NOT EXISTS ix_${t}_at ON ${t} (at);
`;
}

function sqlClaudeLog(q, { table = 'claude_calls', keepDays = 400 } = {}) {
  const t = ident(table);
  let prunedAt = 0;
  return {
    async add(r) {
      await q(`INSERT INTO ${t} (at, kind, model, via, fallback, ok, ms, in_tokens, out_tokens, cache_read, cache_write, cost_usd, error)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [r.at, String(r.kind).slice(0, 80), r.model, r.via, r.fallback ? 1 : 0, r.ok ? 1 : 0, Math.round(r.ms), r.inTokens, r.outTokens, r.cacheRead, r.cacheWrite, r.costUsd, r.error?.slice(0, 200) ?? null]);
      if (r.at - prunedAt > 86_400_000) { prunedAt = r.at; await q(`DELETE FROM ${t} WHERE at < $1`, [r.at - keepDays * 86_400_000]); }
    },
    async groups(since) {
      const rows = await q(`SELECT kind, model, via, COUNT(*) AS calls, SUM(1 - ok) AS errors, SUM(in_tokens + cache_read + cache_write) AS in_tokens,
          SUM(out_tokens) AS out_tokens, SUM(COALESCE(cost_usd, 0)) AS cost, SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unpriced
        FROM ${t} WHERE at >= $1 GROUP BY kind, model, via`, [since]);
      return rows.map((r) => ({
        kind: r.kind, model: r.model, via: r.via, calls: num(r.calls), errors: num(r.errors), inTokens: num(r.in_tokens),
        outTokens: num(r.out_tokens), costUsd: num(r.cost), unpriced: num(r.unpriced),
      }));
    },
  };
}

/** Postgres log on a pg Pool. Create the table first with claudeLogSchemaSql(). */
export const pgClaudeLog = (pool, options) => sqlClaudeLog(pgRunner(pool), options);

/** SQLite log on a better-sqlite3 Database; makes its table. */
export function sqliteClaudeLog(db, options) {
  db.exec(claudeLogSchemaSql(options));
  return sqlClaudeLog(sqliteRunner(db), options);
}

/** In-memory log, for tests and demos. */
export function memoryClaudeLog() {
  const rows = [];
  return {
    rows,
    async add(r) { rows.push(r); },
    async groups(since) {
      const m = new Map();
      for (const r of rows.filter((x) => x.at >= since)) {
        const k = [r.kind, r.model, r.via].join('\n');
        const g = m.get(k) || { kind: r.kind, model: r.model, via: r.via, calls: 0, errors: 0, inTokens: 0, outTokens: 0, costUsd: 0, unpriced: 0 };
        g.calls++; g.errors += r.ok ? 0 : 1; g.inTokens += r.inTokens + r.cacheRead + r.cacheWrite; g.outTokens += r.outTokens;
        g.costUsd += r.costUsd ?? 0; g.unpriced += r.costUsd == null ? 1 : 0;
        m.set(k, g);
      }
      return [...m.values()];
    },
  };
}
