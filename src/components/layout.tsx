import React, { useEffect } from 'react';
import { Home, Plus, Star, Menu, User as UserIcon, X } from 'lucide-react';
import { cn, isPremium } from '@/lib/utils';
import { performSafeSignOut } from '@/lib/offlineSync';
import { navigateToPath } from '@/lib/legal';
import { OfflineBanner } from '@/components/OfflineBanner';
import { User } from '@/types';

interface LayoutProps {
  children: React.ReactNode;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onNewLancamento?: () => void;
  onProfileClick?: () => void;
  user?: User;
}

export function Layout({ children, activeTab, setActiveTab, onNewLancamento, onProfileClick, user }: LayoutProps) {
  const userIsPremium = user ? isPremium(user) : false;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab]);

  const leftTabs = [
    { id: 'inicio', label: 'Início', icon: Home },
  ];

  const rightTabs = [
    ...(!userIsPremium ? [{ id: 'premium', label: 'Premium', icon: Star }] : []),
    { id: 'configuracoes', label: 'Menu', icon: Menu },
  ];

  const handleLogout = async () => {
    await performSafeSignOut(user?.id);
  };

  return (
    <div className="min-h-screen bg-[#F9FAFB] dark:bg-gray-950 font-sans text-gray-900 dark:text-gray-100 pb-24 sm:pb-0 transition-colors duration-200">
      <header className="sticky top-0 z-40 w-full bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-100 dark:border-gray-800 shadow-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setActiveTab(activeTab === 'configuracoes' ? 'inicio' : 'configuracoes')}
              className="sm:hidden -ml-2 p-2 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              {activeTab === 'configuracoes' ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
            <img 
              src="/logo.svg" 
              alt="DriveCash Logo" 
              className="h-9 w-9 rounded-xl shadow-sm hidden sm:block"
              referrerPolicy="no-referrer"
            />
            <span className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">
              DriveCash
            </span>
          </div>

          <nav className="hidden sm:flex items-center gap-1">
            {leftTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-200',
                    activeTab === tab.id
                      ? 'bg-[#F59E0B]/10 text-[#D97706] dark:bg-[#F59E0B]/20 dark:text-[#FBBF24]'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100'
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}

            <button
              onClick={onNewLancamento}
              className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-200 bg-[#F59E0B] text-white hover:bg-[#D97706] shadow-sm mx-4 h-10"
            >
              <Plus className="h-4 w-4" />
              Lançamento
            </button>

            {rightTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-200',
                    activeTab === tab.id
                      ? 'bg-[#F59E0B]/10 text-[#D97706] dark:bg-[#F59E0B]/20 dark:text-[#FBBF24]'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100'
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label === 'Menu' ? 'Menu' : tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-4">
            {user && (
              <button 
                onClick={onProfileClick}
                className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors cursor-pointer"
              >
                <div className="h-6 w-6 rounded-full bg-[#F59E0B] flex items-center justify-center text-[10px] text-white font-bold overflow-hidden">
                  {user.foto_url ? (
                    <img 
                      src={user.foto_url} 
                      alt={user.nome} 
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    user.nome ? user.nome.charAt(0).toUpperCase() : <UserIcon className="h-3 w-3" />
                  )}
                </div>
                <span className="text-xs font-medium text-gray-700 dark:text-gray-300 max-w-[120px] truncate">
                  {user.nome ? user.nome.trim().split(' ')[0] : user.email.split('@')[0]}
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Floating Premium Banner for Mobile Free Users */}
      {!userIsPremium && (
        <div 
          onClick={() => setActiveTab('premium')}
          className="sm:hidden sticky top-16 z-30 bg-gradient-to-r from-amber-500 to-amber-600 text-white px-4 py-3 flex items-center justify-between cursor-pointer shadow-md"
        >
          <div className="flex items-center gap-2">
            <Star className="h-5 w-5 fill-current text-white" />
            <span className="text-sm font-bold">Seja Premium</span>
          </div>
          <span className="text-xs bg-white/20 px-3 py-1.5 rounded-full font-bold uppercase tracking-wider">Assinar</span>
        </div>
      )}

      <main className="mx-auto max-w-7xl p-3 sm:p-6 lg:p-8 animate-in fade-in duration-300">
        <OfflineBanner userId={user?.id} />
        {children}
      </main>

      <footer className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4 border-t border-gray-100 dark:border-gray-800/80 text-xs text-gray-500 dark:text-gray-400 flex items-center justify-center gap-4">
        <a
          href="/privacidade"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            navigateToPath('/privacidade');
          }}
          className="hover:text-amber-600 dark:hover:text-amber-400 underline-offset-4 hover:underline"
        >
          Privacidade
        </a>
        <span aria-hidden="true">•</span>
        <a
          href="/termos"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            navigateToPath('/termos');
          }}
          className="hover:text-amber-600 dark:hover:text-amber-400 underline-offset-4 hover:underline"
        >
          Termos
        </a>
      </footer>

      {/* Floating Action Button for Mobile */}
      {activeTab !== 'lancamentos' && (
        <div className="fixed bottom-6 right-6 z-50 sm:hidden">
          <button
            onClick={onNewLancamento}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-[#F59E0B] text-white shadow-xl shadow-orange-500/40 hover:bg-[#D97706] transition-all duration-200 active:scale-90"
          >
            <Plus className="h-7 w-7" />
            <span className="sr-only">Novo Lançamento</span>
            <div className="absolute inset-0 rounded-full bg-[#F59E0B] animate-ping opacity-20 -z-10" />
          </button>
        </div>
      )}
    </div>
  );
}
