# Hierarchy E2E QA Report — Dynamic Multi-Level Reporting

- **Generated:** 2026-12-16T09:10:00.000Z (latest re-run)
- **Base URL:** `http://localhost:3200/api`
- **Environment:** Remote MySQL `swarajya_finance` (test users only; no production rows deleted)
- **Test email pattern:** `hier_e2e.*.{runId}@example.test`
- **Automation script:** `scripts/qa-hierarchy-e2e.js`
- **Latest run ID:** `mxpwpi6j`

## Summary

| Metric | Count |
|---|---|
| **Total test cases executed** | **53** |
| **Passed** | **53** |
| **Failed** | **0** |
| **Bugs found** | **2** |
| **Bugs fixed** | **2** |
| **Pending / deferred** | See limitations |

---

## 1. Modules tested

| Module | How tested | Result |
|---|---|---|
| Role Management | Custom “E2E Hierarchy Manager” role with DASHBOARD / IUM / FA / CLIENT / VERIFICATION | Pass |
| Employee (Internal User) Management | Create, list, GET, reporting PATCH, move between managers | Pass |
| Multiple Reporting Persons | Emp1→Mgr1+Mgr2; Emp5 multi add/remove; dedupe | Pass |
| Multi-Level Hierarchy | SA → Senior → Mgr1/Mgr2 → Emp/FA; Mgr3 under SA | Pass |
| Field Agent Management | DB-seeded FA users + reporting edges; hierarchy-scoped FA list | Pass |
| Client Management | Mgr1 clients list (empty scope, no 500); hierarchy filter present | Pass (limited data) |
| Attendance Management | Seeded Present rows; Mgr1 admin list excludes Emp6 | Pass |
| Leave Management | Seeded pending/approved; unauthorized approve blocked; authorized approve works | Pass |
| Dashboard Statistics | `/dashboard/platform` hierarchyScope for Mgr1 vs SA | Pass |
| Auth / Permissions | Role matrix + hierarchy IDOR checks + default Emp FA 403 | Pass |
| Hierarchy Tree / Eligible Managers | Tree roots; eligible list excludes self | Pass |

---

## 2–4. Test cases executed (latest run)

All cases below **PASS**.

### Setup & auth
- AUTH-SA, DB-TABLE, SETUP-ROLE-MODS, SETUP-ROLE
- AUTH-MGR1, AUTH-MGR2, AUTH-MGR3, AUTH-SENIOR, AUTH-EMP1, AUTH-FA1

### Seed (org structure)
- SEED-SENIOR, SEED-MGR1–3, SEED-EMP1–10, SEED-FA, SEED-ATT-LEAVE

### Validation (multiple reporting persons)
- VAL-SELF — reject self as reporting person
- VAL-CIRCULAR — reject Senior → Emp1 circular link
- VAL-DUP — duplicate manager IDs deduped to one
- VAL-MULTI / VAL-REMOVE — add second manager then remove

### Login-wise visibility
- VIS-MGR1-SCOPE — Emp1–5 + self; not Emp6 / Mgr2
- VIS-MGR2-SCOPE — Emp1 (shared) + Emp6–8; not Emp3
- VIS-MGR3-SCOPE — Emp9–10; not Emp1
- VIS-SENIOR-SCOPE — Mgr1/2 + Emp1–8; not Emp9
- VIS-SA-ALL — includes seeded E2E users
- VIS-MGR1-SHARED-EMP1 — both managers can GET Emp1
- VIS-EMP1-SELF — employee can GET self

### Leave / attendance / FA / clients / dashboard
- VIS-MGR1-LEAVE, VIS-MGR1-ATT, VIS-MGR1-FA, VIS-MGR1-CLIENTS
- VIS-MGR1-DASH — `unrestricted:false`, team IU=6, FA=2
- VIS-SA-DASH — `unrestricted:true`
- WF-MGR1-APPROVE-EMP1 — authorized approve (201)
- SEC-MGR1-APPROVE-EMP6 — unauthorized approve (403)
- SEC-MGR1-IDOR-EMP6, SEC-EMP1-IDOR — IDOR blocked (403)
- PERM-EMP-FA — default IU blocked from FA list (403)

### Hierarchy change / UI APIs
- CHG-MOVE, CHG-VIS-AFTER — Emp3 move Mgr1→Mgr2 reflected immediately
- UI-TREE, UI-ELIGIBLE

---

## 5. Bugs identified and fixed

### Bug 1 — Eligible reporting-person picker could include the target user
- **Symptom:** `GET /users/hierarchy/eligible-managers?forUserId={user}` could return the same user (self-report candidate).
- **Impact:** UI could offer an invalid pick; server still rejected on save, but picker was wrong.
- **Fix:** In `ReportingHierarchyService.listEligibleReportingPersons`, always exclude `forUserId` and `excludeUserId` from results.
- **File:** `src/common/services/reporting-hierarchy.service.ts`
- **Verified:** UI-ELIGIBLE PASS after restart.

