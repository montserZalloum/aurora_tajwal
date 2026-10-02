# QP-1 Part 1 — E2E-R02-020 / E2E-R02-021 UI retest

**Build:** `e4e84ab0` · **Period:** August 2026 · **Primary verdicts:** E2E-R02-020 **PASS**; E2E-R02-021 **PASS** for the exercised allowance paths.

The retest used Playwright against the real UI. The new P-2 payments and P-4 slips matched independently calculated values. A separate P-4 allowance trace defect was filed as [QP1-001](../issues/QP1-001-p4-allowance-line-shows-salary-trace.md); it does not change the monetary verdicts. September allowance payment and leave movement are **UNVERIFIED** for the reasons below.

## Environment and data safety

- Source `tajwal_qa_e2e_r02_retest2` had no other connections at clone time and was not written. The only working DB was `tajwal_qa_amend_rt01`; all stack processes passed the DB guard.
- Build `e4e84ab0` and source cohort build `450a4504` have identical migration lists: **123/123**. There is no intervening migration. PD-593/PD-594 add no permission; the read-only ACL/matrix comparison matched and no reseed was needed.
- Snapshots: `tajwal_qa_amend_rt01_snap_start` (before UI), `tajwal_qa_amend_rt01_after_ar04`, `tajwal_qa_amend_rt01_after_step2`, and `tajwal_qa_amend_rt01_after_step3`. The final snapshot is after the allowance run and leave read; August remains open.
- API health `200` on `:3600` (PID `78645`); app proxy health `200` on `:4773` (PID `78817`). The brief specified login HTTP `200`; the real UI login returned `201` with authenticated navigation visible. The UI run proceeded after correcting the helper's exact-200 assertion to accept successful 2xx; that status expectation was not met. No page clock was set.
- Evidence uses aliases only. UI screenshots/traces were captured with name/identifier masking; the journey and P-4 JSON were sanitized. Source and product worktree were not modified.

## Baseline read

The initial read used E-3, T-4, R-7, P-2/P-4, P-12, P-10 and read-only SQL. The latest completed August run and its current settlement/instruction/file state were:

| Alias | Contract(s) in the retest scope: rate, dates, status | August T-4 / R-7 baseline | Allowance at baseline |
|---|---|---|---|
| A2 | CEM-D04 monthly `468`, `2021-02-01..2026-08-16`, ended; monthly `520`, `2026-08-16..open`, active primary. | 12 attendance rows Aug 1–13 and 12 Aug 16–31; T-4 displayed `89.30` / `95.90` hours. R-7 required `104 + 104 = 208`. | None. |
| B2 | CEM-D03 monthly `390`, `2016-02-01..open`, active primary. | 25 rows Aug 1–31; T-4 `200.30` hours; R-7 required `208`, roster `216`. | None. |
| B4 | CEM-D03 monthly `520`, `2024-01-01..2026-08-01`, ended; monthly `520`, `2026-08-01..open`, active primary. | Ended predecessor 0 August rows; successor 25 rows Aug 1–31. R-7 required `208`, roster `216`. | Personal `30` remained on the ended predecessor, window `[2026-08-01, open)`. |
| C1 | CEM-D02 monthly `357.76`, `2022-04-01..open`, active primary. | 24 rows Aug 1–30; T-4 `190.70` hours; R-7 required `208`, roster `216`. | None before the E-3 allowance setup below. |
| C4 | CEM-D02 monthly `260`, `2023-03-01..open`, active primary. | 24 rows Aug 1–31; T-4 `184.00` hours; R-7 required `208`, roster `216`. | None before the E-3 allowance setup below. |
| C7 | CEM-D02 monthly `357.76`, `2015-07-01..open`, active primary. | 25 rows Aug 1–31; T-4 `191.60` hours; R-7 required `208`, roster `216`. | None before the E-3 allowance setup below. |

