# Brief for one client-month coverage run

Give a new session this — nothing to fill in:

> Run the next coverage test following `qa/coverage/PROMPT.md`.

(A specific client-month still works: «Run the coverage test for `qa/coverage/<MONTH>/<CLIENT>/` following
`qa/coverage/PROMPT.md`» skips the selection below.)

---

## Pick the client-month yourself

Coverage runs are committed to unmerged `qa/coverage-<month>-<client>` branches, so `main`'s `COVERAGE.md` can be behind.

1. List the run branches: `git branch --list 'qa/coverage-*'` and `git log --oneline main..<branch>` for each. A branch with commits
   not on main holds a client-month that is already run (its `COVERAGE.md` row says so).
2. **Base:** the newest unmerged coverage branch (by commit date) if any, otherwise `main`. Create the new branch from `main` and
   `git merge` that base branch into it, so the product under test is current `main` and the G-/K-id numbering and this prompt's
   lessons carry forward. Resolve conflicts in `tools/e2e/` by keeping both sides' capabilities (main wins on identifiers).
3. **Pick:** in the base's `COVERAGE.md`, the first row in table order whose Status is NOT STARTED. Skip a row that is IN PROGRESS
   (another session owns it) unless the owner says to resume it. Rows are ordered most-recent month first, then by workbook
   similarity; do not reorder them.
4. Set that row to IN PROGRESS in your first commit on the new branch, and say in your first message which client-month you
   picked and why (e.g. «2026-07/tadamon — first NOT STARTED row; AMCO done on `qa/coverage-2026-07-amco`»).
5. If no row is NOT STARTED, say so and stop; ask whether to retest a DONE row after fixes.

The run folder date is today's date; the run number is the next free `run-NN` for that client-month.

## Task

Establish, case by case, whether the current Tajwal `main` can reproduce this client's real payroll
month from its workbook. Record every gap so the owner can fix it. You never fix product code.

## Read first

1. `qa/coverage/README.md`, `COVERAGE.md`, `GAPS.md`, `CASE-CATALOGUE.md`, `tools/README.md`, and this
   client-month's `source.md`.
2. **The method:** `docs/self-learning/tools/PHOSPHATE-COVERAGE-AGENT-PROMPT.md` — phases A–D, hard
   constraints, evidence rules, deliverables and definition of done all apply, with the substitutions below.
3. The Phosphate run to learn from, not to repeat:
   `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/{REPORT,findings,needs-register}.md` and the
   later runs beside it.
4. `.claude/skills/tajwal-qa-orchestration/SKILL.md` and `tools/e2e/ACTIONS.md`.

## Substitutions to the Phosphate method

- **Source** = the workbook in `source.md`. **Cohort/reference** goes in `qa/coverage/<MONTH>/<CLIENT>/reference/`
  (not `docs/self-learning/`). Write its `cases.md` first: the distinct situations in this workbook, each
  mapped to an existing K-id in `CASE-CATALOGUE.md` or proposed as a new K-id, with the rows that show it.
- **Run folder** = `qa/coverage/<MONTH>/<CLIENT>/runs/<YYYY-MM-DD>-run-NN/` (next free NN).
- **Punches:** if `source.md` says SYNTHETIC, generate them with the shared generator under
  `qa/coverage/tools/` (write it there if it does not exist yet, following the synthetic punch rules in
  `tools/README.md`), save to `<CLIENT>/punches/`, and import them through the normal import screen.
  Mark K-101…K-106 N-E (no device export).
- **Shared tools:** a workbook reader or compare script that another client could use goes in
  `qa/coverage/tools/`, not in the run folder.
- **Isolated stack:** a new `tajwal_qa_<client>_<yyyymm>` database from the guarded template, its own API and
  app ports (not 3000/3200/5173/5273 or any port in use), `QA_EXPECTED_DB` set. Never `tajwal_dev` or `tajwal_fresh`.

## Scoped QA account setup (G-29)

