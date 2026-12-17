# Deployment and database role model

This document records the runtime role boundaries and migration prerequisites
for Gymnasium Smart Reminder & Follow-up. Migrations validate and refine ACLs;
they do not create PostgreSQL login roles. The repeatable deployment entry
point is `backend`'s `npm run database:provision`; it provisions the roles and
empty database, applies migrations in order, and installs the temporary
pre-8259 grant that migration 8272 later replaces with column-scoped access.
Run it from a deployment job using a dedicated provisioning
credential and secret-manager-injected role passwords, never an application
process or runtime login.

## Database ownership and roles

| Principal | Login | Responsibility and minimum boundary |
|---|---:|---|
| `gymnasium_owner` | No | Owns the application database and migration objects. Never used by a runtime process. |
| `gymnasium_migrator` | Yes, `NOINHERIT` | Migration-only login. Its sole role membership is `gymnasium_owner`, without admin option; the migration connection explicitly `SET ROLE gymnasium_owner`. |
| `gymnasium_app` | Yes, `NOINHERIT` | HTTP API pool (`PGPASSWORD_APP`). No membership in owner, scheduler, or user-admin roles; table writes are constrained by column/function ACLs. |
| `gymnasium_scheduler` | Yes, `NOINHERIT` | Scheduler pool (`PGPASSWORD_SCHEDULER`). No membership in owner, app, or user-admin roles; migration 8269 grants only its listed operational operations. |
| `gymnasium_user_admin` | Yes, `NOINHERIT` | User-management pool (`PGPASSWORD_ADMIN`). Migration 8257 grants limited `users` column `SELECT`/`INSERT`/`UPDATE`; no password-hash read or `DELETE`. |
| `gymnasium_ml` | No | Non-login placeholder for ML ownership/lineage; not an application runtime account. |

The provisioner creates all these roles without `SUPERUSER`, `CREATEDB`,
`CREATEROLE`, `REPLICATION`, or `BYPASSRLS`. `gymnasium_owner` is `NOLOGIN`
and `INHERIT` so it can use its database-owner schema privileges; the
migrator, API, scheduler, user-admin, and ML roles are `NOINHERIT`. The
database owner is `gymnasium_owner`; runtime roles remain separate.
The script revokes `PUBLIC` database privileges, grants only `CONNECT` to the
four login roles, removes database `CREATE`/`TEMPORARY` and schema `CREATE`
from runtime roles, and grants `USAGE` on `public` to the API. It does not
grant broad table or sequence privileges. Migration-owned ACL changes are
listed below.

### Provision a clean database

For production, inject the following environment values from the deployment
secret manager; do not commit secrets, place them in production `.env` files,
or pass them as command-line arguments:

- `DATABASE_PROVISIONER_URL`: dedicated database/role provisioning connection
  URL, retaining the target server's TLS settings. It must have permission to
  create/alter the listed roles and create a database.
- `DATABASE_NAME`: target database name.
- `GYMNASIUM_MIGRATOR_PASSWORD`, `GYMNASIUM_APP_PASSWORD`,
  `GYMNASIUM_SCHEDULER_PASSWORD`, `GYMNASIUM_USER_ADMIN_PASSWORD`: distinct
  generated role credentials.

In local development only, the provisioner loads `backend/.env`. If `PGHOST`
is loopback, it can use `PGUSER`/`PGPASSWORD` for the provisioning login,
`PGDATABASE` for the target database, and map `PGPASSWORD_APP`,
`PGPASSWORD_SCHEDULER`, and `PGPASSWORD_ADMIN` to the corresponding runtime
roles. `GYMNASIUM_MIGRATOR_PASSWORD` remains a separate required local value.
These aliases are not accepted in production.

From `backend`, run `npm run database:provision`. It is repeatable: it
reconciles the role attributes and credentials, verifies the database owner,
and applies only migrations not already recorded as an ordered prefix. On a
new database, it creates the database with owner `gymnasium_owner`. Existing
databases with another owner fail by default. For a specifically authorized
local database currently owned by `postgres`, set
`GYMNASIUM_ADOPT_DATABASE_OWNER=true` for a single run: the provisioner
restricts this to derived loopback credentials, changes ownership of ordinary
application objects only in the target database, and verifies the result
before migrating. The switch is rejected for production and explicit
provisioner URLs. Unexpected migration history still fails rather than being
replayed. Keep the provisioner credential separate from the four runtime
credentials.

