# Physical Verification Module — Audit, Gap Analysis & Implementation Report

- Date: 20 Dec 2026
- Scope: backend `swarajya_finance_backend` (NestJS + TypeORM/MySQL) and frontend `swarajya_finance_frontend` (Angular)
- Final E2E run: `docs/QA_PV_WORKFLOW_E2E_mxuvj3h2.json` — **104 passed, 0 failed**

---

## 1. Executive summary

The existing module was extended in place. It was not rebuilt, and the existing business flow is unchanged: client creates a request, sampler reviews and assigns, field agent visits, sampler reviews, report.

The audit found three kinds of problem:

- **Security gaps.** Staff actions that loaded a case without checking the user's scope, and no visibility rules for drafts.
- **Workflow gaps.** No "Partial Assign" state, re-submit wiped agent assignments, there was no final status, and approving a document did not require a remark.
- **Infrastructure gaps.** Notifications were polling-only, the ETA was hardcoded at 28 km/h, there was no 7 PM auto-checkout, and dates were in UTC instead of IST.

All of these were fixed and verified end-to-end against the running backend. The test used a realistic organisation:

- Team leader T1, with samplers S1 and S2 reporting to T1.
- Field agent F1 reporting to S1, and F2 reporting to S2.
- Client C1 handled by S1; clients C2 and C3 handled by S2.
- A view-only user V1.

Items that were **not** verified live are listed in section 13. They are the 7 PM auto-checkout run, real email delivery, browser-side socket push, and click-through UI testing.

## 2. Method

1. Code audit of every physical-verification controller, service, helper and DTO, the hierarchy and permission services, attendance, notifications and the related Angular screens.
2. Each gap was fixed with the smallest change that preserves existing data and endpoints.
3. Schema changes were made with idempotent runner scripts (the project uses `DB_SYNCHRONIZE=false`).
4. Verification:
   - `tsc --noEmit` on the backend.
   - `ng build` on the frontend; no new warnings.
   - A scripted API E2E test (`scripts/qa-pv-workflow-e2e.js`) that builds its own users, clients and cases through the real APIs.

## 3. Roles & permissions

| Gap found | Fix |
|---|---|
| Assignment, review and report generation were all gated only by `VERIFICATION EDIT`; there was no way to give a sampler review rights without report rights. | Added modules `PV_ASSIGNMENT`, `PV_DOCUMENT_REVIEW`, `PV_CASE_REVIEW` and `PV_FINAL_REPORT`, enforced with `@RequirePermissions` on every relevant endpoint. When the modules are first created, roles that already had `VERIFICATION EDIT` receive them automatically, so nobody loses access. |
| Setting the status to `REPORT_GENERATED` through the generic status endpoint bypassed report rights. | It now requires `PV_FINAL_REPORT EDIT`. |
| The frontend showed action buttons regardless of rights. | The case view now hides assign, review, report and edit controls based on the same four modules plus `VERIFICATION`. The backend still enforces everything. |

Verified by the E2E test:
- The view-only user gets 403 when assigning or setting a final status.
- A client gets 403 on team overview and on assignment.
- A field agent gets 403 when approving a visit.

## 4. Client isolation & hierarchy scoping

| Gap found | Fix |
|---|---|
| `approve`, `reject`, `complete`, `updatePriority`, `delete`, admin edit, `approveVisit` and `rejectVisit` loaded the case by ID without the hierarchy check, so any staff user with the permission could act on any client's case. | All of them now go through `findOwned` / `findVisitOwned`, which apply `assertCanAccessVerificationCase`. |
| Drafts were visible to all staff. | Staff (other than Super Admin) see a DRAFT only if they or someone below them created it. This is applied in list, stats and get-by-ID. |
| Auto-assign picked from every active agent. | It is restricted to agents below the samplers assigned to the case's client. If a client has no sampler assigned, it falls back to the old all-agent pool and logs a warning. |

All filtering is done in backend SQL; nothing is filtered only in the frontend.

Verified by the E2E test:
- C1 and C3 cannot open other clients' cases, and a forged `clientId` filter returns nothing.
- S1 cannot open C2's case, and S2 cannot open C1's case.
- T1 can open both.
- S1 cannot assign S2's agent.
- F2 cannot open F1's visit.

## 5. Draft → submit workflow and status derivation

- **Client editing after submit.** A client edits freely while the request is a draft. After submit, only `documentTypeVerifications` can be changed (correcting documents is an existing flow). Every other change is ignored or rejected, and cancelled or failed cases are blocked entirely.
- **Atomic submit.** Submit is a conditional UPDATE, so two simultaneous submits create one set of visits and one notification. Re-submitting never wipes existing agent assignments.
- **Sampler notification.** The client's assigned samplers get an in-app notification and an email; if no sampler is assigned, the client's `samplerEmail` is used. The notification is de-duplicated per submit.
- **Auto-assign.** Runs only for a FIELD-only case that ends up with exactly one visit.
- **Status rollup.** The case status is derived from its visits:

| Visits | Case status | Shown as |
|---|---|---|
| None assigned | `IN_PROGRESS` | Sampler Review |
| Some assigned | `PARTIAL_ASSIGNED` | Partial Assign (new) |
| All assigned | `ASSIGNED` | On Field |

