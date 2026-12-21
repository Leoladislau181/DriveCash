import type { RentalBillingPeriod, Vehicle, VehicleOwnershipType } from '@/types';

export interface VehicleOwnershipOption {
  value: VehicleOwnershipType;
  label: string;
  shortLabel: string;
}

export const VEHICLE_OWNERSHIP_OPTIONS: VehicleOwnershipOption[] = [
  { value: 'paid_off', label: 'Próprio quitado', shortLabel: 'Quitado' },
  { value: 'financed', label: 'Próprio financiado', shortLabel: 'Financiado' },
  { value: 'rented', label: 'Alugado', shortLabel: 'Alugado' },
];

export const RENTAL_BILLING_PERIOD_OPTIONS: { value: RentalBillingPeriod; label: string }[] = [
  { value: 'weekly', label: 'Semanal' },
  { value: 'monthly', label: 'Mensal' },
];

export const MAX_INSTALLMENTS_COUNT = 600;

/**
 * Resolves the ownership type for both new and legacy vehicles.
 * Legacy vehicles with `type: 'own'` and no `ownership_type` are treated as `'paid_off'`.
 */
export function resolveVehicleOwnershipType(
  vehicle: Pick<Vehicle, 'type' | 'ownership_type'>,
): VehicleOwnershipType {
  if (
    vehicle.ownership_type === 'paid_off' ||
    vehicle.ownership_type === 'financed' ||
    vehicle.ownership_type === 'rented'
  ) {
    return vehicle.ownership_type;
  }
  return vehicle.type === 'rented' ? 'rented' : 'paid_off';
}

/**
 * Maps the 3-way ownership type back to the legacy `type` field (`'own' | 'rented'`)
 * so reports, calculator, and existing logic remain completely unchanged.
 */
export function ownershipTypeToLegacyType(ownership: VehicleOwnershipType): 'own' | 'rented' {
  return ownership === 'rented' ? 'rented' : 'own';
}

/**
 * Discreet short badge label shown on vehicle cards.
 */
export function getVehicleOwnershipLabel(ownership: VehicleOwnershipType): string {
  switch (ownership) {
    case 'financed':
      return 'Financiado';
    case 'rented':
      return 'Alugado';
    case 'paid_off':
    default:
      return 'Quitado';
  }
}

/**
 * Full human-readable label for the ownership option.
 */
export function getVehicleOwnershipFullLabel(ownership: VehicleOwnershipType): string {
  switch (ownership) {
    case 'financed':
      return 'Próprio financiado';
    case 'rented':
      return 'Alugado';
    case 'paid_off':
    default:
      return 'Próprio quitado';
  }
}

/**
 * Returns the contract value label clearly indicating the billing periodicity.
 */
export function getContractValueLabel(period?: RentalBillingPeriod | ''): string {
  if (period === 'weekly') return 'Valor do Contrato (por semana)';
  if (period === 'monthly') return 'Valor do Contrato (por mês)';
  return 'Valor do Contrato';
}

export function getRentalBillingPeriodLabel(period?: RentalBillingPeriod | ''): string {
  if (period === 'weekly') return 'Semanal';
  if (period === 'monthly') return 'Mensal';
  return '-';
}

export interface FinancingSummary {
  hasData: boolean;
  installmentValue: number;
  totalInstallments: number;
  paidInstallments: number;
  remainingInstallments: number;
  remainingAmount: number;
  dueDay: number | null;
}

/**
 * Calculates remaining installments and total remaining balance for financed vehicles.
 * Total remaining = installment_value * remaining_installments.
 */
