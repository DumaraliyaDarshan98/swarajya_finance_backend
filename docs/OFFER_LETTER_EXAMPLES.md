# Offer Letter — Real-time examples (Agent vs Internal User)

## A) Field Agent (existing — unchanged)

**Who:** User with system role `FIELD_AGENT`  
**Gate:** `field_assistants.is_accept_term_and_condition = false`  
**UI:** Global `<app-field-agent-onboarding />` (8 hardcoded steps)  
**APIs:**
- `GET /api/field-agent/me/onboarding`
- `POST /api/field-agent/me/accept-terms`

### Example timeline

1. Super Admin activates field agent **Ravi Kumar** (`FA-1024`).
2. Ravi logs in → mandatory popup:
   - Terms & Conditions  
   - Offer Letter (hardcoded Field Verification Agent text + FA id)  
   - Join Date / Petrol ₹/km / Job Profile / Per-case rate / Sample salary slip / Incentive  
3. Ravi acknowledges each step → **Accept All & Continue**.
4. Backend sets `isAcceptTermAndCondition=true`, `termsAcceptedAt=now`.
5. Next logins: popup **does not** appear.
6. Content for petrol/per-case comes from **Agent Payout Settings**, not role packs.

**Not used for agents:** `/api/admin/offer-letter/*`, `/api/offer-letter/me*`, `users.is_accept_offer_letter`.

---

## B) Internal User (new — dynamic Offer Letter)

**Who:** User with system role `INTERNAL_USER` + `customRoleId` (e.g. Manager / HR)  
**Gate:** `users.is_accept_offer_letter = false` **and** an **active** pack exists for that custom role  
**UI:** Global `<app-internal-user-offer-onboarding />` (steps loaded from DB)  
**Profile:** Header → **Offer Letter** → `/super-admin/offer-letter`  
**APIs:**
- SA config: `/api/admin/offer-letter/roles`, `.../packs`, `.../packs/seed/:roleId`
- Me: `GET /api/offer-letter/me/onboarding`, `POST /api/offer-letter/me/accept`, `GET /api/offer-letter/me`

### Example timeline — Manager

1. **SA configures pack**  
   Settings → **Offer Letter Configuration** → select role **Manager** → **Create default 8 steps** → edit Terms / Offer Letter / Salary templates → Save.

2. **SA creates Internal User**  
   - Name: `Priya Sharma`  
   - Role: **Manager** (`customRoleId`)  
   - Salary structure: Annual CTC `₹12,00,000`, Net `₹75,000`, earnings/deductions lines  
   - System stores `is_accept_offer_letter = false`

3. **Priya first login**  
   - Popup title: Manager Offer Letter (from pack name)  
   - Steps = configured pack (dynamic count, typically 8)  
   - `{{fullName}}` → Priya Sharma  
   - `{{customRoleName}}` → Manager  
   - `{{netSalary}}` → ₹75,000.00  
   - Escape blocked until Accept All  

4. **Accept All** → `POST /api/offer-letter/me/accept`  
   - Sets `is_accept_offer_letter=true`, pack id/version snapshot  

5. **Profile → Offer Letter**  
   - Same rendered steps + accepted timestamp  

6. **Change role Manager → HR** (SA edit user)  
   - Acceptance reset → next login shows **HR** pack (if configured), not Manager  

### Example timeline — HR (isolation)

1. SA configures a **different** pack for role **HR** (different Terms text).  
2. Create Internal User `Amit Desai` with HR + different salary.  
3. Amit’s popup shows **HR** content and **his** salary — Manager pack unchanged.

---

## Side-by-side

| Item | Field Agent | Internal User |
|------|-------------|---------------|
| Trigger | FA terms flag | IU offer flag + active role pack |
| Steps source | Hardcoded in backend service | DB pack per `customRoleId` |
| Salary | Sample slip / wallet rates | Real `users.salary_structure` |
| SA config UI | Agent Payout Settings (rates) | Offer Letter Configuration (full steps) |
| Profile menu | No Offer Letter menu | **Offer Letter** menu |
| Cross-impact | Independent | Independent (must not break FA) |

---

## DB / deploy note

Run (if `DB_SYNCHRONIZE` is not `true`):

`swarajya_finance_backend/scripts/sql/add-offer-letter-tables.sql`

This creates pack/step tables and acceptance columns, and marks **existing** internal users as already accepted so they are not forced through the popup unexpectedly.
