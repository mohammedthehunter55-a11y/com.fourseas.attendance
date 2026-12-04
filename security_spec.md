# Four Seas (فورسيز) — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Only verified authenticated users (`request.auth != null && request.auth.token.email_verified == true`) may interact with Firestore.
2. Administration privileges belong exclusively to the bootstrapped admin (`mohammedthehunter55@gmail.com` with `email_verified == true`) or explicitly registered documents in `/admins/{uid}`. Users cannot self-assign `role: 'admin'` or `role: 'supervisor'`.
3. Every `employees/{employeeId}` record has strict key allowlisting (`hasAll` + `hasOnly`), bounded string lengths, and immutable `createdAt` / `createdByUid`.
4. PII (`email`, `phone`, `faceReferenceDataUrl`) is isolated in `/employees/{employeeId}/private/info` and readable/writable only by the owner (`uid == request.auth.uid`) or Admin.
5. Attendance check-in records enforce `employeeUid == request.auth.uid` (unless written by Admin), `createdAt == request.time`, `updatedAt == request.time`, valid date pattern `^[0-9]{4}-[0-9]{2}-[0-9]{2}$`, and verified `siteId` existence via `exists(/databases/$(database)/documents/sites/$(incoming().siteId))`.
6. Once an `attendance/{recordId}` reaches terminal state `'completed'`, non-admin users cannot overwrite or revert it.
7. Deductions & bonuses (`/adjustments/{adjustmentId}`) can ONLY be created, updated, or deleted by Admin (`isAdmin()`).
8. Invites (`/invites/{inviteId}`) can ONLY be created or deleted by Admin; an authenticated user may only update a `'pending'` invite to `'claimed'` while setting `claimedByUid == request.auth.uid` and `updatedAt == request.time`.
9. Every `allow list` rule evaluates `resource.data` directly without `get()` or `exists()` lookups to prevent O(n) read-amplification attacks.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Self-Admin Privilege Escalation**: Non-admin user creating `/employees/{uid}` with `role: "admin"` without a valid invite.
2. **Shadow Field Injection on Employee**: Creating `/employees/emp_1` with an extra ghost key `isSuperUser: true`.
3. **Unverified Email Spoofing**: Request claiming `email: "mohammedthehunter55@gmail.com"` with `email_verified: false`.
4. **PII Cross-User Read**: Monitor A attempting `get` on `/employees/emp_B/private/info`.
5. **Orphan Attendance Record**: Employee creating `/attendance/att_1` referencing a non-existent `siteId: "fake_site_999"`.
6. **Impersonated Check-In**: Employee A creating `/attendance/att_2` with `employeeUid: "uid_B"`.
7. **Timestamp Forgery**: Creating `/attendance/att_3` with client-forged `createdAt` instead of `request.time`.
8. **Terminal State Tampering**: Employee updating a `'completed'` attendance record back to `'checked_in'`.
9. **Unauthorized Bonus Self-Grant**: Monitor creating `/adjustments/adj_1` with `type: "bonus", amountEgp: 5000`.
10. **ID Poisoning**: Creating `/employees/<1500-char-id>` or invalid characters `../admin`.
11. **Blanket List Scraping**: Non-admin querying `/adjustments` without `where('employeeUid', '==', uid)`.
12. **Invite Hijack**: User attempting to update an already `'claimed'` invite or alter its `role` from `'monitor'` to `'supervisor'`.
