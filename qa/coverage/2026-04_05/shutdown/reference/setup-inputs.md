# Shutdown setup inputs for the UI lane

Subset contracts only; expected money covers all 446 distinct people. Workbook/written rules define amounts. P-9/P-2/P-12 source files below were read only for setup steps and field names.

## Client, site, project, departments and jobs

- Client: OMCO shutdown («كشوفات التشفيت اومكو»). GAS May lists legal employer شركة العطارات للتشغيل والصيانة (OMCO), matching the Maint May client; use same legal entity as working assumption.
- Site: absent from Shutdown workbook. Attarat is plausible from same client, but Maint's MHD صيانة — العطارات is its maintenance site, not proof of this shutdown site (OR-SHUT-02).
- Project: one free-date OMCO shutdown cycle, 2026-04-13–2026-05-17.
- All (Salary)!C is job title, not department. DATA!AR has 16 section/package-like raw values with no payroll-department map. Create temporary department Shutdown and preserve raw DATA!AR as package reference pending OR-SHUT-01.

DATA!AR raw values → normalized:

| Raw | Normalized |
|---|---|
| amco-outage4-2026 | amco-outage4-2026 |
| amco-smc2 4-2026 | amco-smc2 4-2026 |
| BMD -DROPPING CHUTES INSULATION WORK G2 | bmd -dropping chutes insulation work g2 |
| bmd -jey &abdel | bmd -jey &abdel |
| bmd asfour &eng laith | bmd asfour &eng laith |
| bmd asfour &eng laith group 3 | bmd asfour &eng laith group 3 |
| bmd eng mutaz | bmd eng mutaz |
| bmd habashna &zebn & eng laith group 2 | bmd habashna &zebn & eng laith group 2 |
| bmd night shift om106240 | bmd night shift om106240 |
| EMD 4-2026 | emd 4-2026 |
| ENG MUTAZ -G1 WELDING | eng mutaz -g1 welding |
| IMD 4-2026 | imd 4-2026 |
| iti scaffolding april 2026 | iti scaffolding april 2026 |
| lift operator april 2026 | lift operator april 2026 |
| mhd p.o :om106252 | mhd p.o :om106252 |
| MHD-HK | mhd-hk |

All (Salary)!C raw job titles → normalized:

| Raw | Normalized |
|---|---|
| 0 | 0 |
| builder | builder |
| Fabricater | fabricater |
| fabricater | fabricater |
| gass cuter | gass cuter |
| Helper | helper |
| HK | hk |
| HSE | hse |
| insulation | insulation |
| lp welder | lp welder |
| Mechanical ELECTRIC | mechanical electric |
| Mechanical technician | mechanical technician |
| PIPE FITTER | pipe fitter |
| RIGGER | rigger |
| SCAFFOLDER | scaffolder |
| SUPER BMD | super bmd |
| SUPER WELDER HP | super welder hp |
| WELDER | welder |
| Welder | welder |
| WELDER HP | welder hp |
| WELDER LP | welder lp |
| اداري | اداري |

## One-cycle UI workflow

1. P-9 P09FreeDateCycle.tsx: declare kind=free_date, period_start=2026-04-13, period_end=2026-05-17, pay_model_rule_id=flat_cycle, declared_standard_day_hours=12, work_package_ids, and advance_batch_id. Fields also include end_mode.
2. Add one participant/contract per person with employment_contract_id, person_id, work_package_id, routing, personal_daily_rate, rate_source_document_key. Use one dated rate change on the same contract for twins.
3. Run P-2 once with pay_cycle_id and version_kind; PD-399 prices both halves. Expected slips: April 13–30 and May 1–17, one per run/contract/half. Do not create independent April and May P-2 runs.
4. After first cycle compute, enter positive AS as one P-7 deduction per person; reason/evidence still requires OR-SHUT-AS. The P-9 advance batch carries each person's AR input before compute.
5. P-12 P12SettlementAssembly.tsx assembles one settlement per person with person_id and pay_cycle_id, then POST /settlements/:id/settle. Verdict = both halves' gross less AR, AS and tax; trunc once to 2 decimals.

## Contract input table (subset)

CONVENTION START = earlier of memo start and first worked day; no memo = first worked day. All contract ends = 2026-05-17. Rate unit = JOD/day; each hour is day rate/12. RATE-MISSING for blank paid D: use memo rate, then DATA rate, then normalized-job median; mismatch to workbook is OR-SHUT-RATE, not a product gap.

