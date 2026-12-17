# Demo Organization — Complete Real-World E2E Report

- **Generated:** 2026-12-16T11:44:58.420Z
- **Run ID:** `mxq2b0z8`
- **Base URL:** `http://localhost:3200/api`
- **Demo emails:** `demo_org.*.mxq2b0z8@example.test`
- **Script:** `scripts/qa-demo-org-e2e.js`

## Summary

| Metric | Count |
|---|---|
| Total cases | 60 |
| Passed | **60** |
| Failed | **0** |
| Bugs logged | 0 |

## Demo login credentials

| Role | Name | Email | Password |
|---|---|---|---|
| Super Admin | Admin | `superadmin@gmail.com` | `Test@123` |
| Senior Manager | Rahul Mehta | `demo_org.rahul.mehta.mxq2b0z8@example.test` | `Test@1234` |
| Manager 1 | Amit Patel | `demo_org.amit.patel.mxq2b0z8@example.test` | `Test@1234` |
| Manager 2 | Neha Shah | `demo_org.neha.shah.mxq2b0z8@example.test` | `Test@1234` |
| Manager 3 | Karan Desai | `demo_org.karan.desai.mxq2b0z8@example.test` | `Test@1234` |
| Employee EMP-001 | Priya Patel | `demo_org.priya.patel.mxq2b0z8@example.test` | `Test@1234` |
| Employee EMP-002 | Rahul Shah | `demo_org.rahul.shah.mxq2b0z8@example.test` | `Test@1234` |
| Employee EMP-003 | Krunal Mehta | `demo_org.krunal.mehta.mxq2b0z8@example.test` | `Test@1234` |
| Employee EMP-004 | Nisha Desai | `demo_org.nisha.desai.mxq2b0z8@example.test` | `Test@1234` |
| Employee EMP-005 | Jay Patel | `demo_org.jay.patel.mxq2b0z8@example.test` | `Test@1234` |
| Employee EMP-006 | Hiral Shah | `demo_org.hiral.shah.mxq2b0z8@example.test` | `Test@1234` |
| Field Agent FA-001 | Rajesh Patel | `demo_org.fa.rajesh.mxq2b0z8@example.test` | `Test@1234` |
| Field Agent FA-002 | Suresh Shah | `demo_org.fa.suresh.mxq2b0z8@example.test` | `Test@1234` |
| Field Agent FA-003 | Mahesh Desai | `demo_org.fa.mahesh.mxq2b0z8@example.test` | `Test@1234` |

## Organization structure created

```
Super Admin
├── Rahul Mehta (Senior Manager)
│   ├── Amit Patel (Manager 1)
│   │   ├── Employees: Priya Patel, Rahul Shah, Krunal Mehta
│   │   └── Field Agents: Rajesh Patel (Client A), Mahesh Desai (Client C)
│   └── Neha Shah (Manager 2)
│       ├── Employees: Nisha Desai, Jay Patel
│       └── Field Agent: Suresh Shah (Client B)
└── Karan Desai (Manager 3 → Super Admin)
    └── Employee: Hiral Shah
```

## Workflows covered

1. Client A — FA Rajesh + manager Amit visibility
2. Client B — FA Suresh + manager Neha; Amit denied
3. Client C — FA Mahesh; multi-reporting where applicable
4. Employee attendance (Present / Absent / Half Day / Leave)
5. Leave apply / approve / unauthorized block
6. Hierarchy scoping (users, FA, clients, dashboard)
7. Field Agent Work Map API (admin)

## Bugs / findings

| ID | Title | Impact | Status |
|---|---|---|---|
| — | No product hierarchy/visibility bugs in final run (60/60 PASS) | — | — |
| HARNESS-1 | Hard-coded `FA-001` collided on re-run (unique index) | Demo seed failed mid-run | **Fixed** in `qa-demo-org-e2e.js` (`FA-001-{runId}`) |
| HARNESS-2 | Attendance admin returns `{ items, total }` not bare array | Script crash | **Fixed** with `asRows()` normalizer |
| OBS-1 | Work map returns `stops=0` until physical visits are assigned | Expected empty route | Documented — assign PV visits then open Work Map |
| OBS-2 | Manager client visibility needs CLIENT_ADMIN reporting link and/or FA `assignCompanyClient` | Not automatic on `POST /clients` | By design — documented in workflows |

