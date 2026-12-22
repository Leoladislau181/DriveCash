export type TipoLancamento = 'receita' | 'despesa' | 'pessoal';

export interface Categoria {
  id: string;
  user_id: string;
  nome: string;
  tipo: TipoLancamento;
  is_system_default?: boolean;
  is_deductible?: boolean;
  created_at: string;
}

export type VehicleOwnershipType = 'paid_off' | 'financed' | 'rented';
export type RentalBillingPeriod = 'weekly' | 'monthly';

export interface Vehicle {
  id: string;
  user_id: string;
  name: string;
  plate: string;
  type: 'own' | 'rented';
  ownership_type?: VehicleOwnershipType;
  vehicle_category?: 'car' | 'motorcycle' | 'truck' | 'other';
  status: 'active' | 'sold' | 'deactivated';
  initial_odometer: number;
  fuel_type?: FuelType;
  home_energy_rate?: number;
  // Paid-off optional fields
  estimated_value?: number;
  purchase_date?: string;
  // Financed fields
  installment_value?: number;
  installments_total?: number;
  installments_paid?: number;
  payment_due_day?: number;
  down_payment?: number;
  total_vehicle_value?: number;
  // Rented contract fields
  contract_value?: number;
  contract_start_date?: string;
  contract_end_date?: string;
  contract_initial_km?: number;
  contract_km_limit?: number;
  rental_billing_period?: RentalBillingPeriod;
  rental_due_day?: number;
  excess_km_rate?: number;
  rental_company?: string;
  profit_goal?: number;
  maintenance_reserve?: number;
  created_at: string;
}

export interface Manutencao {
  id: string;
  user_id: string;
  vehicle_id: string;
  tipo: string;
  intervalo_km: number;
  ultimo_km_realizado: number;
  aviso_km_antes: number;
  created_at: string;
  updated_at?: string;
  syncStatus?: 'pending' | 'failed';
  syncError?: string;
  offlineQueueId?: string;
}

export type InsuranceBillingType = 'monthly_recurring' | 'annual_installments';
export type InsuranceStatus = 'active' | 'ended';

export interface VehicleInsurance {
  id: string;
  user_id: string;
  vehicle_id: string;
  insurer: string;
  billing_type: InsuranceBillingType;
  monthly_amount?: number;
  annual_total?: number;
  installments_count?: number;
  due_day: number;
  start_date: string;
  end_date?: string;
  status: InsuranceStatus;
  ended_at?: string;
  created_at: string;
  updated_at?: string;
  syncStatus?: 'pending' | 'failed';
  syncError?: string;
  offlineQueueId?: string;
}

export interface WorkShift {
  id: string;
  user_id: string;
  vehicle_id: string;
  type: 'work' | 'personal';
  date: string;
  start_time: string;
  end_time?: string;
  odometer?: number; // Legacy, keeping for backwards compatibility during migration
  start_odometer?: number;
  end_odometer?: number;
  status?: 'open' | 'paused' | 'closed';
  paused_at?: string;
  pause_duration_minutes?: number;
  goal?: number;
  observacao?: string;
  group_id?: string;
  created_at: string;
  syncStatus?: 'pending' | 'failed';
  syncError?: string;
  offlineQueueId?: string;
}

export type FuelType = 'gasolina' | 'etanol' | 'diesel' | 'flex' | 'gnv' | 'eletrico';

export type LancamentoStatus = 'realized' | 'planned';

export type PlannedTransactionSource = 'manual' | 'vehicle_rental' | 'vehicle_financing' | 'vehicle_insurance';

export interface Lancamento {
  id: string;
  user_id: string;
  tipo: TipoLancamento;
  categoria_id: string;
  valor: number;
  data: string;
  observacao: string;
  status?: LancamentoStatus;
  planned_source?: PlannedTransactionSource;
  planned_key?: string;
  created_at: string;
  categorias?: Categoria; // Joined data
  vehicle_id?: string;
  shift_id?: string;
  odometer?: number;
  fuel_liters?: number;
  fuel_price_per_liter?: number;
  fuel_type?: FuelType;
  is_full_tank?: boolean;
  group_id?: string;
  odometro_receita?: number;
  km_rodados?: number;
  vehicles?: Vehicle; // Joined data
  syncStatus?: 'pending' | 'failed';
  syncError?: string;
  offlineQueueId?: string;
}

export interface SupportTicket {
  id: string;
  user_id: string;
  subject: string;
  status: 'open' | 'in_progress' | 'resolved';
  priority: 'low' | 'normal' | 'high';
  created_at: string;
  updated_at: string;
  user?: User; // Joined data
}

export interface SupportMessage {
  id: string;
  ticket_id: string;
  user_id: string;
  message: string;
  is_admin_reply: boolean;
  created_at: string;
}