The existing submitted, approved, rejected and report states are unchanged.

## 6. Addresses & 500 m grouping

- **Address limit.** A maximum of 10 addresses per applicant or co-applicant, enforced in the backend DTO (an 11th is rejected) and in the form.
- **Grouping.** An applicant address and a co-applicant address of the same type that are within 500 m of each other become one visit. Each person keeps their own address and coordinates on the visit. Addresses of the same person are never merged, and an office is never merged with a residence. The admin screen shows a "Grouped · N m apart" chip.
- **Where coordinates come from:**
  - Coordinates pinned on the address are always used. During the E2E run this turned up a gap: pins were dropped for address types only one person had. This is fixed.
  - Otherwise the backend geocodes the full address (Nominatim), only for addresses that could be grouped, with a 15-second limit for the whole submit. An address that can't be located precisely is simply not grouped.

## 7. Assignment

- **Same agent again.** Assigning the agent who already has the visit is now a no-op. Previously it wiped that agent's draft.
- **Race safety.** Assignment is a conditional UPDATE on the previous status and previous agent. If two people assign the same visit at once, one gets "This visit was just updated by someone else". The E2E run saw one 201 and one 400.
- **Manual assignment scope.** Manual assignment checks that the agent is within the assigner's hierarchy. This check already existed and is now covered by a test.
- **Auto-assign location.** Auto-assign now uses the visit's stored coordinates before geocoding the address again.
- **Dates.** Auto-assign uses the IST date when matching agents' attendance (it used UTC before).
- **Agent notification.** The agent gets an in-app notification and an email on assignment.

## 8. Field agent: attendance, case list, ETA

- **Check-in** stores latitude and longitude whenever they are sent, and uses the IST date. A duplicate check-in returns 409 instead of 500.
- **Check-out** is an atomic update and is marked `MANUAL`.
- **Location ping** (`POST /field-agent-attendance/me/location-ping`) stores the latest position. The case list sends it each time it gets a GPS fix.
- **7 PM auto-checkout** is a scheduler that runs every 5 minutes. After 19:00 IST it checks out every open attendance whose agent has no visit in progress (`AGENT_DRAFT`). It uses the last known position and marks the check-out `AUTO_7PM`.
- **ETA.** `GET /geo/route` uses Google Distance Matrix when `GOOGLE_MAPS_API_KEY` is set and OSRM otherwise. If both fail, it returns a straight-line distance with **no** ETA, rather than a made-up one.
- **Case list cards** now show the request number, Applicant and Co-applicant names, and "N min · X km". When routing isn't available they say "approx. area" or "straight line" instead. The hardcoded 28 km/h estimate was removed.

## 9. Review (documents and visits)

- **Document review.** A remark is now required for approve as well as reject; a blank remark is rejected. The agents working that address are notified, and the client sees the status and remark. The report cannot be generated while any document is unapproved.
- **Visit review.** Approve and reject write an `APPROVED` / `REJECTED` history entry with the visit ID and notify the agent.
- **Revisit.** The existing revisit flow is kept: a rejected visit stays locked until the sampler re-assigns it (to the same agent or another one), and then the agent starts a new trip. The agent's notification now says this, instead of implying the agent can act right away.
- **Scoring fix.** A single-choice answer is correct when it is one of the expected options. Checkbox answers must still match the exact set.

## 10. Final status & report

- **Values.** POSITIVE, NEGATIVE or REFER, with a remark. Set with `PATCH /physical-verifications/:id/final-status` (requires `PV_FINAL_REPORT`).
- **History.** Every change is recorded (from → to, by whom, remark). The status is locked once the report is generated.
- **Required for the report.** Generating the report requires a final status, either sent with the request or already saved.
- **Automatic completion** sets POSITIVE by "System" and records that it was automatic.
- **Report content.** The report payload and the client report page show the final status, remark, who set it and when.
- **Who does what.** Staff with `PV_FINAL_REPORT` generate the report; the client views it.

## 11. Notifications, dashboards, audit log, concurrency

- **Real-time notifications.** Socket.IO namespace `/notifications`, authenticated with the JWT, one room per user. New notifications, the unread count and a `pv:case-updated` event are pushed live. The Angular store connects automatically, and the case view and agent list refresh on case updates.
- **De-duplication.** A per-user unique `dedupe_key` stops the same in-app notification or email from being sent twice.
- **Dashboard buckets.** `GET /stats` returns bucket counts (Sampler Review, Pending Assignment, Partial Assign, On Field, Pending Case Review, Revisit, Ready for Report, Completed, and others). `GET /?bucket=` filters the list in SQL, and both lists now have bucket chips.
- **Team overview.** `GET /team-overview` shows counts per client, per sampler and per field agent, within the caller's hierarchy. It appears as a collapsible panel on the staff list.
- **Audit log.** Submit, assignment, review, final status and status changes all write `physical_logs` entries.
- **Concurrency.** Submit, assignment, check-in and check-out use conditional writes, so parallel requests cannot leave the data in a half-updated state.

## 12. UI changes (Angular)