The script connects to migrations as `gymnasium_migrator`, switches to
`gymnasium_owner`, and runs one migration at a time. Immediately before 8259,
it grants `SELECT ON public.customers TO gymnasium_app`, required by that
migration's existing precondition. Migration 8272 then revokes table-level
and prior column-level API `SELECT` on `customers` and `attendances`, and
replaces it with the allowlists below. The staged grant is repeatable and is
applied only once the table is owned by `gymnasium_owner`. Do not run
`node-pg-migrate up` directly for a clean production database because that
would skip the staged pre-8259 ACL provisioning and final ACL verification.

## Migration audit: 8259–8298

All migrations are forward-only where their `down` handler rejects rollback.
The provisioning command applies them as `gymnasium_migrator` with effective
role `gymnasium_owner` on the same PostgreSQL connection. Migrations use
`SET LOCAL ROLE gymnasium_owner`, set object ownership, and rely on owner ACLs.

| Migration | Provisioning / behavior |
|---|---|
| 8259 | Requires existing isolated roles, `gymnasium_owner` effective migration role, `PUBLIC` without `CREATE` on `public`, API without schema `CREATE`, and API `SELECT` on `customers`. The deployment command grants only that `SELECT` immediately before this migration. It then owns link tables/functions as owner, denies runtime direct access to link tables, and allows API `EXECUTE` on key-policy/issue/claim functions. API customer writes are column-scoped: insert `name,email,phone,gender,address,notes,membership_package,membership_start,membership_end,contact_permission,pic_id,status,created_by,membership_package_id,membership_class_id`; update `name,email,phone,gender,address,updated_at,membership_package,contact_permission,pic_id,status`. |
| 8260–8262 | Owner replaces linking functions while preserving `SECURITY DEFINER`, locked search path, owner, and API-only `EXECUTE`; no direct runtime access to link tables is added. |
| 8263 | Adds owner-owned attendance operations/events and trusted check-in. API receives staged `SELECT` on attendances, `UPDATE(notes,updated_at)`, and `EXECUTE` on `record_attendance_checkin`; 8272 narrows the API read grant to columns. It gets no direct access to operation/event ledgers or event heads. |
| 8264 | Keeps event heads private; API receives `EXECUTE` on `get_attendance_event_head` and `record_attendance_status_operation`. Direct status/check-in writes remain revoked; scheduler cannot call these functions. |
| 8265 | Revokes API `INSERT`, `UPDATE`, `DELETE`, and `TRUNCATE` on global schedule class/package/trainer/location master tables. |
| 8266 | The owner-owned `customer_portal_registration_attempts` table is private. API gets only `EXECUTE` on `consume_customer_portal_registration_attempt(bytea)`. |
| 8267 | API gets only `EXECUTE` on `get_followup_priority_features(uuid,uuid,timestamptz)`. It does not install a trained model or establish ground-truth labels. |
| 8268 | Adds typed audit metadata for generated-draft events; no role grant, provider activation, or message sending. |
| 8269 | Requires the separate scheduler login and separation from owner/API. Exact scheduler grants are detailed below; it denies `DELETE`/`TRUNCATE` and owner/API role membership. The API receives provenance reference reads and `INSERT` on write gaps, but no direct ingestion-ledger access. |
| 8270–8271 | Extend API and employee dashboard runtime ACLs through named objects and column/function grants; retain role separation and do not provide access to private link or attendance ledgers. |
| 8272 | Revokes `gymnasium_app` table-level and column-level `SELECT` on `customers` and `attendances`, then grants only `customers(id,name,email,phone,gender,address,status,user_id,created_at,updated_at)` and `attendances(id,schedule_id,customer_id,recorded_by,checked_in_at,created_at,status,notes)`. It verifies no table-level SELECT remains, the column ACL exactly matches the allowlist, PUBLIC has no SELECT, object ownership remains `gymnasium_owner`, and runtime role boundaries remain non-elevated. It does not change scheduler or user-admin grants and does not enable RLS. |
| 8273–8275 | Add only the schedule-master archive and location-mapping reads needed by the API, then column-scoped schedule and location-mapping writes. Global schedule-master writes remain revoked until the Admin-only, column-scoped grants in 8297. |
| 8276–8278 | Enforce the normalized unique Customer phone identity, grant the phone-normalizer function only to user-admin, and add the `users.created_at` API read needed by portal responses. |
| 8279 | Allows draft review to read only recommendation `draft_message`/`source_snapshot` and update only `draft_message`/`updated_at`. |
| 8280 | Allows `gymnasium_app` to append follow-up events through an explicit INSERT column allowlist; no table-level INSERT, UPDATE, or DELETE is granted. |
| 8281 | Adds only `reminders.approved_by`, `approved_at`, and `sent_by` to the API's existing column-level reminder SELECT allowlist. |
| 8282 | Allows only the columns required to create/approve a follow-up and update the reviewed recommendation state. It grants no table-level INSERT/UPDATE and no DELETE. |
| 8283 | Adds only the reminder-event history columns selected by the API. Table-level SELECT and all additional column reads remain denied. |
| 8284 | Adds owner-owned login failure/reservation tables and two locked-search-path `SECURITY DEFINER` functions. `gymnasium_app` receives only `EXECUTE`; it cannot directly read or write limiter tables. Five failed Employee/Customer login attempts per socket peer address + lowercased email are allowed per 15-minute window; a successful credential check clears the bucket. Short-lived reservations serialize concurrent attempts, expire after five minutes, and do not persist as failures unless authentication fails. Scheduler and user-admin receive no function access. |
| 8285 | Allows the legacy `customers.membership_package` and `membership_end` fields to be NULL for new profiles without purchased memberships. Adds an owner-owned `SECURITY DEFINER` function that atomically creates a Customer login and active profile; the initial function version did not assign a location. Migration 8295 replaces that callable registration signature with one requiring an active location. |
| 8286 | Adds the server-generated correlation ID required by provenance-v2 customer-profile writes. It replaces the function body without broadening execute privileges or changing profile data/phone rules. |
| 8287 | Grants `gymnasium_app` column-level `SELECT(notes)` on `customer_memberships` for the employee customer API. Table-level `SELECT` remains denied and ownership stays with `gymnasium_owner`. |
| 8288 | Grants `gymnasium_app` only the `customer_memberships` INSERT columns used by SPV customer creation and the UPDATE columns used by membership deactivation/updates. It verifies there is no table-level `INSERT`/`UPDATE`, no extra write columns, no table-level `SELECT`, and ownership/role separation remain unchanged. |
| 8295 | Replaces the old four-argument registration function with an owner-owned five-argument function requiring an active `gym_location_id`; the old signature is revoked from runtime roles. Adds two owner-owned, locked-search-path `SECURITY DEFINER` functions: one assigns the selected location after linking only when the authenticated Customer has an active membership there, and one synchronizes the Customer's WhatsApp number between `users` and `customers` while requiring matching Customer provenance. `gymnasium_app` receives only `EXECUTE`; scheduler and user-admin receive none. No direct user/customer write privileges are added. |
| 8296 | Revokes `UPDATE(gym_location_id)` from `gymnasium_app` and verifies `gymnasium_user_admin` retains that column permission. Customer location correction/move remains Admin-only through the user-admin pool; registration assignment is performed only by the owner-controlled function. |
| 8297 | Adds trainer tier, specialization, WhatsApp number, and active-state columns without fabricating profile data for legacy trainers. Grants `gymnasium_app` only the trainer profile reads needed by the Admin API and column-scoped insert/update for class, package, and trainer masters; it grants no delete, truncate, or table-level write. `gymnasium_scheduler` and `gymnasium_user_admin` receive no new master writes. Admin authorization remains enforced by the API, and branch availability stays in the existing location-mapping tables. |
| 8298 | Adds optional `session_quota` to `schedule_packages` and a nullable snapshot to `customer_memberships`. `gymnasium_app` receives only column-level SELECT on both fields, package INSERT/UPDATE for Admin-managed quota, and membership INSERT for the snapshot; scheduler and user-admin receive no new access. Ownership remains `gymnasium_owner`, and no table-level write or delete is granted. |