After the run's client/site/department exist, follow **QA accounts and data scopes**
in `tools/e2e/README.md`: save their persisted IDs in `qa-org.json`, export
`QA_SEED_PASSWORD` with the isolated `DATABASE_URL` and `QA_EXPECTED_DB`, then run
`pnpm -C api db:seed:qa /absolute/path/to/run/qa-org.json`. Use the resulting
`QA-<run>-HR`, `-PAYROLL`, `-SUPERVISOR` and `-CLIENT` logins for coverage actions.
Record the scopes in setup evidence. This replaces granting scopes by hand in A-13;
it never reseeds p0 or the business cohort. Never reseed the owner's `tajwal_fresh`.
Use a second prefix/client for an outside-client witness. HR and payroll are central-office personas scoped
to the selected legal entity; their outside-scope witness is another legal entity.

## Lessons from Phosphate (apply them)

- Create the client approval chain **before** signing daily sheets.
- **Stop after the first payroll compute** and compare payslips against the reference before any close —
  most Phosphate "defects" at that point were our own input errors (pay rates, OT authorisation, reversed pairs).
- Classify every difference: product / input / owner_ruling_needed / source_inconsistency / harness /
  environment / uncertain (synthetic times). Verify a product defect against a read-only DB read-back first.
- Reuse `@tajwal/e2e/actions`; add missing reusable actions to the library with a smoke case.

## Mistakes from AMCO July 2026 run-01 (do not repeat)

Each item cost real time in [the AMCO run](2026-07/amco/runs/2026-10-11-run-01/REPORT.md). The orchestrator made most of them in its briefs.

**Setup order (cost a full redo)**
1. **Billing rules were activated after the sheets were client-final.** Every day classification went stale, P-2 refused (409), and
   nothing in the UI recovers a client-final day (G-41). The stage-2 brief listed billing setup as step 7, after the sheets.
   **Rule:** everything that changes classification (A-9/A-10 rule sets, classification source, OT rules, holiday weekdays) is set up and
   activated **before the import**, with completeness, dry run and activation preview done first. After sheets reach client-final,
   no rule change is made.
2. **No work package.** The first billing run selected 0 records; billing reaches attendance through
   `COALESCE(attendance_record.work_package_id, employment_contract.work_package_id)`. The package was then added through successor
   contracts from 2 July, so the 42 July 1 records stayed unbillable (G-43).
   **Rule:** create the work package (A-3) **before the employment contracts** and put it on every contract when the contract is created.
3. **Correct setup order for any client that is billed:** client → commercial contract → **work package (A-3)** → site/departments →
   **client-scoped rule set / profile (A-9/A-10), activated** → price list (A-4) → approval chain → people → contracts **with the package**
   → shift types/patterns/assignments → devices/badges → import → queues → OT authorisation → rest-day acceptances → sheets → P-2 / B-1.
4. **The rule set's scope was not briefed.** The lane forked and activated the global **system** rule set. **Rule:** say in the brief
   which scope the client rules go in (client / site / contract profile), and that the system rule set is never edited.
5. **Income tax was not prepared.** A fresh p0 world has the income-tax rule on and no brackets, so P-2 halts every slip
   (`tax_brackets_empty`, G-28). Phosphate was not blocked only because the run ignored tax by ruling.
   **Rule:** the setup either loads the repo's Jordan-2026 brackets (labelled workaround, recorded) or records the owner's ruling,
   **before the first P-2**, not after it halts.

**Input choices**
6. **Departments split by letter case.** The workbook's `Housekeeping` and `housekeeping` became two departments. **Rule:** normalise the
   workbook's category text (case, trailing spaces) before creating organisation units; record the raw values as a source inconsistency.
7. **Placeholder hire dates** (2026-07-01 for everyone) hide the mid-month joiners and leavers. Keep the placeholder labelled, but list
   the persons whose first/last workbook day is not the 1st/last as a client input up front.
8. **A refusal message was not followed.** E-3 answered «اختر تصحيح الأجر من بداية العقد»; the action had not used that option.
   **Rule:** read the refusal text and try the path it names before you classify the refusal.

