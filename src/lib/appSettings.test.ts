import { describe, expect, it } from 'vitest';
import { AdminAuditLog } from '@/types';
import {
  DEFAULT_APP_SETTINGS,
  createInitialModalGateState,
  docToAppSettings,
  evaluateModalAnnouncementGate,
  filterAuditLogs,
  getBannerVersionKey,
  getPixCopyValue,
  getYearlySavingsSummary,
  shouldShowBannerToUser,
  validateAppSettingsInput,
  validateBannerImageUrl,
  validateBannerLinkUrl,
} from './appSettings';

describe('appSettings', () => {
  it('returns safe defaults when document is absent or fields are out of bounds', () => {
    expect(docToAppSettings(null)).toEqual(DEFAULT_APP_SETTINGS);
    const sanitized = docToAppSettings({
      monthly_price: -5,
      yearly_price: 79.9,
      pix_key: 'pix@drivecash.app',
      referral_bonus_days: 999,
      banner_enabled: true,
      banner_audience: 'free',
      banner_tone: 'promo',
    });
    expect(sanitized.monthly_price).toBe(DEFAULT_APP_SETTINGS.monthly_price);
    expect(sanitized.yearly_price).toBe(79.9);
    expect(sanitized.pix_key).toBe('pix@drivecash.app');
    expect(sanitized.referral_bonus_days).toBe(DEFAULT_APP_SETTINGS.referral_bonus_days);
    expect(sanitized.referred_bonus_days).toBe(15);
    expect(sanitized.banner_audience).toBe('free');
    expect(sanitized.banner_tone).toBe('promo');

    const withReferredDays = docToAppSettings({
      monthly_price: 9.99,
      yearly_price: 59.99,
      pix_key: 'pix@drivecash.app',
      referral_bonus_days: 30,
      referred_bonus_days: 30,
      banner_enabled: false,
      banner_audience: 'all',
      banner_tone: 'info',
    });
    expect(withReferredDays.referred_bonus_days).toBe(30);

    expect(
      docToAppSettings({
        monthly_price: 9.99,
        yearly_price: 59.99,
        pix_key: 'pix@drivecash.app',
        referral_bonus_days: 30,
        referred_bonus_days: 0,
        banner_enabled: false,
        banner_audience: 'all',
        banner_tone: 'info',
      }).referred_bonus_days,
    ).toBe(15);
  });

  it('targets announcement banners by audience and respects dismissed version', () => {
    const freePromo = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: 'Promoção',
      banner_message: 'Assine com desconto!',
      banner_audience: 'free' as const,
      banner_tone: 'promo' as const,
      banner_updated_at: '2026-06-15T10:00:00.000Z',
    };

    expect(shouldShowBannerToUser(freePromo, false, null)).toBe(true);
    expect(shouldShowBannerToUser(freePromo, true, null)).toBe(false);
    expect(shouldShowBannerToUser(freePromo, false, getBannerVersionKey(freePromo))).toBe(false);
    expect(shouldShowBannerToUser(freePromo, false, '2026-06-01T10:00:00.000Z')).toBe(true);

    const premiumOnly = { ...freePromo, banner_audience: 'premium' as const };
    expect(shouldShowBannerToUser(premiumOnly, true, null)).toBe(true);
    expect(shouldShowBannerToUser(premiumOnly, false, null)).toBe(false);

    const disabled = { ...freePromo, banner_enabled: false };
    expect(shouldShowBannerToUser(disabled, false, null)).toBe(false);
  });

  it('validates settings inputs and computes yearly savings', () => {
    expect(DEFAULT_APP_SETTINGS.referred_bonus_days).toBe(15);
    expect(validateAppSettingsInput({ ...DEFAULT_APP_SETTINGS, pix_key: '   ' }).valid).toBe(false);
    expect(validateAppSettingsInput({ ...DEFAULT_APP_SETTINGS, referral_bonus_days: 0 }).valid).toBe(false);

    for (const invalidDays of [0, -5, 366, 15.5, NaN]) {
      const badReferred = validateAppSettingsInput({
        ...DEFAULT_APP_SETTINGS,
        referred_bonus_days: invalidDays,
      });
      expect(badReferred.valid).toBe(false);
      if ('error' in badReferred) {
        expect(badReferred.error).toContain('número inteiro entre 1 e 365');
      }
    }

    expect(
      validateAppSettingsInput({
        ...DEFAULT_APP_SETTINGS,
        banner_enabled: true,
        banner_title: '',
        banner_message: '',
      }).valid,
    ).toBe(false);

    const ok = validateAppSettingsInput({
      ...DEFAULT_APP_SETTINGS,
      monthly_price: 14.9,
      yearly_price: 119.9,
      pix_key: 'contato@drivecash.com',
      pix_key_label: 'E-mail',
      referral_bonus_days: 45,
      referred_bonus_days: 30,
    });
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.normalized.referral_bonus_days).toBe(45);
      expect(ok.normalized.referred_bonus_days).toBe(30);
      expect(ok.normalized.monthly_price).toBe(14.9);
    }

    expect(getYearlySavingsSummary(9.99, 59.99)).toEqual({
      monthlyEquivalent: 5,
      discountPercent: 50,
    });
    expect(getPixCopyValue('65.242.056/0001-06', 'CNPJ')).toBe('65242056000106');
    expect(getPixCopyValue('pix@drivecash.com', 'E-mail')).toBe('pix@drivecash.com');
  });

  it('filters audit logs by action and search term', () => {
    const logs: AdminAuditLog[] = [
      {
        id: '1',
        action: 'payment_approved',
        actor_id: 'a1',
        actor_email: 'admin@drivecash.com',
        target_label: 'Carlos Silva',
        details: 'Plano Anual aprovado',
        created_at: '2026-06-15T12:00:00.000Z',
      },
      {
        id: '2',
        action: 'user_blocked',
        actor_id: 'a1',
        actor_email: 'admin@drivecash.com',
        target_label: 'Conta Fake',
        details: 'Conta bloqueada por abuso',
        created_at: '2026-06-14T12:00:00.000Z',
      },
    ];

    expect(filterAuditLogs(logs, 'payment_approved', '').map((l) => l.id)).toEqual(['1']);
    expect(filterAuditLogs(logs, 'all', 'abuso').map((l) => l.id)).toEqual(['2']);
  });

  it('validates banner link and image URLs strictly', () => {
    expect(validateBannerLinkUrl('').valid).toBe(true);
    expect(validateBannerLinkUrl('https://drivecash.app/promo').valid).toBe(true);
    expect(validateBannerLinkUrl('http://example.com').valid).toBe(true);
    expect(validateBannerLinkUrl('www.example.com').valid).toBe(false);
    expect(validateBannerLinkUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateBannerLinkUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
    expect(validateBannerLinkUrl('ftp://files.example.com').valid).toBe(false);

    const invalidLinkResult = validateBannerLinkUrl('ftp://example.com');
    expect(invalidLinkResult.valid).toBe(false);
    if ('error' in invalidLinkResult) {
      expect(invalidLinkResult.error).toContain('http:// ou https://');
    }

    expect(validateBannerImageUrl('').valid).toBe(true);
    expect(validateBannerImageUrl('https://cdn.example.com/banner.jpg').valid).toBe(true);
    expect(validateBannerImageUrl('http://cdn.example.com/banner.png').valid).toBe(true);
    expect(validateBannerImageUrl('data:image/jpeg;base64,iVBORw0KGgo=').valid).toBe(true);
    expect(validateBannerImageUrl('data:image/svg+xml;base64,PHN2Zz4=').valid).toBe(false);
    expect(validateBannerImageUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateBannerImageUrl('sem-protocolo.com/img.png').valid).toBe(false);

    // Enabling banner with invalid link must fail
    const badSettings = validateAppSettingsInput({
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: 'Aviso',
      banner_link_url: 'www.sem-protocolo.com',
    });
    expect(badSettings.valid).toBe(false);

    // Enabling banner with only a valid image must succeed
    const imageOnly = validateAppSettingsInput({
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: '',
      banner_message: '',
      banner_image_url: 'https://cdn.example.com/banner.webp',
      banner_link_url: 'https://drivecash.app',
    });
    expect(imageOnly.valid).toBe(true);
    if (imageOnly.valid) {
      expect(imageOnly.normalized.banner_image_url).toBe('https://cdn.example.com/banner.webp');
      expect(imageOnly.normalized.banner_link_url).toBe('https://drivecash.app');
    }
  });

  it('reappears after dismiss when text, image, or link changes even with same timestamp', () => {
    const base = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: 'Oferta',
      banner_message: 'Desconto especial',
      banner_image_url: 'https://cdn.example.com/a.jpg',
      banner_link_url: 'https://drivecash.app/a',
      banner_updated_at: '2026-06-15T10:00:00.000Z',
    };

    const dismissedKey = getBannerVersionKey(base);
    expect(shouldShowBannerToUser(base, false, dismissedKey)).toBe(false);

    // Changing text makes it reappear
    expect(
      shouldShowBannerToUser({ ...base, banner_message: 'Desconto novo!' }, false, dismissedKey),
    ).toBe(true);

    // Changing image makes it reappear
    expect(
      shouldShowBannerToUser(
        { ...base, banner_image_url: 'https://cdn.example.com/b.jpg' },
        false,
        dismissedKey,
      ),
    ).toBe(true);

    // Changing link makes it reappear
    expect(
      shouldShowBannerToUser(
        { ...base, banner_link_url: 'https://drivecash.app/b' },
        false,
        dismissedKey,
      ),
    ).toBe(true);

    // Changing modal toggle, audience, or tone makes it reappear
    expect(
      shouldShowBannerToUser({ ...base, banner_as_modal: true }, false, dismissedKey),
    ).toBe(true);
    expect(
      shouldShowBannerToUser({ ...base, banner_audience: 'free' }, false, dismissedKey),
    ).toBe(true);
    expect(
      shouldShowBannerToUser({ ...base, banner_tone: 'promo' }, false, dismissedKey),
    ).toBe(true);

    // Image-only banner without title or message still shows
    const imageOnly = {
      ...base,
      banner_title: '',
      banner_message: '',
    };
    expect(shouldShowBannerToUser(imageOnly, false, null)).toBe(true);
  });

  it('strips unsafe banner image/link URLs and defaults banner_as_modal to false', () => {
    const sanitized = docToAppSettings({
      monthly_price: 9.99,
      yearly_price: 59.99,
      pix_key: 'pix@drivecash.app',
      referral_bonus_days: 30,
      banner_enabled: true,
      banner_audience: 'all',
      banner_tone: 'info',
      banner_image_url: 'javascript:alert(1)',
      banner_link_url: 'javascript:alert(2)',
    });
    expect(sanitized.banner_image_url).toBe('');
    expect(sanitized.banner_link_url).toBe('');
    expect(sanitized.banner_as_modal).toBe(false);

    const modalOn = docToAppSettings({
      monthly_price: 9.99,
      yearly_price: 59.99,
      pix_key: 'pix@drivecash.app',
      referral_bonus_days: 30,
      banner_enabled: true,
      banner_audience: 'all',
      banner_tone: 'info',
      banner_as_modal: true,
    });
    expect(modalOn.banner_as_modal).toBe(true);
  });

  it('controls modal announcement timing so it never interrupts active use or open forms', () => {
    const modalV1 = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_as_modal: true,
      banner_title: 'Aviso V1',
      banner_message: 'Primeiro aviso',
      banner_updated_at: '2026-12-22T10:00:00.000Z',
    };
    const modalV2 = {
      ...modalV1,
      banner_title: 'Aviso V2',
      banner_message: 'Publicado durante o uso',
      banner_updated_at: '2026-12-22T10:05:00.000Z',
    };

    // 1. Opens cleanly on initial app load at Início with nothing open
    let state = createInitialModalGateState('inicio');
    const loadingStep = evaluateModalAnnouncementGate({
      state,
      settingsLoading: true,
      settings: modalV1,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(loadingStep.shouldShowModal).toBe(false);
    state = loadingStep.nextState;

    const initialOpen = evaluateModalAnnouncementGate({
      state,
      settingsLoading: false,
      settings: modalV1,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(initialOpen.shouldShowModal).toBe(true);
    state = initialOpen.nextState;

    // 2. New announcement published while user is already on Início does NOT interrupt
    const publishedMidSession = evaluateModalAnnouncementGate({
      state,
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(publishedMidSession.shouldShowModal).toBe(false);
    state = publishedMidSession.nextState;

    // 3. New announcement published while user is on Lancamentos registering a form does NOT show
    const onLancamentos = evaluateModalAnnouncementGate({
      state,
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'lancamentos',
      hasBlockingOverlay: true,
    });
    expect(onLancamentos.shouldShowModal).toBe(false);
    state = onLancamentos.nextState;

    // 4. Returning to Início while a modal/form is still open does NOT open over it
    const backToInicioBlocked = evaluateModalAnnouncementGate({
      state,
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: true,
    });
    expect(backToInicioBlocked.shouldShowModal).toBe(false);

    // 5. Returning to Início with nothing open shows the waiting announcement
    const backToInicioClean = evaluateModalAnnouncementGate({
      state,
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(backToInicioClean.shouldShowModal).toBe(true);
    state = backToInicioClean.nextState;

    // 6. Opening any form/dialog immediately hides modal (never overlays a form)
    const formOpens = evaluateModalAnnouncementGate({
      state,
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: true,
    });
    expect(formOpens.shouldShowModal).toBe(false);

    // 7. Reopening app (fresh gate state) shows the waiting announcement if not dismissed
    const freshOpen = evaluateModalAnnouncementGate({
      state: createInitialModalGateState('inicio'),
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(freshOpen.shouldShowModal).toBe(true);

    // 8. Dismissed announcement stays hidden on fresh open
    const freshAfterDismiss = evaluateModalAnnouncementGate({
      state: createInitialModalGateState('inicio'),
      settingsLoading: false,
      settings: modalV2,
      userIsPremium: false,
      dismissedVersion: getBannerVersionKey(modalV2),
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(freshAfterDismiss.shouldShowModal).toBe(false);
  });

  it('never opens modal on initial load when a form or wizard is already open', () => {
    const modal = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_as_modal: true,
      banner_title: 'Aviso',
      banner_updated_at: '2026-12-22T10:00:00.000Z',
    };

    const blockedOnStart = evaluateModalAnnouncementGate({
      state: createInitialModalGateState('inicio'),
      settingsLoading: false,
      settings: modal,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: true,
    });
    expect(blockedOnStart.shouldShowModal).toBe(false);

    // Stays waiting until next open or clean return to Início
    const wizardClosedSameVisit = evaluateModalAnnouncementGate({
      state: blockedOnStart.nextState,
      settingsLoading: false,
      settings: modal,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(wizardClosedSameVisit.shouldShowModal).toBe(false);
  });

  it('keeps non-modal top banner untouched by modal gate', () => {
    const topBanner = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_as_modal: false,
      banner_title: 'Topo',
      banner_updated_at: '2026-12-22T10:00:00.000Z',
    };

    const result = evaluateModalAnnouncementGate({
      state: createInitialModalGateState('inicio'),
      settingsLoading: false,
      settings: topBanner,
      userIsPremium: false,
      dismissedVersion: null,
      activeTab: 'inicio',
      hasBlockingOverlay: false,
    });
    expect(result.shouldShowModal).toBe(false);
    expect(shouldShowBannerToUser(topBanner, false, null)).toBe(true);
  });
});
