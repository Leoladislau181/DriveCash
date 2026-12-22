// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AnnouncementBanner } from './announcement-banner';
import { DEFAULT_APP_SETTINGS, getBannerVersionKey, shouldShowBannerToUser } from '@/lib/appSettings';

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

  it('renders compact image banner without link (does not navigate)', () => {
    const onDismiss = vi.fn();
    const { container } = render(
      <AnnouncementBanner
        imageUrl="https://cdn.example.com/banner.jpg"
        tone="promo"
        onDismiss={onDismiss}
      />,
    );

    const img = container.querySelector('img');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('src')).toBe('https://cdn.example.com/banner.jpg');
    expect(img?.className).toContain('max-h-36');
    expect(container.querySelector('a')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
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

  it('hides dismissed banner and shows again when a new announcement is published', () => {
    const current = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: 'Aviso 1',
      banner_message: 'Mensagem 1',
      banner_image_url: 'https://cdn.example.com/1.jpg',
      banner_link_url: 'https://drivecash.app/1',
      banner_updated_at: '2026-06-15T10:00:00.000Z',
    };

    const dismissed = getBannerVersionKey(current);
    expect(shouldShowBannerToUser(current, false, dismissed)).toBe(false);

    const updated = {
      ...current,
      banner_link_url: 'https://drivecash.app/2',
    };
    expect(shouldShowBannerToUser(updated, false, dismissed)).toBe(true);
  });
});