| Alias | Baseline completed run and relevant slip lines | Settlement / instruction / file at baseline |
|---|---|---|
| A2 | Seq 2; one successor slip: basic `247.9838`, employee SS `30.8014`, net `217.1824` | Settled `217.1824`, payable `217.18`; cash instruction `217.18` was in a generated, untransmitted stale file. |
| B2 | Seq 3; one active slip: basic `374.3044`, SS `26.8608`, net `347.4436` | Settled `347.4436`, payable `347.44`; exchange-house instruction incomplete, no file. |
| B4 | Seq 3; allowance `30` remained on the ended predecessor; the current successor slip had basic `500.1209`, SS `35.6611`, net `464.4598` | Wallet instruction `464.45` was in a transmitted file. Settlement/instruction was therefore not refreshed for B4. |
| C1 | Seq 1; basic `328.2425`, overtime `0.4508`, SS `25.9996`, net `302.6937` | Settled `302.6937`, payable `302.69`; bank instruction incomplete, no file. |
| C4 | Seq 1; basic `230.1814`, overtime `0.6552`, SS `17.1514`, net `213.6852` | Settled `213.6852`, payable `213.68`; exchange-house instruction incomplete, no file. |
| C7 | Seq 1; basic `329.3245`, overtime `0.9016`, SS `26.4247`, net `303.8014` | Settled `303.8014`, payable `303.80`; bank instruction incomplete, no file. |

Before the allowance scenarios, U-133 added recurring personal `30` allowances to C7, C4, and C1 through E-3, then U-104 completed CEM-D02 seq 2. P-4 confirmed `30.0000` once for each person before the contract/allowance boundary changes. This is the allowance scenario baseline, separate from the initial baseline above.

## Independent payroll formula

For these monthly contracts the expected basic line is:

`trunc4(rate ÷ (8 nominal hours × 31 calendar days) × (classified basic hours + BR-6a paid-rest hours + holiday-allowance hours))`.

BR-6a paid rest is `(8 × live days − roster hours) × weekly worked/available ratio` for the observed weekly rule. Each money line truncates toward zero to four decimals (INV-6). The formula was checked against A2's old seq 1 before reading the new-build result: `468 ÷ 248 × (183.25 + 368/13 + 8) = 414.3266`. Sources: `phase-5-payroll/spec.md` §§2.3, 2.5; PRD §§5.5.2–5.5.3 and INV-6; DECISIONS.md PD-593. Allowance shares use PD-594: flat personal scopes split by calendar days; per-line values truncate to four decimals.

## E2E-R02-020 — mid-month contract pricing

| Case | Boundary and UI attendance / required hours | Independent expected basic | P-4 observed basic | Deductions, slips, and result |
|---|---|---|---|---|
| **A2 · existing D609 amendment** | `468 → 520`, effective `2026-08-16`. T-4 shows 12 rows dated Aug 1–13 and 12 dated Aug 16–31; displayed attendance hours `89.30` / `95.90`. R-7 shows `104 + 104 = 208` required hours. Payroll classified basic inputs are `87.75` / `95.50` hours. | Predecessor: `468 ÷ 248 × (87.75 + 176/13 + 0) = 191.1411`. Successor: `520 ÷ 248 × (95.50 + 192/13 + 8) = 247.9838`. Sum `439.1249`. | P-2 seq 3: `191.1411` / `247.9838`; both slip traces match the rate/hour formula. | Two slips, one per contract. SS `30.8014` appears once on the successor primary slip; tax and advances `0`. Combined net `408.3235`. **PASS.** |
| **B2 · fresh E-3 amendment** | U-133 amended `390 → 450`, effective `2026-08-16`, with reason. After reload E-3 shows predecessor ending on the boundary and successor active from it for the same employee, site, department, and monthly assignment. T-4 retains 25 rows and `200.30` displayed hours: 13 rows/`103.90` through Aug 15; 12 rows/`96.40` from Aug 16. Required remains `208`; R-7 after amendment is required `104 + 104` and roster `112 + 104 = 216`, matching the pre-amend total. Payroll classified basic inputs are `103.50` / `95.75` hours. | Predecessor: `390 ÷ 248 × (103.50 + 16 × 13/13 + 0) = 187.9233`. Successor: `450 ÷ 248 × (95.75 + 16 × 12/13 + 8) = 215.0550`. Sum `402.9783`. | P-2 seq 4: `187.9233` / `215.0550`; P-4 displays both contract slips and matching traces. | Two slips, SS `26.8608` once on the successor primary slip; tax and advances `0`. Combined net `376.1175`. **PASS.** |

The T-4 displayed attendance-hour totals and the P-2 classified basic-hour inputs are distinct readouts; the expected payroll calculations use the classified hours shown in the run inputs and the documented monthly rule. No attendance row or required-hour total changed on the fresh amendment.

### P-12 / P-10 downstream