Migration 8257 revokes table-level API/scheduler writes to `users` and grants
`gymnasium_app` a column allowlist for its required self-profile/status
operations. Migration 8296 removes the API role's direct location write.
`gymnasium_user_admin` retains its explicit column allowlist:
`SELECT(id, name, email, role, is_active, gym_location_id, created_at)`,
`INSERT(name, email, password_hash, role, gym_location_id)`, and
`UPDATE(name, email, password_hash, role, is_active, gym_location_id,
updated_at)`. It gets no password-hash read or `DELETE`; API user creation
uses the owner-controlled registration functions instead. It receives no
WhatsApp-column write. Migrations 8257 and 8259–8296 own the schema ACLs they
define; provisioning does not replace them
with broad `GRANT ALL` or blanket table grants.

Migration 8269 grants the scheduler:

- `USAGE` on schema `public`.
- `SELECT` on `schedules`, `schedule_members`, `customers`,
  `customer_memberships`, `attendances`, `followups`, `followup_events`, and
  `gym_locations`.
- `SELECT, INSERT, UPDATE` on `reminders`; `INSERT` on `reminder_events` and
  `staff_notifications`.
- `SELECT(id, role, is_active, gym_location_id)` on `users`.
- `SELECT(customer_id, gym_location_id, created_at, status, source_snapshot)`,
  `INSERT(customer_id, status, priority, reason, recommended_action,
  source_snapshot, assigned_to, gym_location_id)`, and
  `UPDATE(priority, reason, recommended_action, source_snapshot, draft_message,
  updated_at)` on `followup_recommendations`.
