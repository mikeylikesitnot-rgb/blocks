// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Button } from '../src/index.js';
import {
  SiteHeader, Hero, Section, FeatureGrid, LogoStrip, Stats, Testimonials, Pricing, PRICING_PERIODS, Faq, CtaBand, SiteFooter,
} from '../src/site/index.js';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const root = join(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const NAV = [
  { label: 'Product', groups: [
    { title: 'Run the lot', items: [{ label: 'Inventory', href: '/inventory', description: 'Every car' }, { label: 'Leads', href: '/leads' }] },
    { title: 'Sell more', items: [{ label: 'Listings', href: '/listings' }] },
  ], footer: <a href="/features">See every feature</a> },
  { label: 'Pricing', href: '/pricing' },
];
const header = (props = {}) => render(<SiteHeader brand="Lotbook" nav={NAV} actions={<Button href="/signup">Start free</Button>} {...props} />);
const trigger = () => document.querySelector('.mk-site-nav-trigger');
const focused = () => document.activeElement;

const PLANS = [
  { id: 'a', name: 'Starter', price: { monthly: '$39', yearly: '$32' }, features: ['40 cars', { text: 'Texting', included: false }], cta: { label: 'Start free', href: '/s' } },
  { id: 'b', name: 'Pro', highlight: true, badge: 'Most popular', price: { monthly: '$89', yearly: '$74' }, cta: { label: 'Start free', href: '/p' } },
  { id: 'c', name: 'Group', price: 'Talk to us', cta: { label: 'Book a call', onClick: () => {} } },
];

describe('package entry', () => {
  it('exports @mn/blocks/site and site.css, and the CSS uses tokens, not colours', () => {
    expect(pkg.exports['./site'].default).toBe('./src/site/index.js');
    expect(pkg.exports['./site.css']).toBe('./src/site/site.css');
    const css = readFileSync(join(root, 'src/site/site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi)).toBeNull();
  });

  it('every part renders on the server as plain HTML', () => {
    const html = renderToString(
      <>
        <SiteHeader brand="Lotbook" nav={NAV} current="/pricing" />
        <Hero title="Run your lot" lead="All in one" actions={<Button href="/s">Start</Button>} media={<img src="/a.png" alt="App" />} layout="split" />
        <Section id="f" eyebrow="Why" title="Features" lead="Six things"><FeatureGrid items={[{ title: 'Inventory', text: 'Cars', href: '/inv' }]} /></Section>
        <LogoStrip label="Trusted by" items={[{ name: 'Northline' }, { name: 'Logo img', logo: '/l.svg' }]} />
        <Stats items={[{ value: '12,400', label: 'cars sold' }]} />
        <Testimonials items={[{ quote: 'Great', name: 'Rosa Delgado', role: 'Owner', rating: 5 }]} />
        <Pricing plans={PLANS} />
        <Faq items={[{ q: 'Cancel?', a: 'Yes' }]} />
        <CtaBand title="Ready?" actions={<Button href="/s">Start</Button>} />
        <SiteFooter brand="Lotbook" columns={[{ title: 'Product', links: [{ label: 'Pricing', href: '/pricing' }] }]} legal="© 2026" />
      </>,
    );
    expect(html).toContain('<a href="/pricing" class="mk-site-nav-link mk-site-nav-current" aria-current="page">Pricing</a>');
    expect(html).toContain('<h1 class="mk-site-hero-title">Run your lot</h1>');
    expect(html).toMatch(/<h2 id="[^"]+" class="mk-site-title">Features<\/h2>/);
    expect(html).toContain('<details');
    // Footer columns are open in plain HTML (no script, or a wide screen).
    expect(html).toMatch(/<ul id="[^"]+"><li><a href="\/pricing">Pricing<\/a>/);
  });
});

describe('SiteHeader', () => {
  it('opens a panel on click with its groups, links and footer, and marks the current page', () => {
    header({ current: '/leads' });
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().classList.contains('mk-site-nav-current')).toBe(true);
    expect(trigger().textContent).toBe('Product (current section)');
    fireEvent.click(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(trigger().getAttribute('aria-controls'));
    expect(within(panel).getByText('Run the lot')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: /Leads/ }).getAttribute('aria-current')).toBe('page');
    expect(within(panel).getByRole('link', { name: 'See every feature' })).toBeTruthy();
    fireEvent.click(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('↓ opens and focuses the first link; arrows move; Esc closes and returns focus', async () => {
    header();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(focused().textContent).toMatch(/^Inventory/);
    fireEvent.keyDown(focused(), { key: 'ArrowDown' });
    expect(focused().textContent).toMatch(/^Leads/);
    fireEvent.keyDown(focused(), { key: 'End' });
    expect(focused().textContent).toBe('See every feature');
    fireEvent.keyDown(focused(), { key: 'ArrowDown' });
    expect(focused().textContent).toMatch(/^Inventory/);
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(focused()).toBe(trigger());
  });

  it('a mouse hover opens after a moment and leaving closes; a tap does not hover-open', () => {
    vi.useFakeTimers();
    header();
    const li = trigger().closest('li');
    fireEvent.mouseEnter(li);
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    act(() => { vi.advanceTimersByTime(150); });
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    fireEvent.mouseLeave(li);
    act(() => { vi.advanceTimersByTime(300); });
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    fireEvent.touchStart(document.querySelector('.mk-site-header'));
    fireEvent.mouseEnter(li);
    act(() => { vi.advanceTimersByTime(300); });
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('a press on the panel padding (focus going nowhere) keeps it open', () => {
    header();
    fireEvent.click(trigger());
    fireEvent.blur(trigger(), { relatedTarget: null });
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    fireEvent.blur(trigger(), { relatedTarget: screen.getByRole('link', { name: 'Pricing' }) });
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('links go through onNavigate and close the panel', () => {
    const nav = vi.fn((e) => e.preventDefault());
    header({ onNavigate: nav });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('link', { name: /Inventory/ }));
    expect(nav).toHaveBeenCalledWith(expect.anything(), '/inventory');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('gets a border once the page scrolls', () => {
    header();
    const el = document.querySelector('.mk-site-header');
    expect(el.classList.contains('mk-site-header-scrolled')).toBe(false);
    act(() => { window.scrollY = 120; window.dispatchEvent(new Event('scroll')); });
    expect(el.classList.contains('mk-site-header-scrolled')).toBe(true);
    act(() => { window.scrollY = 0; window.dispatchEvent(new Event('scroll')); });
  });

  it('phone menu: full screen, a group opens with Back, Esc backs out then closes, focus returns', () => {
    header({ current: '/pricing' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menu);
    const dlg = screen.getByRole('dialog', { name: 'Menu' });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(focused().textContent).toBe('Product');
    expect(within(dlg).getByRole('link', { name: 'Pricing' }).getAttribute('aria-current')).toBe('page');
    expect(within(dlg).getByRole('link', { name: 'Start free' })).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Product' }));
    expect(focused().textContent).toMatch(/^Back/);
    expect(within(dlg).getByRole('link', { name: /Listings/ })).toBeTruthy();
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(focused().textContent).toBe('Product');
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(focused()).toBe(menu);
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('a button in the phone menu closes it first (a Modal or toast may follow)', () => {
    const onClick = vi.fn();
    header({ actions: <Button onClick={onClick}>Sign in</Button> });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign in' }));
    expect(onClick).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('phone menu keeps Tab inside', () => {
    header();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const dlg = screen.getByRole('dialog');
    const all = [...dlg.querySelectorAll('a[href], button')];
    all[all.length - 1].focus();
    fireEvent.keyDown(focused(), { key: 'Tab' });
    expect(focused()).toBe(all[0]);
    fireEvent.keyDown(focused(), { key: 'Tab', shiftKey: true });
    expect(focused()).toBe(all[all.length - 1]);
  });
});

describe('sections', () => {
  it('Section names itself by its title; FeatureGrid links say which feature', () => {
    render(<Section id="f" title="Features"><FeatureGrid items={[{ title: 'Inventory', text: 'Cars', href: '/inv' }]} /></Section>);
    expect(screen.getByRole('region', { name: 'Features' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Learn more\s*: Inventory$/ }).getAttribute('href')).toBe('/inv');
    expect(screen.getByRole('heading', { level: 3, name: 'Inventory' })).toBeTruthy();
  });

  it('LogoStrip names each logo; Stats pairs value and label; Testimonials read stars', () => {
    render(<>
      <LogoStrip items={[{ name: 'Northline', logo: '/n.svg' }, { name: 'Bluebonnet' }]} />
      <Stats items={[{ value: '12,400', label: 'cars sold' }]} />
      <Testimonials items={[{ quote: 'Great', name: 'Rosa Delgado', role: 'Owner', rating: 4 }]} />
    </>);
    expect(screen.getByRole('img', { name: 'Northline' }).getAttribute('src')).toBe('/n.svg');
    expect(screen.getByText('Bluebonnet')).toBeTruthy();
    const stat = document.querySelector('.mk-site-stat');
    expect(stat.querySelector('dt').textContent).toBe('cars sold');
    expect(stat.querySelector('dd').textContent).toBe('12,400');
    expect(screen.getByRole('img', { name: '4 out of 5' })).toBeTruthy();
    cleanup();
    render(<Testimonials items={[{ quote: 'Ok', name: 'A B', rating: 4.5 }]} />);
    expect(screen.getByRole('img', { name: '5 out of 5' })).toBeTruthy();
    expect(document.querySelectorAll('.mk-site-star-on')).toHaveLength(5);
    cleanup();
    render(<Testimonials items={[{ quote: 'Great', name: 'Rosa Delgado', role: 'Owner', rating: 4 }]} />);
    expect(screen.getByText('RD')).toBeTruthy();
  });

  it('Pricing switches period, highlights a plan, and reads crosses as not included', () => {
    const onPeriod = vi.fn();
    render(<Pricing plans={PLANS} per={{ monthly: '/month', yearly: '/month, billed yearly' }} onPeriodChange={onPeriod} />);
    const amounts = () => [...document.querySelectorAll('.mk-site-plan-amount')].map((x) => x.textContent);
    expect(amounts()).toEqual(['$39', '$89', 'Talk to us']);
    expect(document.querySelector('.mk-site-plan-per').textContent).toBe('/month');
    fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(onPeriod).toHaveBeenCalledWith('yearly');
    expect(amounts()).toEqual(['$32', '$74', 'Talk to us']);
    expect(document.querySelector('.mk-site-plan-hot').textContent).toMatch(/Most popular/);
    expect(screen.getByText('Not included:').parentElement.textContent).toBe('Not included: Texting');
    expect(screen.getAllByRole('link', { name: 'Start free' })[1].className).toMatch(/mk-btn-primary/);
    expect(PRICING_PERIODS.map((p) => p.value)).toEqual(['monthly', 'yearly']);
  });

  it('Pricing hides the switch when no price changes by period; no price, no per text; buttons say which plan', () => {
    render(<Pricing plans={[{ name: 'One', price: '$10', cta: { label: 'Go', href: '/1' } }, { name: 'Two', price: null }]} per={{ all: '/mo' }} />);
    expect([...document.querySelectorAll('.mk-site-plan-per')].map((x) => x.textContent)).toEqual(['/mo']);
    const go = screen.getByRole('link', { name: 'Go' });
    expect(document.getElementById(go.getAttribute('aria-describedby')).textContent).toBe('One');
    expect(screen.queryByRole('group', { name: 'Billing period' })).toBeNull();
  });

  it('Faq questions are headings that fold', () => {
    render(<Faq items={[{ q: 'Cancel any time?', a: 'Yes' }]} />);
    const h = screen.getByRole('heading', { level: 3, name: 'Cancel any time?' });
    expect(h.closest('details')).toBeTruthy();
  });

  it('SiteFooter folds its columns on phones', () => {
    const mm = window.matchMedia;
    window.matchMedia = (q) => ({ matches: q.includes('max-width: 639px'), media: q, addEventListener() {}, removeEventListener() {} });
    try {
      render(<SiteFooter columns={[{ title: 'Product', links: [{ label: 'Pricing', href: '/p' }, { label: 'Pricing', href: '/p' }] }]} social={[{ label: 'Facebook', href: 'https://x', icon: <svg /> }]} />);
      const btn = screen.getByRole('button', { name: 'Product' });
      expect(btn.getAttribute('aria-expanded')).toBe('false');
      expect(document.getElementById(btn.getAttribute('aria-controls')).hidden).toBe(true);
      fireEvent.click(btn);
      expect(document.getElementById(btn.getAttribute('aria-controls')).hidden).toBe(false);
      expect(screen.getByRole('link', { name: 'Facebook (opens in a new tab)' }).getAttribute('rel')).toBe('noopener noreferrer');
    } finally {
      window.matchMedia = mm;
    }
  });

  it('CtaBand and Hero', () => {
    render(<><Hero title="Run it" eyebrow="New" note="No card" /><CtaBand title="Ready?" tone="tint" /></>);
    expect(screen.getByRole('heading', { level: 1, name: 'Run it' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Ready?' }).closest('.mk-site-cta-tint')).toBeTruthy();
  });
});