| Alias | P-12 result after completed payment run | P-10 instruction after reconciliation | Verdict |
|---|---|---|---|
| A2 | UI showed both slips and current aggregate net `408.3235`. Assembly returned HTTP `409` because there were no unsettled slips; the payment run had already refreshed the settlement. | The stale generated cash file was voided through P-10 UI while transmit was disabled. Current instruction is cash `408.32`, matching net payable. | **PASS** |
| B2 | UI showed both slips and current aggregate net `376.1175`. Assembly returned HTTP `409` because the settlement was already current and no slips remained eligible. | Exchange-house instruction `376.11`, matching the 2dp payable; status incomplete, no file. | **PASS** |

Read-only post-run SQL also confirms A2 settlement `408.3235` / payable `408.32` and B2 settlement `376.1175` / payable `376.11`, with no payment file holding either instruction after the stale A2 file was voided. The void was performed in the clone on the generated, untransmitted cash file that held A2; the file-level action detached the other instructions in that file as well. Nothing was transmitted.

## E2E-R02-021 — recurring allowance handling

The tested allowance is personal/flat scope, so the PD-594 basis is calendar days in August (31). Per-line amounts truncate independently to four decimals.

| Case | E-3 window after reload | Independent expected allowance | P-4 observed | Payroll/downstream readback | Verdict |
|---|---|---|---|---|---|
| **C7 · straddling window + mid-month contract amendment** | Same `30` amount, scope, and note split at Aug 16: predecessor `[08-01,08-16)`, successor `[08-16,09-01)`. | `30 × 15/31 = 14.5161`; `30 × 16/31 = 15.4838`; total `29.9999` (a `0.0001` shortfall from separate INV-6 truncations). | `14.5161` and `15.4838`; `29.9999` total. | Seq 3, two slips; net `333.8012`, SS once `26.4247`; settlement `333.8012`, payable/instruction `333.80`, no file. | **PASS** |
| **C4 · start-of-month contract amendment** | The pre-existing `30` window moved whole to the successor `[08-01, open)`; predecessor has no August live days. | Successor `30 × 31/31 = 30.0000`. | Successor slip shows one `30.0000` line; no predecessor allowance line. | Seq 3, one August-live successor slip; net `243.6852`, SS `17.1514`; settlement `243.6852`, payable/instruction `243.68`, no file. | **PASS** |
| **C1 · E-3 allowance amount change** | E-3 amount amended `30 → 40` effective Aug 16. Reload shows `30` on `[08-01,08-16)` and `40` on `[08-16, open)`, personal scope/note retained. Contract itself was not amended. | `30 × 15/31 = 14.5161`; `40 × 16/31 = 20.6451`; total `35.1612`. | P-4 shows `14.5161` and `20.6451`; neither amount is paid in full for the whole month. | Seq 3 net `337.8549`, SS `25.9996`; settlement `337.8549`, payable/instruction `337.85`, no file. | **PASS** |
| **B4 · pre-fix D612 amendment (known limit)** | Old pre-fix Aug 1 amendment left personal `30` on the ended predecessor. No migration/relink was made. | Documented known limit: legacy allowance remains with ended contract; no expectation that this build repairs it. | Seq 4 has one August-live successor slip and **no** personal allowance line; net `464.4598`, SS `35.6611`. | A wallet file is transmitted. Per design, its settlement/instruction was not refreshed or disturbed. | **PASS — documented known limit observed** |

For C1/C4/C7, the post-run read-only SQL values above show the refreshed settlements and P-10 instruction amounts. P-12/P-10 UI was opened for the #020 cases; it was not separately reopened for these three allowance cases. P-4 allowance drawers showed the generic salary/pay-model formula rather than a calendar-day allowance-share explanation; the E-3 windows and allowance line amounts themselves match the independent calculations. This separate trace issue is recorded as QP1-001 and does not change the allowance calculation verdict.

E-3 reloaded with the expected allowance windows, scope, amount, and note. The E-3 view used here did not expose a separate allowance audit-history panel, so the audit copy was not independently reviewed in the UI.

### September and leave subcases

- **September successor allowance — UNVERIFIED.** P-2 allowed selection of September 2026 without closing August, but the audit, post-audit, and payment versions each terminated `محجوب`. No September P-4 amount was available to inspect. August remains open.
- **Leave movement — UNVERIFIED.** Read-only SQL found zero leave requests starting on/after the B2, C7, or C4 amendment boundaries. No request existed to inspect in E-3/P-5, and no leave was created for the test.
- Known limits not separately exercised: late punches dated before an amendment boundary cannot be attributed to an ended predecessor; a leave request straddling the boundary stays on the predecessor. The B4 legacy-allowance behavior above was observed.