export function calculateFinancingSummary(
  vehicle: Pick<
    Vehicle,
    'installment_value' | 'installments_total' | 'installments_paid' | 'payment_due_day'
  >,
): FinancingSummary {
  const installmentValue =
    typeof vehicle.installment_value === 'number' && Number.isFinite(vehicle.installment_value)
      ? Math.max(0, vehicle.installment_value)
      : 0;
  const totalInstallments =
    typeof vehicle.installments_total === 'number' && Number.isFinite(vehicle.installments_total)
      ? Math.max(0, Math.floor(vehicle.installments_total))
      : 0;
  const paidInstallments =
    typeof vehicle.installments_paid === 'number' && Number.isFinite(vehicle.installments_paid)
      ? Math.max(0, Math.floor(vehicle.installments_paid))
      : 0;

  const remainingInstallments = Math.max(0, totalInstallments - paidInstallments);
  const remainingAmount = Math.round(installmentValue * remainingInstallments * 100) / 100;
  const dueDay =
    typeof vehicle.payment_due_day === 'number' &&
    Number.isInteger(vehicle.payment_due_day) &&
    vehicle.payment_due_day >= 1 &&
    vehicle.payment_due_day <= 31
      ? vehicle.payment_due_day
      : null;

  const hasData =
    vehicle.installments_total !== undefined &&
    vehicle.installments_total !== null &&
    totalInstallments > 0;

  return {
    hasData,
    installmentValue,
    totalInstallments,
    paidInstallments,
    remainingInstallments,
    remainingAmount,
    dueDay,
  };
}

