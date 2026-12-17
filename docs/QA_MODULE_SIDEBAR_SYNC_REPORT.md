# Sidebar ↔ Role Management Module Synchronization Report

- **Generated:** 2026-12-16T10:25:00.000Z  
- **Automation:** `scripts/qa-module-sidebar-sync.js` + catalog seed on API boot  
- **Latest automated sync checks:** **9/9 PASS**

---

## Summary

| Metric | Value |
|---|---|
| Platform sidebar main groups | 6 (Masters, Finance, User Management, Hiring, Verification, Field Agent) + top-level Dashboard / Audit / Settings |
| Assignable sidebar module codes | 22 |
| DB modules **before** | 20 (flat, no hierarchy) |
| DB modules **after** | **29** (23 assignable + 6 groups) |
| Missing modules added | ATTENDANCE, LEAVE_MANAGEMENT, HIRING_POSITIONS + 6 GROUP_* parents |
| Duplicate modules created | **0** (idempotent upsert by `code`) |
| Existing role assignments preserved | Yes (IUM → ATTENDANCE/LEAVE backfill) |
| Automated sync tests | **9 passed / 0 failed** |

---

## What changed

### Database
- Columns: `app_modules.parent_code`, `app_modules.is_group`
- SQL: `scripts/sql/add-app-module-hierarchy.sql` + `scripts/run-add-app-module-hierarchy.js`
- Migration: `1745100000000-AddAppModuleHierarchy.ts`
- Catalog source of truth: `src/common/constants/app-module-catalog.ts`
- Boot sync: `RolesService.ensureModuleCatalogSynced()` (replaces insert-only seed)

### New / split assignable modules
| Code | Purpose | Sidebar |
|---|---|---|
| `ATTENDANCE` | IU attendance admin | User Management → Attendance |
| `LEAVE_MANAGEMENT` | Leave approvals | User Management → Leave Management |
| `HIRING_POSITIONS` | Hiring positions | Hiring → Hiring Position |

Roles that already had `INTERNAL_USER_MANAGEMENT` automatically received matching `ATTENDANCE` + `LEAVE_MANAGEMENT` permissions (idempotent backfill).

### Frontend
- `menu.service.ts` — Attendance / Leave / Hiring Positions / optional Masters use correct codes
- `app.routes.ts` — route guards for ATTENDANCE, LEAVE_MANAGEMENT, HIRING_POSITIONS
- Role Management UI — hierarchical groups with parent All / partial selection

### Backend authorization
- Leave admin → `LEAVE_MANAGEMENT`
- IU attendance admin → `ATTENDANCE`
- Hiring positions admin → `HIRING_POSITIONS` (INTERNAL_USER + permission; SA still full)

---

## Module-wise comparison

| Module | Sidebar | Database | Role Management | Status |
|---|---|---|---|---|
| Dashboard | Yes | Yes | Yes | Pass |
| Masters (group) | Yes (nav group) | Yes (`GROUP_MASTERS`) | Yes (group) | Pass |
| Physical Verification Types | Yes | Yes | Yes | Pass |
| Physical Sub Categories | Yes | Yes | Yes | Pass |
| Physical Products | Yes | Yes | Yes | Pass |
| Training | Yes | Yes | Yes | Pass |
| Tax / Billing & Finance | Yes | Yes (`BILLING`) | Yes | Pass |
| Portal / AI / RCU / Forensics | Yes (when permitted) | Yes | Yes | Pass |
| Finance (group) | Yes | Yes (`GROUP_FINANCE`) | Yes | Pass |
| User Management (group) | Yes | Yes (`GROUP_USER_MGMT`) | Yes | Pass |
| Internal Users | Yes | Yes | Yes | Pass |
| Reporting Hierarchy | Yes (under Internal Users perm) | via `INTERNAL_USER_MANAGEMENT` | via Internal Users | Pass |
| Attendance | Yes | Yes (`ATTENDANCE`) | Yes | Pass |
| Leave Management | Yes | Yes (`LEAVE_MANAGEMENT`) | Yes | Pass |
| Client Management | Yes | Yes | Yes | Pass |
| Role Management | Yes | Yes | Yes | Pass |
| Audit Logs / Reports | Yes | Yes (`AUDIT_LOG`) | Yes | Pass |
| Hiring (group) | Yes | Yes | Yes | Pass |
| Hiring Positions | Yes | Yes (`HIRING_POSITIONS`) | Yes | Pass |
| Departments | Yes | Yes | Yes | Pass |
| Designations | Yes | Yes | Yes | Pass |
| Verification (group) | Yes | Yes | Yes | Pass |
| Verification Cases | Yes | Yes | Yes | Pass |
| Field Agent (group) | Yes | Yes | Yes | Pass |
| Field Agents | Yes | Yes | Yes | Pass |
| Settings | Yes | Yes | Yes | Pass |
| Client Users | Client nav | Yes (`USER_MANAGEMENT`) | Yes (client roles) | Pass |
| My Attendance / My Leave | Self-service IU | N/A (not RBAC modules) | N/A | Intentional |

---

## Parent–child Role UI behavior

| Condition | Behavior |
|---|---|
| All children selected | Parent **All** checked |
| Some children selected | Parent shows partial style |
| Parent All toggled on | All child CRUD sets granted |
| Parent All toggled off | All child permissions cleared |
| Individual child | Independent; does not grant siblings |
| Group rows | Not saved to `role_permissions` |

---

## Remaining limitations

1. **My Attendance / My Leave** remain self-service for all internal users (no separate RBAC module by design).  
2. **Reporting Hierarchy** shares `INTERNAL_USER_MANAGEMENT` with Internal Users (same permission surface).  
3. **BILLING** covers Tax + Finance screens (one permission code).  
4. Active browser sessions still need **re-login** for sidebar cache after role edits (API enforces immediately).  
5. Field-agent portal menu still uses coarse `FIELD_AGENT` for cases/wallet/attendance (matches prior design).

---

## How to re-verify

```bash
cd swarajya_finance_backend
node scripts/run-add-app-module-hierarchy.js   # once for columns
# restart API (seed sync runs on boot)
node scripts/qa-module-sidebar-sync.js
```

---

## Verdict

Sidebar navigation codes, database `app_modules`, and Role Management are synchronized with a hierarchical catalog. Missing Attendance / Leave / Hiring Positions modules were added without duplicating records or wiping existing role assignments.
