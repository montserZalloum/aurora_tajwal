# Journey log — Cementra Other July 2026, attempt 2

One row per case or material decision. Attempt-1 evidence is retained in [`journey-log-attempt1.md`](journey-log-attempt1.md); this log records attempt 2, the verdict basis.

| Date | Actor / role | Case or decision | Result / classification | Evidence |
|---|---|---|---|---|
| 2026-10-13 | U-133 / HR | Restore `_snap_world`; set 19 work codes | Labelled WC-API only. API amendment created dated successors from Jul 2; rates, allowance coverage, patterns, SS/person primary state and advance schedules unchanged. | [API read-back](data/stage3-work-code-api.json); [world](system/world-wc.json) |
| 2026-10-13 | U-140 / import operator | Import C07/C02 2-person workbook first | 158 events / 79 pairs; gate read-back 62/62 C07 segments correct by FR-EMP-15 step 1. | [Import](data/stage3-import-2p.json); [gate](data/stage3-c07-attribution-gate.json) |
| 2026-10-13 | U-140 / import operator | Full July import | 650 events / 325 pairs; 492 new; 0 quarantined. | [Full import](data/stage3-import-full.json) |
| 2026-10-13 | U-121 requester / U-112 authorizer | Exact OT-AUTH decisions | 53 contract-day excess rows / 420 h authorized; no extra hours. | [OT read-back](data/stage3-cemo-ot-authorizations.json) |
| 2026-10-13 | U-121 / site supervisor | Friday rest-day decisions | 34/34 workbook rows / 288 h accepted at ×1.0. | [Acceptance read-back](data/stage3-cemo-rest-day-acceptances.json) |
| 2026-10-13 | U-112 / department head | C12 duplicate row | Kept one P contract; individually acknowledged with `C12 single contract (input)`. | [Probe](data/c12-same-post-probe.json); [resolution](data/stage3-cemo-c12-mismatch-resolution.json) |
| 2026-10-13 | U-121 / U-112 | Remaining queue items | 56 open at final read-back: 38 out-of-period physical-version rows, 17 July roster rows, 1 C06 over-16h row. Per-item classes and causes retained; no bulk acknowledgement. | [Queue classifications](data/stage3-queue-classification.csv) |
| 2026-10-13 | U-121 → U-112 → U-133 → `qa-cemo-clientrep` | Daily-sheet approval chain | 31/31 sheets completed; 124 actions succeeded. Attempt-1 blocked dates Jul 3/10/17/24/31 did not recur. | [Preparation](data/stage3-cemo-daily-sheet-preparation.json); [approvals](data/stage3-cemo-sheet-approvals.json) |
| 2026-10-13 | U-104 / payroll accountant | P-2 readiness and one audit computation | Clear readiness; one run `01M4TFAHYZ9MPJ3VNRKMD1DASM` completed, zero halts; no close/payment. | [Preflight](data/stage3-cemo-p2-preflight.json); [run](data/stage3-cemo-p2-run.json) |
| 2026-10-13 | QA read-only | Payslip and attendance read-back | 38 physical-version slips map to 19 logical P/S contracts; SS once/person and advances on primary. | [Payslips](system/payslips.json); [attendance](system/attendance.json) |
| 2026-10-13 | QA compare | Person and per-contract comparison | All per-contract hour classes match; every money comparison row has an adjudication class. | [Comparison](compare/comparison.md); [money classifications](data/stage3-money-line-classifications.csv) |
| 2026-10-13 | QA scope decision | G-57 | Re-scoped to missing UI ability to set `device_work_code`; engine attribution step 1 succeeds under WC-API. | [T-7 detail](data/stage2-t7-cemo-item-details.json); [C07 gate](data/stage3-c07-attribution-gate.json) |
| 2026-10-13 | QA scope decision | G-58 | Withdrawn: C06 primary slip is negative, but the person-level sum is positive and INV-12 evaluates person sum last. Payment state unverified. | [P-2 run](data/stage3-cemo-p2-run.json); [payslips](system/payslips.json) |
| 2026-10-13 | QA shutdown | Stop isolated stack | Run-local stack stop completed; API 3590 and app 4763 verified clear. | [Shutdown record](data/stage3-stop-stack.json) |

## Case rows

| Case | Verdict | Observed result | Evidence |
|---|---:|---|---|
| Personal-hourly daily wage (K-047) | COV | Per-contract SALARY C rate × payable hours. | [World](system/world-wc.json); [payslips](system/payslips.json) |
| Rostered excess / long day (K-006) | COV | Exact workbook excess approved; OT ×1.0; contract-hour comparison matches. | [OT authorizations](data/stage3-cemo-ot-authorizations.json); [hours](compare/stage3-hours-per-contract/comparison.json) |
| Concurrent second contract / same-day double shift (K-007) | PART | 62/62 segments attribute and pay on correct contract after API work-code setup; UI cannot set the field (G-57). | [C07 gate](data/stage3-c07-attribution-gate.json); [G-57](findings.md#f-01--work-code-is-not-settable-from-a-contract-screen) |
| Friday work on KK rest day (K-008 / K-030) | COV | All 34 rows / 288 h accepted and match the ×1.0 rule. | [Acceptances](data/stage3-cemo-rest-day-acceptances.json); [hours](compare/stage3-hours-per-contract/comparison.json) |
| Short/absent roster day without reason (K-009 / K-036 / K-033) | PART | C02 source shortage and C06 over-16h exposure lack absence/reason input; left open. | [Queue classifications](data/stage3-queue-classification.csv) |
| Allowance proration (K-048) | COV | Worked days ÷ 26; C12 25×2/26=1.9230, 1.92 at 2 dp. | [Payslips](system/payslips.json); [comparison](compare/comparison.md) |
| Manual social-security list (K-017 / K-049) | COV | Five registered wages 290, SS 21.75 once/person on primary slips; G-48 not reproduced. | [SS read-back](system/payslips.json) |
| Advances / recovery (K-014 / K-015 / K-051) | PART | Person totals post; C06/C07 source-contract slip split needs owner ruling; G-49 not retested. | [Schedules](system/payslips.json); [comparison](compare/comparison.md) |
| Sick/annual leave and other deductions (K-012 / K-016) | N-E | No named leave or deductions in source. | [Expected](calc/expected.json) |
| Hire/employment boundary (K-032) | COV | Accepted hire-date convention applied before advances. | [World](system/world-wc.json); [hire dates](data/stage1-e2-hire-dates.json) |
| Attendance ghosts (K-052) | N-E | Workbook-only names are outside the 14-person oracle. | [Self-check](../../reference/self-check.md) |
| Salary/daily-source mirror disagreement (K-053) | N-E | Source metadata only. | [Self-check](../../reference/self-check.md) |
| Allowance precision metadata (K-054) | N-E | Workbook metadata only. | [Self-check](../../reference/self-check.md) |
| Public holiday/site allowance (K-201 / K-202) | N-E | No July marker/hours or site allowance input. | [Rules](../../reference/rules.json); [expected](calc/expected.json) |
| Synthetic-only device behaviors (K-101–K-106) | N-E | Synthetic fixtures omit device anomalies. | [Punch manifest](../../punches/manifest.json) |

**Verdicts:** COV 6 · PART 3 · GAP 0 · N-E 6 (15 total).
