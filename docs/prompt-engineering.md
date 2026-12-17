# Prompt Engineering for Customer-Facing Drafts

## Current implementation and boundaries

The draft generator uses a server-owned, fixed prompt and intent allowlist.
The current prompt requests concise, warm Bahasa Indonesia; disallows
invented names, times, prices, health claims, links, numbers, and placeholders;
and asks for a general invitation when safe context is missing. Reminder and
follow-up context is selected server-side. The API does not send customer
names, contact data, free-form notes, or a customer-authored prompt to the
provider.

When `GEMINI_API_KEY` is absent, the backend uses a local contextual template;
no provider request is made. Templates vary by purpose and tone. When
configured, Gemini `gemini-2.5-flash` receives only generic purpose, tone, and
writing instructions—not customer facts. The backend adds safe context to its
output locally. Tests use a local mock; production provider operation has not
been verified. Every generated draft remains pending human review and does not
send a message.

## Audience-aware tone guidance

These are human-review principles for synthetic prompt experiments, not
customer attributes currently passed to the model:

- **Warm, family-aware voice:** use respectful, friendly, non-patronizing
  Bahasa Indonesia. Do not assume a customer is a mother, caregiver, or parent.
- **Accessible for older adults:** prefer short sentences, familiar words, and
  one clear next step. Do not infer age, ability, or health condition from
  attendance patterns or use diminutives without explicit approval.
- **Polished, premium service:** be calm, discreet, and helpful rather than
  pushy or status-signaling. Do not infer income, willingness to pay, or
  preferred treatment from membership price/package.

Do not vary offers, urgency, reminders, or service quality based on age, gender,
parenthood, or inferred socioeconomic status. Any future personalization
requires explicit product/privacy approval, a documented signal and consent
basis, and fairness review. Avoid pressure, shame, health promises, or
manipulative scarcity.

## Safe synthetic prompt experiments

Use only invented situations and records clearly tagged synthetic. Example
intent-only prompt; these examples are not production customer data:

```json
{
  "language": "Bahasa Indonesia",
  "intent": "upcoming_schedule_reminder",
  "instructions": [
    "Sapa dengan ramah dan singkat.",
    "Sampaikan pengingat umum tanpa mengarang jadwal atau nama.",
    "Berikan satu ajakan yang tidak memaksa.",
    "Jangan menyebut harga, kesehatan, tautan, nomor, atau placeholder."
  ]
}
```

Possible neutral output:

> Halo, kami ingin mengingatkan Anda tentang jadwal latihan yang akan datang. Jika ada yang ingin ditanyakan, tim kami siap membantu.

Do not insert synthetic persona labels such as “ibu-ibu”, “lansia”, or
“premium” into customer-facing text unless the product owner has explicitly
approved that wording. Persona prompts are for internal tone evaluation only.

## Evaluation and approval

For every prompt iteration, record an immutable prompt version, model/provider
version, synthetic fixture version, intent, reviewer rubric, and failure
examples. Assess factuality, tone, readability, respectful language, privacy,
non-coercion, and policy compliance. Reject outputs that invent facts, expose
personal data, stereotype, make health/financial claims, or imply a message
was sent. Keep approval by an authorized SPV and manual delivery confirmation
separate from generation.

Do not use model-written drafts or rule-based priority as priority-model
ground truth. See [Priority Classification Evaluation](./priority-model-evaluation.md)
for the separate supervised-model evaluation gate.
