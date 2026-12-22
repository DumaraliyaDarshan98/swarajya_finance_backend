# Physical Verification — End-to-End Flow (with Customer Calling System)

This document describes how a physical verification (PV) request moves through the platform: who does what, which statuses it passes through, who is notified, and when the customer is called automatically through Exotel. It reflects the code as of 21 Dec 2026.

---

## 1. Roles

| Role | Who | What they do in PV |
|---|---|---|
| **Client** (Client Admin / Client User) | The bank or NBFC | Creates the request, submits it, corrects documents, views the report and call history |
| **Sampler** (Internal User) | Staff assigned to one or more clients | Reviews new requests, assigns field agents, reviews visits and documents, sets the final status, generates the report |
| **Team Leader** (Internal User) | Staff above samplers in the reporting hierarchy | Sees and can act on everything their samplers handle |
| **Field Agent** | Staff who reports to a sampler | Marks attendance, travels to addresses, fills the questionnaire, uploads evidence |
| **Super Admin** | Platform owner | Sees everything; the only role that can manually call or recall a customer |

**Visibility rules (enforced in backend queries):**
- A client sees only its own requests.
- A sampler sees requests of the clients assigned to them.
- A team leader sees everything their samplers see.
- A field agent sees only visits assigned to them.
- Unsubmitted drafts are hidden from staff, except the person who created the draft (and anyone above them).

**Example hierarchy:** T1 (team leader) ← S1 (C1), S2 (C2, C3); F1 → S1; F2 → S2.

---

## 2. The flow at a glance

```mermaid
flowchart TD
    A[Client creates request<br/>status: DRAFT] -->|Submit| B[Visits created<br/>one per unique address,<br/>applicant + co-applicant within 500 m grouped]
    B --> C{FIELD mode and<br/>exactly 1 visit?}
    C -->|Yes| D[Auto-assign to nearest agent<br/>in the sampler's team]
    C -->|No| E[Sampler Review<br/>status: IN_PROGRESS]
    E -->|Sampler assigns some visits| F[Partial Assign<br/>PARTIAL_ASSIGNED]
    F -->|All visits assigned| G[On Field<br/>ASSIGNED]
    D --> G
    E -->|Sampler assigns all| G
    G --> H[Agent: start trip → end trip → questionnaire + photos → submit]
    H --> I[Pending Case Review<br/>AGENT_SUBMITTED]
    I -->|Sampler rejects a visit| J[Revisit<br/>REJECTED]
    J -->|Sampler re-assigns| G
    I -->|All visits approved| K[Ready for Report<br/>APPROVED]
    K --> L[Sampler reviews documents<br/>remark mandatory]
    L --> M[Sampler sets final status<br/>POSITIVE / NEGATIVE / REFER]
    M --> N[Report generated<br/>REPORT_GENERATED]

    B -. auto call .-> X1((📞 Initial submission call))
    N -. auto call .-> X2((📞 Final report call))
```

---

## 3. Step by step

### Step 1 — Client creates the request (DRAFT)
- **Request details:** request number, product, verification type and sub-category, priority, and the mode:
  - `FIELD` — site visits only.
  - `DOCUMENT` — document checks only.
  - `FIELD_AND_DOCUMENT` — both.
- **Parties:** the applicant, plus an optional co-applicant. Each has a name, a mobile number, and **up to 10 addresses**, each residential or office. An address can carry a pinned map location.
- **Documents:** each can be tied to a specific address or to the whole case.
- **Remarks:** each can be tied to a specific address or to the whole case.
- **Editing:** the client can edit freely while the request is a draft. Staff cannot see it yet.

### Step 2 — Client submits
What happens, in order:
1. **Status changes** from DRAFT to submitted. This is atomic, so a double-click or two tabs still give one submission.
2. **Visits are created:**
   - One visit per unique address. The same house entered twice becomes one visit.
   - An applicant address and a co-applicant address **of the same type within 500 m** become one visit; each person's address is kept on it.
   - Offices and residences are never merged.
3. **Sampler notified:** the client's sampler gets an in-app notification (live in the browser) and an email: "New verification request …".
4. **📞 Customer called:** the **Initial submission** call is placed to the customer (see section 5).
5. **Auto-assign check:** if the case is `FIELD` mode and has **exactly one visit**, it is auto-assigned. Otherwise it waits for the sampler.

**After submit:**
- The client can only correct **documents**; other details are locked.
- Submitting again never wipes existing agent assignments.

### Step 3 — Assignment
- **Auto-assign** (single-address field cases only) picks an agent who:
  - reports to the client's sampler,
  - is active and checked in today,
  - is within 40 km, or matches the pincode/city when no GPS is available.

  Among those, the least busy agent wins. If the client has no sampler assigned, all active agents are considered, and a warning is logged.
