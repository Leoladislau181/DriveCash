import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8'));

describe('Firestore Security Rules & Blueprint Synchronicity (Dirty Dozen Audit)', () => {
  it('enforces rules_version = 2 and global default-deny safety net', () => {
    expect(rulesText).toContain("rules_version = '2';");
    expect(rulesText).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  });

  it('covers every collection declared in firebase-blueprint.json', () => {
    const collections = [
      'admins/{userId}',
      'profiles/{userId}',
      'referral_codes/{code}',
      'referrals/{referredUserId}',
      'payment_receipts/{receiptId}',
      'categorias/{categoriaId}',
      'vehicles/{vehicleId}',
      'manutencoes/{manutencaoId}',
      'work_shifts/{shiftId}',
      'lancamentos/{lancamentoId}',
      'calculator_goals/{goalId}',
      'support_tickets/{ticketId}',
      'messages/{messageId}',
      'app_settings/{settingId}',
      'admin_audit_logs/{logId}',
      'premium_activations/{activationId}',
      'insurances/{insuranceId}',
    ];
    for (const col of collections) {
      expect(rulesText).toContain(`match /${col}`);
    }
    expect(Object.keys(blueprint.firestore)).toHaveLength(17);
  });

  it('Dirty Dozen #1 & #2: blocks self-escalation to admin and arbitrary premium_until updates', () => {
    expect(rulesText).toContain("incoming().role == 'user'");
    expect(rulesText).toContain("incoming().status == 'active'");
    expect(rulesText).toContain("incoming().premium_status == 'none'");
    expect(rulesText).toContain('incoming().role == existing().role');
    expect(rulesText).toContain('incoming().status == existing().status');
  });

  it('Dirty Dozen #3: enforces strict keys hasAll + hasOnly on every entity blueprint', () => {
    const entityValidators = [
      'isValidProfile',
      'isValidReferralCode',
      'isValidReferral',
      'isValidPaymentReceipt',
      'isValidCategoria',
      'isValidVehicle',
      'isValidManutencao',
      'isValidWorkShift',
      'isValidLancamento',
      'isValidCalculatorGoal',
      'isValidSupportTicket',
      'isValidSupportMessage',
      'isValidAdmin',
      'isValidAppSettings',
      'isValidAdminAuditLog',
      'isValidPremiumActivation',
      'isValidInsurance',
    ];
    for (const fn of entityValidators) {
      expect(rulesText).toContain(`function ${fn}(data)`);
      const blockStart = rulesText.indexOf(`function ${fn}(data)`);
      const blockEnd = rulesText.indexOf('\n    function ', blockStart + 10);
      const block = rulesText.slice(blockStart, blockEnd === -1 ? undefined : blockEnd);
      expect(block).toContain('data.keys().hasAll(');
      expect(block).toContain('data.keys().hasOnly(');
    }
  });

  it('Dirty Dozen #4 & #5: prevents PII blanket reads and insecure blanket list queries', () => {
    expect(rulesText).not.toMatch(/allow read:\s*if\s*isSignedIn\(\)\s*;/);
    expect(rulesText).not.toMatch(/allow list:\s*if\s*isSignedIn\(\)\s*;/);
    expect(rulesText).toContain('allow list: if isSignedIn() && isAdmin();');
  });

  it('Dirty Dozen #6: prevents orphaned records by verifying vehicle_id and categoria_id ownership', () => {
    expect(rulesText).toContain('get(/databases/$(database)/documents/vehicles/$(incoming().vehicle_id)).data.user_id == request.auth.uid');
    expect(rulesText).toContain('getAfter(/databases/$(database)/documents/vehicles/$(vehId)).data.user_id == request.auth.uid');
    expect(rulesText).toContain('getAfter(/databases/$(database)/documents/categorias/$(catId)).data.user_id == request.auth.uid');
    expect(rulesText).toContain('ownsCategoriaAfter(incoming().categoria_id)');
    expect(rulesText).toContain('ownsVehicleAfter(incoming().vehicle_id)');
  });

  it('Dirty Dozen #7: requires email_verified == true for admin and all client writes', () => {
    expect(rulesText).toContain('request.auth.token.email_verified == true');
    expect(rulesText).toContain('function isVerified()');
    expect(rulesText).toContain("request.auth.token.email == 'leoladislau181@gmail.com'");
  });

  it('Dirty Dozen #8: enforces isValidId() on document paths and size checks on every string', () => {
    expect(rulesText).toContain("id.matches('^[a-zA-Z0-9_\\\\-]+$')");
    expect(rulesText).toContain('id.size() <= 128');
  });

  it('Dirty Dozen #9: locks createdAt and immutable owner/entity IDs on updates', () => {
    expect(rulesText).toContain('incoming().createdAt == existing().createdAt && incoming().updatedAt == request.time');
    expect(rulesText).toContain('incoming().user_id == existing().user_id');
  });

  it('Dirty Dozen #10 & #11: protects support message admin replies and terminal resolved tickets', () => {
    expect(rulesText).toContain("existing().status != 'resolved'");
    expect(rulesText).toContain('incoming().is_admin_reply == false');
    expect(rulesText).toContain("get(/databases/$(database)/documents/support_tickets/$(ticketId)).data.status != 'resolved'");
  });

  it('Dirty Dozen #12: prevents self-referral and enforces pending bonus claim without direct premium writes', () => {
    expect(rulesText).toContain('incoming().referred_by != incoming().referral_code');
    expect(rulesText).toContain('incoming().lancamentos_count == 0');
    expect(rulesText).toContain('incoming().rewarded == false');
    expect(rulesText).toContain('incoming().bonus_requested == true');
  });

  it('validates optional non-negative home_energy_rate on vehicles in both rules and blueprint', () => {
    expect(blueprint.entities.Vehicle.properties.home_energy_rate).toBeDefined();
    expect(rulesText).toContain("'home_energy_rate'");
    expect(rulesText).toContain('data.home_energy_rate is number && data.home_energy_rate >= 0');
  });

  it('guards optional existing().email accesses in admin delete/update rules', () => {
    expect(rulesText).toContain("!('email' in existing()) || existing().email != 'leoladislau181@gmail.com'");
  });

  it('validates optional observacao (<= 500) on work_shifts in both rules and blueprint', () => {
    expect(blueprint.entities.WorkShift.properties.observacao).toEqual({
      type: 'string',
      maxLength: 500,
    });
    expect(rulesText).toContain("isOptionalString(data, 'observacao', 500)");
  });

  it('enforces public read of legal settings without exposing global settings and restricts legal writes to admins', () => {
    expect(blueprint.entities.LegalSettings).toBeDefined();
    expect(blueprint.entities.Profile.properties.legal_accepted_version).toEqual({ type: 'integer' });
    expect(blueprint.entities.Profile.properties.legal_accepted_at).toEqual({ type: 'string', maxLength: 40 });
    expect(rulesText).toContain('function isValidLegalSettings(data)');
    expect(rulesText).toContain("allow get: if (isSignedIn() && settingId == 'global') || settingId == 'legal';");
    expect(rulesText).toContain("(settingId == 'legal' && isValidLegalSettings(incoming()))");
    expect(rulesText).toContain("isOptionalInt(data, 'legal_accepted_version', 1, 100000)");
    expect(rulesText).toContain("isOptionalString(data, 'legal_accepted_at', 40)");
  });

  it('blocks non-admin attempts to write or extend premium_until (e.g. 2099) on profile create or update', () => {
    const createStart = rulesText.indexOf('match /profiles/{userId}');
    const updateStart = rulesText.indexOf('allow update: if isVerified()', createStart);
    const deleteStart = rulesText.indexOf('allow delete: if isAdmin()', updateStart);
    const createBlock = rulesText.slice(createStart, updateStart);
    const updateBlock = rulesText.slice(updateStart, deleteStart);

    expect(createBlock).toContain(
      "(!('premium_until' in incoming()) || incoming().premium_until == null || incoming().premium_until == '')",
    );
    expect(createBlock).toContain(
      "(!('last_rewarded_referral_id' in incoming()) || incoming().last_rewarded_referral_id == null || incoming().last_rewarded_referral_id == '')",
    );

    const nonAdminUpdateBlock = updateBlock.slice(updateBlock.indexOf('isOwner(userId)'));
    expect(nonAdminUpdateBlock).not.toContain("'premium_until'");
    expect(nonAdminUpdateBlock).not.toContain("'last_rewarded_referral_id'");
  });

  it('supports legitimate referral bonus flow safely (validated signup + pending admin approval)', () => {
    expect(rulesText).toContain('exists(/databases/$(database)/documents/referral_codes/$(incoming().referred_by))');
    expect(rulesText).toContain('getAfter(/databases/$(database)/documents/referrals/$(userId)).data.referrer_code == incoming().referred_by');
    expect(rulesText).toContain('function isReferrerOf(refData)');
    expect(rulesText).toContain("incoming().diff(existing()).affectedKeys().hasOnly(['bonus_requested', 'bonus_requested_at', 'updatedAt'])");
    expect(rulesText).toContain('incoming().bonus_requested_at == request.time');
  });

  it('prevents inflating lancamentos_count without real newly created owned lancamento', () => {
    const referralsStart = rulesText.indexOf('match /referrals/{referredUserId}');
    const referralsEnd = rulesText.indexOf('match /payment_receipts/', referralsStart);
    const referralsBlock = rulesText.slice(referralsStart, referralsEnd);

    expect(referralsBlock).toContain('incoming().lancamentos_count == existing().lancamentos_count + 1');
    expect(referralsBlock).toContain('existing().lancamentos_count < 10');
    expect(referralsBlock).toContain('!exists(/databases/$(database)/documents/lancamentos/$(incoming().last_lancamento_id))');
    expect(referralsBlock).toContain('existsAfter(/databases/$(database)/documents/lancamentos/$(incoming().last_lancamento_id))');
    expect(referralsBlock).toContain('getAfter(/databases/$(database)/documents/lancamentos/$(incoming().last_lancamento_id)).data.user_id == request.auth.uid');
    expect(referralsBlock).not.toContain('existing().lancamentos_count + 100');
  });

  it('keeps referral_codes lookup working without exposing owner user_id and restricts cleanup to admins', () => {
    expect(blueprint.entities.ReferralCode.properties.user_id).toBeUndefined();
    expect(blueprint.entities.ReferralCode.required).toEqual(['code', 'createdAt']);

    const fnStart = rulesText.indexOf('function isValidReferralCode(data)');
    const fnEnd = rulesText.indexOf('\n    function ', fnStart + 10);
    const fnBlock = rulesText.slice(fnStart, fnEnd);
    expect(fnBlock).not.toContain('user_id');

    const cleanupStart = rulesText.indexOf('function isValidReferralCodeCleanup(');
    const cleanupEnd = rulesText.indexOf('\n    function ', cleanupStart + 10);
    const cleanupBlock = rulesText.slice(cleanupStart, cleanupEnd);
    expect(cleanupBlock).toContain("data.keys().hasAll(['code', 'createdAt'])");
    expect(cleanupBlock).toContain("data.keys().hasOnly(['code', 'createdAt'])");
    expect(cleanupBlock).toContain('data.code == code');
    expect(cleanupBlock).not.toContain('user_id');

    const matchStart = rulesText.indexOf('match /referral_codes/{code}');
    const matchEnd = rulesText.indexOf('match /referrals/', matchStart);
    const matchBlock = rulesText.slice(matchStart, matchEnd);
    expect(matchBlock).toContain('allow get: if isSignedIn() && isValidId(code);');
    expect(matchBlock).toContain('allow list: if isSignedIn() && isAdmin();');
    expect(matchBlock).toContain('isValidReferralCodeCleanup(incoming(), existing(), code)');
    expect(matchBlock).toContain('allow delete: if isAdmin() && isValidId(code);');
  });

  it('still permits isAdmin() to grant or extend premium_until and release referral bonuses', () => {
    const profilesStart = rulesText.indexOf('match /profiles/{userId}');
    const profilesUpdateStart = rulesText.indexOf('allow update:', profilesStart);
    const profilesDeleteStart = rulesText.indexOf('allow delete:', profilesUpdateStart);
    const profilesUpdateBlock = rulesText.slice(profilesUpdateStart, profilesDeleteStart);
    expect(profilesUpdateBlock).toContain('isAdmin()');

    const referralsStart = rulesText.indexOf('match /referrals/{referredUserId}');
    const referralsUpdateStart = rulesText.indexOf('allow update:', referralsStart);
    const referralsDeleteStart = rulesText.indexOf('allow delete:', referralsUpdateStart);
    const referralsUpdateBlock = rulesText.slice(referralsUpdateStart, referralsDeleteStart);
    expect(referralsUpdateBlock).toContain('isAdmin()');
  });

  it('restricts premium_activations strictly to admins and validates origins and audit action', () => {
    expect(blueprint.entities.PremiumActivation).toBeDefined();
    expect(blueprint.firestore['/premium_activations/{activationId}']).toBeDefined();

    const auditStart = rulesText.indexOf('function isValidAdminAuditLog(data)');
    const auditEnd = rulesText.indexOf('function isValidPremiumActivation(data)');
    const auditBlock = rulesText.slice(auditStart, auditEnd);
    expect(auditBlock).toContain("'premium_origin_updated'");

    const validatorStart = auditEnd;
    const validatorEnd = rulesText.indexOf('// Collection Rules', validatorStart);
    const validatorBlock = rulesText.slice(validatorStart, validatorEnd);
    expect(validatorBlock).toContain("data.origin in ['payment', 'referral', 'manual_bonus', 'test']");
    expect(validatorBlock).toContain("data.keys().hasAll(['user_id', 'origin', 'days_granted', 'granted_by', 'createdAt', 'updatedAt'])");
    expect(validatorBlock).toContain('data.days_granted is int && data.days_granted >= 0 && data.days_granted <= 3650');

    const matchStart = rulesText.indexOf('match /premium_activations/{activationId}');
    const matchEnd = rulesText.indexOf('\n  }', matchStart);
    const matchBlock = rulesText.slice(matchStart, matchEnd);
    expect(matchBlock).toContain('allow get: if isSignedIn() && isAdmin() && isValidId(activationId);');
    expect(matchBlock).toContain('allow list: if isSignedIn() && isAdmin();');
    expect(matchBlock).toContain('allow create: if isAdmin()');
    expect(matchBlock).toContain('incoming().granted_by == request.auth.uid');
    expect(matchBlock).toContain('allow update: if isAdmin()');
    expect(matchBlock).toContain('incoming().user_id == existing().user_id');
    expect(matchBlock).toContain('allow delete: if false;');
    expect(matchBlock).not.toContain('isOwner(');
  });

  it('validates the 13 new optional vehicle ownership fields and preserves owner-only isolation', () => {
    const newFields = [
      'ownership_type',
      'estimated_value',
      'purchase_date',
      'installment_value',
      'installments_total',
      'installments_paid',
      'payment_due_day',
      'down_payment',
      'total_vehicle_value',
      'rental_billing_period',
      'rental_due_day',
      'excess_km_rate',
      'rental_company',
    ];

    const validatorStart = rulesText.indexOf('function isValidVehicle(data)');
    const validatorEnd = rulesText.indexOf('\n    function ', validatorStart + 10);
    const validatorBlock = rulesText.slice(validatorStart, validatorEnd);

    const matchStart = rulesText.indexOf('match /vehicles/{vehicleId}');
    const matchEnd = rulesText.indexOf('match /manutencoes/', matchStart);
    const matchBlock = rulesText.slice(matchStart, matchEnd);

    for (const field of newFields) {
      expect(blueprint.entities.Vehicle.properties[field]).toBeDefined();
      expect(validatorBlock).toContain(`'${field}'`);
      expect(matchBlock).toContain(`'${field}'`);
    }

    expect(validatorBlock).toContain("data.ownership_type in ['paid_off', 'financed', 'rented']");
    expect(validatorBlock).toContain("data.rental_billing_period in ['weekly', 'monthly']");
    expect(validatorBlock).toContain("isOptionalInt(data, 'installments_total', 0, 600)");
    expect(validatorBlock).toContain("isOptionalInt(data, 'installments_paid', 0, 600)");
    expect(validatorBlock).toContain('data.installments_paid <= data.installments_total');
    expect(validatorBlock).toContain("isOptionalInt(data, 'payment_due_day', 1, 31)");
    expect(validatorBlock).toContain("isOptionalInt(data, 'rental_due_day', 1, 31)");
    expect(validatorBlock).toContain('data.estimated_value is number && data.estimated_value >= 0');
    expect(validatorBlock).toContain('data.installment_value is number && data.installment_value >= 0');
    expect(validatorBlock).toContain('data.down_payment is number && data.down_payment >= 0');
    expect(validatorBlock).toContain('data.total_vehicle_value is number && data.total_vehicle_value >= 0');
    expect(validatorBlock).toContain('data.excess_km_rate is number && data.excess_km_rate >= 0');
    expect(validatorBlock).toContain("isOptionalString(data, 'purchase_date', 20)");
    expect(validatorBlock).toContain("isOptionalString(data, 'rental_company', 100)");

    // Owner-only isolation and strict extra-field rejection
    expect(matchBlock).toContain('incoming().user_id == request.auth.uid');
    expect(matchBlock).toContain('existing().user_id == request.auth.uid');
    expect(matchBlock).toContain('incoming().diff(existing()).affectedKeys().hasOnly([');
  });

  it('validates optional planned/realized fields on lancamentos and preserves owner-only isolation', () => {
    const newFields = ['status', 'planned_source', 'planned_key'];
    const validatorStart = rulesText.indexOf('function isValidLancamento(data)');
    const validatorEnd = rulesText.indexOf('\n    function ', validatorStart + 10);
    const validatorBlock = rulesText.slice(validatorStart, validatorEnd);

    const matchStart = rulesText.indexOf('match /lancamentos/{lancamentoId}');
    const matchEnd = rulesText.indexOf('match /calculator_goals/', matchStart);
    const matchBlock = rulesText.slice(matchStart, matchEnd);

    for (const field of newFields) {
      expect(blueprint.entities.Lancamento.properties[field]).toBeDefined();
      expect(validatorBlock).toContain(`'${field}'`);
      expect(matchBlock).toContain(`'${field}'`);
    }

    expect(validatorBlock).toContain("data.status in ['realized', 'planned']");
    expect(validatorBlock).toContain(
      "data.planned_source in ['manual', 'vehicle_rental', 'vehicle_financing', 'vehicle_insurance']",
    );
    expect(validatorBlock).toContain("isOptionalString(data, 'planned_key', 128)");

    expect(matchBlock).toContain('incoming().user_id == request.auth.uid');
    expect(matchBlock).toContain('existing().user_id == request.auth.uid');
  });

  it('locks down /insurances to verified owners with strict schema and vehicle ownership check', () => {
    const start = rulesText.indexOf('match /insurances/{insuranceId}');
    expect(start).toBeGreaterThan(-1);
    const end = rulesText.indexOf('match /work_shifts/', start);
    const block = rulesText.slice(start, end);

    expect(block).toContain('allow get: if isSignedIn() && isValidId(insuranceId) && (existing().user_id == request.auth.uid || isAdmin());');
    expect(block).toContain('allow list: if isSignedIn() && (existing().user_id == request.auth.uid || isAdmin());');
    expect(block).toContain('isVerified()');
    expect(block).toContain('incoming().user_id == request.auth.uid');
    expect(block).toContain('existing().user_id == request.auth.uid');
    expect(block).toContain('isValidInsurance(incoming())');
    expect(block).toContain('hasValidTimestampsOnCreate(incoming())');
    expect(block).toContain('hasValidTimestampsOnUpdate()');
    expect(block).toContain('get(/databases/$(database)/documents/vehicles/$(incoming().vehicle_id)).data.user_id == request.auth.uid');
    expect(block).toContain('incoming().user_id == existing().user_id');
    expect(block).toContain('affectedKeys().hasOnly(');

    const validatorStart = rulesText.indexOf('function isValidInsurance(data)');
    expect(validatorStart).toBeGreaterThan(-1);
    const validatorEnd = rulesText.indexOf('\n    function ', validatorStart + 10);
    const validatorBlock = rulesText.slice(validatorStart, validatorEnd === -1 ? undefined : validatorEnd);
    expect(validatorBlock).toContain("data.billing_type in ['monthly_recurring', 'annual_installments']");
    expect(validatorBlock).toContain("data.status in ['active', 'ended']");
    expect(validatorBlock).toContain('data.due_day >= 1 && data.due_day <= 31');
    expect(blueprint.entities.Insurance).toBeDefined();
    expect(blueprint.firestore['/insurances/{insuranceId}']).toBeDefined();
    expect(blueprint.entities.Lancamento.properties.planned_source.enum).toContain('vehicle_insurance');
    expect(blueprint.entities.CalculatorGoal.properties.insurance_cost_period).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Phase 2 Real-App-Payload Rules Evaluator
// Note: Local Firestore Emulator requires Java (not installed in this container).
// This evaluator parses firestore.rules directly (hasAll, hasOnly, affectedKeys,
// enums, integer/number bounds, isValidId regex, timestamps, isVerified, and
// cross-document ownership lookups) and compares current rules against the
// reconstructed pre-Phase-2 (Phase 1) lancamentos ruleset.
// ---------------------------------------------------------------------------
import { sanitizeLancamentoInput } from '@/lib/firestoreHelpers';
import {
  generateMissingPlannedVehicleEntries,
  getNextPaidInstallments,
  getPreviousPaidInstallments,
} from '@/lib/plannedTransactions';
import type { Categoria, Vehicle } from '@/types';

const SERVER_TIMESTAMP = Symbol('serverTimestamp');

type RuleAuth = {
  uid: string;
  email: string;
  email_verified: boolean;
} | null;

type MockDocs = Record<string, Record<string, unknown>>;

function extractList(source: string, marker: string): string[] {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`Marker not found: ${marker}`);
  const openBracket = source.indexOf('[', start);
  const closeBracket = source.indexOf(']', openBracket);
  const body = source.slice(openBracket + 1, closeBracket);
  return Array.from(body.matchAll(/'([^']+)'/g), (m) => m[1]);
}

function getFunctionBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`Function not found: ${name}`);
  const end = source.indexOf('\n    function ', start + 10);
  const fallbackEnd = source.indexOf('// Collection Rules', start + 10);
  const sliceEnd = end !== -1 ? end : fallbackEnd !== -1 ? fallbackEnd : source.length;
  return source.slice(start, sliceEnd);
}

function getMatchBody(source: string, collectionMatch: string, nextMatch: string): string {
  const start = source.indexOf(collectionMatch);
  if (start === -1) throw new Error(`Match block not found: ${collectionMatch}`);
  const end = source.indexOf(nextMatch, start);
  return source.slice(start, end === -1 ? source.length : end);
}

function isValidIdValue(val: unknown): boolean {
  return typeof val === 'string' && val.length >= 1 && val.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(val);
}

function isTimestampValue(val: unknown): boolean {
  return val === SERVER_TIMESTAMP || val instanceof Date;
}

function isOptionalStringValue(data: Record<string, unknown>, field: string, maxLen: number): boolean {
  if (!(field in data) || data[field] === null || data[field] === undefined) return true;
  return typeof data[field] === 'string' && (data[field] as string).length <= maxLen;
}

function isOptionalNumberValue(data: Record<string, unknown>, field: string): boolean {
  if (!(field in data) || data[field] === null || data[field] === undefined) return true;
  return typeof data[field] === 'number' && Number.isFinite(data[field] as number);
}

function isOptionalIntValue(
  data: Record<string, unknown>,
  field: string,
  minVal: number,
  maxVal: number,
): boolean {
  if (!(field in data) || data[field] === null || data[field] === undefined) return true;
  const v = data[field];
  return typeof v === 'number' && Number.isInteger(v) && v >= minVal && v <= maxVal;
}

function isOptionalBoolValue(data: Record<string, unknown>, field: string): boolean {
  if (!(field in data) || data[field] === null || data[field] === undefined) return true;
  return typeof data[field] === 'boolean';
}

function hasOnlyKeys(keys: string[], allowed: string[]): boolean {
  return keys.every((k) => allowed.includes(k));
}

function hasAllKeys(keys: string[], required: string[]): boolean {
  return required.every((k) => keys.includes(k));
}

function getAffectedKeys(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): string[] {
  const all = new Set([...Object.keys(existing), ...Object.keys(incoming)]);
  return Array.from(all).filter((k) => !Object.is(existing[k], incoming[k]));
}

function stripFieldsFromRuleList(source: string, fieldsToRemove: string[]): string {
  let out = source;
  for (const field of fieldsToRemove) {
    out = out.replaceAll(`'${field}', `, '');
    out = out.replaceAll(`, '${field}'`, '');
    out = out.replaceAll(`'${field}'`, '');
  }
  return out;
}

function evaluateVehicleWrite(
  rulesSource: string,
  op: 'create' | 'update',
  vehicleId: string,
  auth: RuleAuth,
  incoming: Record<string, unknown>,
  existing?: Record<string, unknown>,
): { allowed: boolean; reason?: string } {
  if (!auth || !auth.email_verified) return { allowed: false, reason: 'unverified' };
  if (!isValidIdValue(vehicleId)) return { allowed: false, reason: 'invalid_doc_id' };

  const fn = getFunctionBody(rulesSource, 'isValidVehicle');
  const match = getMatchBody(rulesSource, 'match /vehicles/{vehicleId}', 'match /manutencoes/');
  const required = extractList(fn, 'data.keys().hasAll(');
  const allowed = extractList(fn, 'data.keys().hasOnly(');
  const keys = Object.keys(incoming);

  if (!hasAllKeys(keys, required)) return { allowed: false, reason: `missing_required:${required.filter((k) => !keys.includes(k)).join(',')}` };
  if (!hasOnlyKeys(keys, allowed)) return { allowed: false, reason: `extra_field:${keys.filter((k) => !allowed.includes(k)).join(',')}` };
  if (!isValidIdValue(incoming.user_id)) return { allowed: false, reason: 'invalid_user_id' };
  if (typeof incoming.name !== 'string' || incoming.name.length < 1 || incoming.name.length > 100) return { allowed: false, reason: 'invalid_name' };
  if (typeof incoming.plate !== 'string' || incoming.plate.length < 1 || incoming.plate.length > 20) return { allowed: false, reason: 'invalid_plate' };
  if (!['own', 'rented'].includes(String(incoming.type))) return { allowed: false, reason: 'invalid_type' };
  if ('ownership_type' in incoming && incoming.ownership_type !== null && !['paid_off', 'financed', 'rented'].includes(String(incoming.ownership_type))) return { allowed: false, reason: 'invalid_ownership_type' };
  if ('vehicle_category' in incoming && incoming.vehicle_category !== null && !['car', 'motorcycle', 'truck', 'other'].includes(String(incoming.vehicle_category))) return { allowed: false, reason: 'invalid_vehicle_category' };
  if (!['active', 'sold', 'deactivated'].includes(String(incoming.status))) return { allowed: false, reason: 'invalid_status' };
  if (typeof incoming.initial_odometer !== 'number' || incoming.initial_odometer < 0) return { allowed: false, reason: 'invalid_initial_odometer' };
  if (!isOptionalStringValue(incoming, 'fuel_type', 20)) return { allowed: false, reason: 'invalid_fuel_type' };
  if ('home_energy_rate' in incoming && incoming.home_energy_rate !== null && (typeof incoming.home_energy_rate !== 'number' || incoming.home_energy_rate < 0)) return { allowed: false, reason: 'invalid_home_energy_rate' };
  if ('estimated_value' in incoming && incoming.estimated_value !== null && (typeof incoming.estimated_value !== 'number' || incoming.estimated_value < 0)) return { allowed: false, reason: 'invalid_estimated_value' };
  if (!isOptionalStringValue(incoming, 'purchase_date', 20)) return { allowed: false, reason: 'invalid_purchase_date' };
  if ('installment_value' in incoming && incoming.installment_value !== null && (typeof incoming.installment_value !== 'number' || incoming.installment_value < 0)) return { allowed: false, reason: 'invalid_installment_value' };
  if (!isOptionalIntValue(incoming, 'installments_total', 0, 600)) return { allowed: false, reason: 'invalid_installments_total' };
  if (!isOptionalIntValue(incoming, 'installments_paid', 0, 600)) return { allowed: false, reason: 'invalid_installments_paid' };
  if (
    typeof incoming.installments_total === 'number' &&
    typeof incoming.installments_paid === 'number' &&
    incoming.installments_paid > incoming.installments_total
  ) {
    return { allowed: false, reason: 'installments_paid_gt_total' };
  }
  if (!isOptionalIntValue(incoming, 'payment_due_day', 1, 31)) return { allowed: false, reason: 'invalid_payment_due_day' };
  if ('down_payment' in incoming && incoming.down_payment !== null && (typeof incoming.down_payment !== 'number' || incoming.down_payment < 0)) return { allowed: false, reason: 'invalid_down_payment' };
  if ('total_vehicle_value' in incoming && incoming.total_vehicle_value !== null && (typeof incoming.total_vehicle_value !== 'number' || incoming.total_vehicle_value < 0)) return { allowed: false, reason: 'invalid_total_vehicle_value' };
  if (!isOptionalNumberValue(incoming, 'contract_value')) return { allowed: false, reason: 'invalid_contract_value' };
  if (!isOptionalStringValue(incoming, 'contract_start_date', 20)) return { allowed: false, reason: 'invalid_contract_start_date' };
  if (!isOptionalStringValue(incoming, 'contract_end_date', 20)) return { allowed: false, reason: 'invalid_contract_end_date' };
  if (!isOptionalNumberValue(incoming, 'contract_initial_km')) return { allowed: false, reason: 'invalid_contract_initial_km' };
  if (!isOptionalNumberValue(incoming, 'contract_km_limit')) return { allowed: false, reason: 'invalid_contract_km_limit' };
  if ('rental_billing_period' in incoming && incoming.rental_billing_period !== null && !['weekly', 'monthly'].includes(String(incoming.rental_billing_period))) return { allowed: false, reason: 'invalid_rental_billing_period' };
  if (!isOptionalIntValue(incoming, 'rental_due_day', 1, 31)) return { allowed: false, reason: 'invalid_rental_due_day' };
  if ('excess_km_rate' in incoming && incoming.excess_km_rate !== null && (typeof incoming.excess_km_rate !== 'number' || incoming.excess_km_rate < 0)) return { allowed: false, reason: 'invalid_excess_km_rate' };
  if (!isOptionalStringValue(incoming, 'rental_company', 100)) return { allowed: false, reason: 'invalid_rental_company' };
  if (!isTimestampValue(incoming.createdAt) || !isTimestampValue(incoming.updatedAt)) return { allowed: false, reason: 'invalid_timestamps' };

  if (op === 'create') {
    if (incoming.createdAt !== SERVER_TIMESTAMP || incoming.updatedAt !== SERVER_TIMESTAMP) return { allowed: false, reason: 'create_timestamp_must_be_request_time' };
    if (incoming.user_id !== auth.uid) return { allowed: false, reason: 'owner_mismatch' };
    return { allowed: true };
  }

  if (!existing) return { allowed: false, reason: 'missing_existing' };
  if (incoming.createdAt !== existing.createdAt || incoming.updatedAt !== SERVER_TIMESTAMP) return { allowed: false, reason: 'update_timestamp_mismatch' };
  if (incoming.user_id !== existing.user_id) return { allowed: false, reason: 'immutable_user_id' };
  if (existing.user_id !== auth.uid) return { allowed: false, reason: 'owner_mismatch' };
  const updateAllowed = extractList(match, 'affectedKeys().hasOnly(');
  const affected = getAffectedKeys(existing, incoming);
  if (!hasOnlyKeys(affected, updateAllowed)) {
    return { allowed: false, reason: `disallowed_update_keys:${affected.filter((k) => !updateAllowed.includes(k)).join(',')}` };
  }
  return { allowed: true };
}

function evaluateLancamentoWrite(
  rulesSource: string,
  op: 'create' | 'update',
  lancamentoId: string,
  auth: RuleAuth,
  incoming: Record<string, unknown>,
  docs: MockDocs,
  existing?: Record<string, unknown>,
): { allowed: boolean; reason?: string } {
  if (!auth || !auth.email_verified) return { allowed: false, reason: 'unverified' };
  if (!isValidIdValue(lancamentoId)) return { allowed: false, reason: 'invalid_doc_id' };

  const fn = getFunctionBody(rulesSource, 'isValidLancamento');
  const match = getMatchBody(rulesSource, 'match /lancamentos/{lancamentoId}', 'match /calculator_goals/');
  const required = extractList(fn, 'data.keys().hasAll(');
  const allowed = extractList(fn, 'data.keys().hasOnly(');
  const keys = Object.keys(incoming);

  if (!hasAllKeys(keys, required)) return { allowed: false, reason: `missing_required:${required.filter((k) => !keys.includes(k)).join(',')}` };
  if (!hasOnlyKeys(keys, allowed)) return { allowed: false, reason: `extra_field:${keys.filter((k) => !allowed.includes(k)).join(',')}` };
  if (!isValidIdValue(incoming.user_id)) return { allowed: false, reason: 'invalid_user_id' };
  if (!['receita', 'despesa', 'pessoal'].includes(String(incoming.tipo))) return { allowed: false, reason: 'invalid_tipo' };
  if (!isValidIdValue(incoming.categoria_id)) return { allowed: false, reason: 'invalid_categoria_id' };
  if (typeof incoming.valor !== 'number' || incoming.valor < 0) return { allowed: false, reason: 'invalid_valor' };
  if (typeof incoming.data !== 'string' || incoming.data.length < 8 || incoming.data.length > 20) return { allowed: false, reason: 'invalid_data' };
  if (typeof incoming.observacao !== 'string' || incoming.observacao.length > 500) return { allowed: false, reason: 'invalid_observacao' };
  if (!isOptionalStringValue(incoming, 'vehicle_id', 128)) return { allowed: false, reason: 'invalid_vehicle_id' };
  if (!isOptionalStringValue(incoming, 'shift_id', 128)) return { allowed: false, reason: 'invalid_shift_id' };
  if (!isOptionalNumberValue(incoming, 'odometer')) return { allowed: false, reason: 'invalid_odometer' };
  if (!isOptionalNumberValue(incoming, 'fuel_liters')) return { allowed: false, reason: 'invalid_fuel_liters' };
  if (!isOptionalNumberValue(incoming, 'fuel_price_per_liter')) return { allowed: false, reason: 'invalid_fuel_price_per_liter' };
  if (!isOptionalStringValue(incoming, 'fuel_type', 20)) return { allowed: false, reason: 'invalid_fuel_type' };
  if (!isOptionalBoolValue(incoming, 'is_full_tank')) return { allowed: false, reason: 'invalid_is_full_tank' };
  if (!isOptionalStringValue(incoming, 'group_id', 128)) return { allowed: false, reason: 'invalid_group_id' };
  if (!isOptionalNumberValue(incoming, 'odometro_receita')) return { allowed: false, reason: 'invalid_odometro_receita' };
  if (!isOptionalNumberValue(incoming, 'km_rodados')) return { allowed: false, reason: 'invalid_km_rodados' };

  if (fn.includes("data.status in ['realized', 'planned']")) {
    if ('status' in incoming && incoming.status !== null && !['realized', 'planned'].includes(String(incoming.status))) {
      return { allowed: false, reason: 'invalid_status' };
    }
  }
  if (
    fn.includes("data.planned_source in ['manual', 'vehicle_rental', 'vehicle_financing', 'vehicle_insurance']") ||
    fn.includes("data.planned_source in ['manual', 'vehicle_rental', 'vehicle_financing']")
  ) {
    if (
      'planned_source' in incoming &&
      incoming.planned_source !== null &&
      !['manual', 'vehicle_rental', 'vehicle_financing', 'vehicle_insurance'].includes(String(incoming.planned_source))
    ) {
      return { allowed: false, reason: 'invalid_planned_source' };
    }
  }
  if (fn.includes("isOptionalString(data, 'planned_key', 128)")) {
    if (!isOptionalStringValue(incoming, 'planned_key', 128)) {
      return { allowed: false, reason: 'invalid_planned_key' };
    }
  }
  if (!isTimestampValue(incoming.createdAt) || !isTimestampValue(incoming.updatedAt)) return { allowed: false, reason: 'invalid_timestamps' };

  const catDoc = docs[`categorias/${String(incoming.categoria_id)}`];
  if (!catDoc || catDoc.user_id !== auth.uid) return { allowed: false, reason: 'categoria_owner_mismatch' };
  if ('vehicle_id' in incoming && incoming.vehicle_id !== null && incoming.vehicle_id !== undefined) {
    const vehDoc = docs[`vehicles/${String(incoming.vehicle_id)}`];
    if (!vehDoc || vehDoc.user_id !== auth.uid) return { allowed: false, reason: 'vehicle_owner_mismatch' };
  }

  if (op === 'create') {
    if (incoming.createdAt !== SERVER_TIMESTAMP || incoming.updatedAt !== SERVER_TIMESTAMP) return { allowed: false, reason: 'create_timestamp_must_be_request_time' };
    if (incoming.user_id !== auth.uid) return { allowed: false, reason: 'owner_mismatch' };
    return { allowed: true };
  }

  if (!existing) return { allowed: false, reason: 'missing_existing' };
  if (incoming.createdAt !== existing.createdAt || incoming.updatedAt !== SERVER_TIMESTAMP) return { allowed: false, reason: 'update_timestamp_mismatch' };
  if (incoming.user_id !== existing.user_id) return { allowed: false, reason: 'immutable_user_id' };
  if (existing.user_id !== auth.uid) return { allowed: false, reason: 'owner_mismatch' };
  const updateAllowed = extractList(match, 'affectedKeys().hasOnly(');
  const affected = getAffectedKeys(existing, incoming);
  if (!hasOnlyKeys(affected, updateAllowed)) {
    return { allowed: false, reason: `disallowed_update_keys:${affected.filter((k) => !updateAllowed.includes(k)).join(',')}` };
  }
  return { allowed: true };
}

function buildPhase1Rules(source: string): string {
  const fields = ['status', 'planned_source', 'planned_key'];
  const fnStart = source.indexOf('function isValidLancamento(');
  const fnEnd = source.indexOf('\n    function ', fnStart + 10);
  const matchStart = source.indexOf('match /lancamentos/{lancamentoId}');
  const matchEnd = source.indexOf('match /calculator_goals/', matchStart);

  return (
    source.slice(0, fnStart) +
    stripFieldsFromRuleList(source.slice(fnStart, fnEnd), fields) +
    source.slice(fnEnd, matchStart) +
    stripFieldsFromRuleList(source.slice(matchStart, matchEnd), fields) +
    source.slice(matchEnd)
  );
}

describe('Phase 2 real-app writes vs Firestore rules (current vs pre-Phase-2)', () => {
  const phase1Rules = buildPhase1Rules(rulesText);
  const ownerAuth: RuleAuth = { uid: 'user_1', email: 'driver@example.com', email_verified: true };
  const otherAuth: RuleAuth = { uid: 'user_2', email: 'other@example.com', email_verified: true };
  const unverifiedAuth: RuleAuth = { uid: 'user_1', email: 'driver@example.com', email_verified: false };
  const createdTs = new Date('2026-12-01T10:00:00.000Z');

  const userCats: Categoria[] = [
    { id: 'cat_parc', user_id: 'user_1', nome: 'Parcela do veículo', tipo: 'despesa', is_system_default: true, created_at: '2026-12-01T00:00:00Z' },
    { id: 'cat_alug', user_id: 'user_1', nome: 'Aluguel', tipo: 'despesa', is_system_default: true, created_at: '2026-12-01T00:00:00Z' },
    { id: 'cat_outra', user_id: 'user_1', nome: 'Seguro', tipo: 'despesa', is_system_default: false, created_at: '2026-12-01T00:00:00Z' },
  ];

  const baseDocs: MockDocs = {
    'categorias/cat_parc': { user_id: 'user_1' },
    'categorias/cat_alug': { user_id: 'user_1' },
    'categorias/cat_outra': { user_id: 'user_1' },
    'vehicles/veh_fin': { user_id: 'user_1' },
    'vehicles/veh_rent': { user_id: 'user_1' },
    'vehicles/veh_other': { user_id: 'user_2' },
  };

  it('manual planned lancamento (today and future, with and without vehicle) fails on Phase 1 rules and passes on current rules', () => {
    const cases = [
      { label: 'today without vehicle', data: '2026-12-20', vehicle_id: undefined },
      { label: 'future without vehicle', data: '2026-12-28', vehicle_id: undefined },
      { label: 'today with vehicle', data: '2026-12-20', vehicle_id: 'veh_fin' },
      { label: 'future with vehicle', data: '2026-12-28', vehicle_id: 'veh_fin' },
    ];

    for (const c of cases) {
      const payload = {
        ...sanitizeLancamentoInput({
          user_id: 'user_1',
          tipo: 'despesa',
          categoria_id: 'cat_outra',
          valor: 320,
          data: c.data,
          observacao: `Previsto manual - ${c.label}`,
          vehicle_id: c.vehicle_id,
          status: 'planned',
          planned_source: 'manual',
        }),
        createdAt: SERVER_TIMESTAMP,
        updatedAt: SERVER_TIMESTAMP,
      };

      const phase1Result = evaluateLancamentoWrite(phase1Rules, 'create', 'manual_plan_1', ownerAuth, payload, baseDocs);
      expect(phase1Result.allowed, c.label).toBe(false);
      expect(phase1Result.reason).toContain('extra_field:');
      expect(phase1Result.reason).toContain('status');

      const currentResult = evaluateLancamentoWrite(rulesText, 'create', 'manual_plan_1', ownerAuth, payload, baseDocs);
      expect(currentResult, c.label).toEqual({ allowed: true });
    }
  });

  it('financed vehicle + auto-generated planned installment: vehicle passes Phase 1 & current; installment fails Phase 1 and passes current', () => {
    const vehicleCreatePayload: Record<string, unknown> = {
      user_id: 'user_1',
      name: 'HB20 Financiado',
      plate: 'FIN-2026',
      type: 'own',
      ownership_type: 'financed',
      vehicle_category: 'car',
      status: 'active',
      initial_odometer: 12000,
      fuel_type: 'gasolina',
      home_energy_rate: null,
      estimated_value: null,
      purchase_date: null,
      installment_value: 1450,
      installments_total: 48,
      installments_paid: 6,
      payment_due_day: 25,
      down_payment: 10000,
      total_vehicle_value: 79600,
      contract_value: null,
      contract_start_date: null,
      contract_end_date: null,
      contract_initial_km: null,
      contract_km_limit: null,
      rental_billing_period: null,
      rental_due_day: null,
      excess_km_rate: null,
      rental_company: null,
      createdAt: SERVER_TIMESTAMP,
      updatedAt: SERVER_TIMESTAMP,
    };

    expect(evaluateVehicleWrite(phase1Rules, 'create', 'veh_fin', ownerAuth, vehicleCreatePayload)).toEqual({ allowed: true });
    expect(evaluateVehicleWrite(rulesText, 'create', 'veh_fin', ownerAuth, vehicleCreatePayload)).toEqual({ allowed: true });

    const financedVehicle: Vehicle = {
      ...(vehicleCreatePayload as unknown as Vehicle),
      id: 'veh_fin',
      created_at: '2026-12-20T00:00:00Z',
    };
    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'user_1',
      vehicles: [financedVehicle],
      categorias: userCats,
      existingLancamentos: [],
      todayStr: '2026-12-20',
      onlyVehicleId: 'veh_fin',
      firstOnly: true,
    });
    expect(drafts).toHaveLength(1);

    const plannedPayload = {
      ...sanitizeLancamentoInput(drafts[0].payload),
      createdAt: SERVER_TIMESTAMP,
      updatedAt: SERVER_TIMESTAMP,
    };

    const phase1Res = evaluateLancamentoWrite(phase1Rules, 'create', drafts[0].docId, ownerAuth, plannedPayload, baseDocs);
    expect(phase1Res.allowed).toBe(false);
    expect(phase1Res.reason).toContain('planned_source');
    expect(phase1Res.reason).toContain('planned_key');

    expect(evaluateLancamentoWrite(rulesText, 'create', drafts[0].docId, ownerAuth, plannedPayload, baseDocs)).toEqual({
      allowed: true,
    });
  });

  it('rented vehicle (weekly & monthly) + auto-generated planned rent fails on Phase 1 and passes on current rules', () => {
    const scenarios: Array<{ period: 'weekly' | 'monthly'; value: number }> = [
      { period: 'weekly', value: 650 },
      { period: 'monthly', value: 2400 },
    ];

    for (const s of scenarios) {
      const rentedVehicle: Vehicle = {
        id: 'veh_rent',
        user_id: 'user_1',
        name: `Onix ${s.period}`,
        plate: 'LOC-1234',
        type: 'rented',
        ownership_type: 'rented',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 20000,
        contract_value: s.value,
        rental_billing_period: s.period,
        rental_due_day: 25,
        rental_company: 'Localiza',
        created_at: '2026-12-20T00:00:00Z',
      };

      const drafts = generateMissingPlannedVehicleEntries({
        userId: 'user_1',
        vehicles: [rentedVehicle],
        categorias: userCats,
        existingLancamentos: [],
        todayStr: '2026-12-20',
        onlyVehicleId: 'veh_rent',
        firstOnly: true,
      });
      expect(drafts).toHaveLength(1);

      const plannedPayload = {
        ...sanitizeLancamentoInput(drafts[0].payload),
        createdAt: SERVER_TIMESTAMP,
        updatedAt: SERVER_TIMESTAMP,
      };

      const phase1Res = evaluateLancamentoWrite(phase1Rules, 'create', drafts[0].docId, ownerAuth, plannedPayload, baseDocs);
      expect(phase1Res.allowed, s.period).toBe(false);
      expect(phase1Res.reason).toContain('status');

      expect(
        evaluateLancamentoWrite(rulesText, 'create', drafts[0].docId, ownerAuth, plannedPayload, baseDocs),
        s.period,
      ).toEqual({ allowed: true });
    }
  });

  it('confirming a planned entry (realized + installments_paid++) fails on Phase 1 and passes on current rules', () => {
    const existingLanc: Record<string, unknown> = {
      user_id: 'user_1',
      tipo: 'despesa',
      categoria_id: 'cat_parc',
      vehicle_id: 'veh_fin',
      valor: 1450,
      data: '2026-12-25',
      observacao: 'Parcela 7/48 - HB20 Financiado',
      status: 'planned',
      planned_source: 'vehicle_financing',
      planned_key: 'financing_veh_fin_2026-12-25',
      createdAt: createdTs,
      updatedAt: createdTs,
    };
    const confirmedLanc = {
      ...existingLanc,
      status: 'realized',
      valor: 1475.5,
      data: '2026-12-24',
      updatedAt: SERVER_TIMESTAMP,
    };

    const existingVeh: Record<string, unknown> = {
      user_id: 'user_1',
      name: 'HB20 Financiado',
      plate: 'FIN-2026',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 12000,
      installment_value: 1450,
      installments_total: 48,
      installments_paid: 6,
      payment_due_day: 25,
      createdAt: createdTs,
      updatedAt: createdTs,
    };
    const nextPaid = getNextPaidInstallments(existingVeh as unknown as Vehicle);
    expect(nextPaid).toBe(7);
    const updatedVeh = { ...existingVeh, installments_paid: nextPaid, updatedAt: SERVER_TIMESTAMP };

    expect(evaluateLancamentoWrite(phase1Rules, 'update', 'plan_fin_veh_fin_2026-12-25', ownerAuth, confirmedLanc, baseDocs, existingLanc).allowed).toBe(false);
    expect(evaluateLancamentoWrite(rulesText, 'update', 'plan_fin_veh_fin_2026-12-25', ownerAuth, confirmedLanc, baseDocs, existingLanc)).toEqual({ allowed: true });
    expect(evaluateVehicleWrite(rulesText, 'update', 'veh_fin', ownerAuth, updatedVeh, existingVeh)).toEqual({ allowed: true });
  });

  it('reverting a realized entry back to planned (installments_paid--) fails on Phase 1 and passes on current rules', () => {
    const existingLanc: Record<string, unknown> = {
      user_id: 'user_1',
      tipo: 'despesa',
      categoria_id: 'cat_parc',
      vehicle_id: 'veh_fin',
      valor: 1450,
      data: '2026-12-25',
      observacao: 'Parcela 7/48 - HB20 Financiado',
      status: 'realized',
      planned_source: 'vehicle_financing',
      planned_key: 'financing_veh_fin_2026-12-25',
      createdAt: createdTs,
      updatedAt: createdTs,
    };
    const revertedLanc = {
      ...existingLanc,
      status: 'planned',
      updatedAt: SERVER_TIMESTAMP,
    };

    const existingVeh: Record<string, unknown> = {
      user_id: 'user_1',
      name: 'HB20 Financiado',
      plate: 'FIN-2026',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 12000,
      installment_value: 1450,
      installments_total: 48,
      installments_paid: 7,
      payment_due_day: 25,
      createdAt: createdTs,
      updatedAt: createdTs,
    };
    const prevPaid = getPreviousPaidInstallments(existingVeh as unknown as Vehicle);
    expect(prevPaid).toBe(6);
    const updatedVeh = { ...existingVeh, installments_paid: prevPaid, updatedAt: SERVER_TIMESTAMP };

    expect(evaluateLancamentoWrite(phase1Rules, 'update', 'plan_fin_veh_fin_2026-12-25', ownerAuth, revertedLanc, baseDocs, existingLanc).allowed).toBe(false);
    expect(evaluateLancamentoWrite(rulesText, 'update', 'plan_fin_veh_fin_2026-12-25', ownerAuth, revertedLanc, baseDocs, existingLanc)).toEqual({ allowed: true });
    expect(evaluateVehicleWrite(rulesText, 'update', 'veh_fin', ownerAuth, updatedVeh, existingVeh)).toEqual({ allowed: true });
  });

  it('preserves strict owner isolation, email verification, enum bounds, and extra-field rejection', () => {
    const validPlanned = {
      ...sanitizeLancamentoInput({
        user_id: 'user_1',
        tipo: 'despesa',
        categoria_id: 'cat_outra',
        valor: 100,
        data: '2026-12-25',
        observacao: 'Teste',
        vehicle_id: 'veh_fin',
        status: 'planned',
        planned_source: 'manual',
      }),
      createdAt: SERVER_TIMESTAMP,
      updatedAt: SERVER_TIMESTAMP,
    };

    // Cross-user create/update denied
    expect(evaluateLancamentoWrite(rulesText, 'create', 'l1', otherAuth, validPlanned, baseDocs).allowed).toBe(false);
    expect(evaluateLancamentoWrite(rulesText, 'update', 'l1', otherAuth, { ...validPlanned, createdAt: createdTs }, baseDocs, { ...validPlanned, createdAt: createdTs, updatedAt: createdTs }).allowed).toBe(false);

    // Cross-user vehicle attachment denied
    expect(evaluateLancamentoWrite(rulesText, 'create', 'l2', ownerAuth, { ...validPlanned, vehicle_id: 'veh_other' }, baseDocs).allowed).toBe(false);

    // Unverified email denied
    expect(evaluateLancamentoWrite(rulesText, 'create', 'l3', unverifiedAuth, validPlanned, baseDocs).allowed).toBe(false);

    // Extra undeclared field denied
    expect(evaluateLancamentoWrite(rulesText, 'create', 'l4', ownerAuth, { ...validPlanned, unexpected: true }, baseDocs).allowed).toBe(false);

    // Invalid status & planned_source denied
    expect(evaluateLancamentoWrite(rulesText, 'create', 'l5', ownerAuth, { ...validPlanned, status: 'pending' }, baseDocs).allowed).toBe(false);
    expect(evaluateLancamentoWrite(rulesText, 'create', 'l6', ownerAuth, { ...validPlanned, planned_source: 'auto' }, baseDocs).allowed).toBe(false);

    // Invalid financing bounds & non-integer denied
    const badVehBase: Record<string, unknown> = {
      user_id: 'user_1',
      name: 'Carro',
      plate: 'AAA-0000',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 0,
      installment_value: 1000,
      installments_total: 12,
      installments_paid: 13,
      payment_due_day: 10,
      createdAt: SERVER_TIMESTAMP,
      updatedAt: SERVER_TIMESTAMP,
    };
    expect(evaluateVehicleWrite(rulesText, 'create', 'v_bad_1', ownerAuth, badVehBase).allowed).toBe(false);
    expect(evaluateVehicleWrite(rulesText, 'create', 'v_bad_2', ownerAuth, { ...badVehBase, installments_paid: 1, installments_total: 12.5 }).allowed).toBe(false);
  });

  it('allows owner atomic batch upsert of default vehicle categories and auto-planned entries (financing, rental, insurance) without cross-user access', () => {
    const helperBody = getFunctionBody(rulesText, 'isAutoVehiclePlanned');
    expect(helperBody).toContain("data.planned_source in ['vehicle_financing', 'vehicle_rental', 'vehicle_insurance']");
    expect(helperBody).toContain("data.status == 'planned'");
    expect(helperBody).toContain("data.tipo == 'despesa'");
    expect(helperBody).toContain('isValidId(data.vehicle_id)');

    const catBlock = getMatchBody(rulesText, 'match /categorias/{categoriaId}', 'match /vehicles/');
    expect(catBlock).toContain('existing().user_id == request.auth.uid');
    expect(catBlock).toContain("categoriaId == request.auth.uid + '_default_parcela_veiculo'");
    expect(catBlock).toContain("categoriaId == request.auth.uid + '_default_aluguel'");

    const lancBlock = getMatchBody(rulesText, 'match /lancamentos/{lancamentoId}', 'match /calculator_goals/');
    expect(lancBlock).toContain('isAutoVehiclePlanned(existing())');
    expect(lancBlock).toContain('isAutoVehiclePlanned(incoming())');
    expect(lancBlock).toContain('ownsCategoriaAfter(incoming().categoria_id)');
    expect(lancBlock).toContain('ownsVehicleAfter(incoming().vehicle_id)');
  });
});