| Alias | Row(s) | Start | End | Normalized job | Workbook D / rate system receives (JOD/day) | Twin date / old→new | SHUT-12D segments | AR | AS | BA / routing | Vouchers / aggregate |
|---|---|---|---|---|---|---|---|---:|---:|---|---|
| S001 | 2 | 2026-04-27 | 2026-05-17 | hk | D2 17 / 17 | no rate change | 2026-04-27..2026-05-03, 2026-05-04..2026-05-06 | 0 | 0 | نقدي | none; aggregate=0 |
| S002 | 3 | 2026-04-20 | 2026-05-17 | helper | D3 20 / 20 | no rate change | 2026-04-20..2026-05-09 | 60 | 5 | علاونة | 2026-04-24:20 #21176; 2026-05-09:20 #920; aggregate=40 |
| S003 | 4 | 2026-04-26 | 2026-05-17 | fabricater | D4 40 / 40 | no rate change | 2026-04-26..2026-05-08 | 0 | 0 | علاونة | none; aggregate=0 |
| S004 | 5 | 2026-04-26 | 2026-05-17 | welder lp | D5 40 / 40 | no rate change | 2026-04-26..2026-05-11 | 100 | 0 | علاونة | 2026-05-09:50 #915; aggregate=50 |
| S005 | 6 | 2026-04-28 | 2026-05-17 | hk | D6 20 / 20 | no rate change | 2026-04-28..2026-05-09 | 40 | 0 | علاونة | 2026-05-09:20 #730; aggregate=20 |
| S007 | 8 | 2026-05-06 | 2026-05-17 | welder | D8 40 / 40 | no rate change | 2026-05-06..2026-05-11 | 0 | 0 | علاونة | none; aggregate=0 |
| S009 | 10 | 2026-04-26 | 2026-05-17 | scaffolder | D10 45 / 45 | no rate change | 2026-04-26..2026-05-11 | 50 | 0 | نقدي | 2026-05-01:50 #21610; aggregate=50 |
| S011 | 12 | 2026-04-27 | 2026-05-17 | scaffolder | D12 40 / 40 | no rate change | 2026-04-27..2026-05-17 | 150 | 0 | علاونة | 2026-05-01:50 #21560; 2026-05-09:50 #836; 2026-05-15:50 #993; aggregate=150 |
| S012 | 13 | 2026-04-19 | 2026-05-17 | rigger | D13 45 / 45 | no rate change | 2026-04-19..2026-05-15 | 400 | 0 | نقدي | 2026-04-24:50 #21165; 2026-05-09:50 #715; 2026-05-15:50 #972; aggregate=150 |
| S013 | 14 | 2026-04-26 | 2026-05-17 | welder | D14 40 / 40 | no rate change | 2026-04-26..2026-05-10 | 100 | 0 | علاونة | 2026-05-09:50 #767; aggregate=50 |
| S014 | 15,16 | 2026-04-20 | 2026-05-17 | scaffolder, helper | D15 40 / 40; D16 20 / 20 | 2026-04-29 20→40 | 2026-04-20..2026-05-11 | 70 | 0 | علاونة; علاونة | 2026-04-24:20 #21171; 2026-05-09:50 #928; aggregate=70 |
| S015 | 17 | 2026-04-26 | 2026-05-17 | mechanical technician | D17 40 / 40 | no rate change | 2026-04-26..2026-05-11 | 100 | 0 | علاونة | 2026-05-09:50 #718; aggregate=50 |
| S017 | 19 | 2026-04-23 | 2026-05-17 | welder hp | D19 80 / 80 | no rate change | 2026-04-23..2026-05-09 | 100 | 0 | علاونة | none; aggregate=0 |
| S022 | 24 | 2026-04-24 | 2026-05-17 | welder lp | D24 40 / 40 | no rate change | 2026-04-24..2026-05-13 | 100 | 0 | علاونة | 2026-05-09:50 #747; aggregate=50 |
| S027 | 29,30 | 2026-04-26 | 2026-05-17 | mechanical technician, helper | D29 20 / 20; D30 40 / 40 | 2026-04-28 40→20 | 2026-04-26..2026-04-28 | 0 | 0 | علاونة; علاونة | none; aggregate=0 |
| S041 | 44 | 2026-04-13 | 2026-05-17 | fabricater | D44 45 / 45 | no rate change | 2026-04-13..2026-04-23, 2026-04-24..2026-05-12 | 200 | 0 | علاونة | 2026-04-16:50 #20288; 2026-04-24:50 #21109; 2026-05-09:50 #663; aggregate=150 |
| S044 | 47 | 2026-04-19 | 2026-05-17 | insulation | D47 40 / 40 | no rate change | 2026-04-19..2026-05-09, 2026-05-10..2026-05-14 | 210 | 0 | علاونة | 2026-04-24:50 #21186; 2026-05-09:50 #851; 2026-05-15:60 #960; aggregate=160 |
| S046 | 49 | 2026-04-19 | 2026-05-17 | welder hp | D49 80 / 80 | no rate change | 2026-04-19..2026-05-10 | 200 | 0 | علاونة | 2026-04-24:50 #21154; 2026-05-09:100 #714; aggregate=150 |
| S047 | 50 | 2026-04-25 | 2026-05-17 | mechanical technician | D50 40 / 40 | no rate change | 2026-04-25..2026-05-09 | 100 | 0 | علاونة | 2026-05-09:50 #797; aggregate=50 |
| S056 | 59 | 2026-04-23 | 2026-05-17 | insulation | D59 40 / 40 | no rate change | 2026-04-24..2026-05-12 | 150 | 5 | علاونة | 2026-04-24:50 #21134; 2026-05-09:50 #821; aggregate=100 |
| S060 | 63 | 2026-04-24 | 2026-05-17 | mechanical electric | D63 40 / 40 | no rate change | 2026-04-24..2026-05-10 | 200 | 0 | علاونة | 2026-04-24:50 #21145; 2026-05-09:50 #890; 2026-05-09:50 #849; aggregate=150 |
| S061 | 64 | 2026-04-26 | 2026-05-17 | pipe fitter | D64 30 / 30 | no rate change | 2026-04-26..2026-05-07 | 50 | 0 | علاونة | none; aggregate=0 |
| S064 | 67 | 2026-04-22 | 2026-05-17 | gass cuter | D67 30 / 30 | no rate change | 2026-04-22..2026-05-11 | 0 | 5 | علاونة | none; aggregate=0 |
| S078 | 81 | 2026-04-13 | 2026-05-17 | welder | D81 45 / 45 | no rate change | 2026-04-13..2026-05-08, 2026-05-09..2026-05-13 | 300 | 0 | علاونة | 2026-04-16:100 #20285; 2026-04-24:100 #21141; 2026-05-09:100 #679; aggregate=300 |
| S081 | 84 | 2026-04-24 | 2026-05-17 | hse | D84 25 / 25 | no rate change | 2026-04-24..2026-05-11 | 70 | 0 | علاونة | 2026-05-01:20 #21487; 2026-05-09:50 #828; aggregate=70 |
| S085 | 88,89 | 2026-04-20 | 2026-05-17 | scaffolder, helper | D88 40 / 40; D89 20 / 20 | 2026-04-24 20→40 | 2026-04-20..2026-05-10, 2026-05-11..2026-05-11 | 90 | 10 | علاونة; علاونة | 2026-04-24:20 #21173; aggregate=0 |
| S090 | 94 | 2026-05-13 | 2026-05-17 | lp welder | D94 40 / 40 | no rate change | 2026-05-13..2026-05-14 | 60 | 0 | علاونة | 2026-05-14:60 #956; aggregate=60 |
| S113 | 117 | 2026-04-29 | 2026-05-17 | scaffolder | D117 blank / 17 | no rate change | 2026-04-29..2026-05-01, 2026-05-02..2026-05-02 | 0 | 0 | routing=on_salary / BR-18 | none; aggregate=0 |
| S164 | 168,169 | 2026-04-24 | 2026-05-17 | hk, builder | D168 17 / 17; D169 35 / 35 | 2026-04-28 17→35 | 2026-04-24..2026-05-12, 2026-05-13..2026-05-17 | 120 | 0 | نقدي; نقدي | 2026-04-27:30 #20751; 2026-05-09:50 #869; 2026-05-15:20 #986; aggregate=100 |
| S179 | 184 | 2026-04-25 | 2026-05-17 | welder | D184 80 / 80 | no rate change | 2026-04-25..2026-04-28 | 0 | 0 | علاونة | none; aggregate=0 |
| S222 | 227 | 2026-04-19 | 2026-05-17 | fabricater | D227 40 / 40 | no rate change | 2026-04-19..2026-05-14 | 210 | 0 | علاونة | 2026-04-24:50 #21151; 2026-05-09:50 #908; 2026-05-15:60 #953; aggregate=160 |
| S237 | 245 | 2026-05-01 | 2026-05-17 | hk | D245 17 / 17 | no rate change | 2026-05-02..2026-05-03, 2026-05-04..2026-05-11 | 40 | 0 | علاونة | none; aggregate=0 |
| S260 | 268,269 | 2026-04-26 | 2026-05-17 | hk, helper | D268 17 / 17; D269 20 / 20 | 2026-04-30 20→17 | 2026-04-26..2026-05-08 | 60 | 5 | علاونة; علاونة | 2026-05-01:20 #21573; 2026-05-09:40 #882; aggregate=60 |
| S263 | 272,456 | 2026-04-25 | 2026-05-17 | hk | D272 17 / 17; D456 17 / 17 | 2026-04-29 17→17 (same rate) | 2026-04-26..2026-04-28, 2026-04-29..2026-05-10 | 20 | 0 | علاونة; علاونة | 2026-05-09:20 #757; aggregate=20 |
| S273 | 282 | 2026-04-29 | 2026-05-17 | hk | D282 blank / 17 | no rate change | 2026-04-29..2026-04-29 | 0 | 0 | routing=on_salary / BR-18 | none; aggregate=0 |
| S292 | 301 | 2026-04-27 | 2026-05-17 | (blank) | D301 blank / 20 | no rate change | 2026-04-30..2026-04-30 | 0 | 0 | routing=on_salary / BR-18 | none; aggregate=0 |
| S318 | 328 | 2026-04-26 | 2026-05-17 | super bmd | D328 45 / 45 | no rate change | 2026-04-26..2026-05-12 | 100 | 5 | علاونة | 2026-05-09:50 #765; aggregate=50 |
| S325 | 335 | 2026-04-25 | 2026-05-17 | helper | D335 20 / 20 | no rate change | 2026-04-27..2026-05-11, 2026-05-12..2026-05-16 | 60 | 0 | علاونة | 2026-05-09:20 #919; 2026-05-15:20 #973; aggregate=40 |
| S371 | 381 | 2026-04-24 | 2026-05-17 | super welder hp | D381 80 / 80 | no rate change | 2026-04-24..2026-05-09 | 0 | 0 | علاونة | none; aggregate=0 |
| S408 | 418 | 2026-04-25 | 2026-05-17 | welder lp | D418 20 / 20 | no rate change | 2026-04-25..2026-05-09 | 0 | 0 | علاونة | none; aggregate=0 |
| S446 | 457 | 2026-04-24 | 2026-05-17 | اداري | D457 25 / 25 | no rate change | 2026-04-25..2026-04-29, 2026-04-30..2026-05-15 | 30 | 0 | نقدي | 2026-05-09:30 #889; aggregate=30 |

