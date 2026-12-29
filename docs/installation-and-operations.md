# Installation and operations

This runbook describes the current local/deployment workflow. The database
role-provisioning and migration preconditions in
[deployment.md](./deployment.md) are release gates; do not treat a successful
frontend build as proof that a clean production database is ready.

## Requirements

- Node.js LTS compatible with Vite 8 and the project's installed dependencies.
- PostgreSQL 18.x for the supported integration baseline.
- Separate database login roles and credentials provisioned through the
  approved infrastructure process.

## Configure and install

1. Copy `backend/.env.example` to `backend/.env` for local development. Keep
   the real file out of Git and set credentials through a secret manager in
   deployed environments.
2. Set `PGHOST`, `PGPORT`, `PGDATABASE`, `PGPASSWORD_APP`,
   `PGPASSWORD_SCHEDULER`, and `PGPASSWORD_ADMIN`. The backend connects as
   `gymnasium_app`, `gymnasium_scheduler`, and `gymnasium_user_admin`
   respectively; the role names are fixed in code.
3. Set strong, distinct `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values.
   Configure `CUSTOMER_PORTAL_HMAC_KEYS_JSON` to match the active key versions
   registered in the database before enabling Customer Portal linking.
4. Leave `GEMINI_API_KEY` unset to use the local contextual draft templates.
   Set it only in an approved environment when Gemini `gemini-2.5-flash` is
   enabled; customer-specific data is not sent to Gemini.
5. Install dependencies:

   ```powershell
   Set-Location backend
   npm ci
   Set-Location ..\frontend
   npm ci
   ```

`FRONTEND_URL` is a comma-separated allowlist of browser origins. Local
defaults are `http://localhost:5173,http://localhost:5174`; backend `PORT`
defaults to `3000`. The frontend defaults to `http://localhost:3000/api`; set
`VITE_API_URL` at frontend build/dev time to override it. A production frontend
build defaults to same-origin `/api`, which requires the production reverse
proxy to route `/api` to the backend; otherwise set `VITE_API_URL` to the
backend's public HTTPS API URL before building.

