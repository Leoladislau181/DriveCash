import { describe, expect, it } from 'vitest';
import {
  calculateFinancingSummary,
  getContractValueLabel,
  getRentalBillingPeriodLabel,
  getVehicleOwnershipFullLabel,
  getVehicleOwnershipLabel,
  isVehicleAvailableForNewSelection,
  isVehicleContractExpired,
  isVehicleEligibleForInsurance,
  ownershipTypeToLegacyType,
  resolveVehicleOwnershipType,
  validateVehicleOwnershipFields,
} from './vehicleOwnership';
import { docToVehicle } from './firestoreHelpers';

describe('vehicleOwnership helpers', () => {
  it('resolves legacy vehicles without ownership_type properly', () => {
    expect(resolveVehicleOwnershipType({ type: 'own' })).toBe('paid_off');
    expect(resolveVehicleOwnershipType({ type: 'rented' })).toBe('rented');
    expect(resolveVehicleOwnershipType({ type: 'own', ownership_type: 'financed' })).toBe('financed');
    expect(resolveVehicleOwnershipType({ type: 'own', ownership_type: 'paid_off' })).toBe('paid_off');
    expect(resolveVehicleOwnershipType({ type: 'rented', ownership_type: 'rented' })).toBe('rented');
  });

  it('maps ownership types to legacy type field without breaking reports/calculator', () => {
    expect(ownershipTypeToLegacyType('paid_off')).toBe('own');
    expect(ownershipTypeToLegacyType('financed')).toBe('own');
    expect(ownershipTypeToLegacyType('rented')).toBe('rented');
  });

  it('returns clear Portuguese labels for badges, options, and contract periodicity', () => {
    expect(getVehicleOwnershipLabel('paid_off')).toBe('Quitado');
    expect(getVehicleOwnershipLabel('financed')).toBe('Financiado');
    expect(getVehicleOwnershipLabel('rented')).toBe('Alugado');

    expect(getVehicleOwnershipFullLabel('paid_off')).toBe('Próprio quitado');
    expect(getVehicleOwnershipFullLabel('financed')).toBe('Próprio financiado');
    expect(getVehicleOwnershipFullLabel('rented')).toBe('Alugado');

    expect(getContractValueLabel('weekly')).toBe('Valor do Contrato (por semana)');
    expect(getContractValueLabel('monthly')).toBe('Valor do Contrato (por mês)');
    expect(getContractValueLabel('')).toBe('Valor do Contrato');

    expect(getRentalBillingPeriodLabel('weekly')).toBe('Semanal');
    expect(getRentalBillingPeriodLabel('monthly')).toBe('Mensal');
    expect(getRentalBillingPeriodLabel('')).toBe('-');
  });

  it('calculates remaining installments and total balance accurately', () => {
    const summary = calculateFinancingSummary({
      installment_value: 1200.5,
      installments_total: 48,
      installments_paid: 12,
      payment_due_day: 10,
    });
    expect(summary.hasData).toBe(true);
    expect(summary.remainingInstallments).toBe(36);
    expect(summary.remainingAmount).toBe(43218);
    expect(summary.dueDay).toBe(10);

    const paidOffSummary = calculateFinancingSummary({
      installment_value: 950,
      installments_total: 24,
      installments_paid: 24,
      payment_due_day: 5,
    });
    expect(paidOffSummary.remainingInstallments).toBe(0);
    expect(paidOffSummary.remainingAmount).toBe(0);

    const clampedSummary = calculateFinancingSummary({
      installment_value: 950,
      installments_total: 24,
      installments_paid: 30,
      payment_due_day: 99,
    });
    expect(clampedSummary.remainingInstallments).toBe(0);
    expect(clampedSummary.remainingAmount).toBe(0);
    expect(clampedSummary.dueDay).toBeNull();

    const emptySummary = calculateFinancingSummary({});
    expect(emptySummary.hasData).toBe(false);
    expect(emptySummary.remainingInstallments).toBe(0);
    expect(emptySummary.remainingAmount).toBe(0);
  });

  it('validates paid_off optional fields without requiring new fields', () => {
    expect(validateVehicleOwnershipFields('paid_off', {}).valid).toBe(true);
    expect(
      validateVehicleOwnershipFields('paid_off', {
        estimatedValue: 65000,
        purchaseDate: '2024-03-15',
      }).valid,
    ).toBe(true);
    expect(validateVehicleOwnershipFields('paid_off', { estimatedValue: -1 }).valid).toBe(false);
  });

  it('validates financed fields thoroughly with clear Portuguese errors', () => {
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 48,
        installmentsPaid: 10,
        paymentDueDay: 15,
        downPayment: 10000,
        totalVehicleValue: 68000,
      }).valid,
    ).toBe(true);

    expect(validateVehicleOwnershipFields('financed', {}).error).toMatch(/parcela/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 0,
        installmentsPaid: 0,
        paymentDueDay: 15,
      }).error,
    ).toMatch(/pelo menos 1/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 24,
        installmentsPaid: 25,
        paymentDueDay: 15,
      }).error,
    ).toMatch(/não podem ser maiores/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 24,
        installmentsPaid: 12,
        paymentDueDay: 0,
      }).error,
    ).toMatch(/entre 1 e 31/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 24,
        installmentsPaid: 12,
        paymentDueDay: 32,
      }).error,
    ).toMatch(/entre 1 e 31/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: -50,
        installmentsTotal: 24,
        installmentsPaid: 12,
        paymentDueDay: 10,
      }).error,
    ).toMatch(/negativo/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 24.5,
        installmentsPaid: 12,
        paymentDueDay: 10,
      }).error,
    ).toMatch(/inteiro/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 24,
        installmentsPaid: 12,
        paymentDueDay: 10,
        downPayment: -100,
      }).error,
    ).toMatch(/entrada/i);
    expect(
      validateVehicleOwnershipFields('financed', {
        installmentValue: 1200,
        installmentsTotal: 24,
        installmentsPaid: 12,
        paymentDueDay: 10,
        totalVehicleValue: -100,
      }).error,
    ).toMatch(/total do veículo/i);
  });

  it('validates rented fields and preserves validation for hidden fields', () => {
    expect(validateVehicleOwnershipFields('rented', {}).valid).toBe(true);
    expect(
      validateVehicleOwnershipFields('rented', {
        rentalBillingPeriod: 'weekly',
        contractValue: 750,
        rentalDueDay: 5,
        excessKmRate: 0.8,
        rentalCompany: 'Localiza',
      }).valid,
    ).toBe(true);
    expect(
      validateVehicleOwnershipFields('rented', {
        rentalDueDay: 35,
      }).error,
    ).toMatch(/entre 1 e 31/i);
    expect(
      validateVehicleOwnershipFields('rented', {
        excessKmRate: -0.5,
      }).error,
    ).toMatch(/km excedente/i);
    expect(
      validateVehicleOwnershipFields('rented', {
        rentalCompany: 'A'.repeat(101),
      }).error,
    ).toMatch(/100 caracteres/i);
    // Even while saving paid_off, invalid preserved financing due day is rejected
    expect(
      validateVehicleOwnershipFields('paid_off', {
        paymentDueDay: 40,
      }).error,
    ).toMatch(/entre 1 e 31/i);
  });

  it('maps all 13 new optional ownership fields in docToVehicle without breaking legacy docs', () => {
    const legacy = docToVehicle('v-legacy', {
      user_id: 'u1',
      name: 'Gol',
      plate: 'AAA-0001',
      type: 'own',
      status: 'active',
      initial_odometer: 10000,
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(legacy.ownership_type).toBeUndefined();
    expect(resolveVehicleOwnershipType(legacy)).toBe('paid_off');

    const full = docToVehicle('v-full', {
      user_id: 'u1',
      name: 'HB20',
      plate: 'BBB-0002',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 20000,
      estimated_value: 70000,
      purchase_date: '2025-05-01',
      installment_value: 1500,
      installments_total: 48,
      installments_paid: 12,
      payment_due_day: 10,
      down_payment: 15000,
      total_vehicle_value: 87000,
      rental_billing_period: 'weekly',
      rental_due_day: 5,
      excess_km_rate: 1.25,
      rental_company: 'Kovi',
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(full.ownership_type).toBe('financed');
    expect(full.estimated_value).toBe(70000);
    expect(full.purchase_date).toBe('2025-05-01');
    expect(full.installment_value).toBe(1500);
    expect(full.installments_total).toBe(48);
    expect(full.installments_paid).toBe(12);
    expect(full.payment_due_day).toBe(10);
    expect(full.down_payment).toBe(15000);
    expect(full.total_vehicle_value).toBe(87000);
    expect(full.rental_billing_period).toBe('weekly');
    expect(full.rental_due_day).toBe(5);
    expect(full.excess_km_rate).toBe(1.25);
    expect(full.rental_company).toBe('Kovi');
  });

  it('detects expired rental contracts accurately without affecting own vehicles', () => {
    expect(
      isVehicleContractExpired(
        { type: 'rented', ownership_type: 'rented', contract_end_date: '2026-12-20' },
        '2026-12-21',
      ),
    ).toBe(true);
    expect(
      isVehicleContractExpired(
        { type: 'rented', ownership_type: 'rented', contract_end_date: '2026-12-21' },
        '2026-12-21',
      ),
    ).toBe(false);
    expect(
      isVehicleContractExpired(
        { type: 'rented', ownership_type: 'rented', contract_end_date: '2027-01-10' },
        '2026-12-21',
      ),
    ).toBe(false);
    expect(
      isVehicleContractExpired(
        { type: 'rented', ownership_type: 'rented' },
        '2026-12-21',
      ),
    ).toBe(false);
    expect(
      isVehicleContractExpired(
        { type: 'own', ownership_type: 'paid_off', contract_end_date: '2020-01-01' },
        '2026-12-21',
      ),
    ).toBe(false);
  });

  it('filters vehicles for new-entry selectors and insurance eligibility', () => {
    const paidOffActive = { status: 'active' as const, type: 'own' as const, ownership_type: 'paid_off' as const };
    const financedActive = { status: 'active' as const, type: 'own' as const, ownership_type: 'financed' as const };
    const rentedActive = { status: 'active' as const, type: 'rented' as const, ownership_type: 'rented' as const, contract_end_date: '2027-06-01' };
    const rentedExpired = { status: 'active' as const, type: 'rented' as const, ownership_type: 'rented' as const, contract_end_date: '2026-11-30' };
    const paidOffInactive = { status: 'deactivated' as const, type: 'own' as const, ownership_type: 'paid_off' as const };
    const financedInactive = { status: 'sold' as const, type: 'own' as const, ownership_type: 'financed' as const };

    // New-entry selectors exclude inactive and expired contracts, keeping active own & rented
    expect(isVehicleAvailableForNewSelection(paidOffActive, '2026-12-21')).toBe(true);
    expect(isVehicleAvailableForNewSelection(financedActive, '2026-12-21')).toBe(true);
    expect(isVehicleAvailableForNewSelection(rentedActive, '2026-12-21')).toBe(true);
    expect(isVehicleAvailableForNewSelection(rentedExpired, '2026-12-21')).toBe(false);
    expect(isVehicleAvailableForNewSelection(paidOffInactive, '2026-12-21')).toBe(false);
    expect(isVehicleAvailableForNewSelection(financedInactive, '2026-12-21')).toBe(false);

    // Insurance strictly allows only active own vehicles (paid_off or financed)
    expect(isVehicleEligibleForInsurance(paidOffActive, '2026-12-21')).toBe(true);
    expect(isVehicleEligibleForInsurance(financedActive, '2026-12-21')).toBe(true);
    expect(isVehicleEligibleForInsurance(rentedActive, '2026-12-21')).toBe(false);
    expect(isVehicleEligibleForInsurance(rentedExpired, '2026-12-21')).toBe(false);
    expect(isVehicleEligibleForInsurance(paidOffInactive, '2026-12-21')).toBe(false);
    expect(isVehicleEligibleForInsurance(financedInactive, '2026-12-21')).toBe(false);
  });
});
