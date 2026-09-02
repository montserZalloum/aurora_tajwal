# Phase 5 — exit gate

## 1. PRD §9 gate, verbatim

> Case groups **E, F, G, H, I, J** green; `INV-4`, `INV-6`, `INV-11`…`INV-14`, `INV-16`, **`INV-20`** green; **§8.2 parallel-run gate passes on all 12 units with an empty bucket (d)**; the payroll-run performance budget met

Blocked by (PRD): P4; **`DD-4`…`DD-7`, `DD-9`, `DD-14`, `DD-15` answered *before* the phase opens, not during it.** This plan opens on the shipped defaults (`DECISIONS.md`) and the gate records every parameter still `unconfirmed`. Per PD-14, `INV-17` is asserted here.

## 2. Automated — `pnpm gate:phase 5` (plus `pnpm gate` green)

### 2.1 Invariants (`api/test/invariants/`) — each attempts the violation

| Test file | Proves |
|---|---|
| `inv-04-per-record-unique.spec.ts` | a second payable line for the same `attendance_record_id` raises; a Friday inside Eid on a daily-wage row cannot be paid twice (E7's guard for non-monthly staff) |
| `inv-04-cross-record-detector.spec.ts` | **detective, stated in the name**: the same hours on two records across statements without an `internal_transfer` produce a `cross_statement_duplicate` queue item; with a transfer they produce none |
| `inv-06.spec.ts` | `truncate` is called at exactly two sites in `api/src` (allow-list test); `payslip_line.amount = truncate(exact_amount, 4)`; `settlement.net_payable = truncate(net, 2)` once for a two-half cycle; any other write to `net_payable` is rejected by the trigger; `0.99999 → 0.9999`, `−0.12345 → −0.1234`; `Math.round`/`toFixed` absent from money code (`lint:money`) |
| `inv-11.spec.ts` | activating a rule set with a cohort lacking any money kind (`ss_policy`, `leave_policy`, `income_tax`…) is blocked with the cohort named; a `leave_policy` with a gap inside a `condition_kind` is blocked |
| `inv-12.spec.ts` | a person with net −50 on the primary slip and +900 on a sibling is **not** halted; a person whose summed net is negative is halted into `negative_net` with three reasoned options; no payment instruction can exist with a negative amount |
| `inv-13.spec.ts` | an instruction with status `موقف` is invisible to the payment-file query; inserting it into a file is impossible; its amount sits in `suspense_balance` |
| `inv-14.spec.ts` | `release` by the holder is rejected by the CHECK and by the guard; a different actor succeeds and is audited |
| `inv-16.spec.ts` | a resolved `premium_denominator > basic_denominator` halts the run at the affected cohort; the flat OT 1.00 below basic 1.75 (GAS/JPMC) runs after the acknowledged warning |
| `inv-17.spec.ts` | an advance without `person_id` or with an empty `voucher_no` cannot be persisted; H4's 16 numberless vouchers are unrepresentable |
| `inv-20.spec.ts` | two runs in two departments for one person post **one** `ss_employee` and **one** `income_tax` line in a month; the second becomes a visible reservation or reads the posted one; the `UNIQUE` key is the mechanism |

### 2.2 Case bank (`api/test/cases/<group>/`) — one file per case, golden numbers from `requirements.md` §10 (lines 518–594) and the analysis files

| Group E — rest pay & holidays | Asserts |
|---|---|
| `e1-waleed-600-599.spec.ts` | monthly 600, 207.75 h + ratios → **599** (live-verified); the §4.5 golden 576.9230 / 576.92 / 600.0000 |
| `e2-hussam-48-plus-14x1-5.spec.ts` | 48 h allowance at ×1 inside basic **plus** 14 PH hours at ×1.5; weekly ratios 37.333 |
| `e3-hussam-ii-discontinuity-forfeits.spec.ts` | broke off pre-Eid ⇒ allowance **0**, ratios 13.33 |
| `e4-awni-16h-week-9-6-no-return.spec.ts` | two-rest-day pattern: 3-day week = **9.6** exactly (16 h ÷ 5 × 3); no return ⇒ 0; status «تمت المخالصة» is a status, not a bank |
| `e5-cementra-stepped-scale.spec.ts` | 6 ⇒ 8, 5 ⇒ 6.66, 4 ⇒ 5.33, 3 ⇒ 4, else 0 under `min_qualifying_days = 3`; weeks Sat–Thu; a Friday from April's week is not counted in May |
| `e6-golden-manual-generosity-as-override.spec.ts` | 6 people granted 8 h in an impossible week and السعادنة with zero days: representable **only** as reasoned overrides; net +93.51 reproduced as override sum |
| `e7-golden-friday-29-double-dip.spec.ts` | monthly rows: the Friday is inside the gap the allowance consumed (−8 h each); daily-wage rows: `INV-4` rejects the second line |
| `e8-leave-counts-toward-rest-week-parameter.spec.ts` | عصمت (sick ✗ under Cementra's then-practice) vs صابرين (leave-covered day preserved) both reproducible by the (scope × type) parameter |
| `e9-maint-slots-equal-rest-days-cap-248.spec.ts` | `monthly` proration: gap = 248 − PH-inclusive roster; MHD8 ⇒ 16, MHD7 ⇒ 24, M ⇒ 32, MHD2 ⇒ 40; `basic + rest + holiday ≤ 248` never violated, 10 exact hits |
| `e10-absentee-required-168-to-160.spec.ts` | PH/absence interaction: المطلوب excludes PH; roster_hours includes it |
| `e11-cementra-denial-cutoff-3.spec.ts` | 1–2 attended days ⇒ whole allowance denied; 3 ⇒ paid; default 0 elsewhere |
| `e12-gas-no-eid-lump-rule-conformant.spec.ts` | a site with zero monthly staff produces no allowance and no warning |

| Group F — leave | Asserts |
|---|---|
| `f1-maint-div3-identity-109-68.spec.ts` | 4 × 144 sick hours (24 h units) ⇒ **109.68**; = one day's salary per leave day |
| `f2-phosphate-full-rate-cap-asymmetry.spec.ts` | full rate reproduced; the cap is applied to **both** annual and sick (asymmetry not reproduced, difference is bucket (c)); «تم إضافة 24 بدل وفاه» as a direct grant of 3 days |
| `f3-tadamon-sick-half-annual-dropped.spec.ts` | sick 50 % from day 1 as a site deviation; annual **enters** gross (row 5 delta) |
| `f4-golden-leave-as-filler.spec.ts` | صابرين 160 + 8 = 168 ⇒ **500**; balances 96/112 h = 12/14 days |
| `f5-gas-silent-denial-becomes-override.spec.ts` | لؤي's 48 h zeroed ⇒ only representable as a reasoned override |
| `f6-mass-grant-migration-flag.spec.ts` | 20+ workers granted exactly 48/24 h at once ⇒ flagged on opening-balance import, not a rule |

| Group G — social security | Asserts |
|---|---|
| `g1-six-thresholds-six-configurations.spec.ts` | `>16 / ≥16 / >15 / ≥14 / >8 / ≥8` are profile parameters; the statutory default is `by_employment_type` |
| `g2-cross-statement-day-aggregation.spec.ts` | صالح البزايعه: 5 GAS days + 7 shutdown days = 12 distinct; يوسف 7 + 2 = 9 |
| `g3-enrollment-over-formula.spec.ts` | قصي 16 days unenrolled ⇒ 0; نديم 14 days charged 45 by a person-scope override |
| `g4-zero-vs-blank-decides-money.spec.ts` | مجدي صبح: typed zeros are not days ⇒ **no** −59.62; عبد العظيم identical |
| `g5-pots-diverge-both-ways-warnings.spec.ts` | 600 of 1,000; 300 of 1,280; 1,000 of 900 ⇒ warnings requiring reasons, no silent money |
| `g6-one-subscription-per-person.spec.ts` | duplicate contract rows ⇒ one deduction |
| `g7-shutdown-456-coverage-computed.spec.ts` | coverage per calendar month on distinct days; the count of workers ≥ 16 in April and in May is a number the report states |
| `g8-counter-range-includes-day-31.spec.ts` | day 31 is counted; the F:AI/F:AJ split is not reproducible |

| Group H — advances | Asserts |
|---|---|
| `h1-abu-qdairi-cross-cycle-aggregation.spec.ts` | two payouts, two channels, one month ⇒ one person; SS days aggregated; both instructions visible |
| `h2-sabaileh-recovery.spec.ts` | two advances in 8 days, no earnings row ⇒ `in_recovery` after N periods; stages; re-entry closes as `recovered` |
| `h3-ledger-vs-withheld-6470.spec.ts` | 25,750 vs 19,280 ⇒ 6,470 listed by row, never a bare constant |
| `h4-voucher-without-key-impossible.spec.ts` | `INV-17` |
| `h5-policy-by-deletion-as-override.spec.ts` | GAS: 4 vouchered rows undeducted ⇒ +200 (row 4), representable only as overrides |
| `h6-balance-excludes-future-installments.spec.ts` | Tadamon 2,650 mirage ⇒ balance = total − posted; Phosphate `=1000/3` matches |
| `h7-cancelled-advance-as-override.spec.ts` | −100 for سعيد جمعة as a reasoned override → ledger |

| Group I — channels & statuses | Asserts |
|---|---|
| `i1-shutdown-channel-split.spec.ts` | علاونة 346 / نقدي 105 / على راتبه 4 / موقف 1 representable with channel ≠ status |
| `i2-ala-ratibihi-routing.spec.ts` | «على راتبه» = `routing` + transfer; gross stays visible at the source with zero payable; خالد عيد / محمود اسحاق money surfaces in the Maint settlement once |
| `i3-mawqoof-actually-holds.spec.ts` | عمر ابو هويدي 568.33 computed, held, in suspense, **out** of the file |
| `i4-wallet-channel-schema.spec.ts` | Orange Money / Zain Cash with phone; the name/IBAN column misuse is unrepresentable |
| `i5-status-channel-separation.spec.ts` | 12 bank spellings ⇒ one `bank` lookup; «موقف للمخالصة» in an IBAN column is a validation error |
| `i6-alawneh-coordinates-required.spec.ts` | an exchange-house instruction without a recipient reference is `incomplete`, never in a file |
| `i7-whole-site-channel-flip.spec.ts` | effective-dated channel change per person; May cash → July bank |

| Group J — shutdown cycle | Asserts |
|---|---|
| `j1-free-date-cycle-one-settlement.spec.ts` | 13 Apr–17 May ⇒ April half + May half ⇒ one settlement; **74,850.5 h**, net **165,604.21** on the fixture; `TRUNC` once |
| `j2-packages-and-two-client-entities.spec.ts` | 9 packages with POs; OMCO 866 / AMCO 66 in one payout |
| `j3-flat-cycle-with-classification.spec.ts` | `(rate ÷ 12) × hours`, no premiums, classification still ran (`BR-20`); the plain-rate OT hours are a reported figure; personal rates with memos; 24 zero-hour rows |
| `j4-source-vs-consolidation-authority.spec.ts` | فارس الخطيب 4 vs 40: the source day-sheets are the input; the consolidation is not read |
| `j5-two-price-layers.spec.ts` | AO vs AZ (Δ 84,500.13): payroll reads one price; the other is phase 7's — asserted as **not** entering payroll |
| `j6-permanent-staff-bridging.spec.ts` | 69 «دائم» rows: their cycle days count toward home-file SS thresholds automatically |

### 2.3 Gate specs (`api/test/gates/p5/`)

| Test file | Proves |
|---|---|
| `run-lifecycle.spec.ts` · `run-reentrant-new-row.spec.ts` · `run-diff-reasons.spec.ts` · `idempotent-start.spec.ts` | snapshots written at start; a failure leaves the row and a re-run inserts a new one (runbook 1); diff reasons closed enum; replayed start returns the same run |
| `pay-model-witnesses.spec.ts` | every corpus witness of `spec.md` §2.3 (six daily-wage variants, shifts 156/144/168–204, all_or_prorate 260/310, flat_cycle ÷12, lump_sum) |
| `rest-weighted-may-2026.spec.ts` · `rest-employed-days-hire-20-may.spec.ts` · `rest-12h-monthly-available-is-pattern.spec.ts` · `holiday-allowance-algebra.spec.ts` · `no-double-dip.spec.ts` | 576.9230 from [6,6,6,6,2]; 232.2580 for the 20 May hire; 168 + 80 = 248; `MAX(R, N·C)` on 8/12/16 h; Friday-in-Eid guard by population |
| `leave-tiers-conditional.spec.ts` · `leave-day-value-is-roster-hours.spec.ts` · `leave-cap-symmetric.spec.ts` · `sick-does-not-carry-over.spec.ts` | day 20 unhospitalised ≠ 100 %; salary/31, /14, /16; caps; lapse |
| `allowance-proration.spec.ts` (with the `144` case `xfail` pending DD-14) · `personal-allowance-never-prorated.spec.ts` · `settlement-components-typed.spec.ts` · `rate-change-effective-day-old-rate.spec.ts` | DD-14 shipped pair; DD-9 |
| `ss-distinct-days-two-contracts.spec.ts` · `ss-reservation-when-primary-period-unrun.spec.ts` · `ss-pot-warning-requires-reason.spec.ts` · `ss-ceiling-2026-3733.spec.ts` | 8 real days = 8; reservation visible then posted; warnings; the ceiling row |
| `tax-brackets-empty-halts.spec.ts` · `tax-one-line-per-person-month.spec.ts` · `eos-from-hire-date.spec.ts` · `eos-enrolled-share-parameter.spec.ts` | halt into queue; `INV-20`; a hand-computed EOS figure stated in the test |
| `advance-balance-excludes-future.spec.ts` · `advance-recovery-state-machine.spec.ts` · `advance-reconciliation-gap.spec.ts` | H6, H2, H3 |
| `settlement-halves-and-siblings.spec.ts` · `payment-file-excludes-held.spec.ts` · `payment-file-recall.spec.ts` · `channel-schemas.spec.ts` | one settlement, one instruction; file query blind to held; recall → suspense + فروقات; per-channel required fields |
| `transfer-moves-not-copies.spec.ts` | source zero and visible; target typed; void; detector interplay |
| `close-two-actors.spec.ts` · `close-blocked-by-unauthorised-ot.spec.ts` · `close-gate-off-before-gate-from.spec.ts` · `reopen-with-reason-supersedes-settlement.spec.ts` · `target-day-alert-not-lock.spec.ts` · `frozen-payment-run-immutable.spec.ts` | third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9` |
| `override-money-effect-before-approval.spec.ts` · `override-apply-blocked-after-close.spec.ts` · `override-writes-ledger.spec.ts` · `override-permissions-three-roles.spec.ts` | third meeting §5.2 |
| `cycle-window-breach.spec.ts` · `cycle-end-open-closed-by-decision.spec.ts` | `FR-PAY-16` |
| `fixtures-valid.spec.ts` · `expected-deltas-derived.spec.ts` | fixtures load (money as text, seconds exact, keys mapped, `dropped` reasoned); every `computed_from_fixture` row yields its figure |
| **`corpus-<unit>.spec.ts` × 12** | **bucket (d) = 0** per unit; bucket counts recorded; the report committed under `api/test/corpus/out/` |
| `app/test/pages/{a07,e10,p01…p13}.spec.tsx` | the fifteen wired screens against msw with OpenAPI examples |

### 2.4 The §8.2 procedure, step by step (what `corpus-<unit>.spec.ts` does)

1. `tools/corpus/setup.sh` — the venv exists with `openpyxl`, `xlrd`, `pandas` (no system Python has them).
2. `python tools/corpus/extract.py --unit <unit>` for each of the twelve units — fixtures under `api/test/corpus/units/<unit>/`; `fixtures-valid.spec.ts` green.
3. Per unit the harness seeds a corpus legal entity with `ot_authorization_gate_from = 2026-08-01` (gate **off** for May/July 2026, third meeting §5.1), loads inputs, re-runs phase-4 classification over the fixture grids, configures the profile from `profile.json` ("match that site's observed parameters") except where an invariant forbids it (row 10), loads `exceptions.json` as applied overrides with reason `corpus_manual_cell`, runs the payment version, assembles settlements.
4. Cell-by-cell diff at `abs(a − b) ≤ 1e-9 × max(1, |a|, |b|)` on `exact_amount` for intermediate cells and `net_payable` for the bank-net column.
5. Every difference lands in exactly one bucket:

| Bucket | Meaning | Passes when |
|---|---|---|
| (a) | a documented manual override from the exception ledger | the system reproduced it as a **flagged override with a reason**, and the amount matches |
| (b) | one of the ten expected deltas below | the delta equals the figure **computed from this unit's fixture**, to the cent, on the line it is measured on |
| (c) | a rounding/rule difference traceable to a configuration choice | documented in `profile.json → accepted_differences[]` and accepted — or the configuration is wrong |
| (d) | anything else | **a defect; blocks the phase** |

6. The ten expected deltas (PRD §8.2 table, reproduced; `⚠` rows are derived before assertion):

| # | Finding | Measured on | Expected system-vs-file delta |
|---|---|---|---|
| 1 | JPMC July: OT link deleted on 7 monthly rows | overtime line, 7 rows | system pays **+385.5 h ≈ +1,185 JOD** |
| 2 | Golden May: Friday 29 inside Eid paid twice, 8 people | rest/holiday lines, 8 rows | system pays **−64 h total** (8 h each) **≈ −142.74 JOD**. ⚠ Compute against Golden's actual attendance types before asserting: if the eight are daily-wage, `BR-6a` does not apply and the guard is `PRD-INV-4` |
| 3 | Cementra: SS skipped | `ss_employee` line (per affected person, summed over the population) | **+7.5 % of each pot** on `ss_employee`, and **+14.25 %** on the display-only `ss_employer_display`. The head-count and the pots come from the file; the assertion is per line, per person |
| 4 | GAS: wrongful SS + undeducted advances | `ss_employee` / `advance_repayment` | **−43.50 JOD** SS, **+200 JOD** deduction |
| 5 | Tadamon: annual leave computed then dropped from gross | gross | system pays the omitted allowance |
| 6 | Phosphate: leave denominator ÷240 instead of ÷(8 × month days) | `leave_pay` line, 31-day months | ⚠ **The delta depends on the population and must be established before it is asserted.** Monthly ⇒ system pays **3.23 % less**; shifts ⇒ `12 × salary ÷ 168 = salary/14` against the file's `salary/30` |
| 7 | **456 shutdown workers with no social security at all** | `ss_employee` lines, shutdown cycle | ⚠ **no expected delta was ever computed.** Coverage per §5.5.6 across the cycle's two calendar-month halves, summed. Until then this is bucket (c), not bucket (b) |
| 8 | **Registered pots diverging from actual pay, both directions** | none — no money moves | asserted as **warnings raised with reasons required**, not as a delta. Counted and named in the acceptance report |
| 9 | Shutdown r418 نورالدين: hand rate 20 vs all sources 40 | daily rate | reproduced as a flagged override (**−313.33**), not as a fact |
| 10 | **GAS: premium denominator** — `BR-3` moves premiums from `÷248` onto the basic denominator | OT / PH / rest-day lines at GAS | every GAS premium cell differs **by design** (`INV-16` forbids the observed inversion). Delta = `premium_hours × salary × (1/المطلوب − 1/248)`, computed per employee from the file |

7. The report per unit states: bucket counts; the (a) overrides by class (Friday slots, Eid lump, SS constants, فروقات, advance deductions, personal rates, formula deviations); the (b) figures derived; the (c) entries; the **input-truth label** (`requirements.md` §11, `verification-analysis.md` §19): Phosphate July *machine-backed 99.6 %*; AMCO *signed paper*; Tadamon *template-generated grid — computation only*; Cementra ×3 and JPMC *no source evidence — computation only*; Golden/Maint/GAS/Shutdown *internal secondary sources*.
8. Bucket (d) empty on all twelve ⇒ the gate line is green. One (d) item anywhere ⇒ red, and the fix lands as `P5-FIX-<nn>` with a test first.

## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. P-1: the seeded departments × months matrix shows states and blocking counts; the target-day alert appears on a late department without locking anything.
2. P-2: start an `audit` run for the seeded shutdown department (456); progress streams; the run completes under the budget; the halted list shows one seeded negative-net person and one `tax_brackets_missing` (for a person on a legal entity whose bracket set is empty) with links to their queue items.
3. P-4: open a seeded two-contract person: two sibling tabs and the assembled view; the primary badge on one; `ss_employee` on that slip only; every line's "Why this number?" opens a trace with `formula` and `rounding` steps; the amounts are monospace, LTR, 4 dp strings.
4. A-7: add a sick tier 4 (`medical_committee`, 29–42, 50 %) — contiguity holds within the condition; add a gap (30–42) — inline error; save the valid one; P-5 approve a 20-day sick request without hospitalisation evidence — days 15–20 show 0 % with the reason.
5. P-8: a person with a pot below actual shows the warning; acknowledging requires a reason; the reservation state shows for a person whose primary period has not run; run the primary department — the reservation posts.
6. P-6: open a window, request 50, review to 40, approve, voucher (the form refuses an empty voucher number), disburse; the reconciliation card lists the seeded 6,470 gap by row; open recovery on the seeded absent advance holder and step it to `contacted`.
7. P-13: create a «نقل» of 24 h from department A's slip to B; preview shows both deltas; apply; A's slip shows the hours as `transferred` with zero payable; T-7 shows **no** duplicate item; void it; the lines reverse.
8. P-12 / P-10: assemble the seeded April+May cycle halves for one worker → one settlement, `net_payable` truncated once; hold the instruction (reason) → it appears in the held list with a suspense balance; generate the علاونة payment file → the held worker is absent and the file states its row count; try to release as the holder → the same-actor error; release as another user.
9. P-11: propose close on a department with an open `unauthorised_overtime` item → the blocking list names it with its owner; resolve it in T-7; propose again; approve as a different user; reopen with a reason → the settlement is superseded and a new run sequence opens.
10. E-10: the seeded person hired 2023-06-01 on 600 shows the accrued figure that matches the hand calculation in `eos-from-hire-date.spec.ts`, with the `unconfirmed` badge on the template parameters.
11. Override: on a P-4 line propose `basic` 210 h where the system computed 208; the money effect is shown before approval; approve as another user; apply; the line shows the override mark; RP-3's table (phase 8) is not there yet, so verify the `exception_ledger_entry` through `GET /audit` and the DB; try to apply an override on a closed period → `PeriodClosed`.
12. `docs/ops/runbooks/payroll-*.md` (1, 3, 4, 5) exist and each step names the endpoint or screen it uses.

## 4. Performance (PRD §7.1)

| Target | Dataset | Budget | How |
|---|---|---|---|
| Full payroll run, one department | 456 employees, ~25 lines each | < 30 s | `api/test/perf/payroll-run-456.perf.ts` (`@perf`) |
| Full payroll run, all departments | ~1,100 employees | < 5 min, background job with progress | `payroll-run-all.perf.ts` |
| "Why this number?" trace retrieval | three-year trace table (seeded generator) | < 200 ms | re-measured from phase 0's test with this phase's volume |
| Settlement assembly | the 456-row cycle, two halves | < 10 s (plan budget) | `settlement-assembly-456.perf.ts` |

## 5. Evidence to record in `STATUS.md`

- Test counts per group (E 12, F 6, G 8, H 7, I 7, J 6, invariants 9 + the gate specs), the `xfail` list (DD-14), the timings of §4.
- **Per corpus unit**: bucket (a) count by class, bucket (b) figures as derived (rows 2, 5, 6, 7, 10 with the numbers the harness computed), bucket (c) entries, bucket (d) = 0, the input-truth label, the commit hash of the report under `api/test/corpus/out/`.
- Row 7's computed coverage count and amount, marked "reported, awaiting owner confirmation (DD-7 context)".
- Every parameter left `unconfirmed` in the seed (DD-4, DD-5 brackets, DD-6, DD-7 for شفتات/مقطوع, DD-14, DD-15, `ss_wage_bound.confirmed = false`).
- The list of `P5-FIX-nn` commits produced by the burn-down, each with unit and rule.
