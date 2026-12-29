# Contextual Reminder and Follow-up Drafts

Draft generation is an authoring aid, not message delivery. Generation is
location-scoped and does not send WhatsApp messages. The SPV must review the
draft; manual delivery confirmation is only an operator attestation after a
message has actually been sent.

## Gemini provider and privacy

Set `GEMINI_API_KEY` to enable Gemini `gemini-2.5-flash`. The request contains
only the selected purpose, tone, and generic writing instructions. Customer
names, contact details, membership facts, schedules, location names, and
previous drafts are not sent to Gemini. The backend adds safe member and
branch context locally after generation.

If the key is absent, Gemini fails, or its response is invalid, the backend
uses a local Indonesian template. The templates vary by purpose (Promo,
Pengingat Membership, Follow-up Sesi, or Reaktivasi), tone (Ramah, Formal,
Persuasif, or Singkat), and regeneration number. Each generated draft is still
editable and must be reviewed.

The `/reminders/draft-status` and `/followups/draft-status` endpoints expose
provider availability and whether local fallback is available. The API key
and provider response are never returned by the application.

## Follow-up workflow

The SPV message modal sends the selected purpose and tone to the location-
scoped draft endpoint. A generated follow-up-task draft is returned to the
modal; it is not saved until the user chooses **Simpan Draft**. Generated
recommendation drafts are saved with provider, model, and prompt-version
metadata for SPV review.

Generation, saving, and approval do not send messages. A real message, if
permitted, must be sent outside the application using an approved manual
channel. The SPV may then record that it was sent; the record is not provider
delivery evidence.

Draft generation, saving, approval, and manual-send confirmation recheck
customer activity, active membership, contact permission, reminder or
recommendation state, and assigned-location scope. Follow-up history is
restricted to the assigned SPV and active location.

Tests use mocked Gemini responses and never call the external service.
