# Run 03 targeted retest database clones

Both targets were created through the retest guard's exact target/template mapping and were not reseeded:

| Target | Template | Migration rows after migration | Highest migration |
|---|---|---:|---|
| `tajwal_qa_e2e_r03rt_closed` | `tajwal_qa_e2e_r03` (July closed) | 150 | `1111_proposed_period_timesheet_code` |
| `tajwal_qa_e2e_r03rt_open` | `tajwal_qa_e2e_r03_snap_ac1b` (AC-1 v2, July open) | 150 | `1111_proposed_period_timesheet_code` |

The 12 migrations added since `d2ee4f27d770e75661488abf9cb2f115d2f2d09a` were applied to each clone: `1030_dry_run_jobs`, `1050_travel_time_formula_comment`, `1060_rule_template_retirement`, `1061_flip_preview_cleanup`, `1080_overtime_active_overlap`, `1090_generated_pattern_last_generated_at`, `1100_classification_freshness_vocabulary`, `1101_classifier_version`, `1102_version_aware_classification_coverage`, `1103_classification_request_sources`, `1110_proposed_period_write_guards`, and `1111_proposed_period_timesheet_code`.

Read-back command used `schema_migration` under the database guard. Both cloned DBs remain available as test evidence databases; the Run 03 base DB and its named snapshots were not changed by retest scripts.