- **Manual assign:** the sampler picks an agent per visit, and only agents in their own team are allowed.
- **Assignment rules:**
  - Assigning the same agent again changes nothing.
  - If two people assign the same visit at the same moment, one of them gets "just updated by someone else".
- **Notification:** the agent gets an in-app notification and an email: "New case assigned".
- **Case status follows the visits:**

| Visits assigned | Case status | Shown as |
|---|---|---|
| None | `IN_PROGRESS` | Sampler Review / Pending Assignment |
| Some | `PARTIAL_ASSIGNED` | Partial Assign |
| All | `ASSIGNED` | On Field |

- **Agent declines:**
  - On a single-address field case, auto-assign tries another agent; after 3 attempts it needs manual assignment.
  - Otherwise the visit waits for manual assignment.

### Step 4 — Field agent work
1. **Attendance check-in:** selfie, plus where they are (residence, office or current GPS). Location is stored.
2. **Case list:**
   - Each visit shows the request number, Applicant / Co-applicant names, and a **road ETA**. The ETA comes from Google Distance Matrix when a key is set, otherwise OSRM. If routing fails, the card shows an approximate distance only.
   - The app sends a location ping each time it gets a GPS fix.
3. **Start trip → End trip:** the route is tracked from start to end.
4. **Questionnaire and photos → Submit:**
   - Answers are scored against the expected answers.
   - If every visit scores above the template's auto-approve threshold, the case can complete automatically, with final status **POSITIVE by System**.
   - Otherwise the visit goes to the sampler for review.
5. **7 PM auto check-out:** after 19:00 IST, any agent still checked in with no visit in progress is checked out automatically, at their last known location.

### Step 5 — Visit review (sampler)
- **Approve:** the agent is notified "Case approved".
- **Reject (reason required):**
  - The visit becomes `REJECTED` and the case shows **Revisit**.
  - The agent is notified.
  - The visit stays locked until the sampler **re-assigns** it (to the same or another agent). The agent then does a new trip and submits again.
- **History:** every decision is logged with the visit, the reviewer and the reason.
- When **all** visits are approved, the case becomes `APPROVED` (**Ready for Report**).

### Step 6 — Document review (sampler)
- Each document is approved or rejected, and **a remark is mandatory in both cases**.
- The agents on that address and the client see the result.
- The report cannot be generated while any document is unapproved.

### Step 7 — Final status and report
- The sampler sets the **final status**: `POSITIVE`, `NEGATIVE` or `REFER`, with a remark.
  - It can be changed until the report is generated.
  - Every change is kept in the history.
- **Generate report** requires: all visits approved, all documents approved, and a final status. It requires the `PV_FINAL_REPORT` permission.
- **On generation:**
  1. Status becomes `REPORT_GENERATED`, and the final status is locked.
  2. The field agent's wallet is credited for the completed case.
  3. **📞 Customer called:** the **Final report** call is placed (see section 5).
  4. The client sees the report, including the final status, who set it and when.

---

## 4. Status reference

| Status | Meaning | Dashboard bucket |
|---|---|---|
| `DRAFT` | Saved, not submitted | Draft |
| `IN_PROGRESS` | Submitted, no visit assigned | Sampler Review / Pending Assignment |
| `PARTIAL_ASSIGNED` | Some visits assigned | Partial Assign |
| `ASSIGNED` / `AGENT_ASSIGNED` / `AGENT_DRAFT` | Agents working | On Field |
| `AGENT_SUBMITTED` | Agent submitted, waiting for review | Pending Case Review |
| `REJECTED` | A visit was rejected | Revisit |
| `APPROVED` | All visits approved | Ready for Report |
| `REPORT_GENERATED` | Report done | Completed |
| `ON_HOLD` | Paused by staff | On Hold |
| `CANCEL` / `FAILED` | Stopped | Cancelled |

The lists and dashboards show these buckets as filter chips with counts. Counting and filtering happen in the backend.

---

## 5. Customer calling system (Exotel)

### 5.1 What it does
The platform automatically phones the **customer (applicant)** at key moments. It plays a pre-recorded message configured as an **Exotel call flow**. Each call is stored with its status, duration and recording, and appears in the case's **Call history**.

### 5.2 Which calls happen and when

