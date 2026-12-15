import React, { useState } from 'react';
import { ChevronRight, Download, PlusSquare, Share, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Modal } from '@/components/ui/modal';
import { usePWA } from '@/hooks/usePWA';
import { motion, AnimatePresence } from 'motion/react';

interface InstallPWAButtonProps {
  variant?: 'banner' | 'compact' | 'menu';
}

export function InstallPWAButton({ variant = 'banner' }: InstallPWAButtonProps) {
  const { canInstall, isInstallable, isIOSInstallable, install, dismissIOS } = usePWA();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (!canInstall) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    if (isIOSInstallable) {
      setShowIOSGuide(true);
    }
  };

  const handleDismissIOS = () => {
    dismissIOS();
    setShowIOSGuide(false);
  };

  return (
    <>
      {variant === 'banner' && (
        <AnimatePresence>
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -20 }}
            className="mb-6"
          >
            <div className="bg-gradient-to-r from-[#F59E0B] to-[#D97706] rounded-2xl p-4 sm:p-6 shadow-lg shadow-amber-500/20 flex flex-col sm:flex-row items-center justify-between gap-4 border border-amber-400/20">
              <div className="flex items-center gap-4 text-white">
                <div className="p-3 bg-white/20 rounded-xl backdrop-blur-sm shrink-0">
                  <Smartphone className="h-6 w-6" />
                </div>
                <div className="text-center sm:text-left">
                  <h3 className="font-bold text-lg leading-tight">DriveCash no seu Celular</h3>
                  <p className="text-amber-50 text-sm mt-1">
                    {isInstallable
                      ? 'Instale o App na tela inicial sem precisar ir nas configurações.'
                      : 'Adicione o App à sua tela inicial para acesso rápido.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
                <Button
                  type="button"
                  onClick={handleAction}
                  className="w-full sm:w-auto bg-white text-amber-700 hover:bg-amber-50 font-bold px-6 py-5 rounded-xl flex items-center justify-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
                >
                  <Download className="h-5 w-5" />
                  Baixar Aplicativo
                </Button>
                {!isInstallable && isIOSInstallable && (
                  <button
                    type="button"
                    onClick={handleDismissIOS}
                    className="text-xs font-medium text-amber-50/90 hover:text-white underline underline-offset-2 px-2 py-1 cursor-pointer"
                  >
                    Já instalei
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      )}

      {variant === 'compact' && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-900/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-amber-500 text-white shrink-0 shadow-sm">
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-900 dark:text-gray-100">
                Instalar no aparelho
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-400">
                {isInstallable
                  ? 'Acesso direto pela tela inicial, sem abrir o navegador.'
                  : 'Adicione um atalho na tela inicial para abrir rápido com 1 toque.'}
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={handleAction}
            size="sm"
            className="w-full sm:w-auto shrink-0 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl gap-1.5 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Baixar App
          </Button>
        </div>
      )}

      {variant === 'menu' && (
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
          <button
            type="button"
            onClick={handleAction}
            className="w-full p-4 flex items-center justify-between cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors border-l-4 border-amber-500 text-left"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                <Download className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-gray-100">Baixar Aplicativo</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Instale o DriveCash direto na tela inicial do seu aparelho
                </p>
              </div>
            </div>
            <ChevronRight className="h-5 w-5 text-gray-400 dark:text-gray-500 shrink-0" />
          </button>
        </Card>
      )}

      <Modal
        isOpen={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
        title="Instalar no iPhone / iPad"
      >
        <div className="space-y-5">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            No Safari, siga estes 2 passos rápidos para adicionar o <strong>DriveCash</strong> à sua tela inicial:
          </p>

          <div className="space-y-3">
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-100 dark:border-gray-800">
              <div className="h-8 w-8 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Share className="h-4 w-4" />
              </div>
              <div className="text-sm text-gray-700 dark:text-gray-200">
                <strong>1. Toque em Compartilhar</strong> na barra inferior (ou superior) do Safari.
              </div>
            </div>

            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-100 dark:border-gray-800">
              <div className="h-8 w-8 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <PlusSquare className="h-4 w-4" />
              </div>
              <div className="text-sm text-gray-700 dark:text-gray-200">
                <strong>2. Adicionar à Tela de Início</strong> e confirme tocando em <strong>Adicionar</strong>.
              </div>
            </div>
          </div>

          <p className="text-xs text-gray-500 dark:text-gray-400">
            O atalho abrirá pelo Safari para garantir compatibilidade total com o login Google no iOS.
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleDismissIOS}
              className="flex-1 cursor-pointer"
            >
              Já instalei (ocultar)
            </Button>
            <Button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="flex-1 bg-amber-500 hover:bg-amber-600 text-white font-bold cursor-pointer"
            >
              Entendi
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