## Pay rules and expressibility

| Rule | Setting | A-9/A-10 / gap |
|---|---|---|
| Pay model / nominal day | P-9 flat_cycle, declared standard day 12 h; daily rate/12 × all hours. | P-9 fields; PD-399 cycle rule overrides contract model. A-9 daily_wage contract-rate preview gap G-63; use computed P-2, not A-9, as oracle. |
| OT / authorisation | Classification on, multiplier 1.0; all 31 >12 h selected dates authorized by OT-AUTH convention; flat price. | A-10 OT rule/multiplier; PD-437 prices authorized and unauthorized OT flat. FR-ATT-9 still holds >24 h S325. |
| Rest day / BR-6a | No rest days inside minimum roster spans, rest amount/premium 0. | G-54 cannot express arbitrary flat JOD/hour rest; G-80 daily-wage rest base risk not exercised; flat_cycle pays plain rate. |
| PH / holiday allowance | No PH date or acceptance; allowance off. 1 May national Labour Day excluded by PD-136 and §4.4; May 25 and Eid May 26–30 after cycle. | G-64 warns against daily-wage PH overlays; no overlay is set. |
| Allowance proration | None; AO blank. | No allowance input. |
| SS | SS-NONE input: AQ blank, no enrolment, system 0. | No P-8 enrollment or wage bound. Statutory count still OR-SHUT-SS; G-50 applies only if enrolled. |
| Income tax | Keep rule on; load labelled TAX-JO2026 bands and apply to each month half. | FR-PAY-4 includes tax. G-28 carries a historical R-INCOME-TAX owner-ruling label; it does not remove FR-PAY-4 from scope. Maint/Golden use the labelled TAX-JO2026 convention. |
| Advances | ADV-AR: one advance for each AR>0 subset person in P-9 batch; recover all at P-12. | P-9 advance_batch_id. G-49 fixed by PD-735/742; verify latest cycle run owns one recovery only. |
| Manual deductions | One P-7 deduction equal AS after first compute; missing reason/evidence OR-SHUT-AS. | P-7/PD-430; PD-734 mandates reason and separate approval. |
| Rounding | Exact Decimal through line and half; P-12 truncate once per person to 2 dp. | PRD §5.5.9; FR-PAY-6; INV-12. |

