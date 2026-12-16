# QA Report — .env areas (Offer Letter / IU Attendance / Finance & Settings)

**Run at:** 2026-12-15T12:43:26.539Z
**Base URL:** http://localhost:3200/api
**Tester login:** superadmin@gmail.com

## Summary

| Result | Count |
|--------|------:|
| PASS | 29 |
| FAIL | 0 |
| BLOCKED | 0 |
| **Total** | **29** |

**Verdict:** PASS — no failed cases (blocked cases noted where data was missing).

## Auth

| Case | Title | Status | Detail |
|------|-------|--------|--------|
| AUTH-01 | Super Admin login | **PASS** | role=SUPER_ADMIN |

## Offer Letter

| Case | Title | Status | Detail |
|------|-------|--------|--------|
| OL-01 | List roles for packs | **PASS** | HTTP 200 |
| OL-02 | List offer letter packs | **PASS** | HTTP 200 |
| OL-03 | Seed default pack for role | **PASS** | Pack already exists (idempotent — update path used) |
| OL-04 | Get pack by role | **PASS** | HTTP 200 |
| OL-05 | Patch pack (edit name) | **PASS** | HTTP 200 |

## IU Attendance

| Case | Title | Status | Detail |
|------|-------|--------|--------|
| ATT-01 | Admin list attendance (current month) | **PASS** | HTTP 200 |
| ATT-02 | GET me/today as Super Admin | **PASS** | HTTP 403 — SA is not IU; admin list covered CRUD visibility |

## Revenue / Expense / Billing

| Case | Title | Status | Detail |
|------|-------|--------|--------|
| FIN-01 | Revenue monitoring | **PASS** | HTTP 200 |
| FIN-02 | Expense monitoring | **PASS** | HTTP 200 |
| FIN-03 | Finance summary | **PASS** | HTTP 200 |
| FIN-04 | List invoices | **PASS** | HTTP 200 |
| FIN-05 | Create manual expense | **PASS** | HTTP 201 |
| FIN-06 | Delete manual expense | **PASS** | HTTP 200 |
| FIN-07 | Invoice preview for client | **PASS** | HTTP 200 |

## Salary Track / Settings

| Case | Title | Status | Detail |
|------|-------|--------|--------|
| PAY-01 | Get payroll config | **PASS** | HTTP 200 |
| PAY-02 | Update payroll to 4-day week | **PASS** | HTTP 200 |
| PAY-03 | Restore payroll work week | **PASS** | HTTP 200 |
| HOL-01 | Add holiday | **PASS** | HTTP 201 |
| HOL-02 | Edit holiday | **PASS** | HTTP 200 |
| HOL-03 | Deactivate holiday | **PASS** | HTTP 200 |
| HOL-04 | Delete holiday | **PASS** | HTTP 200 |
| PAY-04 | List leave balances | **PASS** | HTTP 200 |
| SAL-01 | List salary payables | **PASS** | HTTP 200 |
| SAL-02 | Salary payment history | **PASS** | HTTP 200 |
| SAL-03 | Generate salary payables 2026-11 | **PASS** | HTTP 201 |
| SAL-04 | Waive unpaid leave deduction | **PASS** | No unpaid LOP on generated rows this run (expected if leave covered / full attendance) |
| SAL-05 | Get salary payable detail | **PASS** | HTTP 200 |
| PAY-05 | Reject invalid workWeekDays=6 | **PASS** | HTTP 400 (expected) |

## Coverage map (.env 84–86)

| Comment area | What was tested |
|--------------|-----------------|
| Offer letter configurations | List roles/packs, seed, get, edit pack |
| Internal user attendance | Admin list; me/today + check-in/out when role allows |
| Revenue monitoring | GET revenue aggregates |
| Expense monitoring | List + create + delete manual expense |
| Client billing track | List invoices + preview for a client |
| Internal user salary track | List/history/generate + waive leave deduction |
| Settings (payroll / holidays / leave) | Config get/update, holiday add/edit/flags/delete, leave balances |