For production, set `NODE_ENV=production`, configure `FRONTEND_URL` with only
the approved HTTPS browser origins, and set PostgreSQL TLS explicitly (for
example, `PGSSLMODE=verify-full` and `PGSSLROOTCERT` pointing to the
deployment's trusted CA). The API, scheduler, and user-admin pools fail at
startup if production TLS verification is not configured. Use a `PGHOST`
whose hostname matches the database certificate. The provisioning connection
must also use verified TLS through its `DATABASE_PROVISIONER_URL`. The
deployment environment and CA are not available in this repository, so
verify them in the target environment before enabling traffic. The API also
fails startup if production `FRONTEND_URL` is missing, malformed, or contains
a non-HTTPS origin; its localhost defaults are development-only.

Use distinct, high-entropy `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`
values (at least 32 random bytes each) from the secret manager. The login
limiter uses `JWT_ACCESS_SECRET` as its HMAC key. Never reuse these values or
print them in logs. Changing the access secret invalidates access tokens and
starts fresh login-rate-limit buckets; changing the refresh secret invalidates
refresh tokens. Keep `NODE_ENV=production`, approved HTTPS `FRONTEND_URL`
origins, and the same-origin HTTPS `/api` proxy or an explicit HTTPS
`VITE_API_URL` consistent across deployment.

The browser keeps the 15-minute access token in application memory only. The
7-day refresh token is sent only in the `HttpOnly` `gymnasyum_refresh` cookie
scoped to `/api/auth`; it is not returned in JSON or stored in Web Storage.
Production cookies are `Secure` and `SameSite=None` to support an explicitly
allowlisted HTTPS frontend/API origin pair. Keep the API CORS allowlist narrow:
the cookie is sent with credentialed frontend requests, while other API routes
continue to require the Bearer access token. Authentication responses are
marked `Cache-Control: no-store`.

Production frontend builds emit a Content Security Policy with same-origin
scripts, no plugin/object content, and `connect-src` restricted to the app
origin plus the configured `VITE_API_URL` origin. Set `VITE_API_URL` before a
production build when the API is not same-origin. The existing React UI renders
untrusted values through normal escaped text/attribute bindings; do not add raw
HTML rendering without a reviewed sanitizer. Configure the static frontend host
to also send `frame-ancestors 'none'` and `X-Content-Type-Options: nosniff`
headers, since those protections cannot be expressed by the frontend CSP meta
policy.

## Database provisioning and migrations

1. In production, inject `DATABASE_PROVISIONER_URL`, `DATABASE_NAME`, and distinct
   `GYMNASIUM_MIGRATOR_PASSWORD`, `GYMNASIUM_APP_PASSWORD`,
   `GYMNASIUM_SCHEDULER_PASSWORD`, `GYMNASIUM_USER_ADMIN_PASSWORD` values from
   the deployment secret manager. The provisioning URL must be authorized to
   create/alter roles and create the database; it is not a runtime credential.
   Never commit passwords or pass them as command-line arguments. Production
   credentials must come from the deployment secret manager; an ignored local
   `backend/.env` may contain local-only values.
   For local development only, `npm run database:provision` loads
   `backend/.env`; on a loopback `PGHOST`, it may derive the provisioner
   connection from `PGUSER`/`PGPASSWORD`, the database name from `PGDATABASE`,
   and runtime-role passwords from `PGPASSWORD_APP`,
   `PGPASSWORD_SCHEDULER`, and `PGPASSWORD_ADMIN`. A separate
   `GYMNASIUM_MIGRATOR_PASSWORD` is still required. These local aliases are
   disabled in production, where the explicitly named variables and verified
   TLS URL are mandatory.
   If an existing local database is owned by `postgres`, the explicit
   `GYMNASIUM_ADOPT_DATABASE_OWNER=true` switch can be set for one provisioning
   run after authorization. Adoption is limited to a derived loopback
   connection, accepts only the current `postgres` owner, transfers ordinary
   application objects in that database, and does not change data. It is
   rejected for production or explicit/remote provisioning URLs.
2. From `backend`, run `npm run database:provision`. This repeatable command
   creates/verifies the separated roles and database ownership, applies
   migrations as `gymnasium_migrator` with effective role
   `gymnasium_owner`, and stages the required `SELECT public.customers` grant
   immediately before migration 8259; migration 8272 replaces that staged
   grant with a reviewed column allowlist for API reads from `customers` and
   `attendances`. Forward migrations 8273–8288 add reviewed schedule,
   membership, follow-up, and reminder permissions as column-scoped grants.
   Migrations 8287–8288 keep `customer_memberships` reads and writes
   column-scoped for the employee customer API. Migration 8284 adds private
   login-rate-limit tables and grants the API execute-only access to
   owner-controlled functions. Provisioning does not install blanket CRUD or
   sequence grants.
   Do not use `npm run migrate:up` as a substitute on a clean production
   database; the standard node-pg-migrate command skips the staged grant.
3. Migrations 8259–8288 are forward-only; never edit an applied migration.
   Use a new forward-only migration for any future schema change.
4. Run `npm run seed:admin` only as a controlled, one-time bootstrap of the
   first human administrator. It uses `gymnasium_user_admin` and the
   `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` values. It is not a demo
   data seed and does not reset existing accounts. Do not run `seed:demo` or
   `reset:demo` in production.

## Run the services

The frontend is built with `npm run build`. The backend is native Node.js
ES modules and has no compile/bundle build script; deploy the reviewed source
and lockfile, install with `npm ci`, and run `npm start`. Backend production
readiness is therefore checked with tests, lint, and syntax validation rather
than a separate compiled artifact.

Open separate terminals from the repository root:

```powershell
Set-Location backend
npm start
```

```powershell
Set-Location backend
npm run start:scheduler
```

```powershell
Set-Location frontend
npm run dev
```

The API listens on `PORT` (default `3000`), Vite on its default local port
(`5173`). The scheduler connects only as `gymnasium_scheduler`, runs
immediately and then every 60 seconds, and does not send messages. It handles
`SIGINT`/`SIGTERM` by stopping the active run and closing its database pool.

## Local demo accounts

The optional local-account helper is intentionally restricted to
`localhost:5432/gymnasyum_db` and refuses production mode. After local database
provisioning, run this from `backend` only when you intend to create/update the
demo accounts:

```powershell
npm run demo:local:provision
```

It provisions these three local-only accounts, assigns the SPV to an active
location, and writes the Vite demo-login settings to the ignored
`frontend/.env.development.local` file. Restart Vite after running it. The
frontend shows the one-click cards only in development when the demo flag is
enabled and the API URL resolves to loopback.

| Login | Email | Local demo password |
|---|---|---|
| Admin | `gymnasyum.demo.admin@example.com` | `12345678` |
| SPV | `gymnasyum.demo.spv@example.com` | `12345678` |
| Customer | `gymnasyum.demo.customer@example.com` | `12345678` |

These are public, weak demonstration credentials. Use only against the
disposable/local database; never reuse them outside local development or put
them into a production environment. The helper is separate from application
demo seeding. Do not run `npm run seed:demo` or `npm run reset:demo` for this
login walkthrough.

## Local operational demo data

To seed the synthetic Customer Portal accounts and branch-scoped membership,
schedule, attendance, follow-up, and scheduled-reminder fixtures together, run
the guarded command from `backend` against the local
`localhost:5432/gymnasyum_db` only:

```powershell
$env:GYMNASIUM_PRIMARY_DATABASE_CONFIRM = 'gymnasyum_db'
npm run seed:demo:local
Remove-Item Env:GYMNASIUM_PRIMARY_DATABASE_CONFIRM
```

This repeatable seed creates 12 Bintaro, 10 Kemang, and 11 Galaxy portal
customers. It uses the provisioning migrator/owner path for operational
fixtures, preserves database ownership, and does not run the scheduler or send
messages. Seeded sent/replied follow-up states are explicitly simulated
database records, not delivery evidence. The seed refuses production and
requires the database, host, port, and explicit confirmation to match.

## Typical local role workflows

- **Admin:** sign in through Employee Login to administer supported employee
  accounts, Customer accounts, locations, and location mappings. Assign SPVs
  to active locations before expecting operational access.
- **SPV:** sign in through Employee Login for the assigned active location.
  Work with its customer/membership, schedule and attendance records; review
  follow-up recommendations and reminder drafts; approve only when appropriate.
  Contact permission is enforced by the API. The application does not send
  messages; record a manual `sent` confirmation only after an authorized
  out-of-app send actually occurred.
- **Customer:** use the separate Customer Login. The portal exposes only the
  authenticated linked account's own profile, membership, schedule,
  attendance, and reminder data. Registration creates an account; location
  assignment and membership setup remain separate operational steps.

Do not start the scheduler merely to populate a demo: it runs immediately and
then every 60 seconds. Start it only in an isolated environment when testing
reminder/recommendation reconciliation is intended. For a safe walkthrough see
[capstone demo checklist](./capstone-demo-checklist.md).

## Health probes

- `GET /api/health` is a liveness probe and does not require the database.
- `GET /api/health/ready` runs a bounded `SELECT 1` against the API database
  pool. It returns HTTP 200 when ready and HTTP 503 with a generic dependency
  status when the database is unavailable; internal connection errors are not
  returned to callers. Optional GenAI and messaging providers are not contacted
  by this probe and are not represented as available by a successful result.
- Runtime error logs use an allowlist of event, generated correlation ID,
  error name/code, and status metadata. Error messages, stack traces, SQL,
  request bodies, authorization headers, and tokens are omitted.

## Backup, restore, monitoring, and recovery readiness

This repository does not configure database backups, WAL archiving/PITR,
centralized log retention, metrics, alert routing, or an infrastructure
recovery workflow. These are deployment-owned release gates, not controls
proven by the application tests.

Before enabling production traffic, the service owner must:

- Set and approve database RPO/RTO, encrypted backup retention, off-site
  storage, access controls, and backup-failure alerts.
- Confirm that the selected backup method covers PostgreSQL data and WAL/PITR
  needs. PostgreSQL logical database dumps do not include cluster-wide login
  roles; preserve role provisioning and credentials through the approved
  infrastructure/secret-manager process.
- Rehearse a restore into an isolated PostgreSQL target. Verify database
  ownership (`gymnasium_owner`), ordered migration history, runtime role
  separation, effective ACLs, application readiness, and a sampled set of
  operational records before approving recovery.
- Document who can authorize recovery, how the API is placed in maintenance,
  how scheduler execution is paused, and the checks required before it is
  restarted. Scheduler startup runs a pass immediately; never restart it
  automatically against a partially restored database.
- Route structured application logs to an access-controlled central sink
  without adding secrets, message bodies, tokens, SQL, or customer data.
  Configure alerts for liveness/readiness failures, API error rates, database
  connectivity, scheduler run failures/staleness, backup freshness/failure,
  disk capacity, and TLS certificate expiry. The repository does not ship a
  metrics or alerting backend.
- Validate the database-backed login limit and edge/WAF policy together.
  The application keys the limit on the socket peer and normalized email;
  it does not trust forwarded client-IP headers, so proxy-level behavior must
  be tested in the deployed topology.

## Go-live checklist

- [ ] Production build uses same-origin `/api` or an explicitly configured
      HTTPS `VITE_API_URL`; the reverse proxy routes the API path correctly.
- [ ] Static hosting sends `frame-ancestors 'none'` and
      `X-Content-Type-Options: nosniff`; browser CSP, CORS allowlist,
      credentialed refresh-cookie flow, and HTTPS/TLS are verified together.
- [ ] Secret-manager values are distinct and approved for the API, scheduler,
      user-admin, migrator, JWT, Customer Portal HMAC, and provider credentials
      if the associated feature is enabled. Never use development `.env`
      values in deployment.
- [ ] Database provisioning and migration checks run through
      `npm run database:provision`; runtime roles have least privilege and
      `PGSSLMODE=verify-full` with the correct trusted CA and DNS hostname.
- [ ] Liveness/readiness probes, log collection, alert routes, backup
      freshness, and an isolated restore rehearsal have named operational
      owners and recorded evidence.
- [ ] Customer Portal registration has matching HMAC key versions and policy.
- [ ] Release scope is explicit: AI Priority remains `deferred` without an
      approved trained model/ground truth; GenAI remains unavailable until a
      production provider is configured and reviewed; reminder `sent` is
      manual confirmation, not provider delivery or receipt.
- [ ] Scheduler startup and recovery are operator-controlled. Messaging
      provider integration and automated delivery receipts are not available
      in the current release.

## Employee Login

Open the frontend login page and use an active employee account. The API
`POST /api/auth/login` and internal account provisioning support only `admin`
and `spv`. Admin uses the Admin Dashboard and administration features; SPV
uses the location-scoped operational dashboard and requires an active assigned
gym location. Admin and SPV permissions are distinct. Historical Staff
accounts and attendance/audit history are retained, but Staff cannot log in
or access operational endpoints and is not an available role for new or
updated internal accounts. SPV assignment records may still reference
existing active Staff accounts, but those accounts cannot access assigned work
through the application.

Both Employee Login (`POST /api/auth/login`) and Customer Login
(`POST /api/auth/customer/login`) share a database-backed limit: five failed
credential checks per 15 minutes for each socket peer address and
lowercased email, followed by HTTP 429 until the window expires. A valid
credential check clears that bucket. Failures are retained as keyed HMAC
fingerprints, not raw email addresses or IPs. The limiter is shared between
the two login routes and across API instances; only `gymnasium_app` can
execute the owner-controlled functions, with no direct access to limiter
tables. Short-lived reservations serialize concurrent attempts and expire
after five minutes; only failed credential checks enter the 15-minute failure
window. If deployed behind a reverse proxy, the socket peer may be the proxy
address; forwarding headers are deliberately not trusted by this limiter.

## Customer Login and Customer Portal

- Customer login uses `POST /api/auth/customer/login` and the customer login
  form, separate from Employee Login.
- New Customer accounts use `POST /api/auth/register`. Registration requires
  an eligible, unexpired 12-digit portal-link code issued by an SPV after
  identity verification; the code expires after 15 minutes and is single-use.
- Customer Portal linking requires HMAC keys configured in the API and a
  matching database key-version policy. If the key configuration is missing
  or inconsistent, linking fails unavailable rather than silently linking.
- After login, the portal exposes the authenticated customer's profile,
  membership, schedule, attendance, and reminder information. Data access is
  scoped to the linked customer; it is not an employee operations account.
- Customer Dashboard summary data is loaded from
  `GET /api/customers/me/dashboard`; the API uses the authenticated account
  rather than a customer ID supplied by the browser. Admin and SPV cannot use
  Customer self-service routes.

Never send a real person's linking code over an unapproved channel during a
demo. Use synthetic accounts and a controlled local browser session.

## Regression commands

From `backend`, run `npm test` and `npm run lint`. From `frontend`, run
`npm test`, `npm run lint`, and `npm run build`.

The project test files are not included in the current worktree. Consequently,
`npm test` currently discovers zero project tests and does not provide
regression coverage. The Customer Portal PostgreSQL integration suite is also
unavailable. Its disposable QA runner checks for the suite before starting
PostgreSQL or provisioning a database, and exits without creating resources
when the source file is absent. Do not treat a zero-test `npm test` run as QA
evidence. Restore the approved integration suite before relying on its
Customer Portal regression coverage.

See [capstone demo checklist](./capstone-demo-checklist.md) for a
no-real-messaging demonstration.
