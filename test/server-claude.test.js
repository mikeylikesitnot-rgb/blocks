// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  answerJson, answerText, claudeCost, claudeFailure, claudeLogSchemaSql, createClaude, hubRoute, memoryClaudeLog, pgClaudeLog, priceFor, RouteError, sqliteClaudeLog,
} from '../server/claude.js';
import { onEveryStore } from './stores.js';

const quiet = { error() {}, warn() {} };
const M = 'claude-haiku-5-5';
const params = { model: M, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] };
const jsonParams = { ...params, output_config: { format: { type: 'json_schema', schema: { type: 'object' } } } };
const answer = (text, usage = { input_tokens: 1000, output_tokens: 200 }) => ({ model: M, content: [{ type: 'text', text }], stop_reason: 'end_turn', usage });
const fake = (create) => ({ messages: { create: vi.fn(create) } });

describe('claudeCost', () => {
  it('prices input, output and cache the way the price page does', () => {
    // The page's own example: 10,000 fresh and 40,000 cached input, 15,000 output on Opus 5.6 = $0.348.
    expect(claudeCost('claude-opus-5-6', { input_tokens: 10_000, cache_read_input_tokens: 40_000, output_tokens: 15_000 })).toBeCloseTo(0.348, 6);
    expect(claudeCost('claude-sonnet-4-6', { cache_creation_input_tokens: 2_000_000, cache_creation: { ephemeral_1h_input_tokens: 1_000_000 } })).toBeCloseTo(3.75 + 6, 6);
  });
  it('Haiku 5.5 costs more past 100,000 prompt tokens, cached ones counted', () => {
    expect(claudeCost(M, { input_tokens: 100_000 })).toBeCloseTo(0.01, 6);
    expect(claudeCost(M, { input_tokens: 1000, cache_read_input_tokens: 100_000, output_tokens: 1_000_000 })).toBeCloseTo(0.0005 + 0.005 + 2.5, 6);
  });
  it('fast mode, US-only and web searches', () => {
    const u = { input_tokens: 1_000_000 };
    expect(claudeCost('claude-opus-5-6', u, { params: { speed: 'fast', inference_geo: 'us' } })).toBeCloseTo(8.8, 6);
    expect(claudeCost('claude-opus-5-6', { server_tool_use: { web_search_requests: 3 } })).toBeCloseTo(0.03, 6);
  });
  it('reads dated ids, and an unknown model has no price rather than a free one', () => {
    expect(priceFor('claude-haiku-4-5-20251001').input).toBe(1);
    expect(claudeCost('claude-next-9', { input_tokens: 5 })).toBe(null);
  });
});

