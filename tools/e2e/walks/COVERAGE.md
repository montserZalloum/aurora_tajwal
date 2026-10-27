# Presentation coverage

One row per walk. `built` means content exists; only an explicit `--check PASS` means the complete UI journey matched its reference. `presented` is recorded after a human presentation.

| Month | Client | Case folder | Coverage case id | K-id(s) | Situation shown | Employee | Expected net and source | Status |
|---|---|---|---|---|---|---|---|---|
| 2026-07 | Phosphate | [c02-night-crew](2026-07/phosphate/c02-night-crew/) | Phosphate C02 | K-002 | شفتات ليلية تعبر منتصف الليل | هاني ابراهيم  محمد الطراونه | 893.6850 JOD (conditional SI-033) — [written rule / exact seconds / TAX-JO2026](2026-07/phosphate/c02-night-crew/README.md#expected-written-rule-table) | --check PASS on 2026-10-21 |
| 2026-07 | Phosphate | [c09-shortfall](2026-07/phosphate/c09-shortfall/) | Phosphate C09 | K-009 | ساعات مطلوبة لم تُعمل ولا تغطيها إجازة | عصام احمد سليمان الطحان | 579.7361 JOD — [written rule / exact seconds / TAX-JO2026](2026-07/phosphate/c09-shortfall/README.md#expected-written-rule-table) | --check PASS on 2026-10-21 |
| 2026-07 | Phosphate | [c13-personal-allowance](2026-07/phosphate/c13-personal-allowance/) | Phosphate C13 | K-013 | بدل شخصي يُدخل يدوياً ولا يُنسّب | فادي موسى محمد الشعيبات | 469.9622 JOD — [written rule / exact seconds / TAX-JO2026](2026-07/phosphate/c13-personal-allowance/README.md#expected-written-rule-table) | --check PASS on 2026-10-21 |
| 2026-07 | Phosphate | [c14-advance-recovery](2026-07/phosphate/c14-advance-recovery/) | Phosphate C14 | K-014 | سلفة هذا الشهر وقسط الاسترداد على القسيمة | فادي موسى محمد الشعيبات | 469.9622 JOD — [written rule / exact seconds / TAX-JO2026](2026-07/phosphate/c14-advance-recovery/README.md#expected-written-rule-table) | --check PASS on 2026-10-21 |
| 2026-09 | Fictional training | [manual-wadi-nour](manual-wadi-nour/) | Training walk | — | Whole month, onboarding to payment and close | رائد الوادي | 720.0875 JOD — end-user manual | --check PASS on 2026-10-21 |

The Phosphate employees are run-01's UI cohort (E39, E20, E25); expectations are the written-rule oracle with PD-697 exact seconds, plus income tax under the labelled G-28 / TAX-JO2026 workaround (R-INCOME-TAX), since an active tax rule without brackets halts payroll. `--check` also fails on a halted run or slip. Each case README records its Last check; E39's SI-033 and the labelled hire-date assumptions are listed there.

## How to add the next case

Follow the project skill [`tajwal-coverage-walks`](../../../.claude/skills/tajwal-coverage-walks/SKILL.md) (its hard rules record every mistake already made). In short: pick a situation from [qa/coverage/CASE-CATALOGUE.md](../../../qa/coverage/CASE-CATALOGUE.md), read its run verdict/oracle and later retests, and create `<YYYY-MM>/<client>/<case>/`. Add `README.md` with the source identity and workbook row, independent expected table and assumptions; add `steps.ts`, `walk.ts`, `tsconfig.json` and per-case `files/`. Reuse `_presenter` and the business-action library, run the complete check and rehearsal, then add a table row here with the evidence/date. Never derive expectations from product output.

## Feature walks

`features/<feature>/` teaches one setup feature through the same presenter engine. Each stage shows its effect in the application's read screens.

| Feature | Client / month | Walk | Scope | Status |
|---|---|---|---|---|
| Shifts | Phosphate / 2026-07 | [Learn the shifts](features/shifts/) | All 14 B-crew employees; derived daily coverage commitment (BR-24), zero headcount gap; crew-offset UI workaround | --check PASS on 2026-10-26 (136 assertions; 434 person-days) |

## Not yet covered

The following client-months in [qa/coverage/COVERAGE.md](../../../qa/coverage/COVERAGE.md) have no presentation walk yet:

- 2026-07 / amco
- 2026-07 / tadamon
- 2026-07 / jpmc-shadeeh
- 2026-07 / cementra-other
- 2026-05 / cementra
- 2026-05 / cementra-other
- 2026-05 / gas
- 2026-05 / golden
- 2026-05 / maint
- 2026-04_05 / shutdown

Phosphate July currently has only the four rows above; all other cases remain without a walk.
