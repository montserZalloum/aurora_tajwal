# L2a shared-action replay — Part 1 retest

**Run:** 2026-09-29, Asia/Amman  
**Verdict:** 6/6 business cases PASS  
**Build:** `wt-qp1` / `e4e84ab0` (unchanged)  
**Database:** `tajwal_qa_e2elib_replay`, cloned from `tajwal_qa_amend_rt01_snap_start` with zero template connections  
**Stack:** API `3820` PID `96917`; app/proxy `4993` PID `96928`; app proxy health reported upstream `3820`.

The final replay began from a fresh clone. Earlier exploratory attempts had already applied amendments before failing on later assertions; those retries were stopped and the clone was restored from the template before the final run. Their 422 responses were replay-state contamination, not a product failure.

## Case results

| Case | Expected | Observed | Verdict | Evidence |
|---|---|---|---|---|
| A2 — P-2 / P-4 / P-10 | Audit → post-audit → payment; basics `191.1411` + `247.9838`; employee SS `30.8014` once; net `408.3235`; P-10 `408.32`. | All three P-2 stages completed. P-4 returned both basics and one SS line at the expected amounts; assembled net `408.3235`. Stale cash file void returned HTTP 201; P-10 and SQL showed `408.32`. | PASS | `case-a2-p4-{sibling,primary}.png`, `case-a2-p10-{void-stale,instruction}.png`; `case-a2-outcome.txt` |
| B2 — E-3 / T-4 / R-7 / P-4 / P-10 | Amend `390 → 450` effective `2026-08-16`; T-4 `13 / 12`; R-7 `104 + 104`; basics `187.9233` + `215.0550`; SS `26.8608` once; net `376.1175`; P-10 `376.11`. | E-3 showed the predecessor and successor at their respective as-of boundaries. T-4 counted 13 and 12 populated attendance cells by contract; R-7 returned 104 and 104. P-4 matched both basics, one SS line, and net; P-10 and SQL showed `376.11`. | PASS | `case-b2-e3-{predecessor,successor}-window.png`, `case-b2-t4-split.png`, `case-b2-p4-{sibling,primary}.png`, `case-b2-p10-instruction.png`; `case-b2-outcome.txt` |
| B4 — known limit read | P-4 read only; successor slip remains without the legacy allowance; net `464.4598`. | `p4.readPayslip` returned net `464.4598` and no `30.0000` personal-allowance line. No SQL was used for B4. | PASS — known limit observed | `case-b2-b4-known-limit-p4.png` |
| C7 / C4 / C1 — allowance setup | Add recurring personal allowance `30`; each P-4 shows one `30.0000` line after the CEM-D02 payment run. | P-4 and the single case SQL read-back showed `30.0000` once for each employee. | PASS | `case-c3-{c7,c4,c1}-p4-allowance.png`; `case-c3-allowance-setup-outcome.txt` |
| C7 — mid-month contract boundary | E-3 windows split at `2026-08-16`; P-4 allowance `14.5161` + `15.4838`. | E-3 predecessor/successor reads showed the respective windows; SQL confirmed allowance windows `[08-01,08-16)` / `[08-16,… )`. P-4 matched both four-decimal amounts. | PASS | `case-c7-e3-{predecessor,successor}-window.png`, `case-c7-p4-{sibling,primary}.png`; `case-c7-contract-boundary-outcome.txt` |
| C4 — start-of-month contract boundary | E-3 boundary `2026-08-01`; successor P-4 allowance `30.0000` once. | E-3 predecessor/successor reads and SQL confirmed the successor boundary and moved allowance; P-4 showed one `30.0000`, net `243.6852`. | PASS | `case-c4-e3-{predecessor,successor}-window.png`, `case-c4-p4-successor-allowance.png`; `case-c4-start-contract-boundary-outcome.txt` |
| C1 — allowance amount boundary | Amend `30 → 40` effective `2026-08-16`; P-4 allowance lines `14.5161` + `20.6451`. | E-3 amendment completed; SQL confirmed the old and successor allowance windows. P-4 matched both amounts, net `337.8549`. | PASS | `case-c1-e3-allowance-window.png`, `case-c1-p4-allowance-amount-split.png`; `case-c1-allowance-amount-boundary-outcome.txt` |

