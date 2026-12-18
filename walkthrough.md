# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Open Super Admin Setup | `src/middleware/auth.middleware.ts` | 93 | First-visit bootstrap previously allowed an unprovisioned Google sign-in to auto-claim Super Admin privileges when triggered. | Critical | Fixed | Replaced open auto-claim with an atomic advisory-locked `bootstrapSuperAdminWithToken` endpoint requiring `email_verified === true`, a 16+ char server `ADMIN_BOOTSTRAP_SECRET` checked via timing-safe comparison, and permanent `410` lock once a Super Admin exists. Unprovisioned users receive `403`. |
| Stuck OAuth Verification UX | `src/App.tsx` | 76 | Sign-in state could remain stuck on "Verifying Account..." when a Google popup closed silently or `/api/auth/me` returned an error/delay. | Medium | Fixed | Added a 20s popup timeout and Firebase error code mapping in `src/lib/firebase.ts`, duplicate-click guard, 15s verification watchdog in `src/App.tsx`, and explicit "Retry Verification" and "Sign Out & Switch Account" controls in `src/components/Phase1AuthScreen.tsx`. |
| Token Revocation & UID Hijack | `src/middleware/auth.middleware.ts` | 253 | Token verification did not check Firebase token revocation, `email_verified`, or UID mismatch on pre-existing staff emails. | High | Fixed | Enabled `verifyIdToken(token, true)`, blocked unverified emails (`403`), and rejected mismatched UIDs against bound user records (`403` + security audit event). |
| Session Idle Timeout & Global Logout | `src/middleware/auth.middleware.ts` | 397 | Sessions had no sliding idle inactivity timeout and no way to terminate all sessions across devices. | High | Fixed | Added `lastActivityAt` tracking with a configurable 30-minute idle expiration (`isSessionInvalid`), automatic session revocation on expiry/idle/role change/suspension, and `POST /api/auth/logout-all` revoking DB sessions and Firebase refresh tokens. |
| Missing Multi-Factor Authentication | `src/services/phase1.service.ts` | 1059 | Sensitive administrative routes lacked step-up second-factor protection. | High | Fixed | Implemented RFC-6238 TOTP MFA with AES-256-GCM encrypted secrets, single-use hashed backup codes, 5-attempt account lockout (`423`), `requireMfaIfEnabled` middleware on sensitive admin routes, and full UI enrollment in `src/components/SecuritySettingsCard.tsx`. |
| RBAC Privilege Escalation | `src/services/phase1.service.ts` | 365 | Non-Super Admin managers with `roles.manage` or `users.manage` could potentially assign/create privileged roles or tamper with their own role/branch scope. | Critical | Fixed | Restricted `super_admin` and `admin` role/user management and privileged permission assignment (`roles.manage`, `users.manage`, `settings.manage`, `audit.view`, `branches.manage`) strictly to `super_admin`, blocked self-role/branch/status changes, and revoked affected sessions immediately. |
| Cross-Branch IDOR / BOLA | `src/services/erpModules.service.ts` | 517 | Certain branch-scoped endpoints allowed referencing another branch's shipment IDs in expenses, transfers, manifests, quotations, or performance summaries. | High | Fixed | Enforced `resolveBranchScope` checks on referenced shipments in expenses, transfer origin/destination branches, manifest `shipmentIds` selection and filter dropdowns, quotations, and SQL branch aggregates. |
| Unprotected API Docs Endpoint | `src/routes/phase1.routes.ts` | 676 | `/api/docs` exposed internal API schema documentation without authentication or permission checks. | Medium | Fixed | Protected `GET /api/docs` behind `requireAuth` and `requirePermission('audit.view')`. |
| Unsafe Asset & Website URLs | `src/services/phase1.service.ts` | 1335 | Company logo, stamp, signature, and website fields accepted arbitrary URI schemes such as `javascript:` or inline SVG payloads. | High | Fixed | Added `validateSafeAssetUrl` and `validateSafeWebsiteUrl` rejecting control characters, traversal (`..`, `//`), `javascript:`/`vbscript:`, and SVG data URIs while permitting HTTPS URLs, safe root-relative paths, and raster data URIs. |
| Unredacted Audit Payloads | `src/services/audit.service.ts` | 35 | Audit log `oldValues` and `newValues` stored raw model snapshots without stripping secret keys. | Medium | Fixed | Added recursive `redactSensitiveValues` filtering (`password`, `secret`, `token`, `hash`, `mfaSecretEncrypted`, `mfaBackupCodesHash`, `authorization`, `cookie`) before persistence. |
| Missing Security Headers & Source Map Exposure | `server.ts` | 18 | Production bundle could emit client source maps and lacked strict CSP/referrer directives and tighter auth/public rate limits. | Medium | Fixed | Disabled `x-powered-by`, configured Helmet CSP (`objectSrc: 'none'`, `baseUri: 'self'`, `frameAncestors` allowlist), HSTS in production, strict `Referrer-Policy`, tightened `/api/auth` (40 req/15m) and `/api/public` (60 req/15m) rate limits, and set `build.sourcemap: false` in `vite.config.ts`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| SQL Query Safety | `src/services/cargo.service.ts`, `src/services/erpModules.service.ts` | Uses Drizzle ORM parameterized queries and validated input schemas (`zod`) across all endpoints. |
| Client Token Handling | `src/lib/firebase.ts` | Keeps Firebase ID tokens strictly in memory (`auth.currentUser.getIdToken()`) with zero `localStorage` or `sessionStorage` credential storage. |
| Public Tracking & QR Verification | `src/services/cargo.service.ts` | Masks customer names (`Hod***`) and phone numbers (`***0988`) on `/api/public/track/:code` and `/api/public/verify/:code`. |
| Concurrency & Financial Integrity | `src/services/numbering.service.ts` | Uses PostgreSQL transactional row locking for sequential document numbers and server-side billing calculations. |
| XSS-Safe UI Rendering | `src/components/` | Renders user-supplied cargo and customer strings through React's default escaping without raw HTML injection. |

