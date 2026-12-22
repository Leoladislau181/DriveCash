// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AnnouncementBanner } from './announcement-banner';
import {
  DEFAULT_APP_SETTINGS,
  getBannerVersionKey,
  hasOpenBlockingOverlayInDom,
  shouldShowBannerToUser,
} from '@/lib/appSettings';

afterEach(() => {
  cleanup();
});

describe('AnnouncementBanner', () => {
  it('renders text-only banner with megaphone icon and close button, without image or link', () => {
    const onDismiss = vi.fn();
    const { container } = render(
      <AnnouncementBanner
        title="Novidade"
        message="Nova função disponível no app."
        tone="info"
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByText('Novidade')).toBeTruthy();
    expect(screen.getByText('Nova função disponível no app.')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('svg')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['wide', 'https://cdn.example.com/wide-1600x400.jpg'],
    ['square', 'https://cdn.example.com/square-1000x1000.jpg'],
    ['tall', 'https://cdn.example.com/tall-600x1200.jpg'],
  ])('renders %s image uncropped (object-contain) in top banner without link', (_shape, url) => {
    const onDismiss = vi.fn();
    const { container } = render(
      <AnnouncementBanner
        imageUrl={url}
        tone="promo"
        onDismiss={onDismiss}
      />,
    );

    const img = container.querySelector('img');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('src')).toBe(url);
    expect(img?.className).toContain('object-contain');
    expect(img?.className).not.toContain('object-cover');
    expect(img?.className).toContain('w-auto');
    expect(img?.className).toContain('h-auto');
    expect(img?.className).toContain('max-w-full');
    expect(img?.className).toContain('max-h-48');
    expect(container.querySelector('a')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['wide', 'https://cdn.example.com/wide-modal.jpg'],
    ['square', 'https://cdn.example.com/square-modal.jpg'],
    ['tall', 'https://cdn.example.com/tall-modal.jpg'],
  ])('renders %s image uncropped (object-contain) inside modal dialog', (_shape, url) => {
    render(
      <AnnouncementBanner
        title="Modal aviso"
        message="Veja a imagem inteira"
        imageUrl={url}
        asModal
        tone="info"
        onDismiss={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    const img = dialog.querySelector('img');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('src')).toBe(url);
    expect(img?.className).toContain('object-contain');
    expect(img?.className).not.toContain('object-cover');
    expect(img?.className).toContain('w-auto');
    expect(img?.className).toContain('h-auto');
    expect(img?.className).toContain('max-w-full');
    expect(img?.className).toContain('max-h-[50vh]');
  });

  it('renders image banner with link and keeps close button outside the link', () => {
    const onDismiss = vi.fn();
    const linkClick = vi.fn();
    const { container } = render(
      <AnnouncementBanner
        title="Promoção"
        message="Desconto por tempo limitado"
        imageUrl="https://cdn.example.com/promo.jpg"
        linkUrl="https://drivecash.app/promo"
        tone="promo"
        onDismiss={onDismiss}
      />,
    );

    const anchor = container.querySelector('a');
    expect(anchor).toBeTruthy();
    expect(anchor?.getAttribute('href')).toBe('https://drivecash.app/promo');
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toContain('noopener');
    expect(anchor?.querySelector('img')).toBeTruthy();

    anchor?.addEventListener('click', (e) => {
      e.preventDefault();
      linkClick();
    });

    const closeBtn = screen.getByRole('button', { name: 'Fechar aviso' });
    expect(anchor?.contains(closeBtn)).toBe(false);

    fireEvent.click(closeBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(linkClick).not.toHaveBeenCalled();
  });

  it('renders modal with link: clicking link opens in new tab and closes modal; × and backdrop close without opening link', () => {
    const onDismiss = vi.fn();
    const linkClick = vi.fn();
    render(
      <AnnouncementBanner
        title="Oferta especial"
        message="Toque para abrir"
        imageUrl="https://cdn.example.com/modal-promo.jpg"
        linkUrl="https://drivecash.app/oferta"
        asModal
        tone="promo"
        onDismiss={onDismiss}
      />,
    );

    const dialog = screen.getByRole('dialog');
    const anchor = dialog.querySelector('a');
    expect(anchor).toBeTruthy();
    expect(anchor?.getAttribute('href')).toBe('https://drivecash.app/oferta');
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toContain('noopener');

    anchor?.addEventListener('click', (e) => {
      e.preventDefault();
      linkClick();
    });

    const closeBtn = screen.getByRole('button', { name: 'Fechar aviso' });
    expect(anchor?.contains(closeBtn)).toBe(false);

    // Clicking × closes without opening link
    fireEvent.click(closeBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(linkClick).not.toHaveBeenCalled();

    // Clicking backdrop closes without opening link
    const backdrop = screen.getByTestId('announcement-modal-backdrop');
    fireEvent.click(backdrop);
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(linkClick).not.toHaveBeenCalled();

    // Pressing Escape closes without opening link
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(3);
    expect(linkClick).not.toHaveBeenCalled();

    // Clicking modal content link opens link and closes modal
    fireEvent.click(anchor!);
    expect(linkClick).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(4);
  });

  it('renders modal without link as non-navigating card', () => {
    const onDismiss = vi.fn();
    render(
      <AnnouncementBanner
        title="Comunicado"
        message="Apenas leitura"
        asModal
        tone="info"
        onDismiss={onDismiss}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('a')).toBeNull();

    // Clicking card text does not close or navigate
    fireEvent.click(screen.getByText('Comunicado'));
    expect(onDismiss).not.toHaveBeenCalled();

    // Clicking backdrop closes
    fireEvent.click(screen.getByTestId('announcement-modal-backdrop'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders text banner with link and keeps close button outside the link', () => {
    const onDismiss = vi.fn();
    const linkClick = vi.fn();
    const { container } = render(
      <AnnouncementBanner
        title="Confira"
        message="Toque para saber mais"
        linkUrl="https://drivecash.app/novidade"
        tone="info"
        onDismiss={onDismiss}
      />,
    );

    const anchor = container.querySelector('a');
    expect(anchor).toBeTruthy();
    expect(anchor?.getAttribute('href')).toBe('https://drivecash.app/novidade');
    anchor?.addEventListener('click', (e) => {
      e.preventDefault();
      linkClick();
    });

    const closeBtn = screen.getByRole('button', { name: 'Fechar aviso' });
    expect(anchor?.contains(closeBtn)).toBe(false);

    fireEvent.click(closeBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(linkClick).not.toHaveBeenCalled();
  });

  it('does not render link element for unsafe link URLs', () => {
    const { container } = render(
      <AnnouncementBanner
        title="Aviso"
        linkUrl="javascript:alert(1)"
        tone="warning"
      />,
    );
    expect(container.querySelector('a')).toBeNull();
  });

  it('renders inlinePreview modal card inside preview box instead of fixed overlay', () => {
    render(
      <AnnouncementBanner
        title="Prévia modal"
        message="Visualização no Admin"
        imageUrl="https://cdn.example.com/preview.jpg"
        asModal
        inlinePreview
        tone="info"
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('announcement-modal-backdrop')).toBeNull();
    expect(screen.getByText('Prévia modal')).toBeTruthy();
  });

  it('hides dismissed announcement and shows again when changed (including modal toggle)', () => {
    const current = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: 'Aviso 1',
      banner_message: 'Mensagem 1',
      banner_image_url: 'https://cdn.example.com/1.jpg',
      banner_link_url: 'https://drivecash.app/1',
      banner_as_modal: false,
      banner_updated_at: '2026-06-15T10:00:00.000Z',
    };

    const dismissed = getBannerVersionKey(current);
    expect(shouldShowBannerToUser(current, false, dismissed)).toBe(false);
    expect(shouldShowBannerToUser({ ...current, banner_as_modal: true }, false, dismissed)).toBe(true);
    expect(shouldShowBannerToUser({ ...current, banner_link_url: 'https://drivecash.app/2' }, false, dismissed)).toBe(true);
  });

  it('ignores the announcement modal itself when checking for open app overlays', () => {
    const { container } = render(
      <AnnouncementBanner
        title="Aviso"
        asModal
        tone="info"
        onDismiss={vi.fn()}
      />,
    );

    expect(hasOpenBlockingOverlayInDom(document)).toBe(false);

    const appModal = document.createElement('div');
    appModal.setAttribute('data-app-modal', 'true');
    container.appendChild(appModal);
    expect(hasOpenBlockingOverlayInDom(document)).toBe(true);

    appModal.remove();
    const customDialog = document.createElement('div');
    customDialog.setAttribute('role', 'dialog');
    container.appendChild(customDialog);
    expect(hasOpenBlockingOverlayInDom(document)).toBe(true);
  });
});
