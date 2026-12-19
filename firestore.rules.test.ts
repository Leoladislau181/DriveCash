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
    ];
    for (const col of collections) {
      expect(rulesText).toContain(`match /${col}`);
    }
    expect(Object.keys(blueprint.firestore)).toHaveLength(16);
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
    expect(rulesText).toContain('get(/databases/$(database)/documents/categorias/$(incoming().categoria_id)).data.user_id == request.auth.uid');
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
      "data.planned_source in ['manual', 'vehicle_rental', 'vehicle_financing']",
    );
    expect(validatorBlock).toContain("isOptionalString(data, 'planned_key', 128)");

    expect(matchBlock).toContain('incoming().user_id == request.auth.uid');
    expect(matchBlock).toContain('existing().user_id == request.auth.uid');
  });
});
