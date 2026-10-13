# CEMO-UI delta 2 — Cementra Other July 2026

**Verdict:** PARTIAL. The payroll world reached one completed July P-2 audit run. Contract rates, OT ×1.0, accepted Friday work, SS, allowances and advances were read back. Same-day contract segmentation is not coverable through the available T-7 person-day action, 22 contract-Friday rows remained unaccepted, and one computed slip violated the negative-net preflight policy. No close or payment was performed.

## Run facts

- Worktree/branch: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cemo`, `qa/coverage-2026-07-cementra-other`.
- Database: `tajwal_qa_cemo_202607`, started from the retained `_snap_world` state; API `3590`, app `4763`; expected DB verified before UI actions; stack stopped after `_snap_computed`.
- Imports: 2-person file first, 158 events / 79 pairs (C07 + C02); full file 650 source events, 492 new events, 0 quarantined. The full read-back has 650 unique events / 325 pairs.
- Checkpoints: `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`; no import or UI activity after compute.
- Dataset: 14 people, 19 contracts (C12 one contract under the accepted source ruling), one payroll-only site/department.

## Case verdicts

| Case | K-id | Verdict | Result / evidence |
|---|---|---:|---|
| Personal-hourly daily wage | K-047 (proposed) | COV | Per-contract personal rates × hours match the written-rule line basis; [rules](data/stage1-site-rules.json), [payslips](system/payslips.json). |
| Rostered excess / long day | K-006 | COV | 53 exact OT authorizations / 420 h; OT ×1.0 matches the written-rule oracle; [authorizations](data/stage2-cemo-ot-authorizations.json), [comparison](compare/comparison-attempt1.md). |
| Concurrent second contract / same-day double shift | K-007 | GAP | C07 evening segment landed on P at 2.25 instead of S at 1.25; the person-day path cannot split; [gate](data/stage2-c07-attribution-gate.json). |
| Friday work on KK rest day | K-008 / K-030 | PART | 12/34 contract-days, 112/288 h accepted; 22 rows / 176 h blocked by same-day attribution; [dispositions](data/stage2-rest-day-dispositions.csv). |
| Short or absent roster day without reason | K-009 / K-036 / K-033 | PART | C06 2 h and C12 4 h observed as worked time; C02 152 h vs 208 h roster has no source absence reasons; no leave inferred; [queue dispositions](data/stage2-queue-dispositions.csv). |
| Allowance proration | K-048 (proposed) | COV | Positive-basic worked-day counts match; Friday-only dates do not count; amounts use `days ÷ 26`; four-decimal line precision is documented in [comparison](compare/comparison-attempt1.md). |
| Manual social-security list | K-017 / K-049 (proposed) | COV | Five enrolled once per person at wage 290, 21.75 employee share on primary slip; G-48 not reproduced; [payslips](system/payslips.json). |
| Advances / recovery | K-014 / K-015 / K-051 (proposed) | PART | First instalments posted and read back on primary slips; contract split is not specified by ADV and recompute was not exercised; [payslips](system/payslips.json). |
| Sick/annual leave and other deductions | K-012 / K-016 | N-E | No named leave or deduction records in this source. |
| Hire/employment boundary | K-032 | COV | Hire-date convention saved before advances; all contract starts 2026-07-01; [world](system/world.json). |
| Attendance ghosts | K-052 (proposed) | N-E | Workbook-only unmatched names excluded from the person oracle. |
| Salary/daily-source mirror disagreement | K-053 (proposed) | N-E | Source metadata discrepancy only. |
| Allowance precision metadata | K-054 (proposed) | N-E | Workbook-only metadata discrepancy. |
| Public holiday/site allowance | K-201 / K-202 | N-E | No July holiday marker/hours or site allowance input. |
| Synthetic-only device behaviors | K-101–K-106 | N-E | The generated pairs exclude device anomaly coverage. |

**Recount:** COV 5 · PART 3 · GAP 1 · N-E 6 = 15 cases. The authoritative rows and evidence paths are in [coverage-matrix-attempt1.csv](coverage-matrix-attempt1.csv).

## C07 contract attribution

On Jul 3, 08:00–16:00 correctly belongs to C07:P (2.25 JOD/h), while 16:00–00:00 belongs to C07:S (1.25 JOD/h). The inspected item text says `إسناد العقد ينشئ الحضور` and tells the user to select a contract “for this day.” The attempted `إسناد وإنشاء الحضور` route succeeded (HTTP 201) but selected P for the full day; both pair rows persisted to P. The P attendance record contains 16 device hours, 0 payable seconds and out-of-roster=true. No alternate split path was offered. Full-month read-back: 62 segments, 53 correctly attributed, 1 misattributed and 8 unattributed. See [gate](data/stage2-c07-attribution-gate.json) and [full-import segment read-back](data/stage2-c07-full-import-segments.json).

## Imports, queues and sheets

- Initial 103-item queue: 53 `unauthorised_overtime`, 16 `attribution_ambiguous`, 33 `roster_mismatch`, 1 `over_16h_person_day`.
- OT: all 53 positive contract-day excesses (420 h) individually authorized by U-112 on U-121 requests with the QA fixture and OT-AUTH reason.
- Attribution: 6 unique-source contract items assigned (C03:S four Fridays, C06:S two Fridays); 10 multi-contract items remain open. The remaining queue is itemized by ID, alias, contract/date, class and read-back in [stage2-queue-dispositions.csv](data/stage2-queue-dispositions.csv).
- Roster mismatches: 12 stale July counters (existing G-23), C02's genuine 152/208 h source gap, the individually acknowledged C12 one-contract input, and 19 September setup items. No bulk acknowledgement.
- C06 Jul 1's 18 h total (2 h P + 16 h S) was read as a source-input `over_16h_person_day` item and left open.
- Friday acceptance: 12 of 34 contract-Friday rows (112 of 288 h) accepted by U-121; the remaining 22 rows (176 h) are itemized and blocked because the current person-day workflow cannot split contracts or the Jul 3 C07 16-hour record does not match either 8-hour source row.
- Daily sheets: 31 July sheets prepared through T-2; 26 passed readiness and were approved by U-121 → U-112 → U-133 → client representative, each owning role. Five Friday sheets remained open due attribution/rest-day readiness blockers. See [preparation](data/stage2-cemo-daily-sheet-preparation.json) and [approvals](data/stage2-cemo-sheet-approvals.json).

## P-2, payslips and comparisons

P-2 readiness for the single cell `سمنترا — الأقسام الأخرى / الراجحي-اقسام` was clear. U-104 called P-2 once, for July audit; run sequence 1 completed with 19 contract slips for 14 people, zero halts. No close/payment action. System emits **one payslip per contract**. SS is assessed once per person and appears on the primary contract slip; advances also land on the primary slip. [Readiness](data/stage2-cemo-p2-preflight.json), [run](data/stage2-cemo-p2-run.json), [system payslips](system/payslips.json), [attendance/classification](system/attendance.json).

The important product result is C06:P net **−34.50 JOD** on a computed slip, despite the preflight policy that says negative net should be withheld. This is proposed G-58; details and read-only DB evidence are in [findings](findings-attempt1.md).

`compare_payslips.py` per-contract summary: 236/304 workbook matches, 68 differences; per-person aggregation: 172/224 matches, 52 differences. `compare_hours.py` per-contract: all basic/OT/holiday cells match the written-rule oracle; 22 rest-day cells differ from the rule due K-007 attribution. Row-level adjudications for all money/hour comparison cells are linked in [comparison.md](compare/comparison-attempt1.md), with exact contract/line amounts, allowance days, SS, advances and G-48/G-49.

## Shared actions and smokes

Delta 2 added no new action. Reused shared `t7.assignAttributionCandidate` and existing import, queue, sheet, P-2 and read-back actions. The action/library changes carried from delta 1 are: `tools/e2e/actions/t7.ts` (`assignAttributionCandidate`), `tools/e2e/actions/smoke.ts` (single-token branch), new `tools/e2e/actions/smoke-t7-attribution-assignment.ts`, and `tools/e2e/ACTIONS.md` catalogue row. Smoke: `pnpm -C tools/e2e actions:smoke -- --only t7-attribution-assignment` — PASS 1/1. No app `data-testid` was added and no shared comparator/tool file was changed.

## Existing and proposed gaps

Existing references: G-23 (stale queue counters observed), G-48 (not reproduced), G-49 (recompute not tested), G-54 (not implicated). Proposed only: G-57 for same-day person-level assignment that cannot split concurrent contracts; G-58 for a completed computed slip with negative net despite the P-2 withholding policy. `GAPS.md` was not edited.

## Databases and shutdown

Created and retained: `tajwal_qa_cemo_202607`, `tajwal_qa_cemo_202607_snap_p0`, `tajwal_qa_cemo_202607_snap_world`, `tajwal_qa_cemo_202607_snap_imported`, `tajwal_qa_cemo_202607_snap_sheets_approved`, `tajwal_qa_cemo_202607_snap_computed`. Disposable clones created and dropped by exact name: `tajwal_qa_cemo_202607_snap_smoke_actions`, `tajwal_qa_cemo_202607_snap_smoke_e4_manual`. Delta 2 created no clone DB. No other DB was opened, seeded or dropped. Stack stop command: `bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/stop-stack.sh tajwal_qa_cemo_202607`.

Lane metrics: [stage2-lane-metrics.json](data/stage2-lane-metrics.json). The lane event file was readable; its relay `result.json` was unavailable, so model and wall time are marked unavailable.
