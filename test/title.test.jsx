import { describe, it, expect, beforeEach } from 'vitest';
import { StrictMode } from 'react';
import { render } from '@testing-library/react';
import { pageTitle, usePageTitle, TITLE_STATUS, TITLE_DOT, PageTitleProvider, useFavicon, titleParts } from '../src/index.js';

describe('pageTitle', () => {
  it('puts the app first, then the parts in order', () => {
    expect(pageTitle(['ImageViewer', 'Features'], { app: 'Hub' })).toBe('Hub · ImageViewer · Features');
  });
  it('skips blank parts and squashes whitespace', () => {
    expect(pageTitle([null, '  Cars  \n list ', '', false, undefined], { app: 'Admin' })).toBe('Admin · Cars list');
  });
  it('cuts long parts with an ellipsis', () => {
    const t = pageTitle(['IV-015 Fixed-ratio and exact-size selection for crops'], { max: 20 });
    expect(t).toBe('IV-015 Fixed-ratio…');
    expect(t.length).toBeLessThanOrEqual(20);
  });
  it('prefixes a status symbol', () => {
    expect(pageTitle('X', { status: 'busy' })).toBe(`${TITLE_STATUS.busy} X`);
    expect(pageTitle('X', { status: 'attention' })).toBe('⚠ X');
    expect(pageTitle('X', { status: '(3)' })).toBe('(3) X');
  });
  it('keeps the status ahead of the app', () => {
    expect(pageTitle(['ImageViewer', 'IV-015'], { app: 'Hub', status: 'busy' })).toBe(`${TITLE_STATUS.busy} Hub · ImageViewer · IV-015`);
  });
  it('takes a single string', () => {
    expect(pageTitle('Home', { app: 'Turo' })).toBe('Turo · Home');
  });
});

function Page({ parts, opts }) { usePageTitle(parts, opts); return null; }

describe('usePageTitle', () => {
  beforeEach(() => { document.title = 'App'; });
  it('sets the title and restores it on unmount', () => {
    const { rerender, unmount } = render(<Page parts={['A']} opts={{ app: 'Hub' }} />);
    expect(document.title).toBe('Hub · A');
    rerender(<Page parts={['B']} opts={{ app: 'Hub', status: 'done' }} />);
    expect(document.title).toBe('✓ Hub · B');
    unmount();
    expect(document.title).toBe('App');
  });
  it('the deeper page wins', () => {
    render(<Page parts={['Outer']}><span /></Page>);
    render(<Page parts={['Inner']} />);
    expect(document.title).toBe('Inner');
  });
});

describe('PageTitleProvider', () => {
  beforeEach(() => {
    document.title = 'Project Hub';
    document.head.querySelectorAll('link[rel~="icon"]').forEach((l) => l.remove());
  });
  it('shows just the app name until a page sets a title, then puts the old title back', () => {
    const { unmount } = render(<PageTitleProvider app="Hub"><span /></PageTitleProvider>);
    expect(document.title).toBe('Hub');
    unmount();
    expect(document.title).toBe('Project Hub');
  });
  it('gives pages the app, and leaving a page goes back to the app name', () => {
    const { rerender } = render(<PageTitleProvider app="Hub"><Page parts={['FB imports']} /></PageTitleProvider>);
    expect(document.title).toBe('Hub · FB imports');
    rerender(<PageTitleProvider app="Hub"><Page parts={['Files']} opts={{ status: 'attention' }} /></PageTitleProvider>);
    expect(document.title).toBe('⚠ Hub · Files');
    rerender(<PageTitleProvider app="Hub"><span /></PageTitleProvider>);
    expect(document.title).toBe('Hub');
  });
  it('a page still loading (no parts) leaves the app name', () => {
    render(<PageTitleProvider app="Hub"><Page parts={[null]} /></PageTitleProvider>);
    expect(document.title).toBe('Hub');
  });
  it('an explicit app wins over the provider', () => {
    render(<PageTitleProvider app="Hub"><Page parts={['Projects']} opts={{ app: 'Guest' }} /></PageTitleProvider>);
    expect(document.title).toBe('Guest · Projects');
  });
  it('sets the tab icon and removes it again', () => {
    const { unmount } = render(<PageTitleProvider app="Hub" icon="/icon-192.png"><span /></PageTitleProvider>);
    expect(document.head.querySelector('link[rel~="icon"]').getAttribute('href')).toBe('/icon-192.png');
    unmount();
    expect(document.head.querySelector('link[rel~="icon"]')).toBeNull();
  });
});

