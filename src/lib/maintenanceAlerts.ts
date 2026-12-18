import { Lancamento, Manutencao, Vehicle, WorkShift } from '@/types';
import { getVehicleCurrentOdometer } from '@/lib/workShifts';

export const MAINTENANCE_ALERT_THRESHOLD_KM = 500;
export const MAINTENANCE_PREFS_EVENT = 'drivecash-maintenance-prefs-changed';

const ALERTS_ENABLED_PREFIX = 'drivecash_maint_alerts_enabled_v1_';
const NOTIFIED_DAILY_PREFIX = 'drivecash_maint_notified_v1_';

const memoryEnabledByUser = new Map<string, boolean>();
const memoryNotifiedByUser = new Map<string, Record<string, string>>();

export interface UpcomingMaintenanceAlert {
  vehicle: Vehicle;
  manutencao: Manutencao;
  kmFaltante: number;
  status: 'warning' | 'danger';
  currentOdometer: number;
}

export type BrowserNotificationPermission = 'unsupported' | 'default' | 'granted' | 'denied';

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getUpcomingMaintenanceAlerts(
  manutencoes: Manutencao[],
  vehicles: Vehicle[],
  lancamentos: Lancamento[],
  workShifts: WorkShift[] = [],
  thresholdKm: number = MAINTENANCE_ALERT_THRESHOLD_KM,
): UpcomingMaintenanceAlert[] {
  const alerts: UpcomingMaintenanceAlert[] = [];

  manutencoes.forEach((m) => {
    const vehicle = vehicles.find((v) => v.id === m.vehicle_id);
    if (!vehicle) return;

    const currentOdometer = getVehicleCurrentOdometer(vehicle, lancamentos, workShifts);
    const kmProximaManutencao = m.ultimo_km_realizado + m.intervalo_km;
    const kmFaltante = kmProximaManutencao - currentOdometer;

    if (kmFaltante <= 0) {
      alerts.push({ vehicle, manutencao: m, kmFaltante, status: 'danger', currentOdometer });
    } else if (kmFaltante <= thresholdKm) {
      alerts.push({ vehicle, manutencao: m, kmFaltante, status: 'warning', currentOdometer });
    }
  });

  return alerts.sort((a, b) => a.kmFaltante - b.kmFaltante);
}

export function formatRemainingKmText(kmFaltante: number): string {
  const rounded = Math.round(kmFaltante);
  if (rounded < 0) {
    const overdueKm = Math.abs(rounded);
    return `Vencida há ${overdueKm.toLocaleString('pt-BR')} km.`;
  }
  if (rounded === 0) {
    return 'Vencida (0 km restantes).';
  }
  if (rounded === 1) {
    return 'Falta 1 km.';
  }
  return `Faltam ${rounded.toLocaleString('pt-BR')} km.`;
}

export interface MaintenanceAlertBannerSummary {
  label: string;
  hasOverdue: boolean;
  count: number;
  overdueCount: number;
}

export function getMaintenanceAlertBannerSummary(
  alerts: UpcomingMaintenanceAlert[],
): MaintenanceAlertBannerSummary | null {
  if (alerts.length === 0) return null;

  const overdueCount = alerts.filter((a) => a.status === 'danger').length;
  const hasOverdue = overdueCount > 0;

  if (alerts.length === 1) {
    const single = alerts[0];
    const prefix = single.status === 'danger' ? 'Manutenção vencida' : 'Manutenção próxima';
    return {
      label: `${prefix} — ${single.vehicle.name}`,
      hasOverdue,
      count: 1,
      overdueCount,
    };
  }

  if (overdueCount === alerts.length) {
    return {
      label: `${alerts.length} manutenções vencidas`,
      hasOverdue: true,
      count: alerts.length,
      overdueCount,
    };
  }

  if (overdueCount > 0) {
    return {
      label: `${alerts.length} manutenções (${overdueCount} vencida${overdueCount > 1 ? 's' : ''})`,
      hasOverdue: true,
      count: alerts.length,
      overdueCount,
    };
  }

  return {
    label: `${alerts.length} manutenções próximas`,
    hasOverdue: false,
    count: alerts.length,
    overdueCount: 0,
  };
}

function dispatchPrefsChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(MAINTENANCE_PREFS_EVENT));
  } catch {
    // Ignore event dispatch failure
  }
}

