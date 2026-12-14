# Training & Certification Module

## Overview

Role-based mandatory training. Lessons can target **system roles** (`FIELD_AGENT`, `CLIENT_ADMIN`, `CLIENT_USER`, …) or **custom roles** (e.g. Manager / HR — stored as the custom role UUID). Super Admin is exempt.

Users must complete all active videos for their curriculum (in order) and generate a certificate. Certificate validity is **per role** (with a global default). After expiry there is a **buffer period** (default 5 days) where modules stay enabled and Skip is allowed; after the buffer, only Training is available.

## Lifecycle

| Phase | Meaning |
|-------|---------|
| `REQUIRED` | New / incomplete — modules locked |
| `VALID` | Active certificate — modules unlocked; renewal blocked |
| `BUFFER` | Expired but within buffer — modules unlocked; Skip + renew |
| `LOCKED` | Buffer ended — modules locked until new certificate |

Reminders: daily in-app notifications for the last 5 days before expiry, and daily during buffer until renewed.

## Tables

| Table | Purpose |
|-------|---------|
| `trainings` | Training master (`role`, `duration_days`, `buffer_days` per lesson) |
| `user_trainings` | Per-user completion + expiry |
| `training_certificates` | Issued certificates (`issued_at`, `valid_until`) |
| `training_completion_history` | Completion / reset audit trail |
| `training_notification_logs` | Once-per-day reminder dedupe |
| Settings `TRAINING_RESET_DURATION_DAYS` | Default validity days |
| Settings `TRAINING_ROLE_DURATION_DAYS` | JSON map of per-role days |
| Settings `TRAINING_BUFFER_DAYS` | Buffer after expiry (default 5) |

## Admin APIs

| Method | Path | Description |
|--------|------|-------------|
| POST/GET/PUT/PATCH/DELETE | `/api/admin/trainings` | CRUD + status |
| GET/PUT | `/api/admin/trainings/reset-config` | Default + per-role duration + buffer |
| POST | `/api/admin/trainings/reminders/run` | Manual reminder sweep |
| … | questions / certificates | Unchanged |

## User APIs

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/trainings/me/status` | Gate status + phase |
| POST | `/api/trainings/me/complete` | Complete current video |
| POST | `/api/trainings/me/skip` | Skip during buffer |
| POST | `/api/trainings/me/generate-certificate` | After all videos (renewal only post-expiry) |
| GET/POST | exam endpoints | Per-lesson exam |

## Schema migration

If `DB_SYNCHRONIZE` is false, run:

`scripts/sql/training-role-based-lifecycle.sql`
