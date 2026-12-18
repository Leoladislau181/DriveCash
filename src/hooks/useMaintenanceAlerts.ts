import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lancamento, Manutencao, Vehicle, WorkShift } from '@/types';
import {
  BrowserNotificationPermission,
  dispatchMaintenanceNotifications,
  getBrowserNotificationPermission,
  getMaintenanceAlertsEnabled,
  getUpcomingMaintenanceAlerts,
  MAINTENANCE_PREFS_EVENT,
  requestBrowserNotificationPermission,
  setMaintenanceAlertsEnabled,
} from '@/lib/maintenanceAlerts';

interface UseMaintenanceAlertsParams {
  userId?: string;
  manutencoes: Manutencao[];
  vehicles: Vehicle[];
  lancamentos: Lancamento[];
  workShifts?: WorkShift[];
}

export function useMaintenanceAlerts({
  userId,
  manutencoes,
  vehicles,
  lancamentos,
  workShifts = [],
}: UseMaintenanceAlertsParams) {
  const [alertsEnabled, setAlertsEnabledState] = useState<boolean>(() =>
    getMaintenanceAlertsEnabled(userId),
  );
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() =>
    getBrowserNotificationPermission(),
  );

  useEffect(() => {
    setAlertsEnabledState(getMaintenanceAlertsEnabled(userId));
    setPermission(getBrowserNotificationPermission());
  }, [userId]);

  useEffect(() => {
    const syncState = () => {
      setAlertsEnabledState(getMaintenanceAlertsEnabled(userId));
      setPermission(getBrowserNotificationPermission());
    };
    window.addEventListener(MAINTENANCE_PREFS_EVENT, syncState);
    window.addEventListener('storage', syncState);
    return () => {
      window.removeEventListener(MAINTENANCE_PREFS_EVENT, syncState);
      window.removeEventListener('storage', syncState);
    };
  }, [userId]);

  const alerts = useMemo(
    () => getUpcomingMaintenanceAlerts(manutencoes, vehicles, lancamentos, workShifts),
    [manutencoes, vehicles, lancamentos, workShifts],
  );

  useEffect(() => {
    if (!alertsEnabled || permission !== 'granted' || alerts.length === 0) {
      return;
    }
    dispatchMaintenanceNotifications({
      userId,
      alerts,
      enabled: alertsEnabled,
      permission,
    });
  }, [userId, alerts, alertsEnabled, permission]);

  const setAlertsEnabled = useCallback(
    (nextEnabled: boolean) => {
      setMaintenanceAlertsEnabled(userId, nextEnabled);
      setAlertsEnabledState(nextEnabled);
    },
    [userId],
  );

  const requestPermissionAndNotify = useCallback(async () => {
    const nextPerm = await requestBrowserNotificationPermission();
    setPermission(nextPerm);
    if (nextPerm === 'granted' && alertsEnabled && alerts.length > 0) {
      dispatchMaintenanceNotifications({
        userId,
        alerts,
        enabled: alertsEnabled,
        permission: nextPerm,
      });
    }
    return nextPerm;
  }, [userId, alerts, alertsEnabled]);

  return {
    alerts,
    alertsEnabled,
    setAlertsEnabled,
    permission,
    notificationSupported: permission !== 'unsupported',
    requestPermissionAndNotify,
  };
}
