# G-36–G-39 — Phosphate July 2026 financial reconciliation

Investigation only, 13 October 2026. **No product, rule, database or original workbook changes. All four remain open for the specific decisions below.** A prior PD disposition is evidence of a previous choice, not proof of the client's contract or the arithmetic comparison.

The largest new finding is a unit error in the earlier discussion: E12/E16's daily-wage formula pays **1.50 JOD per rest hour**, not **basic hourly pay ×1.50**. The quoted 24 JOD discrepancy compares two flat hourly rates; the implemented daily-wage calculation uses a different base. Also, neither supplied snapshot actually pays E18 220.1764 JOD rest work: both contain **zero rest-work lines** for E18/E12. The 220.1764 and +21.5877 amounts are conditional comparisons using workbook hours.

| Item | Precisely established | Classification / remaining uncertainty |
|---|---|---|
| G-36 | Typed zero cells make Excel COUNT reach 30 and deduct 59.6250. Seeded daily contracts have zero counted days and no SS. | Excel error in using zero/blank representation to decide coverage; actual client employment category and SS obligation remain an unresolved business rule/data question. |
| G-37 | 38 ×945.60÷248×1.25 =181.112903…; replacing 248 with 204 gives 220.176470…. | Unresolved client premium-base policy, plus a demonstrated QA configuration mismatch (global rest ×1.5, rather than shifts ×1.25). No confirmed calculator defect. |
| G-38 | Seven daily-wage rows; E12/E16 have flat 1.50, other five flat 1.00. E12 alone has 48 rest hours. Basic×1.0 at the QA successor rate would pay 112.2960, not 48.0000. | Unresolved personal/client flat-rate policy and a configuration/model capability gap if that policy is accepted. No authorization to replace formulas. |
| G-39 | Denominator-only posted OT difference at 21 h is +21.5877. Actual snapshot pays 14.25 authorized h /82.5661, a −17.5226 difference against Excel. | Unresolved contractual denominator choice; historical attendance, authorization and rounding differences are separately evidenced. No confirmed pricer defect. |

## Evidence, reproduction and scope

Source workbook: `/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx`. Its local copy is `Phosphate_Salary_7_2026.xlsx`; both SHA256s are `0dd9cbc172cd8320185231c25c3ae8e7e8157cd6b37ae474aa95768ed6a4b856`. The copy is ignored by Git because it contains source identities. Reports and extracted evidence use E01–E40 only.

Read both formula and cached views with openpyxl; never saved either workbook. [extract_evidence.py](scripts/extract_evidence.py) reads the copy, joins snapshot identities privately to workbook aliases, and executes SELECTs with `PGOPTIONS=-c default_transaction_read_only=on`. [reconcile.py](scripts/reconcile.py) independently reproduces classification quantities, AW, AY and BJ for **all 40 rows**, with tolerance 1e-9, using Decimal arithmetic. Seven rows are daily-wage; fourteen shifts rows have nonzero OT/rest premiums. [verify_evidence.py](scripts/verify_evidence.py) checks the quoted arithmetic, actual posted line, snapshot equality, original-copy hash and identity exclusion.

```sh
rtk proxy python3 -m venv lanes-gx/fin/.venv
rtk proxy lanes-gx/fin/.venv/bin/pip install openpyxl
rtk proxy lanes-gx/fin/.venv/bin/python lanes-gx/fin/scripts/extract_evidence.py
rtk proxy lanes-gx/fin/.venv/bin/python lanes-gx/fin/scripts/reconcile.py
rtk proxy lanes-gx/fin/.venv/bin/python lanes-gx/fin/scripts/verify_evidence.py
```