**Lane mechanics**
9. **The lane sourced `qa-env.sh` from zsh.** `BASH_SOURCE` was empty and two files landed outside the worktree. **Rule (put it in every
   brief):** run QA env scripts with `bash`, and never write outside the worktree.
10. **The lane report was a stage log.** The per-case verdicts, `coverage-matrix.csv` and `needs-register.md` were not in the brief, so the
    orchestrator wrote them at the end. **Rule:** the final delta brief asks for them, and the orchestrator reviews them.
11. **The evidence was too big.** 1,456 SQL read-back files (25 MB) and three copies of each system JSON. **Rule:** one read-back per checkpoint,
    compress superseded attempt copies, and name evidence files with the stage prefix so `lane-metrics.mjs` can count them (it counted 0).
12. **Synthetic clock choice.** The signed sheets show 08:00 / 20:00 starts with a 1 h break; the generator used 09:00 / 21:00 with no break
    (Out = In + hours). That is allowed, but decide it with the shift types: the shift type must match the punches, or every day raises
    a roster mismatch.

**Orchestrator checks**
13. Re-count the verdicts against the table before writing the summary (the first draft had wrong counts).
14. When the workbook has no pay data, state up front that money is CONVENTION and that the run compares hours, so nobody files money differences.

## Mistakes from Tadamon July 2026 run-01 (do not repeat)

From [the Tadamon run](2026-07/tadamon/runs/2026-10-12-run-01/REPORT.md). Both cost a full redo or a recompute.

15. **Every pay rule the attendance type inherits must be set for the client before the import**, not only the pay model. Tadamon's
    `all_or_prorate` was right, but the inherited BR-6a rest proration (`nominal_day_hours = 8`) stayed on, so 10-hour patterns
    (260/310 h > 8 × 31) halted 35 of 36 slips (`roster_exceeds_nominal`). The hand-reviewed corpus unit for the client
    (`tools/corpus/units/<NN>-<client>.py`, its `_templates`/rules) says which rules the client uses — read it in the reference step and
    brief the rule list (pay model, rest proration, holiday allowance, nominal day, OT) explicitly.
16. **All statutory prerequisites before the first P-2:** tax brackets (G-28) **and an effective SS wage bound on P-8** (G-50), and hire
    dates for anyone with an E-9 opening balance (E-9 refuses without one). A P-2 that halts is not harmless: it binds advance instalments
    to the halted run's lines and the recompute loses them (G-49). Read the readiness checks, then run P-2 once.
17. **A lane's "omitted"/"missing" claim needs the orchestrator's read-back** before it becomes a G-id: the G-49 lane text said the instalments
    stayed scheduled; the DB showed them posted to the halted run. Write the verified cause into the gap.
18. **Workbook-only quirks are N-E (workbook-only), not COV** (wrong-person formula links, annual pay dropped from gross, a second roster
    sheet that disagrees); a source where every amount is zero (allowances) is N-E, not COV.

## Mistakes from JPMC & Shadeeh July 2026 run-01 (do not repeat)

From [the JPMC run](2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/REPORT.md).

19. **Allowances were not briefed, so none were entered**; every allowance row and most gross/net rows differed and a recompute was needed.
    **Rule:** the world brief lists every money input per person from `setup-inputs.md` — salary/rate, **allowances (general, personal, bonus)**,
    SS registration, advances, leave — and the lane reads them back before P-2.
20. **Payroll runs are per department cell, and a recompute is the next P-2 sequence** on the same cell. Say both in the brief: a multi-site client
    gets one P-2 per site cell; "recompute" = P-2 sequence N+1 (not a forbidden "new run"). A lane stopped twice on these.

## Mistakes from Cementra Other July 2026 run-01 (do not repeat)

From [the Cementra Other run](2026-07/cementra-other/runs/2026-10-13-run-01/REPORT.md).

