# Internal User Attendance — Real-time scenario examples (IST)

All times are **Asia/Kolkata (IST)** unless noted.

---

## Scenario 1 — Normal day (manual)

**Priya (Manager)** opens **My Attendance** at 09:30 → **Check In**.  
At 18:45 → **Check Out**.  

**Result:** One row `attendance_date=2026-04-15`, `checkInSource=MANUAL`, `checkOutSource=MANUAL`, `checkOutReason=MANUAL`, status Present.

---

## Scenario 2 — Forgot checkout before 9 PM

Priya checked in at 10:00, still open at **21:00**.  

**Scheduler** sets `reminder9pmDue=true`.  
Frontend shows: **“Are you still working?”**

---

## Scenario 3 — Confirms still working

Priya clicks **Yes — Still Working**.  

**Result:** `stillWorkingConfirmed=true`, reminder cleared, session **stays open**. No auto checkout from reminder timeout.

---

## Scenario 4 — No response to popup

Popup shown at 21:00; Priya ignores it. After **~7 minutes** (configurable `IU_ATTENDANCE_REMINDER_TIMEOUT_MS`):  

**Scheduler** auto check-out: `checkOutSource=AUTO`, `checkOutReason=REMINDER_TIMEOUT`.

---

## Scenario 5 — Active after 9 PM

Priya confirms still working; keeps using the app (heartbeat / API).  

**Result:** Session remains open through evening; pre-midnight inactivity job **does not** close her while `lastActivityAt` is fresh.

---

## Scenario 6 — Inactive before midnight

Amit checked in, walked away at 23:40 with no activity. In the **last 10 minutes before midnight**, scheduler sees inactivity ≥ 5 minutes →  

`checkOutReason=INACTIVITY_BEFORE_MIDNIGHT`.

---

## Scenario 7–8 — Working across midnight (night shift)

Neha confirmed still working; still clicking around at 23:58.  

At **00:00–00:02 IST**:

1. Yesterday’s row closed with `NEXT_DAY_CONTINUATION`.  
2. New today row created: `checkInSource=AUTO_CONTINUATION`, `isOvernightSession=true`, `continuedFromDate=yesterday`.  

**Result:** No “absent” gap; no duplicate same-day rows.

---

## Scenario 9 — Browser closed

Ravi checked in, closes laptop at 20:00.  

Server jobs still run: 21:00 reminder flags the DB row; timeout auto-checkouts even without browser.  
If he never opens the app, popup is never seen — **backend timeout still closes** the session.

---

## Scenario 10 — Duplicate job ticks

Scheduler ticks every 60s. Jobs are idempotent (`reminder_9pm_sent_at IS NULL`, unique `(user_id, attendance_date)`).  

**Result:** No double reminders / double check-ins.

---

## Scenario 11–12 — Date correctness

Server may run in UTC; attendance date always from `istDateString()` (`Asia/Kolkata`).  
A check-in at 11:30 PM IST is still **today’s IST date**, not tomorrow’s UTC date.

---

## Side-by-side vs Field Agent

| | Field Agent | Internal User |
|--|-------------|---------------|
| Selfie / GPS | Required | Not required |
| Menu | Field Agent Attendance | **My Attendance** |
| 9 PM reminder | No | Yes |
| Midnight continuation | No | Yes |
| Activity heartbeat | No | Yes |
