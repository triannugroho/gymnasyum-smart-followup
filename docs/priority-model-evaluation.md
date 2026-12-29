# Priority Classification Evaluation

## Current status

The production endpoint is intentionally deferred. The feature extractor
returns evidence from a bounded 30-day observation window, but no approved
label definition, approved ground-truth dataset, trained model, or held-out
test-set result is currently available. The API therefore returns
`status: "deferred"`, `priority: null`, and explicit blockers. Do not show
`Low`, `Medium`, or `High` as a model prediction until the release gate below
is met.

The existing rule-based recommendation priority is an operational heuristic,
not an approved business label or ground truth. The synthetic research
pipeline may compare a model against both this deterministic operational-rule
baseline and a majority-class baseline; those synthetic comparisons are only
pipeline smoke tests.

## Evaluation approach

The repeatable research-only demonstration pipeline is run from the repository
root:

```powershell
node backend/scripts/priority-ml-research.js --demo
```

It produces a synthetic 60/30/30 chronological train/validation/test dataset,
a deterministic Gini decision-tree artifact, manifest, and test evaluation
under the git-ignored `backend/artifacts/priority-research/` directory. Each
synthetic subject belongs to one split. The generated labels are copies of
the deterministic operational rule, not reviewed outcomes. The manifest
therefore reports database lineage as `not_recorded`; the script does not
write approved records to `ml_label_definitions`, `ml_dataset_versions`, or
`ml_runs`.

The no-dependency Node.js evaluator can read the generated evaluation input:

```powershell
node backend/scripts/evaluate-priority-model.js --input backend/artifacts/priority-research/evaluation-input.jsonl --model-version priority-proxy-tree-v1
```

The JSONL input contains one record per approved example and supports only
these fields:

| Field | Requirement |
|---|---|
| `schema_version` | `priority-evaluation-v1` |
| `dataset_version` | Immutable approved dataset version |
| `label_definition_id` | Approved, versioned class semantics |
| `subject_ref` | `subj_<16-64 hex chars>` pseudonym or `synthetic_<key>`; no direct identifier |
| `split` | `train`, `validation`, or `test` |
| `label` | Approved `low`, `medium`, or `high` ground truth |
| `label_source` | Exactly `ground_truth`; rule-generated/proxy labels are rejected |
| `label_status`, `label_definition_status` | Both `approved` |
| `observation_window_days` | Exactly 30 |
| `prediction_horizon_days` | Positive approved outcome horizon |
| `prediction_at`, `feature_as_of_at`, `label_observed_at`, `dataset_cutoff_at` | ISO timestamps; evaluator checks feature window and outcome horizon |
| `model_prediction` | Required for test rows; `low`, `medium`, or `high` |

Unknown fields are rejected to reduce the chance of including names, phone
numbers, email, message text, or other identifying data. A subject may not
cross splits, split prediction timestamps must be chronological, and baseline
prediction is derived from train labels only. The evaluator reports the
test-set class supports, accuracy, per-class precision/recall/F1, macro-F1,
and confusion matrices for both the model and a majority-class baseline.
Classes are ordered `low`, `medium`, `high`; a baseline tie resolves to the
first class in that fixed order. The validation split is not used to select
the test baseline.

For approved ground-truth data, the evaluator compares the supplied model
predictions to a train-only majority-class baseline. For `rule_generated`
research rows it additionally reports the supplied deterministic-rule
baseline and marks the result `research_only`. This tool evaluates predictions
supplied in the test records; it does not train a model, produce predictions,
certify label validity, or replace the dataset audit. Run the existing
`PriorityDatasetIntegrity.auditPriorityDataset` process before evaluation and
preserve its approved evidence, split, and leakage report with the result.
Store the immutable model artifact/version, evaluator version, dataset
manifest hash, label definition, cutoff, class supports, and full JSON result
as a reviewable evaluation artifact. Never include the raw dataset or
customer-level rows in a release report.

For evaluator smoke testing only:

```powershell
node scripts/evaluate-priority-model.js --demo
```

The command emits explicitly marked synthetic data and is **not** a model
evaluation, product evidence, or reason to enable predictions.

The current demonstration fixture (4 synthetic train examples, 3 synthetic
test examples; one example per class in test) illustrates the report shape:

| Synthetic-only metric | Majority baseline | Example model |
|---|---:|---:|
| Test accuracy | 0.333 | 0.667 |
| Test macro-F1 | 0.167 | 0.556 |

These values are produced by the built-in illustrative predictions, not by a
trained Gymnasyum model. The sample is too small for inference or release
decisions and must never be cited as measured product performance.

## Release gate and comparison

Before any real test-set score is accepted:

1. Product and operations approve versioned definitions for the three classes,
   prediction horizon, observation window, outcomes, and escalation policy.
2. Privacy/data owners approve the source allowlist, pseudonymization, retention,
   consent/legal basis, and synthetic-vs-real data separation.
3. Independent reviewers adjudicate ground truth; exclude ambiguous or
   insufficient evidence instead of forcing a class.
4. Freeze a customer-disjoint, chronological train/validation/test split.
   The test set remains untouched during feature, threshold, and model choice.
5. Compare model and majority-class baseline on the exact same approved test
   examples. Report class support and confusion matrix; define minimum
   per-class recall/precision and operational review requirements before
   considering deployment.
6. Approve an error analysis and monitoring/rollback plan. Until then keep
   production inference deferred.

The research artifact may be loaded by the priority endpoint as
`shadowInference`. The live response remains `status: "deferred"` and
`priority: null`; shadow output does not update recommendation priority, draft
text, contact decisions, or location scope.

No production model metrics are reported in this repository because approved
training/test labels and model predictions are not present. Synthetic
evaluation numbers must not be reported as measured Gymnasyum performance.

The synthetic `priority-proxy-v1` target mirrors deterministic rules using
membership expiry, last-visit recency, 30-day visit count, and reminder
no-response. Its observation window and label horizon are each 30 days. The
demonstration creates 120 examples (60 train, 30 validation, 30 test) with
disjoint subjects and chronological splits, then fits a deterministic Gini
decision tree. These choices exercise the pipeline only; the rule labels are
not approved outcomes.

The shadow feature extractor remains location- and consent-scoped: it requires
an active customer and membership, contact permission, an assigned location,
and bounded historical data. No shadow inference bypasses those checks.