export function getMaintenanceAlertsEnabled(userId?: string): boolean {
  const key = `${ALERTS_ENABLED_PREFIX}${userId || 'default'}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(key);
      if (raw === 'false') return false;
      if (raw === 'true') return true;
      return true;
    }
  } catch {
    // Fallback to in-memory preference
  }
  return memoryEnabledByUser.get(key) ?? true;
}

export function setMaintenanceAlertsEnabled(userId: string | undefined, enabled: boolean): void {
  const key = `${ALERTS_ENABLED_PREFIX}${userId || 'default'}`;
  memoryEnabledByUser.set(key, enabled);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, enabled ? 'true' : 'false');
    }
  } catch {
    // Ignore storage unavailability
  }
  dispatchPrefsChanged();
}

export function isBrowserNotificationSupported(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      typeof window.Notification === 'function' &&
      typeof window.Notification.requestPermission === 'function'
    );
  } catch {
    return false;
  }
}

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  try {
    const permission = window.Notification.permission;
    if (permission === 'granted' || permission === 'denied' || permission === 'default') {
      return permission;
    }
    return 'default';
  } catch {
    return 'unsupported';
  }
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isBrowserNotificationSupported()) {
    return 'unsupported';
  }
  try {
    const current = getBrowserNotificationPermission();
    if (current === 'granted' || current === 'denied') {
      dispatchPrefsChanged();
      return current;
    }
    const result = await new Promise<string>((resolve) => {
      try {
        const maybePromise = window.Notification.requestPermission((cbResult) => {
          resolve(cbResult);
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          void maybePromise.then(resolve).catch(() => resolve('denied'));
        }
      } catch {
        resolve('denied');
      }
    });
    dispatchPrefsChanged();
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return getBrowserNotificationPermission();
  } catch {
    return 'denied';
  }
}

function loadNotifiedMap(userId?: string): Record<string, string> {
  const key = `${NOTIFIED_DAILY_PREFIX}${userId || 'default'}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, string>;
      }
      return {};
    }
  } catch {
    // Fallback to memory map
  }
  return { ...(memoryNotifiedByUser.get(key) || {}) };
}

function saveNotifiedMap(userId: string | undefined, map: Record<string, string>, todayKey: string): void {
  const key = `${NOTIFIED_DAILY_PREFIX}${userId || 'default'}`;
  const pruned: Record<string, string> = {};
  Object.entries(map).forEach(([maintId, dateKey]) => {
    if (dateKey === todayKey) {
      pruned[maintId] = dateKey;
    }
  });
  memoryNotifiedByUser.set(key, pruned);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, JSON.stringify(pruned));
    }
  } catch {
    // Ignore storage unavailability
  }
}

function sendSystemNotification(title: string, body: string, tag: string): void {
  if (!isBrowserNotificationSupported()) return;
  const options: NotificationOptions = {
    body,
    tag,
  };
  try {
    new window.Notification(title, options);
  } catch {
    // On Android Chrome PWAs, direct Notification constructor can throw; use active SW if available.
    try {
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
        void navigator.serviceWorker.ready
          .then((reg) => {
            if (typeof reg.showNotification === 'function') {
              return reg.showNotification(title, options);
            }
            return undefined;
          })
          .catch(() => {});
      }
    } catch {
      // Never throw on unsupported environments
    }
  }
}

export interface DispatchMaintenanceNotificationsParams {
  userId?: string;
  alerts: UpcomingMaintenanceAlert[];
  enabled: boolean;
  date?: Date;
  permission?: BrowserNotificationPermission;
  notifyFn?: (title: string, body: string, tag: string) => void;
}

export function dispatchMaintenanceNotifications({
  userId,
  alerts,
  enabled,
  date = new Date(),
  permission = getBrowserNotificationPermission(),
  notifyFn = sendSystemNotification,
}: DispatchMaintenanceNotificationsParams): number {
  if (!enabled || permission !== 'granted' || alerts.length === 0) {
    return 0;
  }

  const todayKey = getLocalDateKey(date);
  const notifiedMap = loadNotifiedMap(userId);
  let sentCount = 0;

  for (const alert of alerts) {
    const maintId = alert.manutencao.id;
    if (!maintId || notifiedMap[maintId] === todayKey) {
      continue;
    }

    // Mark synchronously before triggering Notification so React StrictMode/re-renders never duplicate
    notifiedMap[maintId] = todayKey;
    saveNotifiedMap(userId, notifiedMap, todayKey);

    const title =
      alert.status === 'danger'
        ? `Manutenção vencida: ${alert.manutencao.tipo}`
        : `Manutenção próxima: ${alert.manutencao.tipo}`;
    const body = `${alert.vehicle.name} — ${formatRemainingKmText(alert.kmFaltante)}`;
    const tag = `drivecash-maint-${maintId}-${todayKey}`;

    try {
      notifyFn(title, body, tag);
      sentCount += 1;
    } catch {
      // Never break app flow if notification fails
    }
  }

  return sentCount;
}