export interface PaymentReceipt {
  id: string;
  user_id: string;
  plan: 'monthly' | 'yearly';
  status: 'pending' | 'approved' | 'rejected';
  receipt_data: string;
  rejection_reason?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface ReferralRecord {
  id: string;
  referrer_id: string;
  referrer_code?: string;
  referred_id: string;
  referred_name: string;
  lancamentos_count: number;
  last_lancamento_id?: string;
  rewarded: boolean;
  bonus_requested?: boolean;
  bonus_requested_at?: string;
  created_at: string;
  updated_at: string;
}

export type BannerAudience = 'all' | 'free' | 'premium';
export type BannerTone = 'info' | 'promo' | 'warning';

export interface AppSettings {
  monthly_price: number;
  yearly_price: number;
  pix_key: string;
  pix_key_label?: string;
  referral_bonus_days: number;
  referred_bonus_days?: number;
  banner_enabled: boolean;
  banner_title?: string;
  banner_message?: string;
  banner_image_url?: string;
  banner_link_url?: string;
  banner_as_modal?: boolean;
  banner_audience: BannerAudience;
  banner_tone: BannerTone;
  banner_updated_at?: string;
  updated_by?: string;
  updated_at?: string;
}

export interface LegalSettings {
  privacy_text: string;
  terms_text: string;
  privacy_updated_at: string;
  terms_updated_at: string;
  version: number;
  updated_at?: string;
}

export type AdminAuditAction =
  | 'payment_approved'
  | 'payment_rejected'
  | 'premium_adjusted'
  | 'premium_date_set'
  | 'premium_removed'
  | 'user_blocked'
  | 'user_unblocked'
  | 'user_deleted'
  | 'admin_promoted'
  | 'admin_demoted'
  | 'referral_bonus_released'
  | 'settings_updated'
  | 'banner_updated'
  | 'legal_updated'
  | 'premium_origin_updated';

export interface AdminAuditLog {
  id: string;
  action: AdminAuditAction;
  actor_id: string;
  actor_email: string;
  target_user_id?: string;
  target_label?: string;
  details: string;
  created_at: string;
}

export type PremiumActivationOrigin = 'payment' | 'referral' | 'manual_bonus' | 'test';
export type PremiumActivationDisplayOrigin = PremiumActivationOrigin | 'unclassified';

export interface PremiumActivation {
  id: string;
  user_id: string;
  user_label?: string;
  origin: PremiumActivationOrigin;
  days_granted: number;
  new_premium_until?: string;
  amount?: number | null;
  plan?: 'monthly' | 'yearly' | 'custom';
  receipt_id?: string;
  referral_id?: string;
  granted_by: string;
  granted_by_email?: string;
  note?: string;
  activated_at?: string;
  created_at: string;
  updated_at: string;
}

export interface UserPreferences {
  modulo_pessoal?: boolean;
  modulo_turnos?: boolean;
  modulo_abastecimento_detalhado?: boolean;
  modulo_multiplas_categorias?: boolean;
  alerta_manutencao?: boolean;
  modulo_importacao?: boolean;
  tema_escuro?: boolean;
}

export interface User {
  id: string;
  email: string;
  nome?: string;
  telefone?: string;
  foto_url?: string;
  referral_code?: string;
  referred_by?: string;
  referred_bonus_days_snapshot?: number;
  premium_until?: string;
  premium_status?: 'active' | 'pending' | 'none';
  premium_plan?: 'monthly' | 'yearly';
  payment_receipt_id?: string;
  payment_receipt_url?: string;
  was_premium_before_renewal?: boolean;
  last_rewarded_referral_id?: string;
  role?: 'user' | 'admin';
  status?: 'active' | 'blocked';
  preferences?: UserPreferences;
  legal_accepted_version?: number;
  legal_accepted_at?: string;
  created_at?: string;
  vehicle_count?: number;
  lancamentos_count?: number;
  total_movimentado?: number;
  last_lancamento_at?: string;
}

export interface CalculatorGoal {
  id: string;
  user_id: string;
  vehicle_id: string;
  mode: 'weekly' | 'monthly';
  days_per_week: number;
  km_per_day: number;
  profit_goal: number;
  fuel_price: number;
  consumption: number;
  other_fixed: number;
  min_price_per_km: number;
  total_revenue_needed: number;
  daily_gross_target: number;
  start_date: string;
  end_date: string;
  created_at: string;
  ownership_type_snapshot?: VehicleOwnershipType;
  vehicle_cost_period?: number;
  insurance_cost_period?: number;
  depreciation_percent?: number;
  maintenance_reserve_per_km?: number;
  break_even_price_per_km?: number;
  fuel_type_simulated?: Exclude<FuelType, 'flex'>;
  vehicles?: Vehicle;
}