### TAX-JO2026 convention table

Annual exemption: JOD 9000. For each half, annualize that half's monthly taxable base × 12, subtract the exemption, apply the progressive bands, then divide annual tax by 12. This is the labelled workaround used in the Maint/Golden expected builders; the tax rule remains enabled under FR-PAY-4.

| Annual taxable band after exemption (JOD) | Rate |
|---:|---:|
| 0–5000 | 0.05 |
| 5000–10000 | 0.1 |
| 10000–15000 | 0.15 |
| 15000–20000 | 0.2 |
| 20000–1000000 | 0.25 |
| Over 1000000 | 0.3 |

## SS, tax, PH, routing and billing

SS: AQ blank for everyone. Statutory BR-9a/9b position is daily workers at 16+ days in one calendar month, aggregated across statements/sites. Exact shutdown-grid counts: cohort April=5, May=22; subset April=2, May=2. Cross-site inputs absent; OR-SHUT-SS.

Tax: workbook tax is 0/no tax column. TAX-JO2026 applies the annual exemption and bands above; whether casual shutdown pay is taxed is OR-SHUT-TAX. The wording ‘R-INCOME-TAX: income tax is out of scope’ is the historical owner-ruling label in GAPS.md G-28, carried from prior-client bracket/treatment issues; it is not a Shutdown source rule and does not supersede requirements.md FR-PAY-4.

