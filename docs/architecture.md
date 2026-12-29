# System Architecture

## Runtime shape

```text
Browser (React/Vite)
  └── HTTPS /api requests, Bearer access token in memory,
      refresh token in HttpOnly cookie
       └── Express API (Node.js ES modules)
            ├── authentication / role / location middleware
            ├── services → repositories → PostgreSQL
            ├── readiness probe: bounded SELECT 1
            └── local purpose/tone templates; optional Gemini provider

Separate scheduler process
  └── gymnasium_scheduler role → reminder/recommendation reconciliation
      (does not send customer messages)
```

The frontend is a static React application built by Vite. Its production API
target is same-origin `/api` unless `VITE_API_URL` is set at build time. The
backend is native Node.js ES modules; it has no separate compile/bundle step.
Deploy it as a separate API process and run the scheduler as a separate
operator-managed process.

## End-to-end request flow

1. The browser selects the employee or Customer login route. The API validates
   credentials and issues a short-lived access token plus an HttpOnly refresh
   cookie; the browser keeps the access token in memory.
   Customer registration requires an active primary location; linked
   registrations must select a location matching an active membership.
2. Express authentication middleware resolves the account. Role middleware
   enforces Admin, SPV, or Customer access, and SPV operations additionally
   require an active assigned location. Customer self-service derives the
   customer profile from the authenticated account, never from a browser-
   supplied customer ID.
3. Controllers validate request data and call domain services and
   repositories. The PostgreSQL API pool uses `gymnasium_app`; user
   administration uses its separate `gymnasium_user_admin` pool. Database
   constraints, column-scoped grants, and owner-controlled functions provide
   defense in depth.
4. The scheduler uses `gymnasium_scheduler` to reconcile eligible reminders
   and follow-up recommendations. It does not send communications.
5. SPVs review drafts and operational status. With no GenAI provider
   configured, the backend can create a locally rendered contextual template.
   When a provider is configured, only a fixed generic intent prompt is sent;
   the backend adds permitted customer context afterward. Either way, human
   review is required and generation never sends a message.

## Trust and role boundaries

- Employee authentication supports Admin and SPV; Customer authentication and
  self-service use separate routes. Staff remains historical and cannot log
  in operationally.
- Admin user/customer administration is global where permitted. SPV operations
  require an active assigned location. Customer reads derive ownership from
  the authenticated account.
- Customers may update their own WhatsApp number, which is synchronized to
  their linked CRM profile through a restricted owner-controlled function.
  Their primary location is read-only in the portal; Admin location corrections
  use the separate user-admin pool.
- PostgreSQL roles are separated: `gymnasium_owner` owns objects;
  `gymnasium_migrator` applies migrations via explicit `SET ROLE`;
  `gymnasium_app`, `gymnasium_scheduler`, and `gymnasium_user_admin` are
  independent runtime logins with least-privilege grants.
- Access JWTs are held in browser memory. Refresh JWT is an HttpOnly cookie.
  Production requires HTTPS cookie settings, approved CORS origins, database
  TLS verification, and the static-host headers documented in
  [installation and operations](./installation-and-operations.md).
- Audit/provenance events preserve actor/source metadata. Trusted attendance
  and restricted database functions protect event history and idempotent
  writes.

## Data and integrations

PostgreSQL is the source of truth for users, customers, memberships, locations,
schedules, attendance, reminders, follow-ups, approvals, and audit history.
See [database schema overview](./database-schema.md).

The scheduler creates/reconciles reminders and recommendations; the SPV
reviews drafts and handles manual operations. There is no production SMS,
WhatsApp, email, delivery webhook, or receipt integration. `sent` means a
human confirmation; `no_response` means a reply has not been recorded.

Priority features are bounded and evidence-backed, but production inference
is deliberately `deferred` until approved labels and a validated model exist.
An optional research-only shadow artifact may return a separate prediction;
it cannot change the live priority, recommendation, or draft. GenAI drafts use
an optional provider adapter or the local contextual template and require
human review. See
[API reference](./api-reference.md), [admin operations](./admin-operations.md),
and [MVP readiness](./mvp-readiness-report.md).

## Operations and failure behavior

`GET /api/health` is liveness; `/api/health/ready` tests database connectivity.
Runtime error logs contain allowlisted metadata, not request payloads or
secrets. Backup/PITR, centralized observability, alerting, and restore
orchestration are deployment responsibilities and remain release gates.
