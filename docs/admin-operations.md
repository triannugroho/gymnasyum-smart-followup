# Admin and SPV Operations Guide

## Roles

- **Admin:** manages employee accounts, Customer accounts across locations,
  locations, and location mappings. Admin does not inherit SPV-only operational
  endpoints.
- **SPV:** operates only in its assigned active location: customers,
  schedules, attendance, reminder review, follow-up, and location-scoped
  reporting.
- **Customer:** separate login and self-service for the authenticated linked
  account only.
- **Staff:** retained only for history/assignment references; no operational
  login or dashboard.

## Customer account tasks

1. A Customer self-registers with name, email, password, WhatsApp, and a
   required primary location selected from active Gymnasyum locations. The
   account receives an active profile at that location; membership setup
   remains a separate operational workflow.
2. To link an existing CRM Customer profile instead, Admin or assigned SPV
   finds that record within authorized scope, verifies identity through the
   approved procedure, and may issue a short-lived single-use portal code.
   The code is optional; the selected primary location must be active and have
   a matching membership for the linked Customer profile. Never include a code
   in a public demo or log.
3. Customers can update their WhatsApp number from My Profile. The profile's
   primary location is read-only; only Admin can correct or move an account
   using the Customer account location control.
4. Phone numbers are normalized and unique; a phone remains reserved when an
   account is deactivated.
5. Admin can activate or deactivate a Customer login from Customer Accounts.
   Customer self-deactivation remains available only through the own-account
   endpoint.
6. Deactivation is soft: do not expect Customer, attendance, reminder,
   follow-up, assignment, or audit history to be erased. Deactivated users
   cannot log in or access the portal.

## Reminder and response workflow

```text
Scheduler eligibility/reconciliation
  → Scheduled (approval pending or approved)
  → SPV review/approval
  → manual delivery outside the application
  → SPV records Sent (manual confirmation only)
  → Responded OR No Response
```

- The scheduler creates/reconciles eligible reminders; it does not contact
  customers.
- An SPV reviews a scheduled reminder and approves or rejects it. A contextual
  draft can be generated locally when no provider is configured; a configured
  optional provider is not required for this fallback. The draft still needs
  human review.
- Any real communication happens through an independently approved manual
  process. The application currently does not provide a production messaging
  integration, send API, delivery webhook, or receipt.
- `Sent` records that an authorized operator attested to manual delivery. It
  does **not** prove sent, accepted, delivered, or read by a provider.
- After that confirmation, record `Responded` only when a response is
  confirmed. `No Response` means no reply has been recorded; it does not mean
  a provider reported delivery failure.
- `Cancelled` is a separate state when eligibility is withdrawn. Do not
  represent it as a response outcome.
- Contact permission and active location scope are checked before draft
  generation, approval, and manual confirmation. A denied permission blocks
  those actions; do not override it to complete a demo.
- Keep any message body and customer identifiers within the approved
  operational channel; application-generated drafts contain only constrained
  intent and require review.

## Follow-up and Priority

Follow-up recommendations are location-scoped and require SPV review. Staff
assignment references may exist historically, but Staff cannot sign in.
Manual confirmation and response state are audit records, not delivery
receipts. AI Priority currently returns `deferred` with no class until an
approved labelled dataset and validated model are available. Do not substitute
rule-based recommendation priority for an AI classification.

## Safe operation and escalation

- Check `/api/health/ready` before investigating application/database
  connectivity; it does not test GenAI or messaging providers.
- For access denials, verify role and assigned active location; never widen a
  role or database grant as an operational workaround.
- For reminder mismatches, inspect eligibility, approval and audit history;
  do not start a second scheduler or mark `Sent` just to clear a queue.
- Report suspected data loss or a failed migration to the database owner.
  Recovery requires the approved backup/restore runbook and an isolated
  restore rehearsal; this repository does not configure backup/PITR.
- For a demo, use the [safe demo checklist](./capstone-demo-checklist.md) and
  synthetic accounts only.
- A simulated status transition is appropriate only in an isolated disposable
  database with synthetic records; it is not evidence that a real message was
  sent.
