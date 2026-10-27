# Learn the shifts · Phosphate, July 2026

Setup only: all **14 real people** in the four B crews (**7 / 3 / 2 / 2**), no punches, daily sheets or payroll. The visible show starts with the client's roster. Organisation, onboarding, contracts and badges run unseen unless `--show-setup` is used.

```sh
# Run from the repository root. Owner shows use 3640/4813; checks by others use WALK_API_PORT=3650 WALK_APP_PORT=4823.
node --env-file=.env tools/e2e/walks/features/shifts/prepare-base.mjs
pnpm exec tsc -b tools/e2e
tools/e2e/walks/present.sh features/shifts --check
tools/e2e/walks/present.sh features/shifts --rehearse
tools/e2e/walks/present.sh features/shifts
tools/e2e/walks/present.sh features/shifts --from=5.1 --auto
tools/e2e/walks/present.sh features/shifts --show-setup
```

Defaults: API **3640**, app **4813** (the presentation ports), base **tajwal_qa_walk_features_shifts_base**, working database **tajwal_qa_walk_features_shifts**. The preparation script checks that `tajwal_qa_walk_cases_base` has no clients, sites, departments, shifts, cycles, patterns or people, then clones it by exact name. It refuses a dirty source or target rather than deleting business rows. `--rebuild` drops only this feature's exact base name. Every show resets only its working database. Other presentation databases are untouched.

## What the learner sees

| Stage | Screen / effect |
|---|---|
| 1. Read the client roster | Crew sizes and July hours/days, without clicks |
| 2. Shift types | Four windows, including an overnight shift and two handover halves; saved list |
| 3. Cycles | 14-day fixed day/night, 28-day rotation, labelled second-crew workaround; July 1–28 projection |
| 4. Patterns | Generate July for all four crews, quietly repeat; read one crew's dated days |
| 5. People | One assignment shown, thirteen quiet; assignment timeline, yearly plan, one person's required hours |
| 6. Declaration | Daily coverage commitment versus crew work/rest calendars (BR-24), preview/confirm and mapping; 14 declared and 14 rostered |
| 7. Closing | What was entered, where to inspect it, and what a future crew move changes |

Cards use Arabic screen names, one-line reasons and at most three short bullets. Repeated operations use `w.quietly(...)`. The engine pauses before each click; inputs/selects stay within the form part. There are no walk-local selectors.

## Source and people

Authority: `docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx`, `Roster!GB8:HF11` (July dates at `GB2:HF2`), and the dated blocks / derived shift windows in `docs/self-learning/cohorts/phosphate-2026-07/COHORT.md#Patterns`. `inventory.yaml` and `reference/employees.json` cross-check the names, crew memberships and source badges. The source window times are derived from the transaction evidence (Q-03), not explicitly printed shift times in the salary workbook.

Client: **شركة مناجم الفوسفات الأردنية**, exactly `SALARY!BW27:BW66`. Both site and department retain **الفوسفات- الشيدية**, exactly `SALARY!AS27:AS66`; the source has a single location/department label, so no more specific department name is invented.

| Crew | Employee, exact source spelling | SALARY row | Source sequence A | Badge / export employee number |
|---|---|---:|---:|---:|
| B1 صباحي ثابت | عبدالله ضيف الله سعد دويليب | 44 | 18 | 55 |
| B1 صباحي ثابت | ابراهيم عودة سلامة السعايدة | 28 | 2 | 43 |
| B1 صباحي ثابت | حذيفة عمر عبدالله الزغول | 32 | 6 | 49 |
| B1 صباحي ثابت | مالك موسى علي الجرادين | 52 | 26 | 14 |
| B1 صباحي ثابت | محمد ابراهيم محمد علاونه | 54 | 28 | 29 |
| B1 صباحي ثابت | محمد عمر علي البياري | 56 | 30 | 50 |
| B1 صباحي ثابت | مؤمن عبدالله سعد الدويليب | 62 | 36 | 54 |
| B2 مسائي ثابت | هاني ابراهيم  محمد الطراونه | 65 | 39 | 57 |
| B2 مسائي ثابت | ابراهيم تيسير عبدالقادر الخطيب | 27 | 1 | 58 |
| B2 مسائي ثابت | محمد سليمان علي ابو شوشه | 55 | 29 | 61 |
| B3 صباحي متقلب | فادي موسى محمد الشعيبات | 51 | 25 | 19 |
| B3 صباحي متقلب | عمر مطلق علي ابو شوشه | 49 | 23 | 34 |
| B4 مسائي متقلب | علي مطلق علي ابو شوشة | 47 | 21 | 24 |
| B4 مسائي متقلب | عيد سالم علي السليمانيين | 50 | 24 | 46 |

