# Features and limitations

## Available MVP capabilities

- Location-scoped gym operations for schedules, customers, memberships,
  attendance, reminders, and follow-up work.
- Reminder generation/reconciliation based on schedule state, customer and
  membership eligibility, contact consent, timing, and location.
- Idempotent scheduler generation, cancellation of no-longer-eligible
  reminders, retry handling, and graceful process shutdown.
- Employee roles and separate Customer Login/Customer Portal access.
- Role-specific Admin, SPV, and Customer dashboards; Customer Dashboard
  summary, active memberships, and eligible upcoming schedules are loaded
  through authenticated Customer self-service APIs.
- Customers can view and update WhatsApp contact permission for their own
  current active memberships; other roles and inactive memberships cannot use
  that self-service update.
- Customer Portal linking through a short-lived, single-use code issued by an
  authorized SPV after identity verification.
- SPV review/approval workflow for generated reminder and follow-up drafts.
- Local contextual draft fallback when no GenAI provider is configured; drafts
  remain editable and require SPV review.
- Audit/provenance metadata for supported operational changes.
- Manual message composition and an eligibility check before manual delivery
  confirmation.

## AI Priority: deferred

The priority feature extractor is available for evaluation, but there is no
approved ground-truth dataset and no trained, validated production model.
Inference therefore reports `deferred` with `priority: null` and an explicit
blocker. This must not be presented as a Low prediction. Existing rule-based
recommendation priorities are operational heuristics, not AI labels or model
ground truth.

Dataset and annotation requirements are documented in
[ground-truth annotation format](./ground-truth-annotation-format.md) and
[priority model evaluation](./priority-model-evaluation.md). No approved
test-set score is published until approved labels and model predictions exist.
An optional research-only shadow artifact can be loaded by the scoped
classification endpoint. Its separate prediction never replaces the live
`deferred` result or changes operational recommendation/draft content.

## Contextual drafts: local by default, optional provider

Without `GEMINI_API_KEY`, the API generates a local contextual template using
server-side member and branch facts. It is labelled `local_template`, varies
by purpose and tone, is editable, and must be reviewed by an SPV. The local
path does not call an external service. When configured, Gemini
`gemini-2.5-flash` receives generic writing instructions only; the backend
appends member context locally. Provider errors and invalid output fall back
to the local templates. Automated tests use mocked provider responses and do
not prove a production provider deployment.

Gemini production configuration, privacy review, and operational approval
remain separate from the local fallback.
See [GenAI draft generation](./genai-draft-generation.md) and
[prompt engineering](./prompt-engineering.md).

## Approval, delivery, and evidence

SPV approval and delivery eligibility are separate from delivery. Delivery is
manual; the application does not currently provide a production messaging
provider or provider receipt integration. The `sent` status records a human
confirmation and timestamp only. It is not proof that a message was accepted,
delivered, or read by a recipient.

For compatibility, the existing confirmation endpoints and workflow statuses
remain unchanged. Their success responses now describe a manual confirmation
and include `deliveryEvidence` with `status:
manual_confirmation_recorded`, `providerDeliveryStatus: not_integrated`, and
`receiptStatus: unavailable`. The `no_response` status means no customer reply
has been recorded after manual confirmation; it is not a provider delivery
receipt. Audit events record the confirming actor and database event time.

Do not claim automatic delivery or use `sent` as a provider-delivery KPI until
a provider and its receipt integration are implemented and independently
audited.

## Authentication and role boundaries

The MVP supports exactly three dashboard roles:

| Role | Dashboard and scope |
|---|---|
| `admin` | Admin Dashboard and administration features. Existing dashboard location filter behavior is unchanged; it does not grant Admin SPV operational endpoints. |
| `spv` | SPV Dashboard and operational features limited to the assigned active location. |
| `customer` | Customer Dashboard and self-service profile, membership, schedule, attendance, and reminder data for the authenticated linked customer only. |
| `staff` | Not a supported login or dashboard role in the MVP. Existing Staff rows, attendance history, assignments, and audit actor references are retained as historical data. |

Employee Login and internal account provisioning accept only `admin` and
`spv`; Customer Login and registration remain separate. Admin and SPV do not
inherit each other's route permissions, and neither receives Customer Portal
self-service access. Staff has no operational frontend navigation and is
denied employee login, refresh, and role-protected operational routes. Admin
Settings can show historical Staff records without offering Staff as a role
for new or updated internal accounts. SPV workflows may continue to reference
existing active Staff records as assignees; those accounts still cannot sign
in or access the assigned work through the application.

The Customer Dashboard uses `/customers/me/dashboard`,
`/customers/me/memberships`, and `/customers/me/schedules`. Each API derives
the linked customer from the authenticated user; it does not accept a customer
ID from the browser. Upcoming schedules additionally require an active
membership at the schedule's branch and an active schedule enrollment.

## Other release boundaries

- Customer self-registration requires name, email, password, WhatsApp number,
  and an active primary location. The selected location is saved to the
  Customer login account; membership setup remains a separate operational
  workflow. Admin can correct or move the account location later.
- Customer My Profile displays the assigned primary location and allows the
  authenticated Customer to update WhatsApp. The write updates both the login
  account and linked Customer profile through an owner-controlled function;
  the API role receives no direct WhatsApp or location column write.
- The legacy SPV-issued linking code is optional on registration and remains
  available only when linking an existing CRM Customer profile. The selected
  location must be active and match an active membership on that profile. This
  path depends on configured Customer Portal HMAC keys and matching database
  key-version policy.
- Runtime role provisioning is documented in
  [deployment.md](./deployment.md). The repeatable
  `npm run database:provision` deployment command creates isolated roles and
  applies a temporary API `SELECT public.customers` grant before migration
  8259, then migration 8272 replaces it with exact column-level read grants
  for Customer and attendance runtime consumers.
  Production credentials and provider-specific deployment execution still
  require verification by the deployment owner.
- Production identity, key management, backup/restore, external provider
  receipts, and a trained AI model require deployment-specific verification;
  passing local tests does not establish those operational controls.

The current overall MVP readiness verdict and test evidence are in
[MVP readiness report](./mvp-readiness-report.md). The system overview,
[database schema](./database-schema.md), [API reference](./api-reference.md),
and [Admin operations guide](./admin-operations.md) summarize the
implementation currently present in code.