| Call type | Trigger | Automatic? | Exotel flow setting |
|---|---|---|---|
| **Initial submission** | A request is submitted (step 2) | ✅ Yes | `EXOTEL_FLOW_APP_ID_INITIAL_SUBMISSION` |
| **Final report** | Report generated (step 7), manually or automatically | ✅ Yes | `EXOTEL_FLOW_APP_ID_FINAL_REPORT` |
| **Recall** | Super Admin presses **Recall customer** in Call history | Manual | `EXOTEL_FLOW_APP_ID_RECALL` |
| **Agent assigned** | Only through the manual call API (`POST /exotel/call`) | ❌ Not triggered automatically | `EXOTEL_FLOW_APP_ID_AGENT_ASSIGNED` |
| **Custom** | Only through the manual call API | Manual | `EXOTEL_FLOW_APP_ID_CUSTOM` |

**Phone number used:** the case's mobile number, or else the applicant's mobile. If neither exists, the call is **skipped**, and "call skipped: customer mobile missing" is logged in the case history.

**Re-submission:** the initial submission call also fires when a case is re-submitted after being put on hold.

### 5.3 How a call works

```mermaid
sequenceDiagram
    participant PV as PV service
    participant TS as Telephony service
    participant DB as physical_verification_calls
    participant EX as Exotel API
    participant C as Customer phone
    participant WH as /api/exotel/webhook

    PV->>TS: trigger call (case id, call type)
    TS->>DB: save call record (status INITIATED)
    TS->>DB: case log "… call initiated to <mobile>"
    TS->>EX: POST /v1/Accounts/{sid}/Calls/connect<br/>From=customer, CallerId=ExoPhone,<br/>Url=flow for this call type, CustomField=call record id,<br/>StatusCallback=webhook
    EX-->>TS: CallSid + initial status (QUEUED / RINGING)
    TS->>DB: store CallSid, status, request/response
    EX->>C: rings customer → plays flow message (recorded)
    EX->>WH: status updates (CallSid, Status, Duration, RecordingUrl)
    WH->>DB: update status, times, duration, recording URL
    WH->>DB: case log: completed / ended with BUSY, NO_ANSWER, FAILED / recording received
```

**Key points:**
- **Fire-and-forget:** automatic calls run in the background. A failed call never blocks or rolls back the submit or the report.
- **Matching webhooks to calls:** Exotel echoes the call record ID in `CustomField`, so status updates are matched to the right call; `CallSid` is the fallback.
- **Webhook always returns 200:** Exotel's callback always gets HTTP 200, even if the payload is empty or the call is unknown, so Exotel doesn't retry.
- **Phone formats:**
  - Customer numbers are normalised to `0XXXXXXXXXX`; `9876543210`, `+919876543210` and `09876543210` are all accepted.
  - The caller ID (ExoPhone) has spaces and dashes stripped.

### 5.4 Call statuses

| Status | Meaning |
|---|---|
| `INITIATED` | Record created, request being sent to Exotel |
| `QUEUED` / `RINGING` / `IN_PROGRESS` / `ANSWERED` | Call in progress (from Exotel) |
| `COMPLETED` | Call finished. Logged as "call completed" |
| `BUSY` / `NO_ANSWER` / `FAILED` | Call ended without success. Logged as "ended with status …" |

If Exotel rejects the request (wrong credentials, missing flow ID, invalid number), the call is marked `FAILED`. The Exotel error message is stored, and "call failed: …" appears in the case history.

### 5.5 Recordings
- **Enabling:** recording is switched on **inside the Exotel flow** (the API call does not request it).
- **Storage:** when Exotel sends `RecordingUrl` in the webhook, it is saved on the call, and "Call recording received" is logged.
- **Playback:** the Call history panel plays the recording through `GET /api/exotel/recordings/:callId/audio`. The backend downloads it from Exotel with the account credentials, so the browser never sees them. Access follows the same case-visibility rules.

### 5.6 Who can see and do what

| Action | Super Admin | Sampler / Team Leader | Client | Field Agent |
|---|---|---|---|---|
| See call history and play recordings | ✅ all | ✅ cases in their hierarchy | ✅ own cases | ❌ |
| Recall customer | ✅ | ❌ (API returns 403) | ❌ | ❌ |
| Manual call (`POST /exotel/call`) | ✅ | ❌ | ❌ | ❌ |

Call history appears on the staff case view (with a Recall button) and on the client report page (Recall shown only to Super Admin).

### 5.7 Configuration (`swarajya_finance_backend/.env`)

