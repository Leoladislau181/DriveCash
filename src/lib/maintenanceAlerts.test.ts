import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchMaintenanceNotifications,
  formatRemainingKmText,
  getBrowserNotificationPermission,
  getMaintenanceAlertBannerSummary,
  getMaintenanceAlertsEnabled,
  getUpcomingMaintenanceAlerts,
  requestBrowserNotificationPermission,
  setMaintenanceAlertsEnabled,
} from './maintenanceAlerts';
import { Lancamento, Manutencao, Vehicle, WorkShift } from '@/types';

const baseVehicle: Vehicle = {
  id: 'v1',
  user_id: 'u1',
  name: 'Onix LT',
  plate: 'ABC-1234',
  type: 'own',
  vehicle_category: 'car',
  status: 'active',
  initial_odometer: 50000,
  created_at: '2026-01-01T00:00:00Z',
};

const makeMaint = (overrides: Partial<Manutencao>): Manutencao => ({
  id: 'm1',
  user_id: 'u1',
  vehicle_id: 'v1',
  tipo: 'Troca de Óleo',
  intervalo_km: 10000,
  ultimo_km_realizado: 40000,
  aviso_km_antes: 1000,
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('maintenanceAlerts pure logic', () => {
  it('identifies maintenances within 500 km or overdue using current vehicle odometer from shifts and lancamentos', () => {
    const lancamentos: Lancamento[] = [
      {
        id: 'l1',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c1',
        vehicle_id: 'v1',
        valor: 100,
        data: '2026-05-01',
        observacao: 'Abastecimento',
        odometer: 50400,
        created_at: '2026-05-01T10:00:00Z',
      },
    ];
    const shifts: WorkShift[] = [
      {
        id: 's1',
        user_id: 'u1',
        vehicle_id: 'v1',
        type: 'work',
        date: '2026-05-02',
        start_time: '08:00',
        end_time: '16:00',
        start_odometer: 50400,
        end_odometer: 50600,
        created_at: '2026-05-02T16:00:00Z',
      },
    ];

    // Current odometer is 50600
    const mDueSoon = makeMaint({ id: 'm-soon', tipo: 'Troca de Óleo', ultimo_km_realizado: 41000, intervalo_km: 10000 }); // next 51000 -> 400 km left
    const mExact500 = makeMaint({ id: 'm-500', tipo: 'Filtro de Ar', ultimo_km_realizado: 41100, intervalo_km: 10000 }); // next 51100 -> 500 km left
    const mOverdue = makeMaint({ id: 'm-over', tipo: 'Pastilhas de Freio', ultimo_km_realizado: 40500, intervalo_km: 10000 }); // next 50500 -> -100 km
    const mFar = makeMaint({ id: 'm-far', tipo: 'Correia Dentada', ultimo_km_realizado: 42000, intervalo_km: 10000 }); // next 52000 -> 1400 km left

    const alerts = getUpcomingMaintenanceAlerts(
      [mDueSoon, mExact500, mOverdue, mFar],
      [baseVehicle],
      lancamentos,
      shifts,
    );

    expect(alerts.map((a) => ({ id: a.manutencao.id, km: a.kmFaltante, status: a.status }))).toEqual([
      { id: 'm-over', km: -100, status: 'danger' },
      { id: 'm-soon', km: 400, status: 'warning' },
      { id: 'm-500', km: 500, status: 'warning' },
    ]);

    expect(formatRemainingKmText(-100)).toBe('Vencida há 100 km.');
    expect(formatRemainingKmText(0)).toBe('Vencida (0 km restantes).');
    expect(formatRemainingKmText(1)).toBe('Falta 1 km.');
    expect(formatRemainingKmText(400)).toBe('Faltam 400 km.');
  });

  it('sends browser notifications at most once per day per maintenance when granted and enabled', () => {
    const notifyFn = vi.fn();
    const alerts = getUpcomingMaintenanceAlerts(
      [
        makeMaint({ id: 'm1', tipo: 'Óleo', ultimo_km_realizado: 40300, intervalo_km: 10000 }), // next 50300 -> 300 km
        makeMaint({ id: 'm2', tipo: 'Freio', ultimo_km_realizado: 40100, intervalo_km: 10000 }), // next 50100 -> 100 km
      ],
      [baseVehicle],
      [],
      [],
    );

    const day1 = new Date(2026, 11, 18, 9, 0, 0);
    const day1Later = new Date(2026, 11, 18, 18, 0, 0);
    const day2 = new Date(2026, 11, 19, 8, 0, 0);

    // Not sent when disabled or not granted
    expect(
      dispatchMaintenanceNotifications({ userId: 'u1', alerts, enabled: false, date: day1, permission: 'granted', notifyFn }),
    ).toBe(0);
    expect(
      dispatchMaintenanceNotifications({ userId: 'u1', alerts, enabled: true, date: day1, permission: 'default', notifyFn }),
    ).toBe(0);
    expect(notifyFn).not.toHaveBeenCalled();

    // First run on day 1 notifies both once
    expect(
      dispatchMaintenanceNotifications({ userId: 'u1', alerts, enabled: true, date: day1, permission: 'granted', notifyFn }),
    ).toBe(2);
    expect(notifyFn).toHaveBeenCalledTimes(2);

    // Re-running later the same day does not repeat
    expect(
      dispatchMaintenanceNotifications({ userId: 'u1', alerts, enabled: true, date: day1Later, permission: 'granted', notifyFn }),
    ).toBe(0);
    expect(notifyFn).toHaveBeenCalledTimes(2);

    // New maintenance entering <= 500 km on day 1 still notifies once
    const alertsWithThird = getUpcomingMaintenanceAlerts(
      [
        makeMaint({ id: 'm1', tipo: 'Óleo', ultimo_km_realizado: 40300, intervalo_km: 10000 }),
        makeMaint({ id: 'm2', tipo: 'Freio', ultimo_km_realizado: 40100, intervalo_km: 10000 }),
        makeMaint({ id: 'm3', tipo: 'Pneus', ultimo_km_realizado: 40450, intervalo_km: 10000 }),
      ],
      [baseVehicle],
      [],
      [],
    );
    expect(
      dispatchMaintenanceNotifications({
        userId: 'u1',
        alerts: alertsWithThird,
        enabled: true,
        date: day1Later,
        permission: 'granted',
        notifyFn,
      }),
    ).toBe(1);
    expect(notifyFn).toHaveBeenCalledTimes(3);

    // Next calendar day allows notifying again
    expect(
      dispatchMaintenanceNotifications({
        userId: 'u1',
        alerts: alertsWithThird,
        enabled: true,
        date: day2,
        permission: 'granted',
        notifyFn,
      }),
    ).toBe(3);
    expect(notifyFn).toHaveBeenCalledTimes(6);
  });

  it('handles unsupported Notification API safely without throwing (e.g. iOS Safari)', async () => {
    const originalNotification = (window as { Notification?: unknown }).Notification;
    Object.defineProperty(window, 'Notification', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      expect(getBrowserNotificationPermission()).toBe('unsupported');
      await expect(requestBrowserNotificationPermission()).resolves.toBe('unsupported');

      const alerts = getUpcomingMaintenanceAlerts(
        [makeMaint({ id: 'm1', ultimo_km_realizado: 40200, intervalo_km: 10000 })],
        [baseVehicle],
        [],
        [],
      );
      expect(alerts).toHaveLength(1);
      expect(dispatchMaintenanceNotifications({ userId: 'u1', alerts, enabled: true })).toBe(0);
    } finally {
      Object.defineProperty(window, 'Notification', {
        value: originalNotification,
        configurable: true,
        writable: true,
      });
    }
  });

  it('persists maintenance alerts toggle per user and defaults to true', () => {
    expect(getMaintenanceAlertsEnabled('u1')).toBe(true);
    setMaintenanceAlertsEnabled('u1', false);
    expect(getMaintenanceAlertsEnabled('u1')).toBe(false);
    expect(getMaintenanceAlertsEnabled('u2')).toBe(true);
    setMaintenanceAlertsEnabled('u1', true);
    expect(getMaintenanceAlertsEnabled('u1')).toBe(true);
  });

  it('builds compact mobile banner summary labels for single, multiple, and overdue maintenances', () => {
    const fanVehicle: Vehicle = {
      ...baseVehicle,
      id: 'v-fan',
      name: 'Fan 160',
      initial_odometer: 20000,
    };

    expect(getMaintenanceAlertBannerSummary([])).toBeNull();

    const singleWarning = getUpcomingMaintenanceAlerts(
      [makeMaint({ id: 'm1', vehicle_id: 'v-fan', ultimo_km_realizado: 10300, intervalo_km: 10000 })],
      [fanVehicle],
      [],
    );
    expect(getMaintenanceAlertBannerSummary(singleWarning)).toEqual({
      label: 'Manutenção próxima — Fan 160',
      hasOverdue: false,
      count: 1,
      overdueCount: 0,
    });

    const singleOverdue = getUpcomingMaintenanceAlerts(
      [makeMaint({ id: 'm1', vehicle_id: 'v-fan', ultimo_km_realizado: 9800, intervalo_km: 10000 })],
      [fanVehicle],
      [],
    );
    expect(getMaintenanceAlertBannerSummary(singleOverdue)).toEqual({
      label: 'Manutenção vencida — Fan 160',
      hasOverdue: true,
      count: 1,
      overdueCount: 1,
    });

    const twoWarnings = getUpcomingMaintenanceAlerts(
      [
        makeMaint({ id: 'm1', vehicle_id: 'v-fan', ultimo_km_realizado: 10300, intervalo_km: 10000 }),
        makeMaint({ id: 'm2', vehicle_id: 'v-fan', ultimo_km_realizado: 10400, intervalo_km: 10000 }),
      ],
      [fanVehicle],
      [],
    );
    expect(getMaintenanceAlertBannerSummary(twoWarnings)).toEqual({
      label: '2 manutenções próximas',
      hasOverdue: false,
      count: 2,
      overdueCount: 0,
    });

    const mixedWithOverdue = getUpcomingMaintenanceAlerts(
      [
        makeMaint({ id: 'm1', vehicle_id: 'v-fan', ultimo_km_realizado: 9900, intervalo_km: 10000 }),
        makeMaint({ id: 'm2', vehicle_id: 'v-fan', ultimo_km_realizado: 10400, intervalo_km: 10000 }),
      ],
      [fanVehicle],
      [],
    );
    expect(getMaintenanceAlertBannerSummary(mixedWithOverdue)).toEqual({
      label: '2 manutenções (1 vencida)',
      hasOverdue: true,
      count: 2,
      overdueCount: 1,
    });
  });
});
