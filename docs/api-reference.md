# API Reference (MVP)

All routes below are mounted under `/api`. Protected routes require a Bearer
access JWT unless stated otherwise. The refresh cookie is HttpOnly and scoped
to `/api/auth`. Validation errors are returned before repository operations.
The table summarizes current Express route mounts; it is not a promise of
provider delivery or a substitute for endpoint contract tests.

Employee authentication is limited to `admin` and `spv`; Customer
authentication is separate. Staff is not an operational login role. SPV routes
are location-scoped, and Customer self-service routes always derive ownership
from the logged-in account. The application also enforces contact permission
for draft, approval, and manual-delivery operations.

## Health and authentication

| Method | Path | Access / purpose |
|---|---|---|
| GET | `/health` | Public liveness |
| GET | `/health/ready` | Public database readiness |
| POST | `/auth/login` | Employee Admin/SPV login |
| POST | `/auth/customer/login` | Separate Customer login |
| POST | `/auth/register` | Customer self-registration (`name`, `email`, `password`, `whatsappNumber`, required active `gymLocationId`); optional SPV linking code links an existing CRM profile with a matching location membership |
| POST | `/auth/refresh` | Refresh cookie → new access token |
| POST | `/auth/logout` | Authenticated session revocation and cookie clearing |
| GET | `/auth/me` | Current authenticated account |

## Admin and employee management

| Method | Path | Access / purpose |
|---|---|---|
| GET | `/users` | Admin or assigned-location SPV user list |
| GET | `/users/customer-accounts` | Admin global or SPV assigned-location Customer accounts |
| DELETE | `/users/customer-accounts/:id` | Admin global or scoped SPV Customer-account deactivation |
| PATCH | `/users/customer-accounts/:id/status` | Admin activates/deactivates a Customer login; reactivation requires an active Customer profile |
| PATCH | `/users/customer-accounts/:id/location` | Admin moves Customer-account location |
| DELETE | `/users/me/customer-account` | Customer soft-deletes own account only |
| POST | `/users` | Admin creates supported internal account (Admin/SPV) |
| GET / PUT / DELETE | `/users/:id` | Admin user administration; GET also assigned-location SPV |
| GET / POST / DELETE | `/users/me/photo` | Authenticated own photo |
| GET | `/users/:id/photo` | Admin |
| PUT | `/users/me` | Authenticated own profile; WhatsApp remains required, while `gender`, `address`, `emergency_contact_name`, and `emergency_contact_phone` are optional; location remains Admin-managed |
| PATCH | `/users/me/password` | Authenticated own password |

## Customers, locations, schedules, attendance

| Method | Path | Access / purpose |
|---|---|---|
| POST | `/customers/:id/portal-link-code` | SPV in assigned location issues Customer link code |
| GET | `/customers/me`, `/customers/me/dashboard`, `/customers/me/memberships`, `/customers/me/schedules`, `/customers/me/attendance`, `/customers/me/reminders` | Authenticated Customer self data; schedules require an active same-location membership and schedule enrollment |
| PATCH | `/customers/me/memberships/:id/contact-permission` | Customer updates WhatsApp contact permission only for their own current active membership |
| GET | `/customers`, `/customers/:id` | SPV in assigned location; operational member profile includes membership dates/quota, attendance-derived remaining sessions, assigned PIC/trainer, and latest internal progress note |
| POST | `/customers` | SPV in assigned location; create |
| PUT | `/customers/:id` | SPV in assigned location; update |
| PATCH | `/customers/:id/deactivate` | SPV in assigned location; deactivate |
| GET / POST / PUT / DELETE | `/schedules`, `/schedules/:id` | SPV assigned location; schedule create/update/archive |
| GET | `/schedule-masters` | SPV assigned location |
| POST | `/schedule-masters/:resource` | Admin creates a class, membership package, or trainer master |
| PUT | `/schedule-masters/:resource/:id` | Admin edits a class, package, or trainer; package usage type cannot change while referenced by schedules or memberships |
| DELETE | `/schedule-masters/:resource/:id` | Denied; master records remain protected by operational/history references |
| GET | `/gym-locations/active` | Public registration list with active location IDs and names only |
| GET / POST / PATCH | `/gym-locations...` | Admin location and mapping administration |
| GET / PUT | `/gym-locations/:id/master-data` | Admin reads/updates class, package, and trainer availability for a selected branch |
| GET / POST / PATCH | `/attendances...` | SPV assigned location; create uses UUID v4 `Idempotency-Key`; status/correction writes are SPV-only |

## Reminder, follow-up, and reports