Evidence: workbook formulas/caches, rerun-final and closed SELECT exports (`evidence/workbook.json`, `evidence/tajwal_qa_phosphate_snap_payroll_rerun_final.json`, `evidence/tajwal_qa_phosphate_snap_closed.json` — not committed: each exceeds the 1 MB evidence limit; regenerate with `scripts/extract_evidence.py`), [independent calculations](evidence/reconciliation.json), and [verbatim formulas, all affected employees and E18's 31-day comparison](EVIDENCE-APPENDIX.md). The appendix uses ordinary rounded displays for exact comparisons; this report uses **T4 = truncation toward zero to four decimals** for posted money. Excel caches preserve full formula precision. Settlement truncates to two decimals separately.

Both databases contain only the **11-person QA cohort**, not all 40 source employees. Both latest payment runs are sequence 4, run `01M46DQA3TNC2326GW1HYCKAND`, on rule set `01M462BG2HJKBZYJD107MKYCMZ` version 2 (its name still ends “v1”). Lines, assessments, contracts, classifications, attendance and authorizations are identical between snapshots. The first has an open July period and unfrozen run; the second has a closed July period, frozen run, `snapshot_run_id` equal to run 4 and `closed_at=2026-10-05T16:41:03.211452+00:00`. “Rerun final” in the database name does **not** mean a rerun after the 6/8 October decisions.

Reviewed historical inputs: Run-01 `calc/build_phosphate_expected.py`, `expected.json`, `expected-table.md`, `owner-rulings-2026-10-05.md`, `alias-map.json`, `case-row-map.md`, and `REPORT.md`, `findings.md`, `OWNER-DISCUSSION.md` under `/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/`; cohort CASES and reference under the supplied cohort directory. The builder itself leaves E12 rest value dependent on daily rate/divisor (`build_phosphate_expected.py:760–790`); the summaries' 48 JOD simplification is not its resolved calculation. CASES C25 uses imprecise “×1.5” shorthand; original formulas settle the units.

Code graph bound explicitly to `/Users/montaser/projects/corex-customers/tajwal` (several registered repos have the same name). GitNexus indexed 10 October, commit `5035b759…`, **47 commits behind** during this inspection. Concept queries plus contexts found `buildPremiumLines`, `dailyWageBasicHourly`, `ssDayCount`, and the authorization split. Read the corresponding source in this lane, based on `f7dabc26…`; source lines below refer to this worktree. Did not refresh/write the concurrently used live index. No existing application symbol was edited; pre-edit impact was therefore not required. Stale graph references were verified against source, not treated as completeness proof.

## Rule rows actually present in the snapshots

All following winning rules belong to rule set `01M462BG2HJKBZYJD107MKYCMZ`, version 2. Generic targeting is legal entity `TAJWAL`; pay-model variants additionally target attendance type, priority 1 rather than the generic priority 0. These are system rules (scope 0), **not** a Phosphate site profile. Site PH-001's `profile_id` is null and the only client row is PHOSPHATE.

| Rule ID | Kind / target | Material stored parameters |
|---|---|---|
| `01M462BG2H84TDEQF5H0VGRE68` | pay_model / شفتات; template `28a41bbd216a32823be7b6fe04` (`shifts`) | enabled=true; premium_denominator_source=basic; premium_denominator_hours=0.0000 |
| `01M462BG2HPZJBAA752P6GHE2S` | pay_model / يوميات; template `8458bd5cec2d4db64c69eded92` (`daily_wage`) | enabled=true; day_divisor=8; rate_source=personal_flat_day; days_param=27; fixed_site_rate=0; ratio_numerator/denominator=1/1; ot_rule_ref=null |
| `01M462BG2HRP0A01G1G1XZ0KVV` | ot_rule / all | enabled=true; variant=multiplier; multiplier=1.2500; base_override=null; basic_denominator=premium_denominator=1.0000; ot_base_includes_allowances=false; premium_flat_hourly=1.7500 (inactive variant) |
| `01M462BG2HHK3VAB3AQFVZCYHE` | rest_day_multiplier / all | enabled=true; multiplier=1.5000; **no type-specific ×1.25 or ×1.0 row in this active set** |
| `01M462BG2HE7AK1BPX46JPFE6H` | ss_policy / all | by_employment_type; registered_wage; day_threshold=16; threshold_operator=gte; first_month_threshold=16; employee_rate=.0750; employer_rate=.1425; counted_entitled_states=[]; enabled=true |
| `01M462BG2HSQ5CB4F3AT4K7FM5` | rounding / all | nearest_quarter, per_day, enabled=true; exact legacy unconfirmed DD-16 note |
| `01M462BG2H948Q0V3NVBQBV9EB` | ot_authorization / all | required, enabled=true, threshold_hours_per_period=0 |

The authorization parameters are confirmed in exported rules; the authorization rule ID is read from the export by the verification script, not inferred from a payslip's pay-model ID. Payroll line `rule_id` for an OT/rest line points at the pay-model rule in this implementation; the OT/rest parameter winners are separate rows above. Classification `resolved_multipliers.rest_day` records the global ×1.5000 rule.

Historical rounding is proven by device/payable seconds. Current [payable.service.ts:316](../../../../../../api/src/operations/attendance/records/payable.service.ts:316) and [rounding.ts:42](../../../../../../packages/contracts/src/rules/templates/rounding.ts:42) suppress exactly this legacy note; it is **not evidence of an explicit customer rounding choice**. PD-697 requires exact duration by default and preserves frozen results. No snapshot recalculation was attempted.

## G-36 — C24 / E27: SS with zero attendance

### Original formulas and all relevant inputs

| Source cell | Original value/formula | Cached value |
|---|---|---:|
| SALARY!C53 | 795 | 795 JOD |
| SALARY!D53 | مقطوع (descriptive column) | — |
| SALARY!AU53 | يوميات (pay-formula branch) | — |
| SALARY!E53 / AL53 | T / `=IF(NOT(ISBLANK(E53)),VLOOKUP(E53,E$4:AK$25,33,0),"0")` | 324 h |
| SALARY!F53:AJ53 | Thirty-one literal numeric zeros | 0 h each |
| SALARY!AM53 / AN53 / AQ53 | `=الدوام!BP28` / `=الدوام!CW28` / `=الدوام!ED28` | 0 /0 /0 h |
| SALARY!BJ53 | `=IF(COUNT(F53:AI53)>=8,(C53*7.5%),0)` | 59.625 |
| SALARY!BN53 | `=BL53+BK53+BJ53+BM53` | 59.625 |
| SALARY!BO53 | `=BI53-BN53` | −59.625 |
| SALARY!BQ53 | `=TRUNC(BO53,2)` | −59.62 |

`SALARY!AV53` verbatim:

```excel
=IF(AU53="شهري",(((C53)/(8*$A$3))*(AM53+AP53)),IF(AU53="يوميات",((C53/AL53)*AM53),AM53*(C53/AL53)))
```

Gross `BI53 =IFERROR(AV53+AZ53+BC53+BD53+BF53+BH53,0)` caches 0. Every referenced earning component is zero/blank; BK53 `=السلف!Z29` caches 0; BL53/BM53 blank; BE53 `=Sick!AI28` and BG53 `=Annual!AL28` cache 0. Full dependency formulas/caches are in the appendix/export. `A3=31`; F:AI ends at **day 30**, not day 31.

### Independent arithmetic and snapshot reconciliation

| Step | Workbook | Tajwal snapshot / reasoning |
|---|---|---|
| Coverage counter | COUNT(F53:AI53)=30, because numeric **0 counts** | No attendance records, no day classifications, no approved leave for E27; ss_assessment.aggregated_days=0 |
| Basic / gross | 795÷324×0=0; gross=0 | Both July contract slices have basic quantity 0, gross 0 |
| Coverage | 30≥8, so deduction branch runs | employment_types=[يوميات], covered=false, coverage_basis=below_threshold; 0<16 |
| Employee SS | 795×.075=59.6250 | registered pot=795; employee_share=0; no ss_employee line; posting_payslip_id=null |
| Employer SS | No source column | employer_share=0; if covered on this pot the display share would be 113.2875 |
| Net / settlement | 0−59.625=−59.6250; TRUNC2=−59.62 | Both slips net=0; no negative-net decision needed for the seeded daily contracts |

E27 `person.id=01M43PY40D2MXXD31SG7SM918M`: `hire_date=2026-07-01`, status probation, ss_enrolled=true, ss_enrolled_from=2026-07-01, ss_registered_wage=795, fingerprint_exempt=false. Contracts: `01M43PY93D7PYKNM7VCJGHCSW4`, daily 795, effective `[Jul 1,Jul 2)`, ended; replaced by `01M464YF8HW40PSNNYMXRWWDHM`, daily 19.6296, effective Jul 2 onward, active. Both attendance_type=يوميات and overtime_eligible=true. The predecessor ending is a **rate amendment**, not evidence of termination. July payroll projections have 1+30 employed days and 12+312 required hours. No seeded employment gap, leave or termination is recorded. Actual client hire, enrolment and termination dates are **not established**: Run-01 REPORT:105 / OWNER-DISCUSSION:70 explicitly identify hire-date convention and client-data uncertainty. Workbook descriptions and zeros cannot settle these facts.

Code: [assessment.service.ts:210](../../../../../../api/src/money/payroll/ss/assessment.service.ts:210) counts distinct eligible dates across contracts; [assessment.service.ts:596](../../../../../../api/src/money/payroll/ss/assessment.service.ts:596) handles approved coverage override, enrollment flag, monthly-like category/first month, and daily threshold; shares follow coverage. [compute.ts:1990](../../../../../../api/src/money/payroll/run/compute.ts:1990) handles person-level negative net and halts unresolved cases. Snapshot negative_net_policy=halt. The SS rule row is listed above.

### Root cause, classification and resolution

The representation-dependent Excel counter is proved erroneous as a measure of attendance: replacing typed zeros with blanks changes the deduction without changing any work. E16 is the direct source witness: blank attendance, no deduction. **That does not prove E27's true SS obligation is zero.** The established monthly-salaried branch in current code does not require attendance; PD-715's universal wording (“a contract with zero qualifying attendance takes no deduction”) is broader than both code and the SS chapter.

Project-stated Jordanian practice, **not an independent legal opinion**: PRD §5.5.6 (`docs/PRD.md:1809–1844`) and BR-9a/e (`docs/requirements.md:307–311`) say continuing monthly-salaried staff remain covered regardless of days, first month needs 16+, daily/hourly/piece staff need 16+, and a legally due deduction exceeding pay requires a reasoned negative-net decision. The PRD explicitly flags its classification of shifts/lump sum as a reading; it does not establish this person's legal employment category. The documents do not settle E27's actual contract, absence/leave/suspension circumstances or any legal effect of them. No rule of law was invented or a legal source used to override project evidence.

**Classification:** Excel error in the attendance counter; unresolved client employment/coverage circumstances. Correct zero SS is verified **for these seeded daily contracts only**. Recommend obtaining the actual contract/category, dates and SS enrollment status, then applying the existing appropriate coverage branch. If monthly and continuing employment is confirmed, 59.6250 may be due despite zero earnings and the proper result is a halt/authorized carry-forward/employer-absorb/suspension decision, not automatically −59.625 net or automatic zero SS. Do not modify behavior just because of PD-715.

**Other employees / clients:** A positive-hours counter substituted for the existing 30-day COUNT would change July coverage only for E27 (SS −59.6250, net +59.6250 relative to Excel); all other 39 have a 0 JOD counter-only change, including E16. This is a diagnostic, not a recommended statutory counter. Changing real type/dates is person-specific. A universal zero-attendance exemption would affect any continuing monthly worker in every client inheriting the system SS rule and contradict its monthly branch. The exact other-client populations are not in these snapshots; profile inheritance is enumerated below.

## G-37 — E18 rest work: 181.1129 versus 220.1764

### Original formulas and exact inputs

```excel
SALARY!AL44 =IF(NOT(ISBLANK(E44)),VLOOKUP(E44,E$4:AK$25,33,0),"0")
SALARY!AQ44 =الدوام!ED19
الدوام!ED19 =SUM(CY19:EC19)
SALARY!AY44 =IF(AU44="شهري",(AQ44)*(C44/(8*$A$3)*1.5),IF(AU44="شفتات",(AQ44)*(C44/(8*$A$3)*1.25),AQ44))
```

Verbatim formula values in the blocks use the cell label before the `=` as a locator, not as part of the Excel expression. Inputs: C44=945.60; AU44=شفتات; A3=31; E44=B1; pattern B1 is SALARY row 8; AK8 `=SUM(F8:AJ8)`=204; AL44=204. B1 has fifteen 12-hour work days and four 6-hour handover days: 15×12+4×6=204. Denominator used in AY is **8×31=248**, not AL44. The formula's shifts multiplier is literal **1.25**.

All nonzero rest inputs: SALARY!K44 (6 Jul)=12, L44 (7 Jul)=6, Y44 (20 Jul)=12, Z44 (21 Jul)=8. Corresponding K8/L8/Y8/Z8 roster cells are blank, interpreted as no required hours by the rest classifier. `الدوام!DD19`, `DE19`, `DR19`, `DS19` reproduce 12/6/12/8; all other CY19:EC19 contributions are zero. Thus AQ44=38. These dates include Mondays/Tuesdays: **rest work is not Friday allowance**. Friday!AU43=0 / SALARY!AP44=0 for this shifts employee; BR-6's monthly-only unworked rest allowance does not determine this premium.

### Independent arithmetic and reconciliation

| Step | Excel | Equal-quantity basic-denominator alternative | Actual snapshots |
|---|---:|---:|---:|
| Rest quantity h | 12+6+12+8=38 | 38 | 0 payable/classified rest h |
| Monthly salary | 945.60 | 945.60 | contract monthly 945.6000 |
| Denominator h | 8×31=248 | B1 required 204 | projection 734400 s÷3600=204 |
| Base hourly JOD | 3.81290322580645… | 4.63529411764705… | same 4.635294117647… basic rate |
| Rest multiplier | 1.25 | 1.25 | winning rule 1.50 |
| Exact result | 181.112903225806… | 220.176470588235… | no rest-work line |
| T4 result | 181.1129 | **220.1764** | **0.0000** |
| Denominator-only difference | — | exact +39.063567…; separately truncated lines +39.0635 | not a posted rate-only discrepancy |

The originally quoted 39.06 is correct to two decimals. It is not an attendance reconciliation. At the seeded global multiplier, **38×945.6÷204×1.5=T4 264.2117**, so restoring only these hours would still not yield 220.1764. Correcting that multiplier to 1.25 would lower this conditional rest line by 44.0353 JOD (posted-line difference).

DB: E18 contract `01M43RFT87AV4TW7YVY363M8XD`, monthly 945.6000, attendance_type shifts, effective July 1 onward, active. Projection B1 dates/quantities match the workbook's 204-hour denominator. Four rest-day attendance records exist with device seconds 43500 /22560 /42540 /28980; all out_of_roster=true, accepted_at=null, payable_seconds=0; their classifications have actual/rest seconds 0. This explains the **snapshot's absent rest line** without inventing missing inputs. Run-01 F-02/F-03 identify the acceptance-before-final-sign workflow; this lane does not reclassify or repair it.

Code: [inputs.ts:1051](../../../../../../api/src/money/payroll/run/inputs.ts:1051) projects required seconds; [compute.ts:632](../../../../../../api/src/money/payroll/run/compute.ts:632) passes the resolved multiplier; [premiums.ts:59](../../../../../../api/src/money/payroll/templates/premiums.ts:59) derives shifts denominator from required seconds; [premiums.ts:190](../../../../../../api/src/money/payroll/templates/premiums.ts:190) pays rest hours ×basic hourly×resolved multiplier. It does **not** use `ot_rule.premium_denominator` for rest work. Shifts and rest rule rows are in the common table. Thus changing an OT denominator parameter would not make this rest calculation divide by 248.

### Root cause, classification and resolution

The **mathematical** cause of 181.1129 versus 220.1764 is exactly the denominator. Whether 248 is a copied formula accident or an agreed Phosphate premium wage base is **not proved by the cells**. All ordinary shifts rows use that same premium base. BR-3 and PD-383/429/717 judged it an accident; their disposition does not supply signed contract evidence, and the owner has reopened it.

For E18 specifically, Excel's effective premium is **1.25×204÷248=1.028225806… times basic hourly pay**: it is above the basic rate, albeit only by 2.82%. The economic argument “premium below basic” therefore does not prove an E18 error. For 168-hour crews the ratio is 0.8467741935…, below basic. This makes the client decision consequential across crews, not grounds to assume its answer.

**Classification:** unresolved client premium-base business rule, plus documented QA rest-multiplier configuration mismatch; no confirmed implementation defect. Recommend confirming the agreed premium base (required-hours or 8×calendar-days) and shifts rest factor with the client/payroll owner, then separately repairing attendance via the orchestrator's existing workflow. Preserve both computations. If the client confirms 248, first design an explicit rate policy with invariant handling; do not simply alter all formulas or silently bypass the guard. If required-hours is confirmed, correct the client's targeted rest rule to 1.25 in a future authorized environment; do not rewrite frozen July payroll here.

**Other employees:** At workbook quantities, changing rest from ÷248 to ÷required while keeping ×1.25 increases E10 **94.0179**, E15 **160.2650**, E18 **39.0636**, E28 **66.0800**, E32 **11.0916** JOD (rounded exact deltas; table in appendix includes original and alternative totals). Other 35 source employees have a 0 JOD rest-denominator-only effect, including monthly E04 and all daily staff. Combined gross/net-before-tax effect is approximately 370.52 JOD; this is conditional, not payable authority. GAS shares the same documented shifts-premium issue (PD-429); the core shifts/rest pricer is used across clients. Current snapshot sharing and draft profiles are listed below.

## G-38 — daily-wage “×1.5”: the base was misidentified

### Original formulas and all daily-wage people

For E12 (`SALARY!AU38=يوميات`), original `AY38` is:

```excel
=IF(AU38="شهري",(AQ38)*(C38/(8*$A$3)*1.5),IF(AU38="شفتات",(AQ38)*(C38/(8*$A$3)*1.25),AQ38*1.5))
```

E16 `AY42` is the identical expression with every row reference 42. `AW38`/`AW42` have the same daily override on **AN** (OT): `AN38*1.5` / `AN42*1.5`. All other five daily rows' AY formulas end with **`AQrow`** and AW formulas end with **`ANrow`**, with no salary/rate denominator in the daily branch. Full formulas for all seven are verbatim in the appendix.

| Alias / SALARY row | C salary JOD | E pattern / AL hours | AN OT h | AQ rest h | Excel daily rest rule / AY |
|---|---:|---|---:|---:|---|
| E05 /31 | 1170 | F /228 | 0 | 0 | flat 1.00 JOD/h →0 |
| E12 /38 | 758 | T /324 | 0 | **48** | flat 1.50 JOD/h →**72** |
| E16 /42 | 450 | T /324 | 0 | 0 | flat 1.50 JOD/h →0 |
| E22 /48 | 2882.0000000000005 cached | MM /248 | 0 | 0 | flat 1.00 JOD/h →0 |
| E27 /53 | 795 | T /324 | 0 | 0 | flat 1.00 JOD/h →0 |
| E37 /63 | 872.5000000000001 cached | KK /264 | 0 | 0 | flat 1.00 JOD/h →0 |
| E40 /66 | 1131 | MM /248 | 0 | 0 | flat 1.00 JOD/h →0 |

A3=31; neither A3 nor C/AL enters a daily AY branch. E12 `AQ38 =الدوام!ED13`; `ED13 =SUM(CY13:EC13)`; DZ13/EA13/EB13/EC13 (28–31 July) each contribute 12. Source attendance AG38/AH38/AI38/AJ38=12 each; pattern T row 13 has AG13:AJ13 blank; its first 27 days are 12 hours each, so AL38=27×12=324 and AM38=324. E16 has blank F42:AJ42 and zero AQ42. The slight binary-floating cache tails on C48/C63 have no four-decimal effect; they are disclosed rather than treated as contractual rate differences.

### Independent arithmetic, implementation and DB

| Interpretation (48 E12 hours, held constant) | Arithmetic | T4 JOD | Difference against Excel 72 |
|---|---|---:|---:|
| Actual workbook | 48×1.50 **JOD/h** | **72.0000** | 0 |
| Earlier summary's alternative | 48×1.00 **JOD/h** | 48.0000 | −24.0000 |
| Written basic-rate ×1.0, exact workbook equivalent | 48×(758÷324)×1.0 | 112.2962 | +40.2962 |
| Written basic-rate ×1.0, rounded QA daily rate | 48×(18.7160÷8)×1.0 | **112.2960** | **+40.2960** |
| Change only configured multiplier to 1.5 | 48×(18.7160÷8)×1.5 | **168.4440** | **+96.4440** |
| Actual supplied snapshot | no accepted rest hours /no rest line | **0.0000** | −72.0000 quantity effect, not a multiplier test |

The exact workbook-equivalent 112.296296… displays **112.2963** when rounded, and posts 112.2962 when truncated. The core point is independent of that 0.0001 distinction. The 24.00 statement is a valid comparison of **flat 1.00 versus flat 1.50**, but an invalid description of the implemented basic×1.0 comparison. The worksheet's 1.50 rate is only ~0.64116× E12 basic hourly (758/324), not 1.5×. For E16 it would be 1.08× basic hourly (450/324); two people sharing this formula cannot both have the same basic multiplier.

Code: [daily-wage.ts:32](../../../../../../api/src/money/payroll/templates/pay-model/daily-wage.ts:32) returns `pay_rate/day_divisor` for personal_flat_day; [premiums.ts:84](../../../../../../api/src/money/payroll/templates/premiums.ts:84) chooses that daily base; [premiums.ts:190](../../../../../../api/src/money/payroll/templates/premiums.ts:190) multiplies rest hours by that base and rest multiplier. There is no hard-coded daily factor 1.0: the resolved rule supplies it. The snapshot supplies **1.5 globally**, so the seeded system cannot be described as tested at ×1.0.

E12 successor contract `01M464Y2EN692RP2HWJQ8C7KY3` has daily pay_rate=18.7160, day divisor 8 →stored basic unit_rate=2.33950000000000000000. The July-1 predecessor still has daily pay_rate=758 →unit_rate=94.75 and **12h basic=1137.0000**. This known rate-entry residue is not part of a rest multiplier gap. Latest successor slip basic=701.8500, SS=56.8500, net=645.0000; combined source-person net across both slices=1782.0000. E12 rest-day records 28–31 July have device seconds 46920/47220/47220/47160, out_of_roster=true, accepted_at=null, payable=0. No rest line in either snapshot. E16 successor rate=11.1111 →basic hourly=1.3888875, quantity 0 and net 0. E22 is not seeded in either snapshot; the other six source daily staff are seeded.

### Which explanation is supported?

* **Contract type alone:** disproved as a full explanation. All seven AU values are daily, but two rows alone override both OT/rest flat rate. E27 shares pattern T and has flat 1.00; the pattern alone does not select 1.50.
* **Personal/client policy:** plausible and explicitly represented as case D5 (`docs/requirements.md:518`) and as the motivation for person-resolvable rest rules (`docs/PRD.md:822–825`, 1087). That document calls them personal deals. It is not a signed client agreement and its “×” wording misstates the source rate base. Historical 5 Oct owner note says keep written rule and leave a note; the present reopening supersedes that closure as proof of correctness.
* **Incorrect worksheet formula:** not established. E12/E16 share matching deliberate-looking override branches on two premium columns. E16 currently has no monetary effect. No broken reference, quantity mistake or stale cache was found in these cells.
* **Missing configuration/capability:** A-10 **can express `rest_day_multiplier.multiplier=1.5000`**, scoped to client/site/attendance type/person (BR-25). But [rest_day_multiplier.ts:5](../../../../../../packages/contracts/src/rules/templates/rest_day_multiplier.ts:5) declares only enabled and multiplier, and the DB template schema agrees: **no flat JOD/hour variant**. Setting 1.5 cannot reproduce 1.50 JOD/hour at E12's basic rate. A person-specific compensating fraction (~0.6411626 at the rounded rate) could approximate one month, but would drift with rate changes and must not be used as an invented contract. OT has a flat_per_hour option; rest does not. PD-438 acknowledges the analogous flat-1.00 Golden rule as an accepted file difference rather than implementing it.
* **Misread requirement:** confirmed in the comparison language. BR-2's “plain personal rate” means basic hourly×1.0 in spec §2.4; Excel's naked `AQ` means a flat 1 JOD/hour. They are different units/bases.

Workbook notes review: there are **no cell comments** anywhere in the workbook. Friday headers show dates, attendance counts and Friday ratio columns F1–F6; its row AU totals are allowances, not a price declaration for worked rest hours. No header/comment establishes a universal Phosphate ×1.5 daily policy or explains these personal flat rates. Source formula evidence is stronger than a fabricated policy explanation.

**Classification:** unresolved business rule (personal flat rates versus basic-rate premiums); QA configuration mismatch; conditional model gap if flat rates are accepted. No confirmed implementation defect without acceptance of that policy. Recommend the owner choose flat 1.50 for E12/E16, flat 1.00, or basic×1.0 using actual contract daily rates; document the rate basis and scope. If flat is confirmed, the orchestrator should design explicit flat-rest configuration and a regression spec; do not alter daily base pay to force a rest result or change a multiplier to mimic this one month.

**Conditional red spec:** in a payroll premium unit spec, daily rate 18.7160/day, divisor 8, accepted rest 48h, explicit flat-rest policy 1.50 JOD/h →exact/posted 72.0000, while basic remains 2.3395 JOD/h. Include a second employee with daily rate 11.1111 and nonzero rest, who also receives 1.50 per hour, and a rate-change window preserving that flat rate. Existing `premiums.ts:190` would pay 168.4440 if misconfigured as multiplier 1.5; existing strict schema refuses a flat variant. This is a proposed spec **after a business decision**, not a claimed current defect or a test run in this lane.

**Other employees / clients:** For July only E12 has nonzero daily rest; E05/E16/E22/E27/E37/E40 each have **0 JOD** current-period rest effect. E16's override is a latent future effect; the five flat-1.00 rows are also latent mismatches against basic-rate premiums. All seven daily OT quantities are zero in the workbook, so accepting the analogous flat OT rate adds 0 JOD in this source month. At equal 48h, a person-targeted flat1.50→flat1.00 decision lowers E12 by24; basic×1.0→flat1.50 lowers E12 by40.2960 at the QA rate. A global multiplier change would affect other types (including E04 and all shifts); use client/person scope. Golden shares the flat-rest model limitation in PD-438. Other draft client configurations share the multiplier template but have different rate models; do not infer equal JOD impact.

## G-39 — E18 overtime: denominator, hours, authorization and rounding

### Original formula and independently reproduced workbook quantity

```excel
SALARY!AN44 =الدوام!CW19
الدوام!CW19 =SUM(BR19:CV19)
SALARY!AW44 =IF(AU44="شهري",(AN44)*(C44/(8*$A$3))*1.25,IF(AU44="شفتات",(AN44)*(C44/(8*$A$3))*1.25,AN44))
```

Inputs: C44=945.60, A3=31, AU44=shifts, AN44=21, E44=B1, AL44=204; OT factor literal1.25. No allowance enters AW. Source basic formula AV44 prices AM44×(C44/AL44), with AM44=204, so the basic base is independently 945.6/204.

| Day | Actual input | Required input | Original OT contribution |
|---|---|---|---|
| 15 Jul | T44=17 | T8=12 | الدوام!CF19=5 |
| 18 Jul | W44=20 | W8=12 | CI19=8 |
| 19 Jul | X44=12 | X8=6 | CJ19=6 |
| 26 Jul | AE44=8 | AE8=6 | CQ19=2 |

All other BR19:CV19 contributions zero. OT=5+8+6+2=21. The original day formulas in the appendix use `IF(roster="PH",0,IF(roster=0,0,IF(actual>=roster,actual-roster,0)))` implemented through INDEX/MATCH. Thus rostered-day excess is counted; rest work is separate; a 6-hour handover day's threshold is **6**, not a universal 8/12. No ROUND/TRUNC time function appears in these formulas. Whole/fractional hour inputs are already credited quantities; the workbook does not establish a uniform punch-to-hour rounding rule.

### Reconciliation at equal quantities, then the actual snapshot

| Step | Arithmetic | Exact / T4 money |
|---|---|---|
| Excel original | 21×945.60÷(8×31)×1.25 | 100.088709677419… /100.0887 |
| Required-hours alternative | 21×945.60÷204×1.25 | 121.676470588235… /**121.6764** |
| Denominator-only difference | alternative minus original, both 21h | exact +21.587760910815…; difference of posted T4 lines **+21.5877** (rounded exact difference is +21.5878) |
| Quantity/authorization change | 21h→14.25h at the required-hours rate | 121.6764→82.5661; posted-line difference **−39.1103** |
| Observed combined discrepancy | 82.5661−100.0887 | **−17.5226**, not +21.5877 |

Latest E18 OT line `01M46DQB3KKRP0BR2JPGTRD2HV`: quantity_seconds=51300, unit_rate=`4.63529411764705882352`, exact_amount=`82.56617647058823529411`, amount=82.5661. Reproduction: **51300÷3600×945.6÷204×1.25**. An additional informational unauthorized line has 42300 s/11.75h, null unit_rate, amount0. Overall classified overtime=93600s/26h. This is distinct from the 21h workbook quantity.

Authorized snapshot OT: July15 1800s/.5h; July18 27900s/7.75h; July19 21600s/6h →51300s. Unauthorized: July5 6h; July14 .25h; July16 4.75h; July19 .25h; July30 .5h →11.75h. Current authorization rows cover July15 ceiling5h, July18 ceiling8h, July19 ceiling6h and July26 ceiling2h; the first .5h/7.75h/6h respectively fit those ceilings, while July26 has no snapshot OT to pay. The workbook contains no separate authorization ledger.

The 6.75h difference between workbook OT and **paid** OT is not proof of one missing block: the day-by-day appendix exposes both missing/inconsistent attendance and extra unauthorized OT. July15 workbook actual17 versus snapshot12.5; July26 actual8 versus payable1.75; July5 workbook6 versus payable12; July16 workbook12 versus payable16.75. Workbook required hours and the projected denominator agree at204; the actual daily inputs do not. Run-01 F-04/F-11 report these source/reader problems. No rate formula change cures them.

Code: [roster-comparison.ts:49](../../../../../../api/src/operations/classification/sources/roster-comparison.ts:49) applies min(actual,roster), max(actual−roster,0), and a separate rest bucket; authorization split is [third-pass-authorisation.ts:126](../../../../../../api/src/operations/classification/third-pass-authorisation.ts:126). [premiums.ts:96](../../../../../../api/src/money/payroll/templates/premiums.ts:96) calculates required-hours×premium/basic denominator ratio; the stored ratio1/1 yields204. [premiums.ts:145](../../../../../../api/src/money/payroll/templates/premiums.ts:145) selects authorized seconds, multiplier variant and1.25, with no base override. [line-builder.ts:24](../../../../../../api/src/money/payroll/templates/line-builder.ts:24) stores exact amount at20dp then truncates money to4dp. It does not round21h or14.25h inside the money formula. The persisted OT unit_rate is the **base** hourly rate; 1.25 is applied to exact_amount separately.

### PD-697 and the remaining root cause

Snapshot uses historical quarter-rounded payable seconds: July15 device44580→45000; July18 71400→71100; July19 43740→44100. Its legacy rounding note exactly matches the marker ignored by current code. A **conditional calculation on just these already available records**, with the same roster and current authorization ceilings, gives exact OT authorization `(44580−43200)+(71400−43200)+min(43740−21600,21600)=51180s`, or14.216666…h; at the required-hours rate T4=**82.3730**, −0.1931 versus historical82.5661. All E18 adjustments in the snapshot are zero-delta grace rows. This isolates rounding on that subset; it is **not** a completed current rerun, does not restore missing days or accept withheld rest, and does not validate source punch intervals. Closed results remain frozen under PD-697.

**Root cause / classification:** +21.5877 is a correctly reproduced denominator-only conditional difference; −17.5226 is the observed historical line difference combining quantity/authorization and denominator. Rounding affects quantity independently. The contract rate is monthly945.6 and required denominator204 in QA, but the source provides no signed premium-base contract. BR-3/PD-383/429 are the intended generic policy; the owner has reopened whether it is true for this client. Therefore classify the premium-base choice as **unresolved business rule**, and the historical quantities/rounding as environment/configuration/source-data discrepancies already evidenced, not a new confirmed calculator defect.

Recommend settle the client premium basis and actual authorized quantities separately, then have the orchestrator verify an exact-second open-period run. Do not claim +21.5877 as the observed snapshot overpayment or sum it with the rest difference as a completed payroll correction. If 248 is affirmed, existing ratio1/1 and denominator guards need an explicit policy decision; if204 is affirmed, keep the pricer and correct the inputs/authorization evidence.

**Other employees:** Holding workbook hours and factor1.25 constant, changing OT ÷248→÷required affects E06 +125.2698, E09 +13.4205, E10 +15.6696, E14 +45.4407, E15 +20.0331, E17 +37.2614, E18 +21.5878, E26 +9.5983, E28 +28.7524, E30 +116.3801, E33 +59.8207, E35 +95.2736, E36 +8.6831 JOD (rounded exact differences). Other27 have0 denominator-only OT effect. Appendix gives all original/alternative amounts; JSON also stores differences between separately truncated lines. There are **14 unique shifts premium recipients** when rest-only E32 is included, whereas PD-429's prose says13. This report enumerates original cells rather than adopting that count. GAS shares the same conceptual denominator divergence; Golden's290 OT base_override is a different policy and must not be overwritten.

## Other-client sharing and scope of any future resolution

Only PHOSPHATE/PH-001 is instantiated in the supplied QA snapshots. Consequently **no claim about other live clients' applied rules, headcount or JOD totals** can be made from them. However, these exact system rules target legal entity TAJWAL without a client filter; any other site using that system set and lacking a more specific winner would inherit them. Person/site-targeted configuration avoids changing all such clients.

| Snapshot configuration | Status / actually used by PH-001? | Shares relevant template / stored policy |
|---|---|---|
| System rule set version2 | Active /yes, no site profile | shifts +daily templates, rest multiplier1.5, OT1.25/basic ratio1:1, SS by type16/registered wage |
| PHOSPHATE profile | Draft /no | rest multiplier1.25; OT1.25/ratio1:1; SS daily threshold8/full_salary |
| MAINT profile | Draft /no | same rest/OT/SS templates; rest1.0; OT1.25/ratio1:1; SS threshold15 with gte/full_salary |
| GOLDEN profile | Draft /no | same rest/OT/SS templates; rest1.0; OT1.25 with base_override290; SS16/registered wage; known accepted flat-rest difference PD-438 |
| SHUTDOWN profile | Draft /no | same generic rest/OT/SS templates; rest1.5; OT1.25/ratio1:1; SS16/registered wage. Its flat_cycle pay model does not price premiums, so a shared multiplier alone does not imply money impact. |

Common template IDs: rest `fc19d931faafa0535416d4c622` version1; OT `ad6a81ccb01f42b874f42647c8` version2; SS `3c8b6acfafaf0ecae5544a3208` version2. Draft-profile rules have placeholder `$PROFILE` targeting and are not evidence of applied customer choices. Documents additionally identify GAS/Phosphate shifts as the BR-3 cohort; those GAS client assignments are **not present in these two databases**. No global change or business-policy dispatch is recommended without confirmed client scope.

## Owner questions — each has a decidable JOD consequence

1. **E27 actual employment/SS category:** confirm from the real contract and SS enrollment record: (A) attendance-based daily with no qualifying July days →SS0/net0 under the documented default; (B) continuing monthly-salaried, enrolled on795 →employee SS59.6250/employer display113.2875, zero earnings triggers a negative-net decision; (C) actual termination/unpaid suspension/new-hire circumstances →supply effective dates and accepted coverage policy before selecting A/B. For B choose carry-forward59.6250, employer-absorbs59.6250 or documented suspension; never use typed zeros as the decision. QA July1 dates are insufficient evidence. Does the client really classify the adjacent “مقطوع” description as monthly employment, or does AU's “daily” classification govern?
2. **Phosphate shifts premium basis and rest factor:** on the same38 rest hours/21 authorized OT hours, choose (A) required204 and rest1.25 →rest220.1764/OT121.6764; (B) salary/(8×31) and rest1.25 →rest181.1129/OT100.0887. A adds posted-line rest39.0635/OT21.5877 versus B. Separately confirm rest1.25 rather than seeded1.5 (264.2117 at38h). Obtain contractual/rate-policy evidence for the choice, including168h crews where B's effective premium is below basic. Existing denominator configuration checks do not automatically authorize B.
3. **E12/E16 special rest rate:** is the agreement (A) flat1.50 JOD/h →E12's48h pay72.0000, (B) flat1.00 →48.0000, or (C) basic hourly×1.0 →112.2960 at the QA successor daily rate18.7160? Differences against A are −24.0000/+40.2960. E16 currently0 under every option but must be specified for future worked rest. Are the five other daily rows flat1.00 or basic-rate premiums? Basic×1.5 is a fourth, distinct policy (168.4440 for E12), not a way to express A. Confirm actual daily contract rates separately from QA's derived entries.
4. **E18 payable/authorized July evidence:** accept the currently evidenced authorized51300s →historical OT82.5661, or confirm the workbook21h and repair/authorize underlying segments →required-base OT121.6764 (difference+39.1103). At the currently available punch subset, exact durations with the same ceilings give82.3730; a full exact-second rerun remains unverified. Confirm the source of the missing/inconsistent dates and whether the four withheld rest days are authorized attendance; their potential rest money is181.1129/220.1764/264.2117 depending on question2. No fabricated hours or post-close direct editing.

## Proposed decisions and regression handoff

**PROPOSED-PD:** Reopen G-36–G-39 as evidence/reconciliation questions. PD-715 is not a universal zero-attendance SS rule; assess actual employment type/tenure/enrollment and separate coverage from negative-net handling. PD-717's220.1764 and the OT+21.5877 are equal-quantity alternatives, not posted results in these snapshots. Daily source AQ×1.5 is a flat1.50 JOD/hour rate; AQ is flat1.00. Do not label either as a multiplier on basic hourly wages. Record the client's confirmed rate basis, scope and supporting evidence before any formula/configuration change.

No confirmed product implementation defect was established in this lane, so no product RED/GREEN test or fix is claimed. Conditional red spec for a confirmed flat-rest agreement is given under G-38. Further witnesses after owner decision: continuing monthly zero-attendance SS still covered and negative-net routed; daily zero-attendance below threshold; shifts required204/38h rest1.25 →220.1764; shifts required204/21h authorizedOT1.25 →121.6764; exact seconds preserved with no explicit rounding; legacy closed snapshots unchanged. Orchestrator should implement/execute any new specs and fixes in its dispatched lane.

No UI driving, reusable action addition or shared-action change occurred. No migration, seed, recompute, close, settlement or dispatch was performed. Financial investigation verification and build-check outcomes are recorded in [REPORT.md](REPORT.md).