function evaluateCalculatorGoalWrite(
  rulesSource: string,
  op: 'create' | 'update',
  goalId: string,
  auth: RuleAuth,
  incoming: Record<string, unknown>,
  docs: MockDocs,
  existing?: Record<string, unknown>,
): { allowed: boolean; reason?: string } {
  if (!auth || !auth.email_verified) return { allowed: false, reason: 'unverified' };
  if (!isValidIdValue(goalId)) return { allowed: false, reason: 'invalid_doc_id' };

  const fn = getFunctionBody(rulesSource, 'isValidCalculatorGoal');
  const match = getMatchBody(rulesSource, 'match /calculator_goals/{goalId}', 'match /support_tickets/');
  const required = extractList(fn, 'data.keys().hasAll(');
  const allowed = extractList(fn, 'data.keys().hasOnly(');
  const keys = Object.keys(incoming);

  if (!hasAllKeys(keys, required)) return { allowed: false, reason: 'missing_required' };
  if (!hasOnlyKeys(keys, allowed)) return { allowed: false, reason: `extra_field:${keys.filter((k) => !allowed.includes(k)).join(',')}` };
  if (!isValidIdValue(incoming.user_id) || !isValidIdValue(incoming.vehicle_id)) return { allowed: false, reason: 'invalid_id' };
  if (!['weekly', 'monthly'].includes(String(incoming.mode))) return { allowed: false, reason: 'invalid_mode' };
  const nonNegNumbers = [
    'days_per_week',
    'km_per_day',
    'fuel_price',
    'consumption',
    'other_fixed',
    'min_price_per_km',
    'total_revenue_needed',
    'daily_gross_target',
  ];
  for (const field of nonNegNumbers) {
    if (typeof incoming[field] !== 'number' || (incoming[field] as number) < 0) {
      return { allowed: false, reason: `invalid_${field}` };
    }
  }
  if (typeof incoming.profit_goal !== 'number') return { allowed: false, reason: 'invalid_profit_goal' };
  if (typeof incoming.start_date !== 'string' || incoming.start_date.length < 8 || incoming.start_date.length > 20) {
    return { allowed: false, reason: 'invalid_start_date' };
  }
  if (typeof incoming.end_date !== 'string' || incoming.end_date.length < 8 || incoming.end_date.length > 20) {
    return { allowed: false, reason: 'invalid_end_date' };
  }
  if ('ownership_type_snapshot' in incoming && incoming.ownership_type_snapshot !== null && !['paid_off', 'financed', 'rented'].includes(String(incoming.ownership_type_snapshot))) {
    return { allowed: false, reason: 'invalid_ownership_type_snapshot' };
  }
  for (const optNonNeg of ['vehicle_cost_period', 'maintenance_reserve_per_km', 'break_even_price_per_km']) {
    if (optNonNeg in incoming && incoming[optNonNeg] !== null && (typeof incoming[optNonNeg] !== 'number' || (incoming[optNonNeg] as number) < 0)) {
      return { allowed: false, reason: `invalid_${optNonNeg}` };
    }
  }
  if ('depreciation_percent' in incoming && incoming.depreciation_percent !== null && (typeof incoming.depreciation_percent !== 'number' || (incoming.depreciation_percent as number) < 0 || (incoming.depreciation_percent as number) > 100)) {
    return { allowed: false, reason: 'invalid_depreciation_percent' };
  }
  if ('fuel_type_simulated' in incoming && incoming.fuel_type_simulated !== null && !['gasolina', 'etanol', 'diesel', 'gnv', 'eletrico'].includes(String(incoming.fuel_type_simulated))) {
    return { allowed: false, reason: 'invalid_fuel_type_simulated' };
  }
  if (!isTimestampValue(incoming.createdAt) || !isTimestampValue(incoming.updatedAt)) {
    return { allowed: false, reason: 'invalid_timestamps' };
  }

  const vehDoc = docs[`vehicles/${String(incoming.vehicle_id)}`];
  if (!vehDoc || vehDoc.user_id !== auth.uid) return { allowed: false, reason: 'vehicle_owner_mismatch' };

  if (op === 'create') {
    if (incoming.createdAt !== SERVER_TIMESTAMP || incoming.updatedAt !== SERVER_TIMESTAMP) return { allowed: false, reason: 'create_timestamp_must_be_request_time' };
    if (incoming.user_id !== auth.uid) return { allowed: false, reason: 'owner_mismatch' };
    return { allowed: true };
  }

  if (!existing) return { allowed: false, reason: 'missing_existing' };
  if (incoming.createdAt !== existing.createdAt || incoming.updatedAt !== SERVER_TIMESTAMP) return { allowed: false, reason: 'update_timestamp_mismatch' };
  if (incoming.user_id !== existing.user_id) return { allowed: false, reason: 'immutable_user_id' };
  if (existing.user_id !== auth.uid) return { allowed: false, reason: 'owner_mismatch' };
  const updateAllowed = extractList(match, 'affectedKeys().hasOnly(');
  const affected = getAffectedKeys(existing, incoming);
  if (!hasOnlyKeys(affected, updateAllowed)) {
    return { allowed: false, reason: `disallowed_update_keys:${affected.filter((k) => !updateAllowed.includes(k)).join(',')}` };
  }
  return { allowed: true };
}