## PoC Verification

### Unauthenticated Access & Open Super Admin Claim Blocked
#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Authentication & Open Privilege Initialization |
| Impact | Critical |
| Affected File | `src/middleware/auth.middleware.ts:93` |
| Test Scenario | Unauthenticated `GET` to `/api/users`, `/api/docs`, `/api/shipments`, and unprovisioned Google login / wrong-secret `POST /api/auth/bootstrap`. |

#### How It Was Fixed
Protected endpoints require `requireAuth` (`adminAuth.verifyIdToken(token, true)`), unprovisioned accounts receive `403`, and `/api/auth/bootstrap` requires an active `ADMIN_BOOTSTRAP_SECRET` (16+ characters), verified email, and zero existing `super_admin` rows under a PostgreSQL transaction advisory lock.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated requests arrive at `/api/users`, `/api/roles`, `/api/settings`, `/api/audit-logs`, `/api/docs`, `/api/shipments`, `/api/expenses` | `requireAuth` checks `Authorization: Bearer` header and rejects with `401` |
| 2 | Unprovisioned verified Google account (`random-outsider@gmail.com`) reaches `authenticateVerifiedIdentity` at `src/middleware/auth.middleware.ts:300` | No matching user row exists; logs `UNPROVISIONED_LOGIN_DENIED` and returns `403` without creating an admin |
| 3 | `bootstrapSuperAdminWithToken` called with wrong secret or after initialization at `src/middleware/auth.middleware.ts:111-194` | Returns `403` on secret mismatch and `410` once Super Admin exists |

#### Conclusion
**Fix Verified** - Neither unauthenticated callers nor unprovisioned accounts can reach protected data or claim Super Admin access.

---