21. **«1»-suffixed / duplicated person rows are not automatically rate changes.** Check overlap first: rows of one person with hours on the same days and
    different job titles are concurrent contracts (K-007, PD-673) — one E-3 contract per row, non-overlapping synthetic segments per contract. Rows that never
    overlap with the same title and rate are a duplicate row (the system refuses a second contract with the same person/site/department/title — correct).
22. **Double-shift people need a contract work code** (FR-EMP-15 step 1, `device_work_code`) or their days with no roster window (Fridays) fall to
    `attribution_ambiguous`, which T-7 can only give whole to one contract. No screen sets the code (G-62): set it through the API as a labelled workaround
    **at contract creation** (not by amend — an amend makes dated successors, doubles the slips and adds a 4-dp rounding split, G-58), and say so in the world brief.
23. **INV-12 is person-level.** A negative primary slip (SS + advances land there) with a positive summed net is correct (PD-578); do not file it.
24. **Open-ended placeholder contracts raise `roster_mismatch` for every finished month after the workbook month** (Cementra: 19 September items). Expect them;
    they are our input (no end date), not a detector defect.

## Mistakes from Cementra May 2026 run-01 (do not repeat)

25. **Accept work on public-holiday dates before daily sheets, like rest-day work.** Unaccepted PH-date attendance paid 0 and blocked sheets in attempt 1.
26. **Monthly `basic` is one folded line.** It includes rest-entitlement and holiday-allowance hours (PD-364); compare the folded basic, never file the zero-amount component lines.
27. **P-7 adjustments need a computed slip.** Plan BE as a sequence-1 comparison followed by a sequence-2 recompute; G-49 can leave advance instalments on sequence 1 until fixed.
28. **The holiday-allowance `denial_cutoff` window is the whole month's attendance.** The workbook reproduces only that way; a PH-block-only reading is wrong.

## Finish

In the same change as the run folder:
- `COVERAGE.md`: update this client-month's row (status, latest run link, verdict counts, new K-ids).
- `GAPS.md`: cite existing G-ids; add this client-month to their "Affects" column; new gaps get the next G-id.
- `CASE-CATALOGUE.md`: add this client-month's column with verdicts; add new K-ids.

Commit to a branch `qa/coverage-<month>-<client>` (not main) unless the owner says otherwise. Do not push.
Do not touch other worktrees, branches, databases or uncommitted work.

Final message: verdict counts, new vs already-known gaps (G-ids), new situations (K-ids), open owner
rulings, actions added to the library, and any check you did not run.

## Mistakes from Cementra Other May 2026 run-01 (do not repeat)

From [the Cementra Other May run](2026-05/cementra-other/runs/2026-10-14-run-01/REPORT.md).

29. **Authorise OT on A-17 with an entity-scoped role (the project manager), not the seeded department head.** The `db:seed:qa` department head is
    department-scoped and A-17 lists requesters by legal-entity scope only (G-75): the picker is empty, nothing is authorised and every daily sheet stays
    blocked. Until G-75 is fixed, brief the project manager for A-17 and record the department-head refusal once as G-75 evidence.
30. **An audit P-2 runs on unapproved sheets by design** (PRD §1940 / PD-656: the full chain gates close, payment and freeze, not audit runs). A completed
    P-2 is therefore no proof the sheets were approved: check sheet completion before you treat a compute as the verdict basis.

## Mistakes from GAS May 2026 run-01 (do not repeat)

From [the GAS May run](2026-05/gas/runs/2026-10-14-run-01/REPORT.md).

31. **A-8 holiday calendars are legal-entity-wide.** When a client has daily-wage (every-day) people and PH-marked shift patterns in one entity, the K people
    get PH days too (G-64) and their OT on those dates is paid as PH-classified basic. Plan their PH-date acceptances in the queue brief and measure the
    cash effect; do not try to work around it with a second entity.
32. **A midnight pair from a PH work day into a calendar holiday that is a rest day for the pattern splits under PD-349** (post-midnight hours ordinary),
    and the `midnight_ph_choice` candidates are identical. That is G-77 (owner ruling), not «uncertain synthetic»: check `evidence.firstPass` vs the
    candidates on the item before classifying a BR-5a difference.