PH: no project PH is applied. Labour Day is 1 May and PD-136/requirements §4.4 reject that daily-wage overlay. Independence Day is 25 May and the Prime Ministry's 2026 circular sets Eid Al-Adha leave for 26–30 May; both are after cycle end. No rest-day or PH acceptance is inferred. Sources: Jordan MFA https://www.mfa.gov.jo/content/public-holidays; Jordan PM circular https://www.pm.gov.jo/AR//NewsDetails/am0751.

Payment channel: FR-PAY-5/17 model channels/holds; BR-18 routes «على راتبه» rather than blanking rate. Three selected workers have that status and the route input is present; the target monthly payroll/payee is not evidenced, so that destination result is N-E / OR-SHUT-BRIDGE.

Billing: no sale rate, PO, invoice, billable flag or billing sheet; payroll-only under BR-15/FR-BIL-1/9.

## Owner rulings

- OR-SHUT-01: map DATA!AR labels to payroll departments.
- OR-SHUT-02: confirm shutdown site; OMCO entity match is supported by GAS May, but this workbook has no site field.
- OR-SHUT-SS: decide enrollment despite blank AQ; exact month counts above.
- OR-SHUT-TAX: confirm casual shutdown tax treatment; keep the rule on under FR-PAY-4 and TAX-JO2026.
- OR-SHUT-AS: supply reason/evidence for positive AS before P-7 approval.
- OR-SHUT-RATE: accept S113=17 DATA, S273=17 DATA, S292=20 memo fallbacks; workbook D blank/zero differs. S362 has no memo/DATA rate or paid-rate median for blank normalized job in the full-cohort expectation.
- OR-SHUT-RATE-TWIN: S014/S085 are paid at the old rate on the memo effective day (SI-513); S164 has no memo date, so TWIN-ROW uses 2026-04-28 and differs from old-rate row work 2026-05-13…17 (SI-540). Written-rule comparison follows the memo/date convention.
- OR-SHUT-BRIDGE: identify monthly target/payee for three «على راتبه» participants.
