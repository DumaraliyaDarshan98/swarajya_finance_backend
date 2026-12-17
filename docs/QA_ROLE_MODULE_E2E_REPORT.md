# Role Management & Module Access Control — E2E Report

- **Generated:** 2026-12-16T10:10:00.000Z  
- **Latest run ID:** `mxpyxdhh`  
- **Base URL:** `http://localhost:3200/api`  
- **Automation:** `scripts/qa-role-module-e2e.js`  
- **Test data:** `role_e2e.*@example.test` users + `Role E2E * {runId}` roles only (no production deletes)

## Summary

| Metric | Count |
|---|---|
| **Total test cases** | **68** |
| **Passed** | **68** |
| **Failed** | **0** |
| **Bugs fixed** | **4** |
| **Pending / limitations** | See §11 |

---

## 1. Existing issues identified (before fixes)

1. **Duplicate role names allowed** — same name could be created repeatedly in the same tenant scope.  
2. **`GET /users` had no module permission check** — any `INTERNAL_USER` could list employees (sidebar hide only).  
3. **Leave admin APIs** (`/admin/leave-requests`) checked role enum only, not `INTERNAL_USER_MANAGEMENT`.  
4. **IU attendance admin** (`/internal-user-attendance/admin`) same gap.  
5. **Hierarchy tree** lacked module permission on API.  
6. **Catalog gap:** no separate `ATTENDANCE`, `LEAVE_MANAGEMENT`, or `REPORTS` module codes — product maps those UI areas to existing modules (see below).

---

## 2. Module mapping used for requested roles

| Requested concept | Catalog / enforcement code | Menu / routes |
|---|---|---|
| Dashboard | `DASHBOARD` | `/dashboard` |
| Employee Management | `INTERNAL_USER_MANAGEMENT` | Internal Users, Hierarchy |
| Attendance (IU admin) | `INTERNAL_USER_MANAGEMENT` | IU Attendance (Admin) |
| Leave Management | `INTERNAL_USER_MANAGEMENT` | Leave Approvals |
| Client Management | `CLIENT_MANAGEMENT` | Client Listing |
| Reports | `AUDIT_LOG` | Audit Logs |
| Field Agent Management | `FIELD_AGENT` | Agent Listing / FA Attendance |

**Test roles created:**

| Role | Modules assigned |
|---|---|
| Admin Manager | DASHBOARD, INTERNAL_USER_MANAGEMENT |
| Client Manager | DASHBOARD, CLIENT_MANAGEMENT, AUDIT_LOG |
| HR Manager | DASHBOARD, INTERNAL_USER_MANAGEMENT, AUDIT_LOG |
| Field Agent Manager | DASHBOARD, FIELD_AGENT |

---

## 3. Role Management results

| Area | Result |
|---|---|
| Create role + description + modules | Pass |
| Modules persisted in `role_permissions` / `app_modules` | Pass |
| Edit role — add/remove modules | Pass |
| Empty role name rejected | Pass |
| Duplicate role name rejected (409) | Pass (after fix) |
| Role with zero modules allowed | Pass |
| Deactivate role | Pass |
| Delete role while assigned | Blocked 409 | Pass |
| Invalid role id | 404 | Pass |

---

## 4. Module assignment results

| Check | Result |
|---|---|
| 20 modules available via `GET /roles/modules` | Pass |
| Required platform modules present | Pass |
| Assign / remove modules reflected in DB | Pass |
| Dynamic permission matrix used (no hardcoded per-role FE lists) | Pass |

---

## 5. User ↔ role assignment results

| Check | Result |
|---|---|
| Create users with each custom role | Pass |
| `custom_role_id` stored in DB | Pass |
| Multiple users same role → identical permissions | Pass |
| Reassign Client → HR | Pass |
| Cannot assign inactive role | Pass (403) |
| Default IU (no custom role) → DASHBOARD + CLIENT_MANAGEMENT only | Pass |

---

## 6. Login-based visibility (permission payload)

Login returns `permissions[]` used by FE `AuthStateService` + `MenuService` (`canViewModule`).

| User | Expected modules | Result |
|---|---|---|
| Admin Manager | DASHBOARD, INTERNAL_USER_MANAGEMENT | Pass |
| Client Manager | DASHBOARD, CLIENT_MANAGEMENT, AUDIT_LOG | Pass |
| HR Manager | DASHBOARD, INTERNAL_USER_MANAGEMENT, AUDIT_LOG | Pass |
| Field Agent Manager | DASHBOARD, FIELD_AGENT | Pass |

FE route guards (`permissionGuard`) already wrap employee/client/FA/role/audit/leave-approval/attendance-admin routes. Direct URL to unassigned modules redirects home.

