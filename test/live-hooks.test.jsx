import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useEventStream, usePoll } from '../src/index.js';

let streams;
class FakeSource {
  constructor(url) { this.url = url; this.readyState = 0; this.on = {}; streams.push(this); }
  addEventListener(n, f) { this.on[n] = f; }
  close() { this.readyState = 2; this.closed = true; }
  open() { this.readyState = 1; this.onopen(); }
  say(data, type = 'message', id = '') { (type === 'message' ? this.onmessage : this.on[type])({ data, type, lastEventId: id }); }
  drop(forGood) { this.readyState = forGood ? 2 : 0; this.onerror(); }
}
beforeEach(() => { streams = []; vi.useFakeTimers(); vi.stubGlobal('EventSource', FakeSource); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); hide(false); });
const hide = (on) => { Object.defineProperty(document, 'hidden', { configurable: true, value: on }); };
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('useEventStream', () => {
  it('reads JSON and named events, and reports status', () => {
    const onMessage = vi.fn(); const onOpen = vi.fn();
    const { result, unmount } = renderHook(() => useEventStream('/s', { onMessage, onOpen, events: ['task'] }));
    expect(result.current.status).toBe('connecting');
    act(() => streams[0].open());
    expect(result.current.status).toBe('open');
    expect(onOpen).toHaveBeenLastCalledWith({ again: false });
    act(() => { streams[0].say('{"a":1}', 'task', '7'); });
    expect(onMessage).toHaveBeenLastCalledWith({ a: 1 }, { event: 'task', id: '7' });
    act(() => { streams[0].say('plain'); });
    expect(result.current.last).toBe('plain');
    unmount();
    expect(streams[0].closed).toBe(true);
    expect(streams).toHaveLength(1); // a new onMessage or events array on each render opens nothing new
  });
  it('leaves a dropped line to the browser, and reopens a refused one itself, waiting longer each time', async () => {
    const onOpen = vi.fn();
    const { result } = renderHook(() => useEventStream('/s', { onOpen }));
    act(() => streams[0].open());
    act(() => streams[0].drop(false));
    expect(result.current.status).toBe('waiting');
    await settle(60_000);
    expect(streams).toHaveLength(1);
    act(() => streams[0].drop(true));
    await settle(2000);
    expect(streams).toHaveLength(2);
    act(() => streams[1].drop(true));
    await settle(2000);
    expect(streams).toHaveLength(2);
    await settle(2000);
    expect(streams).toHaveLength(3);
    act(() => streams[2].open());
    expect(onOpen).toHaveBeenLastCalledWith({ again: true });
  });
  it('is off without a url', () => {
    const { result } = renderHook(() => useEventStream(null));
    expect(result.current.status).toBe('off');
    expect(streams).toHaveLength(0);
  });
});

describe('usePoll', () => {
  it('runs now and every ms after the last one finished, never two at once', async () => {
    let finish;
    const fn = vi.fn(() => new Promise((r) => { finish = r; }));
    const { result } = renderHook(() => usePoll(fn, 1000));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0].headers).toEqual({ 'X-Background-Request': '1' });
    await settle(5000);
    act(() => { result.current.refresh(); });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.current.running).toBe(true);
    finish(); await settle();
    await settle(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await settle(1);
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('stops while the tab is hidden and catches up on return; Refresh counts as the person', async () => {
    const fn = vi.fn(async () => {});
    const { result } = renderHook(() => usePoll(fn, 1000));
    await settle();
    hide(true);
    await settle(10_000);
    expect(fn).toHaveBeenCalledTimes(1);
    hide(false);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(fn).toHaveBeenCalledTimes(2);
    await act(async () => { await result.current.refresh(); });
    expect(fn.mock.calls[2][0].headers).toEqual({});
  });
  it('a failure is kept and the next run still comes; unmount aborts', async () => {
    let bad = true;
    const fn = vi.fn(async () => { if (bad) throw new Error('down'); });
    const { result, unmount } = renderHook(() => usePoll(fn, 1000));
    await settle();
    expect(result.current.error.message).toBe('down');
    bad = false;
    await settle(1000);
    expect(result.current.error).toBe(null);
    unmount();
    expect(fn.mock.calls[0][0].signal.aborted).toBe(true);
    await settle(5000);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
