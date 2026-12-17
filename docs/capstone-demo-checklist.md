# Capstone demo checklist — safe mode

This checklist is for demonstrating application workflows without contacting
real customers or messaging services. Keep the demo environment separate from
production and use synthetic people, memberships, locations, and contact data.

## Before the demo

- [ ] Confirm the browser, API, scheduler, and database all target a disposable
      or approved non-production environment.
- [ ] Confirm no production credentials, customer records, real phone numbers,
      or real email addresses are loaded.
- [ ] Keep `GEMINI_API_KEY` unset so draft generation uses local templates.
- [ ] Confirm no SMS, WhatsApp, email, or other delivery integration is
      enabled. Do not trigger a real outbound message.
- [ ] Use pre-approved synthetic accounts created through the normal
      non-production workflow. Do not run `seed:demo` or `reset:demo`.
- [ ] Ensure the API and scheduler use their distinct runtime database roles.
- [ ] Confirm the demo operator can stop the scheduler and close the demo
      environment if needed.

## Suggested walkthrough

- [ ] Sign in with a synthetic Admin account and show the location-scoped
      operations screens.
- [ ] Sign in separately with a synthetic SPV account assigned to an active
      location.
- [ ] Show Customer and membership data that are synthetic and explicitly
      opted in to contact.
- [ ] Show a schedule/attendance workflow using only synthetic records.
- [ ] Show scheduler-generated reminder eligibility and the SPV review state.
      The scheduler does not send messages.
- [ ] Show AI Priority as `deferred` with no numeric/class prediction. Explain
      that `deferred` is not Low and that a trained model is not available.
- [ ] Keep the external GenAI provider disabled and show the local contextual
      draft fallback. Explain that it is generated in the backend without an
      external provider call and is still subject to SPV review. Mocked
      provider tests are not evidence of a production provider deployment.
- [ ] Show the SPV approval and delivery-eligibility screens. Explain that
      manual confirmation records only an operator attestation, not provider
      delivery evidence. Use it only after an authorized message was actually
      sent outside the application. A status-transition simulation is allowed
      only in a disposable database with synthetic records and must be
      identified as a simulation.
- [ ] Demonstrate Customer self-registration using synthetic name, email,
      password, WhatsApp, and an active primary location. If separately
      demonstrating the optional legacy CRM-linking flow, issue a code only
      for a synthetic customer with a matching membership and enter it only in
      the controlled demo browser; do not send it through a real channel.

## Do not do

- [ ] Do not use actual customer information or real contact channels.
- [ ] Do not enable a production GenAI or messaging credential.
- [ ] Do not click a manual “Sent”/delivery confirmation merely to complete
      the walkthrough. That action records human confirmation; it does not
      create provider delivery evidence.
- [ ] Do not claim Staff Login is supported; the current employee login
      endpoint allows Admin and SPV only.
- [ ] Do not present rule-based priority as AI inference or mock output as a
      live provider response.
- [ ] Do not leave demo credentials or data in a shared or production
      environment after the session.

## Closeout

- [ ] Stop the scheduler and API cleanly.
- [ ] Close the non-production browser session and revoke any temporary demo
      accounts through the approved process.
- [ ] Record only the screens and test evidence actually shown; do not report
      `sent` as proof of delivery.
