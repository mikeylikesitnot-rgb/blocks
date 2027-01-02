// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { Accordion, Disclosure } from '../src/index.js';

afterEach(() => { cleanup(); localStorage.clear(); });

// jsdom fires <details> toggle events a task later, and re-syncs run on the next frame.
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => requestAnimationFrame(r)); });
const details = (text) => screen.getByText(text).closest('details');
const click = (text) => fireEvent.click(screen.getByText(text).closest('summary'));

describe('Disclosure', () => {
  it('is a native details/summary, closed by default, inline look', () => {
    render(<Disclosure summary="Server settings"><p>Fields</p></Disclosure>);
    const d = details('Server settings');
    expect(d.tagName).toBe('DETAILS');
    expect(d.querySelector(':scope > summary')).toBeTruthy();
    expect(d.open).toBe(false);
    expect(d.className).toMatch(/mk-disclosure-inline/);
  });

  it('defaultOpen starts it open; a click on the summary toggles it and reports', async () => {
    const onToggle = vi.fn();
    render(<Disclosure summary="More" defaultOpen onToggle={onToggle}>x</Disclosure>);
    expect(details('More').open).toBe(true);
    click('More');
    await settle();
    expect(details('More').open).toBe(false);
    expect(onToggle).toHaveBeenLastCalledWith(false);
  });

  it('controlled: stays as `open` says when the parent keeps it', async () => {
    const onToggle = vi.fn();
    render(<Disclosure summary="Locked" open={false} onToggle={onToggle}>x</Disclosure>);
    click('Locked');
    await settle();
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(details('Locked').open).toBe(false);
  });

  it('controlled: follows the parent when it takes the change', async () => {
    function Parent() {
      const [open, setOpen] = useState(false);
      return <><Disclosure summary="Live" open={open} onToggle={setOpen}>x</Disclosure><span>{open ? 'is open' : 'is shut'}</span></>;
    }
    render(<Parent />);
    click('Live');
    await settle();
    expect(details('Live').open).toBe(true);
    expect(screen.getByText('is open')).toBeTruthy();
  });

  it('level makes the summary a heading; meta sits in the row; card and plain looks', () => {
    render(<>
      <Disclosure summary="Can I return it?" level={3} meta="2 min read" look="card">x</Disclosure>
      <Disclosure summary="Plain one" look="plain">y</Disclosure>
    </>);
    expect(screen.getByRole('heading', { level: 3, name: 'Can I return it?' })).toBeTruthy();
    expect(screen.getByText('2 min read').className).toMatch(/mk-disclosure-meta/);
    expect(details('Can I return it?').className).toMatch(/mk-disclosure-card/);
    expect(details('Plain one').className).toMatch(/mk-disclosure-plain/);
  });

  it('disabled never opens and leaves the tab order', async () => {
    render(<Disclosure summary="Off" disabled>x</Disclosure>);
    const summary = screen.getByText('Off').closest('summary');
    expect(summary.getAttribute('aria-disabled')).toBe('true');
    expect(summary.tabIndex).toBe(-1);
    click('Off');
    await settle();
    expect(details('Off').open).toBe(false);
  });
});

const FAQ = [
  { id: 'returns', title: 'Can I return it?', content: '7 days.' },
  { id: 'warranty', title: 'Is there a warranty?', content: '90 days.' },
  { id: 'trade', title: 'Do you take trade-ins?', content: 'Yes.' },
];

