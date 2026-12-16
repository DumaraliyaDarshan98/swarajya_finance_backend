# QA Report — Leave Management (P0)

**Run at:** 2026-12-15T12:53:02.221Z
**Base URL:** http://localhost:3200/api

## Summary

| Result | Count |
|--------|------:|
| PASS | 15 |
| FAIL | 0 |
| **Total** | **15** |

**Verdict:** PASS

| Case | Title | Status | Detail |
|------|-------|--------|--------|
| AUTH-SA | Super Admin login | **PASS** | superadmin@gmail.com |
| IU-01 | Prepare IU credentials | **PASS** | akshay.y1595@yopmail.com |
| AUTH-IU | Internal User login | **PASS** | akshay.y1595@yopmail.com |
| LV-01 | Get my leave balance | **PASS** | balance=12 entitled=12 |
| LV-02 | Apply paid leave | **PASS** | 2026-12-16 id=c0a2b176-f82d-4b86-a722-e73ce2001bd6 |
| LV-03 | List my leave requests | **PASS** | count=1 |
| LV-04 | Admin list pending | **PASS** | HTTP 200 |
| LV-05 | Admin approve leave | **PASS** | status=APPROVED |
| LV-06 | Attendance synced as Leave | **PASS** | 2026-12-16 |
| LV-08 | Balance consumed on approve | **PASS** | used 0 → 1 |
| LV-09 | Apply unpaid leave | **PASS** | 2026-12-17 |
| LV-10 | Admin reject leave | **PASS** | REJECTED |
| LV-11 | Apply half-day sick leave | **PASS** | 2026-12-18 |
| LV-12 | Employee cancel pending | **PASS** | CANCELLED |
| LV-13 | SA blocked from apply (IU-only) | **PASS** | HTTP 403 |

## Covered P0 scope

- Employee apply (PAID / SICK / UNPAID, half-day)
- Balance view + consume on approve
- Admin approve / reject
- Cancel pending
- Attendance sync (`Leave` status + leave_request_id)
- Salary still uses Leave as payable; Unpaid Leave / absent → LOP path