## Mistakes from Golden May 2026 run-01 (do not repeat)

From [the Golden May run](2026-05/golden/runs/2026-10-14-run-01/REPORT.md).

33. **The legal entity is Tajwal's own employing entity, not the client.** Create the client on A-1 under p0's default legal entity; there is no
    screen to create a legal entity. A brief that said «new legal entity» cost a full lane round (the lane rightly stopped).
34. **A workbook that blanks the Eid days out of a monthly pattern is not evidence they are rest days.** Build the pattern from the weekly rule
    (e.g. 6-on/1-off, Friday rest) and let the client calendar convert the work days to PH (PD-66, PD-573: allowance on every recognised PH day,
    worked or not). REF first encoded Golden's blank 25–30 as pattern rest, which zeroed the holiday allowance for every monthly person.
35. **P-7 refuses before a computed run.** Plan P-2 → P-7 → P-2 sequence 2 when the workbook has فروقات / manual amounts — safe only when nobody has
    an advance (G-49); with advances, ask before the first P-2.
36. **p0 has no annual/sick leave types and E-9 refuses an opening sick balance on a non-carrying sick type.** Create the types on A-7 in the world
    stage and record the carry-over workaround (G-81) if opening sick balances are entered.


## Mistakes from Maint May 2026 run-01 (do not repeat)

From [the Maint May run](2026-05/maint/runs/2026-10-15-run-01/REPORT.md).

37. **Put every opening balance — advances AND leave — in ONE E-9 batch before posting it.** After the entity's batch posts, E-9 takes
    nothing more (G-83) and no statutory entitlement is ever credited (G-84); the run lost a lane round and needed a labelled SQL insert.
38. **Read the workbook cell yourself before you hand a lane a ruling.** The orchestrator put BB 100 on the wrong person from a lane summary;
    E-3 cannot void an allowance from its start (G-82), so the fix was a labelled SQL delete.
39. **Check the resolved rule's parameters before calling a money difference a product gap.** Site profiles (A-11) carry their own
    `ss_policy`: the MAINT profile pays SS on `full_salary`, so a typed registered wage is ignored and the per-person exception is an SS
    override. The lane filed this as G-48; the trace's `ruleId` showed it was input. A registered wage above the P-8 ceiling is capped (3,733).
40. **When a day/night roster cannot be expressed as patterns, use one day clock (CONVENTION CLOCKS-DAY)** — 08:00 + source hours, one pair per
    day, a 24 h day stays one pair (BR-5 entry date = first IN) — and keep the D/N roster as source-only data.
41. **Read the leave-pay formula in the workbook, not the column title.** Maint pays sick/annual at C ÷ 248 ÷ 3 (BG/BI) while the written
    first tier pays 100 %: the difference is an owner ruling (OR-MAINT-04), not a product gap.

## Mistakes from Shutdown Apr–May 2026 run-01 (do not repeat)

42. **A free-date cycle spans both months in one cycle computation.** Rule: configure it on P-9 → run one cycle P-2 → settle on P-12; never split it into monthly P-2 runs (PD-399).
43. **A dated rate change creates a successor contract that the cycle may not include.** Rule: add that successor as a participant to the existing cycle (P-9 cannot list it — use the labelled API workaround until G-86 is fixed) and read back its priced halves (G-86).
44. **A-17's person picker uses contracts live today for site membership.** Rule: use `department_period` for past-window OT and split grants so none crosses a client-final sheet; record any refusal text (G-87).
45. **P-9 `direct` cycle routing does not set a person's payment channel.** Rule: enter the per-person channel on E-2 before settlement; an unentered channel remains N-E input.
46. **`على راتبه` rows are BR-18 bridge rows even when the workbook rate is blank.** Rule: do not treat them as missing rates; transfer with P-13 into a target slip, or mark the destination N-E when no target exists.
47. **A daily sheet cannot be signed while unauthorized OT or holds remain.** Rule: read and resolve each queue item through its offered action, recheck readiness, then complete the approval chain.