| Method | Path | Access / purpose |
|---|---|---|
| GET | `/reminders`, `/reminders/notifications`, `/reminders/:id/history`, `/reminders/draft-status` | SPV assigned location; draft status reports provider availability and whether local fallback is available |
| PATCH | `/reminders/notifications/:id/read`, `/reminders/:id/review` | SPV assigned location; review is separate from delivery |
| POST | `/reminders/:id/generate-draft` | Creates and saves a contextual draft when contact permission, customer/membership eligibility, reminder state, and location checks pass. Uses a local template when provider configuration is absent; otherwise the optional Gemini provider is used. |
| POST | `/reminders/:id/send` | Records SPV manual-delivery confirmation only; never sends a message. Requires approval, a message, due time, active consent, and location authorization. |
| POST | `/reminders/:id/responded`, `/reminders/:id/no-response` | Records the outcome after manual confirmation; does not represent provider receipt |
| GET | `/followups`, `/followups/dashboard`, `/followups/recommendations`, `/followups/sent-messages`, `/followups/draft-status`, `/followups/:customerId/history` | SPV assigned location |
| GET | `/followups/priority/:customerId` | Scoped 30-day feature evidence; live result remains `deferred` with `priority: null`. If a research artifact exists, `shadowInference` is separately marked research-only and cannot affect live work. |
| POST | `/followups/:followupId/generate-draft` | SPV generates a branch-scoped draft using the selected purpose and tone; Gemini receives generic instructions only, and local templates are used when Gemini is unavailable. The draft is returned for review and is not saved until requested. |
| POST | `/followups/:customerId/progress` | SPV records an internal progress status/note for an active member in the assigned branch. Does not require contact permission and never sends a message. |
| POST | `/followups/recommendations/:id/approve`, `/followups/recommendations/:id/dismiss` | SPV review of pending recommendation; approval remains location-scoped |
| POST | `/followups/recommendations/:id/generate-draft` | Contextual draft using the selected purpose and tone; Gemini receives generic instructions only and the recommendation draft is saved for SPV review. Local templates are used when Gemini is unavailable. |
| POST | `/followups/:followupId/confirm-sent`, `/followups/recommendations/:id/confirm-sent` | Records manual confirmation after eligibility, location, PIC, consent, membership, contact-hours, and cooldown checks; no message is sent |
| PUT / PATCH / POST | `/followups/:customerId/draft`, `/followups/:customerId/status`, `/followups/:customerId/activities`, `/followups/assignments` | Save draft, record reply/status/activity, or update assignment under SPV scope and the corresponding consent/status checks |
| GET | `/reports/admin-dashboard` | Admin dashboard |
| GET | `/reports` | SPV assigned-location reporting |

`/sent-messages` is a historical/manual-confirmation view, not a provider
receipt feed. Exact body schemas and response fields are enforced in the
service validators/controllers. Keep those contract tests synchronized when
routes change.

Trainer master writes require `name`, one of `Junior Coach`, `Senior Coach`,
or `Master Trainer`, a specialization, a WhatsApp number, and an active flag.
The branch availability matrix remains Admin-only. Inactive trainers are
excluded from new SPV schedule selections; existing schedules and history are
preserved.

Membership packages can define an optional non-negative session quota. New
SPV-created memberships snapshot that quota; remaining sessions are the
configured quota minus attended (`present`/`late`) sessions in the membership
date range at the assigned branch. Existing memberships with no configured
quota are shown as not configured rather than inferred from a package name.
WhatsApp quick chat is a browser link only and is shown only when the member
has granted contact permission.

Customer Portal membership responses include the membership-specific contact
permission state. The update endpoint accepts a JSON boolean
`contact_permission`; ownership and active membership dates are checked by the
database query. The existing runtime ACL grants `gymnasium_app` column-scoped
SELECT/UPDATE on `contact_permission` (and UPDATE on `updated_at`), not
table-wide UPDATE. `gymnasium_owner` remains the membership table owner.

Follow-up progress values are `needs_contact`, `contacted`, `reschedule`, and
`renew_membership`. These are internal notes recorded in `followup_events`
with channel `Internal`; they are not delivery confirmations or sent messages.

### Draft and reminder status semantics

- With provider configuration absent, draft generation can return
  `provider: "local_template"` and save a local contextual template. An
  unsupported or invalid configured provider does not silently become a
  successful draft.
- Drafting and approval are separate. A successful draft still requires SPV
  review and explicit approval.
- Reminder status proceeds from `scheduled` to `sent` only when an authorized
  SPV records that delivery happened outside the application. Only then can it
  become `responded` or `no_response`. `sent` is an operator attestation, not
  a delivery receipt.
- Draft generation/save, approval, and manual-send confirmation recheck consent
  and location at the persistence boundary. A denied consent is not bypassed
  by UI state.