function Icon({ href, dot }) { useFavicon(href, { dot }); return null; }

describe('useFavicon', () => {
  it('puts the page\'s own icon back on unmount', () => {
    document.head.querySelectorAll('link[rel~="icon"]').forEach((l) => l.remove());
    const own = document.createElement('link');
    own.rel = 'icon'; own.setAttribute('href', '/favicon.svg'); own.setAttribute('type', 'image/svg+xml');
    document.head.appendChild(own);
    const { unmount } = render(<Icon href="/icon-192.png" dot={TITLE_DOT.attention} />);
    expect(own.getAttribute('href')).toBe('/icon-192.png'); // jsdom has no canvas: plain icon, no dot
    unmount();
    expect(own.getAttribute('href')).toBe('/favicon.svg');
    expect(own.getAttribute('type')).toBe('image/svg+xml');
  });
  it('has a dot colour for each status word', () => {
    expect(Object.keys(TITLE_DOT).sort()).toEqual(Object.keys(TITLE_STATUS).sort());
  });
});

function Nest({ outer, inner, status }) { usePageTitle(outer, { status }); return inner ? <Page parts={inner} /> : null; }

describe('PageTitleProvider edge cases', () => {
  beforeEach(() => { document.title = 'Orig'; });
  it('unmounting with a page showing restores the original title', () => {
    const { unmount } = render(<PageTitleProvider app="Hub"><Page parts={['A']} /></PageTitleProvider>);
    expect(document.title).toBe('Hub · A');
    unmount();
    expect(document.title).toBe('Orig');
  });
  it('same in StrictMode', () => {
    const { unmount } = render(<StrictMode><PageTitleProvider app="Hub"><Page parts={['A']} opts={{ status: 'busy' }} /></PageTitleProvider></StrictMode>);
    expect(document.title).toBe(`${TITLE_STATUS.busy} Hub · A`);
    unmount();
    expect(document.title).toBe('Orig');
  });
  it('without an app, leaving a page restores the original title', () => {
    const { rerender } = render(<PageTitleProvider icon="/i.png"><Page parts={['A']} /></PageTitleProvider>);
    expect(document.title).toBe('A');
    rerender(<PageTitleProvider icon="/i.png"><span /></PageTitleProvider>);
    expect(document.title).toBe('Orig');
  });
  it('the deeper page wins over a nested parent, also when the parent\'s status changes', () => {
    const { rerender } = render(<PageTitleProvider app="Hub"><Nest outer={['Proj']} inner={['Proj', 'Story']} /></PageTitleProvider>);
    expect(document.title).toBe('Hub · Proj · Story');
    rerender(<PageTitleProvider app="Hub"><Nest outer={['Proj']} inner={['Proj', 'Story']} status="busy" /></PageTitleProvider>);
    expect(document.title).toBe('Hub · Proj · Story');
    rerender(<PageTitleProvider app="Hub"><Nest outer={['Proj']} status="busy" /></PageTitleProvider>);
    expect(document.title).toBe(`${TITLE_STATUS.busy} Hub · Proj`);
  });
});

describe('titleParts', () => {
  const t = (parts) => pageTitle(parts, { app: 'Admin' });
  it('names the common pages the same way in every app', () => {
    expect(t(titleParts.list('Vehicles'))).toBe('Admin · Vehicles');
    expect(t(titleParts.list('Vehicles', 'Sold'))).toBe('Admin · Vehicles · Sold');
    expect(t(titleParts.record('Vehicles', '2021 Toyota Camry SE'))).toBe('Admin · Vehicles · 2021 Toyota Camry SE');
    expect(t(titleParts.edit('Vehicles', '2021 Toyota Camry SE'))).toBe('Admin · Vehicles · Edit 2021 Toyota Camry SE');
    expect(t(titleParts.create('Vehicles', 'vehicle'))).toBe('Admin · Vehicles · New vehicle');
    expect(t(titleParts.search(null, 'camry'))).toBe('Admin · Search · “camry”');
    expect(t(titleParts.settings('Users'))).toBe('Admin · Settings · Users');
    expect(t(titleParts.signIn())).toBe('Admin · Sign in');
    expect(t(titleParts.notFound('Vehicle'))).toBe('Admin · Vehicle not found');
    expect(t(titleParts.error())).toBe('Admin · Error');
  });
  it('drops a name that is still loading', () => {
    expect(t(titleParts.record('Vehicles', null))).toBe('Admin · Vehicles');
    expect(t(titleParts.edit('Vehicles', undefined))).toBe('Admin · Vehicles · Edit');
  });
});