- `SELECT, INSERT, UPDATE` on `data_ingestion_batches`,
  `data_ingestion_batch_attempts`, and `data_ingestion_batch_effects`.

The API receives only `SELECT` on `provenance_source_types` and
`provenance_writer_role_map`, plus `INSERT` on `provenance_write_gaps`; it
cannot directly access the ingestion ledger. The migration inserts and
verifies `gymnasium_scheduler`'s active `scheduler` provenance mapping,
contract version 2. `gymnasium_user_admin` remains limited to the `users`
column grants from 8257 and has no access to portal, attendance, or scheduler
ledger tables. The migration-defined grants are the only ACL additions from
8259–8288; this provisioning path does not install blanket CRUD or sequence
grants. Scheduler reads granted by 8269 remain separate from the API's
column-scoped allowlists.

## Application configuration and process separation

Use the secret manager or deployment environment to supply credentials. The
backend loads `backend/.env` for local development; never commit it. The
runtime role names are fixed in the backend and use separate passwords:

- API: `gymnasium_app` / `PGPASSWORD_APP`
- Scheduler: `gymnasium_scheduler` / `PGPASSWORD_SCHEDULER`
- User administration: `gymnasium_user_admin` / `PGPASSWORD_ADMIN`

For production, set distinct high-entropy `JWT_ACCESS_SECRET` and
`JWT_REFRESH_SECRET` values through the secret manager. The login limiter also
uses the access secret as its HMAC key and stores no raw email or IP. Rotating
that key resets existing limiter buckets. Configure `FRONTEND_URL` with
approved HTTPS origins only, and build the frontend for same-origin `/api` or
an explicit HTTPS API URL.

The API, scheduler, and user-admin PostgreSQL pools require
`PGSSLMODE=verify-full` and `PGSSLROOTCERT` in `NODE_ENV=production`. The
runtime loads the configured CA and enables certificate and hostname
verification; startup fails if the mode or CA path is absent, unreadable, or
unsupported. Use a DNS `PGHOST` matching the certificate SAN. The database
provisioner must likewise connect with TLS verification configured in its
`DATABASE_PROVISIONER_URL`. This repository cannot verify a deployed CA,
certificate, secret-manager value, or network path; validate those against
the target environment before release.

Run the API and scheduler as separate processes. The scheduler starts a pass
immediately, then runs on a 60-second interval. It generates/remediates
reminders and recommendations; it does not call a messaging provider. On
`SIGINT`/`SIGTERM`, it stops accepting new work, waits for its active run, and
closes its PostgreSQL pool.

For the complete local setup, migration invocation, and login flows see
[installation and operations](./installation-and-operations.md). Product
capabilities and release boundaries are in
[features and limitations](./features-and-limitations.md).