### Privilege Escalation & Immediate Session Revocation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Role-Based Access Control (Privilege Escalation) |
| Impact | Critical |
| Affected File | `src/services/phase1.service.ts:365` |
| Test Scenario | Non-Super Admin attempting to create a role with `roles.manage`/`users.manage`, edit the `admin` role, create a `super_admin` user, or escalate their own role. |

#### How It Was Fixed
Enforced `actor.roleSlug === 'super_admin'` before modifying privileged roles (`super_admin`, `admin`), assigning privileged permissions, or creating administrative users, blocked self-role/branch edits, and revoked active sessions whenever a user's status, role, or branch changes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `createCustomRole` checks `PRIVILEGED_ROLE_SLUGS` and `hasPrivilegedPermissions` (`src/services/phase1.service.ts:365`) | Logs `ROLE_ESCALATION_BLOCKED` and throws `403` for non-Super Admins |
| 2 | `updateUserRecord` checks `existing.id === actor.id` and `targetRole.slug` (`src/services/phase1.service.ts:758-815`) | Blocks self-promotion and admin elevation with `403` |
| 3 | Suspending or updating a staff account executes session update at `src/services/phase1.service.ts:855-866` | Immediately sets `revokedAt` on active DB sessions and revokes Firebase refresh tokens |

#### Conclusion
**Fix Verified** - Privilege escalation paths are blocked server-side and permission/status changes take effect immediately.

---

### Multi-Branch IDOR & Transfer Authorization Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Branch Ownership Validation (IDOR / BOLA) |
| Impact | High |
| Affected File | `src/services/erpModules.service.ts:517` |
| Test Scenario | A Branch B clerk attempting to read Branch A shipment details, link a Branch A shipment to an expense, forge a transfer from Branch A, mark a transfer received at Branch A, or include Branch A shipments in a manifest. |

#### How It Was Fixed
Applied `resolveBranchScope` checks across referenced shipments, transfer origin/destination branches, manifest shipment arrays, and report SQL filters.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Branch B actor requests Branch A shipment via `getShipmentDetail` or `createExpense` (`src/services/erpModules.service.ts:517`) | `resolveBranchScope(actor, linkedShip.branchId).allowed` evaluates false and throws `403` |
| 2 | Branch B actor calls `createCargoTransfer` with `fromBranchId = branchA.id` (`src/services/erpModules.service.ts:797`) | Origin branch check rejects with `403` |
| 3 | Branch B actor calls `createCargoManifest` with Branch A `shipmentIds` (`src/services/erpModules.service.ts:2084`) | Scope verification rejects cross-branch shipment IDs with `403` |

#### Conclusion
**Fix Verified** - Single-branch staff cannot read, bill, transfer, or manifest cargo belonging to another branch.

---

### Malicious Image/Asset URLs & Secret Redaction in Audit Logs
#### Summary
| Field | Value |
|---|---|
| Issue Type | Stored Script Injection Risk & Sensitive Data Logging |
| Impact | High |
| Affected File | `src/services/phase1.service.ts:1335` |
| Test Scenario | Submitting `javascript:alert(1)` as `logoUrl` or `data:image/svg+xml;base64,...` as `stampUrl` in company settings, plus inspecting audit logs after MFA enrollment. |

#### How It Was Fixed
`validateSafeAssetUrl` blocks unsafe protocols and SVG data URIs at settings save time, and `redactSensitiveValues` masks secret/token/MFA fields prior to inserting `audit_logs` rows.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `updateCompanySettings` calls `validateSafeAssetUrl` (`src/services/phase1.service.ts:1336-1339`) | Rejects `javascript:` and `data:image/svg+xml` payloads with `400` |
| 2 | `writeAuditLog` passes payloads through `redactSensitiveValues` (`src/services/audit.service.ts:35-36`) | Replaces secret, token, hash, and MFA fields with `[REDACTED]` |

#### Conclusion
**Fix Verified** - Dangerous URL payloads are rejected before storage and audit logs never retain raw secrets or MFA keys.
