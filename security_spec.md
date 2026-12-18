# Security Specification — DriveCash (Firestore)

## 1. Data Invariants
1. **Identity & PII Isolation**: `profiles/{userId}` contains PII (`email`, `telefone`, `foto_url`). Only the document owner (`request.auth.uid == userId`) or a verified admin (`isAdmin()`) may `get` it; only `isAdmin()` may `list` profiles.
2. **No Self-Assigned Privileges**: A user creating `profiles/{userId}` MUST set `role: 'user'`, `status: 'active'`, `premium_status: 'none'`. Non-admins cannot mutate `role`, `status`, or arbitrarily set `premium_until`.
3. **Email Verification Required for Writes**: Every client write requires `request.auth != null && request.auth.token.email_verified == true`.
4. **Relational Ownership & Existence**:
   - `manutencoes`, `work_shifts`, and `calculator_goals` CANNOT exist without a valid `vehicle_id` owned by `request.auth.uid`.
   - `lancamentos` CANNOT exist without a valid `categoria_id` owned by `request.auth.uid` (and if `vehicle_id != null`, that vehicle must also belong to `request.auth.uid`).
5. **Master Gate for Support Messages**: `support_tickets/{ticketId}/messages/{messageId}` derives access from `get(/databases/$(database)/documents/support_tickets/$(ticketId))`. Only the ticket owner or `isAdmin()` can read/write messages. Non-admins cannot post `is_admin_reply: true`, nor post to `resolved` tickets.
6. **Terminal State Locking**: Once a `support_tickets` document reaches `status: 'resolved'`, non-admins cannot update it. Once a `payment_receipts` document reaches `approved` or `rejected`, non-admins cannot modify it.
7. **Referral Integrity & Admin-Controlled Premium**: Non-admins CANNOT write or extend `premium_until` (even on `profiles` create with `referred_by`). `referral_codes/{code}` stores only `{ code, createdAt }` without exposing `user_id`. Incrementing `referrals/{referredUserId}.lancamentos_count` (+1) requires atomically creating a new owned `lancamentos/{last_lancamento_id}` in the same batch. Reaching `lancamentos_count >= 10` allows the referrer to register `bonus_requested: true` (`bonus_requested_at == request.time`) pending administrator approval; only `isAdmin()` can set `rewarded: true` and extend `premium_until`.
8. **Temporal Integrity & Immutability**: `createdAt` MUST equal `request.time` on create and remain immutable on update. `updatedAt` MUST equal `request.time` on create and update. `user_id` / `id` / `referred_id` / `referrer_id` / `ticket_id` are immutable after create.
9. **Path Variable & Payload Bounds**: Every document ID path variable must pass `isValidId()` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars). Every string field has explicit `.size()` bounds. Every document creation verifies `keys().hasAll(...) && keys().hasOnly(...)` to block shadow fields.
10. **Secure List Queries**: Every `allow list` rule evaluates `resource.data.user_id == request.auth.uid` (or `referrer_id` / `referred_id` on `referrals`, or `isAdmin()`). No blanket `isSignedIn()` list or read rules exist anywhere.

## 2. The "Dirty Dozen" Attack Payloads
1. **Admin Self-Escalation (`profiles/{uid}` create)**: `{ "id": "userA", "email": "a@test.com", "role": "admin", "status": "active", "premium_status": "none", "referral_code": "ABCD1234", "createdAt": "<request.time>", "updatedAt": "<request.time>" }` -> **PERMISSION_DENIED**
2. **Unlimited Self-Premium (`profiles/{uid}` update)**: `{ "premium_until": "2099-12-31T00:00:00.000Z", "updatedAt": "<request.time>" }` -> **PERMISSION_DENIED**
3. **Shadow Ghost Field (`categorias/{id}` create)**: `{ "user_id": "userA", "nome": "Uber", "tipo": "receita", "isVerified": true, "createdAt": "<request.time>", "updatedAt": "<request.time>" }` -> **PERMISSION_DENIED**
4. **Cross-Tenant Read (`profiles/{userB}` get)**: Authenticated `userA` requesting `get /profiles/userB` -> **PERMISSION_DENIED**
5. **Blanket List Scraping (`lancamentos` list without owner filter)**: Authenticated `userA` querying `lancamentos` without `where('user_id', '==', 'userA')` -> **PERMISSION_DENIED**
6. **Orphaned Maintenance Write (`manutencoes/{id}` create)**: `{ "user_id": "userA", "vehicle_id": "userB_vehicle", "tipo": "Óleo", "intervalo_km": 10000, "ultimo_km_realizado": 1000, "aviso_km_antes": 500, "createdAt": "<request.time>", "updatedAt": "<request.time>" }` -> **PERMISSION_DENIED**
7. **Admin Spoof via Unverified Email**: Auth token with `email: "leoladislau181@gmail.com"`, `email_verified: false` reading `profiles/userB` -> **PERMISSION_DENIED**
8. **ID Poisoning Attack (`vehicles/{1500_char_id}` create)**: Document ID > 128 chars or containing invalid symbols `$foo` -> **PERMISSION_DENIED**
9. **Immutable Field Tampering (`lancamentos/{id}` update)**: Attempting to mutate `createdAt` or `user_id` -> **PERMISSION_DENIED**
10. **Support Ticket Admin Reply Spoof (`support_tickets/{tId}/messages/{mId}` create)**: Non-admin owner sending `{ "ticket_id": "tId", "user_id": "userA", "message": "Approved", "is_admin_reply": true, "createdAt": "<request.time>" }` -> **PERMISSION_DENIED**
11. **Terminal State Violation (`support_tickets/{tId}/messages/{mId}` create)**: Posting a message to a ticket with `status: 'resolved'` -> **PERMISSION_DENIED**
12. **Fake Referral Self-Reward (`referrals/{userA}` create)**: `{ "referrer_id": "userA", "referred_id": "userA", "referred_name": "Self", "lancamentos_count": 10, "rewarded": false, "createdAt": "<request.time>", "updatedAt": "<request.time>" }` -> **PERMISSION_DENIED**
