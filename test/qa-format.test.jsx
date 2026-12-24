import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { OverlayProvider } from '../src/index.js';
import { QaBoard } from '../src/qa/index.js';
import { formatPostNodes } from '../src/qa/format.js';
import { cleanRichNodes } from '../src/editor/clean.js';
import { memoryQaStore } from '../server/qaStores.js';
import { fakeQaClient, seedLongQa, LONG_ANSWER, LONG_QUESTION } from '../demo/qaFake.js';

const show = (html) => { const el = document.createElement('div'); el.append(formatPostNodes(cleanRichNodes(html))); return el; };
const heads = (el) => [...el.querySelectorAll('h3')].map((h) => h.textContent);

describe('formatPostNodes', () => {
  it('lays out a long answer: lead, headings, bullets, steps with their own bullets', () => {
    const el = show(LONG_ANSWER);
    expect(el.firstElementChild.className).toBe('mk-qa-lead');
    expect(el.firstElementChild.querySelector('strong').textContent).toBe('Short answer:');
    expect(heads(el)).toEqual(['Safety', 'Steps (typical for this platform)']);
    const [steps, step5] = el.querySelectorAll('ol');
    expect(steps.children).toHaveLength(4); // the 4th comes from the next paragraph
    expect(steps.children[1].querySelectorAll('ul li')).toHaveLength(2);
    expect(step5.start).toBe(5); // code came between
    expect(el.querySelector('pre').textContent).toBe('- not a list: `scan`');
    expect(el.querySelector('ul strong').textContent).toBe('Never');
  });

  it('keeps answers under their numbered question and bolds short labels', () => {
    const el = show(LONG_QUESTION);
    expect(heads(el)).toEqual(['What a good answer must cover']);
    const qs = el.querySelectorAll('ol > li');
    expect(qs).toHaveLength(2);
    expect(qs[0].innerHTML).toContain('<br>airbag light');
    expect([...el.querySelectorAll('p strong')].map((s) => s.textContent)).toEqual(['Vehicle:', 'Mileage:']);
  });

  it('a label over a list that is already a list, ## and an all-bold line are headings', () => {
    expect(heads(show('<p>Tools:</p><ul><li>Torx</li></ul>'))).toEqual(['Tools']);
    expect(heads(show('<p>## After the job</p><p>Clear codes.</p>'))).toEqual(['After the job']);
    expect(heads(show('<p>**Parts**</p><p>One.</p>'))).toEqual(['Parts']);
  });

  it('leaves prose, code, links and real lists alone', () => {
    for (const html of [
      '<p>In 2014. it broke, and 10:30 is late. See <a href="https://a.co/x" rel="noopener noreferrer" target="_blank">https://a.co/x</a></p>',
      '<p>Run this first:</p><pre><code>**x**\n1. y</code></pre>',
      '<p>one<br>two</p>', '<ol><li>a</li></ol>', '<p>2 ** 3 ** 4 and <code>**kw**</code></p>',
      '<p>I tried it. It failed.<br>so then these steps:<br>nothing</p>',
      '<p>Change src/**/*.ts and test/**/*.ts only.</p>', '<p>2**3**4 and 2**10 or 2**20</p>',
      '<p>Run:<br># install deps<br>npm ci<br># build<br>npm run build</p>', '<p>## </p>',
      '<p>It costs about<br>100. That is fine.</p>',
    ]) expect(show(html).innerHTML).toBe(html);
  });

  it('headings keep their link and code; bold spans inline code', () => {
    expect(show('<p>See <a href="https://a.co/x">the manual</a>:<br>- a</p>').querySelector('h3 a').getAttribute('href')).toBe('https://a.co/x');
    expect(show('<p>In <code>a.ts</code>:</p><ul><li>x</li></ul>').querySelector('h3').innerHTML).toBe('In <code>a.ts</code>');
    expect(show('<p>**Run <code>npm ci</code> first** then go, **now**.</p>').innerHTML).toBe('<p><strong>Run <code>npm ci</code> first</strong> then go, <strong>now</strong>.</p>');
    expect(show('<p>**a<br>b**</p>').innerHTML).toBe('<p>**a<br>b**</p>');
  });

  it('a label with no blank line above it, and indented bullets', () => {
    expect(heads(show('<p>Safety:<br>- one<br>After that, call me.<br>Steps:<br>1. a</p>'))).toEqual(['Safety', 'Steps']);
    const ul = show('<p>- Torx set<br>  - T30<br>  - T25<br>- Pliers</p>').querySelector('ul');
    expect(ul.children).toHaveLength(2);
    expect(ul.querySelectorAll(':scope ul li')).toHaveLength(2);
  });

  it('typed tags stay text', () => {
    const el = show('<p>- &lt;img src=x onerror=alert(1)&gt;<br>- **&lt;script&gt;**</p><script>alert(1)</script>');
    expect(el.querySelector('img, script')).toBeNull();
    expect(el.querySelectorAll('li')[0].textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('QaBoard formatPosts and collapseAnswered', () => {
  beforeEach(() => {
    window.scrollTo = () => {};
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(600); // jsdom has no layout
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  async function open(props, { answered = true } = {}) {
    const store = memoryQaStore();
    const id = await seedLongQa(store);
    if (!answered) { const q = await store.getQuestion('main', id, null); await store.deleteAnswer('main', q.answers[0].id); }
    window.history.replaceState(null, '', `/?qa=${id}`);
    render(<OverlayProvider><QaBoard client={fakeQaClient({ store, getViewer: () => ({ id: 'u1', name: 'Ana Lopez' }) })} {...props} /></OverlayProvider>);
    await screen.findByText(/clock spring on the steering wheel/);
  }

  it('off by default', async () => {
    await open({});
    expect(document.querySelector('.mk-qa-body h3')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('an answered question opens and closes; the answer is never cut', async () => {
    await open({ formatPosts: true, collapseAnswered: true });
    expect(document.querySelectorAll('.mk-qa-cut')).toHaveLength(1);
    expect(document.querySelector('article[aria-label="Question"] .mk-qa-cut')).toBeTruthy();
    const more = screen.getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(document.querySelector('.mk-qa-cut')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('an unanswered question stays open', async () => {
    await open({ formatPosts: true, collapseAnswered: true }, { answered: false });
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(document.querySelector('.mk-qa-body h3')).toBeTruthy();
  });
});
