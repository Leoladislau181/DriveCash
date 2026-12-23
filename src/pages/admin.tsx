import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { User, SupportTicket, PaymentReceipt, ReferralRecord, AdminAuditLog, AppSettings, PremiumActivation } from '@/types';
import {
  addDoc,
  collection,
  doc,
  documentId,
  getAggregateFromServer,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  sum,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { calculateExtendedPremiumUntil, docToPaymentReceipt, docToProfile, docToReferral, docToSupportMessage, docToSupportTicket, truncateString } from '@/lib/firestoreHelpers';
import { getEffectivePremiumUntil, REVOKED_PREMIUM_SENTINEL } from '@/lib/utils';
import {
  REFERRAL_CLEANUP_AUDIT_ERROR_LABEL,
  REFERRAL_CLEANUP_AUDIT_LABEL,
  cleanupLegacyReferralCodes,
  formatReferralCleanupErrorMessage,
  formatReferralCleanupSuccessMessage,
} from '@/lib/referralCodeCleanup';
import {
  ACTIVATION_ORIGIN_META,
  DisplayPremiumActivation,
  buildPremiumActivationFirestorePayload,
  docToPremiumActivation,
  getActivationDocIdForReceipt,
  mergeLegacyReceiptsWithActivations,
} from '@/lib/premiumActivations';
import { Shield, User as UserIcon, Users, Star, Database, RefreshCw, Search, Filter, Download, FileSpreadsheet, Zap, X } from 'lucide-react';
import { ManualPremiumGrantMeta, UserDetailsModal } from '@/components/user-details-modal';
import { AdminPaymentsTab, RejectPaymentModal, RejectPaymentTarget } from '@/components/admin-payments-tab';
import { AdminActivationsTab, ActivationOriginUpdateInput } from '@/components/admin-activations-tab';
import { AdminEngagementTab } from '@/components/admin-engagement-tab';
import { AdminReferralsTab } from '@/components/admin-referrals-tab';
import { AdminSettingsTab } from '@/components/admin-settings-tab';
import { useAppSettings } from '@/hooks/useAppSettings';
import { useLegalSettings } from '@/hooks/useLegalSettings';
import { APP_SETTINGS_DOC_ID, docToAdminAuditLog, recordAdminAuditLog } from '@/lib/appSettings';
import { LEGAL_SETTINGS_DOC_ID, saveLegalSettingsToCache } from '@/lib/legal';
import { deleteUserAndData } from '@/lib/adminUserDeletion';
import { AdminRankings } from '@/components/admin-rankings';
import {
  PlatformTotals,
  extractLastLancamentoIso,
  fetchAdminLancamentosAggregates,
  isFirestoreQuotaError,
} from '@/lib/adminEngagement';
import { paginateDocs } from '@/lib/lancamentosQuery';
import { EnrichedReferral, REFERRAL_GOAL_LANCAMENTOS } from '@/lib/adminReferrals';
import { MAX_REJECTION_REASON_LENGTH, formatCurrencyBRL } from '@/lib/adminPayments';
import {
  SUPPORT_QUICK_REPLIES,
  TicketPriorityFilter,
  TicketStatusFilter,
  countTicketsByStatus,
  filterSupportTickets,
} from '@/lib/adminTickets';
import {
  UserDateFilter,
  UserPlanStatusFilter,
  UserSortBy,
  buildExactPremiumUntilIso,
  calculateAdjustedPremiumUntil,
  canManageAdminRole,
  computeUserQuickCounts,
  downloadUsersCsv,
  downloadUsersExcel,
  filterAndSortAdminUsers,
  getDaysRemaining,
  isUserExpiringSoon,
  isUserPremiumActive,
  isUserRecentlyExpired,
} from '@/lib/adminUsers';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import { format } from 'date-fns';
import { motion, AnimatePresence } from 'motion/react';

interface AdminProps {
  user: User;
  onBack?: () => void;
}

export function Admin({ user, onBack }: AdminProps) {
  const [adminUsers, setAdminUsers] = useState<any[]>([]);
  const [adminMetrics, setAdminMetrics] = useState<any>(null);
  const [platformTotals, setPlatformTotals] = useState<PlatformTotals>({
    totalVehicles: 0,
    activeVehicles: 0,
    totalShifts: 0,
    openShifts: 0,
    totalLancamentos: 0,
  });
  const [paymentReceipts, setPaymentReceipts] = useState<PaymentReceipt[]>([]);
  const [premiumActivations, setPremiumActivations] = useState<PremiumActivation[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [isUpdatingActivation, setIsUpdatingActivation] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingLegal, setSavingLegal] = useState(false);
  const { settings: appSettings } = useAppSettings(user.role === 'admin');
  const { legalSettings } = useLegalSettings(user.role === 'admin');
  const [processingReferralId, setProcessingReferralId] = useState<string | null>(null);
  const [processingReceiptId, setProcessingReceiptId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<RejectPaymentTarget | null>(null);
  const [isRejectingPayment, setIsRejectingPayment] = useState(false);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [referralCleanupNotice, setReferralCleanupNotice] = useState<{
    type: 'success' | 'error';
    message: string;
    checkedAt: string;
    auditSaved: boolean;
  } | null>(null);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [isUpdatingUser, setIsUpdatingUser] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<UserDateFilter>('all');
  const [planFilter, setPlanFilter] = useState<UserPlanStatusFilter>('all');
  const [sortBy, setSortBy] = useState<UserSortBy>('newest');
  const [showFilters, setShowFilters] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null);
  const [confirmTitle, setConfirmTitle] = useState('');
  const [confirmMessage, setConfirmMessage] = useState('');
  
  // Admin Ticket Reply State
  const [ticketStatusFilter, setTicketStatusFilter] = useState<TicketStatusFilter>('all');
  const [ticketPriorityFilter, setTicketPriorityFilter] = useState<TicketPriorityFilter>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [ticketMessages, setTicketMessages] = useState<any[]>([]);
  const [replyMessage, setReplyMessage] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const referralCleanupDoneRef = useRef(false);
  const referralCleanupInFlightRef = useRef(false);

  const scrollToBottom = () => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  };

  useEffect(() => {
    scrollToBottom();
  }, [ticketMessages]);

  useEffect(() => {
    if (user.role === 'admin') {
      fetchAdminData();
      fetchSupportTickets();
    }
  }, [user.role]);

  const fetchSupportTickets = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'support_tickets'), limit(200)));
      const loaded = snap.docs
        .map((d) => docToSupportTicket(d.id, d.data()))
        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
      setSupportTickets(loaded);
    } catch (err) {
      console.error('Error fetching support tickets:', err);
    }
  };

  useEffect(() => {
    if (!activeTicket) {
      setTicketMessages([]);
      return;
    }

    setTimeout(() => {
      inputRef.current?.focus();
    }, 100);

    const messagesQuery = query(
      collection(db, 'support_tickets', activeTicket.id, 'messages'),
      limit(200),
    );

    const unsubscribe = onSnapshot(
      messagesQuery,
      (snap) => {
        const loaded = snap.docs
          .map((d) => docToSupportMessage(d.id, d.data()))
          .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        setTicketMessages(loaded);
      },
      (err) => {
        console.error('Error listening to ticket messages:', err);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [activeTicket]);

  const handleOpenTicket = (ticket: SupportTicket) => {
    setActiveTicket(ticket);
  };

  const handleAdminReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyMessage.trim() || !activeTicket || isReplying) return;

    setIsReplying(true);
    try {
      await addDoc(collection(db, 'support_tickets', activeTicket.id, 'messages'), {
        ticket_id: activeTicket.id,
        user_id: user.id,
        message: truncateString(replyMessage, 4000),
        is_admin_reply: true,
        createdAt: serverTimestamp(),
      });

      setReplyMessage('');
      setTimeout(() => {
        inputRef.current?.focus();
      }, 0);

      if (activeTicket.status === 'open') {
        await updateDoc(doc(db, 'support_tickets', activeTicket.id), {
          status: 'in_progress',
          updatedAt: serverTimestamp(),
        });
        setActiveTicket({ ...activeTicket, status: 'in_progress' });
        await fetchSupportTickets();
      } else {
        await updateDoc(doc(db, 'support_tickets', activeTicket.id), {
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.error('Error sending reply:', err);
      setErrorMsg('Erro ao enviar resposta no chamado.');
    } finally {
      setIsReplying(false);
    }
  };

  const handleResolveTicket = async () => {
    if (!activeTicket) return;
    try {
      await updateDoc(doc(db, 'support_tickets', activeTicket.id), {
        status: 'resolved',
        updatedAt: serverTimestamp(),
      });

      setActiveTicket({ ...activeTicket, status: 'resolved' });
      await fetchSupportTickets();
      setSuccessMsg('Chamado marcado como resolvido.');
    } catch (err) {
      console.error('Error resolving ticket:', err);
      setErrorMsg('Erro ao encerrar chamado.');
    }
  };

  const requestConfirm = (title: string, message: string, action: () => void) => {
    setConfirmTitle(title);
    setConfirmMessage(message);
    setConfirmAction(() => action);
    setConfirmModalOpen(true);
  };

  const openUserDetails = (u: User) => {
    setErrorMsg('');
    setSelectedUser(u);
    setIsDetailsModalOpen(true);
  };

  const fetchAdminData = async () => {
    if (user.role !== 'admin') return;
    setLoading(true);
    setErrorMsg('');
    let fetchFailed = false;
    try {
      const fetchProfilesPaged = () =>
        paginateDocs(async (cursor: QueryDocumentSnapshot | null, pageSize: number) => {
          const constraints: QueryConstraint[] = [
            orderBy(documentId()),
            ...(cursor ? [startAfter(cursor)] : []),
            limit(pageSize),
          ];
          return getDocs(query(collection(db, 'profiles'), ...constraints));
        }, 500, 10);

      const safeCount = (colName: string) =>
        getCountFromServer(collection(db, colName))
          .then((s) => s.data().count)
          .catch(() => null);

      const [
        profilesRes,
        vehiclesSnap,
        shiftsSnap,
        receiptsSnap,
        referralsSnap,
        auditSnap,
        activationsSnap,
        totalProfilesOnServer,
        totalVehiclesOnServer,
        totalShiftsOnServer,
      ] = await Promise.all([
        fetchProfilesPaged(),
        getDocs(query(collection(db, 'vehicles'), limit(1000))),
        getDocs(query(collection(db, 'work_shifts'), limit(2000))),
        getDocs(query(collection(db, 'payment_receipts'), limit(500))),
        getDocs(query(collection(db, 'referrals'), limit(500))),
        getDocs(query(collection(db, 'admin_audit_logs'), orderBy('createdAt', 'desc'), limit(200))),
        getDocs(query(collection(db, 'premium_activations'), limit(1000))),
        safeCount('profiles'),
        safeCount('vehicles'),
        safeCount('work_shifts'),
      ]);
      setReferrals(referralsSnap.docs.map((d) => docToReferral(d.id, d.data())));
      setPremiumActivations(activationsSnap.docs.map((d) => docToPremiumActivation(d.id, d.data())));
      setAuditLogs(
        auditSnap.docs
          .map((d) => docToAdminAuditLog(d.id, d.data()))
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
      );

      const vehicleCountMap: Record<string, number> = {};
      let activeVehicles = 0;
      vehiclesSnap.docs.forEach((d) => {
        const data = d.data();
        const uid = String(data.user_id || '');
        if (uid) vehicleCountMap[uid] = (vehicleCountMap[uid] || 0) + 1;
        if (data.status === 'active') activeVehicles += 1;
      });

      let openShifts = 0;
      shiftsSnap.docs.forEach((d) => {
        const st = d.data().status;
        if (st === 'open' || st === 'paused') openShifts += 1;
      });

      const now = new Date();
      const profileIds = profilesRes.docs.map((d) => d.id);
      const lancAggregates = await fetchAdminLancamentosAggregates(profileIds, {
        getGlobalCount: async () => {
          const snap = await getCountFromServer(collection(db, 'lancamentos'));
          return snap.data().count;
        },
        getUserCount: async (uid) => {
          const snap = await getCountFromServer(
            query(collection(db, 'lancamentos'), where('user_id', '==', uid)),
          );
          return snap.data().count;
        },
        getUserSum: async (uid) => {
          const snap = await getAggregateFromServer(
            query(collection(db, 'lancamentos'), where('user_id', '==', uid)),
            { total: sum('valor') },
          );
          return Number(snap.data().total || 0);
        },
        getUserLastActivity: async (uid) => {
          const snap = await getDocs(
            query(
              collection(db, 'lancamentos'),
              where('user_id', '==', uid),
              orderBy('data', 'desc'),
              limit(5),
            ),
          );
          let best: string | null = null;
          for (const d of snap.docs) {
            const raw = d.data();
            const iso = extractLastLancamentoIso(raw.data, raw.createdAt, {
              status: raw.status,
              referenceDate: now,
            });
            if (iso && (!best || iso > best)) best = iso;
          }
          return best;
        },
        concurrency: 10,
      });

      const receiptsList: PaymentReceipt[] = receiptsSnap.docs.map((d) =>
        docToPaymentReceipt(d.id, d.data()),
      );

      const receiptsById: Record<string, string> = {};
      const receiptsByUser: Record<string, string> = {};
      receiptsList.forEach((receipt) => {
        if (receipt.receipt_data) {
          receiptsById[receipt.id] = receipt.receipt_data;
          if (receipt.status === 'pending' && receipt.user_id) {
            receiptsByUser[receipt.user_id] = receipt.receipt_data;
          }
        }
      });
      setPaymentReceipts(receiptsList);

      let premiumCount = 0;

      const usersList = profilesRes.docs.map((d) => {
        const profile = docToProfile(d.id, d.data());
        const effectiveUntil = getEffectivePremiumUntil(profile);
        if (effectiveUntil && new Date(effectiveUntil) > now) {
          premiumCount++;
        }
        const receiptUrl =
          (profile.payment_receipt_id ? receiptsById[profile.payment_receipt_id] : undefined) ||
          receiptsByUser[profile.id];

        return {
          ...profile,
          vehicle_count: vehicleCountMap[profile.id] || 0,
          lancamentos_count: lancAggregates.countByUser[profile.id] || 0,
          total_movimentado: lancAggregates.sumByUser[profile.id] || 0,
          last_lancamento_at: lancAggregates.lastActivityByUser[profile.id],
          payment_receipt_url: receiptUrl,
        };
      }).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      const profilesTruncated =
        profilesRes.hitMaxPages ||
        (totalProfilesOnServer !== null && totalProfilesOnServer > profilesRes.docs.length);
      const vehiclesTruncated =
        totalVehiclesOnServer !== null
          ? totalVehiclesOnServer > vehiclesSnap.size
          : vehiclesSnap.size >= 1000;
      const shiftsTruncated =
        totalShiftsOnServer !== null
          ? totalShiftsOnServer > shiftsSnap.size
          : shiftsSnap.size >= 2000;

      setAdminUsers(usersList);
      setSelectedUser((prev) => (prev ? usersList.find((u) => u.id === prev.id) || null : null));
      setAdminMetrics({
        totalUsers: totalProfilesOnServer ?? usersList.length,
        loadedUsers: usersList.length,
        premiumUsers: premiumCount,
        totalLancamentos: lancAggregates.totalLancamentos,
        totalLancamentosUnavailable: lancAggregates.totalLancamentosUnavailable,
      });
      setPlatformTotals({
        totalVehicles: totalVehiclesOnServer ?? vehiclesSnap.size,
        activeVehicles,
        totalShifts: totalShiftsOnServer ?? shiftsSnap.size,
        openShifts,
        totalLancamentos: lancAggregates.totalLancamentos,
        totalLancamentosUnavailable: lancAggregates.totalLancamentosUnavailable,
        totalProfilesOnServer,
        profilesTruncated,
        totalVehiclesOnServer,
        vehiclesTruncated,
        totalShiftsOnServer,
        shiftsTruncated,
        perUserCountsPartialError: lancAggregates.perUserCountsPartialError,
      });
    } catch (error: any) {
      fetchFailed = true;
      console.error('Erro ao buscar dados administrativos:', error);
      if (isFirestoreQuotaError(error)) {
        setErrorMsg(
          'Cota diária gratuita de leitura do Firestore atingida (50.000 unidades/dia). A cota é reiniciada automaticamente à meia-noite (horário do Pacífico / ~05h BRT). Não foi possível carregar os dados agora.',
        );
      } else {
        try {
          handleFirestoreError(error, OperationType.LIST, 'profiles');
        } catch (handledErr: any) {
          setErrorMsg(handledErr.message || 'Erro ao carregar dados do painel administrativo.');
        }
      }
    }

    const cleanupSentinelKey = 'drivecash_referral_cleanup_done_v1';
    const alreadyCleanedInBrowser = (() => {
      try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(cleanupSentinelKey) === 'true';
      } catch {
        return false;
      }
    })();

    if (
      !fetchFailed &&
      !alreadyCleanedInBrowser &&
      !referralCleanupDoneRef.current &&
      !referralCleanupInFlightRef.current
    ) {
      referralCleanupInFlightRef.current = true;
      const checkedAt = format(new Date(), "dd/MM/yyyy 'às' HH:mm:ss");
      try {
        const cleanupResult = await cleanupLegacyReferralCodes(db);
        referralCleanupDoneRef.current = true;
        if (cleanupResult.skipped === 0) {
          try {
            localStorage.setItem(cleanupSentinelKey, 'true');
          } catch {
            // Ignore storage errors
          }
        }
        if (cleanupResult.cleaned > 0 || cleanupResult.skipped > 0) {
          const message = formatReferralCleanupSuccessMessage(cleanupResult);
          const savedLog = await recordAdminAuditLog({
            action: 'settings_updated',
            actorId: user.id,
            actorEmail: user.email || user.id,
            targetLabel: REFERRAL_CLEANUP_AUDIT_LABEL,
            details: message,
          });
          if (savedLog) {
            setAuditLogs((prev) => [savedLog, ...prev]);
          }
          setReferralCleanupNotice({
            type: 'success',
            message,
            checkedAt,
            auditSaved: Boolean(savedLog),
          });
        }
      } catch (cleanupError: unknown) {
        console.error('Erro na verificação/limpeza de códigos de indicação:', cleanupError);
        const errorMessage = formatReferralCleanupErrorMessage(cleanupError);
        let savedLog: AdminAuditLog | null = null;
        if (!isFirestoreQuotaError(cleanupError)) {
          savedLog = await recordAdminAuditLog({
            action: 'settings_updated',
            actorId: user.id,
            actorEmail: user.email || user.id,
            targetLabel: REFERRAL_CLEANUP_AUDIT_ERROR_LABEL,
            details: errorMessage,
          });
          if (savedLog) {
            setAuditLogs((prev) => [savedLog, ...prev]);
          }
        }
        setReferralCleanupNotice({
          type: 'error',
          message: isFirestoreQuotaError(cleanupError)
            ? 'Cota diária gratuita de leitura do Firestore atingida ao verificar códigos de indicação. A verificação será retomada após o reset da cota.'
            : errorMessage,
          checkedAt,
          auditSaved: Boolean(savedLog),
        });
      } finally {
        referralCleanupInFlightRef.current = false;
      }
    }

    setLoading(false);
  };

  const handleAdjustPremiumDays = async (
    userId: string,
    deltaDays: number,
    grantMeta?: ManualPremiumGrantMeta,
  ) => {
    const targetUser = adminUsers.find((u) => u.id === userId);
    const result = calculateAdjustedPremiumUntil(getEffectivePremiumUntil(targetUser), deltaDays);
    const persistedPremiumUntil =
      result.premium_until === null && targetUser?.referred_by
        ? REVOKED_PREMIUM_SENTINEL
        : result.premium_until;
    setIsUpdatingUser(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nowTs = serverTimestamp();
      const batch = writeBatch(db);
      batch.update(doc(db, 'profiles', userId), {
        premium_until: persistedPremiumUntil,
        premium_status: result.premium_status,
        updatedAt: nowTs,
      });

      const chosenOrigin = grantMeta?.origin ?? 'manual_bonus';
      if (deltaDays > 0) {
        const activationRef = doc(collection(db, 'premium_activations'));
        batch.set(
          activationRef,
          buildPremiumActivationFirestorePayload(
            {
              userId,
              userLabel: targetUser?.nome || targetUser?.email || userId,
              origin: chosenOrigin,
              daysGranted: deltaDays,
              newPremiumUntil: result.premium_until ?? undefined,
              amount: chosenOrigin === 'payment' ? grantMeta?.amount ?? 0 : null,
              plan: 'custom',
              grantedBy: user.id,
              grantedByEmail: user.email || user.id,
              note: grantMeta?.note || undefined,
              activatedAt: new Date().toISOString(),
            },
            { createdAt: nowTs, updatedAt: nowTs },
          ),
        );
      }

      await batch.commit();

      const label = deltaDays > 0 ? `+${deltaDays} dia(s) adicionados` : `${deltaDays} dia(s) ajustados`;
      const originSuffix =
        deltaDays > 0 ? ` • Origem: ${ACTIVATION_ORIGIN_META[chosenOrigin].label}` : '';
      const detailMsg = result.premium_until
        ? `Assinatura atualizada (${label}${originSuffix}, válida até ${new Date(result.premium_until).toLocaleDateString('pt-BR')}).`
        : 'Assinatura encerrada após o ajuste de dias.';
      await recordAdminAuditLog({
        action: 'premium_adjusted',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: userId,
        targetLabel: targetUser?.nome || targetUser?.email || userId,
        details: detailMsg,
      });
      setSuccessMsg(detailMsg);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao ajustar dias Premium.');
      }
    } finally {
      setIsUpdatingUser(false);
    }
  };

  const handleUpdateActivationOrigin = async (
    item: DisplayPremiumActivation,
    updates: ActivationOriginUpdateInput,
  ) => {
    setIsUpdatingActivation(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nowTs = serverTimestamp();
      const safeAmount = updates.origin === 'payment' ? updates.amount ?? 0 : null;
      const cleanNote = truncateString(updates.note, 500) || null;

      if (item.isLegacy) {
        const docId = item.receipt_id
          ? getActivationDocIdForReceipt(item.receipt_id)
          : `legacy_${item.id}`;
        await setDoc(
          doc(db, 'premium_activations', docId),
          buildPremiumActivationFirestorePayload(
            {
              userId: item.user_id,
              userLabel: item.user_name || item.user_label || item.user_email || item.user_id,
              origin: updates.origin,
              daysGranted: item.days_granted,
              newPremiumUntil: item.new_premium_until,
              amount: safeAmount,
              plan: item.plan,
              receiptId: item.receipt_id,
              grantedBy: user.id,
              grantedByEmail: item.granted_by_email || user.email || user.id,
              note: cleanNote ?? undefined,
              activatedAt: item.displayDate,
            },
            { createdAt: nowTs, updatedAt: nowTs },
          ),
        );
      } else {
        await updateDoc(doc(db, 'premium_activations', item.id), {
          origin: updates.origin,
          amount: safeAmount,
          note: cleanNote,
          updatedAt: nowTs,
        });
      }

      const prevLabel = ACTIVATION_ORIGIN_META[item.displayOrigin].label;
      const nextLabel = ACTIVATION_ORIGIN_META[updates.origin].label;
      const amountSuffix =
        updates.origin === 'payment' && safeAmount !== null
          ? ` (${formatCurrencyBRL(safeAmount)})`
          : '';
      const noteSuffix = cleanNote ? ` • Obs.: ${cleanNote}` : '';
      const details = `Origem alterada de "${prevLabel}" para "${nextLabel}"${amountSuffix}${noteSuffix}. Vencimento Premium inalterado.`;

      await recordAdminAuditLog({
        action: 'premium_origin_updated',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: item.user_id,
        targetLabel: item.user_name || item.user_label || item.user_email || item.user_id,
        details,
      });

      setSuccessMsg('Origem da ativação atualizada com sucesso. O vencimento do usuário não foi alterado.');
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.WRITE, `premium_activations/${item.id}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao atualizar origem da ativação.');
      }
    } finally {
      setIsUpdatingActivation(false);
    }
  };

  const handleSetExactPremiumDate = async (userId: string, dateInput: string) => {
    const iso = buildExactPremiumUntilIso(dateInput);
    if (!iso) {
      setErrorMsg('Data de vencimento inválida.');
      return;
    }
    const isFuture = new Date(iso).getTime() > Date.now();
    setIsUpdatingUser(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await updateDoc(doc(db, 'profiles', userId), {
        premium_until: iso,
        premium_status: isFuture ? 'active' : 'none',
        updatedAt: serverTimestamp(),
      });
      const formattedDate = new Date(iso).toLocaleDateString('pt-BR');
      const targetUser = adminUsers.find((u) => u.id === userId);
      await recordAdminAuditLog({
        action: 'premium_date_set',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: userId,
        targetLabel: targetUser?.nome || targetUser?.email || userId,
        details: `Vencimento Premium definido para ${formattedDate}.`,
      });
      setSuccessMsg(`Vencimento Premium definido para ${formattedDate}.`);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao definir data de vencimento.');
      }
    } finally {
      setIsUpdatingUser(false);
    }
  };

  const handleRemovePremium = async (userId: string) => {
    const targetUser = adminUsers.find((u) => u.id === userId) || selectedUser;
    setIsUpdatingUser(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await updateDoc(doc(db, 'profiles', userId), {
        premium_until: targetUser?.referred_by ? REVOKED_PREMIUM_SENTINEL : null,
        premium_status: 'none',
        updatedAt: serverTimestamp(),
      });
      await recordAdminAuditLog({
        action: 'premium_removed',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: userId,
        targetLabel: targetUser?.nome || targetUser?.email || userId,
        details: 'Assinatura Premium removida manualmente.',
      });
      setSuccessMsg('Assinatura Premium removida.');
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao remover Premium.');
      }
    } finally {
      setIsUpdatingUser(false);
    }
  };

  const handleToggleAdminRole = (targetUser: User) => {
    const guard = canManageAdminRole(user, targetUser);
    if (!guard.allowed) {
      setErrorMsg(guard.reason || 'Ação não permitida.');
      return;
    }

    const promoting = targetUser.role !== 'admin';
    requestConfirm(
      promoting ? 'Promover a Administrador' : 'Remover Permissão de Admin',
      promoting
        ? `Tem certeza que deseja conceder acesso total de administrador para ${targetUser.nome || targetUser.email}?`
        : `Tem certeza que deseja remover o acesso de administrador de ${targetUser.nome || targetUser.email}?`,
      async () => {
        setIsUpdatingUser(true);
        setErrorMsg('');
        setSuccessMsg('');
        try {
          const nowTs = serverTimestamp();
          const adminRef = doc(db, 'admins', targetUser.id);
          const profileRef = doc(db, 'profiles', targetUser.id);
          const batch = writeBatch(db);

          batch.update(profileRef, {
            role: promoting ? 'admin' : 'user',
            updatedAt: nowTs,
          });

          if (promoting) {
            batch.set(adminRef, {
              user_id: targetUser.id,
              email: truncateString(targetUser.email, 255),
              createdAt: nowTs,
            });
          } else {
            const existingAdminSnap = await getDoc(adminRef);
            if (existingAdminSnap.exists()) {
              batch.delete(adminRef);
            }
          }

          await batch.commit();
          const roleMsg = promoting
            ? `${targetUser.nome || targetUser.email} promovido a administrador.`
            : `Permissão de administrador removida de ${targetUser.nome || targetUser.email}.`;
          await recordAdminAuditLog({
            action: promoting ? 'admin_promoted' : 'admin_demoted',
            actorId: user.id,
            actorEmail: user.email || user.id,
            targetUserId: targetUser.id,
            targetLabel: targetUser.nome || targetUser.email,
            details: roleMsg,
          });
          setSuccessMsg(
            promoting
              ? `${targetUser.nome || targetUser.email} agora é administrador.`
              : `Permissão de administrador removida de ${targetUser.nome || targetUser.email}.`,
          );
          await fetchAdminData();
        } catch (error: any) {
          try {
            handleFirestoreError(error, OperationType.UPDATE, `admins/${targetUser.id}`);
          } catch (handledErr: any) {
            setErrorMsg(handledErr.message || 'Erro ao atualizar permissão de administrador.');
          }
        } finally {
          setIsUpdatingUser(false);
          setConfirmModalOpen(false);
        }
      },
    );
  };

  const toggleUserStatus = async (userId: string, currentStatus: string) => {
    setIsUpdatingUser(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const newStatus = currentStatus === 'blocked' ? 'active' : 'blocked';
      await updateDoc(doc(db, 'profiles', userId), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });

      const targetUser = adminUsers.find((u) => u.id === userId);
      await recordAdminAuditLog({
        action: newStatus === 'blocked' ? 'user_blocked' : 'user_unblocked',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: userId,
        targetLabel: targetUser?.nome || targetUser?.email || userId,
        details: newStatus === 'blocked' ? 'Conta bloqueada pelo administrador.' : 'Conta desbloqueada pelo administrador.',
      });
      setSuccessMsg(newStatus === 'blocked' ? 'Conta bloqueada com sucesso.' : 'Conta desbloqueada com sucesso.');
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao atualizar status do usuário.');
      }
    } finally {
      setIsUpdatingUser(false);
    }
  };

  const deleteUser = (userId: string) => {
    const targetUser = adminUsers.find((u) => u.id === userId) || selectedUser;
    if (!targetUser) {
      setErrorMsg('Usuário não encontrado para exclusão.');
      return;
    }

    const roleGuard = canManageAdminRole(user, targetUser);
    if (!roleGuard.allowed) {
      setErrorMsg(roleGuard.reason || 'Ação não permitida para este usuário.');
      return;
    }

    requestConfirm(
      'Confirmar Exclusão',
      `Tem certeza que deseja excluir ${targetUser.nome || targetUser.email || 'este usuário'}?\n\nTodos os dados do usuário no aplicativo (lançamentos, veículos, turnos, categorias, indicações, comprovantes e chamados) serão apagados permanentemente.\n\nObs.: Para impedir que a pessoa volte a acessar usando a mesma conta Google, use "Bloquear Conta".`,
      async () => {
        setIsUpdatingUser(true);
        setErrorMsg('');
        setSuccessMsg('');
        try {
          const result = await deleteUserAndData({
            db,
            actorId: user.id,
            userId,
            targetEmail: targetUser.email,
            targetReferralCode: targetUser.referral_code,
          });

          setAdminUsers((prev) => prev.filter((u) => u.id !== userId));
          setSelectedUser(null);
          setIsDetailsModalOpen(false);
          setConfirmModalOpen(false);

          await recordAdminAuditLog({
            action: 'user_deleted',
            actorId: user.id,
            actorEmail: user.email || user.id,
            targetUserId: userId,
            targetLabel: targetUser.nome || targetUser.email || userId,
            details: `Conta excluída (${targetUser.email || userId}; ${result.deletedChildDocs} registros vinculados removidos).`,
          });
          setSuccessMsg('Usuário e dados vinculados excluídos com sucesso!');
          await fetchAdminData();
        } catch (error: any) {
          try {
            handleFirestoreError(error, OperationType.DELETE, `profiles/${userId}`);
          } catch (handledErr: any) {
            setErrorMsg(handledErr.message || 'Erro ao excluir usuário.');
          }
        } finally {
          setIsUpdatingUser(false);
          setConfirmModalOpen(false);
        }
      },
    );
  };

  const handleApprovePayment = async (userId: string, plan: string, receiptId?: string) => {
    const targetUser = adminUsers.find((u) => u.id === userId);
    const targetReceiptId = receiptId || targetUser?.payment_receipt_id;
    setProcessingReceiptId(targetReceiptId || userId);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const days = plan === 'yearly' ? 365 : 30;
      const nextUntil = calculateExtendedPremiumUntil(getEffectivePremiumUntil(targetUser), days);
      const nowTs = serverTimestamp();

      const batch = writeBatch(db);
      if (targetUser) {
        batch.update(doc(db, 'profiles', userId), {
          premium_until: nextUntil,
          premium_status: 'active',
          was_premium_before_renewal: false,
          updatedAt: nowTs,
        });
      }

      if (targetReceiptId) {
        batch.update(doc(db, 'payment_receipts', targetReceiptId), {
          status: 'approved',
          rejection_reason: null,
          reviewed_by: truncateString(user.email || user.id, 128),
          reviewed_at: nowTs,
          updatedAt: nowTs,
        });
      }

      const planLabel = plan === 'yearly' ? 'Anual' : 'Mensal';
      const planValue = plan === 'yearly' ? appSettings.yearly_price : appSettings.monthly_price;
      const activationRef = targetReceiptId
        ? doc(db, 'premium_activations', getActivationDocIdForReceipt(targetReceiptId))
        : doc(collection(db, 'premium_activations'));
      batch.set(
        activationRef,
        buildPremiumActivationFirestorePayload(
          {
            userId,
            userLabel: targetUser?.nome || targetUser?.email || userId,
            origin: 'payment',
            daysGranted: days,
            newPremiumUntil: nextUntil,
            amount: planValue,
            plan: plan === 'yearly' ? 'yearly' : 'monthly',
            receiptId: targetReceiptId || undefined,
            grantedBy: user.id,
            grantedByEmail: user.email || user.id,
            activatedAt: new Date().toISOString(),
          },
          { createdAt: nowTs, updatedAt: nowTs },
        ),
      );

      await batch.commit();
      await recordAdminAuditLog({
        action: 'payment_approved',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: userId,
        targetLabel: targetUser?.nome || targetUser?.email || userId,
        details: `Pagamento ${planLabel} (${formatCurrencyBRL(planValue)}) aprovado. Premium até ${new Date(nextUntil).toLocaleDateString('pt-BR')}.`,
      });
      setSuccessMsg('Pagamento aprovado com sucesso!');
      setIsDetailsModalOpen(false);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao aprovar pagamento.');
      }
    } finally {
      setProcessingReceiptId(null);
    }
  };

  const handleRequestRejectFromUser = (userId: string) => {
    const targetUser = adminUsers.find((u) => u.id === userId);
    setRejectTarget({
      userId,
      receiptId: targetUser?.payment_receipt_id,
      userName: targetUser?.nome,
      userEmail: targetUser?.email,
      plan: targetUser?.premium_plan,
    });
  };

  const handleConfirmRejectPayment = async (rawReason: string) => {
    if (!rejectTarget || isRejectingPayment) return;
    const { userId, receiptId } = rejectTarget;
    const targetUser = adminUsers.find((u) => u.id === userId);
    const targetReceiptId = receiptId || targetUser?.payment_receipt_id;
    const trimmedReason = truncateString(rawReason, MAX_REJECTION_REASON_LENGTH);

    setIsRejectingPayment(true);
    setProcessingReceiptId(targetReceiptId || userId);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const rejectedEffectiveUntil = getEffectivePremiumUntil(targetUser);
      const stillHasActivePremium =
        targetUser?.was_premium_before_renewal &&
        rejectedEffectiveUntil &&
        new Date(rejectedEffectiveUntil) > new Date();
      const revertedStatus = stillHasActivePremium ? 'active' : 'none';
      const nowTs = serverTimestamp();

      const batch = writeBatch(db);
      const shouldUpdateProfile =
        Boolean(targetUser) &&
        (!targetReceiptId ||
          targetUser.payment_receipt_id === targetReceiptId ||
          targetUser.premium_status === 'pending');

      if (shouldUpdateProfile) {
        batch.update(doc(db, 'profiles', userId), {
          premium_status: revertedStatus,
          was_premium_before_renewal: false,
          updatedAt: nowTs,
        });
      }

      if (targetReceiptId) {
        batch.update(doc(db, 'payment_receipts', targetReceiptId), {
          status: 'rejected',
          rejection_reason: trimmedReason || null,
          reviewed_by: truncateString(user.email || user.id, 128),
          reviewed_at: nowTs,
          updatedAt: nowTs,
        });
      }

      await batch.commit();

      const rejectedPlanLabel = rejectTarget.plan === 'yearly' ? 'Anual' : 'Mensal';
      await recordAdminAuditLog({
        action: 'payment_rejected',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetUserId: userId,
        targetLabel: rejectTarget.userName || targetUser?.nome || rejectTarget.userEmail || targetUser?.email || userId,
        details: trimmedReason
          ? `Pagamento ${rejectedPlanLabel} rejeitado. Motivo: ${trimmedReason}`
          : `Pagamento ${rejectedPlanLabel} rejeitado sem motivo informado.`,
      });
      setSuccessMsg('Pagamento rejeitado com sucesso.');
      setRejectTarget(null);
      setIsDetailsModalOpen(false);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `payment_receipts/${targetReceiptId || userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao rejeitar pagamento.');
      }
    } finally {
      setIsRejectingPayment(false);
      setProcessingReceiptId(null);
    }
  };

  const handleReleaseReferralBonus = (referral: EnrichedReferral) => {
    const normalizedCode = referral.referrer_code?.trim().toUpperCase();
    const referrer =
      adminUsers.find((u) => u.id === referral.referrer_id) ||
      (normalizedCode
        ? adminUsers.find((u) => (u.referral_code || '').trim().toUpperCase() === normalizedCode)
        : undefined);
    if (!referrer) {
      setErrorMsg('Perfil do indicador não encontrado para liberar o bônus.');
      return;
    }

    const warnings: string[] = [];
    if (referral.effective_lancamentos_count < REFERRAL_GOAL_LANCAMENTOS) {
      warnings.push(
        `O indicado ainda possui ${referral.effective_lancamentos_count}/${REFERRAL_GOAL_LANCAMENTOS} lançamentos (liberação antecipada).`,
      );
    }
    if (referral.flags.length > 0) {
      warnings.push(`Atenção: ${referral.flags.map((f) => f.label).join(', ')}.`);
    }

    const bonusDays = appSettings.referral_bonus_days;
    const message = [
      `Conceder +${bonusDays} dias Premium para ${referral.referrer_name} (${referral.referrer_email}) pela indicação de ${referral.referred_display_name}?`,
      ...warnings,
    ].join('\n\n');

    requestConfirm('Liberar Bônus de Indicação', message, async () => {
      setProcessingReferralId(referral.id);
      setErrorMsg('');
      setSuccessMsg('');
      try {
        const nowTs = serverTimestamp();
        const nextUntil = calculateExtendedPremiumUntil(getEffectivePremiumUntil(referrer), bonusDays);
        const batch = writeBatch(db);
        batch.update(doc(db, 'referrals', referral.id), {
          referrer_id: referrer.id,
          rewarded: true,
          bonus_requested: false,
          updatedAt: nowTs,
        });
        batch.update(doc(db, 'profiles', referrer.id), {
          premium_until: nextUntil,
          premium_status: 'active',
          last_rewarded_referral_id: referral.id,
          updatedAt: nowTs,
        });
        const activationRef = doc(collection(db, 'premium_activations'));
        batch.set(
          activationRef,
          buildPremiumActivationFirestorePayload(
            {
              userId: referrer.id,
              userLabel: referral.referrer_name || referral.referrer_email || referrer.id,
              origin: 'referral',
              daysGranted: bonusDays,
              newPremiumUntil: nextUntil,
              amount: null,
              plan: 'custom',
              referralId: referral.id,
              grantedBy: user.id,
              grantedByEmail: user.email || user.id,
              note: `Bônus pela indicação de ${referral.referred_display_name}`,
              activatedAt: new Date().toISOString(),
            },
            { createdAt: nowTs, updatedAt: nowTs },
          ),
        );
        await batch.commit();

        const releaseMsg = `Bônus de +${bonusDays} dias liberado para ${referral.referrer_name} pela indicação de ${referral.referred_display_name} (válido até ${new Date(nextUntil).toLocaleDateString('pt-BR')}).`;
        await recordAdminAuditLog({
          action: 'referral_bonus_released',
          actorId: user.id,
          actorEmail: user.email || user.id,
          targetUserId: referrer.id,
          targetLabel: referral.referrer_name || referral.referrer_email,
          details: releaseMsg,
        });
        setSuccessMsg(releaseMsg);
        await fetchAdminData();
      } catch (error: any) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, `referrals/${referral.id}`);
        } catch (handledErr: any) {
          setErrorMsg(handledErr.message || 'Erro ao liberar bônus de indicação.');
        }
      } finally {
        setProcessingReferralId(null);
        setConfirmModalOpen(false);
      }
    });
  };

  const handleSaveAppSettings = async (next: AppSettings, kind: 'banner' | 'pricing') => {
    setSavingSettings(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const bonusDays = Math.trunc(next.referral_bonus_days);
      const referredBonusDays = Math.trunc(next.referred_bonus_days ?? 15);
      const payload = {
        monthly_price: next.monthly_price,
        yearly_price: next.yearly_price,
        pix_key: next.pix_key,
        pix_key_label: next.pix_key_label ? next.pix_key_label : null,
        referral_bonus_days: bonusDays,
        referred_bonus_days: referredBonusDays,
        banner_enabled: Boolean(next.banner_enabled),
        banner_title: next.banner_title ? next.banner_title : null,
        banner_message: next.banner_message ? next.banner_message : null,
        banner_image_url: next.banner_image_url ? next.banner_image_url : null,
        banner_link_url: next.banner_link_url ? next.banner_link_url : null,
        banner_as_modal: Boolean(next.banner_as_modal),
        banner_audience: next.banner_audience,
        banner_tone: next.banner_tone,
        banner_updated_at: next.banner_updated_at ? next.banner_updated_at : null,
        updated_by: truncateString(user.email || user.id, 128),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'app_settings', APP_SETTINGS_DOC_ID), payload);

      const audienceLabel =
        next.banner_audience === 'free'
          ? 'Gratuito'
          : next.banner_audience === 'premium'
            ? 'Premium'
            : 'Todos';

      await recordAdminAuditLog({
        action: kind === 'banner' ? 'banner_updated' : 'settings_updated',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetLabel: kind === 'banner' ? 'Banner do App' : 'Configurações Globais',
        details:
          kind === 'banner'
            ? next.banner_enabled
              ? `${next.banner_as_modal ? 'Janela modal' : 'Banner'} ativado (${audienceLabel}): ${next.banner_title || next.banner_message || (next.banner_image_url ? 'Banner com imagem' : 'Sem título')}`
              : 'Banner de aviso desativado.'
            : `Mensal: ${formatCurrencyBRL(next.monthly_price)} | Anual: ${formatCurrencyBRL(next.yearly_price)} | Bônus quem indica: ${bonusDays}d | Bônus indicado: ${referredBonusDays}d | PIX: ${next.pix_key}`,
      });

      setSuccessMsg(
        kind === 'banner'
          ? 'Banner de aviso atualizado com sucesso!'
          : 'Configurações globais salvas e aplicadas com sucesso!',
      );
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.WRITE, `app_settings/${APP_SETTINGS_DOC_ID}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao salvar configurações.');
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveLegalSettings = async (next: { privacy_text: string; terms_text: string }) => {
    setSavingLegal(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nowIso = new Date().toISOString();
      const nextVersion = Math.max(1, Math.trunc(legalSettings.version || 0) + 1);
      await setDoc(doc(db, 'app_settings', LEGAL_SETTINGS_DOC_ID), {
        privacy_text: next.privacy_text,
        terms_text: next.terms_text,
        privacy_updated_at: nowIso,
        terms_updated_at: nowIso,
        version: nextVersion,
        updatedAt: serverTimestamp(),
      });

      saveLegalSettingsToCache({
        privacy_text: next.privacy_text,
        terms_text: next.terms_text,
        privacy_updated_at: nowIso,
        terms_updated_at: nowIso,
        version: nextVersion,
        updated_at: nowIso,
      });

      await recordAdminAuditLog({
        action: 'legal_updated',
        actorId: user.id,
        actorEmail: user.email || user.id,
        targetLabel: 'Textos Legais',
        details: `Política de Privacidade e Termos de Uso atualizados (Versão ${nextVersion}).`,
      });

      setSuccessMsg(`Textos legais salvos com sucesso (Versão ${nextVersion})!`);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.WRITE, `app_settings/${LEGAL_SETTINGS_DOC_ID}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao salvar textos legais.');
      }
    } finally {
      setSavingLegal(false);
    }
  };

  const [activeAdminTab, setActiveAdminTab] = useState<'users' | 'payments' | 'activations' | 'engagement' | 'referrals' | 'tickets' | 'settings'>('users');
  const displayActivations = useMemo(
    () =>
      mergeLegacyReceiptsWithActivations(
        premiumActivations,
        paymentReceipts,
        adminUsers,
        { monthly: appSettings.monthly_price, yearly: appSettings.yearly_price },
      ),
    [premiumActivations, paymentReceipts, adminUsers, appSettings.monthly_price, appSettings.yearly_price],
  );
  const unclassifiedActivationsCount = displayActivations.filter(
    (a) => a.displayOrigin === 'unclassified',
  ).length;
  const pendingReceiptsCount = paymentReceipts.filter((r) => r.status === 'pending').length;
  const eligibleReferralsCount = referrals.filter((r) => {
    if (r.rewarded) return false;
    const owner = adminUsers.find((u) => u.id === r.referred_id);
    return Math.max(r.lancamentos_count, Number(owner?.lancamentos_count ?? 0)) >= REFERRAL_GOAL_LANCAMENTOS;
  }).length;

  const userQuickCounts = computeUserQuickCounts(adminUsers);
  const filteredUsers = filterAndSortAdminUsers(adminUsers, {
    search: searchQuery,
    dateFilter,
    planFilter,
    sortBy,
  });

  if (user.role !== 'admin') {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-4">
        <div className="p-4 bg-red-50 dark:bg-red-900/20 rounded-full mb-4">
          <Shield className="h-12 w-12 text-red-500" />
        </div>
        <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">Acesso Negado</h2>
        <p className="text-gray-600 dark:text-gray-400 max-w-md">
          Esta área é restrita apenas para administradores do sistema.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          {onBack && (
            <Button variant="ghost" onClick={onBack} className="mb-4 text-gray-500 hover:text-gray-900 border border-gray-200">
              Voltar ao Menu
            </Button>
          )}
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Shield className="h-6 w-6 text-blue-600" />
            Painel Administrativo
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">Gerencie usuários e visualize métricas globais do sistema.</p>
        </div>
        <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Pesquisar e-mail..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 w-64"
              />
            </div>
            <Button onClick={fetchAdminData} disabled={loading} variant="outline" className="flex items-center gap-2">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Atualizar
            </Button>
          </div>
      </div>

      {(errorMsg || successMsg) && (
        <div className={`p-4 rounded-xl border animate-in fade-in slide-in-from-top-2 duration-200 ${
          errorMsg 
            ? 'bg-red-50 border-red-100 text-red-600 dark:bg-red-900/20 dark:border-red-800/50 dark:text-red-400' 
            : 'bg-emerald-50 border-emerald-100 text-emerald-600 dark:bg-emerald-900/20 dark:border-emerald-800/50 dark:text-emerald-400'
        }`}>
          <p className="text-sm font-medium whitespace-pre-wrap">{errorMsg || successMsg}</p>
        </div>
      )}

      {referralCleanupNotice && (
        <div
          role="status"
          className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-start justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-200 ${
            referralCleanupNotice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800/50 dark:text-red-300'
              : referralCleanupNotice.auditSaved
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-900/20 dark:border-emerald-800/50 dark:text-emerald-300'
                : 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-900/20 dark:border-amber-800/50 dark:text-amber-300'
          }`}
        >
          <div className="space-y-1 min-w-0">
            <p className="text-sm font-semibold whitespace-pre-wrap break-words">
              {referralCleanupNotice.message}
            </p>
            <p className="text-xs opacity-90 tabular-nums">
              Verificado em {referralCleanupNotice.checkedAt}
              {referralCleanupNotice.auditSaved
                ? ' — registrado no Histórico de Ações Administrativas (aba Configurações).'
                : ' — atenção: não foi possível gravar o registro no Histórico de Ações Administrativas.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setActiveAdminTab('settings')}
              className="h-8 text-xs bg-white/70 dark:bg-gray-900/50 border-current/20"
            >
              Ver histórico
            </Button>
            <button
              type="button"
              onClick={() => setReferralCleanupNotice(null)}
              aria-label="Fechar aviso de verificação"
              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Admin Tabs */}
      <div className="flex gap-4 border-b border-gray-200 dark:border-gray-800 overflow-x-auto">
        <button
          onClick={() => setActiveAdminTab('users')}
          className={`pb-2 px-1 font-medium text-sm transition-colors ${
            activeAdminTab === 'users'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Usuários
        </button>
        <button
          onClick={() => setActiveAdminTab('payments')}
          className={`pb-2 px-1 font-medium text-sm transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeAdminTab === 'payments'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Pagamentos
          {pendingReceiptsCount > 0 && (
            <span className="bg-amber-500 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums">
              {pendingReceiptsCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveAdminTab('activations')}
          className={`pb-2 px-1 font-medium text-sm transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeAdminTab === 'activations'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Ativações
          {unclassifiedActivationsCount > 0 && (
            <span className="bg-amber-500 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums">
              {unclassifiedActivationsCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveAdminTab('engagement')}
          className={`pb-2 px-1 font-medium text-sm transition-colors whitespace-nowrap ${
            activeAdminTab === 'engagement'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Crescimento
        </button>
        <button
          onClick={() => setActiveAdminTab('referrals')}
          className={`pb-2 px-1 font-medium text-sm transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeAdminTab === 'referrals'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Indicações
          {eligibleReferralsCount > 0 && (
            <span className="bg-emerald-600 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums">
              {eligibleReferralsCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveAdminTab('tickets')}
          className={`pb-2 px-1 font-medium text-sm transition-colors flex items-center gap-2 ${
            activeAdminTab === 'tickets'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Chamados
          {supportTickets.filter(t => t.status === 'open').length > 0 && (
            <span className="bg-red-500 text-white text-[10px] px-1.5 py-0.5 rounded-full">
              {supportTickets.filter(t => t.status === 'open').length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveAdminTab('settings')}
          className={`pb-2 px-1 font-medium text-sm transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeAdminTab === 'settings'
              ? 'border-b-2 border-blue-600 text-blue-600 dark:border-blue-400'
              : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'
          }`}
        >
          Configurações
          {appSettings.banner_enabled && (
            <span
              title="Banner de aviso ativo"
              className="h-2 w-2 rounded-full bg-emerald-500"
            />
          )}
        </button>
      </div>

      {activeAdminTab === 'users' ? (
        <>
          {/* Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
              <CardContent className="p-6">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-2xl">
                    <Users className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 uppercase font-bold tracking-wider mb-1">Total Usuários</p>
                    <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{adminMetrics?.totalUsers || 0}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
              <CardContent className="p-6">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-amber-50 dark:bg-amber-900/20 rounded-2xl">
                    <Star className="h-6 w-6 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div>
                    <p className="text-xs text-amber-600 dark:text-amber-400 uppercase font-bold tracking-wider mb-1">Usuários Premium</p>
                    <p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{adminMetrics?.premiumUsers || 0}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
              <CardContent className="p-6">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-2xl">
                    <Database className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div>
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 uppercase font-bold tracking-wider mb-1">Total Lançamentos</p>
                    <p
                      data-testid="admin-total-lancamentos"
                      className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums"
                    >
                      {adminMetrics?.totalLancamentosUnavailable
                        ? '—'
                        : Number(adminMetrics?.totalLancamentos || 0).toLocaleString('pt-BR')}
                    </p>
                    <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">
                      {adminMetrics?.totalLancamentosUnavailable
                        ? 'Contagem indisponível no momento'
                        : 'Contagem real do banco'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {(platformTotals.profilesTruncated ||
            platformTotals.vehiclesTruncated ||
            platformTotals.shiftsTruncated ||
            platformTotals.perUserCountsPartialError) && (
            <div
              role="status"
              data-testid="admin-limit-notice"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200 space-y-1"
            >
              {platformTotals.profilesTruncated && (
                <p>
                  Aviso: parte dos perfis atingiu o limite técnico de leitura (5.000 carregados
                  {platformTotals.totalProfilesOnServer != null
                    ? ` de ${platformTotals.totalProfilesOnServer.toLocaleString('pt-BR')}`
                    : ''}
                  ).
                </p>
              )}
              {platformTotals.vehiclesTruncated && (
                <p>
                  Aviso: detalhamento de veículos por conta limitado aos primeiros 1.000 registros; o total exibido usa contagem real do banco.
                </p>
              )}
              {platformTotals.shiftsTruncated && (
                <p>
                  Aviso: detalhamento de turnos abertos limitado aos primeiros 2.000 registros; o total exibido usa contagem real do banco.
                </p>
              )}
              {platformTotals.perUserCountsPartialError && (
                <p>
                  Aviso: não foi possível consultar a contagem de lançamentos de uma ou mais contas. Clique em Atualizar para tentar novamente.
                </p>
              )}
            </div>
          )}

          <AdminRankings
            users={adminUsers}
            totalLancamentos={platformTotals.totalLancamentos}
            onSelectUser={openUserDetails}
          />

          {/* Users List */}
          <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
            <CardHeader className="border-b border-gray-50 dark:border-gray-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-lg font-bold">Gerenciar Usuários</CardTitle>
                  <span className="text-xs font-medium text-gray-400 tabular-nums">
                    ({filteredUsers.length})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={filteredUsers.length === 0}
                    onClick={() => downloadUsersExcel(filteredUsers)}
                    className="h-8 px-2.5 text-xs gap-1.5"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                    Excel
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={filteredUsers.length === 0}
                    onClick={() => downloadUsersCsv(filteredUsers)}
                    className="h-8 px-2.5 text-xs gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowFilters(!showFilters)}
                    className={`h-8 flex items-center gap-1.5 rounded-xl transition-all ${showFilters ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400' : 'text-gray-500'}`}
                  >
                    <Filter className="h-3.5 w-3.5" />
                    <span className="text-xs font-bold uppercase tracking-wider">
                      {showFilters ? 'Ocultar' : 'Filtros'}
                    </span>
                    {(dateFilter !== 'all' || planFilter !== 'all') && !showFilters && (
                      <span className="h-2 w-2 rounded-full bg-blue-500" />
                    )}
                  </Button>
                </div>
              </div>

              {/* Quick Filter Bar + Sort Selector */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { value: 'all', label: 'Todos', count: userQuickCounts.all, tone: 'neutral' },
                    { value: 'expiringSoon', label: 'Vencendo em 7d', count: userQuickCounts.expiringSoon, tone: 'amber' },
                    { value: 'recentlyExpired', label: 'Vencidas (30d)', count: userQuickCounts.recentlyExpired, tone: 'rose' },
                    { value: 'blocked', label: 'Bloqueadas', count: userQuickCounts.blocked, tone: 'red' },
                    { value: 'admins', label: 'Admins', count: userQuickCounts.admins, tone: 'blue' },
                  ] as const).map((chip) => {
                    const active = planFilter === chip.value;
                    const highlightClass =
                      !active && chip.count > 0 && chip.tone === 'amber'
                        ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-900/20 dark:text-amber-300'
                        : !active && chip.count > 0 && (chip.tone === 'rose' || chip.tone === 'red')
                          ? 'bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-300'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700';
                    return (
                      <button
                        key={chip.value}
                        type="button"
                        onClick={() => setPlanFilter(chip.value)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                          active ? 'bg-blue-600 text-white' : highlightClass
                        }`}
                      >
                        <span>{chip.label}</span>
                        <span
                          className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-black/5 dark:bg-white/10'
                          }`}
                        >
                          {chip.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="w-full lg:w-60 shrink-0">
                  <CustomSelect
                    value={sortBy}
                    onChange={(val) => setSortBy(val as UserSortBy)}
                    options={[
                      { value: 'newest', label: 'Cadastro mais recente' },
                      { value: 'expiringAsc', label: 'Vencimento mais próximo' },
                      { value: 'mostLancamentos', label: 'Mais lançamentos' },
                      { value: 'highestVolume', label: 'Maior volume movimentado' },
                    ]}
                  />
                </div>
              </div>

              <AnimatePresence>
                {showFilters && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.25, ease: 'easeInOut' }}
                    className="overflow-visible"
                  >
                    <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-4 pb-32 -mb-32">
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold uppercase tracking-widest text-blue-600 dark:text-blue-400 ml-1">
                          Data de Criação
                        </label>
                        <CustomSelect
                          value={dateFilter}
                          onChange={(val) => setDateFilter(val as UserDateFilter)}
                          options={[
                            { value: 'all', label: 'Todos os períodos' },
                            { value: '7days', label: 'Últimos 7 dias' },
                            { value: 'month', label: 'Este mês' },
                            { value: '90days', label: 'Últimos 90 dias' },
                          ]}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold uppercase tracking-widest text-blue-600 dark:text-blue-400 ml-1">
                          Plano e Status
                        </label>
                        <CustomSelect
                          value={planFilter}
                          onChange={(val) => setPlanFilter(val as UserPlanStatusFilter)}
                          options={[
                            { value: 'all', label: 'Todos os usuários' },
                            { value: 'free', label: 'Plano Grátis' },
                            { value: 'premium', label: 'Plano Premium ativo' },
                            { value: 'expiringSoon', label: 'Vencendo nos próximos 7 dias' },
                            { value: 'recentlyExpired', label: 'Vencidas recentemente (30 dias)' },
                            { value: 'blocked', label: 'Contas bloqueadas' },
                            { value: 'admins', label: 'Administradores' },
                          ]}
                        />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </CardHeader>
            <CardContent className="p-0">
              {filteredUsers.length === 0 ? (
                <div className="text-center py-12 px-4 text-gray-500 dark:text-gray-400 space-y-3">
                  <p className="text-sm font-medium">Nenhum usuário encontrado para os filtros selecionados.</p>
                  {(searchQuery || dateFilter !== 'all' || planFilter !== 'all') && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSearchQuery('');
                        setDateFilter('all');
                        setPlanFilter('all');
                      }}
                    >
                      Limpar filtros
                    </Button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="text-gray-500 dark:text-gray-400 bg-gray-50/50 dark:bg-gray-800/30 text-xs uppercase tracking-wider">
                        <th className="px-6 py-3.5 font-semibold">Usuário</th>
                        <th className="px-4 py-3.5 font-semibold">Role</th>
                        <th className="px-4 py-3.5 font-semibold">Status</th>
                        <th className="px-4 py-3.5 font-semibold">Plano</th>
                        <th className="px-4 py-3.5 font-semibold text-right">Lançamentos</th>
                        <th className="px-6 py-3.5 font-semibold">Criado em</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                      {filteredUsers.map((u) => {
                        const isUserPremium = isUserPremiumActive(u);
                        const expiringSoon = isUserExpiringSoon(u);
                        const recentlyExpired = isUserRecentlyExpired(u);
                        const effectiveUntil = getEffectivePremiumUntil(u);
                        const daysLeft = getDaysRemaining(effectiveUntil);
                        const isBlocked = u.status === 'blocked';
                        return (
                          <tr
                            key={u.id}
                            className="group hover:bg-gray-50/70 dark:hover:bg-gray-800/30 transition-colors cursor-pointer"
                            onClick={() => openUserDetails(u)}
                          >
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <div className="h-10 w-10 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center overflow-hidden border border-gray-200 dark:border-gray-700 shrink-0">
                                  {u.foto_url ? (
                                    <img src={u.foto_url} alt="" className="h-full w-full object-cover" />
                                  ) : (
                                    <UserIcon className="h-5 w-5 text-gray-400" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-bold text-gray-900 dark:text-gray-100 truncate max-w-[200px]">
                                    {u.nome || 'Sem nome'}
                                  </p>
                                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[200px]">
                                    {u.email}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-4">
                              <span
                                className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                  u.role === 'admin'
                                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                                    : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                                }`}
                              >
                                {u.role}
                              </span>
                            </td>
                            <td className="px-4 py-4">
                              <span
                                className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                  isBlocked
                                    ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                    : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                                }`}
                              >
                                {isBlocked ? 'Bloqueado' : 'Ativo'}
                              </span>
                            </td>
                            <td className="px-4 py-4">
                              <div className="flex flex-col items-start gap-1">
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                    u.premium_status === 'pending'
                                      ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                                      : isUserPremium
                                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                        : recentlyExpired
                                          ? 'bg-red-50 text-red-700 dark:bg-red-900/25 dark:text-red-300'
                                          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                                  }`}
                                >
                                  {u.premium_status === 'pending'
                                    ? 'Pendente'
                                    : isUserPremium
                                      ? 'Premium'
                                      : recentlyExpired
                                        ? 'Vencido'
                                        : 'Grátis'}
                                </span>
                                {isUserPremium && effectiveUntil && (
                                  <p
                                    className={`text-[10px] tabular-nums ${
                                      expiringSoon
                                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                        : 'text-gray-400'
                                    }`}
                                  >
                                    Até {new Date(effectiveUntil).toLocaleDateString('pt-BR')}
                                    {expiringSoon && daysLeft !== null ? ` (${daysLeft}d)` : ''}
                                  </p>
                                )}
                                {recentlyExpired && effectiveUntil && (
                                  <p className="text-[10px] text-red-500 dark:text-red-400 tabular-nums">
                                    Venceu {new Date(effectiveUntil).toLocaleDateString('pt-BR')}
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-4 text-right tabular-nums">
                              <p className="font-semibold text-gray-900 dark:text-gray-100">
                                {u.lancamentos_count ?? 0}
                              </p>
                              <p className="text-[10px] text-gray-400">
                                {formatCurrencyBRL(u.total_movimentado ?? 0)}
                              </p>
                            </td>
                            <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs tabular-nums whitespace-nowrap">
                              {u.created_at ? new Date(u.created_at).toLocaleDateString('pt-BR') : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : activeAdminTab === 'payments' ? (
        <AdminPaymentsTab
          receipts={paymentReceipts}
          activations={displayActivations}
          users={adminUsers}
          totalUsers={adminMetrics?.totalUsers || 0}
          activePremiumUsers={adminMetrics?.premiumUsers || 0}
          processingReceiptId={processingReceiptId}
          planPrices={{ monthly: appSettings.monthly_price, yearly: appSettings.yearly_price }}
          onApprove={(userId, plan, receiptId) => handleApprovePayment(userId, plan, receiptId)}
          onRequestReject={(receipt) =>
            setRejectTarget({
              userId: receipt.user_id,
              receiptId: receipt.id,
              userName: receipt.user_name,
              userEmail: receipt.user_email,
              plan: receipt.plan,
            })
          }
          onOpenActivations={() => setActiveAdminTab('activations')}
        />
      ) : activeAdminTab === 'activations' ? (
        <AdminActivationsTab
          activations={displayActivations}
          isUpdating={isUpdatingActivation}
          onUpdateOrigin={handleUpdateActivationOrigin}
        />
      ) : activeAdminTab === 'engagement' ? (
        <AdminEngagementTab
          users={adminUsers}
          receipts={paymentReceipts}
          activations={displayActivations}
          platformTotals={platformTotals}
          onSelectUser={openUserDetails}
        />
      ) : activeAdminTab === 'referrals' ? (
        <AdminReferralsTab
          referrals={referrals}
          users={adminUsers}
          processingReferralId={processingReferralId}
          bonusDays={appSettings.referral_bonus_days}
          onReleaseBonus={handleReleaseReferralBonus}
          onSelectUser={openUserDetails}
        />
      ) : activeAdminTab === 'settings' ? (
        <AdminSettingsTab
          settings={appSettings}
          auditLogs={auditLogs}
          saving={savingSettings}
          onSaveSettings={handleSaveAppSettings}
          legalSettings={legalSettings}
          savingLegal={savingLegal}
          onSaveLegalSettings={handleSaveLegalSettings}
        />
      ) : (() => {
        const ticketCounts = countTicketsByStatus(supportTickets);
        const filteredTickets = filterSupportTickets(supportTickets, adminUsers, {
          status: ticketStatusFilter,
          priority: ticketPriorityFilter,
          search: ticketSearch,
        });
        const hasTicketFilters =
          ticketStatusFilter !== 'all' || ticketPriorityFilter !== 'all' || ticketSearch.trim().length > 0;

        return (
          <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
            <CardHeader className="border-b border-gray-100 dark:border-gray-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <CardTitle className="text-lg font-bold">Chamados de Suporte</CardTitle>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { value: 'all', label: 'Todos', count: ticketCounts.all },
                    { value: 'open', label: 'Abertos', count: ticketCounts.open },
                    { value: 'in_progress', label: 'Em andamento', count: ticketCounts.in_progress },
                    { value: 'resolved', label: 'Resolvidos', count: ticketCounts.resolved },
                  ] as const).map((tab) => {
                    const active = ticketStatusFilter === tab.value;
                    return (
                      <button
                        key={tab.value}
                        type="button"
                        onClick={() => setTicketStatusFilter(tab.value)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                            active ? 'bg-white/20 text-white' : 'bg-black/5 dark:bg-white/10'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="relative sm:col-span-2">
                  <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={ticketSearch}
                    onChange={(e) => setTicketSearch(e.target.value)}
                    placeholder="Buscar por assunto, nome ou e-mail do usuário..."
                    className="pl-9"
                  />
                </div>
                <CustomSelect
                  value={ticketPriorityFilter}
                  onChange={(val) => setTicketPriorityFilter(val as TicketPriorityFilter)}
                  options={[
                    { value: 'all', label: 'Todas as prioridades' },
                    { value: 'high', label: 'Prioridade alta (Urgente)' },
                    { value: 'normal', label: 'Prioridade normal' },
                    { value: 'low', label: 'Prioridade baixa' },
                  ]}
                />
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              {filteredTickets.length === 0 ? (
                <div className="text-center py-10 text-gray-500 dark:text-gray-400 space-y-3">
                  <p className="text-sm font-medium">
                    {hasTicketFilters
                      ? 'Nenhum chamado encontrado para os filtros aplicados.'
                      : 'Nenhum chamado aberto.'}
                  </p>
                  {hasTicketFilters && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setTicketStatusFilter('all');
                        setTicketPriorityFilter('all');
                        setTicketSearch('');
                      }}
                    >
                      Limpar filtros
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredTickets.map((ticket) => {
                    const ticketUser = adminUsers.find((u) => u.id === ticket.user_id);
                    return (
                      <div
                        key={ticket.id}
                        onClick={() => handleOpenTicket(ticket)}
                        className="p-4 rounded-xl border border-gray-100 dark:border-gray-800 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/50 dark:hover:bg-blue-900/10 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h4 className="font-bold text-gray-900 dark:text-white truncate">
                              {ticket.subject}
                            </h4>
                            {ticket.status === 'open' && (
                              <span className="px-2 py-0.5 bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300 text-xs font-medium rounded-full">
                                Aberto
                              </span>
                            )}
                            {ticket.status === 'in_progress' && (
                              <span className="px-2 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 text-xs font-medium rounded-full">
                                Em Andamento
                              </span>
                            )}
                            {ticket.status === 'resolved' && (
                              <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 text-xs font-medium rounded-full">
                                Resolvido
                              </span>
                            )}
                            {ticket.priority === 'high' && (
                              <span className="px-2 py-0.5 bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300 text-xs font-medium rounded-full">
                                Alta
                              </span>
                            )}
                            {ticket.priority === 'normal' && (
                              <span className="px-2 py-0.5 bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300 text-xs font-medium rounded-full">
                                Normal
                              </span>
                            )}
                            {ticket.priority === 'low' && (
                              <span className="px-2 py-0.5 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 text-xs font-medium rounded-full">
                                Baixa
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1 flex-wrap">
                            <UserIcon className="h-3 w-3 shrink-0" />
                            <span>{ticketUser?.nome || ticketUser?.email || 'Usuário'}</span>
                            {ticketUser?.nome && ticketUser?.email && (
                              <span className="text-gray-400">({ticketUser.email})</span>
                            )}
                            <span>• Atualizado em {format(new Date(ticket.updated_at), "dd/MM/yyyy 'às' HH:mm")}</span>
                          </p>
                        </div>
                        <Button variant="ghost" size="sm" className="shrink-0 self-start sm:self-auto">
                          {ticket.status === 'resolved' ? 'Visualizar' : 'Responder'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })()}

      {/* Admin Ticket Reply Modal */}
      <Modal
        isOpen={!!activeTicket}
        onClose={() => setActiveTicket(null)}
        title={activeTicket ? `Chamado: ${activeTicket.subject}` : ''}
        className="max-w-2xl"
      >
        {activeTicket && (() => {
          const ticketUser = adminUsers.find((u) => u.id === activeTicket.user_id);
          return (
          <div className="flex flex-col h-[68vh]">
            <div className="flex flex-wrap justify-between items-center gap-3 mb-3 pb-3 border-b border-gray-100 dark:border-gray-800">
              <div>
                <p className="text-sm font-medium text-gray-900 dark:text-white flex items-center gap-1.5">
                  <span>Usuário:</span>
                  {ticketUser ? (
                    <button
                      type="button"
                      onClick={() => openUserDetails(ticketUser)}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                    >
                      {ticketUser.nome || ticketUser.email}
                    </button>
                  ) : (
                    <span>Usuário</span>
                  )}
                </p>
                <p className="text-xs text-gray-500">
                  Criado em: {format(new Date(activeTicket.created_at), "dd/MM/yyyy HH:mm")} • Prioridade:{' '}
                  <strong>
                    {activeTicket.priority === 'high'
                      ? 'Alta'
                      : activeTicket.priority === 'low'
                        ? 'Baixa'
                        : 'Normal'}
                  </strong>
                </p>
              </div>
              {activeTicket.status !== 'resolved' && (
                <Button onClick={handleResolveTicket} variant="outline" className="text-emerald-600 border-emerald-200 hover:bg-emerald-50">
                  Marcar como Resolvido
                </Button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto bg-gray-50 dark:bg-gray-950 rounded-xl p-4 space-y-4 mb-3">
              {ticketMessages.map((msg) => {
                const isAdmin = msg.is_admin_reply;
                return (
                  <div key={msg.id} className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}>
                    <div className={`px-4 py-2.5 rounded-2xl max-w-[85%] ${
                      isAdmin
                        ? 'bg-blue-600 text-white rounded-br-sm'
                        : 'bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-200 rounded-bl-sm'
                    }`}>
                      <p className="text-sm whitespace-pre-wrap break-words">{msg.message}</p>
                    </div>
                    <span className="text-[10px] text-gray-400 mt-1 px-2">
                      {format(new Date(msg.created_at), "HH:mm")}
                    </span>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {activeTicket.status !== 'resolved' && (
              <div className="mb-2.5 shrink-0 space-y-1.5">
                <p className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 flex items-center gap-1">
                  <Zap className="h-3 w-3 text-amber-500" />
                  Respostas rápidas
                </p>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {SUPPORT_QUICK_REPLIES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setReplyMessage(tpl.text);
                        inputRef.current?.focus();
                      }}
                      className="shrink-0 text-xs px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 hover:border-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleAdminReply} className="flex gap-2 shrink-0">
              <Input
                ref={inputRef}
                value={replyMessage}
                onChange={(e) => setReplyMessage(e.target.value)}
                placeholder={activeTicket.status === 'resolved' ? "Este chamado foi resolvido." : "Digite sua resposta..."}
                disabled={activeTicket.status === 'resolved'}
                className="flex-1"
              />
              <Button 
                type="submit" 
                disabled={!replyMessage.trim() || activeTicket.status === 'resolved' || isReplying}
                className="bg-blue-600 hover:bg-blue-700 text-white"
              >
                Responder
              </Button>
            </form>
          </div>
          );
        })()}
      </Modal>

      <UserDetailsModal
        isOpen={isDetailsModalOpen}
        onClose={() => {
          if (!isUpdatingUser) {
            setIsDetailsModalOpen(false);
            setErrorMsg('');
          }
        }}
        user={selectedUser}
        currentAdminId={user.id}
        isUpdating={isUpdatingUser}
        errorMsg={errorMsg}
        onToggleStatus={toggleUserStatus}
        onAdjustPremiumDays={handleAdjustPremiumDays}
        onSetExactPremiumDate={handleSetExactPremiumDate}
        onRemovePremium={handleRemovePremium}
        onToggleAdminRole={handleToggleAdminRole}
        onDeleteUser={deleteUser}
        onApprovePayment={(userId, plan) => handleApprovePayment(userId, plan)}
        onRejectPayment={handleRequestRejectFromUser}
      />

      <RejectPaymentModal
        target={rejectTarget}
        submitting={isRejectingPayment}
        planPrices={{ monthly: appSettings.monthly_price, yearly: appSettings.yearly_price }}
        onClose={() => !isRejectingPayment && setRejectTarget(null)}
        onConfirm={handleConfirmRejectPayment}
      />

      <Modal
        isOpen={confirmModalOpen}
        onClose={() => !isUpdatingUser && setConfirmModalOpen(false)}
        title={confirmTitle}
      >
        <p className="mb-6 text-sm text-gray-600 dark:text-gray-400 whitespace-pre-line">
          {confirmMessage}
        </p>
        <div className="flex flex-col sm:flex-row justify-end gap-2">
          <Button
            variant="outline"
            disabled={isUpdatingUser}
            onClick={() => setConfirmModalOpen(false)}
            className="w-full sm:w-auto"
          >
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={isUpdatingUser}
            onClick={() => !isUpdatingUser && confirmAction && confirmAction()}
            className="w-full sm:w-auto"
          >
            {isUpdatingUser ? 'Processando...' : 'Confirmar'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
