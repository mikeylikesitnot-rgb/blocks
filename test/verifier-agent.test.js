/*
 * BLK-091: the verifier's browser rules. The agent is a markdown file, so the rules can only be
 * checked as text: these tests keep each acceptance criterion from being edited away by accident.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const agent = readFileSync(join(process.cwd(), 'agents', 'verifier.md'), 'utf8');
const handoff = readFileSync(join(process.cwd(), 'docs', 'decisions', 'handoff.md'), 'utf8');
const frontmatter = agent.split('---')[1];
const tools = frontmatter.match(/^tools:(.*)$/m)[1].split(',').map((t) => t.trim());
const flat = (s) => s.replace(/\s+/g, ' ');
const rules = flat(agent);

describe('verifier agent browser rules', () => {
  it('gets Chrome tools to open, click and read the console, and still has no Edit or Write', () => {
    const chrome = ['navigate', 'computer', 'read_page', 'read_console_messages', 'tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp']
      .map((t) => `mcp__claude-in-chrome__${t}`);
    expect([...tools].sort()).toEqual(['Read', 'Grep', 'Glob', 'Bash', ...chrome].sort());
  });

  it('attaches URL, what was seen and console output as evidence per step', () => {
    expect(rules).toMatch(/Read the console after every step/);
    expect(rules).toMatch(/Evidence per step: the URL, what you saw, the console output/);
  });

  it('returns browser steps as HUMAN-ONLY, never PASS, when Chrome is not connected', () => {
    expect(rules).toMatch(/every browser step is HUMAN-ONLY with exact steps, never PASS/);
    expect(rules).toMatch(/a browser step when Chrome is not connected/);
  });

  it('fails on a console error or a click that does not do what the step says, with repro steps', () => {
    expect(rules).toMatch(/Any console error is a FAIL, with the console line and the steps to reproduce it/);
    expect(rules).toMatch(/A click that does not do what the step says is a FAIL too/);
    expect(rules).toMatch(/steps to reproduce it, on a login page too/);
    expect(rules).toMatch(/read the console once, reload, then read it again/);
  });

  it('types only into localhost forms and never sends, posts, buys or signs in', () => {
    expect(rules).toMatch(/Only open pages on `localhost`, `127\.0\.0\.1` or `\[::1\]`/);
    expect(rules).toMatch(/Type only into forms on localhost/);
    expect(rules).toMatch(/no publish, book, buy or sign in, and never type into outside sites/);
    expect(rules).toMatch(/would send the tab to another host/);
  });

  it('stops on a login or checkpoint page without entering credentials', () => {
    expect(rules).toMatch(/On a login, checkpoint, CAPTCHA or 2FA page, stop and never enter credentials\. Return HUMAN-ONLY .* or QUESTION/);
    expect(rules).toMatch(/"needs signed-in session" that lands on a login page is HUMAN-ONLY/);
    expect(rules).toMatch(/you may look at it, with no typing and no signing in/);
  });

  it('says it has a browser when Chrome is connected, and the old no-browser line is gone', () => {
    expect(rules).toMatch(/You have a browser when Claude in Chrome is connected/);
    expect(flat(handoff)).toMatch(/has a browser when Claude in Chrome is connected/);
    for (const text of [rules, flat(handoff)]) {
      expect(text).not.toMatch(/no browser tools/i);
      expect(text).not.toMatch(/has no browser/i);
      expect(text).not.toMatch(/tool you do not have \(for example a browser\)/);
    }
  });
});
