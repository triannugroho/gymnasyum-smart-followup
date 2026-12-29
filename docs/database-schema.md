# Database Schema Overview

This is a logical overview of the PostgreSQL schema represented by migrations.
It is not a substitute for the ordered migration history or live catalog.
Migrations and ACL details are documented in [deployment.md](./deployment.md).

## Core entities

| Area | Tables / relationships | Purpose |
|---|---|---|
| Identity and authorization | `users`; `gym_locations`; user location assignment (`users.gym_location_id`) | Employee/Customer identities, active state, roles, and operational location scope. Password hashes are not readable by the API role. |
| Customer and membership | `customers`; `customer_memberships`; membership package/class/location mapping tables | Customer profile and phone identity; membership history, optional package quota snapshots, and location-specific eligibility. A customer account links through `customers.user_id`; deactivation is soft and preserves history. |
| Schedule | `schedules`; `schedule_members`; schedule packages/classes/trainers and gym-location mappings | Personal-training and group-class schedule definitions, attendees, and location availability. Schedule masters are distinct from operational schedules. |
| Attendance | `attendances`; `attendance_operations`; `attendance_events`; `attendance_event_heads` | Current attendance projection plus append-only trusted operation/event history, idempotency, and correction head. Events reference customer, schedule, location, and actor. |
| Reminder | `reminders`; `reminder_events`; `staff_notifications` | Scheduled work, approval, manual confirmation, response/no-response state, and audit history. |
| Follow-up | `followups`; `followup_recommendations`; `followup_events` | Work assignment, status, recommendation/draft review, and manual activity history. |
| Audit and ingestion | Entity audit/event tables; `provenance_source_types`; `provenance_writer_role_map`; `provenance_write_gaps`; `data_ingestion_batches`, attempts, effects | Provenance, immutable/reconciled imported data, and operational audit evidence. |
| Model lineage | `ml_label_definitions`; `ml_dataset_versions`; `ml_examples`; `ml_feature_snapshots`; `ml_example_labels`; split, review, approval, and run tables; private pseudonym mapping | Controlled dataset and model lineage. This does not imply an approved production dataset or trained model. |
| Authentication safeguards | Customer Portal link/key/attempt tables; `authentication_login_failures`; `authentication_login_reservations` | Single-use linking codes and database-backed rate limiting. Sensitive tables are owner-controlled; runtime receives narrow function execution. |

## Main relationships

```text
gym_locations ──< users (SPV assignment)
       │
       ├──< customer_memberships >── customers ── users (optional portal account)
       │                 │              │
       │                 │              ├──< schedule_members >── schedules
       │                 │              ├──< attendances >──────── schedules
       │                 │              ├──< reminders >────────── schedules (optional)
       │                 │              └──< followups / recommendations
       │                 └── schedule package/class mappings
       └── schedules and location-specific master-data mappings
```

The diagram is conceptual: the migrations add composite location constraints,
event references, and additional mapping tables beyond these primary links.
UUID primary keys are used for operational records. Exact constraints and
column-level runtime grants are defined only by the ordered migrations and
summarized in [deployment and database roles](./deployment.md).

### Operational record groups

- **Identity:** `users` stores account identity, role, active state, password
  hash, WhatsApp number, optional gender, home address, emergency contact name
  and phone, and optional `gym_location_id` (required by the self-registration
  flow). Employee login supports Admin and SPV; historical Staff records
  remain for references and history. `customers` stores the CRM profile, phone,
  consent flag, status, and optional `user_id` portal link.
  Customer self-service WhatsApp updates keep the account and linked profile
  synchronized. Deactivation is soft and preserves related history.
- **Membership and location:** `customer_memberships` stores each customer's
  package/class, location, dates, status, contact permission, PIC, and optional
  session-quota snapshot. `schedule_packages.session_quota` is the optional
  package default. Remaining sessions count attended (`present`/`late`)
  sessions within the membership dates and location; missing quota data remains
  unknown rather than being inferred from a package label. The
  legacy membership columns on `customers` remain for compatibility. Location
  master mappings (`gym_location_packages`, `gym_location_classes`, and
  `gym_location_trainers`) control availability without turning the master
  catalog into location-owned data.
- **Schedule masters:** `schedule_trainers` stores the coach name, tier,
  specialization, WhatsApp number, and active state. Tier, specialization,
  and WhatsApp may remain NULL on legacy rows until an Admin completes the
  profile. `gym_location_trainers` maps each trainer to branch availability;
  inactive trainers are not offered for new schedules, while existing schedule
  references and history remain intact. Admin also manages
  `schedule_packages` and `schedule_classes` from Branch Management.
- **Schedule and attendance:** `schedules` carries the operational class or
  personal-training slot and location; group-class attendees are in
  `schedule_members`. `attendances` is the current projection. Trusted writes
  also use private operation/idempotency and append-only event records
  (`attendance_operations`, `attendance_events`, and
  `attendance_event_heads`).
- **Reminder:** `reminders` links a customer and optional schedule to timing,
  draft, approval, assignment, manual-send, and response fields.
  `reminder_events` records the review and status history; `staff_notifications`
  stores user-targeted notifications.
- **Follow-up:** `followups` is the operational task, `followup_events` is its
  activity/audit history, and `followup_recommendations` stores pending or
  reviewed recommendations with priority, evidence snapshot, draft, location,
  and assignment. SPV internal progress notes use channel `Internal` and
  progress status in `result`, scoped to the member's branch; they are not
  WhatsApp delivery events.
- **ML lineage:** `ml_label_definitions` and `ml_dataset_versions` anchor
  versioned label and dataset contracts. Examples, feature snapshots, labels,
  subject splits, membership, approvals, reviews, and `ml_runs` link evidence
  to evaluation/training records. `ml_private.ml_dataset_subjects` holds the
  restricted customer-to-pseudonym mapping. The research demo does not write
  these lineage tables or imply approval.
- **Security and provenance:** Customer Portal code/key/attempt tables and
  login failure/reservation tables protect authentication. Provenance catalogs,
  ingestion batches/attempts/effects, write-gap records, and entity event
  tables provide source and actor history.

## Key invariants

- Database/object owner is `gymnasium_owner`; API, scheduler, and user-admin
  have separate login roles and scoped grants. See deployment ACL allowlists.
- Runtime permissions are intentionally not blanket CRUD: many API reads and
  writes are column-scoped, and sensitive state is reached through explicitly
  granted owner-controlled functions. Do not infer access from a table's
  existence or widen ACLs to work around an endpoint failure.
- `customers.phone` is normalized/unique under the forward migrations.
- Customer self-deactivation is soft; customer, attendance, reminder, and
  follow-up history is retained for audit/reporting.
- Personal training schedules have one customer; group classes have schedule
  member rows. Location mappings determine operational availability.
- Attendance history is event-backed; trusted operations are idempotent and
  scope-checked.
- Reminder transitions are `scheduled` → manual `sent` → `responded` or
  `no_response`, with `cancelled` as a separate terminal path. Approval is
  tracked separately.
- Follow-up status has its own lifecycle; it is not the reminder status.
- Model labels are not approved merely because a value is `low`, `medium`, or
  `high`; a versioned label definition and independent reviews are required.

For exact columns, constraints, indexes, and migration history, inspect the
ordered SQL in `backend/migrations` and provision a disposable PostgreSQL
database with `npm run database:provision`.