| Setting | Purpose |
|---|---|
| `TELEPHONY_PROVIDER` | `exotel` (only provider implemented) |
| `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN` | Exotel credentials. **Required** |
| `EXOTEL_CALLER_ID` | Your ExoPhone number shown to the customer. **Required** |
| `EXOTEL_API_SUBDOMAIN` | `api.in.exotel.com` (Mumbai, default) or `api.exotel.com` (Singapore) |
| `EXOTEL_FLOW_APP_ID_*` | Flow (App Bazaar app) ID per call type. A call type with no ID fails with "Exotel flow App ID missing" |
| `EXOTEL_WEBHOOK` | **Public** base URL of the backend, e.g. `https://swarajyarac.com/api`; `/exotel/webhook` is appended. Localhost, private IPs and placeholders are ignored. Calls still dial without it, but **no status or recording updates arrive** |

**Local development:** to receive webhooks, expose the backend with a tunnel (for example ngrok) and put that HTTPS URL in `EXOTEL_WEBHOOK`.

### 5.8 Known gaps in the calling system
- **Unused settings:** `CALL_MAX_ATTEMPTS`, `CALL_RETRY_DELAY_MINUTES`, `CALL_RECORDINGS_ROOT`, `CALL_RECORDING_MAX_SIZE_MB` and `CALL_RECORDING_RETENTION_DAYS` are in `.env` but **not used by the code**:
  - There is no automatic retry of busy or unanswered calls.
  - Recordings stay on Exotel and are never copied or purged locally.
- **Agent assigned call:** configured, but never placed automatically when an agent is assigned.
- **Recall button for samplers:** the staff case view shows **Recall** to every staff user, but the backend allows it only for Super Admin, so samplers get an error.
- **Re-submission call:** the initial submission call fires again when a case is re-submitted after a hold.

---

## 6. Notifications

In-app notifications are pushed live over Socket.IO (`/notifications` namespace) and are never sent twice for the same event.

| Event | Who is notified | In-app | Email | Phone call |
|---|---|---|---|---|
| Request submitted | Client's sampler(s) | ✅ | ✅ | 📞 Customer: Initial submission |
| Visit assigned | Assigned field agent | ✅ | ✅ | — |
| Visit approved / rejected | Field agent on the visit | ✅ | ✅ | — |
| Document approved / rejected | Field agents on that address | ✅ | ✅ | — |
| Any case change | Sampler(s), client users, assigned agents | Screens refresh live | — | — |
| Report generated | — | Screens refresh | — | 📞 Customer: Final report |

---

## 7. Permissions

Permissions are set per custom role (**Roles → Modules**) and enforced in the backend; the screens hide buttons the user can't use.

| Module | Allows |
|---|---|
| `VERIFICATION` | View, create, edit requests |
| `PV_ASSIGNMENT` | Assign / re-assign / auto-assign field agents |
| `PV_DOCUMENT_REVIEW` | Approve / reject documents |
| `PV_CASE_REVIEW` | Approve / reject visits and cases |
| `PV_FINAL_REPORT` | Set final status, generate report |

Roles that had `VERIFICATION` edit rights before these modules existed received all four automatically.

---

## 8. Main API endpoints

All paths are under `/api`.

| Area | Endpoint |
|---|---|
| Requests | `POST /physical-verifications`, `PATCH /physical-verifications/:id`, `POST /physical-verifications/:id/submit` |
| Lists and dashboards | `GET /physical-verifications?bucket=…`, `GET /physical-verifications/stats`, `GET /physical-verifications/team-overview` |
| Assignment | `POST /physical-verifications/visits/:visitId/assign-agent`, `POST …/visits/:visitId/re-auto-assign` |
| Field agent | `GET /physical-verifications/visits/assigned`, `POST …/visits/:visitId/start-trip`, `…/end-trip`, `…/field-agent-submit`, `…/decline` |
| Attendance | `POST /field-agent-attendance/me/check-in`, `…/me/check-out`, `…/me/location-ping` |
| Review | `POST …/visits/:visitId/approve`, `…/reject`, `PATCH /physical-verifications/:id/documents/:index/review` |
| Final status and report | `PATCH /physical-verifications/:id/final-status`, `POST /physical-verifications/:id/complete` |
| Routing | `GET /geo/route?fromLat&fromLng&toLat&toLng` |
| Calls | `GET /exotel/calls/:caseId`, `POST /exotel/recall`, `POST /physical-verifications/:id/recall`, `POST /exotel/call`, `POST /exotel/webhook`, `GET /exotel/recordings/:callId/audio` |
| Case history | `GET /physical-verifications/:id/logs` |

---

## 9. Audit trail

Every step writes to the case history (`physical_logs`) with who did it and when, including:
- submission and visit creation (with grouping distance),
- auto-assign results and skips,
- assignments and re-assignments,
- trips and submissions,
- approvals and rejections (with reasons),
- document reviews,
- final status changes (from → to),
- report generation,
- every call event: initiated, failed, completed, recording received, recalled.
