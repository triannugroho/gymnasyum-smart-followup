# Reminder and follow-up draft workflow

Draft generation first checks customer activity, active membership, contact permission, reminder/recommendation state, and the authenticated user's location. The same checks are repeated when the draft is saved.

When `GEMINI_API_KEY` is not configured, the backend creates a local Indonesian template rather than returning an unavailable result. Follow-up drafts vary by purpose (Promo, Pengingat Membership, Follow-up Sesi, or Reaktivasi), tone (Ramah, Formal, Persuasif, or Singkat), and regeneration number. The template may include the customer's first name, membership package/class, membership dates, visit context, and location. It is identified as `local_template`, not an external GenAI result. The draft-status endpoint exposes `fallbackAvailable` for the UI.

When Gemini `gemini-2.5-flash` is configured, the provider receives only generic purpose, tone, and writing instructions. Customer names, contact details, membership, schedule, location, and previous drafts are not sent to it. The backend adds safe, location-scoped context to the returned draft locally. Provider failures or invalid output use the local template. The SPV can review and edit the draft.

Draft generation and approval do not send messages. After the SPV has actually sent a message manually, they may record the manual confirmation (`scheduled` to `sent`) and later record `responded` or `no_response`. The `sent` status is an operator confirmation, not provider delivery evidence. Contact permission is checked before generation, approval, and manual-send confirmation; status history remains restricted to the assigned SPV and active location.
