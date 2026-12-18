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
    ];
    for (const col of collections) {
      expect(rulesText).toContain(`match /${col}`);
    }
    expect(Object.keys(blueprint.firestore)).toHaveLength(15);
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

  it('Dirty Dozen #12: prevents self-referral and enforces atomic reward claim', () => {
    expect(rulesText).toContain('data.referrer_id != data.referred_id');
    expect(rulesText).toContain('incoming().lancamentos_count == 0');
    expect(rulesText).toContain('incoming().rewarded == false');
    expect(rulesText).toContain('getAfter(/databases/$(database)/documents/referrals/$(incoming().last_rewarded_referral_id)).data.rewarded == true');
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
});
