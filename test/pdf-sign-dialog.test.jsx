import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

// SignDialog on its own (BLK-120): the subpath entry, remember={false}, agree, labels, method and name.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
vi.mock('../src/pdf/sigImage.js', () => ({
  INK: '#0b2a6b',
  loadSignatureFonts: vi.fn(async () => [{ name: 'Caveat', family: 'mk-pdf-caveat', weight: '600' }]),
  typedToPng: vi.fn(() => ({ src: PNG, w: 300, h: 90 })),
  trimToPng: vi.fn(() => ({ src: PNG, w: 200, h: 60 })),
  imageToPng: vi.fn(),
}));

const { OverlayProvider } = await import('../src/index.js');
const sign = await import('../src/pdf/sign.js');
const { SignDialog, signDialogLabels } = sign;

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const show = (props) => render(<OverlayProvider><SignDialog open onClose={() => {}} {...props} /></OverlayProvider>);

describe('SignDialog alone', () => {
  it('the sign entry exports the dialog and its helpers without the workbench', () => {
    expect(Object.keys(sign).sort()).toEqual(['INK', 'SignDialog', 'imageToPng', 'loadSignatureFonts', 'signDialogLabels', 'trimToPng', 'typedToPng']);
  });

  it('shows Remember and the saved list by default', () => {
    localStorage.setItem('mk-pdf-signatures', JSON.stringify([{ id: 's1', kind: 'signature', src: PNG, w: 1, h: 1 }]));
    show({ onPick: () => {} });
    expect(screen.getByText('Remember on this browser')).toBeTruthy();
    expect(screen.getByText('Saved on this browser')).toBeTruthy();
  });

  it('remember={false} hides the box and the saved list and stores nothing', async () => {
    localStorage.setItem('mk-pdf-signatures', JSON.stringify([{ id: 's1', kind: 'signature', src: PNG, w: 1, h: 1 }]));
    const onPick = vi.fn();
    show({ onPick, remember: false, modes: ['type'], defaultName: 'Maria Lopez' });
    expect(screen.queryByText('Remember on this browser')).toBeNull();
    expect(screen.queryByText('Saved on this browser')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'How to sign' })).toBeNull();
    await screen.findByText('Maria Lopez');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Place signature' })); });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ src: PNG, method: 'type', name: 'Maria Lopez', kind: 'signature' }));
    expect(JSON.parse(localStorage.getItem('mk-pdf-signatures'))).toHaveLength(1);
  });

  it('agree must be ticked before the signature is handed back', async () => {
    const onPick = vi.fn();
    show({ onPick, remember: false, modes: ['type'], defaultName: 'Ana', agree: 'I agree this is my signature.' });
    await screen.findByText('Ana');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Place signature' })); });
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Tick the box to agree first.');
    fireEvent.click(screen.getByLabelText('I agree this is my signature.'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Place signature' })); });
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('labels replace the words', async () => {
    show({ onPick: () => {}, remember: false, labels: { title: 'Su firma', place: 'Adoptar y firmar', cancel: 'Cancelar', draw: 'Dibujar', type: 'Escribir', image: 'Imagen' } });
    expect(screen.getByText('Su firma')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Adoptar y firmar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    expect(screen.getByText('Dibujar')).toBeTruthy();
    expect(signDialogLabels('initials').place).toBe('Place initials');
    expect(signDialogLabels('signature', { place: 'X' }).place).toBe('X');
  });
});
