# Database setup & release

MySQL + TypeORM. Entities live under `src/modules/**/entities/*.entity.ts`.  
Column names in MySQL are **snake_case** (`SnakeNamingStrategy`).

## Environment

| Key | Local / Dev | Production |
|-----|-------------|------------|
| `DB_HOST` / `DB_PORT` / `DB_USERNAME` / `DB_PASSWORD` / `DB_NAME` | your MySQL | server MySQL |
| `DB_SYNCHRONIZE` | **`false`** (required) | **`false`** |
| `DB_LOGGING` | optional `true` | `false` |

> **Why sync is off:** TypeORM `synchronize` tries to rewrite UUID PKs (`char(36)` ↔ `varchar(36)`), which drops `departments.id` and then fails with `Duplicate entry '' for key 'PRIMARY'`. Use SQL patches instead.

Copy from `.env.example` and set values:

```bash
cp .env.example .env
```

## Local

```bash
# 1. Create empty DB (once)
#    CREATE DATABASE swarajya_1 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

# 2. .env: DB_SYNCHRONIZE=false  (and correct DB_*)

# 3. Apply known schema patches
npm run fix:wallet-schema
# If Nest fails with Duplicate entry '' for PRIMARY on departments:
node scripts/fix-departments-pk.js

# 4. Start API
npm run start:dev

# 5. First-time admin user
npm run create-super-admin
```

## Production / server release

**Do not** leave `DB_SYNCHRONIZE=true` on production (risk of dropping columns/FKs).

### Release checklist

1. Deploy code + set `.env` on server (`DB_SYNCHRONIZE=false`, correct `DB_*`).
2. Apply SQL patches below (or re-run safe ones — they skip existing columns).
3. Restart API: `npm run start:prod` (or your PM2/systemd process).
4. Optional seeds if catalogs are empty:
   - `npm run seed:rcu-triggers`
   - `npm run seed:forensic-checks`
   - `npm run seed:portal-list`
   - `npm run create-super-admin`

### SQL patches (run against the server database)

| File | When |
|------|------|
| `scripts/sql/fix-field-agent-wallet-schema.sql` | Wallet admin APIs 500 — missing `reserved_balance` / withdrawal table |
| `scripts/sql/fix-physical-form-fields.sql` | Physical form upgrade — adds `verification_sub_category` |
| `scripts/sql/fix-physical-form-templates.sql` | Physical custom form builder — templates table + visit scoring columns |
| `scripts/sql/create-billing-tables.sql` | Billing tables if needed |
| `scripts/sql/drop-subscription-and-report-customization.sql` | After removing subscription-plan / report-customization modules — drops legacy tables, `clients.subscription_plan_id`, and migrates `app_modules` to `BILLING` |

**Wallet patch (required for current release):**

```bash
# CLI
mysql -u <USER> -p <DB_NAME> < scripts/sql/fix-field-agent-wallet-schema.sql

# Or Node (uses .env DB_* — works without mysql CLI)
npm run fix:wallet-schema
npm run fix:physical-form-fields
npm run fix:physical-form-templates
```

**Subscription / report customization removal (deploy with code that drops those modules):**

```bash
npm run fix:drop-subscription-report
```

What it does:

- Adds `field_agent_wallets.reserved_balance DECIMAL(12,2) DEFAULT 0` if missing
- Creates `field_agent_withdrawal_requests` if missing

### Verify

```sql
SHOW COLUMNS FROM field_agent_wallets;
-- must include: reserved_balance

SHOW TABLES LIKE 'field_agent%';
-- field_agent_wallets, field_agent_wallet_transactions, field_agent_withdrawal_requests
```

Then hit:

- `GET /api/field-agent-wallet/admin/summary`
- `GET /api/field-agent-wallet/admin/agents`

## Schema changes (safe path)

1. Update the TypeORM entity.
2. Add / update a SQL file under `scripts/sql/`.
3. Run the matching `npm run fix:*` script (or `mysql … < file.sql`) on every environment.
4. Keep `DB_SYNCHRONIZE=false`.

| Script | Purpose |
|--------|---------|
| `npm run fix:wallet-schema` | `reserved_balance` + withdrawal requests table |
| `npm run fix:billing-effective-from` | Add `effective_from` for historical billing rates |
| `node scripts/fix-departments-pk.js` | Rebuild `departments` / `designations` UUID PKs |
| `npm run fix:drop-subscription-report` | Drop removed subscription / report-customization tables |

## Related

- Schema notes: `src/database/SCHEMA.md`
- Wallet module: `src/modules/field-agent-wallet/`
