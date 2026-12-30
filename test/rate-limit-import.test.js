import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// express-rate-limit drops its default export in the next major version, and from 8.7.6 warns in the app's log about it.
it('server files import express-rate-limit by name, never its default export', () => {
  const imports = readdirSync('server', { recursive: true })
    .filter((f) => String(f).endsWith('.js'))
    .flatMap((f) => [...readFileSync(`server/${f}`, 'utf8').matchAll(/^import (.+) from 'express-rate-limit';$/gm)].map((m) => `${f}: ${m[1]}`));
  expect(imports.length).toBeGreaterThan(0);
  expect(imports.filter((i) => !/: \{ (?!default\b)[^}]+\}$/.test(i))).toEqual([]);
});
