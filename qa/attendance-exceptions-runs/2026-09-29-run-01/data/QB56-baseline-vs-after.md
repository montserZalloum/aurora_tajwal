# QB56 baseline versus after-correction July P-4

Baseline: isolated `tajwal_qa_att_r01_b_baseline` cloned from `_after_import`, P-2 audit through the UI before attendance decisions. After: main QP-1 stack P-4 lines after decisions. The broader P-2 runs halt on seeded SS/negative-net rows, but these cohort slips are visible. Tax is observed, not independently asserted.

| Alias | Planned correction | Expected line delta | Observed line delta | Tax delta observed | Net display before → after | Verdict |
|---|---|---|---|---:|---|---|
| QP1-E01 | T-8 +1.0 h unpaid OT | basic 0.00 h / JOD 0.0; OT 1.00 h / premium JOD 0.0; rest 0.00 h / JOD 0.0 | basic 0.00 h / JOD 0.0; OT 1.00 h / premium JOD 0.0; rest 0.00 h / JOD 0.0 | JOD 0.0000 | صافي الشخص (المُجمَّع) 705.1250 → صافي الشخص (المُجمَّع) 705.1250 | PASS |
| QP1-E02 | T-1 +12.0 h basic | basic 12.00 h / JOD 59.4118; OT 0.00 h / premium JOD 0.0; rest 0.00 h / JOD 0.0 | basic 12.00 h / JOD 59.4118; OT 0.00 h / premium JOD 0.0; rest 0.00 h / JOD 0.0 | JOD 2.9706 | صافي الشخص (المُجمَّع) 838.9400 → صافي الشخص (المُجمَّع) 895.3812 | PASS |
| QP1-E03 | T-2 +48.5 h rest; A-17 +6.25 h authorized OT | basic 0.00 h / JOD 0.0; OT 0.00 h / premium JOD 64.6902; rest 48.50 h / JOD 602.3959 | basic 0.00 h / JOD 0.0; OT 0.00 h / premium JOD 64.6902; rest 48.50 h / JOD 602.3959 | JOD 92.7395 | صافي الشخص (المُجمَّع) 1,237.9016 → صافي الشخص (المُجمَّع) 1,812.2482 | PASS |
| QP1-E04 | No correction | basic 0.00 h / JOD 0.0; OT 0.00 h / premium JOD 0.0; rest 0.00 h / JOD 0.0 | basic 0.00 h / JOD 0.0; OT 0.00 h / premium JOD 0.0; rest 0.00 h / JOD 0.0 | JOD 0.0000 | صافي الشخص (المُجمَّع) 1,003.0782 → صافي الشخص (المُجمَّع) 1,003.0782 | PASS |

Expected hours come from the source-derived July day oracle with the assigned R-5 pattern days. Basic is min(payable, roster) per day; overtime is the remainder. The authorized OT and rest premiums use A-10 ×1.25/×1.50. Phase-5 spec §2.3 truncates each exact formula line at four decimals. The baseline E02 basic line is JOD 923.3578 and the after line is JOD 982.7696, a JOD 59.4118 difference after line-level truncation. E03 premium increases are JOD 64.6902 and JOD 602.3959. Tax changes are reported as UI observations only.

Evidence: `QB56-baseline-ui.json`, `QB30-P4-slips.json`, `QB50-assigned-roster-oracle.json`, and the baseline/post P-4 screenshots.
