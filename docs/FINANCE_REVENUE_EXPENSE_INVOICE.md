# Revenue, Expense & Client Invoice System

## Overview

Persisted monthly client invoices from **ACCEPTED** MIS records, payment tracking, admin **Revenue Monitoring**, **Expense Monitoring**, and **Salary Payment Tracking** (IU + FA payables with partial payments).

## SQL

Run:

`scripts/sql/add-finance-invoices-expenses.sql`

`scripts/sql/add-salary-payment-tracking.sql` (or `npm run fix:salary-payment-tracking`)

## APIs

### Admin (`/api/admin/finance`) — SUPER_ADMIN, INTERNAL_USER

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/revenue` | Revenue monitoring aggregates |
| GET | `/expenses` | Expense monitoring aggregates (accrued vs paid salaries) |
| GET | `/summary` | Billed / received / outstanding / expenses / net |
| POST | `/expenses` | Create manual expense |
| DELETE | `/expenses/:id` | Delete manual expense |
| GET | `/invoices/preview?clientId&year&month` | Unbilled ACCEPTED MIS preview |
| POST | `/invoices/generate` | Create consolidated monthly invoice + PDF + email |
| GET | `/invoices` | List invoices (filters) |
| GET | `/invoices/:id` | Invoice detail |
| GET | `/invoices/:id/pdf` | Download PDF |
| POST | `/invoices/:id/payments` | Record payment (Cheque/RTGS/NEFT/UPI/Bank Transfer/Other) |
| POST | `/salary-payables/generate` | Generate month/year salary payables from IU/FA salary structure |
| GET | `/salary-payables` | List/filter salary payables |
| GET | `/salary-payables/history` | Payment history + audit log |
| GET | `/salary-payables/:id` | Payable detail + payments |
| POST | `/salary-payables/:id/payments` | Record salary payment (Cash/Cheque/RTGS/NEFT/UPI/Bank Transfer) |
| POST | `/salary-payables/:id/status` | Set ON_HOLD or release to PENDING |

### Client (`/api/finance`) — CLIENT_ADMIN, CLIENT_USER

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/invoices` | Own invoices only |
| GET | `/invoices/:id` | Own invoice detail |
| GET | `/invoices/:id/pdf` | Download own PDF |

## Frontend

- Admin: **Finance → Revenue Monitoring**, **Expense Monitoring**, **Salary Payments**
- Client Details → **Invoices** tab + **Generate Bill**
- Client portal → **Invoices** (view/download only)
- Field Agent add/edit → **Monthly net salary** (stored as `salary_structure`)

## Rules

- Only `ACCEPTED` MIS with `invoice_id IS NULL` in the billing period (`decided_at`) are billed.
- One active invoice per client + year + month.
- MIS rows get `invoice_id` / `billed_at` to prevent double billing.
- Statuses: PENDING, PARTIALLY_PAID, PAID, OVERDUE, CANCELLED.
- Received revenue = sum of `amount_paid` only (never unpaid billed amounts).
- Salary payables start as **PENDING** after generate; never auto-paid.
- **Internal User** monthly salary is attendance-based: Mon–Sat working days; Present=1, Half Day=0.5, missing/Absent=LOP; payable = (full net ÷ working days) × payable days. Snapshot stores `attendanceBreakdown`.
- Salary statuses: PENDING, PARTIALLY_PAID, PAID, ON_HOLD.
- Expense Monitoring cash total uses **salary paid** (not unpaid accrued); payable vs paid shown separately for IU and FA.
- Recording a salary payment syncs a `business_expenses` row with `sourceType=SALARY_PAYMENT` (idempotent).

## Example scenarios

1. **Happy path** — Client has 3 ACCEPTED MIS in Nov 2026. Admin generates Nov bill → `INV-202611-0001`, email with PDF, Revenue shows billed + pending. Client pays via NEFT full amount → PAID; Revenue received updates.
2. **Partial** — Invoice ₹10,000; first UPI ₹4,000 → PARTIALLY_PAID; second Cheque ₹6,000 → PAID; two payment history rows.
3. **Duplicate guard** — Second generate for same client/month → 409.
4. **Expense** — Active IU with `netSalary` 50,000 appears under INTERNAL_SALARY; approved FA withdrawal appears under FIELD_AGENT_WITHDRAWAL; net = received − expenses on Summary.
5. **Salary** — Generate Dec 2026 IU + FA payables → PENDING. Partial NEFT → PARTIALLY_PAID; second payment → PAID; Expense Monitoring paid/pending cards update; history + audit retained.