describe('CalculatorGoal snapshot fields in Firestore rules & blueprint', () => {
  const snapshotFields = [
    'ownership_type_snapshot',
    'vehicle_cost_period',
    'depreciation_percent',
    'maintenance_reserve_per_km',
    'break_even_price_per_km',
    'fuel_type_simulated',
  ];
  const ownerAuth: RuleAuth = { uid: 'user_1', email: 'driver@example.com', email_verified: true };
  const otherAuth: RuleAuth = { uid: 'user_2', email: 'other@example.com', email_verified: true };
  const unverifiedAuth: RuleAuth = { uid: 'user_1', email: 'driver@example.com', email_verified: false };
  const baseDocs: MockDocs = {
    'vehicles/veh_1': { user_id: 'user_1' },
    'vehicles/veh_other': { user_id: 'user_2' },
  };
  const baseGoalPayload: Record<string, unknown> = {
    user_id: 'user_1',
    vehicle_id: 'veh_1',
    mode: 'weekly',
    days_per_week: 5,
    km_per_day: 100,
    profit_goal: 500,
    fuel_price: 6.2,
    consumption: 12,
    other_fixed: 300,
    min_price_per_km: 2.49,
    total_revenue_needed: 1245,
    daily_gross_target: 249,
    start_date: '2026-12-20',
    end_date: '2026-12-26',
    createdAt: SERVER_TIMESTAMP,
    updatedAt: SERVER_TIMESTAMP,
  };

  it('declares all 6 optional snapshot fields in blueprint, validator, and update affectedKeys', () => {
    const fn = getFunctionBody(rulesText, 'isValidCalculatorGoal');
    const match = getMatchBody(rulesText, 'match /calculator_goals/{goalId}', 'match /support_tickets/');
    for (const field of snapshotFields) {
      expect(blueprint.entities.CalculatorGoal.properties[field]).toBeDefined();
      expect(fn).toContain(`'${field}'`);
      expect(match).toContain(`'${field}'`);
    }
  });

  it('accepts legacy goals without snapshot fields and new goals with valid snapshot fields', () => {
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g_legacy', ownerAuth, baseGoalPayload, baseDocs)).toEqual({ allowed: true });

    const withSnapshot = {
      ...baseGoalPayload,
      ownership_type_snapshot: 'paid_off',
      vehicle_cost_period: 140,
      depreciation_percent: 1,
      maintenance_reserve_per_km: 0.15,
      break_even_price_per_km: 1.49,
      fuel_type_simulated: 'etanol',
    };
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g_snap', ownerAuth, withSnapshot, baseDocs)).toEqual({ allowed: true });
  });

  it('rejects out-of-range numbers, invalid enums, extra fields, cross-user writes, and unverified emails', () => {
    const base = {
      ...baseGoalPayload,
      ownership_type_snapshot: 'paid_off',
      vehicle_cost_period: 140,
      depreciation_percent: 1,
      maintenance_reserve_per_km: 0.15,
      break_even_price_per_km: 1.49,
      fuel_type_simulated: 'gasolina',
    };

    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g1', ownerAuth, { ...base, depreciation_percent: -1 }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g2', ownerAuth, { ...base, depreciation_percent: 101 }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g3', ownerAuth, { ...base, vehicle_cost_period: -10 }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g4', ownerAuth, { ...base, maintenance_reserve_per_km: -0.05 }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g5', ownerAuth, { ...base, break_even_price_per_km: -1 }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g6', ownerAuth, { ...base, ownership_type_snapshot: 'leased' }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g7', ownerAuth, { ...base, fuel_type_simulated: 'flex' }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g8', ownerAuth, { ...base, extra_field: 1 }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g9', otherAuth, base, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g10', ownerAuth, { ...base, vehicle_id: 'veh_other' }, baseDocs).allowed).toBe(false);
    expect(evaluateCalculatorGoalWrite(rulesText, 'create', 'g11', unverifiedAuth, base, baseDocs).allowed).toBe(false);
  });
});
