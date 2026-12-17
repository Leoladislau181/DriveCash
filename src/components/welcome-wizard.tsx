import React, { useState, useEffect } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { User, Vehicle, Categoria, FuelType, TipoLancamento } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { db, handleFirestoreError, OperationType, stripUndefined } from '@/lib/firebase';
import { truncateString } from '@/lib/firestoreHelpers';
import {
  formatPhoneBR,
  getFirstTimeCategorySuggestions,
  getInitialOnboardingStep,
  isValidPhoneBR,
} from '@/lib/onboarding';
import { Car, Bike, Truck, Tag, User as UserIcon, Phone, ChevronRight, Info, ArrowRight, Zap } from 'lucide-react';
import { cn, formatCurrencyInput, parseCurrency } from '@/lib/utils';

interface WelcomeWizardProps {
  user: User;
  vehicles: Vehicle[];
  categorias: Categoria[];
  refetch: () => void | Promise<void>;
  onUserUpdate?: (user: Partial<User>) => void;
  isOpen: boolean;
  onComplete: () => void;
}

export function WelcomeWizard({ user, vehicles, categorias, refetch, onUserUpdate, isOpen, onComplete }: WelcomeWizardProps) {
  const firstCategorySuggestions = getFirstTimeCategorySuggestions(categorias);
  const [step, setStep] = useState<1 | 2 | 3>(() => getInitialOnboardingStep({ user, vehicles }));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: Name confirmation + Phone with DDD
  const [nome, setNome] = useState(user.nome || '');
  const [telefone, setTelefone] = useState(formatPhoneBR(user.telefone || ''));

  // Step 2: Vehicle
  const [vehicleName, setVehicleName] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [initialOdometer, setInitialOdometer] = useState('');
  const [vehicleCategory, setVehicleCategory] = useState<'car' | 'motorcycle' | 'truck' | 'other'>('car');
  const [ownershipType, setOwnershipType] = useState<'own' | 'rented'>('own');
  const [fuelType, setFuelType] = useState<FuelType>('gasolina');
  const [homeEnergyRateStr, setHomeEnergyRateStr] = useState('');

  // Step 3: Category
  const [categoryName, setCategoryName] = useState('');
  const [categoryType, setCategoryType] = useState<TipoLancamento | ''>('');

  useEffect(() => {
    if (isOpen) {
      setStep(getInitialOnboardingStep({ user, vehicles }));
      setNome(user.nome || '');
      setTelefone(formatPhoneBR(user.telefone || ''));
      setError(null);
    }
    // Re-sync only when modal opens for a session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedNome = truncateString(nome, 120);
    if (!trimmedNome) {
      setError('Informe como você gostaria de ser chamado.');
      return;
    }

    if (!isValidPhoneBR(telefone)) {
      setError('Informe um telefone válido com DDD (10 ou 11 dígitos).');
      return;
    }

    const formattedPhone = truncateString(formatPhoneBR(telefone), 30);

    setLoading(true);
    setError(null);
    try {
      try {
        await updateDoc(doc(db, 'profiles', user.id), {
          nome: trimmedNome,
          telefone: formattedPhone,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `profiles/${user.id}`);
      }

      if (onUserUpdate) {
        onUserUpdate({ nome: trimmedNome, telefone: formattedPhone });
      }

      await refetch();
      setStep(2);
    } catch (err: any) {
      setError(err?.message || 'Erro ao salvar seus dados. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = truncateString(vehicleName, 100);
    if (!trimmedName) return;

    setLoading(true);
    setError(null);
    try {
      const parsedHomeEnergyRate = fuelType === 'eletrico' && homeEnergyRateStr ? parseCurrency(homeEnergyRateStr) : 0;
      try {
        await addDoc(
          collection(db, 'vehicles'),
          stripUndefined({
            user_id: user.id,
            name: trimmedName,
            plate: truncateString(vehiclePlate || 'NÃO INF.', 20),
            initial_odometer: Math.max(0, Number(initialOdometer) || 0),
            status: 'active',
            type: ownershipType,
            vehicle_category: vehicleCategory,
            fuel_type: fuelType,
            home_energy_rate: fuelType === 'eletrico' && parsedHomeEnergyRate > 0 ? parsedHomeEnergyRate : null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'vehicles');
      }

      await refetch();
      setError(null);
      setStep(3);
    } catch (err: any) {
      setError(err?.message || 'Erro ao cadastrar veículo. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  const skipVehicle = () => {
    setError(null);
    setStep(3);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCat = truncateString(categoryName, 80);
    if (!trimmedCat) {
      setError('Informe o nome da categoria.');
      return;
    }
    if (!categoryType) {
      setError('Selecione se a categoria é de Despesa ou Receita.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      try {
        await addDoc(collection(db, 'categorias'), {
          user_id: user.id,
          nome: trimmedCat,
          tipo: categoryType,
          is_system_default: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'categorias');
      }

      await refetch();
      onComplete();
    } catch (err: any) {
      setError(err?.message || 'Erro ao cadastrar categoria. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Configuração inicial"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-gray-50/80 dark:bg-gray-950/80 backdrop-blur-md p-4 animate-in fade-in duration-300"
    >
      <div className="w-full max-w-xl max-h-[calc(100dvh-2rem)] bg-white dark:bg-gray-900 rounded-[2.5rem] shadow-2xl shadow-indigo-500/10 border border-gray-100 dark:border-gray-800 overflow-hidden flex flex-col animate-in zoom-in-95 duration-300">
        {/* Progress Header */}
        <div className="p-6 sm:p-8 pb-0 shrink-0">
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-3">
              <img src="/logo.svg" alt="DriveCash" className="h-9 w-9" />
              <span className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                Passo {step} de 3
              </span>
            </div>
            <div className="flex gap-2">
              {[1, 2, 3].map((s) => (
                <div
                  key={s}
                  className={cn(
                    'h-1.5 w-10 sm:w-12 rounded-full transition-all duration-500',
                    s <= step ? 'bg-indigo-600 shadow-sm shadow-indigo-500/50' : 'bg-gray-100 dark:bg-gray-800',
                  )}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="p-6 sm:p-8 pt-2 overflow-y-auto">
          {step === 1 && (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white leading-tight">
                  Seja bem-vindo! 👋
                </h2>
                <p className="text-sm sm:text-base text-gray-500 dark:text-gray-400 font-medium">
                  Confirme como gostaria de ser chamado e preencha seu telefone com DDD.
                </p>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-5">
                <div className="space-y-2">
                  <label
                    htmlFor="onboarding-nome"
                    className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1"
                  >
                    Como gostaria de ser chamado
                  </label>
                  <div className="relative group">
                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-indigo-500 transition-colors">
                      <UserIcon className="h-5 w-5" />
                    </div>
                    <Input
                      id="onboarding-nome"
                      value={nome}
                      onChange={(e) => {
                        setNome(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Ex: João Silva"
                      className="h-13 pl-12 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all text-base font-bold"
                      required
                      autoFocus
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="onboarding-telefone"
                    className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1"
                  >
                    Telefone / WhatsApp (com DDD)
                  </label>
                  <div className="relative group">
                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-indigo-500 transition-colors">
                      <Phone className="h-5 w-5" />
                    </div>
                    <Input
                      id="onboarding-telefone"
                      type="tel"
                      inputMode="tel"
                      value={telefone}
                      onChange={(e) => {
                        setTelefone(formatPhoneBR(e.target.value));
                        if (error) setError(null);
                      }}
                      placeholder="(11) 99999-9999"
                      className="h-13 pl-12 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all text-base font-bold"
                      required
                    />
                  </div>
                </div>

                {error && (
                  <p className="text-sm font-bold text-red-500 ml-1">
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={loading || !nome.trim()}
                  className="w-full h-14 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl shadow-xl shadow-indigo-500/20 font-black text-base sm:text-lg transition-all active:scale-[0.98]"
                >
                  {loading ? 'SALVANDO...' : 'CONFIRMAR E CONTINUAR'}
                  <ChevronRight className="ml-2 h-5 w-5" />
                </Button>
              </form>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-300 text-left">
              <div className="space-y-3">
                <div className="flex justify-center">
                  <div className="w-14 h-14 bg-indigo-50 dark:bg-indigo-900/20 rounded-2xl flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                    {vehicleCategory === 'motorcycle' ? (
                      <Bike className="h-9 w-9" />
                    ) : vehicleCategory === 'truck' ? (
                      <Truck className="h-9 w-9" />
                    ) : (
                      <Car className="h-9 w-9" />
                    )}
                  </div>
                </div>
                <div className="space-y-1 text-center">
                  <h2 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white leading-tight">
                    Seu Veículo 🚗
                  </h2>
                  <p className="text-sm sm:text-base text-gray-500 dark:text-gray-400 font-medium">
                    Para calcularmos seu lucro real, informe qual veículo você utiliza.
                  </p>
                </div>
              </div>

              <form onSubmit={handleSaveVehicle} className="space-y-4">
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1">
                      Modelo do Veículo
                    </label>
                    <Input
                      value={vehicleName}
                      onChange={(e) => setVehicleName(e.target.value)}
                      placeholder="Ex: Fiat Cronos 1.3"
                      className={cn(
                        'h-12 rounded-xl bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800',
                        error && 'border-red-500 ring-2 ring-red-500/10',
                      )}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1">
                        Tipo de Veículo
                      </label>
                      <CustomSelect
                        value={vehicleCategory}
                        onChange={(val) => setVehicleCategory(val as any)}
                        options={[
                          { value: 'car', label: 'Carro' },
                          { value: 'motorcycle', label: 'Moto' },
                          { value: 'truck', label: 'Caminhão' },
                          { value: 'other', label: 'Outro' },
                        ]}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1">
                        Posse
                      </label>
                      <CustomSelect
                        value={ownershipType}
                        onChange={(val) => setOwnershipType(val as any)}
                        options={[
                          { value: 'own', label: 'Próprio' },
                          { value: 'rented', label: 'Alugado' },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1">
                      Combustível / Energia
                    </label>
                    <CustomSelect
                      value={fuelType}
                      onChange={(val) => setFuelType(val as FuelType)}
                      options={[
                        { value: 'gasolina', label: 'Gasolina' },
                        { value: 'etanol', label: 'Álcool / Etanol' },
                        { value: 'diesel', label: 'Diesel' },
                        { value: 'flex', label: 'Flex (Gasolina/Álcool)' },
                        { value: 'gnv', label: 'GNV' },
                        { value: 'eletrico', label: 'Elétrico (kWh)' },
                      ]}
                    />
                  </div>

                  {fuelType === 'eletrico' && (
                    <div className="space-y-1.5 p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-800/40">
                      <label className="text-xs font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-400 ml-1 flex items-center gap-1.5">
                        <Zap className="h-3.5 w-3.5" />
                        Tarifa Residencial R$/kWh (Opcional)
                      </label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={homeEnergyRateStr}
                        onChange={(e) => setHomeEnergyRateStr(formatCurrencyInput(e.target.value))}
                        placeholder="Ex: R$ 0,90"
                        className="h-11 rounded-xl bg-white dark:bg-gray-900 border-emerald-200 dark:border-emerald-800/50"
                      />
                      <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                        Para recargas em casa calculadas automaticamente. Pode deixar em branco se preferir.
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1">
                        Placa (Opcional)
                      </label>
                      <Input
                        value={vehiclePlate}
                        onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                        placeholder="ABC-1234"
                        className="h-12 rounded-xl bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1">
                        KM Atual
                      </label>
                      <Input
                        type="number"
                        value={initialOdometer}
                        onChange={(e) => setInitialOdometer(e.target.value)}
                        placeholder="0"
                        className="h-12 rounded-xl bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800"
                      />
                    </div>
                  </div>
                </div>

                {error && (
                  <p className="text-xs font-bold text-red-500 ml-1">
                    {error}
                  </p>
                )}

                <div className="pt-2 flex flex-col gap-2">
                  <Button
                    type="submit"
                    disabled={loading || !vehicleName.trim()}
                    className="w-full h-14 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl shadow-xl shadow-indigo-500/20 font-black text-base sm:text-lg transition-all active:scale-[0.98]"
                  >
                    {loading ? 'CADASTRANDO...' : 'CADASTRAR VEÍCULO'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={skipVehicle}
                    className="w-full h-11 text-gray-400 hover:text-gray-600 font-bold uppercase tracking-widest text-[10px]"
                  >
                    Não tenho esses dados agora, pular passo
                  </Button>
                </div>
              </form>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
              <div className="space-y-2 text-center sm:text-left">
                <h2 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white leading-tight">
                  Cadastre uma Categoria 🏷️
                </h2>
                <p className="text-sm sm:text-base text-gray-500 dark:text-gray-400 font-medium">
                  Crie sua primeira categoria personalizada (ex: Uber, 99, Alimentação) para organizar seus lançamentos.
                </p>
              </div>

              <form onSubmit={handleSaveCategory} className="space-y-5">
                <div className="space-y-2">
                  <label
                    htmlFor="onboarding-categoria-nome"
                    className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1"
                  >
                    Nome da Categoria
                  </label>
                  <Input
                    id="onboarding-categoria-nome"
                    type="text"
                    value={categoryName}
                    onChange={(e) => {
                      setCategoryName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Ex: Uber, 99, Alimentação..."
                    className="h-12 text-base rounded-xl bg-gray-50 dark:bg-gray-800/50 border-gray-200 dark:border-gray-800"
                    required
                    autoFocus
                  />
                  {firstCategorySuggestions.length > 0 && (
                    <div className="pt-1 space-y-1.5">
                      <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 block">
                        Sugestões rápidas (Receita):
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {firstCategorySuggestions.map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            onClick={() => {
                              setCategoryName(suggestion);
                              setCategoryType('receita');
                              if (error) setError(null);
                            }}
                            className={cn(
                              'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer',
                              categoryName.trim().toLowerCase() === suggestion.toLowerCase() &&
                                categoryType === 'receita'
                                ? 'border-[#10B981] bg-emerald-50 dark:bg-emerald-900/30 text-[#059568] dark:text-[#10B981]'
                                : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 text-gray-700 dark:text-gray-200 hover:border-emerald-300 dark:hover:border-emerald-700',
                            )}
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400 ml-1 block">
                    Tipo da Categoria
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setCategoryType('despesa');
                        if (error) setError(null);
                      }}
                      className={cn(
                        'flex flex-col items-center justify-center p-4 rounded-2xl border-2 transition-all gap-2 cursor-pointer',
                        categoryType === 'despesa'
                          ? 'border-[#EF4444] bg-red-50 dark:bg-red-900/20 text-[#EF4444]'
                          : 'border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-500 hover:border-red-200 dark:hover:border-red-900/40',
                      )}
                    >
                      <Tag className="h-6 w-6" />
                      <span className="font-bold text-sm">Despesa</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCategoryType('receita');
                        if (error) setError(null);
                      }}
                      className={cn(
                        'flex flex-col items-center justify-center p-4 rounded-2xl border-2 transition-all gap-2 cursor-pointer',
                        categoryType === 'receita'
                          ? 'border-[#10B981] bg-emerald-50 dark:bg-emerald-900/20 text-[#10B981]'
                          : 'border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-500 hover:border-emerald-200 dark:hover:border-emerald-900/40',
                      )}
                    >
                      <Tag className="h-6 w-6" />
                      <span className="font-bold text-sm">Receita</span>
                    </button>
                  </div>
                </div>

                {error && (
                  <p className="text-sm font-bold text-red-500 ml-1">
                    {error}
                  </p>
                )}

                <div className="pt-2 flex flex-col gap-2">
                  <Button
                    type="submit"
                    disabled={loading || !categoryName.trim() || !categoryType}
                    className="w-full h-14 bg-[#F59E0B] hover:bg-[#D97706] text-white rounded-2xl shadow-xl shadow-amber-500/20 font-black text-base sm:text-lg transition-all active:scale-[0.98] group"
                  >
                    {loading ? 'SALVANDO...' : 'CRIAR CATEGORIA E IR PARA INÍCIO'}
                    <ArrowRight className="ml-2 h-5 w-5 group-hover:translate-x-1 transition-transform" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={onComplete}
                    className="w-full h-11 text-gray-400 hover:text-gray-600 font-bold uppercase tracking-widest text-[10px]"
                  >
                    Pular e ir para a tela inicial
                  </Button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Footer info icon for all steps */}
        <div className="p-4 bg-gray-50/50 dark:bg-gray-800/30 flex justify-center border-t border-gray-100 dark:border-gray-800 shrink-0">
          <p className="text-[10px] text-gray-400 font-medium flex items-center gap-1.5 uppercase tracking-widest">
            <Info className="h-3 w-3" />
            Configuração rápida inicial DriveCash
          </p>
        </div>
      </div>
    </div>
  );
}
