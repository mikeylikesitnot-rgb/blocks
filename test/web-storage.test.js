import { describe, it, expect } from 'vitest';

// Node 25+ ships a global localStorage that is undefined without
// --localstorage-file and hides jsdom's. vite.config.js turns it off in test workers.
describe('test environment web storage', () => {
  it('localStorage and sessionStorage are jsdom storage that works', () => {
    for (const name of ['localStorage', 'sessionStorage']) {
      const store = globalThis[name];
      expect(store, name).toBeDefined();
      expect(store).toBe(window[name]);
      store.setItem('blk-ws', '1');
      expect(store.getItem('blk-ws')).toBe('1');
      store.clear();
      expect(store.getItem('blk-ws')).toBeNull();
    }
  });
});
