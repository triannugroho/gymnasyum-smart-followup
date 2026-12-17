# Ground-truth annotation format for follow-up priority

This document defines a review record format; it does not define the meaning or
thresholds of Low, Medium, and High. Do not approve labels until the product and
operations owners have approved a versioned label definition, its observation
window, prediction horizon, and evidence policy.

## One annotation record

Store one JSON object per candidate in UTF-8 JSONL. Use UTC ISO-8601 timestamps.
Do not include names, phone numbers, email addresses, message bodies, or other
direct identifiers. `subject_ref` must be a dataset-scoped pseudonymous key.

| Field | Required | Meaning |
| --- | --- | --- |
| `annotation_schema_version` | yes | Version of this record format. |
| `dataset_version` | yes | Immutable dataset version or review-batch identifier. |
| `subject_ref` | yes | Pseudonymous customer key, stable only within the dataset. |
| `prediction_at` | yes | The instant the prediction would have been made. |
| `observation_start` | yes | Exactly 30 days before `prediction_at`. |
| `feature_snapshot_sha256` | yes | Hash of the frozen, as-of-safe feature snapshot. |
| `evidence_refs` | yes | IDs and timestamps for the approved source records supporting review. |
| `label_definition_id` | no | Approved, versioned label definition; empty while definition is pending. |
| `label` | no | `low`, `medium`, or `high`; null until a reviewer can assign it under the approved definition. |
| `label_observed_at` | no | Timestamp of the qualifying outcome, within the definition's prediction horizon. |
| `annotation_status` | yes | `pending_review`, `approved`, `rejected`, or `deferred`. |
| `reason_code` | yes | Controlled reason, such as `insufficient_evidence`, `ambiguous_outcome`, or `definition_pending`. |
| `reviewer_ref` | no | Pseudonymous reviewer identifier. |
| `reviewed_at` | no | UTC review timestamp. |
| `adjudication_ref` | no | Pseudonymous second-review/adjudication reference when required. |

`deferred` is an annotation workflow state, not a class label or an
`ml_example_labels.status`. Deferred candidates must not enter training or
evaluation. Persist them as excluded dataset members with a reason code until
the definition and evidence are reviewed.

## Review rules

1. Freeze features to the interval `[prediction_at - 30 days, prediction_at)`.
   Exclude records recorded after `prediction_at`, even if their event time is
   earlier.
2. Use only approved provenance sources and trusted attendance events. Record
   source event IDs and event/recorded timestamps in `evidence_refs`; never
   copy message content into the annotation file.
3. Do not use the current rule-based recommendation, a prior recommendation
   priority, or model output to choose or justify a ground-truth label.
4. Assign a class only by applying the approved label definition. If it is
   missing, evidence is insufficient, or the outcome is ambiguous, set
   `label: null`, `annotation_status: "deferred"`, and the appropriate reason.
5. Require an independent second review for approved labels. Preserve both
   reviewer references and the adjudication record; do not overwrite a
   disagreement silently.
6. Validate the observation window, prediction horizon, source provenance,
   subject/time split, and feature snapshot hash before accepting a record.
   Exclude any candidate whose future information or customer identity crosses
   a split boundary.

## Readiness gate

Before collecting approved labels, record the signed-off label definition and
its version, target outcome, 30-day observation window, prediction horizon,
class criteria, evidence allowlist, reviewer roles, and adjudication procedure.
Until that gate is met, annotation records remain pending or deferred and no
training/evaluation dataset is declared ready.