Rows 44, 65 and 51 are already in run-01's UI cohort and remain first in their crews. Membership is derived from **every row in `SALARY!E27:E66` assigned to B1/B2/B3/B4**, using those crews' calendars in the Roster sheet; nobody in a B crew is sampled out. Row 46 is **A1**, not B1, and is deliberately excluded. A1/A3/A4 are outside this walk: the UI's missing crew-offset control means A1 would repeat the anchor workaround without teaching a new operation. Source sequences and badges are preserved; Tajwal allocates its own `master_job_number` through onboarding, and the hidden setup records that separate number. The source has no hire/contract date: July 1 is a labelled setup convention. Onboarding reuses the library's generic QA document fixtures, not fabricated personal identity details.

## Recurring model and known limitations

| Crew | Length | Anchor | Sequence |
|---|---:|---|---|
| B1 | 14 | 2026-06-28 | 12–18 ×1, 06–18 ×6, 06–12 ×1, rest ×6 |
| B2 | 14 | 2026-06-28 | 18–06 ×7, rest ×7 |
| B3 | 28 | 2026-07-12 | B1 day block/rest, then 18–06 ×7, rest ×7 |
| B4 | 28 | 2026-07-26 | Same sequence as B3, anchor 14 days later |

Explicit six-hour shift types encode the two handover halves; the day shift's automatic handover field is left empty so those halves are not applied twice. Expansion uses positive modulo around the anchor. Assigning a generated July snapshot resolves to a continuous `(cycle, crew_offset)` pattern under migration 0735, so July is a view of a recurring schedule, not a 31-day cycle.

The remaining product limitation and the declaration's intended scope:

1. The backend supports `crew_offsets: [0,14]` on one rotating cycle. The current «تعريفات الدورات» form always sends `[0]` and exposes no second-crew offset. The walk therefore creates a second identical 28-day definition with its anchor shifted by 14 days. July's exact day list remains unchanged. This is a UI approximation, not a claim that two definitions are the ideal model.
2. **By design — BR-24, [requirements.md:334](../../../../../docs/requirements.md#5-business-rules-generalized).** The client declaration is a daily **coverage commitment**; the employee roster contains each crew's work/rest days. Declaration hours are **heads × daily duty × calendar days** and do not carry a work/rest calendar. Their structural hours difference is expected by design, not a product gap or a staffing shortfall. The workbook has no independent client declaration: headcounts are derived from `SALARY!E27:E66`, and `12*1` is an explicitly illustrative coverage commitment. It gives **372 hours per declared head** for July, while each employee's roster correctly has **204 hours**. Crew coverage hours are **2604 / 1116 / 744 / 744**; employee roster hours are **1428 / 612 / 408 / 408**. The check keeps those distinct and asserts a zero headcount gap for every crew.
3. **View scope note.** «فروقات الروستر» aggregates by department. The walk checks each crew's declaration and roster totals independently, then shows the department total: **14 declared / 14 rostered / head gap 0**, **5208 coverage hours / 2856 roster hours / expected hours gap 2352**. Crew-level variance rows are unavailable; this note is kept out of the learner cards.

## Independent oracle and checks

```sh
python3 -m venv .e2e-artifacts/walks/features-shifts/venv
.e2e-artifacts/walks/features-shifts/venv/bin/pip install openpyxl pyyaml
.e2e-artifacts/walks/features-shifts/venv/bin/python tools/e2e/walks/features/shifts/derive-expected.py
pnpm -C tools/e2e exec tsc --noEmit -p ../../tools/e2e/walks/features/shifts/tsconfig.json
```

The derivation imports no application logic or application output. Every July day carries its workbook cell and a separate source for its shift orientation/window; every person carries source name, sequence, badge, salary and job references. July independently gives B1 **204 h / 19 workdays**, B2 **204 / 17**, B3/B4 **204 / 18**. Assertions read the app's screens/actions; read-only SQL checks each person's 31 dated rows, identities and crew totals. SQL never supplies business setup.

`--check` validates all four windows, 124 generated crew-days, **434 assigned person-days for all 14 people**, each person's monthly totals, fourteen required-hours screen reads, the yearly plan, four declarations/mappings, **zero head gap per crew**, and the six variance measures plus their totals. BR-24's intended hours difference is checked separately from equal declared and rostered headcounts. The crew-offset UI workaround remains labelled.

Logs, screenshots, comparisons, rehearsal transcript and the detailed report are written under `.e2e-artifacts/walks/features-shifts/` (ignored). New reusable actions: `r4.readYearlyPlan`, `r9.enterDeclaration`, `r9.mapDeclaration`, `r9.readDeclarations`, `r10.readVariance`; `r2.inspectCycleProjection` adds a `from` date. Live smoke: `pnpm -C tools/e2e actions:smoke -- --only roster-feature`, against this completed guarded fixture.

**Last check:** `--check PASS` on 2026-10-26, **136 assertions** covering all **14 employees / 434 person-days**, with **14 declared / 14 rostered / head gap 0**. The expected BR-24 hours difference is **2352 hours**; only the crew-offset control remains a product limitation.