describe('Accordion', () => {
  it('shows a card group; several sections can be open at once', async () => {
    render(<Accordion items={FAQ} defaultOpen={['returns']} />);
    expect(document.querySelector('.mk-accordion').className).toMatch(/mk-accordion-card/);
    expect(details('Can I return it?').open).toBe(true);
    click('Is there a warranty?');
    await settle();
    expect(details('Can I return it?').open).toBe(true);
    expect(details('Is there a warranty?').open).toBe(true);
  });

  it('single opens one at a time (even where the browser has no <details name> rule)', async () => {
    const onChange = vi.fn();
    render(<Accordion items={FAQ} single defaultOpen={['returns']} onChange={onChange} look="plain" />);
    expect(document.querySelector('.mk-accordion').className).toMatch(/mk-accordion-plain/);
    expect(details('Can I return it?').getAttribute('name')).toBeTruthy();
    click('Do you take trade-ins?');
    await settle();
    expect(details('Do you take trade-ins?').open).toBe(true);
    expect(details('Can I return it?').open).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(['trade']);
  });

  it('controlled value + onChange', async () => {
    function Parent() {
      const [open, setOpen] = useState(['warranty']);
      return <><Accordion items={FAQ} value={open} onChange={setOpen} /><output>{open.join(',')}</output></>;
    }
    render(<Parent />);
    expect(details('Is there a warranty?').open).toBe(true);
    click('Do you take trade-ins?');
    await settle();
    expect(screen.getByRole('status').textContent).toBe('warranty,trade');
    click('Is there a warranty?');
    await settle();
    expect(screen.getByRole('status').textContent).toBe('trade');
  });

  it('saveKey remembers the open sections and drops ids that are gone', async () => {
    localStorage.setItem('faq.open', JSON.stringify({ open: ['gone', 'warranty'] }));
    const { unmount } = render(<Accordion items={FAQ} saveKey="faq.open" />);
    expect(details('Is there a warranty?').open).toBe(true);
    expect(details('Can I return it?').open).toBe(false);
    click('Can I return it?');
    await settle();
    expect(JSON.parse(localStorage.getItem('faq.open'))).toEqual({ open: ['warranty', 'returns'] });
    unmount();
    render(<Accordion items={FAQ} saveKey="faq.open" />);
    expect(details('Can I return it?').open).toBe(true);
  });

  it('stores nothing without a saveKey', async () => {
    render(<Accordion items={FAQ} />);
    click('Can I return it?');
    await settle();
    expect(localStorage.length).toBe(0);
  });

  it('a disabled item listed as open stays shut and does not flicker on later renders', async () => {
    const toggles = vi.fn();
    function Parent() {
      const [n, setN] = useState(0);
      return <><button type="button" onClick={() => setN(n + 1)}>Rerender {n}</button>
        <Accordion items={[{ id: 'a', title: 'Locked', content: 'x', disabled: true }]} defaultOpen={['a']} onChange={toggles} /></>;
    }
    render(<Parent />);
    expect(details('Locked').open).toBe(false);
    fireEvent.click(screen.getByText(/Rerender/));
    await settle();
    expect(details('Locked').open).toBe(false);
    expect(toggles).not.toHaveBeenCalled();
  });

  it('a disabled item stays shut', async () => {
    render(<Accordion items={[...FAQ, { id: 'soon', title: 'Financing', content: 'Soon.', disabled: true }]} />);
    click('Financing');
    await settle();
    expect(details('Financing').open).toBe(false);
  });
});

describe('Disclosure styles', () => {
  const chevronOrder = (title) => getComputedStyle(screen.getByText(title).closest('summary').querySelector('.mk-disclosure-chevron')).order;
  it('an inline Disclosure inside a plain or card one keeps its chevron first; the outer row keeps it last', () => {
    const style = document.createElement('style');
    style.textContent = readFileSync('src/kit.css', 'utf8');
    document.head.appendChild(style);
    try {
      for (const look of ['plain', 'card']) {
        render(<Disclosure look={look} defaultOpen summary={`Outer ${look}`}><Disclosure summary={`Inner ${look}`}>x</Disclosure></Disclosure>);
        expect(chevronOrder(`Outer ${look}`)).toBe('3');
        expect(chevronOrder(`Inner ${look}`)).not.toBe('3');
        cleanup();
      }
    } finally { style.remove(); }
  });
});