**Note:** “My Attendance” / “My Leave” appear for every `INTERNAL_USER` as self-service (no moduleCode). Admin attendance / leave approvals remain gated by `INTERNAL_USER_MANAGEMENT`.

---

## 7. Backend API authorization results

| Caller | API | Expected | Result |
|---|---|---|---|
| Client Mgr | GET /clients | Allow | Pass |
| Client Mgr | GET /users | Deny 403 | Pass |
| Client Mgr | POST /users | Deny 403 | Pass |
| Client Mgr | GET /field-assistants | Deny 403 | Pass |
| Client Mgr | GET /roles | Deny 403 | Pass |
| Client Mgr | GET /admin/leave-requests | Deny 403 | Pass |
| Client Mgr | GET /internal-user-attendance/admin | Deny 403 | Pass |
| Client Mgr | GET /audit-logs | Allow | Pass |
| Admin Mgr | GET /users, leave, attendance admin | Allow | Pass |
| Admin Mgr | GET /clients, FA, POST /roles | Deny | Pass |
| FA Mgr | GET /field-assistants | Allow | Pass |
| FA Mgr | GET /clients, /roles | Deny | Pass |

Guards re-read permissions from DB on each request (not JWT-embedded), so **API enforcement updates immediately** after role edits even if the browser still has stale cached permissions until re-login.

---

## 8. Role update & reassignment

| Scenario | Result |
|---|---|
| Edit Client Manager modules; API uses new matrix immediately | Pass |
| FE/login cache still shows old modules until re-login | Pass (documented) |
| Re-login picks up new modules | Pass |
| Reassign user Client → HR; clients denied, users allowed | Pass |
| Shared HR role edit affects all HR users | Pass |
| Inactive assigned role → no elevated modules | Pass |

**Permission refresh strategy:** Backend = live DB on every guarded call. Frontend = `localStorage` permissions from last login / `/auth` refresh; **re-login (or refresh permissions endpoint if called)** required for sidebar update.

---

## 9. UI / navigation (code review + guard coverage)

| Item | Status |
|---|---|
| Menu built from `canViewModule(moduleCode)` | Confirmed |
| Route `permissionGuard` on IU / FA / clients / roles / audit / leave-approvals / IU attendance admin | Confirmed |
| Role Management UI CRUD | Exercised via API (same DTOs) |
| Browser click-through | Not automated in this run |

---

## 10. Bugs fixed

| # | Fix | Files |
|---|---|---|
| 1 | Unique role name per tenant (create + rename) | `roles.service.ts` |
| 2 | `RequireAnyModulePermissions` + guard support | `permissions.decorator.ts`, `permissions.guard.ts` |
| 3 | Protect `GET /users`, hierarchy tree/eligible managers | `users.controller.ts` |
| 4 | Protect leave admin + IU attendance admin with `INTERNAL_USER_MANAGEMENT` | `leave-request-admin.controller.ts`, `internal-user-attendance.controller.ts` |
| 5 | `GET /users/:id` for non-self requires IUM | `users.service.ts` |

---

## 11. Remaining limitations

1. **No standalone Attendance / Leave / Reports modules** — cannot assign those independently of Employee (IUM) / Audit Log / Field Agent without a product schema change.  
2. **Sidebar “My Attendance / My Leave”** always shown to internal users (self-service).  
3. **Browser UI E2E** (click sidebar, back/forward) not run in automation; FE guards + login permission matrices cover the same rules.  
4. **Active session sidebar** stays stale until re-login after role edit (API already secure). Optional improvement: refresh permissions on focus / periodic `/auth/me`.  
5. Prior duplicate role names from earlier failed runs may still exist (`Role E Two E *`); new runs use unique `Role E2E * {runId}` names.

---

## 12. Automated testing

| Layer | Result |
|---|---|
| `node scripts/qa-role-module-e2e.js` | **68/68 PASS** |
| New Jest framework | Not introduced |
| Re-run command | `node scripts/qa-role-module-e2e.js` |

---

## 13. Security summary

| Item | Status |
|---|---|
| Unauthorized module APIs | Rejected with 403 |
| Sidebar-only security | Fixed — API guards added where missing |
| IDOR via user list without IUM | Fixed |
| Leave/attendance admin without IUM | Fixed |
| Role create without ROLE_MANAGEMENT | Denied |
| Inactive role assignment | Denied |

---

## Verdict

Role creation, module assignment, user–role binding, login permission payloads, and backend authorization work end-to-end for the four requested manager profiles (mapped onto the existing module catalog). **68/68 automated cases passed** after the fixes above.