describe('createClaude', () => {
  onEveryStore({ memory: memoryClaudeLog, sqlite: sqliteClaudeLog, pg: pgClaudeLog, schema: claudeLogSchemaSql(), tables: ['claude_calls'] }, (make) => {
    it('logs each call and adds up by kind and model, never the words', async () => {
      const log = await make();
      const add = vi.spyOn(log, 'add');
      let fail = false;
      const claude = createClaude({ log, logger: quiet, client: fake(async (p) => { if (fail) throw Object.assign(new Error('SECRET PROMPT too long'), { status: 400 }); return { ...answer('hello'), model: p.model }; }) });
      const res = await claude.create(params, { kind: 'reply' });
      expect(res).toMatchObject({ via: 'api', fallback: false });
      expect(res.cost_usd).toBeCloseTo(0.0002, 8);
      expect(answerText(res)).toBe('hello');
      await claude.create({ ...params, model: 'claude-next-9' }, { kind: 'new' });
      fail = true;
      await expect(claude.create(params, { kind: 'reply' })).rejects.toThrow();
      expect(JSON.stringify(add.mock.calls)).not.toMatch(/SECRET|hello|"hi"/);
      const u = await claude.usage({ days: 1 });
      expect(u.total).toMatchObject({ calls: 3, errors: 1, inTokens: 2000, outTokens: 400, unpriced: 1 });
      expect(u.total.costUsd).toBeCloseTo(0.0002, 8);
      expect(u.byKind.map((k) => [k.kind, k.calls, k.errors])).toEqual([['reply', 2, 1], ['new', 1, 0]]);
    });
  });

  it('makes one SDK client per key, and says so when there is none', async () => {
    let key = 'k1';
    const made = vi.fn();
    class Anthropic { constructor(o) { made(o); this.messages = { create: async () => answer('ok') }; } }
    const claude = createClaude({ Anthropic, apiKey: () => key, logger: quiet });
    await claude.create(params); await claude.create(params);
    expect(made).toHaveBeenCalledTimes(1);
    key = 'k2';
    await claude.create(params);
    expect(made).toHaveBeenLastCalledWith({ apiKey: 'k2' });
    key = '';
    expect(await claude.available()).toBe(false);
    const err = await claude.create(params).catch((e) => e);
    expect(claudeFailure(err)).toEqual({ status: 503, error: 'No Claude API key is set. Add one in Settings.' });
  });
  it('a log that fails never fails the call', async () => {
    const claude = createClaude({ client: fake(async () => answer('ok')), log: { add: async () => { throw new Error('db'); } }, logger: quiet });
    expect(answerText(await claude.create(params))).toBe('ok');
  });

  describe('route', () => {
    const setup = (send, o = {}) => {
      let t = 1e12;
      const client = o.client === null ? null : fake(async () => answer('{"from":"key"}'));
      const log = memoryClaudeLog();
      const claude = createClaude({ client, route: { name: 'hub', send: vi.fn(send) }, log, now: () => t, logger: quiet, ...o.more });
      return { claude, client, log, pass: (ms) => { t += ms; } };
    };
    it('answers first; its cost is kept apart from what the key was billed', async () => {
      const { claude, client } = setup(async () => answer('{"from":"hub"}'));
      const res = await claude.create(jsonParams);
      expect(res.via).toBe('hub');
      expect(answerJson(res)).toEqual({ from: 'hub' });
      expect(client.messages.create).not.toHaveBeenCalled();
      const { total } = await claude.usage();
      expect(total.costUsd).toBe(0);
      expect(total.otherUsd).toBeGreaterThan(0);
    });
    it('falls back to the key with no retry, rests, then is tried again', async () => {
      const send = vi.fn(async () => { throw new Error('off'); });
      const { claude, client, pass, log } = setup(send);
      const res = await claude.create(jsonParams);
      expect(res).toMatchObject({ via: 'api', fallback: true });
      expect(client.messages.create.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
      await claude.create(jsonParams);
      expect(send).toHaveBeenCalledTimes(1);
      pass(5 * 60_000 + 1);
      await claude.create(jsonParams);
      expect(send).toHaveBeenCalledTimes(2);
      expect(log.rows.map((r) => [r.via, r.ok, r.fallback])).toEqual([['hub', false, false], ['api', true, true], ['api', true, false], ['hub', false, false], ['api', true, true]]);
    });
    it('a refused request goes to the key without resting the route; a wrong-shaped answer counts as a failure', async () => {
      const refuse = vi.fn(async () => { throw new RouteError('too big', { refused: true }); });
      const a = setup(refuse);
      await a.claude.create(jsonParams); await a.claude.create(jsonParams);
      expect(refuse).toHaveBeenCalledTimes(2);
      const b = setup(async () => answer('sorry, no JSON'));
      expect((await b.claude.create(jsonParams)).via).toBe('api');
    });
    it('useRoute false skips it; with no key its failure is the answer', async () => {
      const send = vi.fn(async () => { throw new Error('off'); });
      await setup(send, { more: { useRoute: () => false } }).claude.create(jsonParams);
      expect(send).not.toHaveBeenCalled();
      const { claude } = setup(send, { client: null });
      const err = await claude.create(jsonParams).catch((e) => e);
      expect(err.message).toMatch(/didn’t answer and no Claude API key/);
      // No key to fall back on: tried every time, resting or not.
      await claude.create(jsonParams).catch(() => {});
      expect(send).toHaveBeenCalledTimes(2);
    });
    it('a call the person stopped does not go to the key', async () => {
      const abort = new AbortController();
      const { claude, client } = setup(async () => { abort.abort(); throw new Error('aborted'); });
      await expect(claude.create(jsonParams, { signal: abort.signal })).rejects.toThrow('aborted');
      expect(client.messages.create).not.toHaveBeenCalled();
    });
  });

  it('stream is the SDK\'s own, logged when it ends either way', async () => {
    const log = memoryClaudeLog();
    let settle;
    const s = { finalMessage: () => new Promise((yes, no) => { settle = { yes, no }; }) };
    const claude = createClaude({ client: { messages: { stream: () => s } }, log, logger: quiet });
    expect(await claude.stream(params, { kind: 'chat' })).toBe(s);
    settle.yes(answer('x'));
    await vi.waitFor(() => expect(log.rows).toHaveLength(1));
    await claude.stream(params, { kind: 'chat' });
    settle.no(new Error('stopped'));
    await vi.waitFor(() => expect(log.rows).toHaveLength(2));
    expect(log.rows.map((r) => [r.ok, r.costUsd == null])).toEqual([[true, false], [false, true]]);
  });
});

describe('answers', () => {
  it('say why they cannot be used', () => {
    expect(() => answerText({ stop_reason: 'refusal', content: [] })).toThrow(/declined/);
    expect(() => answerText({ content: [] })).toThrow(/nothing/);
    expect(() => answerJson({ ...answer('{"a":'), stop_reason: 'max_tokens' })).toThrow(/cut off/);
    expect(() => answerJson(answer('hey'))).toThrow(/expected shape/);
  });
  it('claudeFailure never passes on a 401', () => {
    for (const status of [400, 401, 403, 429, 500, 529]) expect(claudeFailure({ status }).status).toBeGreaterThanOrEqual(502);
  });
});

describe('hubRoute', () => {
  const token = 't'.repeat(32);
  const base = { url: 'http://mini.example.ts.net:3011', token, path: '/api/ai', header: 'x-app-token' };
  it('is null when it is not set up or would send the token in the clear', () => {
    expect(hubRoute({})).toBe(null);
    expect(hubRoute({ ...base, token: 'short' })).toBe(null);
    expect(hubRoute({ ...base, url: 'http://example.com' })).toBe(null);
    expect(hubRoute({ ...base, url: 'http://127.0.0.1.evil.com' })).toBe(null);
    expect(hubRoute(base)).toBeTruthy();
    expect(hubRoute({ ...base, url: 'https://example.com' })).toBeTruthy();
  });
  it('sends one message with its photos and schema, and reads the answer', async () => {
    const fetch = vi.fn(async () => ({ status: 200, json: async () => ({ text: '{"a":1}', usage: { input_tokens: 5, output_tokens: 2 } }) }));
    const r = hubRoute({ ...base, fetch });
    const p = { ...jsonParams, system: 'Be brief', messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }] }] };
    expect(r.canSend(p)).toBe(true);
    expect(answerJson(await r.send(p, { kind: 'x' }))).toEqual({ a: 1 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://mini.example.ts.net:3011/api/ai');
    expect(init.headers['x-app-token']).toBe(token);
    expect(JSON.parse(init.body)).toMatchObject({ kind: 'x', model: M, maxTokens: 100, system: 'Be brief', text: 'look', images: ['QUJD'], schema: { type: 'object' } });
  });
  it('leaves what it cannot take to the key, and marks a refusal', async () => {
    const r = hubRoute({ ...base, fetch: async () => ({ status: 413, json: async () => ({ error: 'too big' }) }) });
    expect(r.canSend(params)).toBe(false); // no schema
    expect(r.canSend({ ...jsonParams, tools: [{}] })).toBe(false);
    expect(r.canSend({ ...jsonParams, messages: [...jsonParams.messages, { role: 'assistant', content: 'x' }] })).toBe(false);
    expect((await r.send(jsonParams).catch((e) => e)).refused).toBe(true);
  });
});

describe('a cost that is not known', () => {
  const run = async (create, p = params) => {
    const log = memoryClaudeLog();
    const claude = createClaude({ client: fake(create), log, logger: quiet });
    const res = await claude.create(p).catch((e) => e);
    return { res, total: (await claude.usage()).total };
  };
  it('is never logged as free', async () => {
    expect((await run(async () => { throw new Error('timed out'); })).total.unpriced).toBe(1);
    expect((await run(async () => ({ ...answer('hi'), usage: undefined }))).total.unpriced).toBe(1);
    expect((await run(async () => { throw Object.assign(new Error('busy'), { status: 429 }); })).total.unpriced).toBe(0);
  });
  it('create refuses stream: true, which it could not log', async () => {
    expect((await run(async () => answer('hi'), { ...params, stream: true })).res.message).toMatch(/claude\.stream/);
  });
});