export interface VehicleOwnershipValidationInput {
  // Paid off
  estimatedValue?: number | null;
  purchaseDate?: string | null;
  // Financed
  installmentValue?: number | null;
  installmentsTotal?: number | null;
  installmentsPaid?: number | null;
  paymentDueDay?: number | null;
  downPayment?: number | null;
  totalVehicleValue?: number | null;
  // Rented
  contractValue?: number | null;
  contractInitialKm?: number | null;
  contractKmLimit?: number | null;
  rentalBillingPeriod?: RentalBillingPeriod | '' | null;
  rentalDueDay?: number | null;
  excessKmRate?: number | null;
  rentalCompany?: string | null;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

function isInvalidNonNegativeNumber(value: number | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  return !Number.isFinite(value) || value < 0;
}

function isInvalidIntegerInRange(
  value: number | null | undefined,
  min: number,
  max: number,
): boolean {
  if (value === null || value === undefined) return false;
  return !Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max;
}

/**
 * Validates ownership-specific fields with plain Portuguese error messages.
 * Always validates any populated numeric/date fields across all ownership types
 * so preserved hidden data never breaks saving.
 */
export function validateVehicleOwnershipFields(
  ownership: VehicleOwnershipType,
  input: VehicleOwnershipValidationInput,
): ValidationResult {
  // Paid-off validations (optional)
  if (isInvalidNonNegativeNumber(input.estimatedValue)) {
    return { valid: false, error: 'O valor estimado do veículo não pode ser negativo.' };
  }
  if (input.purchaseDate && input.purchaseDate.length > 20) {
    return { valid: false, error: 'A data de compra informada é inválida.' };
  }

  // Financed validations
  if (ownership === 'financed') {
    if (input.installmentValue === null || input.installmentValue === undefined) {
      return { valid: false, error: 'Informe o valor da parcela do financiamento.' };
    }
    if (input.installmentsTotal === null || input.installmentsTotal === undefined) {
      return { valid: false, error: 'Informe o número total de parcelas.' };
    }
    if (input.installmentsPaid === null || input.installmentsPaid === undefined) {
      return { valid: false, error: 'Informe quantas parcelas já foram pagas.' };
    }
    if (input.paymentDueDay === null || input.paymentDueDay === undefined) {
      return { valid: false, error: 'Informe o dia de vencimento da parcela (1 a 31).' };
    }
  }

  if (isInvalidNonNegativeNumber(input.installmentValue)) {
    return { valid: false, error: 'O valor da parcela não pode ser negativo.' };
  }
  if (input.installmentsTotal !== null && input.installmentsTotal !== undefined) {
    if (
      !Number.isFinite(input.installmentsTotal) ||
      !Number.isInteger(input.installmentsTotal) ||
      input.installmentsTotal < 0 ||
      input.installmentsTotal > MAX_INSTALLMENTS_COUNT
    ) {
      return {
        valid: false,
        error: `O número total de parcelas deve ser um número inteiro entre 1 e ${MAX_INSTALLMENTS_COUNT}.`,
      };
    }
    if (ownership === 'financed' && input.installmentsTotal < 1) {
      return {
        valid: false,
        error: 'O número total de parcelas deve ser pelo menos 1.',
      };
    }
  }
  if (input.installmentsPaid !== null && input.installmentsPaid !== undefined) {
    if (isInvalidIntegerInRange(input.installmentsPaid, 0, MAX_INSTALLMENTS_COUNT)) {
      return {
        valid: false,
        error: `As parcelas já pagas devem ser um número inteiro entre 0 e ${MAX_INSTALLMENTS_COUNT}.`,
      };
    }
  }
  if (
    input.installmentsTotal !== null &&
    input.installmentsTotal !== undefined &&
    input.installmentsPaid !== null &&
    input.installmentsPaid !== undefined &&
    input.installmentsPaid > input.installmentsTotal
  ) {
    return {
      valid: false,
      error: 'As parcelas já pagas não podem ser maiores que o total de parcelas.',
    };
  }
  if (isInvalidIntegerInRange(input.paymentDueDay, 1, 31)) {
    return {
      valid: false,
      error: 'O dia de vencimento da parcela deve estar entre 1 e 31.',
    };
  }
  if (isInvalidNonNegativeNumber(input.downPayment)) {
    return { valid: false, error: 'O valor de entrada não pode ser negativo.' };
  }
  if (isInvalidNonNegativeNumber(input.totalVehicleValue)) {
    return { valid: false, error: 'O valor total do veículo não pode ser negativo.' };
  }

  // Rented validations
  if (isInvalidNonNegativeNumber(input.contractValue)) {
    return { valid: false, error: 'O valor do contrato não pode ser negativo.' };
  }
  if (isInvalidNonNegativeNumber(input.contractInitialKm)) {
    return { valid: false, error: 'O KM inicial do contrato não pode ser negativo.' };
  }
  if (isInvalidNonNegativeNumber(input.contractKmLimit)) {
    return { valid: false, error: 'A franquia de KM não pode ser negativa.' };
  }
  if (
    input.rentalBillingPeriod &&
    input.rentalBillingPeriod !== 'weekly' &&
    input.rentalBillingPeriod !== 'monthly'
  ) {
    return { valid: false, error: 'Selecione uma periodicidade válida (Semanal ou Mensal).' };
  }
  if (isInvalidIntegerInRange(input.rentalDueDay, 1, 31)) {
    return {
      valid: false,
      error: 'O dia de vencimento do aluguel deve estar entre 1 e 31.',
    };
  }
  if (isInvalidNonNegativeNumber(input.excessKmRate)) {
    return { valid: false, error: 'O valor do km excedente não pode ser negativo.' };
  }
  if (input.rentalCompany && input.rentalCompany.length > 100) {
    return { valid: false, error: 'O nome da locadora pode ter no máximo 100 caracteres.' };
  }

  return { valid: true };
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns true when a rented vehicle has a contract_end_date strictly before todayStr.
 */
export function isVehicleContractExpired(
  vehicle: Pick<Vehicle, 'type' | 'ownership_type' | 'contract_end_date'>,
  todayStr: string = getLocalTodayIso(),
): boolean {
  if (resolveVehicleOwnershipType(vehicle) !== 'rented') return false;
  const rawEnd = vehicle.contract_end_date?.trim().slice(0, 10);
  if (!rawEnd || !/^\d{4}-\d{2}-\d{2}$/.test(rawEnd)) return false;
  return rawEnd < todayStr;
}

/**
 * Returns true when a vehicle is active and its rental contract (if rented) is not expired.
 * Inactive or expired vehicles remain in historical records and filters, just hidden from new-entry selectors.
 */
export function isVehicleAvailableForNewSelection(
  vehicle: Pick<Vehicle, 'status' | 'type' | 'ownership_type' | 'contract_end_date'>,
  todayStr: string = getLocalTodayIso(),
): boolean {
  if (vehicle.status && vehicle.status !== 'active') return false;
  return !isVehicleContractExpired(vehicle, todayStr);
}

/**
 * Insurance is strictly for active own vehicles (paid_off or financed).
 * Rented, inactive, or expired vehicles are excluded.
 */
export function isVehicleEligibleForInsurance(
  vehicle: Pick<Vehicle, 'status' | 'type' | 'ownership_type' | 'contract_end_date'>,
  todayStr: string = getLocalTodayIso(),
): boolean {
  if (!isVehicleAvailableForNewSelection(vehicle, todayStr)) return false;
  return resolveVehicleOwnershipType(vehicle) !== 'rented';
}

