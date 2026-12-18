import { useState, useEffect, useCallback } from 'react';
import {
  isNetworkOnline,
  loadOfflineQueue,
  OfflineQueueItem,
  subscribeOfflineStore,
} from '@/lib/offlineStore';

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() => isNetworkOnline());

  useEffect(() => {
    const update = () => setOnline(isNetworkOnline());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  return online;
}

export function useOfflineQueueStatus(userId?: string) {
  const [items, setItems] = useState<OfflineQueueItem[]>([]);

  const refresh = useCallback(async () => {
    if (!userId) {
      setItems([]);
      return;
    }
    try {
      const queue = await loadOfflineQueue(userId);
      setItems(queue);
    } catch {
      setItems([]);
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
    return subscribeOfflineStore(() => {
      void refresh();
    });
  }, [refresh]);

  const pendingCount = items.filter((i) => i.status === 'pending').length;
  const failedItems = items.filter((i) => i.status === 'failed');

  return {
    items,
    pendingCount,
    failedItems,
    totalCount: items.length,
    refresh,
  };
}