## Stage table

| Stage(s) | Verdict | Evidence |
|---|---|---|
| AR00–AR03 · clone, migrations, ACL, stack, login | PASS | `../data/AR00-source-clone-preflight.txt`, `../data/AR00-migrations-compare.txt`, `../data/AR00-acl-compare.txt`, `../data/AR01-stack.txt`; login screenshot/trace under `../screenshots/AR03-*` and `../traces/AR03-*`. |
| AR04–AR45 · baseline UI/SQL and A2 formula reproduction | PASS | `../data/AR04-baseline-ui.json`, `../data/AR04-candidate-baseline-readonly-verification.txt`, `../data/AR05-A2-independent-expected.json`; T-4/R-7 screenshots and traces AR16, AR17, AR42–AR44. |
| AR50–AR77 and AR109–AR128 · A2 payment, P-4, P-12/P-10 | PASS | `../data/AR50-A2-p2-rerun.json`, `../data/AR56-payment-results-readonly-verification.txt`, `../data/AR74-A2-p4-ui.json`, `../data/AR119-A2-B2-P12-P10-downstream.json`, `../data/AR127-step2-settlement-instruction-check-readonly-verification.txt`; P-4 screenshots/traces AR74–AR77. |
| AR80–AR108 and AR179–AR181 · B2 UI amend, payroll, P-4, assignment continuity | PASS | `../data/AR89-B2-after-amend-independent-expected.json`, `../data/AR91-B2-E3-boundary-ui.json`, `../data/AR98-B2-P2-amended-rerun.json`, `../data/AR102-b2-and-b4-payment-results-readonly-verification.txt`; T-4 AR85, R-7 AR97, P-4 AR103–AR106, E-3 AR180–AR181. |
| AR130–AR168 · allowance setup, baseline, amendments, P-4 | PASS | `../data/AR130-add-three-allowances-ui.json`, `../data/AR139-P4-allowance-baseline-ui.json`, `../data/AR143-E3-allowance-boundaries-ui.json`, `../data/AR153-allowance-independent-expectations.json`, `../data/AR158-cem-d02-allowance-results-readonly-verification.txt`, P-4 UI `../data/AR164-P4-allowance-results-ui.json` and screenshots/traces AR165–AR168. |
| AR169–AR173 · September successor allowance | UNVERIFIED | `../data/AR169-september-successor-allowance-ui.json`; screenshot/trace AR170–AR173. Period selectable; all three run versions ended `محجوب`. |
| AR176–AR177 · post-boundary leave read | UNVERIFIED | `../data/AR176-leave-request-columns.txt`, `../data/AR177-post-boundary-leave-read.txt`; no applicable request existed. |
| AR182 · final snapshot | PASS | `../data/AR182-snapshot-step3.txt`; `tajwal_qa_amend_rt01_after_step3`, August left open. |

## Harness retries and issues

- AR02 initially asserted login HTTP `200`; the real UI returned successful `201` and authenticated navigation. The helper check was corrected for continued UI coverage at AR03; the brief's exact login status expectation remains unmet.
- AR46's snapshot helper rejected an uppercase snapshot suffix before creating anything; the baseline snapshot was retried with the supported lowercase suffix. AR50 then found the detached app process had exited before login; no business action occurred, and the API/app were restarted in managed foreground sessions.
- AR08 trace capture hit an infinite DOM observer before any business mutation; the redactor was corrected and the U-133 action was retried at AR82.
- R-7 under U-133 returned no rows, and an initial U-104 selector resolved two tables. The read was repeated with the baseline payroll role and a corrected locator at AR97; both required-hour rows were present.
- AR112's void attempt stopped while the P-10 view was still rendering; no file action occurred. After explicit waits, AR120 voided the generated stale file successfully.
- Early A2 P-4 trace-overlay attempts (AR59/AR63) and the first C1 two-trace attempt (AR163) were harness/overlay failures. Fresh reads AR74–AR77 and AR164–AR168 captured the expected values.
- QP1-001 records the P-4 allowance trace mismatch with fresh masked screenshot/trace evidence. There is no fresh failure of the E2E-R02-020 or E2E-R02-021 money behavior in the tested cases.
- No business-rule ruling is needed for the completed branches. September and leave remain unverified because the September versions were blocked and there was no qualifying leave request to inspect.