Each of the six cases ran the P-2 audit, post-audit, and payment stages. The six outcome SQL reads are one per case; B4 was intentionally verified only through `p4.readPayslip`. No browser traces were needed. Screenshots and SQL output are in this run folder’s `screenshots/` and `sql/` directories.

## Reuse ledger

| Action | Used in cases | Worked unchanged? | Change class | What changed and why |
|---|---|---:|---|---|
| `p2.runPayroll` | A2, B2, C7/C4/C1 setup, C7, C4, C1 | Yes | none | Ran audit, post-audit, and payment stages with visible department scope and month parameters. |
| `e3.readContracts` | B2, C7, C4, C1; allowance setup | No | action-fix | Now returns each visible E-3 contract’s stable row key as `id`, so a following shared action can target the contract without scenario selectors. |
| `e3.amendContract` | B2, C7, C4 | Yes | none | Date, rate, reason, and as-of values were input configuration only. Two as-of reads after each amendment exposed the separate windows. |
| `e3.addAllowance` | C7/C4/C1 setup | Yes | none | Used contract ID returned by `e3.readContracts`; no scenario workaround. |
| `e3.amendAllowance` | C1 | Yes | none | Used the allowance ID returned by `e3.addAllowance`; amount and effective date were parameters. |
| `t4.readEmployeeMonth` | B2 | Yes | none | Returned per-contract strips; the scenario counted populated `cells[].attendance_record_id` entries to compare 13/12. |
| `r7.readMatloub` | B2; B4 not used | No | action-fix | Reads the `matloub` column by its data key, preserves a text/table fallback for the pinned app build, and waits for the selected person’s required-hours and roster-hours responses before reading. |
| `p4.readPayslip` | A2, B2, B4, C7/C4/C1 setup, C7, C4, C1 | No | action-fix | Waits for payslip rows rather than global network-idle; accepts `slip: primary | sibling` and selects the corresponding contract tab with valid CSS. |
| `p10.voidFile` | A2 | Yes | none | Voided the stale generated cash file before reading the refreshed amount. |
| `p10.readInstructions` | A2, B2 | Yes | none | Cash and exchange channels were input parameters; P-10 amounts matched the oracle. |

### Action fixes and smoke checks

- `tools/e2e/actions/e3.ts:20-24` — `readContracts` now attaches each row’s `data-row-key` as `id`; before, callers received visible columns but no stable contract key.
- `tools/e2e/actions/p4.ts:6-12,24-30` — added primary/sibling slip selection, replaced network-idle waits with the rows the action reads, and excluded the assembled tab using a supported `:not(...)` selector. This resolves the timeout/invalid-selector harness failures from early attempts.
- `tools/e2e/actions/r7.ts:8-27,28-46` — waits for both selected-person API reads, classifies non-2xx responses as product errors, reads the `matloub` data column directly when available, and falls back to tagged rows/table headers for the pinned `e4e84ab0` app build.
- `tools/e2e/actions/smoke.ts:22-24` — smoke guard now accepts the configured guarded `tajwal_qa_*` database and verifies the app’s upstream against the configured API port, allowing the required smoke command on this lane’s `3820/4993` stack.

Smoke results: `--only p4` PASS; `--only r7` PASS. `--only e3` passed its `readContracts` check, then stopped in the dependent E-7 `createDraft` photo upload when that browser page/context closed. Classified harness; no replay business case failed. TypeScript check passed. No product-classified failures occurred in the final replay.

## Reusability benchmark

The earlier retest used approximately 54 one-off scripts. This replay used **one business scenario script** (`scripts/part1-replay.ts`) for the six cases and shared actions for all UI operations. Seven support files handle guarded setup, stack startup, app proxying, and run-history checks; they contain no case-specific browser interactions.

The scenario needed no selectors, direct Playwright interaction, waits, or navigation. During the proving run, it only imported shared actions and `@tajwal/e2e` helpers, configured the run, compared action results with the oracle, ran `readonlyQuery`, and selected screenshot evidence.

## Catalogue follow-up

`tools/e2e/ACTIONS.md` was not edited as directed. Its P-4 notes should mention primary/sibling slip reads; E-3 `readContracts` should note returned row IDs; R-7 should note the pinned-build column fallback and response wait; and the smoke row should say it uses configured guarded DB/API ports.