- **Staff case view:**
  - Buttons depend on the user's permissions.
  - A final status card (radio buttons, remark, save, and a checklist item before generating the report).
  - The document remark is required for approve.
  - A grouped-visit chip.
  - Live refresh.
- **Staff and client lists:** bucket chips with counts. The staff list also has the team overview panel.
- **Client form:** after submit, applicant details are read-only (with an info banner) and there is a "Save document changes" action.
- **Client report:** the final status appears in the summary and in the final report section.
- **Field agent case list:** request number, party labels, routed ETA chip, location ping and live refresh.
- **Notifications:** live socket updates, with the server unread count used for the badge.

## 13. Test results

The script is `node scripts/qa-pv-workflow-e2e.js`. It creates its own T1, S1, S2, V1, F1, F2 and C1–C3, with request numbers starting `QA-TEST-PVE2E-<run>`.

| # | Scenario | Checks | Result |
|---|---|---|---|
| – | Setup (role, clients, users, logins) | 17 | PASS |
| 1 | Attendance: check-in GPS + selfie, duplicate, ping, validation | 6 | PASS |
| 2 | Draft isolation | 5 | PASS |
| 3 | Submit race, single-address auto-assign within hierarchy, sampler and agent notifications, re-submit safety, lock after submit | 9 | PASS |
| 4 | Client isolation (C1, C2, C3) | 4 | PASS |
| 5 | Hierarchy scoping (S1, S2, T1, F1, F2) | 7 | PASS |
| 6 | Permissions (view-only, client, agent) | 6 | PASS |
| 7 | 10-address limit, 500 m grouping, type separation, pinned coordinates | 10 | PASS |
| 8 | Manual assignment, Partial Assign, same-agent no-op, simultaneous assignment, On Field | 6 | PASS |
| 9 | Agent list scoping, routed ETA (OSRM: 6.3 km / 7 min), validation | 5 | PASS |
| 10 | Agent submit, visit reject → notify → history → re-assign → re-submit → approve | 11 | PASS |
| 11 | Document review: mandatory remark, scope, blocks the report, client sees result | 6 | PASS |
| 12 | Final status: required, validation, history, report, locked after report; buckets; team overview | 12 | PASS |
| | **Total** | **104** | **104 PASS** |

The first run had 14 failures. Two were test-harness problems: check-in needs a selfie upload, and the notification text is in the `messageText` field. Fixing them exposed two real gaps, both now fixed: pinned coordinates were dropped for some addresses, and auto-assign re-geocoded addresses instead of using stored coordinates. One expectation was wrong: the test assumed a rejected visit reopens by itself, but the existing flow needs the sampler to re-assign it. Everything else that failed was a knock-on effect of these.

**Not verified live (and why):**
- **7 PM auto-checkout.** It depends on the time of day (the test ran around 1:45 AM IST). The logic was reviewed, but it has not run end-to-end.
- **Email delivery.** Emails were sent to `example.test` addresses; only the in-app notifications were checked.
- **Browser socket push.** The server-side gateway compiles and the server pushes the events, but no browser session was connected during the test.
- **Click-through UI testing.** The frontend builds cleanly, but the screens were not exercised in a browser.

## 14. Deployment notes, known limitations, recommendations

**Before deploying to another environment:**
1. Run `node scripts/run-add-sampler-email-and-assigned-clients.js` and then `node scripts/run-add-physical-workflow-columns.js`. Both are safe to re-run and backfill `created_by_user_id` and `submitted_at` from the logs.
2. Start the backend once. That creates the four PV modules and copies them to roles that already have `VERIFICATION EDIT`.
3. Optionally set `GOOGLE_MAPS_API_KEY` for Google routing; otherwise OSRM is used (`OSRM_BASE_URL`, defaulting to the public router).

**Known limitations:**
- **Public routing and geocoding services.** Without a Google key, ETA and geocoding rely on the public OSRM and Nominatim services, which have rate limits and no guaranteed uptime. Use a Google key or self-hosted OSRM for production.
- **Slower submits.** Geocoding during submit can add up to about 15 seconds for co-applicant addresses that have no pinned location. Pinning locations in the form avoids this.
- **Auto-assign without a sampler.** If a client has no sampler assigned, auto-assign falls back to all active agents and logs a warning. Assign samplers to every client to get strict hierarchy assignment.
- **Client edits after submit.** After submit a client can only change documents. Other corrections need staff.
- **Auto-checkout across instances.** It runs in-process every 5 minutes. With several backend instances, each one runs it; the update is atomic, so the result is still correct, but the work is repeated.

**Test data left in the dev DB:** users and clients `pve2e.*@example.test` and cases `QA-TEST-PVE2E-*`. Delete the cases with `node scripts/qa-pv-cleanup.js --report docs/QA_PV_WORKFLOW_E2E_<run>.json`, and deactivate the users by email pattern.

**Recommendations (new functionality, not implemented):**
- An optional setting so a rejected visit goes straight back to the same agent, to save the sampler a step.
- Use the backend's precise geocode for the agent list instead of the browser-side fallback.
- Move the scheduler to a distributed lock or queue when running more than one backend instance.
