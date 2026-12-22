import React, { useState, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Categoria, Lancamento, Manutencao, User, Vehicle, VehicleInsurance, WorkShift } from '@/types';
import { ChevronLeft, X } from 'lucide-react';
import { Veiculos } from './veiculos';
import { ManutencaoPage } from './manutencao';
import { SegurosPage } from './seguros';

interface VeiculosManutencaoPageProps {
  user: User;
  vehicles: Vehicle[];
  categorias?: Categoria[];
  lancamentos: Lancamento[];
  manutencoes: Manutencao[];
  workShifts: WorkShift[];
  insurances?: VehicleInsurance[];
  refetch: () => void;
  onBack: () => void;
  onBackToHome: () => void;
  forceOpenAdd?: boolean;
  onForceOpenReset?: () => void;
  forceOpenManutencao?: boolean;
  onForceOpenManutencaoReset?: () => void;
  forceOpenSeguros?: boolean;
  onForceOpenSegurosReset?: () => void;
  preselectedInsuranceVehicleId?: string | null;
  onPreselectedInsuranceVehicleConsumed?: () => void;
}

export function VeiculosManutencaoPage({
  user,
  vehicles,
  categorias = [],
  lancamentos,
  manutencoes,
  workShifts,
  insurances = [],
  refetch,
  onBack,
  onBackToHome,
  forceOpenAdd = false,
  onForceOpenReset,
  forceOpenManutencao = false,
  onForceOpenManutencaoReset,
  forceOpenSeguros = false,
  onForceOpenSegurosReset,
  preselectedInsuranceVehicleId = null,
  onPreselectedInsuranceVehicleConsumed,
}: VeiculosManutencaoPageProps) {
  const [activeSubTab, setActiveSubTab] = useState<'veiculos' | 'manutencao' | 'seguros'>(
    forceOpenSeguros ? 'seguros' : forceOpenManutencao ? 'manutencao' : 'veiculos',
  );
  const [localInsuranceVehicleId, setLocalInsuranceVehicleId] = useState<string | null>(null);
  const [localForceOpenInsuranceAdd, setLocalForceOpenInsuranceAdd] = useState(false);

  useEffect(() => {
    if (forceOpenAdd) {
      setActiveSubTab('veiculos');
    }
  }, [forceOpenAdd]);

  useEffect(() => {
    if (forceOpenManutencao) {
      setActiveSubTab('manutencao');
      onForceOpenManutencaoReset?.();
    }
  }, [forceOpenManutencao, onForceOpenManutencaoReset]);

  useEffect(() => {
    if (forceOpenSeguros) {
      setActiveSubTab('seguros');
      onForceOpenSegurosReset?.();
    }
  }, [forceOpenSeguros, onForceOpenSegurosReset]);

  useEffect(() => {
    if (preselectedInsuranceVehicleId) {
      setActiveSubTab('seguros');
      setLocalInsuranceVehicleId(preselectedInsuranceVehicleId);
      setLocalForceOpenInsuranceAdd(true);
      onPreselectedInsuranceVehicleConsumed?.();
    }
  }, [preselectedInsuranceVehicleId, onPreselectedInsuranceVehicleConsumed]);

  const handleOpenInsuranceForVehicle = (vehicleId: string) => {
    setLocalInsuranceVehicleId(vehicleId);
    setLocalForceOpenInsuranceAdd(true);
    setActiveSubTab('seguros');
  };

  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="h-10 w-10 p-0 rounded-full hover:bg-white dark:hover:bg-gray-800"
          >
            <ChevronLeft className="h-6 w-6 text-gray-600 dark:text-gray-400" />
          </Button>
          <div>
            <h2 className="text-xl font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">
              Veículos, Manutenção e Seguros
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Gerencie sua frota, seguros e agendamentos</p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onBackToHome}
          className="h-10 w-10 p-0 rounded-full hover:bg-red-50 dark:hover:bg-red-950/20 text-gray-400 hover:text-red-500 transition-colors"
        >
          <X className="h-6 w-6" />
        </Button>
      </div>

      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden rounded-3xl">
        <CardContent className="p-4 sm:p-6">
          {/* Tabs Toggle */}
          <div className="flex p-1 bg-gray-100 dark:bg-gray-800 rounded-2xl mb-6">
            <button
              onClick={() => setActiveSubTab('veiculos')}
              className={`flex-1 py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all ${
                activeSubTab === 'veiculos'
                  ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
              }`}
              data-testid="tab-veiculos"
            >
              Meus Veículos
            </button>
            <button
              onClick={() => setActiveSubTab('manutencao')}
              className={`flex-1 py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all ${
                activeSubTab === 'manutencao'
                  ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
              }`}
              data-testid="tab-manutencao"
            >
              Manutenções
            </button>
            <button
              onClick={() => setActiveSubTab('seguros')}
              className={`flex-1 py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all ${
                activeSubTab === 'seguros'
                  ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
              }`}
              data-testid="tab-seguros"
            >
              Seguros
            </button>
          </div>

          <div className="mt-4">
            {activeSubTab === 'veiculos' ? (
              <Veiculos
                user={user}
                vehicles={vehicles}
                categorias={categorias}
                lancamentos={lancamentos}
                manutencoes={manutencoes}
                workShifts={workShifts}
                insurances={insurances}
                onOpenInsuranceForVehicle={handleOpenInsuranceForVehicle}
                refetch={refetch}
                isEmbedded={true}
                forceOpenAdd={forceOpenAdd}
                onForceOpenReset={onForceOpenReset}
              />
            ) : activeSubTab === 'manutencao' ? (
              <ManutencaoPage
                user={user}
                vehicles={vehicles}
                lancamentos={lancamentos}
                manutencoes={manutencoes}
                workShifts={workShifts}
                refetch={refetch}
                isEmbedded={true}
              />
            ) : (
              <SegurosPage
                user={user}
                vehicles={vehicles}
                categorias={categorias}
                lancamentos={lancamentos}
                insurances={insurances}
                refetch={refetch}
                preselectedVehicleId={localInsuranceVehicleId}
                onPreselectedVehicleConsumed={() => setLocalInsuranceVehicleId(null)}
                forceOpenAdd={localForceOpenInsuranceAdd}
                onForceOpenAddReset={() => setLocalForceOpenInsuranceAdd(false)}
              />
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
