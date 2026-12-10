import React, { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { User, SupportTicket } from '@/types';
import { addDoc, collection, doc, getDocs, limit, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { calculateExtendedPremiumUntil, docToProfile, docToSupportMessage, docToSupportTicket, truncateString } from '@/lib/firestoreHelpers';
import { Shield, User as UserIcon, BarChart2, Users, Star, Database, RefreshCw, Search, MessageCircle, Clock, Filter } from 'lucide-react';
import { UserDetailsModal } from '@/components/user-details-modal';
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
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<'all' | 'month' | '90days' | '7days'>('all');
  const [planFilter, setPlanFilter] = useState<'all' | 'free' | 'premium' | 'expiringSoon'>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null);
  const [confirmTitle, setConfirmTitle] = useState('');
  const [confirmMessage, setConfirmMessage] = useState('');
  
  // Admin Ticket Reply State
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [ticketMessages, setTicketMessages] = useState<any[]>([]);
  const [replyMessage, setReplyMessage] = useState('');
  const [isReplying, setIsReplying] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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
    setSelectedUser(u);
    setIsDetailsModalOpen(true);
  };

  const fetchAdminData = async () => {
    if (user.role !== 'admin') return;
    setLoading(true);
    setErrorMsg('');
    try {
      const [profilesSnap, vehiclesSnap, lancSnap, receiptsSnap] = await Promise.all([
        getDocs(query(collection(db, 'profiles'), limit(200))),
        getDocs(query(collection(db, 'vehicles'), limit(1000))),
        getDocs(query(collection(db, 'lancamentos'), limit(2000))),
        getDocs(query(collection(db, 'payment_receipts'), where('status', '==', 'pending'), limit(200))),
      ]);

      const vehicleCountMap: Record<string, number> = {};
      vehiclesSnap.docs.forEach((d) => {
        const uid = String(d.data().user_id || '');
        if (uid) vehicleCountMap[uid] = (vehicleCountMap[uid] || 0) + 1;
      });

      const lancCountMap: Record<string, number> = {};
      const lancSumMap: Record<string, number> = {};
      lancSnap.docs.forEach((d) => {
        const data = d.data();
        const uid = String(data.user_id || '');
        if (uid) {
          lancCountMap[uid] = (lancCountMap[uid] || 0) + 1;
          lancSumMap[uid] = (lancSumMap[uid] || 0) + (Number(data.valor) || 0);
        }
      });

      const receiptsById: Record<string, string> = {};
      const receiptsByUser: Record<string, string> = {};
      receiptsSnap.docs.forEach((d) => {
        const data = d.data();
        const receiptData = String(data.receipt_data || '');
        const uid = String(data.user_id || '');
        if (receiptData) {
          receiptsById[d.id] = receiptData;
          if (uid) receiptsByUser[uid] = receiptData;
        }
      });

      const now = new Date();
      let premiumCount = 0;

      const usersList = profilesSnap.docs.map((d) => {
        const profile = docToProfile(d.id, d.data());
        if (profile.premium_until && new Date(profile.premium_until) > now) {
          premiumCount++;
        }
        const receiptUrl =
          (profile.payment_receipt_id ? receiptsById[profile.payment_receipt_id] : undefined) ||
          receiptsByUser[profile.id];

        return {
          ...profile,
          vehicle_count: vehicleCountMap[profile.id] || 0,
          lancamentos_count: lancCountMap[profile.id] || 0,
          total_movimentado: lancSumMap[profile.id] || 0,
          payment_receipt_url: receiptUrl,
        };
      }).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setAdminUsers(usersList);
      setAdminMetrics({
        totalUsers: usersList.length,
        premiumUsers: premiumCount,
        totalLancamentos: lancSnap.size,
      });
    } catch (error: any) {
      console.error('Erro ao buscar dados administrativos:', error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'profiles');
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao carregar dados do painel administrativo.');
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleUserPremium = async (userId: string, currentPremiumUntil: string | null, duration?: 'week' | 'month' | 'year') => {
    try {
      if (duration) {
        const days = duration === 'week' ? 7 : duration === 'year' ? 365 : 30;
        const nextUntil = calculateExtendedPremiumUntil(currentPremiumUntil || undefined, days);
        await updateDoc(doc(db, 'profiles', userId), {
          premium_until: nextUntil,
          premium_status: 'active',
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'profiles', userId), {
          premium_until: null,
          premium_status: 'none',
          updatedAt: serverTimestamp(),
        });
      }

      setSuccessMsg('Status Premium do usuário atualizado!');
      setIsDetailsModalOpen(false);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao atualizar status premium.');
      }
    }
  };

  const toggleUserStatus = async (userId: string, currentStatus: string) => {
    try {
      const newStatus = currentStatus === 'blocked' ? 'active' : 'blocked';
      await updateDoc(doc(db, 'profiles', userId), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });

      setSuccessMsg(`Status do usuário atualizado para ${newStatus}!`);
      setIsDetailsModalOpen(false);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao atualizar status do usuário.');
      }
    }
  };

  const deleteUser = (userId: string) => {
    requestConfirm(
      'Confirmar Exclusão',
      'Tem certeza que deseja excluir este usuário?',
      async () => {
        try {
          const targetUser = adminUsers.find((u) => u.id === userId);
          const batch = writeBatch(db);
          batch.delete(doc(db, 'profiles', userId));
          if (targetUser?.referral_code) {
            batch.delete(doc(db, 'referral_codes', targetUser.referral_code));
          }
          await batch.commit();

          setSuccessMsg('Usuário excluído com sucesso!');
          setIsDetailsModalOpen(false);
          await fetchAdminData();
        } catch (error: any) {
          try {
            handleFirestoreError(error, OperationType.DELETE, `profiles/${userId}`);
          } catch (handledErr: any) {
            setErrorMsg(handledErr.message || 'Erro ao excluir usuário.');
          }
        } finally {
          setConfirmModalOpen(false);
        }
      }
    );
  };

  const handleApprovePayment = async (userId: string, plan: string) => {
    try {
      const targetUser = adminUsers.find((u) => u.id === userId);
      const days = plan === 'yearly' ? 365 : 30;
      const nextUntil = calculateExtendedPremiumUntil(targetUser?.premium_until, days);
      const nowTs = serverTimestamp();

      const batch = writeBatch(db);
      batch.update(doc(db, 'profiles', userId), {
        premium_until: nextUntil,
        premium_status: 'active',
        was_premium_before_renewal: false,
        updatedAt: nowTs,
      });

      if (targetUser?.payment_receipt_id) {
        batch.update(doc(db, 'payment_receipts', targetUser.payment_receipt_id), {
          status: 'approved',
          updatedAt: nowTs,
        });
      }

      await batch.commit();

      setSuccessMsg('Pagamento aprovado com sucesso!');
      setIsDetailsModalOpen(false);
      await fetchAdminData();
    } catch (error: any) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
      } catch (handledErr: any) {
        setErrorMsg(handledErr.message || 'Erro ao aprovar pagamento.');
      }
    }
  };

  const handleRejectPayment = (userId: string) => {
    requestConfirm(
      'Rejeitar Pagamento',
      'Tem certeza que deseja rejeitar este pagamento? O status do usuário voltará ao normal e o comprovante será descartado.',
      async () => {
        try {
          const targetUser = adminUsers.find((u) => u.id === userId);
          const stillHasActivePremium =
            targetUser?.was_premium_before_renewal &&
            targetUser?.premium_until &&
            new Date(targetUser.premium_until) > new Date();
          const revertedStatus = stillHasActivePremium ? 'active' : 'none';
          const nowTs = serverTimestamp();

          const batch = writeBatch(db);
          batch.update(doc(db, 'profiles', userId), {
            premium_status: revertedStatus,
            was_premium_before_renewal: false,
            updatedAt: nowTs,
          });

          if (targetUser?.payment_receipt_id) {
            batch.update(doc(db, 'payment_receipts', targetUser.payment_receipt_id), {
              status: 'rejected',
              updatedAt: nowTs,
            });
          }

          await batch.commit();

          setSuccessMsg('Pagamento rejeitado.');
          setIsDetailsModalOpen(false);
          await fetchAdminData();
        } catch (error: any) {
          try {
            handleFirestoreError(error, OperationType.UPDATE, `profiles/${userId}`);
          } catch (handledErr: any) {
            setErrorMsg(handledErr.message || 'Erro ao rejeitar pagamento.');
          }
        } finally {
          setConfirmModalOpen(false);
        }
      }
    );
  };

  const [activeAdminTab, setActiveAdminTab] = useState<'users' | 'tickets'>('users');

  const filteredUsers = adminUsers.filter((u) => {
    // Search Filter
    const matchesSearch = u.email.toLowerCase().includes(searchQuery.toLowerCase()) || 
                         (u.nome && u.nome.toLowerCase().includes(searchQuery.toLowerCase()));
    if (!matchesSearch) return false;

    // Date Filter
    const createdAt = new Date(u.created_at);
    const now = new Date();
    
    if (dateFilter === 'month') {
      if (createdAt.getMonth() !== now.getMonth() || createdAt.getFullYear() !== now.getFullYear()) return false;
    } else if (dateFilter === '90days') {
      const ninetyDaysAgo = new Date();
      ninetyDaysAgo.setDate(now.getDate() - 90);
      if (createdAt < ninetyDaysAgo) return false;
    } else if (dateFilter === '7days') {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(now.getDate() - 7);
      if (createdAt < sevenDaysAgo) return false;
    }

    // Plan Filter
    const isPremiumStatus = u.premium_until && new Date(u.premium_until) > now;
    if (planFilter === 'free') {
      if (isPremiumStatus) return false;
    } else if (planFilter === 'premium') {
      if (!isPremiumStatus) return false;
    } else if (planFilter === 'expiringSoon') {
      if (!isPremiumStatus) return false;
      const sevenDaysFromNow = new Date();
      sevenDaysFromNow.setDate(now.getDate() + 7);
      const premiumDate = new Date(u.premium_until!);
      if (premiumDate > sevenDaysFromNow) return false;
    }

    return true;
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

      {/* Admin Tabs */}
      <div className="flex gap-4 border-b border-gray-200 dark:border-gray-800">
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
                    <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{adminMetrics?.totalLancamentos || 0}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Users List */}
          <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
            <CardHeader className="border-b border-gray-50 dark:border-gray-800 space-y-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg font-bold">Gerenciar Usuários</CardTitle>
                <Button 
                  variant="ghost" 
                  size="sm" 
                  onClick={() => setShowFilters(!showFilters)}
                  className={`flex items-center gap-2 rounded-xl transition-all ${showFilters ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400' : 'text-gray-500'}`}
                >
                  <Filter className="h-4 w-4" />
                  <span className="text-xs font-bold uppercase tracking-wider">{showFilters ? 'Ocultar Filtros' : 'Filtros'}</span>
                  {(dateFilter !== 'all' || planFilter !== 'all') && !showFilters && (
                    <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
                  )}
                </Button>
              </div>
              
              <AnimatePresence>
                {showFilters && (
                  <motion.div 
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.3, ease: 'easeInOut' }}
                    className="overflow-visible" // Crucial: allow dropdown to escape
                  >
                    <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 pb-32 -mb-32">
                      {/* Date Filter Selection */}
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-blue-600 dark:text-blue-400 ml-1">Data de Criação</label>
                        <CustomSelect 
                          value={dateFilter}
                          onChange={(val) => setDateFilter(val as any)}
                          options={[
                            { value: 'all', label: 'Todos os períodos' },
                            { value: '7days', label: 'Últimos 7 dias' },
                            { value: 'month', label: 'Este mês' },
                            { value: '90days', label: 'Últimos 90 dias' }
                          ]}
                        />
                      </div>

                      {/* Plan Filter Selection */}
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-blue-600 dark:text-blue-400 ml-1">Plano e Status</label>
                        <CustomSelect 
                          value={planFilter}
                          onChange={(val) => setPlanFilter(val as any)}
                          options={[
                            { value: 'all', label: 'Todos os planos' },
                            { value: 'free', label: 'Plano Grátis' },
                            { value: 'premium', label: 'Plano Premium' },
                            { value: 'expiringSoon', label: 'Vencendo em breve' }
                          ]}
                        />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="text-gray-500 dark:text-gray-400 bg-gray-50/50 dark:bg-gray-800/30">
                      <th className="px-6 py-4 font-medium">Usuário</th>
                      <th className="px-6 py-4 font-medium">Role</th>
                      <th className="px-6 py-4 font-medium">Status</th>
                      <th className="px-6 py-4 font-medium">Plano</th>
                      <th className="px-6 py-4 font-medium">Criado em</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                    {filteredUsers
                      .map((u) => {
                      const isUserPremium = u.premium_until && new Date(u.premium_until) > new Date();
                      const isBlocked = u.status === 'blocked';
                      return (
                        <tr key={u.id} className="group hover:bg-gray-50/50 dark:hover:bg-gray-800/20 transition-colors cursor-pointer" onClick={() => openUserDetails(u)}>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <div className="h-10 w-10 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center overflow-hidden border border-gray-200 dark:border-gray-700">
                                {u.foto_url ? (
                                  <img src={u.foto_url} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <UserIcon className="h-5 w-5 text-gray-400" />
                                )}
                              </div>
                              <div>
                                <p className="font-bold text-gray-900 dark:text-gray-100">{u.nome || 'Sem nome'}</p>
                                <p className="text-xs text-gray-500 dark:text-gray-400">{u.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              u.role === 'admin' 
                                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' 
                                : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                            }`}>
                              {u.role}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              isBlocked
                                ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                            }`}>
                              {isBlocked ? 'Bloqueado' : 'Ativo'}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex flex-col items-start gap-1">
                              <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                u.premium_status === 'pending'
                                  ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                                  : isUserPremium 
                                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' 
                                    : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                              }`}>
                                {u.premium_status === 'pending' ? 'Pendente' : (isUserPremium ? 'Premium' : 'Grátis')}
                              </span>
                              {isUserPremium && u.premium_until && (
                                <p className="text-[10px] text-gray-400">Até {new Date(u.premium_until).toLocaleDateString()}</p>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs">
                            {new Date(u.created_at).toLocaleDateString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      ) : (
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardHeader>
            <CardTitle className="text-lg font-bold">Chamados de Suporte</CardTitle>
          </CardHeader>
          <CardContent>
            {supportTickets.length === 0 ? (
              <div className="text-center py-8 text-gray-500">Nenhum chamado aberto.</div>
            ) : (
              <div className="space-y-3">
                {supportTickets.map((ticket) => {
                  const ticketUser = adminUsers.find(u => u.id === ticket.user_id);
                  return (
                  <div 
                    key={ticket.id}
                    onClick={() => handleOpenTicket(ticket)}
                    className="p-4 rounded-xl border border-gray-100 dark:border-gray-800 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/50 dark:hover:bg-blue-900/10 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h4 className="font-bold text-gray-900 dark:text-white truncate">{ticket.subject}</h4>
                        {ticket.status === 'open' && <span className="px-2 py-1 bg-blue-100 text-blue-800 text-xs font-medium rounded-full">Aberto</span>}
                        {ticket.status === 'in_progress' && <span className="px-2 py-1 bg-amber-100 text-amber-800 text-xs font-medium rounded-full">Em Andamento</span>}
                        {ticket.status === 'resolved' && <span className="px-2 py-1 bg-emerald-100 text-emerald-800 text-xs font-medium rounded-full">Resolvido</span>}
                        {ticket.priority === 'high' && <span className="px-2 py-1 bg-red-100 text-red-800 text-xs font-medium rounded-full">Urgente</span>}
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1">
                        <UserIcon className="h-3 w-3" />
                        {ticketUser?.nome || ticketUser?.email || 'Usuário'} • Atualizado em {format(new Date(ticket.updated_at), "dd/MM/yyyy 'às' HH:mm")}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" className="shrink-0 self-start sm:self-auto">
                      Responder
                    </Button>
                  </div>
                )})}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Admin Ticket Reply Modal */}
      <Modal
        isOpen={!!activeTicket}
        onClose={() => setActiveTicket(null)}
        title={activeTicket ? `Chamado: ${activeTicket.subject}` : ''}
        className="max-w-2xl"
      >
        {activeTicket && (() => {
          const ticketUser = adminUsers.find(u => u.id === activeTicket.user_id);
          return (
          <div className="flex flex-col h-[60vh]">
            <div className="flex justify-between items-center mb-4 pb-4 border-b border-gray-100 dark:border-gray-800">
              <div>
                <p className="text-sm font-medium text-gray-900 dark:text-white">Usuário: {ticketUser?.nome || ticketUser?.email || 'Usuário'}</p>
                <p className="text-xs text-gray-500">Criado em: {format(new Date(activeTicket.created_at), "dd/MM/yyyy HH:mm")}</p>
              </div>
              {activeTicket.status !== 'resolved' && (
                <Button onClick={handleResolveTicket} variant="outline" className="text-emerald-600 border-emerald-200 hover:bg-emerald-50">
                  Marcar como Resolvido
                </Button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto bg-gray-50 dark:bg-gray-950 rounded-xl p-4 space-y-4 mb-4">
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
        onClose={() => setIsDetailsModalOpen(false)} 
        user={selectedUser}
        onToggleStatus={toggleUserStatus}
        onTogglePremium={toggleUserPremium}
        onDeleteUser={deleteUser}
        onApprovePayment={handleApprovePayment}
        onRejectPayment={handleRejectPayment}
      />

      <Modal
        isOpen={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title={confirmTitle}
      >
        <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
          {confirmMessage}
        </p>
        <div className="flex flex-col sm:flex-row justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmModalOpen(false)} className="w-full sm:w-auto">
            Cancelar
          </Button>
          <Button variant="destructive" onClick={() => confirmAction && confirmAction()} className="w-full sm:w-auto">
            Confirmar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