### Bug 2 — Dashboard KPI wiring for managers (frontend)
- **Symptom:** Platform analytics already returned `hierarchyScope` / team KPIs, but FE types omitted them; Field Agent KPI used Super-Admin-only wallet summary (managers saw 0 agents).
- **Fix:** Extended `PlatformAnalytics` types; dashboard prefers `hierarchyScope.team*` for non–Super Admin managers (clients, internal users, field agents).
- **Files:**
  - `swarajya_finance_frontend/src/app/services/dashboard-analytics.service.ts`
  - `swarajya_finance_frontend/src/app/dashboard/dashboard.component.ts`
- **Verified:** VIS-MGR1-DASH / VIS-SA-DASH PASS against `/dashboard/platform`.

### Test harness note (not a product bug)
- First E2E draft called `/dashboard/analytics/platform` (404). Correct route is `/dashboard/platform`. Script corrected.

---

## 6. Backend APIs exercised

| API | Purpose |
|---|---|
| `POST /auth/login` | Role-wise sessions |
| `GET /roles/modules`, `POST /roles` | Manager custom role |
| `POST /users` | Create IU + reportingPersonIds |
| `GET /users` | Hierarchy-scoped listing |
| `GET /users/:id` | IDOR / shared visibility |
| `PATCH /users/:id/reporting-persons` | Multi-report CRUD + validation |
| `GET /users/hierarchy/tree` | Org tree |
| `GET /users/hierarchy/eligible-managers` | Picker |
| `GET /field-assistants` | FA hierarchy filter |
| `GET /admin/leave-requests` | Leave scope |
| `POST /admin/leave-requests/:id/approve` | AuthZ on approve |
| `GET /internal-user-attendance/admin` | Attendance scope |
| `GET /clients` | Client scope |
| `GET /dashboard/platform` | Scoped KPIs |

---

## 7. Security findings

| Check | Result |
|---|---|
| IDOR GET Emp6 as Mgr1 | **Blocked** 403 |
| IDOR GET Emp6 as Emp1 | **Blocked** 403 |
| Unauthorized leave approve (Mgr1 → Emp6) | **Blocked** 403 |
| Authorized leave approve (Mgr1 → Emp1) | **Allowed** 201 |
| Self / circular reporting | **Rejected** with clear messages |
| Default employee → FA module | **Blocked** 403 (permission matrix) |
| Dashboard leakage (Mgr1 org-wide) | **Not leaked** — `unrestricted:false` with team counts |
| Frontend-only security | **Not relied on** — API filters confirmed |

No remaining IDOR on the exercised user/leave/attendance/FA list paths for the seeded hierarchy.

---

## 8. Database

| Item | Status |
|---|---|
| `user_reporting_relationships` table | Present; unique pair constraint used |
| Migration | `1745000000000-CreateUserReportingRelationships` (already applied) |
| Test data | Additive `hier_e2e_*` users / FA / leave / attendance only |
| Production data | Not deleted or overwritten |

To deactivate test users later:

```sql
UPDATE users SET is_active = 0 WHERE email LIKE 'hier_e2e.%@example.test';
```

---

## 9. Automated testing

| Layer | Status |
|---|---|
| Existing Jest unit suite | Minimal (`app.controller.spec.ts` only) — no prior hierarchy specs |
| New framework | **Not introduced** |
| Executable hierarchy regression | **`node scripts/qa-hierarchy-e2e.js`** — 53/53 pass |
| Unit tests for hierarchy service | Deferred (service needs heavy TypeORM mocks); E2E covers validation + AuthZ |

---

## 10. Org structure used (test-only)

```
Super Admin
├── Senior Manager 1
│   ├── Manager 1 → Emp1–5, FA1–2  (Emp1 also reports to Manager 2)
│   └── Manager 2 → Emp6–8, FA3
└── Manager 3 → Emp9–10, FA4
```

Password for all E2E accounts: `Test@1234`  
Super Admin used for seeding: `superadmin@gmail.com` / `Test@123`

---

## 11. Remaining limitations / not fully covered in this run

1. **Client create + assign managers / employees** — API list scoping verified empty; full client assignment workflow not seeded (Mgr1 had 0 clients). Recommended follow-up seed via `POST /clients` + reporting links.
2. **Field Agent leave** — product leave APIs are internal-user oriented; FA leave not applicable the same way.
3. **Browser UI walkthrough** — not automated in this run; FE dashboard KPI wiring fixed from code review + API evidence.
4. **Export endpoints** — not separately hit; same hierarchy filters as list APIs where implemented.
5. **Inactive reporting person assignment** — validation exists in service; not asserted in this script run.
6. **Jest unit tests** for `ReportingHierarchyService` — still recommended as a follow-up.

---

## 12. How to re-run

```bash
cd swarajya_finance_backend
# ensure API is up on :3200
node scripts/qa-hierarchy-e2e.js
```

Optional env: `QA_BASE_URL`, `QA_EMAIL`, `QA_PASSWORD`.

---

## Verdict

**Hierarchy + multi-reporting + role/permission scoping works end-to-end on the exercised APIs.**  
**53/53 automated cases passed** after fixing eligible-manager self-inclusion and manager dashboard KPI display.  
Re-run the script after future hierarchy changes before claiming regression-safe.