## Enhancements shipped in this effort

| Area | Change |
|---|---|
| Admin Field Agent listing | **Show Work Map** action (live map, sequence, ETA, bike/person icon) |
| Backend | `GET /physical-verifications/admin/work-map` + `/field-agent-tracking` sockets |
| Automation | New `scripts/qa-demo-org-e2e.js` + this report |
| Backend deploy | Nest rebuilt/restarted so work-map route is live |

## Case results

| Case | Title | Status | Detail |
|---|---|---|---|
| AUTH-SA | Super Admin login | **PASS** | superadmin@gmail.com |
| DB-TABLE | Reporting relationships table | **PASS** |  |
| SETUP-ROLE-MODS | Load role modules | **PASS** | 29 modules |
| SETUP-ROLE | Create demo manager role | **PASS** | 8716afeb-1b9d-4f65-986f-fcdb25a513f1 |
| SEED-SENIOR | Create Rahul Mehta (Senior Manager) | **PASS** | becd8b2e-69ee-4dad-ba7f-b8bb85401a47 |
| SEED-MGR1 | Create Amit Patel → Rahul | **PASS** | 0a72541d-948d-47e1-8d76-c632e17eb5a1 |
| SEED-MGR2 | Create Neha Shah → Rahul | **PASS** | f89e11e9-4ad0-457e-bdca-23bb7a996ede |
| SEED-MGR3 | Create Karan Desai → SA | **PASS** | e714fd80-a894-4863-81f8-e4b6c4dd6adc |
| SEED-EMP-001 | Create Priya Patel | **PASS** | EMP-001 |
| SEED-EMP-002 | Create Rahul Shah | **PASS** | EMP-002 |
| SEED-EMP-003 | Create Krunal Mehta | **PASS** | EMP-003 |
| SEED-EMP-004 | Create Nisha Desai | **PASS** | EMP-004 |
| SEED-EMP-005 | Create Jay Patel | **PASS** | EMP-005 |
| SEED-EMP-006 | Create Hiral Shah | **PASS** | EMP-006 |
| WF-CLIENT-A-CREATE | Create Client A Demo Bank | **PASS** | d50c6f29-a645-4037-8def-444fe62ac851 |
| WF-CLIENT-A-ADMIN | Resolve CLIENT_ADMIN for A | **PASS** | 58c5835b-912f-46e8-827a-e17f9b5b8c91 |
| WF-CLIENT-B-CREATE | Create Client B Finance Ltd | **PASS** | 4b581df8-39a6-4d6d-9f29-ceb1207e48b4 |
| WF-CLIENT-B-ADMIN | Resolve CLIENT_ADMIN for B | **PASS** | a1241612-813a-47e0-84a8-325cdc473efe |
| WF-CLIENT-C-CREATE | Create Client C Housing Finance | **PASS** | 2c222307-61d6-4a07-b3d6-08d7b83290ad |
| WF-CLIENT-C-ADMIN | Resolve CLIENT_ADMIN for C | **PASS** | 2f3c2abf-d7e6-4e9a-b791-2b2aed34b2e3 |
| WF1-LINK-CLIENT-A | Client A admin → Amit Patel | **PASS** | Reporting persons updated successfully |
| WF2-LINK-CLIENT-B | Client B admin → Neha Shah | **PASS** | Reporting persons updated successfully |
| WF3-LINK-CLIENT-C | Client C admin → Amit + Neha | **PASS** | Reporting persons updated successfully |
| SEED-FA | Seed FA-001/002/003 + client assignment | **PASS** | 3 agents |
| WF4-SEED-ATT | Seed attendance Present/Absent/Half Day/Leave | **PASS** | 2026-12-16 |
| WF5-SEED-LEAVE | Seed pending/approved/half-day leave rows | **PASS** | 4 leaves |
| AUTH-AMIT | Login Amit Patel | **PASS** | Login successful |
| AUTH-NEHA | Login Neha Shah | **PASS** |  |
| AUTH-KARAN | Login Karan Desai | **PASS** |  |
| AUTH-RAHUL | Login Rahul Mehta | **PASS** |  |
| AUTH-PRIYA | Login Priya Patel | **PASS** |  |
| AUTH-FA001 | Login Rajesh Patel FA-001 | **PASS** | Login successful |
| VIS-AMIT-EMP | Amit sees Priya (report) | **PASS** | count=5 |
| VIS-AMIT-NOT-HIRAL | Amit does not see Hiral (Karan tree) | **PASS** |  |
| VIS-AMIT-JAY | Amit sees Jay (multi-reporting) | **PASS** |  |
| VIS-AMIT-NOT-NISHA | Amit must not see Nisha | **PASS** |  |
| VIS-NEHA-NISHA | Neha sees Nisha | **PASS** |  |
| VIS-NEHA-JAY | Neha sees Jay (shared) | **PASS** |  |
| VIS-NEHA-NOT-PRIYA | Neha does not see Priya | **PASS** |  |
| VIS-RAHUL-TEAM | Rahul sees Amit+Neha teams | **PASS** | count=8 |
| VIS-RAHUL-NOT-HIRAL | Rahul does not see Karan employee Hiral | **PASS** |  |
| WF1-AMIT-CLIENT-A | Amit can see Client A | **PASS** | count=2 |
| WF2-AMIT-NOT-CLIENT-B | Amit cannot see Client B | **PASS** |  |
| WF3-AMIT-CLIENT-C | Amit can see Client C | **PASS** |  |
| WF2-AMIT-IDOR-B | Amit GET Client B blocked | **PASS** | status=403 |
| WF2-NEHA-CLIENT-B | Neha can see Client B | **PASS** |  |
| WF3-NEHA-CLIENT-C | Neha can see Client C (multi) | **PASS** |  |
| WF1-NEHA-NOT-CLIENT-A | Neha cannot see Client A | **PASS** |  |
| VIS-KARAN-NO-ABC | Karan cannot see Clients A/B/C | **PASS** | count=0 |
| VIS-AMIT-FA001 | Amit sees Rajesh FA-001 | **PASS** | count=2 |
| VIS-AMIT-NOT-FA002 | Amit does not see Suresh FA-002 | **PASS** |  |
| WF4-AMIT-ATT | Amit attendance includes Priya | **PASS** | count=4 |
| WF4-AMIT-ATT-SCOPE | Amit attendance excludes Hiral | **PASS** |  |
| WF5-AMIT-APPROVE-PRIYA | Amit approves Priya leave | **PASS** | Leave request approved |
| WF5-AMIT-BLOCK-HIRAL | Amit cannot approve Hiral leave | **PASS** | status=403 |
| WF5-PRIYA-APPLY | Priya applies leave via API | **PASS** | Leave request submitted |
| DASH-AMIT | Amit dashboard hierarchyScope | **PASS** | {"unrestricted":false,"teamInternalUsers":5,"teamFieldAgents":2,"teamClients":2} |
| DASH-SA | SA dashboard unrestricted | **PASS** | {"unrestricted":true,"teamInternalUsers":83,"teamFieldAgents":18,"teamClients":17} |
| WORKMAP-FA001 | Admin work-map for FA-001 | **PASS** | stops=0 |
| UI-TREE | Hierarchy tree API | **PASS** | Reporting hierarchy fetched successfully |

## Manual UI smoke checklist (use latest credentials above)

1. Login as **Amit Patel** → Users list shows Priya/Rahul Shah/Krunal/Jay only (not Hiral/Nisha).
2. Clients → sees Client A + Client C; not Client B.
3. Field Agents → Rajesh + Mahesh; open **Work map** (empty until visits assigned).
4. Attendance admin → team Present/Absent/Half Day rows for today.
5. Leave admin → approve/reject only subordinates.
6. Login as **Neha Shah** → Client B + C; not Client A.
7. Login as **Karan Desai** → no Client A/B/C; only Hiral in IU scope.
8. Login as **Rajesh Patel (FA)** → field-agent portal loads.

## Notes

- Demo users are left active for manual UI login testing (`demo_org.*.mxq2b0z8@example.test`).
- Earlier failed runs also left orphan demo users (`mxq26076`, `mxq28ztt`) — safe to deactivate by email pattern.
- Field agents seeded via DB (+ reporting + `assign_company_client`) to avoid heavy FA form friction.
- Client visibility for managers is via CLIENT_ADMIN reporting edge and/or FA `assignCompanyClient`.
- Re-run: `node scripts/qa-demo-org-e2e.js`
