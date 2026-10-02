# Status — updated by every session, after every landed task

## Phases

| # | Phase | Status | Started | Gate run | Last commit | Notes |
|---|---|---|---|---|---|---|
| 0 | Foundation | **done** | 2026-09-02 | 2026-09-02 · c6c4d9e | c6c4d9e | DD-1 confirmed at kickoff: PD-1 shipped default (Node 24 · NestJS 11 · Drizzle · PostgreSQL 16) |
| 1 | Org, identity, access | **done** | 2026-09-02 | 2026-09-03 · e9f8a6b | 2ba3cb4 | `gate.md` green: automated (api 1,870/62 files, app 511/24 files, contracts 24, matrix 1,090 cells) and all twelve §3 items walked against the running server. Evidence in `gate.md` §6 |
| 2 | Rostering | **done** | 2026-09-03 | 2026-09-03 · 73088e4 | 73088e4 | `gate.md` green: automated (api **95 files, 2,522 tests**, app 37/726, contracts 41, `gate:phase 2` 16/174, perf **673 / 59 / 21 ms** against 2,000 / 3,000 / 1,000 — **superseded as a baseline 4 Sep 2026, carried-forward item 44**: measured before P3-FIX-02, when six of the eight sites had no roster in the month the recompute walks) and all eleven §3 items walked against the running server — **three of them corrected in `gate.md` §3a**, which is the manual checklist finally getting the treatment §2a gave the automated table (PD-104). Evidence in `gate.md` §6 and *Phase 2 gate evidence*. س6 ships `split_at_handover`, tagged. The gate found and fixed two defects of its own: P2-FIX-05 (a flaky app spec that made `pnpm gate` green one run in four) and P2-FIX-06 (PD-103). Q-P2-1 open; two shift types still missing from the catalogue (carried-forward item 18) |
| 3 | Attendance | **done** (gate AMBER 18 Sep 2026 `P3-T39` accepted as the record — **PD-449**: every automated line green, root `pnpm gate` green, the manual walk 12/12, and the ONE §4 line — the BioTime-month import at 184.6 s vs 180 s on a controlled laptop run, the T22 base measuring 262 s the same day — is the environment's, not the code's; the VPS measurement (DD-2) is a go-live checklist item, not a phase blocker) | 2026-09-04 | 2026-09-18 · gate base `4d88e6f` | `4d88e6f` | **The seven blockers the project could close are closed (18 Sep 2026, `docs/handoffs/2026-09-18-p3-t39-gate.md`):** 1 · a09 `ECONNRESET` — P3-FIX-11 (the test server listens once); 2 · raw OOXML — P3-T35 (PD-444); 3 · offline enrolment / `issued_to` / cold-offline login — P3-T36 + P3-T37 (PD-445, PD-446); 4 · the paste note — P3-T38; 5 · the seeded gaps — P5-T30a's `SHD-WALK` + أيلول's blank-with-suggestion cells, verified in the walk; 6 · C10 — PD-448 (already answered by PD-142); 8 · perf policy — PD-447. Blocker 7 (DD-16) stays with the customer. The §4 import line is the one open item: 238 s / 254 s controlled at HEAD, 262 s at the T22 base `3119ef2` on the same machine, 184.6 s after pruning 102 idle test databases and a Postgres restart — 4.6 s (2.5 %) over budget; the target is the Hostinger VPS (DD-2), not this laptop's Docker VM. Earlier: P3-T22 ran the gate 13 Sep 2026 at `3119ef2` RED (see *P3-T22 gate run*); the owner's sequencing waiver carried the debt through phases 4 and 5. BioTime credentials and a real adapter are still needed for live pull |
| 4 | Classification | **done** (gate GREEN 17 Sep 2026 — closed-out under the owner's Phase-3-debt sequencing waiver; phase-3 debt, the a09 baseline and the shared `createAuditWriter()` attribution limitation carried forward unchanged) | 2026-09-13 | 2026-09-17 · `c5bd8be` (`gate.md` §6a) | `c5bd8be` | **Close-out 16–17 Sep 2026** (`docs/handoffs/2026-09-16-p4-close-out.md`): Q-P4-2 ruled from the documents (PD-351) and repaired by P4-FIX-14 `801a95d` (migration 0406: backfill + `rule_set_system_windows_disjoint`; `activate()` closes the window; five resolvers read `active|superseded`); the department-month budget explained (87,328 statements, round-trip bound) and repaired by P4-FIX-15 (set-oriented persist: **4,500 ms** on the machine that measured 32 s); `gate.md` §3a corrects items 6 and 8; §3 items 2, 3 and 5 walked in a browser (Playwright), which found and fixed P4-FIX-16 `f37c222` (month picker offered June–August only; the trace popover off-screen) and P4-FIX-17 `ffe5bcf` (T-4's per-contract buckets null server-side, PD-352). Earlier: P4-FIX-06 closes unauthorised-OT queue reconciliation; P4-FIX-07 enables the two landed classification queue kinds in T-7. P4-FIX-08 registers strict, entity-scoped day/person-day reads and replaces T-1's monthly day tooltip values with a selected-day panel whose trace is fetched only on demand and rendered through the shared `WhyThisNumber`. P4-FIX-09 `87e66e9` projects the persisted midnight split into `GET /attendance/grid` (left-joining the unique current `day_classification` row by attendance-record id and legal entity) and makes T-1's classification footer label its underlying classified-day rows and show unavailable instead of borrowing the grid contract count. P4-FIX-10 `1e0bd9f` admits A-12's intentional bodyless completeness POST: the handler defaults an absent, missing or non-string `period` to `today().slice(0, 7)` while preserving an explicit period string and the same checker/cohort/scope/permission/route/response behaviour. P4-FIX-11 `c352b3b` seeds the May/July historical witnesses (source rows only) and normalises the system set's window to the corpus year start with an audited `update`. P4-FIX-12a `9fa402b` makes every attendance write reclassify its record in the same transaction and serves `POST /classification/reclassify`; P4-FIX-12b `173823f` opens the whole-population `rule_activation` runs from `activate()` itself; P4-FIX-12c `6b2f85a` wires the roster (as a third refresh-queue consumer), holiday-recognition and authorisation writers. **P4-T14 re-run 16 Sep at `6b2f85a`: AMBER** — root gate green but for a09, app 63/929, phase-4 gate 33/151, §3 items 1–8 pass through the API; open before «done»: Q-P4-2 (live resolvers see only the ACTIVE set — reproduced), the department-month perf budget (32.5 s vs 20 s on this machine, the 15 Sep code too), a §3a correction for item 6 (PD-346), and a browser walk of items 2/3/5. See [the re-run review](../handoffs/2026-09-16-p4-t14-gate-rerun.md). The full api suite now completes: 219 / 3,491 / 3 failed — a09, the permission-coverage scanner's phase-4 false positives (P4-FIX-13), the unserved `POST /classification/reclassify` (P4-FIX-12a). No Phase-5 handoff; the Phase-3 waiver does not waive Phase 4. Full gate evidence and remaining repair scopes: [P4-T14 gate review](../handoffs/2026-09-15-p4-t14-gate.md). |
| 5 | Payroll | **done** | 2026-09-17 | 2026-09-18 · 03e5905 | 03e5905 | `gate.md` **GREEN** (18 Sep 2026, `docs/handoffs/2026-09-18-p5-gate-green.md`): api **376/377 files · 4,438 / 1** on a fresh clone (a09 ECONNRESET only), app 80 / 1,034, contracts 162, corpus **(d) = 0 on all twelve units with (b) VERIFIED to the figure** (PD-427), 12/12 manual. The morning's AMBER (95 owner questions) closed from the DOCS — PD-427…PD-443; the verification exposed four things the tag-only (b) had hidden (363 shutdown days, JPMC row 1 never produced, phosphate's ordering, 335 overrides landing nowhere) → P5-FIX-20…25 with red-first witnesses. Model policy: OpenCode DeepSeek until its WEEKLY cap (09:55), then Sonnet 5 via `claude-delegate`; the orchestrator (Opus 5) ruled, reviewed every diff, fixed FIX-25/PD-439/PD-440/PD-443 directly, ran the gates and committed. Carry: P-4's leave-type display, the cycle first-half reopen question, opening leave balances as a fixture subject |
| 6 | Workflow & portals | **done** | 2026-09-18 | 2026-09-19 · e8a09b2 | e8a09b2 | `gate.md` **GREEN** (19 Sep 2026, `docs/handoffs/2026-09-19-p6-gate.md`): api **413 files / 413 passed — 5,955 passed / 0 failed / 1 expected fail / 1 skipped / 2 todo** (11:45–12:54, 69 min) on a fresh clone, `gate:phase 6` 20 / 113, app 90 / 1,111, contracts 162, perf batch 1,503 ms (14,111 / 25), sheet 34 ms (456 rows), escalation 603 ms (9,424), **10 / 10 §3 items walked in a browser** — and the walk found six defects the green suite had not (FIX-02…06: the client batch, records never entering a chain, the reject vocabulary and its read, the 403'd SSE route; PD-474…PD-481). Sixteen tasks (T01a/b, T02a, the red wave, T03–T15, T11b, T16a) plus P5-FIX-27 and P6-FIX-01…06 in 27 hours, Sonnet 5 writing every line under an Opus 5 orchestrator. Carry: Q-P6-1 (`payroll_eligible` not yet filtering the run — **answered 30 Sep 2026 by PD-624**), the 8-hour external session and per-IP rate limiting (pen-test scope), the dual-station client batch (PD-468), `reason_code` and `ChainService.list` unscoped by entity, a lapsed rep still notified |
| 7 | Billing | **done** (gate GREEN 24 Sep 2026; area not yet client-reviewed — `client-review.md` handed to the owner) | 2026-09-22 | 2026-09-24 · `dc9dbf3` | see the task log | wave 3 closed + T18: closing run from an EMPTY DB on the final merged tree `f2f01ea` (main merged in) — typecheck/lint/lint:money clean, contracts 312, app 121 files / 1,624, api **490 files / 7,034 passed / 0 failed** / 1 expected fail / 2 skipped / 2 todo (857 s); gate §4 at its stated size: profitability 2.1 s (456 × 36 months), billing run 42–52 s (456 × 31), invoice preview 87 ms (14,136 lines); the HTTP + browser walk 125/127 + 24/26 (the four left are a seed/role/gate-wording matter, below). PD-528…PD-541. One owner question still open: PD-501 (signed-sheet basis) |
| 8 | Reporting & migration | **done** (gate GREEN 29 Sep 2026 on synthetic fixtures; `payslip_statement` / `monthly_statement` stay `awaiting_customer_layout`) | 2026-09-25 | 2026-09-29 · `b61c23a1` | `b61c23a1` | T18: main (e4e84ab0) merged in; closing run from an EMPTY DB on `ea7a5cb0` — tsc -b / typecheck / lint / lint:money clean, contracts 322, app 139 files / 2,028, api **639 files / 7,834 passed / 2 failed** / 1 expected fail / 3 skipped / 2 todo (2,157 s) → both reds fixed in `b61c23a1` and re-run green (a seed filter of ours dropped the p4 witnesses' roster; main's PD-594 put a `Math.round` in api/src/money — INV-6), `gate:phase 8` 43 / 102; §4 perf: report 25,000 rows 527 ms, xlsx 755 ms, statement PDF 456 slips 1.7 s, RP-3 150 ms, audit timeline 38 ms (2,001 cold-partition events), reconcile 650 persons 27 ms, profitability 456 × 12 months 2.1 s (quiet machine); §3 walked in the running app in three rounds — r1 on tajwal_dev found 16 findings (7 product defects incl. the E-9 installment re-key blocker), r2/r3 after four fix rounds: items 1–9 PASS (7–9 on an isolated seeded DB, `tajwal_qa_p8gate` — tajwal_dev's one posted batch per entity was spent by r1). PD-595…PD-614. Customer report templates, control totals and client data still awaited (gate §6); one owner question: the app shell's screen codes (T18-W-10 — **answered 30 Sep 2026 by PD-627**: codes hidden from end users) |

Status values: `not started` · `in progress (last green: P<n>-T<nn>)` · `partial (gate red: <what>)` · `done`.

## Task log

Append one line per landed task: `YYYY-MM-DD HH:MM · P<n>-T<nn> · <implementer: kimi-k3 | sonnet-5 | opus-5 (orchestrator did it directly)> · <commit> · <one-line note>`
2026-10-01 · approval routing rev 4 built on issues/approval-routing
2026-09-30 15:48 · PD-628 · PD-629 (owner requests, orchestrator-direct) · `39545c11` `4dbd8116` `ea13f720` · R-2 generated snapshots follow their cycle and `proposed` = `closed` on every roster path (migration 1090, per-pattern generation audit, `GET /cycles/{id}/generated-patterns`); payment-run START and SETTLEMENT refuse (409 `BookingMonthLocked`) when the settlement-booking month is proposed/closed — a free-date cycle's END month (PD-441); the PD-624 unapproved-days check stays on the freeze only (owner) · tajwal_dev migrated to 1090 · not pushed

2026-09-30 18:30 · OWNER-30 (owner rulings PD-623…PD-627; PD-501 left OPEN by owner instruction) · Claude Agent lanes (sonnet: PD-623, PD-627; opus: PD-624, PD-625+626), orchestrator review + integration on owner30/integrate · landed: merge-scan completion audited as `run` (PD-623; report runs unaudited); unapproved person-days (`payroll_eligible = false`) are a non-overridable close blocker and refuse the payment-run freeze, shown on P-11 «أيام بانتظار الاعتماد» — the run still computes every day (PD-624, answers Q-P6-1); reopening a month holding a non-final half of a cross-month cycle settlement → 409 `CycleSettlementSpansPeriod` (PD-625); department close refuses live contracts/assignments/attendance on or after closed_on → 409 `DepartmentHasDependents` (PD-626, answers QA-163); shell hides screen codes (PD-627, T18-W-10) · checks: 23 api files / 106 passed on a fresh clone after main (39545c11) merged in, app 142 / 2,054, app typecheck clean; api tsc 3 pre-existing errors (grid.service.ts:349, m6-external-reverification-lapse.spec.ts); GitNexus impact/detect-changes NOT run (runner cannot launch) — callers checked by grep · open: payment START and settlement not gated by PD-624 (owner may extend — **settled by PD-629**: start/settle lock on the booking month instead; the unapproved-days check stays on the freeze only); card refIds (FR-/BR-) still visible; tajwal_dev months need approved days before close

2026-09-30 14:40 · BURNDOWN-2 (S3 list + owner rulings PD-619/PD-620) · Codex via codex-delegate, `--sandbox danger-full-access`: gpt-6-sol/high lanes s1 s2 s4–s9 (gpt-6.1-sol refused HTTP 400 on the ChatGPT account; the owner then ruled no sol models — later lanes use gpt-6-luna high/max), gpt-6-luna/high lane s3; orchestrator: briefs, rulings, line-by-line review of every diff, money review of s8 — sent back s3 (9 parseInt lint hits), s4 (SECURITY DEFINER cleanup broke INV-10 → owner-role maintenance), s8 (B14 needed the per-window ruling), s2 (cross-entity witness leaked a second-entity world and broke later files' setup); fixed directly the permission-coverage allowlist for the `rules.dry_run.progress` SSE type and T-14's WHY comment · landed: A-9 dry run as a durable pg-boss job + SSE (A07/B26, 1030); grid groups carry person-day alerts (A20 — a real defect the INV-9 witness found); money lint walks .tsx (A09); witnesses A10/B32 A15 A27; 1050 travel comment (A30); rule-template retirement (A04/B29, 1060); expired flip previews pruned by owner-role maintenance (A05, 1061); no approval notices to past-due reps (B07); OpenAPI paths from registered routes + Zod pipes (B27); OT grant overlap 409 + exclusion rail (B21/A13, 1080); from-to repair writes a neutral adjustment row (A25); R-3 pattern authoring screen + r3 action (A28); pair re-attribution recomputes the old contract-day (B18); per_month_total rounds each class once per rule window (B14); audit writers pass the subject entity (A01); no read auditing anywhere (PD-620, resolves A18) · rulings: A33 collapse (no change), A21 note-only not a save, A19 clock_drift dropped for now · merged main `642bfa6d` (ff over `bd/integrate`) · closing check on the integrated tree, fresh DB: tsc -b / app typecheck / lint / lint:money clean; api 260 files / 5,286 passed (union of every lane's list + all invariants + authz + every rounding/audit spec); app 142 / 2,047 · not done: A22/A16 perf (measure on a quiet machine), A34 daily-sheet template catalogue (design question), merge.scan and report-run completion lost their only (mislabelled read) audit — a write-event shape is a follow-up; owner Qs Q-P6-1, cycle first-half reopen, PD-501, QA-163, T18-W-10 (all but PD-501 answered 30 Sep 2026: PD-624, PD-625, PD-626, PD-627) · tajwal_dev NOT migrated (1030 1050 1060 1061 1080) · evidence `tajwal-burndown-work/runs/s*/`
2026-09-30 13:30 · QP1-FIXES (QP-1 remaining findings) · Codex via codex-delegate, `--sandbox danger-full-access`: gpt-6-sol/medium F091 (+1 delta) and F092, gpt-6-luna/high F094, QA retest lanes R1 (luna/high), R2 (sol/high — gpt-6.1-sol is refused for a ChatGPT-account Codex), R3 (luna/high) ; orchestrator: main typecheck repair, reviews (reverted F092's >20 h manual-pair refusal and F091's midnight_ph template widening; fixed F094's `paired` to count superseded pairs and its unreported TS errors), merges · `702aea5b` `1a41d658` `da41c4ee` `409d96a0` `60cc1472` · PD-621 (QP1-091 owner ruling: PH on a rest day splits + queues), PD-622 (T-6 overnight repair; undo = T-1 correction). QP1-040/090/001 + T-8 history were already fixed by the burn-down and pass through the UI; QP1-095 withdrawn (INV-6 per-line truncation). Report: `qa/attendance-exceptions-runs/2026-09-29-run-01/REPORT.md` §13.
2026-09-29 23:20 · BURNDOWN (post-phase-8 defect burn-down, owner's choice over a P8b phase folder) · Codex gpt-6-sol (effort high) via codex-delegate, `--sandbox danger-full-access`: two inventory lanes (66 items from STATUS/gates/DECISIONS/qa), two adversarial verification lanes (S1/S2: 33 confirmed, 8 partial, 4 refuted, 3 need a ruling), twelve fix lanes l1…l12 + three review deltas ; orchestrator: the grouping and briefs, a line-by-line review of every diff — sent back l2 (org reads filtered by `legal_entity` data-scope grants emptied every read for site-scoped users), l4 (discretion derived on manual records broke PD-588's timesheet import; the lane had rewritten the fixture to hide it → PD-615), l8 (T-5 report as raw JSON → Arabic CSV); fixed directly 0910's index name (A-6's LookupCodeExists maps `reason_code_domain_code_key`), 1020's FK `ON DELETE CASCADE`, a 120 s budget on a seed witness · branch `issues/burndown` `46cf43bf` `b63d1de5` `a64365e8` `8ace32f1` `29a0e797` `00a870db` `e03679a3` `7020096b` `f243557a` `53ae6f2d` `6a3753a0` `b0141115` `c74bf9e3` +merges · migrations 0910 (reason_code per entity), 0930 (punch_pair.superseded_by_pair_id), 1020 (external session rate bucket) · PD-615…PD-618 · closing check on the integrated tree, fresh DB: tsc -b / app typecheck / lint / lint:money clean; app 140 files / 2,036; api union of every lane's re-run list 168 files / 1,286 passed + 2 timing-only (M3's 5 s fixture pin under load — passes alone; the seed witness, now 120 s); authz 15 files / 3,532 · owner rulings needed (PD-618): B18, B14, A33, B21/A13, A28, A21 note-only, A25; plus the carried Q-P6-1, cycle first-half reopen, PD-501, QA-163 department close, T18-W-10 · not done (S3 / larger): A07/B26 async dry run, A22 regeneration perf case, A01 audit entity on direct writers, A04/B29 template retirement, A05, A09 money lint on TSX, A10/B32, A15, A16, A18, A19 clock-drift detector, A20, A27, A30, A34, B07 lapsed-rep notices, B27 OpenAPI paths · `api/Dockerfile` build unverified (Docker Hub pull timed out) · tajwal_dev NOT migrated (0910/0930/1020) nor reseeded (26 May, GAS/Golden, per-entity reasons) · evidence `tajwal-burndown-work/runs/`
2026-09-29 21:30 · P8-T18 (phase 8 DONE — gate GREEN) · Codex gpt-6-luna (effort max) via codex-delegate, `--sandbox danger-full-access`: one walk lane (r1 + a report delta after its 3 h watchdog, r2, r3), one fix lane (five rounds: F1–F5, D1–D3, G1–G6, H1, J1–J2), one docs lane (the PD draft) ; orchestrator: main merged in twice (`c2af29b5` — the auto-merge exported `contractScopeClause` twice; `8d977402`), the M5 portal-scope pin 700 → 728 + a reporting shard file (`6afd70e0`), gate.md §3 in the ruled wording (A-15/R-2/R-12/R-14/R-16, `4bc671de`), every walk finding ruled against P8-RULINGS before briefing (r1: W-01/02/03/05/06/08 were the walk's own errors; r2: W-202/W-207 rejected), an Opus review of every fix round (three client-side label hacks sent back to the server/data: 0852, E-6's reason name, RP-4 labels; the audit-actors DISTINCT over audit_event rewritten to probe per account), PD-614 for the walk's rulings · `20a51eff` `d8305a5b` `bac05076` `ea7a5cb0` `b61c23a1` +merges · the green suite missed: E-9 could not re-key installments (A-15's gate step), the schedule recipient picker was empty for the payroll accountant, PDF export failed in every running server (print-bundle path relative to dist), RP-3's chase list kept a voided override, RP-4 could not list by actor, RP-2 history rows could not be opened · evidence `tajwal-p8-work/runs/t18-walk/{REPORT.md,r2,r3}`
2026-09-28 23:45 · P8-T10b · P8-T13 · P8-T14 · P8-T15 · P8-T16 · P8-T17 (wave 3 CLOSED, on branch `issues/p8` — NOT on main) · OpenCode deepseek-v4.1-flash/high via opencode-delegate (owner policy for this wave; Codex gpt-6-luna max as the rate-limit fallback — never needed): five task lanes + one integration lane, fourteen fix rounds (T16 4, T17 3, T10b 2, T13/T14 2, T15 2 + one session lost to a provider 400 at ~550k context and continued fresh) ; orchestrator: main (325e1c3a) merged in first (`d2952028`: errors.ts both blocks, advances keep entity scope + migration_posted + main's cancelled_at), rulings W3-1…W3-14 (`tajwal-p8-work/briefs/w3-*.md` — they become PDs at landing), an Opus review over every lane diff and an Opus verification over every fix round (T16: the first pass was green only because its fetch stub accepted any body — paste/verify/control totals/explain/post all failed against the real API; T10b: roster_variance's grain replaced and a per-day requirement invented → W3-5; T15: names masked for 4 of 7 RP-3 roles; T13: publish of a stale definition, a preview audited per keystroke; T17: baselines carrying today's clock, masked money, an empty reconciliation, then volatile blanking in PRODUCTION PDFs), the baselines approved by viewing them, and orchestrator-direct fixes: wave-0 spec races/contradictions (e09, p06 fixture), the RP-4 migrate gate, the reporting authz shard main's sharding lacked (`cbca9166`) · `5ffe41f6` `f6af54f6` `2a1b8f44` `9eb11916` `e0e8dd59` `aa8ce6de` +merges · closing check (owner: targeted sets): app 138 files / 2,002 passed; api p8 gates + L + authz + p0/p1/p2/p3/p5/p6/p7/e2 + cases b/h/k + money 6,002 passed + 4 red — all main-merge seams (reporting shard; main's 0745 without a Mover; main's advance-schedule spec without the run entity), fixed → 41/41 on a fresh clone; tsc -b / api + app typecheck / lint / lint:money / build:print clean; perf (gate §4, sizes asserted): report 25,000 rows 505 ms, xlsx 762 ms, 456-slip PDF 1.7 s, RP-3 140 ms, audit timeline 35 ms (2,001 cold-partition events), reconcile 5,200 plans 48 ms, profitability 45 ms; baselines statement.png `abb2c1b7…`, reconciliation.png `ebb142d0…`
2026-09-27 23:30 · P8-T08 · P8-T09 · P8-T10 · P8-T11 · P8-T12 (wave 2 CLOSED, on branch `issues/p8` — NOT on main) · Codex gpt-6-luna (effort max) via codex-delegate, `--sandbox danger-full-access` (five task lanes, fourteen fix rounds: T08 4, T11 4, T09 2, T10 2, T12 1) ; orchestrator: main (b8df63c7) merged in first (`b59b12fd`), rulings W2-1…W2-23 (`tajwal-p8-work/briefs/w2-*.md` — they become PDs at landing), an Opus review over every lane diff and an Opus verification over every fix round (T08: stored money cells as JS numbers, a drain that died on 1 Oct — partitions on the app role, unprojected cross-user headers; T11: cross-site leaks in five runners, audit payloads unmasked, a 200-row cap, a fail-closed scope that refused every scoped caller; T09: hours as text, a quadratic pager; T10: an unsealed page, a process-local token map → stateless W2-22), and orchestrator-direct fixes with witnesses: the preview's bind count (a6ffbc6b), R-12 over job-number person roots (3326a564), a masked column ordering rows (visible-only tiebreak), the EOS cap trimming other runners' scope sets, the migrate routes moved out of kernel/audit (the p6 arrow gate, 40f3806b), W2-23 (bidi text via poppler — pdf.js returns Arabic in visual order), a dozen wave-0 spec defects · `499d4b6c` `2125551d` `24e03d77` `b8096048` `c16dfe5d` `4c729630` `40f3806b` `681d3b83` +merges · closing check (owner: targeted sets, not the whole suite): p8 gates + L cases 132 passed + 2 red (bidi-pdf: T17 baselines; the calendar strip → new P8-T10b), regression set (authz, p0, p1, p3 imports, p5, p6, p7, e2, H, K) 4,874 passed + 0 red after the arrow fix; tsc -b / api + app typecheck / lint / lint:money clean
2026-09-27 19:00 · P8-T03 · P8-T04 · P8-T05 (+T05b) · P8-T06 · P8-T07 (wave 1 CLOSED, on branch `issues/p8` — NOT on main) · Codex gpt-6-luna (effort max) via codex-delegate, `--sandbox danger-full-access` (four task lanes, eleven fix deltas: T03/T04 4, T05 2, T06 1, T07 2, one migration fold) ; orchestrator: main (6652eae4) merged in first (`032e7fbb`, p8's 0715 dropped for main's 0716); rulings W1-1…W1-41 (`tajwal-p8-work/briefs/w1-*.md` — they become PDs at landing); an Opus review over every lane diff and an Opus verification over every fix round (T03/T04: 4 blockers — views summing every payroll version, void billing lines, every profitability/coverage snapshot — then a scope leak through dated work-package joins; T07: audit_event.legal_entity_id was NEVER written, every event carried the default entity (W1-4, fixed at the writer); T05: an SS post erased ss_number, writes ignored data scope, E-6 still showed 0.0000; T06: sheet totals summed, clean diffs failing at apply); seven wave-0 test defects fixed (semantic-visibility masked total, EOS national_id collision, posting-kinds double entry + string amounts, e6's entity-wide 3200 → the person's 1000, e09 without the R-6 channel, the explain-reason actor, audit-explorer's NotFound code) · `a2b23a4e` `6d913b8c` `e622fc66` `d20638bc` `e79f384e` (+ `e55ed14e` main's kind-preview lint error) · closing run on an EMPTY DB at `d20638bc`: tsc -b / typecheck / lint / lint:money clean, contracts 13 / 319, app 1,899 + 16 (e09, rp1–rp4 → T13–T16), api 7,509 passed + 37 failed → 35 p8 cases each owed by T08/T10/T11/T12/T17 + m3's 5 s fixture (load; passes alone) + PD-420's scoped-LIMIT gate (a T05 regression, fixed in `e79f384e`)
2026-09-25 17:40 · P8-T01 · P8-T02 (wave 0 CLOSED, on branch `issues/p8` — NOT on main) · Codex gpt-6-luna (effort max) via codex-delegate `--sandbox danger-full-access` (two recon lanes, a base lane + 1 review delta, test lanes α/β + 1 review delta each) ; orchestrator: the rulings `tajwal-p8-work/P8-RULINGS.md` R-1…R-19 + A-1…A-25 (v1 refuted by three Opus refuters — R-2/7/9/12/14/16 — then a critic with 6 blockers), an Opus review of every lane diff (base 16 findings, α 27, β 52 — all fixed), the app typechecks the lanes misreported (`tsc -p` under app/ checks nothing) · `864e3bc` `7118090` `730980a` `b7d5841` `c0f16e5` `cec1a81` `11e6db3` · main was red at `2576a9a` (T-4 coverage spec after the person picker; a lint error; 0409 sorted below 0709 so an EMPTY-DB migrate dropped `classification_missing` — 30 api reds, fixed by 0715). Owner context: no client data yet — every migration fixture is synthetic. Closing run from an EMPTY DB on `11e6db3`: tsc/typecheck/lint/lint:money clean, contracts 319, api 546 files — 7,262 passed + 82 failed (80 = the new p8 gates + L01–L10, each red for its owing task; 2 = `gates/p1/movers-registered` naming `opening_balance_plan` — owed by T05, a merge Mover), app 1,684 + 18 (17 = the new e09/p06-migration-posted/rp1…rp4 page specs; 1 = r04 load flake, green alone).
2026-09-24 21:30 · P7-T13 · P7-T14 · P7-T15 · P7-T16 (a+b) · P7-T17 · P7-T18 (phase 7 DONE) · Codex gpt-6-luna (effort max) via codex-delegate, `--sandbox danger-full-access` (a recon lane, a base lane, seven task lanes, eleven review deltas, a fixture lane, a closing fix-up, a walk lane, two walk-fix lanes, a polish lane, two perf lanes) ; orchestrator: R-31…R-44 (PD-528…PD-541) — the v1 draft refuted by an Opus pass (6 of 7 wrong/incomplete), two Opus reviews over the screen diffs (T14 10 defects, T16a 9 — B-2 could issue an unpreviewed scope, B-5 named a rule that never ran), the spec fixes the rulings needed (b02/b03/b04/b05/b06/b07), the seed's rule-set design (R-41: the seed authors its final state; the checkout profile stays a draft — p0 pins v1 as system-scope) · `c17b75a` `91c9c73` `97ca53c` `bfb670f` `efd7753` `f3b7bc5` `60fa4fc` `3b036c7` `fc68870` `f9a1656` `10b6b5c` `c10f6b1` `0a57b5f` `dc9dbf3` · the closing run found what every lane report missed: the app typecheck (`tsc -p tsconfig.json` under app/ checks nothing — references-only); the walk found the invoice list 422 and the quotation list 500 in the running app, `exact_amount` unmasked for site roles, unbilled cost record-level, corrections 404 after a contract successor (R-42) — all fixed with falsifiers; gate §4's billing run was never measured at size and missed (80 s) until batched
2026-09-23 23:00 · P7-T09 · P7-T10 · P7-T11 · P7-T12 (wave 2 CLOSED) · Codex gpt-5.6-luna (effort max) via codex-delegate, `--sandbox danger-full-access` (four lanes, eleven review deltas, one R-8 exploration and one HTTP-walk lane) ; orchestrator: the owner's R-8 choice (the billing-face split, R-28), R-27 (corrections — an adversarial Opus pass found 5 blockers in the draft), R-29/R-30, an Opus review over every money diff and every fix round (T09 ~60 findings, T10 ~35, T11 ~35 — most money-wrong in all-green code: payroll versions counted 2–3×, the current payroll run picked per entity instead of per contract, a client scope's revenue always 0, a next-period correction lost on supersede, a held title-override line never billable), a dozen wave-0 fixture defects fixed (the catalogue prices gradeIds[2] while contracts carry gradeIds[0]; draft lists; a subject-less payroll run; K1's arrange and cents comparison; computes before reads), INV-6's two new truncation sites declared · `415d827` `8ace995` `4a26174` `432c483` `8d332db` +merges · **Wave 2 is closed:** the billing run, corrections + credit notes (0714), profitability/variance/coverage, the reconciliation classifier. Closing run from an EMPTY database: lint / lint:money / typecheck clean, contracts 301, api 6,889 passed + 7 failed (T17 only), app 1,516 + 19 (T13–T16 screens), zero regressions; HTTP walk `runs/walk-w2.mjs` GREEN 133/133 — it found the one defect no spec had (the run never re-classified a record with invoiced lines, so a re-opened invoiced day never produced a correction). Next: wave 3.
2026-09-23 12:55 · P7-T05 · P7-T06 · P7-T07 (a+b) · P7-T08 (wave 1 CLOSED) · Codex gpt-5.6-luna (effort max) via codex-delegate, `--sandbox danger-full-access` (five lanes, ten review deltas) ; orchestrator: the owner's supersede ruling (two hands, R-23/PD-498, 0711) and its adversarial review (0712 — the credit lines could not be negative), R-24…R-26 (PD-499…PD-501), every money diff read line by line plus three Opus passes on the invoice service (13 + 5 defects), eight wave-0 spec/fixture defects fixed (string pins on exact decimals, draft price lists in the worlds, the JS-number corpus sum, the unmatched sheet row, K4 case 4 seeding the OUTCOME, K4 case 5 comparing money with hours, the INV-9 pin, reopenDay's payable write), the closing run's dependency-law regression (money → surfaces) fixed through a billing hook, and a 21-step HTTP walk of the new routes that found three defects no spec had · `3386a69` `00f3900` `1455639` `5019c26` `8617534` `0db6405` `22771ad` `4ab6160` +merges · **Wave 1 is closed:** pricing, the two sources + the billing classification writer (AMCO July reproduces 2,071 / 1,759 / 8,655.5 h exactly), invoices with the two-hand supersede, templates, non-labor, quotations. Closing run from an empty DB: lint / lint:money / typecheck clean, contracts 301, api 467 files — 6,788 passed + 54 failed (T09 9 · T10 8 · T11 11 · T12 5 · T17 7 · T09–T12 routes 12 · T10's correction-next-period arrange 2), app 1,516 + 19 (T13–T16 screens), zero regressions. Next: wave 2 (T09 run — 0713, R-8 first; T10; T11; T12).
2026-09-22 23:55 · P7-T02b · P7-T04 (wave 0 CLOSED) · deepseek-v4.1-flash via OpenCode (the seam lane, four test lanes α/β/γ/δ, the queue-kinds lane, three review deltas) ; orchestrator: the rulings PD-483…PD-497 (R-1…R-22, see DECISIONS.md), the seam widened twice (reconciliation statement components; the band cross-check), 0710, the T04 reviews — correction specs moved upstream of billing's own output, a K2 green-for-the-wrong-reason made to ask the system, ten fixture-only pins removed, a vacuous R-20 case tightened — and the closing run · `46132f7` `cc7b5a5` `ad56527` `000ac7e` `6e7f6a7` `56d5da6` `68f6117` · the closing suite on the integrated tree from an EMPTY database: lint, lint:money, typecheck clean; contracts 301; api 6,692 passed / 106 failed / 2 skipped / 2 todo — ALL 106 failures are the new phase-7 tests red for their named reason (T05 9, T06 14, T07 41, T08 4, T09 7, T10 2, T11 11, T12 5, T17 7, phase-4 source halt 6), zero regressions, zero load failures; app 1,516 passed / 19 failed — all 19 the new b01…b07 screen specs (each: the screen still reads @tajwal/seed-data). R-18 (AMCO's OT is the hours beyond 8, verified over all 1,265 worked rows) and R-1's payroll consequence go to gate.md §6 as client-review rows. Next: wave 1 — T05 pricing, T06 sources + writer, T07 invoices/templates/non-labor, T08 quotations
2026-09-22 23:10 · P7-T01 · P7-T02a · P7-T03 (wave 0, first half) · deepseek-v4.1-flash via OpenCode (five lanes: schema, template versions, legacy-statement extraction, AMCO daily-sheet transcription by vision, plus two review deltas) ; orchestrator: the rulings (v1 refuted by an Opus reviewer — 6 wrong, 7 incomplete — and rewritten as v2 against the code), a second Opus review of the DDL (19 findings + the orchestrator's 7, all fixed with witnesses), the IBAN leak caught in review, the frozen template literals verified against the pre-change code, IN/OUT/JOB spot-checked against the page images, the 17-error typecheck the lane misreported · `60002ca` `bdb9982` `da7d4a7` `761f694` `d0436b6` · migrations 0701–0708 (billing_classification, billing_line with four one-original indexes and the INV-19 rails on four tables, invoices/templates/credit notes, corrections, non-labor, quotations + price_list_item.person_id, snapshots); four templates at their phase-7 versions; K1–K3 legacy statements + Maint client plan + K4/K5 daily sheets + K6/special-period/corrections fixtures. Findings against gate.md recorded, not forced: K1's «pasted» 1.0483/1.1290 are implied AM÷AH quotients; K2's 248/260/280 salaries are stored nowhere; K3's AG/AH are pasted constants. The AMCO paper total is 12,484.9, the computed 12,485.5. Registering the checkout/calendar sources changes PAYROLL too for a contract that resolves them — the documented design (third meeting analysis :88, «السعران يقرآن من نفس المخرَج»), to be a PD and a gate.md §6 client-review row. Full gate on the integrated branch from an empty DB: contracts 245, api 429 files / 6,170 passed / 1 expected fail / 2 skipped / 2 todo, app 109 / 1,515, lint and lint:money clean, typecheck clean after `d0436b6`. Next: P7-T02b (the billing seam: contracts, service interfaces with owedBy stubs, amounts.ts) is running; then P7-T04 in four lanes
2026-09-22 21:20 · P6-FIX-07 · P6-FIX-08 · deepseek-v4.1-flash via OpenCode (one lane, ~13 min, $0.13) ; orchestrator: the brief, the line-by-line review, the red proof re-run by hand (both cases fail on the leaked foreign row without the predicate), `requires_approval` restored to TRUE on the three close codes (the lane had copied the workflow loader's `false`, silently downgrading what RC-P07/RC-P02 — both `true` — say about a sensitive act) · `2024b26` (ids relabelled from the colliding P6-FIX-05/06 in the phase-7 wave-0 commit) · the two carry-forwards the phase-7 resume block asked for before any phase-7 lane: `GET /api/reason-codes` scoped by the caller's `legal_entity_id` on the count and the rows; `reason_code(domain = 'close')` seeded the FIX-04 way and read by the close-override self-heal (RC-CL1) and P-11's override modal, the PD-190 workaround removed. Left standing (carried forward, not blockers): `POST /api/reason-codes` writes into the default entity whatever the caller's is; the self-heal's own SELECT is unscoped; an external rep in a non-default entity reads an empty workflow list because the seed writes that vocabulary into the default entity only. Phase-6 gate re-run on a fresh clone before phase 7 (22 Sep, `907a96a`): typecheck/lint/lint:money clean, contracts 230, api 426 files / 6,082 passed / 1 expected fail / 2 skipped / 2 todo (757 s), app 109 / 1,514, `gate:phase 6` green
2026-09-19 11:50 · P6-T16 (gate) · P6-FIX-02 · P6-FIX-03 · P6-FIX-04 · P6-FIX-05 · P6-FIX-06 · sonnet-5 via the Agent tool (five fix lanes, one at a time or two abreast, 9–35 min each) ; orchestrator: the ten-item browser walk (Playwright against the built api + app, `tajwal_dev` reset and seeded through p6), every brief, every review, PD-477…PD-481, the three older gates re-pinned (`c670f14`: PD-454's ten roles, S-1's expired prototype exemption, the `sheets/${kind}` template), one M1 fixture ruling (its codes had «required a note» by the p0 default), spec §2.2 corrected (PD-480), seven kills · `1b2eadf` `ce6df15` `c670f14` `d909984` `ccade57` `e8a09b2` · **The walk is where phase 6’s defects were — six in all-green code, none of them in this plan.** The client's sheet synthesised pending items and its batch approved nothing (FIX-02, `client_approval: null` + `pending_count`); NO production path put a record in a chain — only the seed and the specs called `submit()` (FIX-03: the daily-sheet SIGN through `sync`'s `dailySheetSignedHooks` + `POST /approvals/submit`, PD-477); no `reason_code(domain='workflow')` existed so the rep could not reject from the screen (FIX-04: RC-W1…W4, `reject()` resolves the code in the caller's entity and enforces `requires_note`, PD-478) and then could not LOAD them (`audit.reason_code.read` is staff-only — FIX-06: the route also opens on `portals.client.act` and narrows an external session to the active workflow codes, PD-481); `GET /api/events` had answered 403 to every EventSource since P4-T10 (the guard's declare-or-deny rule; every spec called `controller.stream()` directly — FIX-05: `@SelfService`, an over-HTTP witness and a static scan of 342 handlers, PD-479); the client-rejection resolution is the DEPARTMENT's adjustment right, not HR's (PD-480). Final run: **413 files / 413 passed — 5,955 passed / 0 failed / 1 expected fail / 1 skipped / 2 todo** (11:45–12:54, 69 min); `gate:phase 6` 20 files / 113; app 90 / 1,111; contracts 162; perf 1,503 ms / 34 ms / 603 ms. Handoff: `docs/handoffs/2026-09-19-p6-gate.md`
2026-09-19 07:20 · P6-T16 (walk, first pass) · sonnet-5 via the Agent tool (T16a's seed lane; six small fixes orchestrator-direct with witnesses) ; orchestrator: the seed review, items 1/4/6/7/8/9/10 walked, PD-474 (`alsoPermission`; the guard audits every 403), PD-475 (`AccountSuspended` with the lapse message), PD-476 (phone width: the rail under 768 px, 44 px `Segmented`, S-1's month stepper), the `{rows, total_row_count}` envelopes on two lists, the governing close policy for P-11, C-1/C-2 on the clock · `6ce5568` `705dc42` `c5131e6` `3781e45` `9e7b2a4` `184b0d2` `4d6ebb6` · **The phase-6 seed exists (a chain per department, the JPMC world with pending/flagged items, the lapsed rep, the S-1 account, N-1 fixtures; idempotent, `gates/p6/seed-idempotent` + `seed-witnesses`) and seven of the ten §3 items pass in a browser** — items 2, 3, 5 waited on FIX-02/03, item 10's live half on FIX-05
2026-09-19 10:05 · P6-T11b · P6-T12s · P6-T13s · P6-T12 · P6-T13 · P6-T14 · P6-T15 · sonnet-5 via the Agent tool (two red-spec lanes, then four screen lanes and one api lane, ≤ 3 at a time; T13/T14/T16a hit the session limit at ~06:30 and were resumed from their trees after the reset) ; orchestrator: the briefs, every review, PD-473 (`GET /portal/client/departments` — the server tells a rep its departments; T13 had hard-coded SITE_ID), the /queue-slas station row serving role/dual/rotating, `platform/hooks.ts` letting a DomainError through, the a18 phase-1 «read-only tab» case superseded, T14's production-wide notifyManager scheduler override removed and the specs' one-shot idioms rewritten as retrying waitFor (the phase-5 lesson, again), S-1's pinned month replaced by the live one, four kills · `4fbd588` `b623fed` `325d0b7` `fd5d2a9` `f10b562` `a666bee` `48bf8b2` · **The arrow is back (payroll never imports workflow — close-hooks + a static module-arrow gate) and every phase-6 screen is wired:** A-14, A-19, A-18's delegations tab, C-1, C-2, S-1, N-1, the status-bar bell (the app's one EventSource, PD-469), P-1's counts, P-11's two-step pieces, `docs/ops/pentest-scope.md`. Ten red app files (66 cases) went green; **app 90 files / 1,109**. Found on the way: spec §3's `reason_code(domain = close)` is unseeded (the override modal uses payroll's RC-P07); no «my sites» read existed for the rep (PD-473); the 8-hour external session and per-IP rate limiting are unshipped (listed in the pen-test scope)
2026-09-19 04:15 · P6-T09 · P6-T10 · P6-T11 · sonnet-5 via the Agent tool (three parallel lanes, 34–43 min) ; orchestrator: the briefs, the line-by-line review, PD-470 (an item's stored escalation role owns it), PD-471 (the accountant never overrides its own blockers; no policy row = the matrix's split; the close notification goes to the chain's stations, nothing wider), PD-472 (a read-only sheet without a client station; /portal/me needs a person; an external session reads only a client station's queue — the M5 §2 hole T10 found), five spec corrections (M8 case 2 re-pointed, M9's instants as Dates, M9 case 2 through the sweep, M12 case 6 binding a person, the portal gate's case 3), five kills · `d566ce5` `3bf39a9` · **Wave 2: the escalation job, the close policy and the portals are in — every api-side M file is green.** M8 6/6 · M9 5/5 · M5 647/647 · M12 6/6; gates/p6 escalation-idempotent 3, close-policy-resolution 4, portal-read-audited 3, portal-scope-predicate 3; perf: 9,424 station escalations in 632 ms (30 s), the 456-row sheet in 32 ms (1.5 s). Carried: the 8-hour external session (spec §7) is unshipped; the leave/advance request and its notification are two calls (phase 5's services own their transactions); the assembled slip is reached through `run/reads.ts` (not the payroll barrel)
2026-09-19 03:25 · P6-T04 · P6-T05 · P6-T06 · P6-FIX-01 · sonnet-5 via the Agent tool (three parallel lanes, 26–44 min) ; orchestrator: the briefs, the line-by-line review, PD-466 (own right first; a delegation live on the day of the act) with three M4 corrections whose negative controls were unreachable, PD-467 (edited-since-view = changed after the actor saw it), PD-468 (a batch at a dual station refused), the batch re-wired onto the shared station authorisation, the phase-3 sync-conflict spec's dead status literal (P6-FIX-01), three kills · `85d12ae` `+2` · **Wave 1b: the client item re-opens on later edits and an approved day re-enters the chain (T04); approve-all-except-flagged in one transaction — 14,111 actions in ~1.5 s against a 10 s budget (T05); delegation resolved at the station with acting_for recorded and segregation surviving it on the money side (T06).** M3 4/4 · M4 8/8 · inv-14-portal 4/4 · gates client-item-reopen-on-edit 3, reopen-on-edit-reenters-chain 2, batch-transactionality 2, delegation-resolution; M1/M2/M11 still green. Carried: `ApprovalService.reopen` takes no actor and the reopen action is written by the subscription; the phase-2 `ApprovalReopenSource` seam stays `NoApprovals` (its gate pins it) — the flip reaches workflow through the new `flipHooks`; `approval_batch.duration_ms` is NULL in the row (append-only, measured after) and real in the response
2026-09-19 03:20 · P6-T03 · P6-T07 · P6-T08 · sonnet-5 via the Agent tool (three parallel lanes; all three hit the session limit mid-work at ~02:05 and were RESUMED from their partial trees with a one-paragraph delta after the reset — the working tree carried everything) ; orchestrator: the briefs, the line-by-line review, `onCommit(tx, fn)` in tx.ts in place of T08's pg-client patch, the router swap in the approval service, PD-464 (`contract_expired`; the offboarding side follows the actor's realm), seven kills · `376da6a` `b1d1def` `+1` `e91199b` · **Wave 1a: the chain engine, the notifications and the lifecycle's phase-6 half are in.** M1 12/12 · M2 6/6 · M11 12/12 · M6 3/3 · M7 3/3 · M10 6/6 · M5 §5; gates/p6 state-machine 4, notification-router 4, migration-shape 21; typecheck clean. Carried: the kernel's lifecycle notifications are written directly (kernel → surfaces is a forbidden arrow) and do not push over SSE; `ChainService.list` has no tenancy filter (a query-filtered read, CONVENTIONS §4's known gap); a dual CLIENT station counts approvals from the item's original `opened_at` (no `reopened_at` column)
2026-09-19 01:40 · P6-T02a · P6-T02 (red) · sonnet-5 via the Agent tool (T02a one lane ~18 min; the red wave three parallel lanes A/B/C, 30–78 min) ; orchestrator: the briefs with the per-case pins, the §2.5 A review of every file, the red-wave run on a fresh clone, three corrections (M10 2a/3 asserted the STUB — inverted; M10 2b's notification had no possible recipient), two shared-fixture fixes the lanes found (`seedUser` user_role/data_scope ids and `seedSession` ids collide for accounts ending in the same four characters) · `255426d` `c7e56b3` `bbf5763` `+1` · **The phase-6 case bank exists and is red for the right reason.** Twelve M files + inv-14-portal + four gates/p6 + three perf files + fixtures/p6: **19 files, 76 red on the 404 envelope / `owedBy` / behaviour gaps, 686 green** (M5's 642 generated `can()` rows, the append-only and partition facts, the schema facts), no fixture error. §2.5 A per file is in each header (red for the right reason · reaches the writer · golden not from the SUT · negative control · pins sourced · tenancy probe). Lane rulings carried: M2 seeds 31 (May has 31 days, gate.md's «40» was a count not a calendar); M8's role-policy 403 `details.required_role`, M10's `assignment` dedupe-key shape and the batch-transactionality injected-failure status are the lanes' OWN pins (flagged in the headers); the `override` table has no `subject_kind` (M8 reads `accounting_period_ref`)
2026-09-18 23:20 · P6-T01a · P6-T01b · sonnet-5 via the Agent tool (two parallel lanes, ~19 and ~43 min) ; orchestrator: the briefs, the line-by-line review, two hardenings of 0601/0607 (the station CHECK admits the S-1 request kinds; the flag view joins on legal_entity_id), PD-462/PD-463 from the lanes' two findings, two kills (the approval_action REVOKE dropped → migration-shape red; super_admin re-granted propose_close → the disjointness test red) · `a1d4345` `f409f7a` · **Phase 6's schema and contracts exist and nothing behaves yet.** 0601–0607 (chains, stations, actions/batches append-only, view receipts, client items, workflow_setting, the four PD-452 statuses + `payroll_eligible` GENERATED from status alone, the delegation EXCLUDE + same-realm trigger, offboarded_side/sponsor_user_id, close_policy, notification partitioned + notification_dedupe, the five-flag view); `packages/contracts/src/workflow`; the matrix with `external_client_admin` / `employee_self_service` and 20 codes — authz 2,820 green on a fresh clone, gates/p6/migration-shape 20/20, typecheck clean. Carried to T07: the `offboarded_side` NOT-NULL-on-offboard CHECK lands with the service that writes the column
2026-09-18 21:35 · P5-FIX-27 · P6 wave 0 opening · sonnet-5 via the Agent tool (one app lane, ~7 min) ; orchestrator: PD-449…PD-458, the phase-3 row flip, Q-P6-1, the review, one mutation (the rendered name dropped → red) · **P-4 shows the leave type on a `leave_pay` line (PD-433's screen half)** — `useLeaveTypes()` read once in `Screen`, an id → `name_ar` map handed to every `LineRow`, the label alone while unresolved; spec §1.2's `payslip_line` list gains `leave_type_id`. Phase 6 opened: the phase-3 row is `done` on the laptop ladder (PD-449, the VPS run a go-live item); the inventory of what phases 1/3/5 already ship of phase 6 (PD-450) re-scopes T06/T07/T09/T11; PD-451…PD-458 fix names, the four statuses, `payroll_eligible`'s wiring (Q-P6-1), the roles and codes, the notification partition/dedupe, the flag view, the error codes. App 80 files / 1,043
2026-09-18 16:10 · P3-T39 · opus-5 (orchestrator: the gate re-run, the browser walk of items 1/4/5/11 with Playwright, the perf bisect against a `3119ef2` worktree, the docs) · `4d88e6f` (base) · **Gate AMBER — every line green except §4's import (184.6 s vs 180 s, environment-dominated; see the phase row and *P3-T39 gate run* below).** gates/p3 66 files / 502 + 1 todo; C 9/57; L 5/19; invariants 26/181; contracts 7/162; app 80/1,042; api full **379 / 379 files, 4,449 / 0** on a fresh clone at `4d88e6f` (the first run's one red, a scanner false positive on a doc comment, fixed in between); typecheck · lint · lint:money clean; pairing 1,044/1,054 = 99.05 %, auto-pair 98.01 %; offline-week 7 / 6 / 1 / 0. Manual: item 1 the real workbook 1,708 / 1,560 / 1,557 / 45 / 13 through T-5 and «مكرّر» on the second upload; item 4 456 rows painted in 342 ms and `Ctrl+D` fills 6 cells; item 5 3×5 preview, cancel, the BR-16 422 with the note empty, 200 with it; item 11 enrol → capture offline → kill → cold offline reopen (no login) → sync 6 applied, depth 0, the 9-day-stale banner with greyed suggestions
2026-09-18 15:05 · P3-T37 · P3-T38 · P5-FIX-26 · sonnet-5 via the Agent tool (one app lane, ~14 min) ; orchestrator: the red specs first (`df310cc`), the line-by-line review, three mutations, the app suite, the typecheck bisect · `d45cb54` · **The PWA names itself on the slice request and waits for its device row; a cold OFFLINE start keeps the last confirmed principal (PD-446); T-11's never-enrolled hint; the paste dialog's BR-16 note.** P5-FIX-26: root `pnpm typecheck` had been red since `99dd23c` (p04/p13's payslip-line literals lacked `leave_type_id`) — the phase-5 GREEN record's typecheck line pre-dated that commit. App 80 files / 1,042. Mutations: the device id KILLED (t10), the note KILLED (t01), the offline path KILLED only when both the query seed and the render branch go — the two are redundant for the boundary's own render; the seed is what the sidebar's `useMe()` needs
2026-09-18 14:45 · P3-T36 · sonnet-5 via the Agent tool (one api lane, ~7 min) ; orchestrator: the red spec first (`df310cc`), the review, two spec repairs the lane cited, three mutations · `7e3d2eb` · **A tablet enrols on first contact (PD-445):** `GET /sync/reference-data?device_client_id=&label=` upserts `sync_device_client` in the caller's entity before the slice is cut and issues the slice to it; foreign id 404, retired 409 `DeviceRetired`, no id = PD-306's shape; PD-327's `latest_reference_slice` debt closes. **The lane refused two spec defects with cited lines and was right:** the manual_entry payload's clocks are `HH:mm` (`common.ts:48`), and `SecondLegalEntity.cleanup()` lacked the sync tables. Mutations: `issued_to` KILLED (2 red), the entity check KILLED, the label COALESCE KILLED
2026-09-18 14:20 · P3-T35 · sonnet-5 via the Agent tool (one api lane, ~6 min) ; orchestrator: the red spec first (`df310cc`), the review, one hardening (`trim()` on the blank-cell test), one mutation, the real-workbook run · `a6e6e7d`, `4d88e6f` · **`biotime_export` accepts the customer's OOXML workbook (PD-444):** a zip-signature sniff in `parseImportFile`, the worksheet serialised to the lines `parseBioTimeText` already reads (raw column-A lines, RFC-4180 elsewhere), `physical_rows` = the used rows, structural refusals as `batch_error`. The landed reader over the real July workbook: 1,708 / 1,560 / 37 badges / the window — `TRANSACTION_JULY.expected` exactly. The raw-column-A rule KILLED (3 of 5 red). Follow-up `4d88e6f`: `csvCell` without a bare `"` in a regex literal — `permission-coverage.spec.ts`'s comment stripper read it as an opening quote and scanned the doc comments as strings (the full-suite run's one red)
2026-09-18 13:45 · P3-FIX-11 · opus-5 (orchestrator did it directly) · `df310cc` · **The a09 `ECONNRESET` baseline is closed:** `createTestApp()` listens once on an ephemeral loopback port, so supertest never calls `listen(0)`/`close()` per request and `Promise.all([put, patch])` no longer has the first response close the server under the second. Reproduced red in isolation (1 of 8), 8/8 after; every gate since 13 Sep had carried «api N / 1 a09». Same commit: the five red falsifiers for T35–T38 and PD-444…PD-448 (Q-P3-1 closed by PD-142; the perf protocol)
2026-09-18 13:05 · P5-T27-D · P5-FIX-20 · P5-FIX-21 · P5-FIX-22 · P5-FIX-23 · P5-FIX-24 · P5-FIX-25 · P5-T30 (GREEN) · deepseek-v4.1-flash/high via `opencode-delegate` (lanes A/A2/A3 harness, B extractors, C FIX-20, E FIX-22/23 — until the provider's WEEKLY cap at 09:55) then claude-sonnet-5/max via `claude-delegate` (A5 harness, E3 FIX-22/23, D FIX-21, F FIX-24) ; orchestrator: the rulings PD-427…PD-443 from the docs, every diff review, FIX-25 + PD-439 + PD-440 + PD-443 directly, the lint:money rename (`pattern`), the full suite, the twelve reports, the handoff · 99dd23c 03e5905 · **The §8.2 line is GREEN: (d) = 0 on all twelve units and (b) verified to the figure** (api 4,438 / 1 a09 on a fresh clone; app 1,034; contracts 162). The 95 owner questions had answers in `requirements.md`, the PRD, the analyses and the customer's manual-migration decision. Verifying (b) found what the tag hid: 363 shutdown `basic` rows a day short (the harness's inclusive `effective_to` + `flat_cycle` dropping non-basic seconds → FIX-22/23), JPMC row 1 never produced (`محذوفة` applied as an override to zero → PD-435), phosphate's transition days (classify-before-align → PD-439, PD-417 withdrawn), 335 shutdown overrides never reaching a settlement (`supersedeSettlement` by month → FIX-24) and, reviewing that path, a cross-entity `payslip_line_new` write (FIX-25). 456 shutdown nets compared for the first time (PD-441). Lessons in memory: `pnpm -C api test -- <path>` runs the WHOLE suite under vitest 4; DeepSeek's weekly cap stalls lanes silently; a Sonnet lane that backgrounds a suite ends its turn without the result — the orchestrator runs the suite
2026-09-18 03:30 · P5-FIX-18 · P5-FIX-19 · P5-T30 · deepseek-v4.1-flash/high via `opencode-delegate` (FIX-18 lane) ; orchestrator: FIX-19 directly, the walk's item 11, the perf run, the handoff · 9a614cf 722db90 78fd870 · **The gate run is recorded — AMBER: every automated and manual line green, the §8.2 line RED by the gate's own rule ((d) = 95 over the twelve units).** FIX-18 (PD-425): `GET /overrides?subject=payslip_line:{id}` and P-4's «التجاوزات» strip — approve / apply (with a reason, BR-16) / void; the phase-0 audit list moves to `GET /overrides/audit`. Walk item 11 ✓: effect 34.9113 before approval, the proposer's approve refused, HR approves, the accountant applies, the line shows «تجاوز» at 210 h, one apply audit event, apply on the closed TAD-D03 → the `PeriodClosed` message verbatim. FIX-19 (PD-426): the full run at 9a614cf (358 files · 4,404 / 4) found `gates/p3/seed-idempotent` red — every payroll queue writer raised its item with a literal null SLA and the walk's runtime ids moved between seeds; payroll items now carry the resolved `queue_sla` rule (`payroll/queue-sla.ts`; INV-12 pins it) and the walk is an opt-out seed layer (`seedAll({walk:false})`) — both seed gates green (25/25). §4 perf at HEAD: run-456 10,156 ms · run-all 44,299 ms (1,100) · assembly 1,220 ms + settle 2,035 ms · trace median 1.8 ms. Evidence, the per-unit §5 table, the twelve items' results, the `unconfirmed` list, the owner questions behind the 95 and the FIX table: `docs/handoffs/2026-09-18-p5-gate.md`. Full api at 722db90 (`tajwal_test_p5fix05`, corpus excluded): **358 files · 4,407 passed / 1 failed** — a09 only, the recorded baseline
2026-09-18 02:40 · P5-T27-C4 · P5-FIX-09 · P5-T30a · P5-FIX-10 · P5-FIX-11 · P5-FIX-12 · P5-FIX-13 · P5-FIX-14 · P5-FIX-15 · P5-FIX-16 · P5-FIX-17 · deepseek-v4.1-flash/high via `opencode-delegate` (C4, T30a, FIX-12, FIX-14, FIX-18 lanes) ; orchestrator: the briefs, every review, FIX-09/10/11/13/15/16/17 directly, the gate walk itself · dda7a75 34b8820 c8c5df4 31bf5e6 7f16ada fb5cc4d fb36dad 2c11e2e 0f3f4b3 7afccd6 · **Σ(d) 344 → 95 (PD-417); the phase-5 dev seed for the walk (PD-418); the gate walk (§3) done for items 1–10 and 12, with nine defects found and fixed on the way.** C4: file-rule differences are extractor-emitted `accepted_differences[]` with the formula in the reason; the fixture omissions filled; the corpus is tax-exempt per spec §2.10 (the lane's synthetic (c) tax row refused); (d) cementra-main 127 → 11, phosphate 98 → 51, maint 40 → 14, jpmc 38 → 0, golden 27 → 15, tadamon 5 → 1, cementra-other 3 → 0, gas 2 → 0, shutdown 2, 07/cementra 2 → 1. FIX-09 (PD-419): a superseded settlement frees its slips (override/component/transfer after settlement). T30a: `api/db/seed/p5/walk.ts` seeds the twelve items' objects (456 cycle, two-contract person run, advances + 6,470 gap, held instruction, OT item, EOS subject, closed period); `tax_brackets_missing` on a second entity is unreachable (system rules target one entity — recorded). The walk: P-1 matrix states + late alert ✓ (FIX-11: names resolved per site, «site / department» labels on P-2/P-11); P-2 cycle audit run 456 → 912 slips / 3,648 lines in 21 s, the GAS-D02 run's 14 negative-net halts with queue links ✓ (FIX-12: the cycle reachable from P-2/P-9/P-12); P-4 sibling tabs, primary badge, `ss_employee` on the primary only, «Why this number?» with formula and rounding steps, 4-dp LTR ✓ (FIX-10: the assembled read answered 500 — the FIX-04 class, now a static guard); A-7 tier 4 saved, the 30–42 gap refused inline; P-5 20-day sick approved, days 15–20 at 0 % with the reason ✓ (FIX-13: an exhausted balance 409, was 500); P-8 pot warnings, reservation, acknowledge needs a reason ✓ (FIX-14: names on rows; the PersonPicker on P-4/5/6/7/12/E-10 — a select of the first 50 could not reach the seeded persons); P-6 request 50 → review 40 → approve → voucher (empty refused) → disburse, the reconciliation rows, recovery to contacted ✓; P-13 «نقل» 24 h preview both deltas → apply → void reverses; T-7 no duplicate ✓ (FIX-15/16: a target with no hours refused; an hours transfer zeroed the advance line and posted −10,750); P-12 cycle assembly for one worker → one settlement 22.7812 → 22.78 once ✓; P-10 hold with reason → held list with suspense, file generated without the held worker (0 rows: the other instruction's channel data incomplete), release by the holder refused (PRD-INV-14), release by U-104 ✓ (FIX-17: the hold/reopen reasons read a domain the seed never registers; confirm disabled without a reason; P-11's window); P-11 propose blocked by 20 `unauthorised_overtime` items with owner and T-7 links, one resolved in T-7, propose → approve as HR (U-133; approve by the proposer refused §7.3; approve needs a completed payment run) → مقفل with the frozen snapshot → reopen with a reason → معاد فتحه, reopened_count 1 ✓; E-10 hired 2023-06-01 on 600: 1,157 days, 1900.6160 at as_of 2026-08-01, the `unconfirmed` badge ✓; runbooks 1/3/4/5 exist under descriptive names ✓. Item 11 waits on FIX-18 (P-4 approve/apply/void — no screen had it). Open walk findings not yet fixed: P-2's results table and P-8's rows showed ids for the seed's shutdown workers whose `name_ar` is «—»; P-11's picker still shows ids for closed departments (`include_closed`); a hold with no channel data is silently absent from the file (the row says incomplete). Recorded, not built: `GET /pay-cycles/{id}/participants`, a participant count on `PayCycleRow`; the second-entity bracket case
2026-09-18 00:45 · P5-T27-C3 · deepseek-v4.1-flash/high via `opencode-delegate` ; orchestrator: the brief, the review · ae637a0 · **Σ(d) 438 → 344 (PD-416).** Cut residuals are (c); the leave column window per unit (Golden's annual hours had been read as money); Phosphate's transition-day patterns seeded from the grid; a JOD cell on an hour line converted into hours for the override; GAS يوميات without the PH calendar. (d): phosphate 98, cementra-main 127, maint 40, golden 27, jpmc 38, gas 2, tadamon 5, cementra-other 3, shutdown 2, 07/cementra 2, amco/fingerprint/_smoke 0. What remains is not the engine: FIXTURE omissions (cementra-main `pay_allowance` null for four BD persons — the البدلات sheet; `ss_pots` enrol all 60 where the file's SS sheet deducts 34; phosphate's formula advances omitted), FILE-RULE differences (cementra-main's Friday-sheet weekly rest ratio 8/6.66/5.33/4 h vs §2.5's gap model — needs `accepted_differences[]` or a derived row; jpmc's hand formula `AV31 = (20/11) × AK31`), maint's ~0.68 deduction-side residuals (a deduction column the harness never mapped), and PD-412's both-type leave person. Next: T27-C4 (one lane over tools/corpus + api/test/corpus: the extractor emits the fixture fields and `accepted_differences[]` the analysis supports; the harness reads them) then T30 — the gate row for §8.2 is recorded as it stands
2026-09-17 23:20 · P5-T27-C1 · P5-T27-C2 · P5-FIX-08 · deepseek-v4.1-flash/high via `opencode-delegate` (an extractor lane, a harness lane) ; orchestrator: the briefs, every review, FIX-08 directly · 903c01e a45659d d546aff 1e5595a · **Σ(d) 576 → 438.** C1 (PD-413): the July extractors' `hours_per_day` was the pattern's monthly required hours (210…324, snapped to a 12 h cover; phosphate halted `roster_exceeds_nominal`) — now the modal grid day like May's; Golden's ledgers carry their cached `hours`; jpmc (d) 111 → 44. C2 (PD-414): every declared manual cell is applied as an override (a `payslip_line_new` where the run produced no line; `Friday!` slots and shared line types stay accepted with a note), cohort rules of every kind, SS-on-a-manual-list derived (cementra-other, 07/cementra), cementra-main's AZ/AP column lines; cementra-main 159 → 129, 07/cementra 12 → 6, cementra-other 8 → 3. FIX-08 (PD-415): a `rest_day_multiplier`/`ph_multiplier` rule with `enabled: false` is no rule in the run (the resolver merges the template default — GAS's Eid hours priced ×1.5 under a disabled rule); the allowance ratio's numerator is §2.8's days with basic hours (a worked Friday no longer counts — maint's BA 16/21 → 15/21). Reports regenerated at d546aff: maint 62, cementra-main 127, cementra-other 3, gas 16, golden 50, shutdown 2, 07/cementra 2, jpmc 42, phosphate 129, tadamon 5, amco 0, fingerprint 0. Recorded as file-rule differences (PD-414): cementra-main's per-week rest ratio vs §2.5's gap model, its 48 h Eid lump as a declared region. Next: T27-C3 (cut residuals as (c), Golden's leave inside the basic, phosphate's المطلوب, jpmc's 2.5× hours, cementra-main's derived rest rows and SS population, maint's unmapped gross, gas's Eid grid — PD-416) running
2026-09-17 21:05 · P5-T27-B2 · P5-T17b · P5-T27-B1 · P5-FIX-07 · deepseek-v4.1-flash/high via `opencode-delegate` (three lanes: fingerprint pipeline, the four case-spec rewrites, the harness's second pass) ; orchestrator: the briefs, every review, the H1 INV-20 pin, FIX-07 directly · 872149a 500fff6 16e8157 06d7c8c · **Σ(d) over the twelve corpus units 1418 → 576; the last four T03 reds are green.** T27-B2 (PD-409): `api/test/corpus/punches.ts` seeds the fingerprint unit through the phase-3 corpus fixtures and runs cleaning → pairing → attribution → the scoped classification run; presence = any attributed check-in on the Amman date (or a classified day with seconds); guards 1,560/1,557/45, 34 × 31 cells, pairing 1044/1054 (99.05 %); (d) 656 → 0. T17b (PD-410): J1/J2/J5 seed both halves on ONE contract (`seedPayrollMonthFixture({contractId})` widens the window), the flat_cycle cohort through `extraRules`, the cycle run + compute job, assemble/settle per person — every pin kept; H1's second case runs two department runs for one person-month: one assessment (24 days), one posted ledger row, one `ss_employee` line (INV-20; tax re-enabled — the lane's «requirePrimary would throw» was refuted by `tax/calculator.ts:175-201`). T27-B1 (PD-408): totals attributed to their explaining rows, leave ledgers seeded as requests, `COLUMN_LINES`, AMCO's three grids + modal cover, tadamon's formula advances derived (row 11), tadamon `rest_proration.enabled=false` (all 35 slips had halted `roster_exceeds_nominal`); (d) maint 101→75, cementra-other 21→10, gas 44→26, golden 46→40, 07/cementra 28→12, tadamon 18→5, amco 93→0; unchanged: cementra-main 159, jpmc 111, phosphate 136, shutdown 2. FIX-07 (PD-411, PD-393): an override on a non-hour line applies its value as money (25 stayed 25, not 625); the daily-wage leave hour is the model's own per `rate_source` (fixed-site-rate 14/8 sick day = 14.0000, was 290). PD-412 recorded (one `leave_pay` line type carries no leave type — schema change owed). Full api at FIX-06: 4,359 pass / 5 fail (the four T17b specs since green + a09 flake) — effective 4,363 / 1. Remaining (d) readings for the next pass: the July extractors' `hours_per_day` = monthly required hours (jpmc/phosphate halt `roster_exceeds_nominal` under a 12 h cover; `cover-hours.ts` is a workaround) and golden's annual ledger extracted as formula strings — an extractor lane (T27-C1); cementra-main's monthly OT/PH classification (159), maint's (a) manual cells accepted-not-applied, shutdown's row-9 hand rate not a flagged override, gas يوميات days classified rest/holiday — a harness/profile lane (T27-C2)
2026-09-17 19:40 · P5-FIX-05 · P5-FIX-06 · opus-5 (orchestrator did it directly — witness specs first, each red on HEAD) · 1320ffa 18d9333 · **T27-H's three engine findings fixed, and the fourth the fix uncovered.** FIX-05 (PD-404…PD-406): the five basic pricers stored per-SECOND `unit_rate`s beside the premium lines' per-hour ones — one unit now (PD-355's 600 ÷ 248; `unit-rate-is-per-hour.spec.ts`), and `dailyWageBasicHourly`'s `salary_div_days` is salary ÷ days ÷ day_divisor; `ot_rule.base_override` on a daily-wage contract rides the statutory 8 h × calendar days (Golden 39.5 h = 57.7368, was 14318.75); `reprice()` multiplied the per-hour rate by the new SECONDS and dropped the premium multiplier (jpmc's 27 h override 235161.29 → 81.65; premium lines scale by the hours ratio, other hour lines move by Δhours × unit_rate — `override-reprice.unit.spec.ts`); the settlement selected slips only from completed/frozen runs, so one `negative_net` person zeroed the month's `net_payable` — a halted run is a finished run, the halted person's slips are excluded by slip status (`settlement-assembles-from-a-halted-run.spec.ts`). FIX-06 (PD-407): worked holiday/rest hours no rule prices as a premium are folded into the basic hours for pricing with a trace step (`unpriced-premium-work-is-basic.spec.ts`). Phase-5 gates/cases/invariants after both: 460 pass, the four T17b reds unchanged. Recorded, not fixed: the rate-change segment lines keep the segment `pay_rate` as `unit_rate` (DD-9's pinned spec) — the one hour-class line not per hour. Next: T27-B1 (harness: attribution, leave ledgers as requests, column lines, AMCO seeding, tadamon formula advances — PD-408) and T27-B2 (fingerprint through the phase-3 punch pipeline — PD-409) running
2026-09-17 18:40 · P5-T26 · P5-FIX-03 · P5-T28 · P5-FIX-04 · P5-T27-H · deepseek-v4.1-flash/high via `opencode-delegate` (two harness lanes, one perf lane, one harness-gap lane) ; orchestrator: the briefs, every review, FIX-03 directly, PD-403 · e15f4c5 a5bd4c5 046218d 3d94e27 · **The corpus harness runs all twelve units end to end and the four budgets are measured.** T26: `api/test/corpus/{harness,profiles,derivations,hours-diff,cover-hours}.ts` — each unit seeds the default entity from its fixtures per PD-401, configures the profile from `profiles.ts` (parsed against the template schemas), starts the run by `{department_id, year_month}` or the cycle, applies the file's exceptions as overrides on the real lines, diffs per cell into the four buckets and writes `api/test/corpus/out/<unit>-<runId>.md`; twelve red unit specs + `_smoke`. FIX-03 (orchestrator): every GAS/maint/golden run died on `payslip_line_amount_is_truncated_exact` — a 34-dp exact rounded UP by NUMERIC(40,20) beside a truncated amount; the line builder now cuts `exact_amount` to 20 dp toward zero before the 4-dp cut; and an override on a money-only line divided by zero in `reprice()`. T28: run-456 10.9 s, run-all 22.7 s, assembly 1.2 s, trace 4.3 ms (`api/test/perf/p5/*`). FIX-04: six reads appended `scoped()`'s predicate after ORDER BY (42804) — cycles participants, ss wage bounds, tax brackets, run list/payslips, run reads — now sort in memory (`scoped-reads-order.spec.ts`). T27-H: the harness's systemic gaps — `COLUMN_MEASURES` (the AM..AQ hour columns read as Σ quantity_seconds ÷ 3600), gross/net from the slips and net_payable from the settlement, one `pay_model` cohort rule per non-monthly attendance type carried through `seedPayrollRuleLayer({extraRules})`, the shutdown cycle's day keys dated through `cycle.day_labels`, `_smoke` regenerated from the engine's arithmetic (d = 0). Bucket (d) before → after: cementra-main 369→169, cementra-other 49→21, gas 55→44, golden 82→49, maint 359→101, shutdown 0(false)→2, amco 93→93, 07/cementra 78→28, jpmc 121→113, phosphate 237→137, tadamon 87→18, fingerprint 656→656. Three engine defects surfaced for FIX-05 (below). Harness gaps still open for the burn-down: leave ledgers not seeded as requests (maint); tadamon's `inputs.advances[]` extract `undefined` (fixture); fingerprint punches not seeded; AMCO's OT unclassified (`cover-hours.ts`); 07/cementra's AV all-hours flat column; gas's Eid hours `holiday_work` vs basic; cementra-other's allowance 625 vs 25; a gross/net delta explained by a (b) row still lands in (d)
2026-09-17 23:50 · P5-T24 · P5-T25 · P5-T29 · P5-FIX-02 · deepseek-v4.1-flash/high via `opencode-delegate` (four extraction lanes, one runbooks lane, one fix lane) ; orchestrator: the briefs, the review, PD-401/PD-402, the harness type widenings · d733ab3 90c3c36 ac8282e · **The twelve corpus units are extracted; the four runbooks exist; two runbook-found defects fixed.** Twelve `api/test/corpus/units/<unit>/` fixture sets from the customer workbooks (inputs from the formula load, expected from the cached values, hours as integer seconds, money as text, hand-reviewed person maps with ghosts and twins, every dropped cell reasoned, byte-identical on re-run; fixtures-valid green over all twelve). Findings: Tadamon's committed report is the sabotage run's (PD-402); Golden's workbook has zero PH cells; the shutdown workbook has no roster; the fixtures' `templates` are the analysis's descriptive codes, not the engine's (PD-401 → `profiles.ts`). Runbooks 1/3/4/5 drafted from the code paths (every endpoint and column grepped) and honest about three gaps — two fixed by FIX-02 (0518: a reopened month re-assembles; a recall's suspense clears through the فروقات line naming it), one stated (a run that fails mid-batch rolls back with no partial evidence; a per-person halt commits). Next: T26 (the harness end to end — two lanes running), then T27 burn-down, T28 perf, T30 gate
2026-09-17 22:30 · P5-T03b · P5-FIX-01 · P5-T18 · P5-T19 · P5-T20 · P5-T21 · P5-T22 · P5-T23 · deepseek-v4.1-flash/high via `opencode-delegate` (two spec lanes, then ≤3 implementer lanes at a time, ~1 h each) ; orchestrator: the briefs, every review, PD-400, the spec-hack removals · c0b3c8f a2a2b25 0010405 e3e72f3 3ffeb2a 4555855 · **Wave 3 — the fifteen screens wired to the phase-5 API.** T03b: fifteen red screen specs (79 cases) in the e08 pattern (fetch stubbed, payloads from the contracts, the page imported); they found six list/read routes spec §4 never named (FIX-01) and the P-11 envelope's real shape. T18 A-7/P-5; T19 P-1/P-2/P-3 (PD-400: the run names a month by department + year_month and creates the period row on first use; the matrix carries the id); T20 P-4/E-10 (the payroll trace adapter; HELD_JOB_NO/NEGATIVE_DEMO/buildSecondarySlip gone); T21 P-6/P-7/P-8 (a test-mode scheduler hack in three api modules removed — the specs' waits now throw until the row renders); T22 P-9/P-12/P-13; T23 P-10/P-11. Every screen reads only from the wire, every demo constant is deleted, money and hours are rendered as served. **App suite 79 files / 1,013 tests green.** Open, recorded: leave evidence upload needs `identity.document.upload` (HR holds both it and `payroll.leave.decide`; the project manager decides but cannot upload — a workflow, not a defect); `proposeClosePeriodSchema` has no `override_blockers`; `WhyThisNumber.value` is typed `number` in `src/ui/Trace.tsx` (DO-NOT-EDIT) while money is a string; the E-10 termination sends the reason as a note (no reason-code lookup in the spec); no `GET /pay-cycles/{id}/participants`; the J cases and H1's SS half still need cycle runs (P5-T17b). Full api suite on tajwal_test_p5fix01: **4,317 pass / 9 fail** — J1/J2/J5/H1 (T17b), the corpus smoke and `expected-deltas` (T26/T27), a09's baseline, and two phase-1 guards the screens tripped and this record fixes: `wired-routes-exist` (three client paths glued a query template to the path / a dynamic verb segment) and `field-visibility` (P-10 left the prototype exemption list the day it was wired)
2026-09-17 20:20 · P5-T15 · P5-T17 · deepseek-v4.1-flash/high via `opencode-delegate` (two parallel lanes, ~1.5 h each) ; orchestrator: the briefs, the review, PD-399, migration 0517 · d6366ea · **Versions, close and reopen; free-date cycles — the engine is complete.** T15: the P-1 matrix (a month with no row is `open`, never created; target day and `days_late`; blocking counts by kind + owner over the resolved `blocks_close` kinds), propose-close (409 BlockingItems by kind + owner), approve-close by a DIFFERENT actor (freezes the payment run through T05's `freeze()`, `snapshot_run_id`), reopen with a reason (supersedes the month's settlements), the settings endpoint, and the accounting-period lock classification consults. T17: the cycle entity with its participation (routing, personal rates backed by a memo — a rate without a document is flagged on the audit event), packages and POs, close-by-decision, the halves read, the window-breach detector, and the run's halves (PD-399: one run, one slip per half, the person-level pass per person-month; 0517 widens the slip key). One INV-6 grep hit removed (a `Math.round` on a day difference in close/support.ts). Open, recorded not fixed: `proposeClosePeriodSchema` has no `override_blockers` (a T02 DTO gap for wave 3's P-1); `approveClose`'s freeze and period UPDATE are two transactions; the payslip halted-slip fallback in the blocking list falls back to `negative_net`; the J cases (J1/J2/J5) and H1's SS half seed no cycle run and no attendance across the two months — a spec-fix pass owed before the corpus wave (P5-T17b); the run does not call the breach detector (no route asks it to). Full api suite on tajwal_test_p5t17b: **4,294 pass / 8 fail** — J1/J2/J5/H1 (the T17b spec pass), the corpus smoke and `expected-deltas` (T26), a09's baseline, and one session-token flake (`p2/transition-rules`, green alone). INV-6 is GREEN: exactly two `truncate()` sites (line-builder, settle)
2026-09-17 18:10 · P5-T13 · P5-T14 · P5-T16 · deepseek-v4.1-flash/high via `opencode-delegate` (three parallel lanes, ~1.5 h each) ; orchestrator: the briefs (refreshed to PD-384…PD-396), the line-by-line review, PD-397/PD-398, the spec repairs · 4a1ff41 · **Disbursement, internal transfers, the override write path.** T13: `assemble` (halves + siblings, Σ at 4 dp), `settle()` = INV-6's second and LAST site under `tajwal.settle_write`, the instruction from the profile as of period end with PD-365's `incomplete`, hold/release (INV-14's SameActor), the payment file that reads `normal` only (INV-13) to the object store, transmit and recall (PD-379). T14: preview/create/apply/void as MOVES (source lines `payable=false` + `transfer_out −Σ`, `transfer_in` at the target's own hourly), على راتبه, INV-4's detector. T16: preview of the money effect before approval, propose/approve (different actor)/apply as the ONLY writer of `is_override` under `tajwal.override_apply`, void with reversal lines, 409 PeriodClosed under a closed period or a frozen run. Review: four slip-totals conventions collapsed into one shared rule (PD-397); T14's slip-less «applied» transfer and the detector's trust in drafts (PD-398); T16's default-entity scoping exemption, its «system» approver for advances, and a deliberate 500 on an unresolved subject (409 now); T13's release stays PD-365. T03 spec defects: settlement-halves asserted `net_payable` on an assembled row; payment-file-recall demanded the فروقات line PD-379 forbids; E1 expected a settlement from `start()` (a P-9 action) and an SS-free net (the subject says `ssEnrolled: false`); INV-04's transfer over no slips; override-permissions, run-diff-reasons and H7 asserted on ids that never existed; E6's +93.51 is the Golden corpus harness's (todo, T27). Phase-5 groups on tajwal_test_p5t16b: 690 pass / 14 fail — every red T15/T17/T26 or the corpus smoke; the full-suite record follows T15/T17
2026-09-17 15:30 · P5-T10 · P5-T11 · deepseek-v4.1-flash/high via `opencode-delegate` (two parallel lanes, ~1.5 h each) ; orchestrator: the briefs (updated to PD-384…PD-393), the line-by-line review, PD-394…PD-396, migration 0516, the spec repairs · a7f4fd0 · **Social security and advances — wave 1 complete.** T10: distinct days across every statement, coverage by type, the pot against the bounds, one subscription, allocation + INV-20 reservation/re-own, P-8 reads, override and acknowledgement, wage bounds, four routes. T11: the advance lifecycle, the capped whole-instalment repayment through the ledger, `markPosted`, reconciliation by row, the recovery state machine with `detect`, the audited write-off through the phase-0 override → ledger, eleven routes. Review findings, all fixed with witnesses: T10 bent coverage around the fixture's `ss_enrolled=false` default, recorded a zero share for a missing pot, read a missing bound as «no ceiling», counted rest-day typed zeros, and its person-less override matched everyone while a mere proposal beat the formula (PD-395/PD-396; 0516 `ss_pot_missing`); T11 capped the repayment on the pre-SS net, guessed «the first eligible advance» for unknown ids, and read an unregistered approver as SameActor (PD-394). T03 spec defects repaired: the recovery specs passed fake ids and named the wrong actor as SameActor; INV-17's blank voucher asserted `truthy` on a rejection VALUE; INV-12 had no arithmetic that could go negative (pot 3,000 now does); G4's «eight typed zeros» sat on two Fridays; ss-pot-warning addressed a person that never existed. Every run spec was halting `tax_brackets_empty` behind the assertions' backs — `seedPayrollRuleLayer` now seeds the statutory tables. Full-suite record below (*Phase 5 wave 1*)
2026-09-17 12:30 · P5-T05 · P5-T08 · P5-T12 · deepseek-v4.1-flash/high via `opencode-delegate` (three lanes, 1–2 h each) ; orchestrator: the briefs, the line-by-line review, ten rulings (PD-384…PD-393), the fixes with witnesses, migration 0515 · 77fa5b8 · **The run lifecycle, the leave engine, income tax + EOS — and the run now CARRIES every calculator's lines.** Review findings, all fixed with a witness: T05 mapped attendance types to pay-model codes and pre-flighted empty periods (PD-384: three system pay_model rules by attendance type; the fixture's by-kind map then picked an arbitrary one and every شهري subject resolved no rule — fixed in `seedPayrollRuleLayer`); T05 priced EVERY active contract of the entity for any department's period and called a lone slip «primary» (PD-391: department scope; the primary is the declared contract's slip or null ⇒ reserve); T05 summed `net` as the taxable base (PD-389: Σ amounts per `taxable_base_definition` across the person-month); the person-level trace was empty (PD-390: lines carry steps); INV-16 halted as `continuity` (0515: `denominator_inversion`; the two INV-16 run cases were placeholders asserting `run_id` on a period that never existed — rewritten to real halts). T07 counted PH days as available-but-unworked (PD-386: they leave the week count — E9's 248 exactly) and denied the allowance on patterns with no work day after Eid inside May (PD-387: continuity judged on observable days). T12 reserved INV-20 rows but never re-owned or posted them (PD-388: the service reserves/re-owns, the run posts), dropped its bracket walk from the trace, and cut EOS money in the service (PD-392: through the line builder; the preview's 2 dp is the CHECK's own `trunc`). T08 mapped attendance types to codes and resolved `pay_model`/`leave_policy` with `ORDER BY priority DESC LIMIT 1` over the active set (PD-393: the kernel resolver over the contract's subject; the run hands `LeavePayPassContext`), parked replaced tiers under a `__retired__` sentinel (0515: `archived_at`), duplicated a completeness code, and its lines never reached a slip (neither did T09's — `run-appends-leave-and-allowance-lines.spec.ts`, KILLED by unwiring). T03 spec defects found on the way: F1 asserted the ÷31 identity on a two-day row; F4 priced the leave day on the pattern's 168 (PRD §5.5.4 says 248); E5 pinned Σworked DAYS (18) as basic HOURS; `ss_assessment` had no `id` for the merge preview (the p1 merge gate was red). Full-suite record below (*Phase 5 wave 1*). Still owed by the run: `markPosted` for advances (T11's brief), `ss_employee` (T10) — inv-12/inv-20, ss-*, e1 (T13), e6 and the override gates (T16) stay red by task
2026-09-17 09:40 · P5-T09 · deepseek-v4.1-flash/high via `opencode-delegate` (one 40-min lane) ; orchestrator: the brief, the review, the kill pass · 0d0e977 · **Allowances, typed فروقات, the DD-9 split.** Four gate specs green (DD-14's 144 xfail). Kill pass: the allowance denominator KILLED; the DD-9 split NOT KILLED — the spec had accepted a splitter that priced the effective day at the NEW rate; strengthened to pin 16 × 8 h at 500 / 15 × 8 h at 560, then killed. Open: the calculator resolves `allowance_proration` against the ACTIVE set, not the run's snapshot (PD-377) — the run must hand it the snapshot's rule set id when T05 lands
2026-09-17 09:20 · P5-T06 · P5-T07 · deepseek-v4.1-flash/high via `opencode-delegate` (two parallel lanes, ~45 min each) ; orchestrator: the briefs (PD-362…PD-364, PD-373), the line-by-line money review, two defect fixes with witnesses, the kill pass · e418f71 · **The six pay models, the premium lines, the evaluator, INV-6's first site; the rest and holiday calculators; the dry run re-hosted.** Witnesses 20/20 (13 corpus figures + PD-380's 500.0000 + five premium lines); phase-0 golden 576.9230 / 600.0000 through the registry; T07's 26 unit cases; p2 flip gates 16/16. Review found (fixed, witnessed): the pre-divided decimal entitlement that cut an exact 500 to 499.9999 (PD-380 — the rational now folds into ONE division), and the ot_rule denominator used as hours (600 JD per OT hour) — ratios of the basic denominator (PD-383). Kill pass: the ratio's denominator, the qualifying step and the continuity test each went red (5 cases). Every E case now red on `PayrollRunService` (T05) — the seam moved as designed
2026-09-17 08:40 · P5-T04 · deepseek-v4.1-flash/high via `opencode-delegate` (one 25-min lane) ; orchestrator: the brief, the review, the re-run · 26a800c · **The corpus harness skeleton.** `tools/corpus/` (venv, `extract.py` CLI, the fixture contract with money-as-text / seconds-exact / mapped-keys / reasoned-dropped as seven pytest cases, the twelve-unit registry, 05/maint's pattern-block + day-grid slice), `api/test/corpus/` (harness.ts's load → seed → configure → overrides → run → diff at 1e-9 with `Dec` → bucket → report; `expected-deltas.json` with rows 2/5/6/7/10 `computed_from_fixture`; the hand-written `_smoke` unit). `fixtures-valid` GREEN 5/5; the other two red on T26's derive and T05's run
2026-09-17 08:38 · P5-T03 · deepseek-v4.1-flash/high via `opencode-delegate` (five spec lanes L1–L5, 13 + 19 + 30 + 22 + 18 files, ~55–75 min each, three at a time; four deltas) ; orchestrator: the lane split with every file's golden sources, the §2.5 A review of every lane report, six re-runs on an idle clone, the rulings PD-362…PD-377, four fixture/contract/schema amendments the lanes' findings forced (0513 `contract_allowance` + `ss_enrolled_from`; 0514 the frozen-run rail; `restDates`/`secondsByDay` on the month fixture; sequence ids; the pricer input widened twice; the void's reason; the leave approval's `condition_kind`; F6's flag) · 253ff42 · 0bf0b60 · 93b3780 · f8dd538 · ca44530 (+ b0302e6, 5e6a2ae, 2dc21a5) · **103 red specs: the nine invariants, groups E–J (46 cases), 48 gate specs.** Orchestrator re-runs: L1 14 files 23 red / 12 green anchors; L2 19 files 47 red / 2; L3 30 files 56 red / 1 xfail; L4+L5+T04 43 files 75 red / 13 green — every red an `owedBy(<Service>, P5-Tnn)` throw or the unregistered-route 404 control; zero fixture errors; every green a landed schema fact that says so in its header. What writing the specs found (all ruled, none papered over): the pricer input could carry no salary or المطلوب (widened — a witness must state its inputs); no table carried the allowance AMOUNT (0513, PD-371); no date split service at SSC enrolment (0513, PD-372); «frozen run immutable» was a flag with no rail (0514, PD-374); the file-display «109.68» vs the truncated 109.6772 (PD-368); spec §2.11's ÷12 (PD-369); E1's «207.75» is 247.75 (PD-367); the weighted ratio vs Cementra's per-slot scale (PD-366); slice-derived fixture ids silently dropped a second advance (sequence ids); a worked PH earns holiday hours, the allowance needs the typed-zero record (fixture default)
2026-09-17 07:58 · P5-T03a · deepseek-v4.1-flash/high via `opencode-delegate` (one 95-min lane) ; orchestrator: the surface design (which lane owns which factory, module and fixture; the 49-code grant table), the review, one fixture ruling · f12ca31 · **The shared surface (ORCHESTRATION §2.3).** Twelve throwing factory files + ten empty modules registered once; the payroll permission surface (49 codes, 13 sensitive, fifteen screens re-pointed); seeds p5 (leave types with conditional sick tiers, SS bounds, the bracket TABLE — PD-360, eleven reason codes); 22 subject-only fixtures whose month helper runs the REAL phase-4 runner. The lane found the smoke's own contradiction — a WORKED public holiday classifies as holiday hours, `ph_allowance` needs the typed-zero record — and split the case rather than fake a number; the orchestrator turned that into the fixture's default (an unworked PH date gets the grid's zero record, INV-7). Verified on a fresh clone: typecheck/lint/lint:money, seed ×2, authz 2,175/2,175, fixtures 6/6, app boundary 6/6
2026-09-17 06:57 · P5-T02 · deepseek-v4.1-flash/high via `opencode-delegate` (one 65-min lane) ; orchestrator: the brief with PD-358…PD-361, the review, four widened-count follow-ups outside the lane's file list (the seed's builder map, T-7's label map, three specs pinning «twenty») · 17d3984 · **Every phase-5 template and DTO.** Six `pay_model` codes; eleven kinds versioned to v2 with their v1 JSON schemas frozen byte-for-byte (`toJSONSchema` captured before the edit); `packages/contracts/src/payroll/` (26+ row schemas mirroring 0500–0512, per-channel `channel_data` schemas, spec §4 wire shapes, 20-dp `exactMoneyString`, 2-dp `netPayableString`); seven DomainErrors; QUEUE_KINDS 20 → 26. The lane refused to edit the four exhaustive maps/specs its widening broke and reported file:line for each — the wanted outcome (PD-190). Two contradictions it found between spec §3 and §1.7/§2.16 are recorded in the T02 commit; none changed a number. Contracts 161/161; api verification set 142/142 on a fresh clone
2026-09-17 06:45 · P5-T01 · deepseek-v4.1-flash/high via `opencode-delegate` (one 60-min lane + one 15-min delta) ; orchestrator: the brief with PD-353…PD-357, the line-by-line review, the delta, the fresh-clone re-run · 525ccf5 · **Thirteen migrations 0500–0512: every §1 table of the payroll engine, 1,714 lines.** The two INV-6 truncation sites as schema facts (`amount = trunc(exact_amount, 4)`, `net_payable = trunc(net, 2)`), the three GUC-guarded write paths (P5001 `is_override`, P5002 `net_payable`, P5003 instruction amount = net_payable), INV-20's named UNIQUE, INV-4's partial unique index on payable lines, INV-13/14/17 CHECKs, six new queue kinds. Review found ONE defect the brief's own wording invited: `ss_assessment_warning_is_reasoned` demanded the reason at DETECTION, which would have made P-8's warning → acknowledge flow impossible — replaced by an acknowledgement-triple CHECK; plus six actor columns without their `user_account` FK. Eight psql smokes with their SQLSTATEs in the lane report; schema specs 6 files / 58 green on a fresh clone; `lint:money` clean
2026-09-06 12:40 · P3-T05 · sonnet-5 · 1ace05f · BioTime/CSV parser + ingest port + object-store evidence + four routes; 8 named files green. Review found the port never answered `result: 'duplicate'` (the check lived only in `upload()`, so re-feeding a file raised a raw 23505 against its own doc comment) and `POST /punches/pair` had NO legal-entity predicate — a caller in one entity could pair another's punch by naming its id. Both fixed in the rework round
2026-09-06 12:40 · P3-T06 · sonnet-5 · 1ace05f · FILO night re-pairing: 15 pairs / 97 unpaired-in / 85 orphan-out reproduced row-number for row-number against the audited Python unit. Came through review with ONE finding, the best result of the wave. The BIFF reader is deferred to P3-T23 by the owner's decision — no test feeds `parse()` bytes
2026-09-06 12:40 · P3-T07 · sonnet-5 · 1ace05f · resolution + cleaning + pairing, three passes in the order the schema's own comments state (PD-167). Biggest surface, most findings (64 in 40 places), 12 fixed and 3 refuted with evidence. Found PD-134's silent drop surviving one level down in §2.6's own block, and refused to tune `punch_state_breaches` to an unsourced 14 (PD-175)
2026-09-06 14:35 · P3-FIX-05 · opus-5 (orchestrator did it directly) · f7e3e4b · **`raiseQueueItems` — the ONLY `INSERT INTO review_queue_item` in `api/src` — omitted `queue_sla_rule_id` from its column list entirely**, so every ticket any detector has ever raised carried NULL in the column `0302:10-12` calls «resolved from the `queue_sla` rule AT DETECTION» and `queue.ts` calls «the «لماذا هذا الرقم» handle». The seed wrote it and the test fixture wrote it; the runtime was the one path in the tree that did not. It also computed `due_at` from `Date.now()` while `detected_at` is `DEFAULT now()`, so `spec.md`'s `due_at = detected_at + due_after_hours` held only to within however long the pass took to reach its INSERT — the interval is now added in SQL against the row's own `detected_at`, which also keeps `aged_since` equal to it without writing it at all. **`queue-sla-escalation.spec.ts:197` was written by R-35/PD-155 to catch exactly this and could not**: it seeds through a fixture that writes the column itself, so it is green for every possible implementation of the writer. The new `queue-item-sla-at-detection.spec.ts` reaches the production writer through the barrel and was verified to fail without the fix and pass with it
2026-09-06 14:40 · sub-wave B's shared surface · opus-5 (orchestrator did it directly) · f7e3e4b, 709b9bd · ORCHESTRATION §2.3 before the fan-out. The barrel said «nothing in a wave has a reason to edit this file» while holding two throwing bodies fifteen lines apart, one owed by T09 and one by T10 — the wave's one real file collision, and removable rather than manageable. Both move to files their lanes already own. Two seams added: `offline/offline-capture.ts` so T13's replay does not become a second writer of attendance hours beside the one T11 writes from the same Zod payload, and public `raiseQueueItems`/`resolveQueueSlaForEntity` because a second module now detects. `SegregationOfDuties` joins `DomainErrorCode` (`errors.ts` was in no phase-3 lane's file set, not even T03a's) and `otPolicyReportQuerySchema` is added (it never existed; PD-145 declared the route and wrote no request schema). Three doc errors corrected, each of which a lane would have implemented. PD-178…PD-188
2026-09-06 16:45 · P3-T09 · sonnet-5 · 0004402 · review queue service, the four audited actions and the SLA/escalation job; 7 named reds green plus c9's and inv-18's `createQueueService` reds. Review found the four registered actions read, locked and updated `review_queue_item` by bare primary key with NO legal-entity predicate — wave 1A's `POST /punches/pair` defect in a second module, invisible to every test because `asStaff()` holds all thirteen permission codes. Scoping the ONE locking read closed all four routes; the four UPDATEs needed no change. Also found: `defer`/`escalate` on an already-resolved item violated `review_queue_item_unresolved_is_clean` and rendered as a 500 that `assertSanity` forbids by name, and a second `resolve` silently overwrote who settled the ticket — both now 409s. The lane verified both fixes against a hand-seeded second legal entity, then deleted the seed and the script
2026-09-06 16:45 · P3-T10 · sonnet-5 · 0004402 · overtime authorisation: multipart create with the object before the row, segregation 409, the coverage reader, the gate-from date and the completeness report; 13 named reds green. **The lane REFUSED one review item with evidence and was right** — see PD-190; the orchestrator's own brief was the defect. Fixed: `scope_ref` was stored raw and resolved against nothing, so four of the five scope kinds accepted any 64-character string and an authorisation covering nobody was indistinguishable from one covering somebody; three 0303 constraints fired AFTER the document bytes were on the volume, leaving an orphan no row would ever name; and `SELECT … FROM legal_entity LIMIT 1` in two files, one of which scoped its departments to the caller and then resolved their rules against a different entity. Three reviewers demanded a change to `cover()`'s money arithmetic and were refuted (PD-189)
2026-09-06 16:45 · P3-T13 · sonnet-5 · 0004402 · sync server side: the outbox replay, its per-command receipts, the conflict that is never last-writer-wins, and stale re-validation; 7 named reds green — **and `offline-week.spec.ts`, P3-T19's file and this surface's exit criterion, passes end to end**, including the mixed six-applied-plus-one-conflict batch and the `'مقترح'`/`'يدوي'` pair that differs in nothing but the slice's age. Biggest surface, most findings. The blocker: the replay loop had NO error boundary, and since each command runs in its own transaction, one throwing command committed the receipts before it, wrote none for itself, and 500'd the whole request — so the tablet, which clears only what it has a receipt for, resent the same batch forever. Three Zod-valid requests reached it. Fixed narrowly and deliberately: an existing person-day is the CONFLICT it always was, and only an enumerated set of deterministic refusals becomes a `rejected` receipt, because the receipt is write-once and receipting a pool timeout as «it will never apply» destroys a captured day. The lane's item-4 fix then surfaced a real behaviour nobody had seen: day 7 of the offline week caches a NULL suggestion for a day the roster now says is work, and the old guard swallowed it silently
2026-09-06 09:15 · P3-FIX-03 · opus-5 (orchestrator did it directly) · 4179ffb · PD-166 — `c6:583`, `c9:325` and `inv-18:455` asserted the error envelope above the `.toBe(200)` they exist to flip, so all three would have INVERTED instead of turning green; guarded on `!== 200`, the shape `assertSanity` already ships. Also struck two stale `tasks.md` cells (T05 was told to port the PD-105 defect; c2/c9 were assigned to T06, which imports neither)
2026-09-06 10:05 · P3-FIX-04 · opus-5 (orchestrator did it directly) · cf113a0 · PD-167…PD-172, four of six drafts refuted by adversarial review; `0307_import_batch_physical_rows.sql`; `IngestContext.physicalRows?`; `rows_rejected` settled; `c6`'s manual-pair test seeded the ticket it claims to close; `inv-18`'s `quarantined[0]` assertion was vacuous on an empty array. api suite 2,833 / 118, every file identical to baseline but inv-05 (a load flake, now green)
2026-09-07 12:05 · P3-T14 · kimi-k3 (max effort, relay; 58 min + a 22 min rework) + two Opus readers, one Opus verifier; orchestrator fixed the last two findings directly · 8f931e4 · **T-1 wired: the grid, the F2 editor, Ctrl+D and paste all read and write the real API; t01 13/13.** The lane delivered on the first pass and refused nothing; review found what a green spec cannot see — F2→Enter on an untouched cell wrote an adjustment; `expected_version ?? 1` (PD-281's class); Ctrl+D refetched 14,136 cells once per filled cell and swallowed refused writes; the paste diff had no identity column although the contract says why one exists (PD-287 — my brief was the defect); the virtualizer kept the old row height across a density change; the focused cell lost focus when it scrolled out and, after the fix, could steal it from an open editor during a save (orchestrator's own fix). Two spec pins were unfalsifiable and are now killable (day-12 version 4, a refetch assertion). PD-286…PD-288. Two things the brief decided that the owner should see: Tab inside the editor commits (gate.md:136's model, so the reason/kind/note fields are mouse-only), and an edit that only adds a note to an unchanged number is discarded (an adjustment must move hours)
2026-09-07 17:30 · P3-T15 · kimi-k3 (lane A: T-3, T-9, sheets.ts — 40 + 23 min; lane B: wrote T-2/T-8 in 51 min then hit its 5-hour window) + sonnet-5 via `claude-delegate` (lane B continuation: the spec fixtures and the verification loop) + two Opus reviewers; orchestrator: every fix after review, four spec falsifiers, the kill passes · e5bcbeb, b283714 · **T-2, T-3, T-8, T-9 wired; t02 7/7, t03 5/5, t08 6/6, t09 5/5; app suite 777 pass / 81 red in the 11 still-unwired specs.** Facts found on the way: the server has NO daily-sheet routes (P3-T27, PD-179) — T-2's sign and T-9's print are wired to the contracts and 404 until T27; T-8's record id and version come from the grid cell (PD-289). Review found: the prototype's `addDaysIso` (local midnight → `toISOString`) started every week on SATURDAY east of UTC and drifted six days per click, and the spec shared the idiom so both agreed (fixed both, t03 now runs under TZ=Asia/Amman and UTC); T-2 asked the sheet list before the department was known — a foreign department's signed sheet could lock the screen and be the id a sign posted to (BLOCKER, fixed); a queued sign intent could hang on «جارٍ الإرسال…» when the list 404s; the suggestion prefill was lost if the suggest answer landed before the grid; month-B errors rendered as blank «no record» cells on a boundary week; T-9 printed the contract count as the headcount. Kills: 13 mutants across the two lanes, all dead after four spec strengthenings (exceptions_only refetch, headcount vs contracts, expected_version pinned, a violet negative control). PD-289…PD-290
2026-09-07 18:05 · P3-T15 follow-up · opus-5 orchestrator (owner's ruling) · 005973a · **PD-291** — T-2's sign button is disabled until the day's sheet row is known; the queued sign intent is gone; the spec helper waits for the enabled button.
2026-09-07 18:50 · P3-T16 · sonnet-5 via `claude-delegate` (55 min; Kimi's 5-hour window still closed at the probe) + one Opus reviewer; orchestrator: every fix, the kill pass · ada91fd · **T-4, T-5, T-6 wired; t04 6/6, t05 6/6, t06 9/9; app suite 797 pass / 61 red in the last 8 unwired specs (t07, t10–t13, a15, a17, a20).** The owner ruled polling over SSE (PD-292) and the disabled-until-loaded button over a queued intent (PD-291, applied to T-5's upload too). Found on the way: FIVE server routes these screens are wired to and no task row owns — `GET /imports`, `GET /imports/{id}`, `POST /imports/{id}/rerun`, `GET /punches` (T-6's whole read), `GET /devices` — now **P3-T32**; until it lands T-5's list, T-6's read and the device picker answer 404 in the real app (callouts). Review found: the cleaning-report poll ran every 2 s forever on a 404; T-6 drew a midnight-crossing pair as its inverse (06:00→17:44 for ناجح's 17:44→06:00) — no spec asserts bar geometry; T-6 rendered zero KPIs and «لا اقترانات» beside a 404 (INV-7's zero-for-unknown); the reason-code catalogue's failure was swallowed; the multipart client was a 50-line copy of `request()`. All fixed. `detect_changes` rated the lane CRITICAL because `request()` in the shared client gained the FormData branch — the whole app suite and `api-client.spec.ts` are the evidence it holds. Kills: 7 mutants, 6 dead, 1 equivalent (React renders a null string as nothing either way)
2026-09-07 20:30 · P3-T17 · kimi-k3 via `kimi-delegate` (two lanes in parallel, 60 and 65 min, one typecheck fix each, no quota text — the window had reopened by 15:28) + three Opus reviewers (T-7; T-12/T-13; T-14 + registry); orchestrator: every must-fix, the serial typecheck, the suite · 078a4d5 · **T-7, T-12, T-13 wired and T-14 built; t07 7/7, t12 6/6, t13 11/11, t14 11/11; 82 screens; app suite 824 pass / 43 red in the last 5 unwired specs (t10, t11, a15, a17, a20).** Review found (all fixed): the manual pull POSTed no body against a strictObject (a live 422 on the one button gate item 10 walks); T-12's breach banner and toast called an uncredentialed device «صامت» beside a status cell saying otherwise (PD-154's own conflation); a `skipped_no_credentials` pull flashed green; a `.num` span with Arabic in it (DS-11); typing the label tables over the contract enums exposed a missing `pull_failed`; t07's overdue fixture row had a PAST `due_at`, so a client recompute of `overdue` was green — now a future one; t07's stub accepted any defer/resolve body — now 422 without an instant + reason, or outside the advertised kinds; t14's fixture totals were all naive re-sums — now 500.0 / 17.5 / flagged 3, with a deviation-row assertion (`+1.0`, found `toDecimalPlaces(1).toString()` prints «+1»); the three new seed-data kinds carried `blocksClose: true` into P-1/P-11's pools. Two rulings: PD-293, PD-294 (query coercion is T30's precondition). Not touched: `docs/answers/…` «ستة عشر» (carried-forward 46, the owner's); `PRD.md`'s 81
2026-09-08 14:30 · P3-T26 · kimi-k3 via `kimi-delegate` (one 75-min lane + two resumed deltas, no quota text; refused four unsourced orchestrator pins with cited lines and was right on all four) + three Opus reviewers (queue reads; slice; specs and seams — 11 kills) ; orchestrator: the two falsifiers first (`1a545d9`), the spec corrections and hardening, three kills, the app comments, the suite · 8e2f242 · **`GET /review-queue`, `/{id}` and `GET /sync/reference-data` registered; the slice cutter built on one `rosterDays()` walk; `review-queue-reads` 11/11, `reference-slice` 11/11; api suite 3,059 pass / 3 pre-existing red; app 881 / 27 unchanged.** Review found (all fixed): a department-less contract silently dropped from a site-wide slice; rows outside employment; 32 non-transactional walks per slice; the rail's `?? false` on `blocks_close`; `2026-13-45` → 500 through `dateString`; six falsifier assertions a broken implementation passed, one of which let an unscoped site read WRITE a cross-entity row. Found outside the diff: P3-FIX-10, the persons search tenancy leak (PD-310). Rulings PD-302…PD-310
2026-09-08 20:30 · P3-T30 · kimi-k3 via `kimi-delegate` (one ~25-min lane + one resumed delta, no quota text; refused to edit the specs on the `beforeAll`-before-truncation collision with the line cited, and was right; chose the employed-contract divisor against PD-313's own parenthetical, and was right) + three Opus reviewers (T-13; T-14; specs, seams, client — 19 mutation candidates); orchestrator: the two falsifiers first (`4a57a92`), the contract's constant and PD-243/PD-226 corrections, 16 kills, the spec strengthening, the app-spec pins, the suites · 00f7bd0 · **`GET /attendance/mismatch` and `GET /attendance/roster-vs-actual` registered on `comparison.controller.ts` behind `attendance.roster_mismatch.read`; `comparison.service.ts` on one `rosterDays()` walk; `mismatch-three-way` 17/17, `roster-vs-actual` 11/11; api 3,087 passed / 3 failed (pre-existing: pairing-rate, a09, wired-routes-exist); app 881 pass / 27 red in a15, a17, a20 — unchanged.** Review found (all fixed): headcount per contract not per man; a schema fault answering 404 with the SQL text; two entity-wide scans; T-13's pattern column a permanent dash; the slider at 6 h against the ruled 4; and eight spec gaps (device = payable everywhere, no recorded zero, queue kind/period unguarded, zero band, filtered divisor, rest-day order, attendance_type, trace_id). Rulings PD-311…PD-315 (PD-313 amended)
2026-09-08 23:45 · P3-T32 · sonnet-5 via `claude-delegate` (`--effort max`; one ~40-min lane + one resumed ~25-min delta; found the orchestrator's straddler pin wrong with a psql proof and was right) + three Opus reviewers (imports; punches and devices; specs, seams, client — 25 mutation candidates by the third); orchestrator: the four falsifiers by four forks on `t32a…d` first (`150a2c6`), PD-316…PD-321, the `listPunches` rewrite, 21 kills, the spec strengthening (CASE 2b/3b/3c/4/5, the varied page, the instant pin, the cross-entity device), the P1 extractor fix, the client notes, the suites · 2e04800 · **`GET /imports`, `GET /imports/{id}`, `POST /imports/{id}/rerun`, `GET /punches`, `GET /devices` registered; `import-batch-reads` 12/12, `import-rerun` 15/15, `punch-day-reads` 11/11, `device-registry-reads` 8/8; api 3,133 passed / 3 failed (pre-existing: pairing-rate, a09, wired-routes-exist — now only T27's four paths); app 881 / 27 unchanged.** Review found (all fixed): the reparse inserting window-refused rows and erasing their warnings; the unknown-serial refusal bypassed on a failed batch; a stale `error` on a green batch; `job_id` minted inside the reparse transaction; a FILO reparse flipping a batch to failed with a 200; the status gate unlocked; `::text` instants six times; three snapshots for one answer; the `site.legal_entity_id` mutant; a page that could not falsify three totals; four client notes claiming the routes do not exist; the P1 extractor's four fabricated offenders. Rulings PD-316…PD-321
2026-09-09 13:30 · P3-T27 · sonnet-5 via `claude-delegate` (`--effort max`, launched detached; one ~72-min lane, 184 turns, 40/40 green first pass; one resumed delta for the twelve review items) + three Opus reviewers (list and print; sign and status; specs, seams, client — one finding refuted by the tree) ; orchestrator: PD-322…PD-327 first, the four falsifiers by four forks on `t27a…d` (`6c2ce90`), the entity-leak fix in the sign spec, the strengthened falsifiers by four more forks (40 → 56 tests; each must-fix red before the fix), 28 kills, the docs · 23d8028 · **`GET /sync/status`, `GET /daily-sheets`, `GET /daily-sheets/{id}/print`, `POST /daily-sheets/{id}/sign` registered and the offline `sheet_sign` applied; `daily-sheet-list` 18/18, `daily-sheet-print` 8/8, `daily-sheet-sign` 18/18, `sync-status` 12/12; `wired-routes-exist` GREEN; api 3,190 passed / 2 failed (pre-existing: pairing-rate, a09); app 881 / 27 unchanged.** Review found (all fixed): the list's four correlated subqueries with no entity predicate (card ≠ print for one sheet, proved); the offline sign skipping the slice check (a 500 on the FK; another device's slice accepted); a null note wiping an existing one; the sign scoped on the session column, not the data scope; `crosses_midnight` gated on `times_unknown`; the barrel header and T-11's «route not implemented» text on a real 404. Rulings PD-322…PD-327
2026-09-09 18:30 · P3-T31 · sonnet-5 via `claude-delegate` (`--effort max`, detached; one ~75-min lane, 204 turns, that ended its turn before the report — resumed read-only for it; one resumed delta for the fourteen review items) + three Opus reviewers (registry and rules; silence, pull and matrix; metrics, specs and seams) ; orchestrator: PD-328…PD-333 first, the new `attendance.metrics.read` code, the five falsifiers by five forks on `t31a…e` (`51da956`), the four fixture defects the lane diagnosed (fixed in the specs), the strengthened falsifiers by three more forks (45 → 61 tests; each must-fix red before the fix), 35 kills, the docs · 0610dc1 · **`POST /devices`, `PUT /devices/{id}`, `POST /devices/{id}/retire`, `GET/PUT /devices/alert-rules`, `GET /travel-matrix`, `GET /metrics/attendance` registered; `reconcileDeviceSilence` through the barrel; `device-registry-writes` 16/16, `device-alert-rules` 11/11, `device-silence-reconcile` 6/6, `travel-matrix-reads` 7/7, `attendance-metrics` 21/21; api 3,261 passed / 2 failed (pre-existing: pairing-rate, a09); app 881 / 27 unchanged — P3-T18 unblocked.** Review found (all fixed): a PUT omitting the entity default never disabled it (`NULL = ANY(array)`); the retire's millisecond pre-check letting a microsecond `enrolled_at` reach the CHECK as a 500; the job and `health()` picking the last success by different columns (proved with a duration-bearing pull); the pairing subquery's `punch_pair` join unscoped (T27's pattern); the job's 2 + 2N round trips; an inert SAVEPOINT with a false comment; the rules list scoped one way and its counts another; a dead clearing branch written to defeat the compiler. Rulings PD-328…PD-333 (PD-329/330/332 amended)
2026-09-08 11:40 · P3-T19 · kimi-k3 via `kimi-delegate` (two lanes in parallel — A: the mechanism + T-10, B: T-11 + the provisioning guide — ~75 min each, no quota text, both refused an unsatisfiable assertion with cited lines and were right) + three Opus reviewers (mechanism; T-10; T-11 + guide); orchestrator: the shared surface and the two red pwa specs first (`91f426b`), every must-fix and four blockers, two defects in its own surface, the serial typecheck, the suite · d6088b1 · **T-10 and T-11 wired; `app/src/pwa` exists (two Dexie databases, device row, outbox, cache, staleness, capture builder, replay loop, service worker); t10 10/10, t11 10/10, pwa 34/34; app suite 881 pass / 27 red in the last 3 unwired specs (a15, a17, a20).** Review found (all fixed): a receipt naming a command from a later, unsent batch deleted it from the outbox — a lost day; T-10 past its slice's coverage filed every capture under the slice's last day, silently; a second department's typing was lost on the first keystroke and a refreshed slice pre-filled over typed numbers; an all-empty stale sheet could be signed and locked the department; a double tap enqueued the sheet twice; T-11's connection override re-armed itself after a real reconnect so «مزامنة الآن» never re-enabled; T-11's first paint said «الصادر فارغ» while captures sat unsent; the conflicts card was unscoped; the builder could enqueue a command the contract refuses; the worker's cache writes floated without `waitUntil` and it registered under `pnpm dev`; `useDevice()` opened a read-write transaction inside a live query; the age was frozen at `server_time`. Seven rulings, PD-295…PD-301. Recorded debt: no stable per-batch Idempotency-Key; page-1-only conflicts; the guide's §2 rewritten (no persist() prompt on iPadOS)
2026-09-10 13:30 · P3-T24d · fable-5.1 orchestrator (the two falsifiers first, `75feac6`; the implementation; reviews A and B with the spec strengthening their evidence owed) — **the session hit its weekly limit with the converged tree verified-but-uncommitted; a kimi-code session reconstructed the state from the tree, re-ran every check itself (both falsifiers, the three §2.5 B kills, the full suite, typecheck/lint/lint:money, detect_changes + impact through the GitNexus CLI — the MCP is not wired into kimi sessions) and landed it** · `242df92` · **station E on the production path and the attendance drain wired: `attributeAndPay` (the ONE loop `upload()`/`rerun()` share) now runs `personDay()` then `geographic()` over every DISTINCT `(person_id, entry_date)` the batch paid — the RECORD's day, BR-5; an `implausible` verdict raises exactly ONE `geographic_implausibility` item through `raiseQueueItems` (subject = the later record's earliest day-pair in-punch, else the earlier's; two MANUAL records — reachable, review A proved it, PD-334 amended — become ONE `geographic_implausibility_unsubjected` batch warning and `completed_with_warnings`, never a silent drop, INV-18); the kind's SLA resolved ONCE per batch, entity-only. `drainAttendanceOutOfRoster`'s only production caller is `AttendanceGridModule`'s constructor registering it on `drainRefreshQueue`'s hook registry (PD-335 — PD-150's boundary kept); hooks run on the drain's own tx UNCONDITIONALLY and a throwing hook names its consumer with the cause attached; the target scan gained `ORDER BY ar.id` (0309's deadlock rationale). `station-e-on-import` 9/9, `refresh-queue-redirty-after-drain` 10/10, serially on `tajwal_test_t24d`; kills: the geographic raise (4 red), the `personDay` call (2 red), the constructor registration (1 red); api 3,274 passed / 2 failed (pre-existing: pairing-rate, a09); app 881 / 27 unchanged**
2026-09-11 16:44 · P3-FIX-10 · kimi-k3 via `kimi-delegate` (`kimi-code/k3`, high effort; one pass, no quota text) + orchestrator review · `1f1874f`, `052e69c` · **the unfiltered `GET /api/persons?include_drafts=true` tenancy leak is closed locally in `searchPersons`: a real top-level `WHERE TRUE` now precedes the predicate `scoped()` appends, so aggregate `FILTER (WHERE …)` tokens cannot strand the entity predicate in the final JOIN. The shared helper stayed untouched after GitNexus rated it CRITICAL (31 direct / 153 through depth 3); the local change rated MEDIUM post-change across three list/audit/scope flows. `tenancy-probe` 18/18; typecheck/lint/money-lint green; mutation killed (remove `WHERE TRUE` → exact 2-row leak). Full baseline unchanged: API exposed only `pairing-rate` + a09 before Vitest's parent hung after its worker exited; the run excluding those two files emitted no failure before the same shutdown hang; app 881 / 27 in a15/a17/a20 (P3-T18).**
2026-09-11 17:40 · P3-T33 · kimi-k3 via `kimi-delegate` (`kimi-code/k3`, high effort; one pass, no quota text, no fallback) + orchestrator review · `78c7fc7`, `8467609` · **the explicit `detectRosterMismatches(ctx, period)` job now raises the four beyond-band contract-months through `raiseQueueItems`, from the same integer-seconds computation T13's pure GET calls. Exact six-key evidence and rerun idempotency are pinned. PD-324 closes without widening the contract-month subject: sync conflicts now persist their record day in evidence, and daily sheets count the two offline kinds by that exact day. Pre-change `mismatch()` was HIGH (4 direct / 13 total / T13 screen flow); staged `detect-changes` was LOW, four files / 12 symbols / no mapped flows. Three kills: removing the band filter raised 6 not 4; removing the daily evidence branch counted 0 not 2; removing the sync evidence line returned undefined not 2026-07-15. Authoritative 23/23 + adjacent 43/43; typecheck/strict targeted lint green. Full baseline unchanged: repo checks and contracts 41/41 green; API only `pairing-rate` + a09 before the known shutdown hang; app 881 / 27 in a15/a17/a20 (P3-T18).**
2026-09-11 18:35 · P3-T18 · kimi-k3 via `kimi-delegate` (`kimi-code/k3`, high effort; one implementation pass + one resumed reason-code correction, no quota text, no fallback) + orchestrator review · `67ba47b` · **A-15, A-17 and A-20 are server-wired: the device estate creates and retires honestly, overtime authorisations upload a required real document and revoke through the API, and the travel matrix previews then saves one canonical unordered pair. The orchestrator caught and had K3 close the fast-submit reason-code race before landing. Pre-change exact-screen impacts were UNKNOWN with no resolved callers (runtime registry use confirmed); `useDevices` was LOW. Staged `detect-changes` was HIGH because three prototype screens were replaced: five files / 189 symbols / 12 mapped flows. Target 31/31, adjacent 94/94, full app 908/908; typecheck, strict targeted lint, diff checks, repo checks and contracts 41/41 green. The API gate exposed only the recorded `pairing-rate` + a09 failures before the known shutdown hang.**
2026-09-12 12:46 · P3-T23 · kimi-k3 via `kimi-delegate` (one implementation pass + two resumed review deltas; no quota text, Terra fallback not used) + orchestrator review · `2458ad4`, `4f2ec2b` · **the FILO BIFF8 parser is real and byte-fed: official SheetJS CE 0.20.3, exact CFB/A1:J/single-sheet contract, displayed text only, local wall clocks, both-sided rows emitting two punches on one source row, malformed rows warned not dropped. Kimi correctly refused the orchestrator's first wrong `Check In`/`Check Out` acceptance literals; the contract and DB require `check_in`/`check_out`. Review then found and K3 fixed the shifted-header, impossible-date, empty-badge, OOXML-auto-detection and `.v`-fallback gaps. Three mutations killed. Target 8/8, adjacent 37/37; full API 3,284/3/1 with only the recorded baseline reds; app 908/908.**
2026-09-12 18:53 · P3-T34 · kimi-k3 via `kimi-delegate` (one implementation pass; no quota/auth signal, Terra fallback not used) + orchestrator falsifier and review · `7d3be50`, `6463c53` · **fresh and stored-file FILO paths now share the landed BIFF8 reader; the selected/batch device serial replaces the parser's empty serial before validation and insertion, and a file-level result carries used-sheet `physical_rows` without widening the CRITICAL shared parser interface. PD-341 retires PD-321's obsolete no-parser refusal. Target/adjacent 30/30; typecheck/lint/money-lint green; full API 3,285 passed / 3 recorded baseline failures / 1 todo. Staged GitNexus change scope LOW: 6 symbols, 3 files, no mapped process.**
2026-09-13 10:24 · P3-T25 · kimi-k3 via `kimi-delegate` (one implementation pass + two resumed review deltas; no quota/auth signal, Terra fallback not used) + orchestrator regression and review · `1a8200f` · **roster-aware pairing is live: an unambiguous phase-2 shift window can recover the adjacent mis-stated IN/OUT pairs generic cleaning marked as noise, while the generic discard and the roster override both remain itemised. Review added the real `POST /imports` regression, found the kept-only resolution gap, then killed a roster-blind staged pass by requiring a discarded cross-midnight OUT to be re-dated through its own identity verdict. Pairing gate 1,044/1,054 = 99.05%; auto-pair 98.01%; relevant 72 files / 542 pass / 1 todo; full API 3,287 pass / 2 recorded failures / 1 todo. Pre-edit `runPairingMachine` HIGH (3 direct / 13 total); `resolveBatch` LOW (2 direct); staged change LOW (5 files / 16 symbols / no mapped flow).**
2026-09-13 11:35 · P3-T28 · kimi-k3 via `kimi-delegate` (one implementation pass + two resumed review deltas; no quota/auth signal, GPT-5.6 Luna/max fallback not used) + orchestrator falsifiers, review and mutation pass · `35cce5a`, `d5a1c40` · **both deferred overtime routes are live. Revoke is a 200 status transition, locks by caller legal entity, validates the reason in that entity, refuses a second revoke, and writes one full before/after audit image in the same ambient transaction. The outstanding list validates/coerces its public query but returns the contract's honest phase-3 empty result. Review caught the foreign-reason hole, incomplete audit image, and unreachable boolean/page query branches. Focused route set 36/36; contracts 41/41; three mutants dead; staged GitNexus LOW (7 files / 14 symbols / no mapped flow). Full API 3,294 pass / 2 fail / 1 todo: known A09 `ECONNRESET`, plus device-alert's external-auth response, which passed 11/11 immediately in isolation.**
2026-09-13 12:41 · P3-T21 · kimi via `kimi-delegate` (one implementation pass + one resumed review delta; no availability/auth signal, GPT-5.6 Luna/max fallback not used) + orchestrator review · `035d552` · **Runbook 2 now gives the operator an ordered device-outage recovery across a month boundary without pretending the phase-3 BioTime stub restores punches: it records each period's derived overlap pull, restores from retained exports through T-5, reconciles exact cleaning identities including FILO's two-punch-row exception, and keeps hand recovery `يدوي` unless a fresh suggestion was accepted. The companion evidence ladder keeps Phosphate's 99.6% BioTime result separate from Attarat's two-day FILO proof, AMCO paper, Tadamon's template grid, and the absent Cementra/JPMC source evidence. Review corrected T-12/A-15 rule ownership, three punch-route permissions, the FILO identity, and exact report field names. 33/33 links; typecheck/lint/lint:money green; staged GitNexus found no indexed runtime symbol or flow.**
2026-09-13 15:45 · P3-T22 · kimi-k3 (documentation-only run; GPT-5.6 Luna/max fallback authorised but not used) · gate run at `3119ef2`; docs commit by orchestrator after review · **gate RED — phase 3 recorded `partial`, no Phase 4 handoff.** Every automated phase-3 suite green (gates/p3 64 files / 492 passed + 1 todo, twice; C 9 files / 57 — the gate names c1–c10 but only c1–c9 exist, Q-P3-1 owner choice still open; L 5 files / 19; invariants 15 files / 148; app 56 files / 908; contracts 2 files / 41; focused 3 files / 14; typecheck/lint/lint:money green), pairing 1,044/1,054 = **99.05 %** with auto-pair 690/704 = 98.01 %, offline-week receipts 7 captured / 6 applied / 1 conflict_queued / 0 rejected. Perf is **load-sensitive**: the first full run was RED (import 200.5 s > 180 s budget); the controlled verbose rerun was green (import 177.6 s; grid 243/56 ms; cell 31.3 ms; paste 259 ms). The manual walk is **not** 11/12 green — items 2, 3, 6, 7, 8, 9, 10, 12 green; item 1 PARTIAL/RED (raw OOXML `Transaction_July_2026.xlsx` fails loudly on row 2, only the converted text import succeeds); item 4 PARTIAL (no 456-row seeded department; Ctrl+D unexercisable); item 5 PARTIAL (above-device paste cannot supply the required BR-16 note — the dialog hardcodes `note: null`); **item 11 RED** (cold offline auth lands at login; a fresh PWA has no enrollment route; replay 404s because `GET /sync/reference-data` writes `issued_to = NULL` while `selectSliceGeneratedAt` requires `issued_to = deviceId` — fixtures set `issued_to`, so specs stay green over a dead production path). Root `pnpm gate` exits 1: contracts green, API 178 files passed / 1 failed (3,295 passed / 1 failed / 1 todo), stopped before the app suite — the sole failure is the pre-existing A09 `ECONNRESET` in the concurrent PUT/PATCH no-in-place-rate-edit check (phase-1 scope, reproduces in isolation; the guarded 404 behaviour verified live only as supporting diagnosis). Full evidence under `/tmp/tajwal-p3-t22-kimi/evidence` (local/ephemeral, not durable project evidence) and *P3-T22 gate run (13 Sep 2026)* below.
2026-09-13 17:29 · P4-T01 · kimi-k3 via `kimi-delegate` (one implementation pass + one resumed atomic-write correction; GPT-5.6 Luna/max fallback not used) + orchestrator review · `1a5e148` · **phase 4 started under the owner's explicit Phase-3-debt sequencing waiver.** Five deterministic workbook-derived group-D grids (157 source rows) and five clearly authored P4 fixtures landed with a separate loader and 13-test fixture gate. Workbook controls reproduce JPMC 385.5 h deleted-link OT, Cementra-main 2,586 h daily-wage OT, النجار 496 h and عتويل 248 + 248 h with zero contract OT. Review found the extractor wrote before its accumulated contradiction check; the resumed Kimi delta made validation atomic and added a falsifier proving a mid-order contradiction writes no file. Independent serial runs: P4 fixtures 13/13, existing corpus 21/21, extractor failure/success branches green, regenerated bytes and source SHA-256s exact, typecheck/lint/lint:money clean. Root gate remains intentionally unclaimed because the recorded A09 baseline debt was accepted for later repair. P4-Q1 remains open: the symmetric entry-day-is-PH case has no valid expected distribution under the current §2.3 pseudocode and must be ruled before P4-T03/T05.
2026-09-13 23:00 · P4-T02 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + one reviewer correction pass; the first pass's final provider turn stalled and was cleanly interrupted after its edits/checks persisted) + orchestrator review · `54f8b1a` · **classification's schema and public contracts are landed.** Migrations 0400–0402 enforce BR-1 and authorisation continuity, persist person-day/run/midnight evidence, and use PD-347/348 append-only supersession so same-day identity merges and corrected midnight decisions preserve history. `classification_source` is v2 without mutating published v1; existing profile drafts upgrade without reset while active v1 history stays frozen. PD-346 narrowly supersedes PD-121 for explicit schema-null defaults. Review caught and corrected four design contradictions plus null-admission, URL coercion, statutory-bound, queue-item, and upgrade-fixture gaps. Independent verification: clean reset/seed; contracts 67/67; P4 20/20; adjacent rule/seed/merge/INV-10 142/142; API 183 files / 3,330 passed / 1 todo with only the recorded A09 `ECONNRESET` failure; typecheck/lint/lint:money/diff checks green. Final GitNexus scope LOW (42 indexed symbols, no mapped process); new untracked-at-analysis classification files were covered by direct tests. Root gate remains intentionally unclaimed under the Phase-3-debt sequencing waiver. P4-Q1 still blocks P4-T03/T05.
2026-09-14 08:49 · P4-FIX-01 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + one resumed reviewer correction; orchestrator review) · `5271569` · **P4-Q1 is resolved by PD-349.** The entry-day-is-PH orientation keeps BR-5 attribution but classifies physical local-midnight segments: with A=14 h, carried R=12 h and PH=6 h, both candidates are basic 8 / overtime 0 / rest 0 / holiday 6 and the queue/audit choice remains mandatory with zero weighted-hours delta. Review found the first pass left PH/null contradictions in the public input contract and frozen 0400 metadata; the correction enforces work/PH positive, rest zero, unassigned null, and 0403 corrects only the installed column comment while 0400 stays immutable. Contracts 26/26; focused API 15/15; typecheck/lint/lint:money/diff checks green; GitNexus LOW, 18 indexed files / 48 symbols / no mapped process.
2026-09-14 09:10 · P4-FIX-02 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + one resumed reviewer correction; orchestrator review) · `c67f9ba` · **P4-T03's red-test surface is now callable.** Review of the first T03 dispatch found T06–T08 had no task-owned seam and would have failed on missing modules or T09's unrelated runner; the fix adds exact `owedBy` factories for the T05 second pass, T06 authorisation split, T07 multiplier/trace builders and T08 person-day writer, plus the P4-T12 app trace-adapter seam. The correction pass made the midnight payload builder self-contained, narrowed its entry cover to work/PH, closed the policy-note vocabulary, and made person-day persistence async with `WriteContext`. D6/perf bodies remain solely P4-T13. Focused API 28/28, contracts 26/26, app 1/1; typecheck/lint/lint:money/diff checks green; GitNexus LOW, no mapped process, complete result.
2026-09-14 09:54 · P4-FIX-03 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + one resumed reviewer correction; orchestrator review) · `233bdcf` · **classification trace evidence is now expressible and enforced.** Review rejected the first pass's optional metadata because it could silently omit the audit facts the fix exists to expose. The corrected strict union requires matched candidates and one consistent winner on every rule step, default/chosen sources on every split step, and refuses kind-mismatched metadata; the trace-builder input requires attendance/roster/authorisation source refs and the qualifying-day winning rule. No resolver, builder, adapter, or pricing behavior was implemented. Independent verification: contracts 78/78, callable seams 7/7, existing P4 controls 22/22; contracts typecheck, lint, money lint, diff checks green; GitNexus LOW. The two parked T03 trace specs intentionally retain the old shape until their original OpenCode session resumes.
2026-09-14 10:58 · P4-FIX-04 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + one resumed reviewer correction; orchestrator review) · `cce2633` · **the remaining T03 contract gaps are closed.** The CRITICAL resolver path gained an additive `ExplainableResolver` subtype while the base interface, winner selection, ambiguity/no-rule errors, merged parameters, effective-date logic, and legacy trace step remain unchanged. Candidate evidence now carries id, scope, integer priority, reason and one winner; classification requires all seven rule kinds. The runner accepts a `PeriodLock`, and a closed trigger dispatcher uses real authorization scopes/date ranges and attendance-record identity, returning all cross-month run responses. Review rejected invented authorization scopes, a lossy month field, the wrong midnight identity, missing priority, and a singular dispatch result. Independent verification: contracts 79/79, focused API 16/16, critical downstream regressions 200/200; lint, money lint and diff checks green; forced typecheck errors are confined to ten parked T03 literals awaiting the same-session revision. GitNexus pre-edit risk was CRITICAL and post-change detection LOW with no affected mapped process.
2026-09-14 11:24 · P4-FIX-05 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass; orchestrator review and fixture correction) · `f28a2e0` · **locked-period skips now have a durable run-summary field.** Forward migration 0404 adds `classification_run.locked_skipped INTEGER NOT NULL DEFAULT 0` with a named non-negative CHECK and the matching strict row-contract field; the asynchronous POST response remains exactly `{run_id}`, while T09 owns persistence and T10 owns SSE/read publication. Review corrected a focused NULL-constraint test whose duplicate rule-set setup could mask the intended database refusal. Independent verification: migration applied; focused database gate 7/7; contracts 83/83; existing Phase-4 controls 38/38; typecheck, lint, money lint and diff checks green; GitNexus LOW with no mapped process.
2026-09-14 11:29 · P4-T03 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one original implementation session, resumed across four reviewer corrections; orchestrator review) · `5c4fcd5` · **the Phase-4 failing-test suite is landed red for owned behavior only.** Twenty-five new spec files cover D1–D5/D7, INV-1's code guard, T04–T10 API/domain behavior, and the T11/T12 app surfaces. Review corrected obsolete FIX-03/04 evidence literals, typed trigger identities/ranges, SSE subscription order and bounded cleanup, idempotency mutations, the authorisation negative control and 10-hour ceiling sequence, and finally replaced a response cast with the P4-FIX-05 persisted `locked_skipped` row assertion. Independent matrix: API 23 files / 73 tests = 63 intended red + 10 controls green; app 2 files / 7 intended red; every failure is an owning seam, missing route, or future renderer/adapter. Root typecheck, lint, money lint and diff checks green; existing Phase-4 controls 38/38 and contracts 83/83 remain green. GitNexus cannot map the newly added tests before indexing; direct execution is the coverage evidence. Next is P4-T04.
2026-09-14 11:54 · P4-T04 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + four resumed reviewer corrections; orchestrator review) · `7c3bff0` · **the roster-comparison identity and its input boundary are green.** The closed registry registers only `roster_comparison`; BR-1/BR-20 classify work, rest, PH, unassigned and zero-hour days in integer seconds; the common guard enforces non-negative integer buckets and continuity while excluding PH allowance. `buildDayInput` reuses the live `rosterDay()` projection, preserving transition-override-first precedence without a fourth roster walk, validates the assembled contract and keeps an already-recognised PH coherent. Review removed every implementation-to-barrel import after the graph exposed two new cycles, corrected the PH flag so false cannot demote a PH cover, and required runtime schema parsing. Independent verification: T04/day-input 27/27; existing P4 controls 45/45; contracts 83/83; full T03 API matrix now 49 intended red / 24 green (exactly 14 T04 reds flipped); typecheck/lint/money/diff green. GitNexus final risk LOW, 43 mapped symbols, no process, and the cycle count returned to the nine-file-graph baseline. Trace source-row ids remain outside `DayInput`; T09/T07 must obtain them without pretending `rosterDay()` exposes ids. Next is P4-T05.
2026-09-14 12:31 · P4-T05 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + two resumed reviewer corrections; orchestrator review and obsolete-seam retirement) · `0217816` · **the midnight/PH choice and append-only decision lifecycle are green.** Forward crossings redistribute stored first-pass seconds in both bucket orders; PD-349 reverse crossings classify physical segments against the PH day's carried `R`, yielding identical 8/0/0/6 candidates and exact zero deltas. Choice payloads carry both distributions and exact decimal weighted-hour deltas; the decision writer scopes before its first lock, validates both candidates, honours an injectable `PeriodLock`, supersedes only the prior lifecycle columns, updates the day, resolves the queue item and audits atomically. Review fixed the original bare-id scope, corrupt-evidence fallback, missing lock check and unreplaceable pricer/lock defaults. Both required falsifiers were killed. Independent verification: targeted T05/lifecycle/callable 19/19; controls 50/50; contracts 83/83; full T03 matrix 45 intended red / 28 green; all P4 gates 39 intended red / 57 green; typecheck/lint/money/diff green; GitNexus LOW, no process, nine baseline cycles. **Carried forward:** `createAuditWriter()` still defaults `audit_event.legal_entity_id`; its CRITICAL 167-symbol/17-module blast radius was not folded into T05 and needs a dedicated audited refactor before legitimate non-default-entity decisions ship. Next is P4-T06.
2026-09-14 12:55 · P4-T06 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + two resumed reviewer corrections; orchestrator review, stale-fixture repair and focused regression spec) · `3bed2c7` · **the PD-13 authorised/unauthorised split is green.** The pass consumes phase 3's real coverage reader, reports pre-gate and `not_required` exemptions, preserves exact seconds, and allocates a finite 10 h ceiling as 4/4/2 in entry-date order without mutating DB consumption. PD-350 settles PD-189: the free threshold pool is per employment contract/entry month, the whole record discovers policy/cover, and only excess consumes the authorisation; a bounded second read handles cumulative crossings that are individually below threshold. Review replaced free-used with prior-period-overtime state, added strict discovery validation, single-flight capacity protection and safe-integer guards, and corrected the test's UUID-vs-`TAJWAL` rule target plus its obsolete throwing-seam assertion. Both required gate falsifiers were killed. Independent verification: targeted T06/callable/dependency 23/23; contracts 83/83; all P4 gates 33 intended red / 63 green (six T06 reds flipped); typecheck/lint/money/diff green; GitNexus LOW, no process, nine baseline cycles. **Carried forward unchanged:** the CRITICAL shared `createAuditWriter()` legal-entity attribution limitation recorded under P4-T05. Next is P4-T07.
2026-09-14 13:18 · P4-T07 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + two resumed reviewer corrections; orchestrator review, contradiction repair and threshold regression spec) · `76ec329` · **multiplier resolution, qualifying-day resolution and strict classification traces are green.** The injected explainable resolver supplies all candidates, the exact winner, scope, reason and rule-set version for `ot_rule`, rest/PH multipliers and `qualifying_day`; classification stores ratio strings only, never money. The pure builder emits input, all seven rule steps, formula, optional split/authorisation and output in contract order, while rejecting broken continuity, source ids, winners, versions, multipliers or persisted bucket evidence. Review reconciled the trace fixture with PD-349's chosen basic-first distribution and T06's `ceiling_exhausted` meaning, then corrected an over-strict guard: under `required_above_threshold`, free-pool hours remain authorised even when uncovered excess reports `no_authorisation`; a focused regression now pins that shape. All four owned-spec falsifiers were killed. Independent verification: targeted T07/callable/dependency 23/23; contracts 83/83; all P4 gates 26 intended red / 71 green; typecheck/lint/money/diff green; GitNexus LOW, no affected process, nine baseline cycles. **Carried forward unchanged:** the CRITICAL shared `createAuditWriter()` legal-entity attribution limitation recorded under P4-T05. Next is P4-T08.
2026-09-14 14:10 · P4-T08 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass + one resumed reviewer correction; orchestrator review, evidence-compatibility repair and strengthened falsifiers) · `9802829` · **the person-day compliance layer and concurrency reconciliation are green.** Current contract-day rows are summed once per legal-entity/person/date into an append-only PD-347 row; statutory basic/overtime keep exact integer-second continuity, 16 h is not over-16, and D2 reproduces 31 × 8 h = 248 h statutory overtime while both contracts retain zero contract overtime. Fully timed days run the strict positive-duration overlap check; totals-only days record `day_sum_only`. The same transaction opens missing and closes stale 16 h/24 h queue items through Phase 3's SLA/idempotency seam. Review found and corrected a production-reader break in the first pass's evidence keys, added the absent touching-endpoint negative and independent 24 h queue assertions, and accepted the required stale callable-seam retirement. Two reviewer mutations were killed. Independent verification: target 10/10, adjacent 25/25, contracts 83/83, all P4 gates 80 green / 18 intended T09–T10 reds; typecheck/lint/money/diff green. A two-line dead-parameter cleanup repairs the clean-HEAD TS6133 exposed by a non-incremental typecheck; pre-edit impact LOW (one caller, no process). Staged GitNexus scope was LOW, five files / two indexed symbols / no mapped process, with nine unchanged baseline cycles; the required post-commit embedding rebuild then indexed `9802829` successfully (1,112 files, 37,667 nodes, 85,238 edges, 687 flows, 34,780 embeddings). **Carried forward unchanged:** the CRITICAL shared `createAuditWriter()` legal-entity attribution limitation recorded under P4-T05. Next is P4-T09.
2026-09-14 16:26 · P4-T09 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass, two resumed reviewer corrections, and one fresh-session completion after a stalled resume; orchestrator review, fixture repair and three mutation kills) · `8eb43cf` · **the classification runner integration is green.** The runner writes audited contract-day rows and append-only traces only when its complete §2.1/rule hash changes, records durable completed/failed run evidence, skips and counts locked contract-days, reconciles person-days, dispatches the closed attendance/roster/holiday/authorisation/midnight trigger union over date-clipped tenant-scoped selections, and exposes the pg-boss worker seam. Payroll now has the required ambient-transaction entry point bound to an explicit active/superseded system-rule snapshot; a write-free preflight makes a late date-specific ambiguity atomic for the whole subject while other subjects continue. Review corrected concurrent queries on one pg client, overbroad/ctx-less trigger scopes, rollback-erased run evidence, direct unaudited day writes, duplicate subject halts, the missing snapshot entry point, and relation-filter tenancy. The five original end-to-end specs also needed honest rule-layer dates, a rule target code instead of a database id, and the guarded payable-writer flag. Independent verification: target 20/20, contracts 83/83, all P4 gates 93 green / 8 intended P4-T10 reds; root typecheck/lint/money/diff green; three reviewer mutants killed. Staged GitNexus scope was LOW, 13 files / five indexed symbols / no mapped process; nine baseline cycles unchanged; the post-commit embedding refresh indexed `8eb43cf` (17,283 nodes, 43,047 edges, 1,544 clusters, 300 flows). **Carried forward:** `createAuditWriter()` still defaults audit-event legal entity (CRITICAL: 44 direct / 179 total symbols across 17 modules), so non-default-entity day audit attribution needs its dedicated refactor; commercial-contract holiday recognition can narrow only to the client's sites because employment contracts have no direct commercial-contract id; runner-opened queue counts exclude person-day closures until T08 exposes a run-linked return. Next is P4-T10.
2026-09-14 18:14 · P4-T10 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass plus two resumed reviewer corrections; orchestrator review) · `5689dae` · **the classification HTTP surface is green.** Added the `/classification/run`, `/classification/summary`, `/classification/runs/{id}` and `/classification/midnight-ph/{item}/decide` routes, tenant-scoped server-side summary totals with `total_row_count` and separate authorised/unauthorised overtime, run-summary publication including `locked_skipped`, the sensitive reason-mandatory decision path, permission-matrix entries, and bounded shared SSE fan-out. Independent verification: API T10 acceptance 8/8; contract typecheck, API typecheck, workspace lint (existing warnings only), money lint and diff checks green. GitNexus staged detection was LOW with no mapped process. **Carried forward:** the Phase-3 sequencing waiver, the shared `createAuditWriter()` non-default-entity attribution limitation, and the existing A09 baseline remain unchanged.
2026-09-14 18:52 · P4-T11 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass; orchestrator review) · `26f2dab` · **T-7 classification payloads are green.** Added provider-less classification API hooks, dedicated `midnight_ph_choice` and `unauthorised_overtime` renderers, reason-bearing midnight decision posting, locked-period DS-59 treatment, and a partial kind-to-renderer map that preserves all legacy queue behavior. Independent verification: T11 acceptance 4/4, T07 regression 7/7, app typecheck/lint and money lint green; full app suite 913/916 with only the P4-T12 trace-adapter seam failing as intended. GitNexus staged detection was MEDIUM with one expected T07 screen flow (`Screen → Hours`). **Carried forward:** the Phase-3 sequencing waiver, the shared `createAuditWriter()` non-default-entity attribution limitation, the existing A09 baseline, and the T12 trace-adapter reds.
2026-09-14 20:02 · P4-T12 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (one implementation pass; orchestrator review) · `3dabefb` · **T-1/T-4/trace adapter green.** Added server-sourced classification totals and null-safe «—» rendering to T-1, person-day statutory split/concurrency presentation to T-4, and the typed pure classification trace mapping including priority and override layers. Independent verification: focused 7 files / 33 tests, full app 61 files / 922 tests, app typecheck/lint, money lint and diff checks green; no API tests or root gate run. GitNexus all-tree detection was HIGH because of the pre-existing instruction-file edits plus broad screen entry points; the P4-T12-only scope was reviewed and committed. **Carried forward:** the Phase-3 sequencing waiver, the shared `createAuditWriter()` limitation, the A09 baseline, and P4-T13 configuration/perf plus P4-T14 gate.
2026-09-15 08:57 · P4-T13 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort via `opencode-delegate` (resumed prior implementation session plus one resumed reviewer-correction pass; orchestrator review) · `0956ac6` · **D6 configuration controls and the classification performance gate are green.** D6 now pins the two shifts-cohort `denominator_inversion` errors, the healthy matched-denominator default, and the flat-overtime warning/acknowledgement/activation lifecycle. The runner uses set-oriented roster/source preload and person-day persistence; live rule candidates and immutable policy resolution are cached per run without caching mutable authorisation gate or consumption state. Review caught and corrected exactly those two boundary failures: the first pass memoized the legal-entity gate despite its documented READ COMMITTED freshness law, and the authorised-split spec depended on a preserved database gate value. Independent verification: corrected focused scope 3 files / 15 tests; Phase-4 automated gate 24 files / 101 tests; typecheck, lint (existing warnings only), money lint and diff checks green. Performance on the real 456 × 31 = 14,136-record service path: single record **13.9 ms** (<300), department-month including person-day **17.888 s** (<20), summary **23 ms** (<600). Root gate remains unclaimed under the existing debt: contracts reached 83/83 before API reproduced the pre-existing A09 `ECONNRESET`; A09 isolation is 7/8 with that sole failure, and the aggregate API worker was stopped after it ceased producing output. The performance spec times the production runner directly because no `/classification/reclassify` route exists; the running-app edit-path hookup remains a P4-T14 manual check, not fabricated evidence. GitNexus staged detection was LOW (79 symbols / 11 files / no mapped process), then the embedding refresh indexed `0956ac6` (17,529 nodes / 43,651 edges / 300 flows). **Carried forward:** the Phase-3 sequencing waiver, shared `createAuditWriter()` non-default-entity attribution limitation, A09 baseline, and the complete P4-T14 running-app/manual gate.
2026-09-15 10:01 · P4-T14 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (evidence pass + resumed reviewer correction; orchestrator browser/source/test review) · gate base `9c4972e`, code `0956ac6`; documentation commit follows · **Gate RED, no Phase-5 handoff.** Independent API 32 files / 124 tests and full app 61 / 922 pass; perf 4/4 at 13.7 ms single-record service, 17.799 s department-month including person-day, 24 ms summary. Root typecheck/lint/money lint/contracts 83 pass, then A09 fails and the aggregate stalls; isolated A09 is 7/8 with `ECONNRESET`. Real retroactive cover changes 5 h to authorised but leaves 20 queue items open; browser finds disabled classification kinds, month totals in day tooltips, missing trace action, inaccessible May and A-12 bodyless 500. Day/person-day routes and automatic trigger integration remain incomplete. Exact May/July authored manual scenarios were not completed; August surrogate is only partial evidence. See [P4-T14 gate review](../handoffs/2026-09-15-p4-t14-gate.md) for every manual verdict, performance limits, restored configuration and next repair scopes. No source or test changes.
2026-09-15 11:26 · P4-FIX-06 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass, test-review correction, implementation pass, concurrency-review correction; orchestrator review) · `d608a19` · **unauthorised-overtime queue reconciliation is green.** A real no-cover → retroactive-cover → `authorisation_change` lifecycle now resolves the exact entity-scoped `{employment_contract_id, entry_date}` item as `authorisation_attached`, records the real authorization id and actor, and persists `queue_items_closed`; stale items are also reconciled before the unchanged-input-hash return without rewriting the day row or trace. Review rejected the first SELECT-then-UPDATE implementation because it could overwrite a concurrent resolution; the landed path is one atomic exact-subject/status UPDATE and counts only rows it transitions. The test was independently proved 3/3 red before implementation. Final validation: Phase-4 API scope 33 files / 127 tests, adjacent Phase-3 queue scope 3 / 12, performance 4/4, typecheck/lint/money lint green; GitNexus post-change LOW (11 indexed symbols, no affected process), shared CRITICAL `raiseQueueItems` untouched. Phase 4 remains RED on P4-T14's other recorded repair scopes.
2026-09-15 12:04 · P4-FIX-07 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + one test-review correction + implementation pass; fresh retries after two no-write model stalls; orchestrator review) · `68084fb` (red tests `b494fff`) · **T-7 classification-kind availability is green.** The real review-queue rail now builds `detector_shipped` from the contracts' fifteen `PHASE_3_QUEUE_KINDS` plus the two landed `CLASSIFICATION_QUEUE_KINDS`; `midnight_ph_choice` and `unauthorised_overtime` are enabled, while `cross_statement_duplicate`, `negative_rest_gap` and `advance_recovery` stay visible but greyed. Review corrected the falsifier's inaccurate phase label for `cross_statement_duplicate` without changing its exact 17/3 assertion. The new P4 route-level spec and the updated historical P3 rail contract were independently red on exactly the two false flags before implementation. Final verification: Phase-4 API **26 files / 105 tests**, adjacent P3 rail **11/11**, T-7 app **2 files / 11 tests**, typecheck/lint/money green; pre-edit and staged GitNexus risk LOW, one direct caller and no mapped process. Phase 4 remains RED on the other P4-T14 repair scopes.
2026-09-15 13:02 · P4-FIX-08 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + one test-review correction + implementation pass + one resumed reviewer correction; orchestrator review) · `bc34ce1` (red tests `3128de7`) · **classification day/person-day reads and T-1 selected-day evidence are green.** The two published GET contracts now have strict, entity-scoped database services: missing and foreign day ids share one 404; person/date and person/period reads enforce current-vs-superseded semantics and deterministic row counts; day responses include only unresolved classification queue refs. T-1 requests only the selected recorded cell, renders the six day buckets through `Num`, removes monthly summary values from day tooltips, and lazily maps the returned trace through the shared `WhyThisNumber`; blank cells send no day read and F2 remains live. Review strengthened the trace falsifier to prove the shared disclosure chrome, then required final person-day response parsing and reset the lazy trace state per selected day. Independent verification: focused API **3 files / 14 tests**, focused app **4 / 23**, full app **62 / 926**, Phase-4 gate **27 / 113**, typecheck/lint/money/diff green. GitNexus staged classification is HIGH solely through the broad T-1 `Screen` symbol's seven known data-fetch flows; its exact context and full app regressions were reviewed before commit. Phase 4 remains RED; the T-1 midnight-split projection/footer label residual, completeness request, seed witnesses and trigger integration remain.
2026-09-15 13:43 · P4-FIX-09 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + one reviewer-strengthening pass + implementation pass + one reviewer-added fallback regression + one final correction; orchestrator independently reviewed and ran all gates) · `87e66e9` (red tests `f523cce`, `bd919f5`) · **the T-1 midnight-split projection and footer-label residual is closed.** `GET /attendance/grid` now LEFT JOINs the unique current `day_classification` row by attendance-record id AND legal entity inside the existing set-oriented query, so `GridCell.midnight_split` is null when absent or not applied and otherwise renders the persisted holiday/basic seconds through `hoursOf`, with `holiday_date` the next day when crossing into the PH and the entry day for PD-349 crossing out; the attendance-grid contract count is unchanged. T-1's classification footer now labels its underlying classified-day rows (`يوم مصنّف`) and shows unavailable rather than borrowing the grid contract count. Review rejected the first API falsifier because it covered only the forward orientation (reverse PD-349 added) and the first footer implementation's semantic `?? grid.total_row_count` fallback (a second red checkpoint pinned and removed it), and tightened the database roster kind to the exported `RosterDayKind`. Independent verification: focused API 2 files / 11 tests, focused app 3 / 10, `pnpm gate:phase 4` 28 / 116, full app 63 / 929, complete perf config 7 / 17, typecheck/lint (existing warnings only)/money lint/diff checks green; pre-edit API/UI exact impacts LOW and staged `detect_changes` HIGH only through T-1's broad `Screen` mapping to seven known flows (`buildGroups` was a hunk line-shift artifact), all mapped UI flows covered by the full app tests; the final diff was 2 production files, 59 insertions / 3 deletions. The generated GitNexus metadata commits `e9d0fca` and `286a2cd` are unrelated bookkeeping, not P4-FIX-09 implementation commits. Phase 4 remains RED; still open are seed dates/gate witnesses, completeness bodyless request handling, and rule edit/activation trigger integration/end-to-end budget.
2026-09-15 14:07 · P4-FIX-10 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + implementation pass; orchestrator review) · `1e0bd9f` (red tests `e252041`) · **the bodyless completeness request contract is green.** A-12 intentionally performs a bodyless POST, but `RuleSetController.completenessCheck` dereferenced `body.period` and answered its normal UI path with a 500; the handler now admits an undefined body and defaults an absent, missing or non-string `period` to `today().slice(0, 7)`, while an explicit period string is preserved and the checker, cohort source, scope, permission, route and response shape are unchanged. Test discipline: a real A-12 request-shape assertion plus an HTTP test through `createTestApp`; the pre-fix server result was **1 failed / 1 passed** with the exact `body.period` TypeError while the explicit-period control stayed green. Independent verification: new focused API regression **2/2**, A-12 app **16/16**, the existing explicit-period P1 route case **1 passed / 10 skipped**, `pnpm gate:phase 4` **29 files / 118 tests**, API typecheck and targeted lint green. GitNexus pre-edit method and hook impacts LOW (`completenessCheck`: 0 callers/processes; `useCompleteness`: one direct A12 `Screen` consumer, no process) and staged implementation detection LOW, two touched symbols, no affected process. The intervening GitNexus metadata commit `f2e6b75` is bookkeeping, not implementation. This closes only P4-T14 repair scope 5; Phase 4 remains RED on seed witnesses/scenarios and automatic trigger integration.
2026-09-16 17:05 · P4-FIX-11 · previous session's uncommitted implementation + OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (one reviewer-correction pass); orchestrator falsifier proof, full api suite, review · `c352b3b` (red tests `670f0c3`) · **the dev seed carries the May/July historical gate witnesses and a rule set effective for them.** `p3/historical.ts` (May Cementra: عتويل's two A2 contracts, one manual 18:00→06:00 crossing onto a CL-01-recognised holiday, shared totals-only dates; July JPMC: A4's cross-site man) as `seedPhase3()`'s last step, source rows only; the system set is activated through the real service and its window normalised to 2026-01-01 with ONE audited `update` by `system` continuous with the activation event (the review's one finding); `ot_authorization_gate_from` → 2026-01-01 for `seed-idempotent`'s floor. Falsifier 6 red / 1 green stashed, 8/8 landed. **First full api suite since phase 4 began: 219 files / 3,491 passed / 3 failed** — a09 (baseline) plus two hidden phase-4 gaps: the permission-coverage scanner's seven false positives (SSE types, trace keys) and the unserved `POST /classification/reclassify` the client already calls. `detect_changes` LOW, 0 affected processes. Repair scope 1 closed; Phase 4 remains RED on trigger integration (P4-FIX-12a/b/c test-first lanes running).
2026-09-16 17:20 · P4-FIX-13 · opus-5 (orchestrator did it directly) · `e20d128` · **the permission-coverage scanner's seven phase-4 false positives decided.** The first complete api run since phase 4 began (c352b3b) showed `test/authz/permission-coverage.spec.ts` listing two SSE event types and five `assertSeconds()` labels as permissions nobody had decided; they are not, and `NOT_PERMISSIONS` exists so this is a reviewed decision rather than a loosened pattern. 4/4.
2026-09-16 19:40 · P4-FIX-12a · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + one reviewer correction + implementation pass; orchestrator review and independent re-run) · `9fa402b` (red tests in the same commit, 9/9 red on `62a540b`) · **an attendance write reclassifies its record in the same transaction** (repair scope 6, first half). `platform/hooks.ts` (name-keyed process-level registry, PD-335's shape), `attendanceRecordWriteHooks` run by `manualEntry`/`adjust`/`acceptOutOfRoster` and the offline replay writers, the classification module registering at boot; never refused — typed `NoActiveRuleSetError` skips, a subject halt lands on the run row behind a SAVEPOINT, a lock is `locked_skipped`, anything else propagates; `setPeriodLock()` as phase 5's seam; `POST /classification/reclassify` served (`wired-routes-exist` green). Perf `PUT /attendance/{id}` **43 ms** end to end; department-month 30.7 s on this machine even on the unmodified file — environmental, re-measured at the gate. Lane full suite 3,503 / 17 (a09 + the 16 red cases of the 12b/12c specs); no phase-3 assertion changed. `detect_changes` LOW, 24 symbols, 0 processes.
2026-09-16 21:30 · P4-FIX-12b · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + one reviewer correction + implementation pass; orchestrator review and independent re-run) · `173823f` (red tests `e52c8a6`) · **a rule-set activation opens its whole-population classification runs** (gate §3 item 8). `ruleSetActivationHooks` in the kernel, run by `activate()` inside its transaction before the audit event, whose `after` now carries `classification_run_ids`; the classification module opens one `legal_entity` `rule_activation` run per period with records from `effective_from`'s month through the current month, SSE per run through the shared `run-events.ts`; the runner resolves the set as of the window's start. Lane full suite 3,507 / 13 (a09 + the 12c spec's twelve); orchestrator 6 files / 43 green, typecheck clean, `detect_changes` LOW. **Q-P4-2 recorded:** the live resolvers see only the ACTIVE set, so after a v2 activation any record before its `effective_from` resolves nothing — a kernel decision outside the recorded repair scopes.
2026-09-16 22:40 · P4-FIX-12c · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + one reviewer correction + implementation pass; orchestrator review, one attribution correction, independent re-run) · `6b2f85a` (red tests `62a540b`) · **the roster, holiday and authorisation writers trigger their classification runs** (repair scope 6, last half). Roster changes ride the refresh queue as a third consumer (migration `0405`, backfilled; `drainRefreshQueue(tx, ctx?)`; `roster-refresh-drain.ts` — one `roster_change` per outstanding pair with records, `NoActiveRuleSetError` skipped, no-session drains attributed to `system`); `holidayRecognitionHooks` → `holiday_change` (unchanged by PD-349); `overtimeAuthorisationHooks` → `authorisation_change` per month, the coverage reader on the ambient tx; the seed marks its own pairs consumed (`classification_run = 0` after a seed). Lane full suite **3,519 / 1 (a09)**; orchestrator 8 files / 81 green; `detect_changes` LOW, 28 symbols, 0 processes.
2026-09-16 21:50 · P4-FIX-16 · opus-5 (orchestrator did it directly) · f37c222 · **The phase-4 gate's first browser walk (Playwright + the cached Chromium against `app/dist` with `/api` proxied to the rebuilt API) could not select the month it was asked to walk**: T-1 and T-4's `MONTH_OPTIONS = [6, 7, 8]` (a mockup residue) hid the May 2026 Cementra witnesses P4-FIX-11 seeded. And T-1's day-detail «لماذا هذا الرقم؟» opened `WhyThisNumber`'s popover 600 px below the fold and 270 px past the right edge of the bottom-pinned panel — twelve steps present in the DOM, visible to nobody. Both pickers now offer the twelve months; `WhyThisNumber` takes `placement="above"` and the day detail uses it. `t01-t04-month-picker.spec.tsx` pins both (3 red with the fix stashed, 4 green with it). A control that is present, green and dead — phase 1's lesson, in a picker.
2026-09-16 22:55 · P4-FIX-17 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (one lane, test-first: api red spec → app red spec → implementation; orchestrator review, kill and re-run) · ffe5bcf · **T-4 showed the person-day line beside strips that carried only فعلي/جهاز and a month card full of «—»**: `person-month.service.ts` hard-coded the five «Phase 4» bucket fields to `null` on both the strip totals and the person totals, so gate §3 item 5's «two contract rows with 0 overtime each» was unreadable on the screen (spec §5's «per-contract bucket columns» were never wired; P4-T12 pinned only the person-day card). PD-352: the person-month read fills them from `day_classification` in one aggregate grouped by contract (scoped inner, aggregated outer — the `scoped()` trap), `null` when a contract has no classified day in the period (INV-7/INV-9, never a fabricated zero), the person totals the server's sum. `person-month-buckets.spec.ts` 4 cases ((a) and (c) red before; 2/4 red with the map knocked out); `t04-split.spec.tsx` gains the strip render case; app 64 files / 934 tests. The lane placed the unclassified control contract in the closed department because a department-scoped run classifies every record of the department it names — the right reading.
2026-09-16 23:00 · P4-FIX-14 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (test-only pass + implementation pass, one resumed session; orchestrator ruling, review, three kills and re-run) · ac7af42 red, 801a95d · **Q-P4-2 closed — ruled from the documents, not by the owner (PD-351)**: PRD AD-2, phase-0 spec §1.2 (`effective_from, effective_to` are the window; `status` is the lifecycle), `platform/time.ts`'s `asOf()` and phase-5 spec §2.1 (`rule_set active on decision_date(period)`) all say a superseded system set still governs its closed window; every as-of resolver read `status = 'active'` beside the window predicate it already had, and `activate()` never closed the predecessor's `effective_to`. Migration `0406_rule_set_window.sql` backfills `effective_to` from each successor's `effective_from` and adds `rule_set_system_windows_disjoint` (EXCLUDE over `legal_entity_id × daterange(effective_from, effective_to, '[)')` for system sets `active|superseded` — one GOVERNING set per date beside `rule_set_one_active_system`'s one CURRENT set); `activate()` closes the window in the supersede UPDATE; the kernel `loadCandidates`, `PgRuleSetService.activeFor`, the runner's `resolveActiveRuleSet`, the live resolver and the flip's `activeSystemRuleSetId` read both statuses. The red spec (15 cases: the real `activate()` and `POST /rule-sets/{id}/activate`, the kernel resolver on 05-15 / 05-31 / 06-01 / 2025-12-31, the May run answering 200 against v1, `PUT /attendance/{id}` opening an `attendance_change` run against v1, a mixed September month resolving each day by its own set with the run filed against the window start, `activeFor`, the flip's `indicative`, and the EXCLUDE refusing 23P01) was 11 red / 4 controls green; 15/15 after; kills: the resolver predicate (2 red), `activate()`'s close (2 red), the constraint dropped (2 red). The lane found and correctly resolved a contradiction in the brief (the fixture's incumbent closes at `'2026-01-01'`, `activateSeededRuleSet`'s default, not `today()`). Dev reseed through the real `activate()` clean.
2026-09-16 23:10 · §3a corrections (items 6 and 8) · opus-5 · (with this session's docs commit) · `gate.md` §3a written for phase 4 the way phase 2's was: item 6 asked phase 4 to show a مقطوع warning that spec §3 / PD-346 assigns to phase 5's cross-kind assertion (what phase 4 owns of it — the fork, the site-targeted null, A-12's bodyless completeness check — passes); item 8 now says an activation's run covers the activation day onward and the earlier days keep resolving the superseded set (PD-351).
2026-09-17 02:40 · P4-FIX-15 · OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` (one implementation pass against the orchestrator's red spec; orchestrator line-by-line review of the write path, two kills, quiet-machine re-measurement) · 575de9f red, c5bd8be · **The department-month budget was round-trip bound, not slow**: statement logging showed 87,328 statements for 14,136 records (six per record — the coverage reader's gate and cover reads, the trace insert, the audit writer's `is_sensitive` lookup, the day row and its audit event) executed by the server in 3.0 s, the other ~30 s round trips at 0.27 ms each, which is why one machine state measured 17.8 s and another 32 s. The persist phase is now set-oriented the way P4-T13 made the reads: the resolver cache keyed by the governing rule set (one bulk window read, PD-351's predicate byte-for-byte), the coverage reader's gate memo and department-period authorisation prefetch (transaction-scoped — `batch-seams.spec.ts` pins fresh reads outside one), `raiseQueueItems`, `AuditWriter.writeMany` (one `is_sensitive` per distinct pair, whole-batch `ReasonRequired`), `Repository.writeAuditedMany` (one `audit_event` per row, INV-2's spine intact), `TraceStore.insertMany` (id↔`computed_at` kept), and a plan-then-write runner in chunks of 500 with the single-record path on the same plan. `run-statement-count.spec.ts`: 37 / 38 statements for 31 / 62 records (was 578 / 888); kills: `PERSIST_CHUNK = 1` → 343 (red), cache keyed by date → 248 (red). Quiet machine: department-month **4,500 ms** (< 20,000; 32,512 this morning here), `PUT /attendance/{id}` 43.3 ms, summary 21 ms. The lane found a contradiction between the brief's per-instance memo and `batch-seams.spec.ts` and resolved it the right way (transaction-scoped) without touching the test.
2026-09-16 23:30 · P4-T14 (re-run) · opus-5 (orchestrator ran every gate and walked §3 through the API; no browser attached) · gate base `6b2f85a`; documentation commit follows · **AMBER — automated green, §3 items 1–8 pass through the API, one budget and one kernel decision open; no Phase-5 handoff.** Root `pnpm gate` typecheck/lint/money/contracts 83 green, api **224/225 files, 3,519 passed / 1 failed (a09 baseline)**, app **63 / 929**, `gate:phase 4` **33 / 151**, fresh seed 6,074 records / 0 runs. Both gate dates on May Cementra (1.92 h authorised + trace note vs 3 items queued); the seeded crossing decided `basic_first` (holiday 6 h, audited); a retroactive authorisation closes its items in the same transaction; عتويل's `day_sum_only` statutory line; `denominator_inversion` on the Phosphate clone; A-12's bodyless call 201; a rounding activation opens its `rule_activation` run. Perf: `PUT /attendance/{id}` **43 ms**; **department-month 32.5 s vs 20 s on this machine — the 15 Sep code measures 31.9 s here too (worktree), so environment, not regression.** Q-P4-2 reproduced live (post-activation September run 500s). Open: Q-P4-2, the perf re-measure, a §3a correction for item 6 (PD-346), a browser walk of items 2/3/5. Dev database reseeded after the walk. Evidence: `docs/handoffs/2026-09-16-p4-t14-gate-rerun.md`.

2026-09-02 10:30 · P0-T01 · opus-5 (orchestrator did it directly) · ee11ed9 · pnpm workspace, PostgreSQL 16 compose, NestJS 11 api skeleton, packages/contracts + packages/seed-data (PD-7 move); install · db:up · typecheck · lint · test · app build · api boot all green
2026-09-02 10:35 · P0-T02 · opus-5 (orchestrator did it directly) · 7263268 · db platform: migration runner (checksum-locked, advisory-locked, one transaction each), migrations 0001–0003, app role with no DELETE grant, platform/time.ts (Asia/Amman, asOf, excludeOverlap), test harness against tajwal_test; 8/8 platform specs green, db:reset rebuilds both databases from scratch
2026-09-02 10:45 · P0-T03 · opus-5 (orchestrator did it directly) · 138786f · Money/Hours contract with throwing bodies, 17 contract specs + INV-5 suite + lint:money skeleton and 14 fixtures; RED by design — `pnpm gate` stays red until P0-T05 implements them (CONVENTIONS §7 sanctions `tests (red)` commits)
2026-09-02 10:55 · P0-T04a · opus-5 (orchestrator did it directly) · c4fb215 · kernel schema: migrations 0004 audit · 0005 iam · 0006 rules · 0007 partitions · 0008 platform (added; T06's trigger becomes 0009); rules/targeting/trace/error contracts; kernel API signatures with throwing bodies; INV-10 (10 specs), INV-15 (8) and partitions (10) all GREEN against the real database
2026-09-02 11:45 · P0-T04b · opus-5 (orchestrator did it directly, 13-agent workflow drafted the specs) · d164a7c · 22 gate specs + 3 invariant suites + authz matrix + shared fixtures = 611 tests, 117 green / 494 red on P0-T06…T14 stubs; closed 9 contract gaps as PD-22…PD-30
2026-09-02 12:05 · P0-T05 · kimi-k3 (max effort) · f1d00b3 · Money/Hours/truncate + lint:money implemented; 24/24 contract specs and 18/18 INV-5 green, lint:money clean on the repo. Orchestrator review changed one thing: Money.toString() now THROWS on a value carrying more decimals than its scale instead of silently cutting it — a display method that cuts is a second truncation point, which is what INV-6 forbids
2026-09-02 12:40 · P0-T11 (tests) · opus-5 (orchestrator did it directly) · 53f1aa5 · api-client and auth-boundary specs written red; tasks.md named them but nothing had written them
2026-09-02 12:55 · P0-T06 · sonnet-5 (Kimi's three lanes saturated) · 87a7f6f · audit writer, override service, migration 0009 override_to_ledger trigger; 29/29 green. Orchestrator review found approve()/reject() dropping their reason — a sensitive action leaving no record of why — now required and written to audit_event in the same transaction
2026-09-02 13:00 · P0-T09 · kimi-k3 (max effort) · 0264535 · targeting compiler, resolver, trace store; 57/57 green incl. 14 trees x 1,000 subjects agreeing across matches() and toSql(). Orchestrator review restricted resolution to the SYSTEM set: an activated site_profile would have silently overridden it
2026-09-02 13:20 · P0-T08 · kimi-k3 (max effort) · e0f4b2c · rule sets, rules, the 24 template schemas, fork/diff/versionHash; 47/47 green
2026-09-02 14:20 · P0-T13 · kimi-k3 then sonnet-5 (quota) · 8d09afe · dry run, activation guardrails, pay_model.monthly at 576.9230; 16/16 green. Orchestrator found saveRule() never moved rule_set.version_hash, so the stale-report guard could never fire from a real edit
2026-09-02 14:55 · P0-T10 · kimi-k3 then sonnet-5 (quota) · 0d71394 · the platform chain: idempotency with an in_flight claim, the error envelope, trace ids, pagination with totals, SSE, the test harness; 29/30
2026-09-02 14:55 · P0-T12 · sonnet-5 (quota fallback) · 0d71394 · the completeness check, its cohort source over every targetable attribute incl. person_id, and the BR-3 pair; 18/18 green
2026-09-02 15:20 · P0-T14 · sonnet-5 · 8f0a336 · the seed: 24 templates, the system rule set v1 activated through the real path, the four profiles, 10 kinds tagged `unconfirmed`; 28/28 green. Orchestrator found the shipped ot_rule default was itself BR-3-invalid
2026-09-02 15:40 · P0-T15 · sonnet-5 · 9402127 · app/src/api/rules.ts and screens A-9, A-12; 35/35 green
2026-09-02 15:55 · P0-T18 · sonnet-5 · 4422be1 · backups with a restore run for real (24/24 tables), the partition job, capacity, threat model, a11y audit; 21/21 green. Found SESSION_SECRET falling back to a repo literal
2026-09-02 16:05 · P0-T16 · sonnet-5 · 17e8876 · screen A-10, the targeting builder over the contracts grammar; 13/13 green
2026-09-02 16:05 · P0-T17 · sonnet-5 · 17e8876 · screens A-11 and A-16; 29/29 green
2026-09-02 16:30 · P0-T19 · opus-5 (orchestrator did it directly) · c6c4d9e · ran gate.md. Found and fixed: the auth endpoints did not exist at all, loadEnv() resolved a different path from the build than from source, main.ts never loaded .env, and a ZodError became a 500 instead of a 422

2026-09-02 17:30 · P1-T01 · opus-5 (orchestrator did it directly, 6-agent workflow drafted the contract modules) · 1a874a1 · migrations 0101–0106, the six contract modules, the phase-1 seed frame, `fingerprint_exempt` as a targeting attribute, and the authorisation matrix extended by 2 roles / ~60 permissions / 5 sensitive fields. `pnpm gate` 1714 tests green (was 826). Orchestrator review changed three things: `amendContractSchema.reason` became required (§7 makes amendment reason-mandatory and the permission is sensitive, so the refusal belongs at the validation pipe, not the write path); `employment_contract.tags[]` was dropped in favour of the existing `tag_membership`; and `seedUser()` stopped inferring `is_sensitive` from the action verb, which was right for phase 0's two codes only by coincidence of their names

2026-09-02 18:05 · P1-T02 · opus-5 (orchestrator; a 4-agent workflow drafted the module skeletons and fixtures, a 10-agent workflow drafted the specs) · 2d4000d + ac70ef9 · the phase-1 kernel module public APIs with throwing bodies, `api/test/fixtures/p1` (2,249 lines, a builder per case-A witness), and the 30 failing spec files: `cases/a/a01..a10`, `invariants/inv-08`, and 18 files under `gates/p1`. 1,841 tests total — 1,626 passing, 215 red by design, zero phase-0 files failing. Migration 0107 (three audit actions, the invitation moved to `user_account`) and six domain error codes were added because writing the signatures proved they were missing. PD-33..PD-44 recorded
2026-09-02 18:55 · P1-FIX-01 · opus-5 (orchestrator did it directly) · 0ce0d52 · the permission guard. `gates/p1/scoped-external-rep.spec.ts` found that NO controller had ever checked a permission: `SessionGuard` was the only APP_GUARD and it only authenticates, so all 24 phase-0 endpoints answered any authenticated session of either realm — an external client rep could read `GET /api/users` and enumerate every staff account. `can()` was implemented and matrix-tested 1,196 ways and called by nothing. Second APP_GUARD added, failing closed, with all 24 endpoints annotated

2026-09-02 19:45 · P1-T03, P1-T04, P1-T05 · sonnet-5 (Kimi's weekly window closed — see the quota log) · 9739484 · WORK IN PROGRESS, NOT DONE. All three lanes were stopped mid-implementation; their files are committed so nothing is lost and the tree is clean. Phase 0 re-verified green on a clean database (32 files, 1,539 tests) with all three lanes' code present, so nothing landed is a regression. Their own specs are still red: org + lookups 10/35 passing, identity 0/18
2026-09-02 19:20 · P1-FIX-02 · opus-5 (orchestrator did it directly) · 9739484 · migration 0108 and the INV-10 strengthening. P1-T04 proposed a SECURITY DEFINER function to let the A-4 matrix drop a price cell, and its own comment noted that `has_table_privilege(app_role, …, 'DELETE')` — what inv-10.spec.ts asserts — would stay false. Refused: it routes around the invariant through the gap between what INV-10 means and what its test measures. Replaced with archival (surrogate id + `archived_at` + a partial unique index on the live business key, the `person_national_id_live` idiom); `inv-10.spec.ts` now fails on ANY SECURITY DEFINER routine in `public`

2026-09-02 21:20 · P1-FIX-03 · opus-5 (orchestrator did it directly) · c23ffe2 · one line of test fixture. `api/test/fixtures/p1/index.ts` still inserted `price_list_item` without an `id`, against 0108's surrogate key, so every spec that seeds a price list died inside `seedContractFixture` in eleven different-looking ways. 270 failures → 174, and five specs the plan had down as unstarted turned out to be finished: org-crud-dated (T03), lookups (T04's catalogue half), title-rate-not-in-money-path, audited-reads and a10. Also registered one empty Nest module per remaining lane in `app.module.ts`, and split identity's factory block into per-lane `*.factories.ts` files, so six lanes could work in one tree without colliding on two files

2026-09-02 23:55 · P1-T04b · opus-5 orchestrator + one implementer lane · 92e9e2e · price lists: the factory, the seven routes, the preview/apply diff, active-list immutability, clone. 12/12. Orchestrator changed two things — `storedItems()` in the gate spec asserted that a removed cell physically LEAVES the table, which is what INV-10 forbids and what 0108 was written to avoid; and `computeDiff` compared rates as TEXT, so re-posting the current matrix with "2.5" against a stored "2.5000" reported every cell as changed and wrote that fiction into the audit event. It compares through `Money.of(...).eq(...)` now
2026-09-02 23:55 · P1-T05b · opus-5 orchestrator + one implementer lane · 9eda9a9 · the §2.7 data-scope predicate over `employment_contract` and the hidden-field projection; 17/17. Orchestrator found `GET /persons/by-job-number/{n}` reading UNSCOPED while `GET /persons/{id}` read scoped — a man's whole record, reachable by a number printed on the client's own paperwork. `update` and `archive` had the same shape
2026-09-02 23:55 · P1-T06 · opus-5 orchestrator + one implementer lane · 8f6a884 · employment contracts: concurrent, amend as close+successor in one transaction, close, primary, cross-site warnings, contract tags, and `GET /tags/{id}/members` which did not exist at all. 65/67 (two need T10). Orchestrator added the upper-bound guard on `close()`: it could push `effective_to` FORWARD and re-open an amended predecessor across its own successor — thirty-two days on which a man is live on two contracts at two rates, which the exclusion constraint cannot see because it keys on the title
2026-09-02 23:55 · P1-T07 · opus-5 orchestrator + one implementer lane · a4bde1e · `resolve()` verbatim per PRD §3.5 and `ContractCohortSource`; 48/48. **And it was wired to nothing** — `createContractCohortSource()` had no caller in `api/src`, so all three production routes still enumerated `packages/seed-data`'s flat array and the check that GATES ACTIVATION examined a fixture. Rewired (PD-50) and the gate now asserts through the route
2026-09-02 23:55 · P1-T09 · opus-5 orchestrator + one implementer lane · 1d72bdd · the client-rep lifecycle, A-13 user administration, delegations, the two pg-boss jobs; 30/30. Orchestrator added migration 0110 `withdrawn_at`: a grant the complete-set PUT no longer named stayed LIVE until midnight when it started today, and came into force on its start day when it was future-dated, while the endpoint reported success
2026-09-02 23:55 · P1-T11 · opus-5 orchestrator + one implementer lane · d0e9298 · the whole phase-1 seed — org, lookups, price lists, 240 persons, the ten witnesses, duplicates, sightings, account links; 26/26. Orchestrator added the `data_scope` rows §6 step 8 asks for and the lane wrote none of: `scoped()` fails closed, so a clean seed left 261 persons that no seeded login could see, and manual gate §3.1 could not pass for any account. Migration 0109 gives `allowance_type.kind` its `deduction` member, because five of the customer's ten catalogue rows are استقطاعات

2026-09-03 01:05 · P1-T08 · opus-5 orchestrator + one implementer lane · 2d35d65 · duplicate merge: the id-only scanner, the recomputed preview hash, the one-transaction execute, the redirect, nine movers; 21/21 + movers 5/5 + a05 9/9. Orchestrator made `Mover.personColumns` plural (PD-52) — `movers-registered.spec.ts` was asking for nine columns out of eight tables while asking for one mover per table, and no implementation could satisfy both — and added `MergeConflict` 409 (PD-55), because an unmergeable pair was reaching the operator as a raw constraint failure on the most dangerous write in the module
2026-09-03 01:05 · P1-T10a · opus-5 orchestrator + one implementer lane · 0387b69 · field onboarding, documents, dated disbursement, the badge queue — **and the ObjectStore, which did not exist at all**: phase 0 shipped PD-2 and the `stored_object` table and zero TypeScript. 9/9 + draft-person-guard 6/6 + a07 7/7. Orchestrator landed the DATE type parser the lane proposed and measured (PD-53) and put the adapter back on phase 0's `TAJWAL_OBJECT_ROOT` (PD-57)
2026-09-03 01:05 · P1-T10b · opus-5 orchestrator + one implementer lane · dc409c7 · bulk mobilization: the server-side preview, its hash, a commit that applies exactly that; 15/15 + a06 5/5. Orchestrator added `no_pay_rate` to the invalid-reason set (PD-54) so a row that cannot become a contract is refused in the PREVIEW rather than at commit, and rewrote a06's fourth case, which required something the schema forbids (PD-42, now recorded in gate.md)
2026-09-03 01:05 · P1-T10c · opus-5 orchestrator + one implementer lane · 8a95ad2 · `site_profile.apply`: the `$PROFILE` rewrite, the successor draft, the guardrails still standing in front of it; 11/11. Orchestrator gave it its own permission (PD-56)
2026-09-03 05:25 · P1-T19 · opus-5 (orchestrator did it directly) · 2ba3cb4 · ran `gate.md`. Automated green (api 1,870/62 files, app 511/24, contracts 24/24, matrix 1,090 cells) and all twelve §3 items walked against the running server over a real database, cookies from `POST /auth/login`. Nothing needed a code change — every refusal was the right refusal. Evidence in `gate.md` §6 and STATUS «Phase 1 gate evidence»; phase 1 set to **done**, handoff to phase 2 written
2026-09-03 09:10 · P2-T01 · opus-5 (orchestrator did it directly) · c912110 · migrations 0200/0201 — the twelve rostering tables, the projection materialisation, and the guard that makes `transition_day_override` writable only from inside a flip. The generator model these CHECKs describe was verified against the corpus BEFORE any TypeScript existed: it reproduces all eight Phosphate patterns cell for cell across the 403-day plan, A1 = 168/168/198/192/198/168/168/186/192/204/174/168 and 58/58 boundary Sundays. Eleven PDs (PD-58…PD-68) and six corpus findings that correct `gate.md`. `movers-registered.spec.ts` found the two new person columns within minutes of the migration landing, which is what it is for
2026-09-03 10:12 · P2-T02 · opus-5 (orchestrator did it directly) · e56a049 · rostering contracts (eleven modules), the `RequiredHours`/`RosterHours` brands, `Hours.scale()`, seven domain error codes and twenty-six permissions across all ten roles (260 new matrix cells). The brands nearly became a hole: a branded `Hours` is an INTERSECTION and `isMoneyType` walked unions only, so `a + b` on two of them reported nothing — `lint:money` now walks intersections and refuses a cast into either brand outside the mint file, and `inv-05` proves that exemption is a path rule. The p2 gate fixture (`phosphate-roster-2026.json`, extracted with the venv) rode along in this commit rather than T03's
2026-09-03 11:15 · P2-T03 · opus-5 (orchestrator wrote the fixtures, the module surface, the corpus numbers and the briefs; thirty specs drafted in two reviewed fan-outs) · 1e8ef2d · fixtures + 30 failing specs, 375 cases: 245 red, 130 green, and **every one of the 245 is a 404 on a route nothing serves or a `not implemented yet — P2-Tnn` throw** — no fixture error, no constraint violation, nothing red for a reason other than the missing implementation. Red but COMPILING, which is phase 1's own standard («none of them red because it fails to compile»), so `api/src/operations/rostering/index.ts` ships the module's public surface first: the service interfaces, the `AbsenceSource`/`ApprovalReopenSource`/`PayImpactEvaluator` seams with their honest no-op implementations, and three functions that throw naming the task that owes them. Writing the specs found nine wrong clauses in `gate.md` (recorded in its new §2a), sixteen more plan decisions (PD-72…PD-87), three schema facts that needed migration `0202`, and one harness defect: `pnpm gate:phase <n>` had never filtered — it ran the whole suite while printing a header claiming it ran one directory, and phase 1 never noticed because the whole suite was green

2026-09-03 12:01 · P2-T03b · opus-5 (orchestrator did it directly) · 49becf5 · seven lane Nest modules registered EMPTY in app.module.ts and seven `*.factories.ts` behind barrel re-export lines written once, so five parallel lanes never touch a shared file; each unimplemented factory throws `owedBy(service, task)`. lint:money rejected the projection factory at the rostering root for naming `required_hours` in a comment — INV-2's CI grep catching its own author
2026-09-03 12:01 · P2-T06 · sonnet-5 (Kimi quota) · 6faa0e9 · dated assignment segments; overlap refused by the EXCLUDE and translated, never pre-checked. REVIEW FOUND: a PUT on the segment's own first day shrank it to an empty range and returned a raw 500 — now 409 (PD-90, open question Q-P2-1), with a regression test proved by watching it fail. inv-03 8/8; split 14/17, three reds are T09's `/required-hours`
2026-09-03 12:01 · P2-T05 · sonnet-5 (Kimi quota) · 59903ca · pattern registry, BR-14 identity, dedup finder comparing DAY ROWS not monthly totals. dedup-finder 14/14; b1+b2 48 passed / 13 failed, every failure a T09 `/required-hours` 404
2026-09-03 12:01 · P2-T07 · sonnet-5 (Kimi quota) · f9c2692 · holidays, per-client recognition, archival, special-period windows; `special-period.ts` is a pure function meant to be the one place the face precedence lives. **Corrected by P2-T15's audit: T09's walk does not import it and never did** — the precedence is reimplemented in `0204`/`0207`'s SQL, which declares itself that file's «SQL twin». The two agree branch for branch (re-read line by line at the gate) and nothing would catch them drifting; carried-forward item 22. Money reviewed line by line: `Hours.scale()` for ratios, `fromDecimalHours()` for explicit values, no raw duration arithmetic. 28 passed / 19 failed, all nineteen T09 projection 404s
2026-09-03 12:01 · P2-T08 · sonnet-5 (Kimi quota) · d984868 · declaration import with its preview, mapping, heads/seconds variance with no `priced` field. THE LANE FOUND A CONTRADICTION BETWEEN TWO ORCHESTRATOR SPECS on the sign of `head_gap` and reported it rather than choosing; the gate file wins because its `seconds_gap` constants are provably declared-minus-roster (PD-91). b6 13/13; variance 24 passed / 3 failed, all three T09 `/roster-hours` 404s

2026-09-03 13:05 · P2-T04 · sonnet-5 (Kimi quota) · dd25362 · shift types, cycles, `POST /cycles/{id}/generate`, `POST /patterns/{id}/slices`. The 403-day plan regenerates cell for cell against the customer's own Roster sheet: 3,224 cells, eight crews, A1 = 168/168/198/192/198/168/168/186/192/204/174/168, 58 six-hour Sundays for A1 and B1 and none for A2/B2. THE LANE FOUND A DEFECT IN THE ORCHESTRATOR'S OWN CONTRACT: `boundarySplit()` collapsed the two window edges into one reading, so a handover at a window's END credited the ARRIVING crew — invisible to every check on the sum (`outgoing + incoming = nominal` holds either way) and therefore invisible to all 3,224 corpus cells, because Phosphate's evening handover sits on the window's START where the two readings coincide. PD-69 routes the flip's `split_at_handover` through the same function, so this was the hours-vanish-at-a-flip failure that `transition_day_override` exists to prevent, sitting inside the thing meant to prevent it. Fixed at the root (PD-92), verified by watching the old implementation fail the strengthened test. Migration 0203 adds `cycle_definition.name_en` (PD-93) — declared in the contracts, asserted by 0202's comment, and never a real column, so a POSTed English name was validated and silently discarded. generator-handover-split 10/10, generate-idempotent 10/10, b3 8/8; 51 passed / 7 failed, every failure a T09 projection 404
2026-09-03 13:40 · P2-T04b · sonnet-5 (Kimi quota) · a830e05 (tests) + b521946 · spec §2.1's last pseudocode step, which T04 did not implement and the retroactive path does not cover: `holiday.service.ts` converted pattern days when a HOLIDAY was created, and nothing ran when a PATTERN was generated. A plan generated into a year whose calendar was already populated came out with every day `work`, and no later event repaired it — so `pnpm db:seed` was correct in one of its two possible orders and nothing in the corpus fixture could tell, because PD-66 moves `day_kind` and leaves `seconds` alone. Both mechanisms now exist, which is what makes the seed order SAFE rather than accidentally right. `slices.ts` deliberately untouched: a slice inherits the converted plan, so a holiday becomes a day kind in one place, not two
2026-09-03 14:05 · P2-T09 · sonnet-5 (Kimi quota) · 1207a2e · the walk (spec §2.4) as one set-oriented SQL function, migration 0204: override read FIRST per date, then the covering segment's `pattern_day`, then the special period in force, restricted to `employed_days`. Both faces, both quantities, one pass. **THE CASE BANK WENT GREEN — all nine corpus files, 156/156**, and thirty-five assertions across ten spec files that had been waiting on these two endpoints since wave 1 came green with them. `refreshRosteringProjection(tx, scope)` takes the transaction handle as a PARAMETER and never opens one: that is INV-2's mechanism 2 as the shape of the code rather than a comment about it, and it is what lets phase 5's payroll run refresh inside its own snapshot. TWO DEFECTS FOUND IN THE ORCHESTRATOR'S OWN WORK: two spec files read the response flat where the interface's own signature returns the list envelope (PD-94, the lane implemented the convention and reported the files rather than bending the response); and `adjust_value`'s four decimal places are 0.36 s of an hour — finer than the unit this schema stores durations in — which `Hours.fromDecimalHours` REFUSES and the new SQL silently ROUNDED, so one window could be 23,400 s to the projection and a thrown `RangeError` to every TypeScript caller of the same row (PD-95). The perf fixture had never run at all: `perf-shutdown-456.ts` queried a table it did not need and omitted a NOT-NULL column, so `pnpm perf` died in `beforeAll` and took all three budgets with it. Repaired, and PRD §7.1 is now MEASURED: المطلوب recompute 456 contracts × one month **626 ms** / 2,000; the 403-day plan for eight crews **56 ms** / 3,000; a year of monthly slices **20 ms** / 1,000. Deliberately not implemented: spec §3's `threshold_diverges` warning — `all_or_prorate` and `threshold_hours` exist in no rule kind, template or parameter schema until phase 5, and building it now would need `kernel/rules` to import `operations/rostering`, inverting PRD §2.3
2026-09-03 14:25 · P2-T09b + P2-FIX-01 · sonnet-5 (Kimi quota) · e0751e3 · **two places wanted a DELETE they could not have, and INV-10 produced a better design in both.** T09b: a request that changed what a day demands returned 200 with the stored projection still holding the old number — 0201 had built the queue and five enqueue triggers and nothing drained it. `drainRefreshQueue(tx)` now does, inside the caller's own transaction, so a write that rolls back takes its refresh with it. Then the queue could never be emptied (no DELETE grant on any table, ever): ~11,400 rows nothing could clear, 32,605 ms against a 3,000 ms budget. The lane refused both workarounds — a DELETE grant would widen a control to fit the code, and SECURITY DEFINER is a shape 0108 already rejected — and migration 0205 answers with CONVENTIONS §3's own prescription, `consumed_at` (PD-96). Asked to re-measure after the fix it got 4,151 ms, KEPT its guard, and recorded the new number: a decision made on a measurement taken after the fix. P2-FIX-01: `IdempotencyInterceptor.release()` ran `DELETE FROM idempotency_key` when a handler threw, the delete threw instead, and ITS rejection replaced the handler's — so every domain refusal raised under an `Idempotency-Key` reached the caller as `500 permission denied for table idempotency_key`, since phase 0. It had never run in a test, because a key conflict is raised BEFORE the handler and that is the only error path phase 0's suite covers. Migration 0206, `released` (PD-97); both new cases verified by watching them fail
2026-09-03 14:47 · P2-T10 · sonnet-5 (Kimi quota) · 69a1c59 · the flip: `flip/preview.ts` builds the report, `flip/confirm.ts` lands it, `flip/transition.ts` applies the three transition-day rules, with `pay-impact.ts` and `approval-reopen-source.ts` as deps; one controller handler for `POST /flips?preview=true`, `POST /flips`, `GET /flips` and `GET /flips/{id}`, because the router matches path and verb and never the query string. The transition-rules spec follows PD-81. **This commit did NOT record its gate counts and did not update this file** — the session ended inside it, and the same commit carried a find-and-replace of `Kimi`→`Sonnet 5` across `docs/phases` that broke `ORCHESTRATION.md` §2–§4 into sentences describing nothing. Both are repaired in the P2-DOC-01 commit below; T10's own verification is re-run and recorded there

2026-09-03 15:10 · P2-DOC-01 · opus-5 (orchestrator did it directly) · 91b7cc2 · the find-and-replace in 69a1c59 broke `ORCHESTRATION.md`. §2–§4 were ENTIRELY Kimi-CLI procedure, so replacing the noun produced text that describes nothing — «Sonnet 5 at max effort via the `kimi-delegate` relay», «takes over when Sonnet 5 fails on quota», `brew install kimi-code` filed under «Sonnet 5 unavailable» — and every phase's `tasks.md` line 3, the first sentence a session reads, became «Sonnet 5 at max effort (Sonnet 5 fallback per §3)». It also rewrote the HISTORY: the quota log said Sonnet 5 hit a window Sonnet 5 then took over from, three lines under «Sonnet 5 delivered T05, T07, T08 and T09». §1–§8 rewritten around the owner's re-confirmed decision (PD-98), Kimi preserved verbatim in Appendix A, the log restored byte for byte from e0751e3. The five landed tasks 69a1c59 never recorded are in the log above
2026-09-03 15:20 · P2-FIX-02 · opus-5 (orchestrator did it directly) · acf7aff · P2-T10 landed WITHOUT RUNNING ITS OWN GATE. Six of the tree's nineteen reds were its file and G4's, and they were two different defects. (a) PD-94 again, twice more: `transition-rules.spec.ts` and `g4-single-employee-midmonth-flip.spec.ts` read the projection body FLAT instead of unwrapping the list envelope — missed on 3 Sep because they were still red on a `/required-hours` that returned 404, and the difference between «no route» and «wrong shape» is invisible from a 404. THE HEADLINE CASE OF THE PHASE GATE — «the transition day's outgoing hours appear in المطلوب» — was failing with the implementation entirely correct. (b) A real one, migration 0207: 0204 hard-coded `breakdown[].boundary_split` FALSE on the override path, so the one day in a man's month that IS two crews' halves reached R-4 and R-7 as an ordinary whole day. المطلوب was never wrong; what was lost is the ability to SAY WHY the day is twelve hours. The rule NAME cannot be the test — `split_at_handover` gives 21,600 + 21,600 inside the window and 0 + 43,200 at its edge — so it reads the two halves the flip stored (PD-99). Found by the positive control whose own comment predicted it: «a `boundary_split` hard-coded false would pass there and fail here»
2026-09-03 15:25 · P2-T11a + P2-T11b · opus-5 (orchestrator did it directly) · 65dc31b + bf41243 · the seed's shared surface, written before the fan-out (ORCHESTRATION §2.3). `RowIdSource` (PD-100): spec §6 makes the seed run the REAL generator and the REAL flip service, both of which mint `ulid()`, while `seed-idempotent`'s third case truncates the database and demands every id back — and a seed-side idempotency key cannot work, because `truncateAll()` empties `idempotency_key` too. Threaded through three write paths, optional at each, defaulting to ULIDs. Then `api/db/seed/p2/`: `keys.ts`, `index.ts` in its dependency order, six loader files one lane each. THE STUBS ARE NO-OPS THAT SAY SO ON STDERR, NOT THROWS — the first attempt threw, and `seedAll()` is what phases 0 and 1's own seed gates call, so 28 tests in three finished files went red for a task that had not started
2026-09-03 15:55 · P2-T11-1 · sonnet-5 · c6c2e06 · shift types, cycles, the eight yearly plans through the GENERATOR and A1's twelve slices through the slicer, the authored and personal patterns, the A3≡A1 pair. **`seed-phosphate-plan-matches-fixture.spec.ts` 7/7** — 3,224 cells against the customer's own Roster sheet. The fix was one character of data and it was invisible twice over: `SH-D12`'s `handover: '06:00'` sits on the window's own start, so the boundary day never splits and A1's year reads 168·168·204·192·204 — every month plausible, every month wrong; and `@tajwal/seed-data` reaches the api through its BUILT `dist/`, so the correction changed nothing until `pnpm -C packages/seed-data build`. The lane died on a 529 before its verification loop, so the orchestrator ran it. TWO THINGS THE LANE REFUSED TO INVENT and both are real gaps: GAS1/GAS2 and Golden S1/S2 need a GAS-scoped 12 h shift and a 16 h shift that `SHIFT_TYPES` does not carry, and BR-20's «declared 12-hour day» has no column on `cycle_definition`. PD-101 is the orchestrator's: spec §6 wants the seeded flip dated 2026-06-16 THROUGH THE FLIP SERVICE and PD-79 refuses a backdated flip, both asserted by different gate specs — `assertForwardOnly` now takes an optional DATE (not a clock), because the seed is reconstructing a decision rather than making one
2026-09-03 16:10 · P2-T12…T14 (tests, red) · opus-5 (orchestrator; a 26-agent workflow drafted and adversarially critiqued the thirteen files) · ed9210a · `app/test/pages/{a08,r01…r11}.spec.tsx` + `app/test/r07-has-no-mutations.spec.ts`. **209 red across 13 files, 0 import or syntax errors, the 24 pre-existing app files still green at 517 passing.** The critics killed four real defects the authors had shipped — a helper counting `DataTable`'s own totals row as a holiday, so three golden counts were reachable only by deleting the INV-9 footer from an approved screen; a fallback detector listing names A-8 renders only in a `title=` attribute, so it returned zero against the exact screen it exists to catch; a `toMatch` whose second alternative was guaranteed by a control the same test demanded three lines earlier; and a switch-presser that clicked the `Toggle`'s outer span AND its knob, toggling it on and straight back off. **TEN OF THE TWELVE PHASE-2 SCREENS WERE GATED ON A PERMISSION THAT EXISTS NOWHERE** — phase 0's carried-forward item 3 coming due, found independently by six different spec authors, none of whom could fix it from a test file. `can()` fails closed, so each of those screens was hidden from EVERYBODY including the roles the matrix grants it to, and the failure was indistinguishable from a deliberate decision. All twelve corrected; `api/test/authz/screen-permissions.spec.ts` now fails in BOTH directions — on a landed phase's wrong code, and on a later phase landing its permissions without correcting its screens — verified by reverting R-7 and watching three of its four cases name the screen. The other ~30 findings are in «What writing the thirteen screen specs found»
2026-09-03 17:05 · P2-T11-2 · sonnet-5 · 14baddd · the 2026 holiday calendar one row per DAY with its 83 recognition rows, the five special-period windows, one open-ended segment per contract (297) and eleven second segments created THROUGH THE FLIP SERVICE with their eleven `transition_day_override` rows, and the Cementra declaration. **Since verified together and clean: 93 files, 2,512 tests, 0 failures.** (The red runs during this task were two vitest invocations racing on one database — see «One test database, one vitest at a time».) The lane worked out from first principles which of the eight crews can produce a genuine 6+6 split on 2026-06-16 (`daysBetween('2026-01-04','2026-06-16') = 163`; B1 at `156 mod 14 = 2` and B3 at `142 mod 28 = 2` are the only two working a MORNING shift that day) and gave the resting crews an explicit `enforced_rest` override, because `split_at_handover` reads `pattern_day` and would throw on a rest day. It also reported that the ~30 % is of JPMC's own population, not the estate: no other site's authored pattern spans 2026-06-16 at all. ORCHESTRATOR FOUND AND FIXED (PD-102): the first version of `drainAssignmentRefreshBacklog` computed a «meaningful» slice and marked the rest consumed, and it was measured before being replaced — **7,705 queue rows pending, 0 consumed, 22 projection rows**. The marking never took effect, so the backlog grew by the whole population every seed: P2-T09b's 32,605 ms failure returning by another door. `projections/read.ts` calls `refreshProjection` BEFORE it selects — every read refreshes — so the seed has no obligation to warm the cache at all. Now it marks the queue consumed and computes nothing: **2.0 s fresh, 1.2 s repeat, queue pending 0**. Also stripped the lane's leftover `console.time` instrumentation

2026-09-03 19:40 · P2-T12a · opus-5 (orchestrator did it directly) · e2ca6f3 · `app/src/api/rostering.ts` — the wave's shared data layer written BEFORE the fan-out (ORCHESTRATION §2.3), so three wiring lanes never touch one file: 45 hooks over the twenty-six phase-2 routes, the list envelope unwrapped once, and `TransitionDayRule` re-exported so a page never reaches past this module into `@tajwal/contracts`
2026-09-03 20:15 · P2-T12 · P2-T13 · P2-T14 · opus-5 orchestrator + three implementer lanes · 67854ad · **A-8 and R-1…R-11 read live data. app: 37 files, 726 tests, 0 failures; `render.test.tsx` 81/81.** Not one of the twelve still imports `packages/seed-data` or `app/src/data`, and every fabricated stand-in went with them — the `i % 3` version histories, R-1's invented «consumed by» card, R-3's fake merge counts, R-8's `HOUR_RATE`-priced gap — each removal named and required by its own spec's header. **THE REVIEWERS EARNED THEIR PASS TWICE.** Two dead controls: A-8's «أرشفة» and R-1's «سحب من الخدمة» each called their mutation and surfaced no error anywhere on the page, which is the failure this project has now produced eight times. And **a no-op typecheck in the orchestrator's own brief**: all three lanes were told to verify with `tsc -p tsconfig.json --noEmit`, and `app/tsconfig.json` carries `"files": []` with three project references, so that command compiles NOTHING and exits 0 on any input. `tsc -b` — what `pnpm typecheck` actually runs — found five errors the lanes could not see. **P2-FIX-04**: four specs were waiting on the wrong signal and all four looked like page defects — `r04.spec.tsx` was 2/13 because `openA1()` waited for the REQUEST to have been sent, which the `fetch` stub records before its promise settles; `r09.spec.tsx` put a `waitFor` around an ABSENCE, which is satisfied on the first tick while the table still reads «جارٍ التحميل…». T13's reviewer settled it the only way that settles it: patched a THROWAWAY copy, watched nine of eleven failures turn green, deleted the copy
2026-09-03 22:25 · P2-FIX-05 · sonnet-5 · 7f88119 · **`pnpm gate` was green once and red three times in the next four runs, and the gate found it by being run five times instead of once.** `app/test/pages/e06.spec.tsx` — a phase-1 file — was flaky under the full 37-file parallel run and green 5/5 alone, so nothing had ever seen it: `waitForAccountRequest()` waits for a request the `fetch` stub records BEFORE its promise settles, and `flush()` then awaited exactly two microtasks. Under load that captured a still-loading DOM, and «loading» and «empty» came out as the same render. **This is P2-FIX-04's own lesson, five weeks old, in a file it never reached.** Fixed at the three helpers — each now waits on the one string only its own settled state renders — with no assertion weakened and no timeout raised. Ten consecutive full-suite runs green for the lane, three more for the orchestrator. The lane's survey found the same shape in `e02` (×2) and `e03`, where every downstream assertion is NEGATIVE, so those pass vacuously rather than flaking — the reason repeated runs caught only this one
2026-09-03 22:50 · P2-FIX-06 · sonnet-5 (orchestrator wrote the failing spec) · 73088e4 · **the guard for a defect that could not fail today.** `RefreshScope.absenceReductionSeconds` is `Record<employment_contract_id, seconds>` with no period in the key, while `periods` may hold several and 0207's walk subtracts that one number from every (period, face) row it emits — so a two-period refresh carrying June's absence takes June's hours off July as well. Every landed assertion passes whichever way the key is shaped, because `NoAbsences` returns zero for everyone; it becomes real the day phase 3 supplies a source that returns a number, and lands in phase 5's pay. **Found by asking the gate audit's critic what would be wrong in a way no landed assertion could see** — the same shape as PD-92 and PD-99, both of which were right in aggregate and wrong in every part. Ships as a REFUSAL (`RefreshScopeInvalid`, PD-103), not as the re-key: the per-(contract, period) key belongs to phase 3, and what phase 2 owes is that phase 3 meets an error rather than a wrong number. Keyed on non-**zero**, not non-**empty** — `read.ts` sends an all-zero map on every interactive read — with two spec cases whose only job is to catch that mistake. The lane surveyed every caller: none passes a non-zero multi-period scope today, and it reported one more the brief had not asked about — `drainRefreshQueue` hands the full cross-product of contracts × periods to one refresh rather than pairing them, which is where the same defect resurfaces the day phase 3 wires the drain path
2026-09-03 23:10 · P2-T15 · opus-5 (orchestrator did it directly; an 8-lane adversarially-verified audit alongside) · 73088e4 (the tree the gate ran against; this record is the commit that follows it) · ran `gate.md`. **Automated green** — `pnpm gate` exit 0 (api 95 files/2,522 tests, app 37/726, contracts 41), `pnpm gate:phase 2` 16/174, and the three performance budgets re-measured on a clean database: **673 ms / 59 ms / 21 ms** against 2,000 / 3,000 / 1,000. **All eleven §3 items walked against a real server over a real database** — and three of them ask for something the running system does not produce, which is now `gate.md` §3a, the manual checklist finally getting the treatment §2a gave the automated table (PD-104). PRD-INV-22 measured on live data: المطلوب and `roster_hours` differ by EXACTLY the PH days' seconds, 30.0 h over three days in March and 72.0 h over six in May. The audit raised 12 findings and an adversarial verifier refuted 6; the six that survived are carried-forward items 22–29, and the critic's own two are 21 and 30. Two defects found by the gate itself and fixed before it closed: P2-FIX-05 and P2-FIX-06 above. Evidence in `gate.md` §6 and *Phase 2 gate evidence*; phase 2 set to **done**, handoff to phase 3 written

2026-09-04 08:20 · P3-T00a · opus-5 (orchestrator did it directly) · 38a6eea · migration 0298: `rostering_projection_refresh_queue` grows a CONSUMER dimension and drops `consumed_at`, whose values are carried forward under `rostering_projection`. Phase 2's handoff left this choice here and named the alternative (phase 3 grows its own five enqueue triggers, and five more `months_in_range` expansions to keep in step forever). `drainRefreshQueue(tx)` keeps its signature and its eight call sites — `impact()` said HIGH, 8 direct callers across 4 modules, and the shape that keeps them all compiling AND correct is the one where the semantics change inside and the signature does not — and is now written in terms of two exported halves the attendance module drains with. Two things the tests found: the seed must mark the backlog consumed for EVERY registered consumer (marking one leaves the whole backlog outstanding for the other and reintroduces the unbounded growth one consumer over), and `rostering_refresh_consumer` joins `legal_entity` in `setup.ts`'s PRESERVED set because its rows come from the migration. PD-117
2026-09-04 08:35 · P3-T00b · opus-5 (orchestrator did it directly) · eb9d36e · migration 0299: `rostering_day()` is `rostering_projection_walk()` with its own `breakdown` expanded — **no branch to drift**, which is how the «fourth implementation of the override-first precedence» phase 2's handoff warned about is avoided outright rather than tested for. `rostering_out_of_roster()` and `rostering_suggested_seconds()` on top of it; the suggestion is NULL on rest and on a public holiday, so «no suggestion» and «suggested zero» stay different answers. The conformance case asserts every field of every day against `/required-hours`' own breakdown — the check carried-forward item 22 reports as missing between the OTHER two implementations of the same precedence. PD-118
2026-09-04 08:50 · P3-T00c · opus-5 (orchestrator did it directly) · c95695d · migration 0297 re-keys the walk's absence-reduction lookup to `<contract>:<period>` — carried-forward item 21, and phase 2's own instruction that phase 3 owns it. The function is replaced whole for 0207's stated reason and its body is 0207's byte for byte with ONE expression changed. `RefreshScopeInvalid` survives with a NEW meaning: the old failure is unrepresentable, and the new one is a hand-built key the SQL cannot find — `->>` on an absent key is NULL, `COALESCE` makes it zero, and the reduction vanishes with no error anywhere. The invariant file gains the case the re-key exists for: one scope, two periods, two DIFFERENT non-zero reductions, each landing on its own month, which the old shape could not even express
2026-09-04 09:15 · P3-FIX-01 · opus-5 (orchestrator did it directly) · 31f28d1 · **INV-10's append-only half was bypassable on all three append-only tables and had been since phase 0.** `UPDATE audit_event` is refused; `UPDATE audit_event_2026_07` was ALLOWED — Postgres checks privileges on the table a statement NAMES, and a partition is a table whose ACL comes from 0002's default privileges. `inv-10.spec.ts` could not see it: it reads `businessTables()`, whose query excludes partitions deliberately, and the one place that exclusion is wrong is the one place the privilege lives. Migration 0306 REPLAYS the parent's own ACL — table grants and column grants — so `punch_event`'s six-column UPDATE reaches its partitions as six columns and `audit_event`'s nothing reaches them as nothing. Reading the parent's ACL rather than `current_setting('tajwal.app_role')` is the second bug it nearly shipped: that setting exists only in the migration runner's session, so the maintenance job would have raised «unrecognized configuration parameter» on the first of a month. `inv-10-partitions.spec.ts`, 7 cases, demonstrated before it was fixed
2026-09-04 09:00 · P3-T01 · opus-5 (orchestrator did it directly) · 1a326d6 · the corpus fixtures, the new FILO verification unit (`verification-scripts/08-filo/`, exit 0, six-of-six sabotage cases through byte surgery on the BIFF string table — there is no XML and openpyxl cannot open the file), and **three of `gate.md` §2's numbers corrected**: 49 duplicates → 48, 172 unpaired → 148, 260 midnight crossings → 263. All three come from `analysis/scripts/biotime_analysis.py`, whose header regex requires `Position: [` while row 140 writes `Position: Position[1]` — employee **[13]** — so his 43 punches were appended to [12]'s stream and two men's shifts interleaved. 148 is the audited unit's own 12 + 56 + 80. The export has **37** employees, not 36. The sabotage test found a defect in the unit before it found one in the file. PD-105, PD-119
2026-09-04 09:45 · P3-T02 · opus-5 (orchestrator wrote the schema, the enums and the barrel; a 14-agent workflow drafted and adversarially reviewed the eight contract modules) · 8839538 · migrations 0300–0305 (fourteen tables) and `packages/contracts/src/attendance/` (eight modules, ~2,600 lines). **The critics came back with more defects in the DDL than in the contracts**, and twelve are fixed here — `POST /punches/pair` was impossible under the CHECK (`manual` is PD-12's from-to entry and has no events; `manual_pair` is now its own value); accepting an out-of-roster day made the roster refresh RAISE and kill a statement-level batch; `payable_seconds` in the version bump would have turned every offline tablet's queue into `sync_conflict` on the first rounding-rule activation; `crosses_midnight` read the session zone (UTC) so every 00:00–03:00 Amman ending was mis-flagged — Postgres refused the generated column for exactly that reason; `checksum NOT NULL UNIQUE` would have CRASHED the second pull of a quiet device. **And all four rule templates were too narrow to express this phase's own rules**: `rounding` had one granularity so C7's «the customer must choose» had nothing to choose; `grace_policy` was missing `discretion_ceiling_hours`, so §4's 422 had no threshold behind it. `movers-registered.spec.ts` and the new `person_identifier → device` foreign key both bit within minutes, which is what they are for. `pnpm gate` green: contracts 41, api **99 files / 2,567 tests**, app 37/726

2026-09-04 10:30 · P3-FIX-02 · opus-5 (orchestrator did it directly) · 50a8d52 · **six of the eight sites had NO ROSTER in آب 2026** — the month `CURRENT_PERIOD` names and T-1 opens on. The non-Phosphate authored patterns were January-only slices under open-ended assignments, so `rostering_day()` answered NULL for 208 of 286 contracts and every attendance record captured on those sites came out `out_of_roster = true` — correctly, which is exactly what made it invisible. Extended to the year and moved to `date_range` (PD-124); `period_start` does not move, because `authoredPatternId()` derives the id from it. The generated month went from 96 contracts / 1,554 records to **251 / 6,067**. Phase 2's own suite stayed green. Carried-forward 40, closed
2026-09-04 11:20 · P3-T04 · opus-5 orchestrator + four implementer lanes, four Opus critics · 50a8d52 · the four templates final, the five rule sets seeded, and `api/db/seed/p3/` — the estate and its alerts, the 28-pair travel matrix computed from coordinates this task also had to seed (PD-123), T-5's import history, one generated month, 162 queue items resolving their SLA from the real rule, and eight authorisations with their documents. Two new gate specs. **Every one of the four lanes was found by its critic to contradict a migration, a sibling loader or the corpus**, and two were blockers the drafter could not see about itself — `payable_seconds` written without the ACTIVE rounding rule by the transaction that had just declared itself the payable layer, and 42 queue items naming punch rows that do not exist because the queue re-derived ids from an offset-form timestamp while `month.ts` used the UTC form. PD-120..PD-126

2026-09-04 15:15 · P3-T04 (landed) · opus-5 (orchestrator) · 50a8d52 · **the work above was written by the previous session and never committed.** This session's preflight found it uncommitted in the working tree — ~4,100 new lines across nine `api/db/seed/p3/*.ts` and two gate specs, plus 675 lines of diff. Re-verified before landing: `pnpm db:reset && pnpm db:seed` clean and idempotent, `detect_changes()` low risk / 0 affected processes, and `pnpm gate` green on this exact tree (contracts 41, api **101 files / 2,589 tests**, app 37/726). One out-of-brief change was reverted rather than landed — an analysis lane had re-run the FILO verification unit, rewriting its committed report's header path

2026-09-04 19:45 · P3-T03a · opus-5 orchestrator (the rulings, the permission matrix, every fix) + eight implementer lanes and eight Opus reviewers across three workflows · 71e4da3 · **T03 was blocked on rulings its own plan documents contradicted each other on, so T03 is split: T03a is the shared surface, T03b writes the 62 specs.** The 44-finding contradiction ledger was re-verified against the tree by nine lanes and adversarially critiqued by nine more — 18 agents, ~1,070 tool calls, zero writes. **Not one finding was overturned: 13 upheld, 31 amended in detail — but NINE of the ledger's own recommended resolutions did not survive verification.** Landed: PD-128…PD-164 (37 rulings), nineteen new `gate.md` §2a rows and a new §3a, `spec.md` §2.6's pseudocode rewritten, `tasks.md` gaining a T03a/T03b split and six re-assignments, the contracts corrections, the corpus regenerated through `extract.py`, nineteen fixture helpers across `p0/p1/p2/p3/corpus`, the module surface (barrel + 9 factories + 6 empty modules), and the thirteen attendance permission codes with their 130 matrix rows. Gate green **twice consecutively**: contracts 41, api **101 files / 2,723 tests**, app 37/726
2026-09-06 06:30 · P3-T03b · sonnet-5 (62 writing lanes) + opus-5 (62 adversarial critics, 47 rework lanes) · `cde5536`…`d30650a`, twelve commits · **the 62 failing specs — 32,656 lines, 366 tests: 239 red and 127 green, zero fixture errors.** Twelve waves, three lanes at a time, each file written by a Sonnet lane on its own test database (`tajwal_test_l1`…`l6` — the «one vitest at a time» rule is why), re-run and read back against PD-128…PD-164 by an Opus critic, and reworked from the critic's evidence. **47 of 62 files needed rework and the critics paid for themselves many times over**; the recurring defect was never a wrong answer but an unfalsifiable one — an assertion that could not fail. The last wave was finished from a second session (`d30650a`) after this one's workflow hit a retry storm; see the handoff

## Phase 8 gate — P8-T18 (29 Sep 2026) — GREEN at `b61c23a1`

Gate §5 evidence. Every figure is from synthetic fixtures (no client data yet — gate §6).

- **Automated:** see the phase row (closing run from an empty DB on `ea7a5cb0`, the two reds fixed and re-run in
  `b61c23a1`; `gate:phase 8` 43 files / 102 tests).
- **EOS (§2 row 2 as amended by A-15/R-4):** `3602.1355` non-enrolled, `1362.7926` enrolled, both from
  `EosService.accrual` and the written hand calculation; the template parameters assert `unconfirmed = true` (DD-6).
- **Reconciliation, manual step 7** (r3, isolated `tajwal_qa_p8gate`, batch `01M3PWHJCY5J3XXQ1V3AJT8J6G`): all ten keys
  `match` before the edit; A-15 re-key of plan `SYN-E09-0200-A15` (posted instalment 100.0000 → 110.0000, next
  scheduled 100.0000 → 90.0000, total unchanged) → `advances_outstanding_total` 766.6667 / 756.6667 `mismatch −10.0000`
  and `advances_withheld_total` 433.3333 / 443.3333 `mismatch 10.0000`; both explained (`MIG-CONTROL-EXPLAINED`); the
  other eight `match`; post → `posted_plan_count = 5`, «مقفل», `live_value = system_value` on every key; E-6 for the
  `=1000/3` person: advance 666.6667, held suspense 568.3300.
- **Bidi baselines (unchanged since their wave-3 approval):** `statement.png` `abb2c1b7…`, `reconciliation.png`
  `ebb142d0…`; both PDFs of the walk embed only IBM Plex Sans Arabic + JetBrains Mono subsets.
- **`awaiting_customer_layout`:** `payslip_statement`, `monthly_statement` (each delivered layout becomes a
  `P8-TPL-nn` task). `unreviewed`: `coverage_commitment`, `profitability`, `roster_variance`, `special_period_gap`.
- **Owner question:** the app shell shows screen codes (RP-1, E-9, …) in the sidebar and header (T18-W-10) — app-wide,
  not a phase-8 decision.
- **tajwal_dev state:** migrated to 0853 and re-seeded (the seed now survives an owner-forked system rule set and
  owner-added rows — it touches only rows it created); it holds the walk's synthetic posted E-9 batch
  `01M3NZ261GGNXZCEGQPJ21RKRC`, the 40-row migrated override register and a weekly RP-2 schedule.

## Phase 6 gate — P6-T16 (19 Sep 2026) — GREEN at `e8a09b2`

**The record (gate.md §5).** api full suite on a fresh clone (`tajwal_test_p6final`, `TEMPLATE tajwal_test_p3final`, corpus specs included): **413 files / 413 passed — 5,955 passed / 0 failed / 1 expected fail / 1 skipped / 2 todo** (11:45–12:54, 69 min). `pnpm gate:phase 6`: **20 files / 113**. app **90 / 1,111**; contracts 162; typecheck, lint (pre-existing warnings only), lint:money clean. Group M, per file (**authored**): M1 12/12 · M2 6/6 · M3 5/5 · M4 8/8 · M5 647/647 · M6 3/3 · M7 3/3 · M8 6/6 · M9 5/5 · M10 6/6 · M11 12/12 · M12 6/6 · inv-14-portal 4/4 (723 / 723, one run on the orchestrator clone); the matrix suite at portal scope (M5) **647** rows. §4: approve-all-except-flagged **1,503 ms** for **14,111 approved / 25 excluded** of 14,136 in one transaction, one action each (10 s); the client daily sheet **34 ms** for 456 rows (1.5 s); the escalation sweep **603 ms** for 9,424 escalations, idempotent on a second pass (30 s). Nothing skipped as «blocked on phase 5» — phase 5 landed first, so M8 and M12's slip half ran. `docs/ops/pentest-scope.md` is the pen-test scope (T15). Commit of the run: `e8a09b2`.

**The walk (gate.md §3, ten items, Playwright against `node api/dist/src/main.js` + the built app; `tajwal_dev` reset and seeded through p6, backup `tajwal_dev_p6walk_backup`).** 10 / 10 pass — but the green suite had missed six defects and the walk found every one of them; each got a red-first witness, a kill and a ruling (the handoff's §2 has the item-by-item table with what each screen actually showed):

| Item | Found | Fix |
|---|---|---|
| 1 | N-1 missing from the rep's sidebar (a staff code); the guard's 403s unaudited | `alsoPermission` + every `PermissionDenied` audited (PD-474, `705dc42`) |
| 2 | the client's sheet synthesised pending items for records not yet at the client; the client-station batch approved nothing | `client_approval: null` («لم يصل بعد»), `pending_count`, the batch at a CLIENT station approves the pending/reopened items (**P6-FIX-02** `1b2eadf`) |
| 3 | the reject modal offered «اختر السبب…» alone — no `workflow` reason codes existed; then the rep could not LOAD them (`audit.reason_code.read` is staff-only); spec §2.2 named HR's adjustment while the matrix denies `hr` the code | RC-W1…W4 seeded, `reject()` resolves the code in the caller's entity + `requires_note` (**P6-FIX-04** `ccade57`, PD-478); the route also opens on `portals.client.act`, narrowed to the active workflow codes (**P6-FIX-06** `e8a09b2`, PD-481); the resolution is the department's adjustment right (PD-480, spec corrected) |
| 5 | **no production path submitted a record into a chain** — only the seed and the specs called `submit()` | the daily-sheet SIGN submits through `sync`'s `dailySheetSignedHooks`; `POST /approvals/submit` for the creator; `submit` returns `{submitted, skipped}` and never throws for a business reason (**P6-FIX-03** `ce6df15`, PD-477) |
| 7 | P-11 showed the matrix's day 5 beside an entity policy of 3; two lists were bare arrays | the governing policy read (`184b0d2`); `{rows, total_row_count}` (`9e7b2a4`) |
| 8 | a suspended rep with the right password was told «wrong password» | 403 `AccountSuspended` with the lapse message (PD-475, `3781e45`) |
| 9 | the open sidebar squeezed S-1 to 90 px at 375 px; 40 px tabs, two cut off; no way to last month's slip | the rail under 768 px, 44 px `Segmented` that wraps, a month stepper (PD-476, `4d6ebb6`) |
| 10 | **the bell never rose: `GET /api/events` had answered 403 since P4-T10** (`EventsController.stream` declared no permission; every spec called `controller.stream()` directly) | `@SelfService` with an over-HTTP witness and a static scan of 342 handlers pinning the undeclared list at [] (**P6-FIX-05** `d909984`, PD-479) |

Three older gates drifted with phase 6's own facts and were re-pinned (`c670f14`): gates/p0/seed-idempotent counts PD-454's ten roles and the rep's four `portals.*` codes; gates/p0/field-visibility's prototype exemption is empty (S-1 is wired); gates/p1/wired-routes-exist read the client sheet hook's `sheets/${kind}` as a parameter — the hook names the two paths literally. One fixture ruling: M1's five reason codes «required a note» by the p0 fixture's default while every M1 reject sends `note: null` — the fixture states `requiresNote: false`; the assertion is about the station step.

**Observations, not defects.** A lapsed rep (link past due, account row `active`) still receives `client_approval_pending` rows — the router filters on account status only; unread noise until re-verification, nothing leaks. A client item opened while its station was dual keeps showing «0 من 2» after the station is made single. A second reject of the same record within the 72 h dedupe TTL raises no second notification (PD-456 working as designed). `reason_code`'s list and `ChainService.list` filter by query, never by `legal_entity_id` (CONVENTIONS §4's known gap, carried). The phase-4 A-12 progress stream was never reachable in a browser before FIX-05.

**Model policy that closed the phase.** Sonnet 5 via the Agent tool wrote every line (sixteen tasks, the red wave, six fixes); the orchestrator (Opus 5) ruled from the docs (PD-449…PD-481), wrote every brief, reviewed every diff, killed every fix, walked the gate in a browser and committed. Lanes interrupted by the Sonnet session limit (twice) were resumed from their trees with `SendMessage`. The lesson for phase 7 is the P5 lesson again in a new shape: **the suite was green and the product did not work** — records never entered a chain, the bell never connected — because every spec called the service and none walked the route. Budget the browser walk from the first wave.

## Phase 6 wave 0 (18 Sep 2026) — opened; what the phase builds on, and the model policy

**Preflight (ORCHESTRATION §6).** `pnpm install` clean, `pnpm db:migrate` applied 0519 to `tajwal_dev`; the phase-5 gate's automated table re-run as the full api suite on a fresh clone (`tajwal_test_p6gate`, 21:14–22:04, 50 min, base `0020b37`): **379 files / 379 passed — 4,449 passed / 0 failed / 1 expected fail / 1 skipped / 2 todo** — the phase-5 handoff's table reproduced (its 4,438 / 1 a09 became 4,449 / 0 with P3-FIX-11 and the P3 debt tasks; the corpus reports are written by that run, (d) = 0 unchanged); app 80 / 1,043 (with P5-FIX-27); the test-DB estate kept pruned (8 databases at start, one clone per lane, dropped at the end — PD-447's lesson). DD decisions: phase 6 consumes DD-11 (Arabic UI, i18n keys, no second locale — shipped as is) and PD-3/PD-16; DD-3…DD-7, DD-14, DD-15 stay `unconfirmed` in phase 5's seed and phase 6 reads phase 5's output as it is.

**The inventory that re-scoped the plan (PD-450).** `tasks.md` and `spec.md` were written on the premise that phase 1 left `delegation` and `external_user_link` as tables without behaviour and that nothing escalated or closed. At `0020b37` phase 1 ships invite/accept/reverify/lapse/offboard/cascade with 30+ gate cases and daily jobs, and delegation CRUD; phase 3 ships queue-kind escalation hourly; phase 5 ships propose/approve/reopen with the segregation CHECK and `collectBlockers()`. Phase 6 adds on top: the chain engine, the parallel client gate, bulk approval, delegation RESOLUTION in the guard, the notifications every landed producer lacks, station SLAs and client aging, `close_policy`, the portals, the screens. PD-451…PD-461 fix the names, the four statuses, `payroll_eligible`'s wiring (Q-P6-1), the roles and portal codes, the notification partition + dedupe side table, the actor-independent flag view, the reused error codes, the denied-read audit shape, the override-blocker route, `ChainOverlap`.

**Model policy.** Sonnet 5 via the Agent tool (`model: "sonnet"`) writes every line of code — migrations, contracts, the matrix rows, the shared surface, the red specs, the implementations; the orchestrator (Opus 5) rules from the docs, writes every brief with the §7 template, reviews every diff line by line, kills every fix, runs every gate and commits. One DB clone per lane (`CREATE DATABASE tajwal_test_p6<lane> TEMPLATE tajwal_test_p3final`); briefs say `pnpm -C api exec vitest run <spec>` and never `pnpm gate`; ≤ 3 lanes at a time.

## Phase 5 — the §8.2 residual, answered from the docs (18 Sep 2026) — GREEN at `03e5905`

**Where it starts.** The gate run (`a62902a`) recorded AMBER: every automated and manual line green, the §8.2 line RED by its own rule — 95 (d) cells over seven units, each carrying an owner question in `docs/handoffs/2026-09-18-p5-gate.md` §1. This session takes the questions to the DOCS instead of the owner (the user's instruction: decisions come from `docs/` and `docs/files-sent-from-them/`), and every one of them had an answer already written: **PD-427…PD-434** (DECISIONS.md, *the §8.2 residual*).

| Question (handoff §1) | Answer in the docs | Ruling |
|---|---|---|
| Phosphate: shifts rest at 1.25 vs «statutory 1.5»? | `requirements.md:180` «Rest-day work 1.50 monthly · **1.25 shifts**»; `PRD.md:1052` `rest_day_multiplier` «per attendance type in each site profile» | PD-428 — GAS and Phosphate profiles configure 1.25 on the شفتات cohort (GAS's AY rows were silently carrying a 1.5 too) |
| Phosphate: may row 10 extend past GAS? | BR-3 (`requirements.md:293`) rules the ÷248 premium denominator an Excel accident wherever it appears; `:184` states it as the shifts rule generally | PD-429 — row 10 carries `units[]` = gas + phosphate; one generic derivation |
| Golden/maint/cementra-main: which manual cell is the residual? | every residual is ONE hand-typed cell the harness declined to reproduce (BM old advance, BK/BN manual SS/penalty, BE/BD فروقات, BI40 hand gross); BR-16 (`requirements.md:319`) and the gate's own bucket (a) say such a cell IS a reasoned override | PD-430 — يدوية money cells → `payslip_line_new`; shared-type columns diffed as one Σ row (closes 07/cementra's `BL` dead-VLOOKUP cell too); exceptions may name `line_type` (فروقات by sign); a hand row is seeded and its day cells are the attendance input |
| Shutdown / golden hand-written rows | `analysis/verification-analysis.md:325` (r14 reordered in DATA; r457 hand-typed), `requirements.md:614` L6 حسن «fully manual payment row»; the owner's manual-migration decision (`left-questions.md` §4) | PD-430 (4) |
| Phosphate مجدي −59.62 | `spec.md:539` G4/INV-7 names this exact number as the defect the engine must not reproduce | PD-431 — extractor-emitted accepted difference; the no-slip guard yields to it |
| Tadamon BB 210 vs the single 260 threshold | the file's `AV = IF(AK ≥ AL, …)` uses the pattern's own AL; spec §3.2.3's dry-run check exists because threshold = المطلوب | PD-432 — **P5-FIX-20** `threshold_source = pattern` |
| Golden يوسف both-type leave | PD-412's owed schema change | PD-433 — **P5-FIX-21** `payslip_line.leave_type_id` |
| Golden 3 × −0.01 net | PD-416's budget excluded the exact cent the 4-dp cuts produce at a cent boundary | PD-434 |

**Found on the way, not in the handoff:** bucket (b) was TAGGED, never verified — any difference on a line type an expected-delta row names became (b) (`bucketFor`, harness.ts ~l.1810). GAS's `لؤي AY` read (b) at +18.71 where row 10 derives +12.67 (the 1.5-vs-1.25 multiplier above), and tadamon's `عودة BI −91.67` read «row 5 — annual leave» while it is the basic shortfall. **PD-427**: (b) is verified to the derived per-person figure within the INV-6 budget, else (d) with a «claimed row N» note. Expect the verification to surface rows the tag hid; each is ruled, not absorbed.

**What the verification surfaced (PD-427's first pass, lanes A/A2, 09:20–09:35).** Four findings the tag-only (b) had hidden — none in the handoff, all ruled from the docs (PD-435…PD-438):

| Unit | What the tag hid | Cause | Ruling |
|---|---|---|---|
| 05/shutdown | **363 `basic` rows, one 12-h day short each** (tagged «row 9» — r418's hand rate — at the committed gate; the handoff called them «row 7 coverage») | the harness clipped each cycle half's contract at the half's INCLUSIVE last day while `effective_to` is PD-39's first-not-live day (`0103:183` `[)`; `contract.service.ts:554`) → 30 Apr / 17 May `unassigned` → `flat_cycle` prices `basicSeconds` only and the day vanished | PD-436 → **P5-FIX-22** (the run's five inclusive `effective_to` reads) + the harness clip; PD-437 → **P5-FIX-23** (`flat_cycle` prices every worked second, BR-20's «no premiums» ≠ unpaid hours) |
| 07/jpmc-shadeeh | the seven monthly rows' OT (row 1, +385.5 h) was never produced: the ledger's `محذوفة AN29 (file 0, rule_value 78)` was APPLIED as an override to zero on the run's 78 h | PD-414 ruling 1 applied every ledger class on the produced line; a deletion is the file's defect, not a hand-typed decision | PD-435 — `محذوفة` never overridden; (c) «deleted formula» after (b); row 1 derived from the ledger's `rule_value` (Σ 385.5 asserted) |
| 05/golden | three يوميات rows' `AY` 8 vs 14.03 (tagged «row 2», the monthly-only Friday-in-Eid row) | the file pays a daily-wage rest hour one dinar flat (تحقق برمجي §7-ب asks «contract or dropped column?»); `requirements.md:180` = plain rate; no flat rest template | PD-438 — accepted difference, extractor-emitted |
| 07/tadamon | `عودة BI −91.67` tagged «row 5» (annual leave dropped) — it is the basic shortfall | one stored threshold 260 for four patterns; AND `cover-hours.ts` snaps the 10-h day to a 12-h cover → المطلوب 252 not 210 | PD-432 (FIX-20 landed) + the harness aligns every pattern's day hours (PD-416 ruling 3 generalised) |

**Model policy, corrected mid-session (09:55).** OpenCode Go's DeepSeek hit «Weekly usage limit reached. Resets in 2 days» while lanes A3 (harness, PD-435/436) and E (FIX-22/23) were mid-verification (the runs stalled silently — the relay logs nothing; `~/.local/share/opencode/log/opencode.log` carries the `AI_APICallError`). Per the user's instruction the remaining lanes run on **Sonnet 5 via `claude-delegate`** (`--model claude-sonnet-5 --effort max --dangerously-skip-permissions`): A5 (harness continuation + the tadamon alignment), E3 (FIX-22/23 continuation + the full suite). Lane C (FIX-20) had finished its work (full suite: a09 only) before the quota died; its witnesses re-run green under the orchestrator (`all-or-prorate-threshold-source.spec.ts` + `pay-model-witnesses.spec.ts` 25/25; contracts 162/162). Lane A's first hour was lost to ORCHESTRATION §7's `pnpm -C api test -- <path>` form, which runs the WHOLE suite under vitest 4 — briefs now say `pnpm -C api exec vitest run <path>`.

**Second pass (Sonnet lanes A5/E3/D/F + orchestrator-direct, 10:30–12:00).** A5 (harness) verified the inherited diff, generalised the pattern alignment (PD-432's harness half; tadamon عودة 550 = 550, T/TT unchanged) and found that the four «give-up» branches of `bucketFor` skipped `accepted_differences` (golden 13 → 4, phosphate 52 → 44). Its open points became rulings: **PD-439** — phosphate's remaining row-10 class was the harness classifying BEFORE `alignPatternDayHours` (basic 12 / OT 0 on a 6 h pattern day; PD-417's «file rule» on AM/AN/AV withdrawn, the extractor's entries removed; the harness now seeds `classify: false`, aligns, then runs the classification runner; leave placement consumes the pattern's own day hours) → phosphate 44 → **20**, all PD-433's; **PD-440** — GAS `لؤي`'s net turns negative once the SS and advance the file skipped are posted (INV-12 halts him; the settlement has no `net_payable`) → (c) «negative net halt» when every component is explained → GAS **0**; **PD-441** — `supersedeSettlement` matched the slip's month, so an override on a cycle's FIRST-half slip never superseded the cycle settlement and «no payable slips to assemble» swallowed 335 of shutdown's 456 ledger overrides → **P5-FIX-24** (lane F, red-first witness on a J-class cycle, 34/34 green) + shutdown's `AU` mapped to `net_payable` (456 cycle nets had never been compared); **PD-442** — lane F's observation that `payslip_line_new` resolved its slip by bare id: a proposer in entity B could write a line onto entity A's slip → **P5-FIX-25** (orchestrator-direct; witness red on HEAD: both foreign calls resolved, the apply even wrote A's ledger entry). Carried forward from F: reopening a cycle's first-half accounting period has PD-441's gap one level up (`close/periods.service.ts:183`) — a policy question (may a non-final half be reopened at all?), not a fix.

**Lanes (OpenCode `opencode-go/deepseek-v4.1-flash` / high, one DB clone each from `tajwal_test_fix17`, briefs in the session scratchpad):** A — the harness (PD-427/428/429/430/431/434; `tajwal_test_p5r1`); B — the extractors (`line_type` on فروقات/hand cells, مجدي's accepted entries, the shutdown hand rows' day cells as the grid; `tajwal_test_p5r2`); C — P5-FIX-20 with a red-first witness, plus the investigation of عودة's 252 h المطلوب (`tajwal_test_p5r3`). FIX-21 (the migration) is dispatched AFTER A lands — a migration lane spoils every concurrent vitest (wave-0 lesson).

**Close (13:00).** Full api suite on `tajwal_test_p5final` (fresh clone, corpus specs included): **376 / 377 files · 4,438 passed / 1 failed** (a09 ECONNRESET) · app **80 / 1,034** · contracts 162 · typecheck/lint/lint:money clean. Twelve reports written by that run: (d) = 0 everywhere — `docs/handoffs/2026-09-18-p5-gate-green.md` carries the §8.2 table, the answers, what verifying (b) surfaced, and the carry-forward list (P-4's leave-type display; the cycle first-half reopen question; opening leave balances as a fixture subject; ORCHESTRATION §7's vitest form). Commits: `99dd23c` (FIX-20…25 + witnesses), `03e5905` (harness, extractors, fixtures, reports).

## Phase 5 wave 0 (17 Sep 2026) — opened; the shape of the money schema

**Session protocol (ORCHESTRATION §6).** Preflight §2.1 green (48 migrations up to date; `inv-10` 10/10). Phase-4 `gate.md` re-run: `gate:phase 4` **36 files / 173 tests green** at `54b056b` (06:10, `tajwal_test`). The full api suite's first re-run was **spoiled by this session's own wave-0 lane**: the T01 lane authored `0504_payslip.sql` while the suite was mid-run on `tajwal_test`, one vitest worker applied the draft and the next saw the edited file — `migration 0504_payslip changed after it was applied` on 226 of 228 files. Not a regression; the suite was re-run on a clean clone (`tajwal_test_p5gate`, 07:59–08:44, phase-5 red paths excluded): **api 226 files passed / 3 failed — 4,033 tests passed / 5 failed / 1 todo; app 64 files / 934 green; `gate:phase 4` 36 / 173 green.** The five: `a09` ECONNRESET (the recorded baseline); `b5-month-boundary-reassignment` ×2 (this session's own interference — the orchestrator ran a fixture smoke on the gate clone mid-suite; re-run alone 22/22 green with the movers below); `gates/p1/movers-registered` ×2 — a REAL phase-5 finding: twelve new person-keyed tables had no Mover (fixed at 87920ab, PD-378). Phase 4 stays GREEN at its §6a record. DD-3…DD-17 confirmed still open in DECISIONS.md — built on the shipped defaults, tagged `unconfirmed` in the seed, never blocked.

**Model policy this session.** OpenCode `opencode-go/deepseek-v4.1-flash` / `--variant high` via the `opencode-delegate` relay (`~/.codex/skills/opencode-delegate/scripts/relay.mjs`, nohup + disown, one DB clone per lane from `tajwal_test_fix17`/`fix15`, `--session` for deltas); the orchestrator (Opus 5) wrote every brief with the rulings below, reviewed every diff line by line, re-ran every gate, and committed.

**Rulings before dispatch** — PD-353…PD-361 (DECISIONS.md, *Plan decisions added in phase 5, wave 0*): the gate date stays on `legal_entity` (PD-353); two quantity columns (PD-354); `NUMERIC(40,20)` exact values with `amount = trunc(exact_amount, 4)` as a CHECK (PD-355); GUC-guarded write paths with SQLSTATEs P5001/P5002/P5003 (PD-356); `incomplete` status and ASCII channel codes (PD-357/PD-361); template evolution by version, `queue_sla` included (PD-358); `pay_model.monthly` stays v1, five new codes (PD-359); brackets in the table (PD-360).

## Phase 4 close-out (16–17 Sep 2026) — GREEN, Phase 5 handoff below

The four items the morning re-run left open are closed at `c5bd8be`: **Q-P4-2** ruled from
the documents as PD-351 and repaired by P4-FIX-14 `801a95d`; the **department-month budget**
explained by a statement log (87,328 statements, round-trip bound) and repaired by P4-FIX-15
(**4,500 ms** on the machine that measured 32.5 s); **`gate.md` §3a** corrects items 6 and 8; and
the **browser walk** of §3 items 2, 3 and 5 done with Playwright against the built app, which
found three UI defects that curl and psql could not — the month picker offered June–August only,
the day-detail trace popover rendered off-screen (both P4-FIX-16 `f37c222`), and T-4's
per-contract buckets were null server-side (PD-352, P4-FIX-17 `ffe5bcf`). Automated at the
close: api `228 files · 3,541 passed / 1 failed / 1 todo` (a09 the recorded baseline only), app 64 / 934, `gate.md` §6a. Full
evidence: [Phase 4 close-out](../handoffs/2026-09-16-p4-close-out.md). The phase-3 waiver, the
a09 baseline and the shared `createAuditWriter()` attribution limitation carry forward unchanged.

## P4-T14 gate re-run (16 Sep 2026) — AMBER, superseded by the close-out above

Every repair scope of the 15 Sep review is closed (P4-FIX-11, P4-FIX-12a/b/c, P4-FIX-13) and
the gate was re-run at `6b2f85a`: root `pnpm gate` green but for the a09 baseline (api 3,519 /
1), app 63 / 929, `gate:phase 4` 33 / 151, and §3 items 1–8 walked through the API against a
fresh seed — all pass. Still open before Phase 4 is «done»: **Q-P4-2** (the live resolvers
consult only the ACTIVE system set; after a v2 activation the dates before its `effective_from`
resolve nothing — reproduced live), the **department-month perf budget** (32.5 s vs 20 s on this
machine, and the 15 Sep code measures 31.9 s here too — environment, not regression), a §3a
correction for item 6 (spec §3 / PD-346 moves the مقطوع warning to phase 5), and a **browser
walk** of items 2/3/5's rendering (no browser was attached). Full evidence:
[P4-T14 re-run review](../handoffs/2026-09-16-p4-t14-gate-rerun.md).

## P4-T14 gate run (15 Sep 2026) — RED, superseded by the 16 Sep re-run above

The 15 Sep result superseded the prior “T14 remains” handoff. **Do not treat
P4-T13’s green service tests as completion of the running-app gate.**

The orchestrator independently verified 32 API files / 124 tests and 61 app files /
922 tests. Root checks passed through 83 contract tests, then reproduced the A09
failure and stalled. The gate also found live workflow defects and missing authored
May/July inputs. Full item-by-item verdicts, exact reproductions, service-performance
measurements and their HTTP limitation are in the
[P4-T14 gate review](../handoffs/2026-09-15-p4-t14-gate.md).

**Resume with the remaining repair scopes in that review**, upstream impact reports and
red regression tests before OpenCode implementation briefs. P4-FIX-06 closed queue
reconciliation, P4-FIX-07 closed classification-kind availability, P4-FIX-08 closed the
day/person-day read plus selected-day trace gap, P4-FIX-09 `87e66e9` closed the T-1
midnight-split projection and footer label residual, and P4-FIX-10 `1e0bd9f` closed the
bodyless completeness request contract, and P4-FIX-11 `c352b3b` closed the seed
witnesses/scenarios. Trigger integration (P4-FIX-12a/b/c) still needs completion before
re-running P4-T14. No Phase-4
sequencing waiver has been granted. Carry forward the existing Phase-3 waiver/debt and shared
audit-writer limitation unchanged.

## P3-T22 gate run (13 Sep 2026) — PARTIAL / RED, no Phase 4 handoff

**Base and runner.** Base under test `3119ef2` (HEAD at run time). Kimi K3 executed the gate; the user-authorised GPT-5.6 Luna/max fallback was not used. The run is documentation-only — no code or docs were committed by it; this section and the row/log edits are the record, committed later by the orchestrator. Evidence lives under `/tmp/tajwal-p3-t22-kimi/evidence` (`walk-ledger.md`, `perf.log`, `perf-verbose.log`, `pnpm-gate.log`, `gate-phase-3.log`, `focused-specs.log`, per-item walk JSON/logs). **That directory is local and ephemeral** — it is not durable project evidence and must be copied into the repo if it needs to survive.

**Automated suites — all green.** `pnpm gate:phase 3` green: `api/test/gates/p3` **64 files / 492 passed + 1 todo (493 total)**, run twice. C cases **9 files / 57 tests**; L cases **5 files / 19**; invariants **15 files / 148**; app **56 files / 908**; contracts **2 files / 41**; focused gate specs (pairing-rate, FILO verification unit, offline-week) **3 files / 14**. Typecheck, lint and lint:money green (pre-existing warnings only).

**C10 is not written — Q-P3-1 is an open owner choice.** The gate table names c1–c10, but only c1–c9 exist; the C bank is **not complete**. Per Q-P3-1 the owner must choose: defer `c10-checkout-time-kept.spec.ts` to phase 7, or commission a fifth corpus extraction from the AMCO workbook. This gate run records the gap and does not make the choice.

**Pairing and offline-week.** Pairing **1,044/1,054 = 99.05 %** (≥ 99 % target met); auto-pair without human review **690/704 = 98.01 %**. Offline-week automated receipt summary: **7 captured / 6 applied / 1 conflict_queued / 0 rejected**.

**Root `pnpm gate` — RED.** Contracts 2/41 green, then the API suite: **178 files passed / 1 failed; 3,295 passed / 1 failed / 1 todo** — and the run stopped before the app suite. The sole failure is `a09-hand-rate-override.spec.ts` «has no route that edits a contract rate in place»: `read ECONNRESET` in the concurrent PUT/PATCH check. It reproduces in isolation (`a09-isolated.log`: 1 failed of 8), so it is a harness-level baseline defect, phase-1 scope. The guarded product behaviour («no in-place rate edit») was verified live as a 404 envelope — that is **supporting diagnosis only**, not a green root gate.

**Performance — load-sensitive; both runs recorded.** The first full `pnpm perf` run was **RED**: import 200,476 ms against the 180,000 ms budget. A controlled verbose rerun (no competing load) was **green**: import **177,568 ms** (~2.4 s headroom); grid first paint **456×31 = 243 ms** and **40×31 = 56 ms**; cell edit persisted **31.3 ms** (and **16.0 ms** on the 1,620-row month); paste 456×31 confirm-diff **259 ms**. The import budget therefore passes only under controlled load — perf is recorded as load-sensitive, not unconditionally green.

**Manual walk — item-level verdicts** (from `walk-ledger.md`; deliberately no overall green fraction, because three items are partial):

- **Green:** items 2, 3, 6, 7, 8, 9, 10, 12.
- **Item 1 (T-5 July upload) — PARTIAL/RED.** The actual OOXML `Transaction_July_2026.xlsx` fails loudly — `row 2: a punch before any employee header`, 0 rows inserted; the `biotime_export` parser is text-only and §3's row cannot pass as written. Only the content-equivalent converted text import succeeds (1,560 parsed / 1,557 inserted / 45 duplicates collapsed / 13 noise pairs — §3a's corrected numbers exactly).
- **Item 4 (T-1 grid) — PARTIAL.** Grid editing, markers, blank-vs-zero and totals all verified, but the dev seed has **no 456-row department** (that dataset exists only in the perf suite) and **Ctrl+D was unexercisable** — no seeded blank work day with a suggestion exists (INV-10 grants no DELETE to manufacture one; server side is spec-covered).
- **Item 5 (T-1 paste) — PARTIAL.** A compliant below-device paste applies correctly, but an above-device paste **cannot be applied from the UI**: the server requires a BR-16 note (422 «need a note under BR-16, but input.note is null») while the dialog hardcodes `note: null` and has no note field (`T01MonthlyGrid.tsx:823`).
- **Item 11 (T-10/T-11 offline) — RED.** Offline capture works and the outbox persists all **19 commands** across kill/reopen — but a cold offline start lands on the **login screen** (`AuthBoundary`'s `GET /auth/me` cannot confirm offline), and the sync cannot complete at all: a fresh PWA id has **no server enrollment route** (404), and even with a seeded device id the replay 404s because `GET /sync/reference-data` inserts `issued_to = NULL` while `selectSliceGeneratedAt` requires `issued_to = deviceId`. Test fixtures set `issued_to`, which is why the specs are green over a dead production path. T-11 stays at outbox depth 19 with zero receipts.

**FILO observation (not a defect).** The raw `FILO_20260815-101013.xls` imports, and the exact 15 repaired night pairs match the reference (`filo-aug.json`) pair-for-pair — but production labels them `pairing_method = state_machine` and the summary reports `filo_night_repairs: 0`, because the production path re-pairs through the generic machine to the identical pairs.

**Evidence ladder (per §5).** Phosphate: machine evidence (BioTime export) — the **99.6 %** presence comparison, distinct from the gate's 99.05 % pairing rate. Attarat: machine evidence (FILO), 14–15 Aug only. AMCO: signed paper transcription, no machine evidence — and a **0.6 h source arithmetic defect** in the sheets themselves. Tadamon: generated template, 33/36 no punches. Cementra and JPMC/Shideeh: no source evidence.

**DD-16** (rounding granularity) remains open/unconfirmed; the shipped default is `per_day`.

**Blockers — ownership and next action:**

1. **A09 harness failure** (`read ECONNRESET` in the concurrent PUT/PATCH no-in-place-rate-edit check; phase-1 scope; reproduces in isolation) — orchestrator: fix or quarantine the harness; root `pnpm gate` cannot go green until then.
2. **Raw BioTime OOXML ingestion** — §3 item 1's real file fails loudly; either an OOXML reader on the `biotime_export` path or a corrected gate row; owner decision, then an implementer task.
3. **Offline auth / enrollment / `issued_to` integration** — no `sync_device_client` enrollment route; reference slice writes `issued_to = NULL` while replay requires the device id; cold offline start lands at login. New task(s) required before any tablet ships; this is the gate's decisive red.
4. **Above-device paste note field** — the paste dialog hardcodes `note: null`; add a BR-16 note input so above-device changes are applyable (`T01MonthlyGrid.tsx:823`).
5. **Seeded manual-fixture gaps** — no 456-row department and no blank suggested cell in the dev seed; seed them so §3 items 4's halves are exercisable by hand.
6. **C10 owner choice (Q-P3-1)** — defer to phase 7 or commission the fifth corpus extraction.
7. **DD-16 confirmation** — customer confirmation of the rounding granularity still pending; `per_day` default shipped.
8. **Perf load sensitivity** — import passes with ~2.4 s headroom only under controlled load; decide a margin policy (rerun protocol or budget retune).

**Owner sequencing waiver (13 Sep 2026).** Phase 3 stays `partial` and every blocker above remains open debt; none is waived as correct or relabelled green. The owner directed the team to begin phase 4 now and return to these items later. P4-T01 therefore started under an explicit dependency waiver. Any phase-3 blocker that becomes a concrete dependency of classification must stop that dependent P4 task, but unrelated P4 work proceeds.

## P3-T39 gate run (18 Sep 2026) — AMBER: every line green but §4's import, over the closed debt

**Base and runner.** Base `4d88e6f` (HEAD at run time; the walk ran at `d45cb54` for the app, `4d88e6f` differs from it only in a comment-safe `csvCell` and the handoff draft). The orchestrator (Opus 5) ran every gate itself; the four implementation tasks ran as Sonnet 5 lanes through the Agent tool (one per DB clone), each reviewed line by line and killed before landing. Durable evidence: `docs/handoffs/2026-09-18-p3-t39-gate.md` (the walk's per-step observations); the Playwright scripts and screenshots are in the session scratchpad and are NOT durable.

**What this run is.** The P3-T22 run (13 Sep) recorded eight blockers under an owner sequencing waiver. This session took each to the documents: seven closed (blockers 1–6 and 8 — P3-FIX-11, P3-T35…T38, PD-444…PD-448, P5-T30a's seed), one stays with the customer (7, DD-16). The gate is then re-run top to bottom.

**Automated — all green.**

| Group | Result |
|---|---|
| `pnpm gate:phase 3` → `api/test/gates/p3` | **66 files / 502 passed + 1 todo** (T22: 64 / 492 + 1) |
| C cases | 9 files / 57 |
| L cases | 5 files / 19 |
| invariants (all phases) | 26 files / 181 |
| contracts | 7 files / 162 |
| app | **80 files / 1,042** (T22: 56 / 908) |
| api full suite on a fresh clone (`tajwal_test_p3debt`, 14:07–15:03, 55 min) | **379 files: 378 passed / 1 failed — 4,448 passed / 1 failed / 1 expected fail / 1 skipped / 2 todo**; the one red was `authz/permission-coverage` reading `import.service.ts` out of the new reader's doc comment (its stripper took a bare `"` in a regex literal for an opening quote) — fixed in `4d88e6f`. **Final full run at `4d88e6f` on a fresh clone (`tajwal_test_p3final`, 15:44–16:34, 49 min): 379 files / 379 passed — 4,449 passed / 0 failed / 1 expected fail / 1 skipped / 2 todo** — the first api suite with no baseline red since 13 Sep |
| root `pnpm gate`'s other lines | typecheck **clean** (after P5-FIX-26 — it had been red since `99dd23c`), lint warnings only, lint:money clean |
| pairing (`pairing-rate.spec.ts`) | **1,044 / 1,054 = 99.05 %** (rule `oldest_plausible`); auto-pair without human review **98.01 %** (690 / 704) |
| FILO unit | 8/8 fabricated-byte; the Python half regenerates `filo-aug.json` byte-equal |
| offline-week | captured **7** / applied **6** / conflict_queued **1** / rejected **0** |
| a09 | 8/8 (P3-FIX-11) — root `pnpm gate` no longer stops on it |

**§4 performance (PD-447 protocol) — the import line RED, the other four green.**

| Run | Conditions | Import (budget 180,000 ms) |
|---|---|---|
| 1 | idle machine, clone `p3orch` (this session's spec residue) | **237,938 ms** |
| 2 | idle machine, fresh clone `p3perf` | **253,982 ms** |
| 3 · bisect | the T22 base `3119ef2` in a worktree, an EMPTY database, idle | **261,965 ms** — the same code that measured 177,568 ms on 13 Sep |
| 4 | after dropping 102 idle test databases (6.4 GB → 1.7 GB) and a Postgres restart; fresh clone | **184,583 ms** |

Grid first paint, cell edit and paste passed on every run (their specs print no figure under the default reporter; the browser measured the 456-row grid at **342 ms** end to end, item 4). Reading: the code is not slower than at T22 — the T22 base itself measures 48 % slower today — and the environment (Docker Postgres on this laptop, its volume and its 112 databases) is what moved. After the prune the miss is **4.6 s (2.5 %)**. Under PD-447 a controlled miss is red and is recorded as red; the PRD's budget is for the target VPS (DD-2), which nobody has measured. **Decision owed:** measure on the VPS, or accept the laptop figure with its ladder above. Not retuned.

**Manual walk — item-level verdicts** (Playwright + `app/dist` + the api on `tajwal_dev`, as U-152; the full step-by-step evidence is in the handoff):

- **Item 1 — GREEN.** The real `Transaction_July_2026.xlsx` through T-5: 201 / completed / 1,708 physical / 1,560 parsed / 1,557 inserted / 3 already present / **45** collapsed / **13** noise pairs (§3a's numbers exactly); the same bytes again → `duplicate`, «الملف مكرّر». Precondition: the two serials registered through A-15 under الفوسفات (the estate does not seed them).
- **Item 4 — GREEN.** `SHD-WALK` (P5-T30a), آب 2026: **456 rows**, first cells painted **342 ms**; `Ctrl+D` on السقالات / أيلول 2026 fills **6** cells with the 10 h suggestion. (SHD-WALK's own August has no suggestion — its walk pattern is a 15 Apr–16 May grid; recorded in §3a.)
- **Item 5 — GREEN.** The 3 × 5 block previews 15 changes over 3 contracts with the three labels; cancel makes no apply call; an above-device 2 × 3 block is refused **422** with the note empty (the dialog stays open and live) and applies **200** with it (6 cells). A 12 h block and a block crossing a يدوي zero-device row were refused `DiscretionCeilingExceeded` — BR-16's 1 h ceiling, an override's business (A-17), not a defect.
- **Item 11 — GREEN** (the decisive red at T22). Never-enrolled hint → provision the site → refresh (the slice issued to the tablet; `GET /sync/status` 200 with it) → offline capture of 6 rows → sign → depth 6 → **kill → cold OFFLINE reopen shows T-11, not the login form, depth 6** → online → «مزامنة الآن»: **6 applied**, depth **0**, receipts 6. The clock 17 days ahead: the stale banner («عمرها 9 يوماً»), suggestions greyed and not pre-applied, capture still works.
- **Items 2, 3, 6, 7, 8, 9, 10, 12 — GREEN, carried from T22**: no screen or route they touch changed since, except T-10/T-11 (walked above).

**Evidence ladder and DD-16.** Unchanged from T22 (Phosphate 99.6 % machine-backed; Attarat FILO; AMCO signed paper with the 0.6 h defect; Tadamon template; Cementra and JPMC/Shideeh none). **DD-16 stays `unconfirmed`** (`per_day`): the second-meeting analysis records «قاعدة تقريب الدقائق لم تثبت».

**Carried forward (recorded, not silent):** P3-DEF-01 and P3-DEF-03 remain spec decisions with no caller (tasks.md); the estate does not seed the July export's serials; `SHD-WALK`'s pattern ends 16 May; T-1's 1-dp wire hours (`grid.ts:61-64`) show 8.75 as 8.8; the day-detail panel answers «المورد غير موجود» for a record phase 4 has not yet classified (a phase-4 read).

## P4-T01 landed (13 Sep 2026) — group-D evidence is extracted; phase 4 is in progress

**Commit and delegate.** `1a5e148` lands P4-T01. Kimi K3 completed one implementation pass and one resumed reviewer correction through `kimi-delegate`; it was available throughout, so GPT-5.6 Luna/max was not used. The orchestrator independently inspected the extractor, fixtures and test assertions, reproduced all workbook controls, and committed only the fourteen P4-T01 files.

**What landed.** `tools/corpus/extract-grid.py` reads the five supplied workbooks without modifying or committing them and produces deterministic `grid.json` files for JPMC/Shadeeh, Cementra-other, Phosphate, GAS and Cementra-main. The JSON keeps source workbook SHA-256, sheet/column provenance, formula-vs-constant-vs-blank evidence, and blank-vs-written-zero day cells. Its controls reproduce JPMC's seven deleted AN links (**385.5 h** engine OT), Cementra-main's 22 daily-wage rows (**2,586 h** OT), النجار's **496 h** (248 basic + 248 OT), and عتويل's two **248 h** contracts with zero contract OT. Five additional fixtures are explicitly `origin: authored`: the PH-crossing night, 40-row standard-day cohort, authorisation cases, totals-only person day and overlapping timed records.

**Review correction and verification.** The first extractor wrote each unit before checking its accumulated contradiction list; a bad later workbook could overwrite earlier trusted fixtures and only then return 1. The resumed Kimi delta validates all five payloads in memory before any write and adds `test-extract-grid.py`, whose injected mid-order contradiction proves `write()` is never reached and no JSON appears. Independent verification: P4 fixtures **13/13**, existing corpus **21/21**, failure/success extractor branches green, all five regenerated files byte-identical, all five recorded source hashes match the current workbooks, typecheck/lint/lint:money and diff checks green. A mistakenly broad reviewer test invocation reproduced the recorded A09 baseline and caused DB-test interference; after terminating that reviewer-owned process, the two authoritative fixture specs passed serially. No customer workbook was staged or committed.

**P4-Q1 — RESOLVED (PD-349) before P4-T03/T05.** `spec.md` §2.3's second pass produced a valid redistribution only when a work-day first pass crosses *into* a PH; when the entry day itself is PH the first pass is all-holiday, the draw had nothing to take, and a literal run drove a bucket negative — so the authored symmetric case shipped inputs and `expected: null` rather than invent a split. The ruling encodes BR-5's entry-date attribution with BR-5a classifying by the **physical local-midnight segments**. A recognised PH roster pattern day is converted from an underlying work day and retains that day's scheduled seconds (PRD-INV-22), so it carries `R`; the old comments treating a PH day as `roster = null` were the contradiction and are corrected. Crossing INTO a PH is unchanged (the in-PH tail is drawn from overtime/basic in `bucket_source` order). Crossing OUT OF a PH has no bucket-order ambiguity: `holiday` is the seconds physically inside the PH and the post-midnight non-PH seconds are classified against the entry PH day's carried `R` as ordinary work. For the authored `A = 14 h, R = 12 h, PH = 6 h` case both `overtime_first` and `basic_first` equal **basic 8 / overtime 0 / rest 0 / holiday 6**, the weighted-hours delta is **zero**, and the mandatory per-occurrence `midnight_ph_choice` item is still opened recording both identical distributions — the choice/audit lifecycle is unchanged. DD-17 keeps `overtime_first` as the shipped default for the forward ambiguous case. Encoded in PRD §5.4.3, `requirements.md` BR-5a, PD-349, phase-4 `spec.md` §1.1/§2.2/§2.3, `gate.md`, the phase-4 README, the authored fixture/type/spec, and the `day-input` roster-cover contract (which now mirrors 0200's `pattern_day` split — work/PH positive, rest zero, unassigned null). The `day_classification.roster_seconds` metadata correction lands as **P4-FIX-01**, migration `0403_classification_roster_semantics.sql`: a comment-only corrective `COMMENT ON COLUMN` naming PD-349/PRD-INV-22, because 0400 is immutable after merge and the runner re-verifies every applied checksum. No table, constraint or data rewrite, and no classifier runtime.

**Next planned: P4-T03 — the failing-test suite.** The entry-day-is-PH orientation now has an explicit distribution rule (PD-349) encoded across the docs and the authored fixture; P4-FIX-02 (`c67f9ba`) also supplies the missing task-owned throwing seams, so T03 can assert it without inventing either behavior or architecture.

## P3-T23 landed (12 Sep 2026) — the FILO BIFF8 reader is byte-fed and falsifiable

**The commits.** `2458ad4` **P3-T23: tests (red)** pins a fabricated in-memory BIFF8 workbook and the official SheetJS CE 0.20.3 dependency; `4f2ec2b` **P3-T23: parse FILO BIFF workbooks** replaces the named `owedBy` stub. Kimi K3 ran through `kimi-delegate` with two resumed review deltas. It emitted no quota/auth signal, so the user-authorised GPT-5.6 Terra fallback was not used.

**The reader.** It accepts only the OLE/CFB BIFF8 container, exactly one `First In Last Out` sheet, and the ten headers at A1:J1. Cells are read from SheetJS's displayed text (`.w`, never `.v`) and trimmed; the parser never attaches a timezone. A both-sided source row emits `check_in` then `check_out` with the same 1-based `source_row_no`; a one-sided row emits one punch. The sheet carries no serial, so the parser returns the documented empty string for the later FILO ingest layer to replace from the selected batch device. Missing clocks, impossible calendar dates, empty badges and malformed clocks produce row-numbered warnings and no malformed punch. `declared_window` stays null.

**What review changed.** Kimi correctly refused the first acceptance checkpoint's four `Check In` / `Check Out` literals: `PunchState`, migration 0300's CHECK and the FILO pair writer all require `check_in` / `check_out`; the orchestrator corrected the test rather than asking for a cast. The next review found five gaps in otherwise green code: a table shifted to B2 was accepted, `2026-02-30` passed a shape-only regex, an empty employee id emitted a punch, SheetJS auto-detected an OOXML workbook, and `cellText()` fell back to coercing `.v`. The strengthened checkpoint made those cases red before K3's delta made them green. Three restored-tree kills each failed for its intended reason: removing the A1 anchor, bypassing Gregorian validation, and suppressing the punch writer.

**Verification and graph.** Target 8/8; adjacent FILO/corpus set 37/37; API typecheck and strict targeted oxlint clean; `pnpm audit --prod` adds no SheetJS advisory (the existing multer findings remain). Root gate cleared typecheck, lint with existing warnings, money lint and contracts 41/41; full API completed at **174 files passed / 3 failed, 3,284 passed / 3 failed / 1 todo**. The three failures are the recorded baseline: pairing-rate 98.197% (P3-T25), A09 `ECONNRESET`, and the two absent overtime routes (P3-T28). Full app 56 files / 908 tests green. Pre-edit `createFiloXlsParser` impact was LOW: one direct caller, two total dependants, one module and no process; staged `detect-changes` was LOW, 26 symbols and no mapped process.

**Newly explicit remaining seam.** P3-T23's task row owned the reader and dependency only. `upload()` still has the older explicit `source_kind === 'filo_xls'` no-parser refusal, and PD-321 separately makes FILO `reparse` a 422 for the same now-obsolete reason. P3-T34 owns a falsifier-first production wiring and the reparse ruling; until it lands, phase gate §3 item 2 cannot be claimed even though the parser port itself is real.

**Next planned: P3-T25, then P3-T28.**

## P3-T28 landed (13 Sep 2026) — overtime revoke and the honest phase-3 outstanding list

**The commits and delegate.** `35cce5a` lands the orchestrator's router-miss falsifiers first; `d5a1c40` lands the reviewed implementation and PD-343…PD-345. Kimi K3 completed one implementation pass and two resumed review deltas through `kimi-delegate`. It emitted no quota or authentication signal, so the user-authorised GPT-5.6 Luna/max fallback was not invoked. The orchestrator independently reviewed the diff, strengthened the tests, ran the mutation pass, and made both commits.

**What shipped.** `POST /api/overtime-authorizations/{id}/revoke` answers 200 for an existing-row status change, never deletes, locks the authorisation under the caller's legal entity, validates `reason_code_id` in that same entity before a write, refuses non-`authorised` rows with 409, and writes one audit event with the complete mapped before/after images inside the ambient transaction. A foreign or missing row remains the same 404. `GET /api/overtime/unauthorised` validates `period`, `blocks_close`, and `page`; the URL-string boolean/integer branches now reach the contract. Its result is deliberately `rows: []` with all-zero totals because the owning day-classification quantity does not exist until phase 4—no synthetic payable-minus-ceiling proxy is presented as truth.

**Review and verification.** Kimi's first green draft accepted a globally valid reason from another legal entity and reduced the audit `after` image to `{status: 'revoked'}`; the first review delta closed both and pinned repeat-revoke immutability. The second review found that bare `z.boolean()` / `z.int()` made valid HTTP query strings return 422; the second delta added the shared attendance-list coercion behavior while preserving malformed-value rejection. Three mutation kills proved the row tenant predicate, reason tenant predicate, and honest-zero totals are observed. Independent gates: focused P3 route set **36/36**, route-plus-tenancy **25/25**, contracts **41/41**, typecheck, targeted oxlint, money lint and diff checks clean. The root gate cleared typecheck, repository lint with existing warnings, money lint and contracts, then completed the API suite at **177 files passed / 2 failed, 3,294 passed / 2 failed / 1 todo**. A09's known `ECONNRESET` reproduces alone; the unrelated device-alert case received an external `Invalid authentication` response in the combined run and passed **11/11** immediately in isolation. No P3-T28 test failed. Pre-edit graph risk was LOW for the controller/service/module changes; staged `detect_changes` was LOW: seven files, fourteen symbols, no mapped execution flow, no partial/truncation.

**Next planned: P3-T21 runbooks, then P3-T22 gate.**

## P3-T21 landed (13 Sep 2026) — device-outage runbook and attendance evidence ladder

**The commit and delegate.** `035d552` adds `docs/ops/runbooks/02-device-dark-across-month-boundary.md` and `docs/ops/attendance-evidence-ladder.md`. Kimi completed one implementation pass and one resumed review delta through `kimi-delegate`; it emitted no unavailable or authentication signal, so the user-authorised GPT-5.6 Luna/max fallback was not invoked. The orchestrator traced the shipped pull/import/manual paths against the current GitNexus index, reviewed every section and citation, sent the four factual corrections below, re-ran the documentation and project gates, and committed the result.

**What the operator now has.** The Arabic-first runbook starts with the phase's non-negotiable limitation: `POST /api/devices/{id}/pull` records a real attempt and the inclusive `[first of month - 1 day, first of next month + 2 days]` window, but the BioTime API adapter remains a loud stub and restores no punches. Recovery therefore preserves both affected period attempts, obtains the retained device export, imports through T-5/`POST /api/imports`, relies on punch natural-key idempotency across overlap, closes the source-specific cleaning identities, and falls back to manual entry without ever calling it `آلي`. A hand-entered outage day is `يدوي`; only a fresh suggestion accepted unchanged is `مقترح`; stale/offline suggestion capture is forced back to `يدوي`. Existing records go through the adjustment path, never an overwrite.

**Evidence and review.** The companion ladder separates what a source proves from what a sheet merely repeats: Phosphate's July comparison is 1,050/1,054 machine-backed attendance cells (99.6%, hours reconciled rather than judged); Attarat's FILO unit proves fifteen reconstructed night shifts only inside its 14–15 August export; AMCO is signed paper transcription with the paper's own 0.6 h error; Tadamon is a template-generated grid with 33/36 rows carrying no punches; Cementra and JPMC/Shadeeh have no source attendance evidence received. Review found and Kimi corrected four accuracy defects: alert-rule editing belongs to T-12 rather than A-15, all three punch routes use `attendance.punch.manage`, FILO cannot use the one-row-one-punch equality, and the closure checklist must name `punch_events_already_present` rather than an invented shorthand.

**Verification and graph.** All **33/33** relative links resolve; staged whitespace checks, root typecheck, repository lint and money lint are green (lint carries only the existing warnings). The full API/app suite was not re-run for two new Markdown files. Pre-edit impact for both new paths was `UNKNOWN` because the files did not yet exist; the required text-search fallback found only the P3-T21 task row and no runtime consumer. Staged `detect-changes` found no indexed changed symbol or mapped process; the required all-tree run was LOW only because the user's pre-existing `AGENTS.md`/`CLAUDE.md` changes were still present, and those were neither staged nor committed.

**Next planned: P3-T22 — run the phase gate, record the evidence, and hand off to phase 4.**

## P3-T34 landed (12 Sep 2026) — FILO upload and reparse use the BIFF8 reader

**The commits.** `7d3be50` adds PD-341 and the fabricated-byte HTTP falsifier while production still returns the stale no-parser 500; `6463c53` wires the parser into both fresh uploads and stored-file reparses. Kimi K3 completed one implementation pass through `kimi-delegate`; it emitted no quota or authentication signal, so the authorised GPT-5.6 Terra fallback was not used.

**The contract and implementation.** The workbook's used row range supplies `physical_rows`, including its header and rejected/one-sided/both-sided data rows; `row_count` remains distinct source rows that emitted punches, and `inserted_count` remains punch events. The one-header/one-both-sided acceptance workbook therefore persists 2 / 1 / 2. Fresh upload uses the selected device, while reparse resolves the stored batch's device and hydrates that serial before unknown-device validation. The existing CRITICAL `FiloParser.parse(): PunchSourceResult` interface remains unchanged; the parser exposes an additive file-level result for production accounting. Malformed stored bytes return the existing `parse_failed` refusal without creating a job or mutating the batch.

**Verification and graph.** The new end-to-end falsifier plus the adjacent FILO verification, rerun and ingestion-pipeline files pass **30/30**. Typecheck, lint with existing warnings, and money lint are green. The independent full API run completed at **175 files passed / 3 failed, 3,285 passed / 3 failed / 1 todo**; the three failures are unchanged: pairing-rate at 98.197% (P3-T25), A09 `ECONNRESET`, and the two missing overtime routes (P3-T28). Pre-edit exact-symbol impacts were LOW for `upload`, `rerun` and `parseFiloXls`; the shared interface was CRITICAL and deliberately untouched. Staged `detect_changes` was LOW: 6 changed symbols in 3 files and no mapped execution flow.

## P3-T25 landed (13 Sep 2026) — roster-aware pairing clears the ≥99% gate

**Implementation `1a8200f`; PD-342.** Kimi K3 implemented the roster-window rule through `kimi-delegate`, then completed two resumed review deltas. No quota or authentication signal appeared, so the authorised GPT-5.6 Terra fallback was not used. The rule keeps the normal oldest-plausible candidate order, consults only an unambiguous phase-2 shift window, refuses rescue while a kept OUT can still close the shift, and persists assisted pairs as `roster_window` / `roster_assisted`. Generic `noise_pair` / `discarded` evidence remains intact; one `roster_aware_pair` / `paired` action itemises the override.

**The real-upload seam.** Review found that `resolveBatch()` loaded only kept punches, while the new pairer can rescue discarded-noise punches. A rescued check-in could therefore form a pair with `person_id = NULL` and silently miss attribution/payable. The new CASE 6 crosses `POST /imports` with two linked noise pairs: it proves every rescued punch is resolved through its own badge verdict, the cross-midnight discarded OUT is re-dated to the shift's entry day, both roster pairs carry the person, both audit verdicts remain, and all 86,280 device seconds reach the record. Resolution now runs kept-only dating first (PD-284), bootstraps discarded-noise identity on each punch's own day, then hydrates the roster machine from those verdicts and re-resolves only changed final days. A provisional queue verdict is replaced per punch, never accumulated into a stale ticket.

**Review and verification.** Review also corrected newest-pending rescue to the oldest-plausible candidate, disabled assistance when concurrent contracts expose distinct windows, required roster action itemisation, rejected a false changed-roster idempotency claim under PD-172, and strengthened CASE 6 after the first staged resolver passed while still roster-blind. Pairing now matches **1,044/1,054 cells = 99.05%**; the ten remaining cells lack usable punch evidence and are not filled by invention. Auto-pair without human review is **98.01%**. Independent relevant gates: 72 files / 542 passed / 1 todo; typecheck, focused lint, money lint and diff checks green. Full API: 176 files passed / 2 failed, 3,287 passed / 2 failed / 1 todo; only the recorded A09 `ECONNRESET` and P3-T28 overtime-route gaps remain. Pre-edit impacts: `runPairingMachine` HIGH (3 direct / 13 total), `resolveBatch` LOW (2 direct); exact staged change LOW (5 files / 16 symbols / no mapped process).

**Next planned: P3-T28.**

## P3-T20 landed (11 Sep 2026) — performance dataset and budgets

**Implementation `e37c44a`; acceptance checkpoints `afc4159` and `1dd23a6`.** PD-338 defines the full upload benchmark; PD-339 defines bounded import scheduling. Kimi K3/high implemented the dataset, migration and scheduler, then returned `provider.auth_error: 403` / five-hour usage limit at 18:26 UTC. The user-authorized GPT-5.6 Terra/medium fallback completed service integration. GPT-6 Astra/low reviewed the generator, scheduler, integration, mutations and final results; no remaining T20 review blocker. The orchestrator independently reran the gates and commits the work.

**What changed.** Migration `0310_rostering_day_jit_off.sql` sets `jit=off` on `rostering_day` only: no index, function-body rewrite, trigger skip, database/role setting or payroll arithmetic change. Session JIT remains on. Resolution runs independent device/badge streams concurrently and combines queue evidence in source order; attribution/payable runs independent people concurrently while retaining each person's pair order. Every C/D worker must succeed before station E starts; E retains each person's date order. A process-wide permit cap derives from app-pool capacity (`max(1,min(4,floor((capacity-1)/2)))`, four for the default ten connections). An ambient transaction stays sequential on its client. The first failure stops new work, drains in-flight callbacks, then propagates the original error. Completed independent groups on failure can differ from the former sequential prefix. Permits are bounded but not FIFO; cross-person geographic warning order can follow completion order, with atomic append preventing lost warnings.

**Input and correctness.** The generator reuses the canonical 456-contract shutdown cohort and adds 844 employed contracts. It supplies 2,849,600 historical punches over 36 preceding months and a real 80,601-punch / 83,203-physical-row BioTime upload, including one later duplicate check-in. Incoming pairs, records and cleaning outcomes are not seeded. The upload must create 40,300 distinct contract/day records with exact entity/person identity, device seconds, roster flags and payable values: 38,476 paid eight-hour records and 1,824 withheld canonical records on August 28–31. The duplicate's persisted cleaning action is checked. Paste checks all 14,136 positions and classifications, not just totals.

**Final orchestrator measurements**, `tajwal_test_t20`, PostgreSQL 16, app pool maximum 10, session JIT on / function-local JIT off, serialized with no other DB sessions at the final run's start:

| Measurement | Result | Budget |
|---|---:|---:|
| Full BioTime upload, all stages through station E | **168,476 ms** | <180,000 ms |
| Grid API, 40×31 / 456×31 | **54 / 237 ms** | <600 / <1,500 ms |
| Cell correction persisted, ordinary / 1,620-row month | **30.6 / 16.8 ms** | <300 ms each |
| Paste 456×31 → confirm diff | **258 ms** | <3,000 ms |
| Production browser grid, 40×31 / 456×31 | **106.3 / 335.8 ms** | <600 / <1,500 ms |

All four performance files passed, **7/7 tests**, total suite 221.70 s. The 212.877 s import test includes fixture generation and verification; the timed upload itself is 168.476 s. Browser results are Astra's earlier fresh Chrome 152 contexts against the same SQL change and unchanged production frontend: department change to rendered contract/footer plus two animation frames, **not cold navigation**; exact payload counts and screenshots checked. Before concurrency, the full upload took 542,070 ms, then 528,790 ms with the stronger complete-record assertions. Instrumentation identified resolution 76,269 ms, attribution 196,773 ms, payable 208,434 ms, person-day 21,826 ms and geographic checks 10,129 ms. A canceled SQL microbenchmark used mismatched JIT settings and did not establish that SQL-only tuning was impossible.

**Independent gates.** Previous-phase automated baseline 174/174; final focused import/identity/payable/alerts/invariant set **135/135 across 17 files**, 98.73 s. The restored scheduler passed **6/6** again after mutations. Full app **908/908 across 56 files**, 12.29 s. Root `pnpm gate` passed typecheck, lint (existing warnings), money lint and contracts **41/41**, then completed the full API run: **3,282 passed / 3 failed / 1 todo, 177 files, 1,461.50 s**. This run completed; no shutdown hang was claimed. Failures: pairing-rate's existing 19/1,054 mismatches (98.197% against 99%, T25); A09's existing `ECONNRESET`; and `wired-routes-exist` finding `GET /api/overtime/unauthorised` and `POST /api/overtime-authorizations/:x/revoke` absent. Those client calls already existed in `55f30c6` after T18; their controller explicitly defers the routes. The orchestrator restored the pre-T20 import service and JIT setting temporarily and reproduced the identical route failure (1 failed / 2 passed, 2.59 s), then restored both. This is an existing route gap, not a T20 regression, and must be resolved before phase closure. Terra's combined run had 18 fixture failures; its isolated 30/30 and the orchestrator's full combined 135/135 did not reproduce them, so fixture interference is suspected rather than established.

**Mutation proofs (§2.5 B).** Every temporary source/SQL change was restored before the final clean performance run; Astra independently read the intended failures.

| Acceptance spec | Mutation | Result |
|---|---|---|
| `import-work.spec.ts` | Return with `Promise.race`; separately remove process-wide cap | **killed** — returned before the pending write; eight workers started where four were allowed |
| `grid.perf.ts` | Drop one returned group | **killed** — 39/455 rows instead of 40/456 |
| `paste.perf.ts` | Shift wire day by one while retaining counts | **killed** — exact row/date inconsistency |
| `cell-edit.perf.ts` | Reset function-local JIT for the ordinary-cell case | **killed** — persisted correction took 1,012.633 ms against 300 |
| `import.perf.ts` | Pay only the first record per person, retaining all IDs and E inputs | **killed** — complete map found later covered days at zero after counts and first-record assertions passed |

The already-green adjacent regression files have no T20 fixing line; their rerun is regression coverage, **not a mutation-tested claim**. This interprets §2.5 B's operative “line that made it green” condition, rather than inventing unrelated production edits solely for those files.

**Graph and scope.** Pre-edit `resolveBatch` and `attributeAndPay` impacts were HIGH: upload/rerun direct callers, eight upstream symbols, two mapped processes and four modules. The SQL function was not indexed; textual callers confirmed the attendance trigger and roster-day wrapper, whose upstream graph was CRITICAL. Warnings were retained. Pre-commit structured `detect_changes(scope=all)` reported 41 changed symbols / seven files, no partial/truncated/error flags; its zero mapped affected processes does not override the symbol-level HIGH/CRITICAL impacts. User-owned `AGENTS.md`, `CLAUDE.md`, plugins, skills and `.codex` changes were excluded.

**Environment incident, restored.** Kimi's first fresh-migration command omitted `NODE_ENV=test` and applied only 0310 to `tajwal_dev`. The orchestrator transactionally reset the function setting and removed that exact migration entry, verifying null function configuration and zero 0310 entries. No business rows changed. The corrected fresh scratch check applied all 41 migrations; subsequent DB commands assert the scratch target. No development DB change remains from this task.

Evidence: `/tmp/tajwal-p3-t20/root-perf-final.log`, `root-focused.log`, `root-gate.log`, `root-app.log`, `root-scheduler-restored.log`, `*-mutation.log`, `baseline-routes.log`, `green-staged-graph.json`, and `browser/result-small.json` / `result.json`. Kimi quota evidence is `implement-3/result.json`; fallback report is `implement-terra-report.md`.

**Next planned: P3-T23 (FILO BIFF reader and a byte-fed falsifier).** T25, the overtime route gap and other recorded phase debts remain; T20's acceptance does not mark phase 3 complete.

## Wave 3 (11 Sep 2026) — P3-T18 landed: A-15, A-17 and A-20 are server-wired

**The commit.** `67ba47b` **P3-T18: wire attendance admin screens** — the device estate, overtime authorisations and travel matrix now use the landed server routes through React Query hooks; `authorisations.ts` is the new API seam and `devices.ts` gains the remaining registry writes and matrix operations.
**Model policy in practice.** Kimi K3 through `kimi-delegate`, explicitly `kimi-code/k3` with high effort; one implementation pass plus one resumed correction in the same session. No quota/limit signal appeared, so GPT-5.6 Terra medium was not used. The orchestrator reviewed the diff, found the fast-submit path could post an empty `reason_code_id`, resumed K3 to make submission resolve a real catalogue id or stop with an Arabic error, then independently ran the targeted, adjacent and full suites.
**The screens.** A-15 reads the server-filtered device list and totals, distinguishes credential and retired state, creates with the contract's snake-case body, and retires with a reason through `POST /devices/{id}/retire`. A-17 reads current and unauthorised overtime, requires a real file, posts multipart authorisation data, revokes through the API, and never substitutes a synthetic reason-code id. A-20 renders server matrix/totals, treats absent pairs as empty, canonicalises each unordered site pair once, previews with `preview: true`, then saves the identical pair set with `preview: false` and refetches.
**Scope and verification.** Pre-change exact-screen impacts were UNKNOWN with no resolved callers (the runtime screen registry was checked); `useDevices` was LOW with one direct caller and one mapped process. Final staged `detect-changes` was HIGH — five files, 189 symbols and 12 mapped flows — because all three prototype screens were replaced. Target specs: 31/31; adjacent T05/T12/render specs: 94/94; full app: 56 files / 908 tests green. App typecheck, strict targeted oxlint and diff checks are green. The full repo gate kept typecheck/lint/lint:money and contracts 41/41 green; API reproduced only the two recorded baseline failures (`pairing-rate`, a09) before the known Vitest shutdown hang. No user-owned `AGENTS.md`, `CLAUDE.md`, plugin, skill or `.codex` change was included.

**Next: P3-T20 (run and tune the seeded 456 × 31 performance budgets).**

## Wave 3 (11 Sep 2026) — P3-T33 landed: the roster-mismatch detector and PD-324 debt

**The commits.** `78c7fc7` **P3-T33: tests (red)** — the explicit job seam, PD-337, the four-finding/two-control detector spec, the daily-sheet debt spec, and the production sync-writer pin · `8467609` **P3-T33** — the shared `computeMismatchRows`, the detector job, sync evidence date, and exact daily-sheet count.
**Model policy in practice.** Kimi K3 through `kimi-delegate`, explicitly `kimi-code/k3` with high effort; one implementation pass, no quota/limit signal, so GPT-5.6 Terra medium was not used. The orchestrator wrote and committed the falsifiers first, warned on the HIGH/CRITICAL surfaces, reviewed the four-file diff, ran three independent kills and all gates, and committed the implementation.
**Scope and blast radius.** `mismatch()` was HIGH before extraction (4 direct dependants, 13 total symbols, 3 modules, the T13 screen flow); `raiseQueueItems` was CRITICAL (9 direct, 33 total, 3 processes) and was called but not edited. `queryDailySheetList` and `raiseSyncConflictItem` were LOW (2 and 5 total). Final staged `detect-changes`: LOW, four files, 12 symbols, no mapped process changes. There are exactly two callers of `computeMismatchRows`: the GET and the job; no second roster/actual/declaration walk exists.
**The detector.** `detectRosterMismatches(ctx, period)` is an explicit job surface with no route or scheduler. It runs the entity's whole contract population at `DEFAULT_MISMATCH_TOLERANCE_SECONDS`, keeps the shared strict-beyond verdict, resolves one entity SLA, and calls `raiseQueueItems` inside a transaction. Subject is `{employment_contract_id, period}`; evidence is exactly `{roster_seconds, declared_seconds, actual_seconds, deviation_vs_roster, deviation_vs_declared, tolerance_seconds}` with declaration absence preserved as null. The T13 GET remains pure and joins the resulting open ids.
**PD-324 closed.** `sync_conflict` keeps its idempotency-key subject and now stores the existing record's exact `entry_date` beside its two versions; `stale_reference_disagreement` already stored it. `open_queue_item_count` matches the old person-day subject date or those two kinds' evidence date, never `period` (which would count one month-wide item on every daily sheet). `PHASE_3_QUEUE_KINDS` already contained `roster_mismatch`, so the rail was correctly left untouched.
**Falsifiers and kills.** Before implementation: the job threw `P3-T33 owes it`; the daily count was 0 instead of 2; sync evidence date was undefined instead of `2026-07-15`. Three restored-tree kills each failed for only its intended reason: the all-rows detector produced 6 instead of 4; deleting the evidence-date branch produced 0 instead of 2; deleting the writer field produced undefined instead of the record date.
**Verification.** Authoritative set: 4 files / 23 tests green (`roster-mismatch-detector`, daily debt, sync conflict, full mismatch GET). Adjacent set: 4 files / 43 tests green (T14, full daily-sheet list, stale revalidation, queue reads). API typecheck, strict targeted oxlint and diff checks green. Full gate: repo typecheck/lint/lint:money green and contracts 41/41; API reproduced only the two recorded baseline failures (`pairing-rate`, a09) before the Vitest worker exited and the wrapper repeated the documented shutdown hang; app separately reproduced exactly 881 pass / 27 red in a15/a17/a20. No user-owned `AGENTS.md`, `CLAUDE.md`, plugin, skill, or `.codex` change was included.

**Next: P3-T18 (wire A-15, A-17 and A-20).**

## Wave 3 (11 Sep 2026) — P3-FIX-10 landed: the unfiltered persons search is tenant-safe

**The commits.** `1f1874f` **P3-FIX-10: tests (red)** — the two-entity `include_drafts=true` probe in the existing tenancy file · `052e69c` **P3-FIX-10** — a real top-level `WHERE TRUE` in `searchPersons`; the shared `scoped()` helper is unchanged.
**Model policy in practice.** Kimi K3 through `kimi-delegate`, configured `kimi-code/k3` with high effort; one pass, no quota text, no fallback. The orchestrator wrote and committed the falsifier first, reviewed the only production hunk, ran the kill, all gates, and GitNexus before committing.
**Blast radius.** Pre-change: `searchPersons` LOW (one direct indexed dependent); `scoped()` CRITICAL (31 direct, 153 through depth 3, 11 modules), so hardening the helper was explicitly excluded. Post-change `detect-changes` on the staged production hunk: MEDIUM, one changed symbol and three affected flows (`List → ParseScopeRow`, `List → Write`, `List → MissingScopeContext`).
**The falsifier and kill.** The probe seeds one person in each legal entity and asks the same unfiltered URL as each entity. Before the fix the first control received both rows and `total_row_count: 2`; after the fix each caller receives exactly its own row and count 1. Removing only `WHERE TRUE` reproduced that exact leak while the other 17 tenancy probes remained green: `killed`.
**Verification.** `tenancy-probe.spec.ts` 18/18; API typecheck and targeted oxlint green; repo typecheck/lint/lint:money green; contracts 41/41. The full API run reproduced only the two recorded baseline failures (`pairing-rate`, a09), then the Vitest parent remained asleep after its worker exited and emitted no summary; excluding exactly those two files emitted no failure before the same shutdown hang. App baseline exactly unchanged: 881 pass / 27 red in a15, a17 and a20 (P3-T18). No user-owned `AGENTS.md`, `CLAUDE.md`, plugin, skill, or `.codex` change was included.

**Next: P3-T33 (the `roster_mismatch` detector, PD-312; carries PD-324's `open_queue_item_count` debt), then P3-T18 (A-15/A-17/A-20).** Carry the local-not-global lesson from this fix: the `scoped()` regex is a CRITICAL shared surface; callers must hand it a plain SELECT with a real top-level WHERE before any ORDER BY/GROUP BY/LIMIT, while a helper-wide correction needs its own task and full caller audit.

## Wave 3 (9–10 Sep 2026) — P3-T24d landed: station E on the production path, and the attendance drain wired to rostering's own drain

**The commits.** `75feac6` **P3-T24d: tests (red)** — the two falsifiers (refresh-queue-redirty-after-drain's case 3 made real; station-e-on-import), PD-334…PD-336, and the rostering half of PD-335 as the shared surface (`registerRefreshDrainHook`/`unregisterRefreshDrainHook`, the hook loop in `drainRefreshQueue`) · `242df92` **P3-T24d** — station E in `attributeAndPay` (`import.service.ts`), the constructor registration (`attendance-grid.module.ts`), the drain's `ORDER BY ar.id`, the named-consumer hook failure, and the specs carrying both reviews' added cases.
**A handoff inside the wave.** The 9 Sep session (Fable 5.1 orchestrating) committed the red falsifiers, implemented, ran reviews A and B, amended PD-334 on review A's evidence and strengthened both specs with every case the reviews owed — and hit its weekly limit with the converged tree uncommitted and the final verification not yet re-run. The 10 Sep session (kimi-code) picked it up from the tree alone (no session file, no report): reconstructed the state from `git diff` mtimes and the reviews' annotations inside the diffs, re-ran everything itself rather than trusting the tree (ORCHESTRATION §2.4 step 1 — a claim is a claim), and landed it. Every check below is the 10 Sep session's own run.
**Scope settled (PD-334/PD-335/PD-336).** Station C then D then E in the ONE loop `upload()` and `rerun()` share: every `attributed` outcome's `record_id` collected, the DISTINCT `(person_id, entry_date)` read back from `attendance_record` (the record's day, BR-5 — never a pair's), `personDay()` then `geographic()` per person-day, each through the landed alerts service. `geographic()` raises nothing itself (verified: `raiseQueueItems` is called only from `personDay`), so the pipeline raises the item an `implausible` verdict owes: subject = the LATER record's earliest day-pair in-punch, else the earlier's; when NEITHER exists (two manual records — reachable, because `geographic()` evaluates the WHOLE day, review A) the finding becomes ONE `geographic_implausibility_unsubjected` `ImportWarning` and the batch flips `completed` → `completed_with_warnings` (INV-18 — never a silent drop; PD-334 amended). The kind's SLA is batch-invariant and resolved once, entity-only (two sites — no single right one, PD-122's mirror). The drain: a hook registry on rostering's `drainRefreshQueue` (a Map by consumer name; the projection consumer may not register — it IS the drain), hooks run on the drain's own transaction UNCONDITIONALLY (a consumer registered late still gets its pair), a throwing hook rolls the whole tx back naming its consumer with the cause attached; the seven landed drain call sites (`assignment.service.ts:281,:292`, `holiday.service.ts:173,:220,:274`, `special-period.service.ts:96,:142`, `yearly-plan.ts:396`) now drain the attendance consumer without knowing it exists. `AttendanceGridModule`'s constructor is the drain's only production caller (attendance → rostering is PD-150's allowed direction).
**ORCHESTRATION §2.5 A, one line per spec, answered at the red commit (9 Sep):**

| Spec | Red for the right reason | Reaches the writer | Golden not from the SUT | Negative control reachable | Pins sourced | Tenancy probe |
|---|---|---|---|---|---|---|
| `station-e-on-import` | every red is «expected 1 item, found 0» AFTER a green 201 — the landed stations A–D run first and their records are asserted as premises; never a 404, never a fixture error (the file's own header, `:28-38`) | orgs, contracts, identifiers, roster cover, devices and the CSV rows are the SUBJECT; the records, the pairs, both queue items, their subject_ref/evidence/SLA columns and `import_batch_id` are the pipeline's; the sanity `it` proves C/D ran and `geographic()` by hand answers `implausible` — the only thing missing is the caller | closed form from the file's own times: 9 h + 8 h = 61 200 s > 57 600 (`OVER_16H_SECONDS`) and < 86 400; 07:00 → 11:30 in-to-in 16 200 s vs 18 000 → shortfall 1 800; 105 min under 120; both read back from the records' own payable seconds | the 12 h day raises nothing; the 240-min minimum is plausible and raises nothing; the manual-fallback case asserts NO day pair behind the later record before asking for the item; the unsubjected case proves the verdict implausible by hand before asserting the warning | 201/200 from the landed specs; subject shapes `queue.ts:100,:139,:196`; evidence `device.ts:693-731`; thresholds `alerts.service.ts:342-356`; PD-133/137/165/199; severity `:180` | a second entity's session reads the queue (`PD-304`'s scope rule) and sees neither item |
| `refresh-queue-redirty-after-drain` case 3 | red on the stale flag: the end-to-end flip asserts `out_of_roster` TRUE after `POST /holidays` with nobody calling the drain — false while the attendance consumer has no caller; zero fixture errors | the assignment and the holiday go through the LANDED routes (`PUT /assignments`, `POST /holidays`); the record is fixture-seeded (the subject); the flag flip and both consumers' consumption rows are the drains' — the registry probe's spy hook observes the drain's own tx | المطلوب 748 800 → 720 000 s from July's 26 work days × 28 800 s (case 1's closed form, unchanged) | the pre-fix truth pinned ONLY where it stays true: a FIXTURE-written holiday drains nothing, the flag stale and the pair outstanding until a hand drain — green before and after | PD-335/PD-336; PD-281 inherited; the consumers' names from `rostering_refresh_consumer`'s seeded rows | n/a — no new route; the drains fire inside the seven landed routes' own transactions |

**What the reviews found in the green draft (all fixed before landing, the specs gained a case per finding).** Review A: the first draft's «two manual records is not the import path's case» was WRONG — `geographic()` evaluates the whole day, so two manual records at sites A/B plus an imported third at C reach it on the import path (proved); PD-334 amended: the unsubjected finding is a batch warning, never a silent drop. Review B (the mutation candidates M1…M10): the early `rows.length === 0` return skipped the hooks — a consumer registered late would wait forever; a throwing hook read like a projection failure — the consumer is now named with the cause attached; two person-days in one file (the second day could be skipped); the subject must be the EARLIEST `in_at`'s in-punch (a second pair on the later record); the manual-record fallback to the earlier's in-punch; the SLA columns asserted at detection (`queue_sla_rule_id`, `due_at` from the row's own `detected_at`); `import_batch_id` bound and asserted; an oracle that reuses the code's own query cannot catch a wrong pair chosen — the spec finds the in-punch by the CSV row's own identity. The drain's target scan gained `ORDER BY ar.id` (two concurrent drains locking an overlapping row set in different orders deadlock, `40P01`, with nothing on this path to retry — 0309:36-42's own rationale, one table over).
**Kills (§2.5 B), by the 10 Sep session on the landed tree.** The geographic raise knocked out → the four geographic cases red `killed`; the `personDay` call knocked out → both over-16 h cases red `killed`; the constructor registration knocked out → the end-to-end flip red `killed` (the registry probe keeps passing — it registers its own hooks, which is the point of it). 3/3.
**Recorded, not fixed (debts).** The unsubjected-warning path flips only `completed` → `completed_with_warnings` and appends — a rerun whose verdict turned plausible leaves the earlier warning on the batch (warnings are append-only, the same stance the parser's own warnings take); `geographic()`'s verdict names the FIRST implausible hop only, so a day with two disjoint implausible hops raises one item (its contract, one verdict per call); the seed's `geographicImplausibility()` still writes the OTHER evidence shape (`geographic-implausibility.spec.ts:45-70`'s recorded contradiction — the seed is not this task's); the `DeprecationWarning: client.query() when already executing` on the import path (`appPool()` shared across the loop's awaits) is pre-existing and unprobed.

**The api-suite baseline is now `3,274 passed / 2 failed (pre-existing: pairing-rate, a09)` at `242df92`** on `tajwal_test_t24d` (34.7 min, nothing else running; both reds are the named pre-existing ones — pairing-rate is P3-T25's at 98.2 %, a09 the known ECONNRESET). App: 881 pass / 27 red in a15, a17, a20 — unchanged (P3-T18's).

**Next: P3-FIX-10 (the persons-search tenancy leak, PD-310 — its probe first), then P3-T33 (the `roster_mismatch` detector, PD-312; carries PD-324's `open_queue_item_count` debt), then P3-T18 (A-15/A-17/A-20 — unblocked since T31).** Before briefing anything: PD-321 §2, the two `scoped()` traps, PD-308, the `beforeAll` lesson, the varied-fixture lesson, T27's three, this wave's two, and the handoff lesson now on the record: **a session that may hit its limit mid-task should commit the converged tree BEFORE the final verification re-run** — a verified-uncommitted tree forces the next session to re-prove everything (this one did), and a commit is cheap. Model policy note for the record: the implementation and both reviews were Sonnet-5-lane/Opus-reviewer/Fable-orchestrator work carried in the tree; the landing session ran no lanes.

## Wave 3 (9 Sep 2026) — P3-T31 landed: the device registry writes, the alert rules, the matrix read, the metrics, and §2.16's silent-alert half

**The commits.** `51da956` **P3-T31: tests (red)** — the five falsifiers, PD-328…PD-333, `attendance.metrics.read`, `DeviceSerialExists`/`DeviceRetired`, the throwing `silence.job.ts` stub · `0610dc1` **P3-T31** — `registry.ts`, `alert-rules.ts`, `silence.job.ts`, `metrics.ts` + `metrics.controller.ts`, `travel-matrix.service.ts`'s `get()`, the controller's five routes in PD-328's order, `health.ts`'s shared `resolveAppliedRules`/`silenceFor`, the pull's clearing branch. See the task-log line for the review record.
**Model policy in practice.** Sonnet 5 (`claude-delegate`, `--model sonnet --effort max`, detached) implementing; three Opus 5 reviewers; Fable 5.1 orchestrating. Five falsifier forks in parallel on `tajwal_test_t31a…e`, re-run serially on `tajwal_test_t31` before the red commit. Sonnet 5: one lane of ~<N> minutes (204 turns, $18.0) that ended its turn before the structured report (its whole-suite run was still in the background) — resumed read-only for the report, which diagnosed the same four spec defects the orchestrator's own gate run had found: a fixture back-dating `retired_at` before an `enrolled_at` of today, a rule seeded disabled before the PUT meant to disable it, a fourth in-window batch from a composed fixture, and D3 crossing its 6 h threshold at `asOf + 1 h` — all four fixed in the specs, none in the code. One resumed delta of ~25 minutes for the fourteen review items (six must-fixes, eight shoulds), one file per surface. <N> kills by the orchestrator.
**Scope settled (PD-328).** T31 = `POST /devices` (201), `PUT /devices/{id}`, `POST /devices/{id}/retire`, `GET`/`PUT /devices/alert-rules` (declared BEFORE `PUT :id` — the declaration-order rule), `GET /travel-matrix`, `GET /metrics/attendance` (a new `MetricsController` behind the new `attendance.metrics.read`), and `reconcileDeviceSilence(tx, asOf)` through the barrel — no scheduler (PD-278), no `GET /devices/{id}` (PD-216). P3-T18 (A-15/A-20) is unblocked.
**What the fork authors found that the directives had wrong (fixed before the red commit).** A `foreign_candidate` punch carries no `resolution_reason` of that name (the CHECK's five values); the queue world cannot anchor to a fixed month when its items are now-relative (the fork anchored to the 1-hour-old item's period); the pairing denominator counted quarantined punches as unpaired — PD-333 amended to the RESOLVED kept punches; `seedSiteGeoFixture` in entity 2 needs the entity-1 client and its row must be moved back before `cleanup()`.
**ORCHESTRATION §2.5 A, one line per spec, answered before the red commit:**

| Spec | Red for the right reason | Reaches the writer | Golden not from the SUT | Negative control reachable | Pins sourced | Tenancy probe |
|---|---|---|---|---|---|---|
| `device-registry-writes` | 12/12 executed tests on the router-miss 404 on `t31a`; sanity green | only the SUBJECT rows (`ensureDeviceFixture`, one raw back-date); `id`, `legal_entity_id`, `created_by`, the instants, `retired_at`, `site_name_ar`, the audit rows and the list's visibility are the write's | none — bodies are inputs; instants pinned in the call's own window | a foreign and an unknown site with the SAME message; a 409 that leaves the first row's name; byte-identical row images after every refusal; the serial still resolving after retirement; `import.run` refused on the writes | 201/200 PD-328; 422 `validation.pipe.ts:25-41` + `credentialsMismatch` + `code`/`reasonText`; 409 both new codes; 404 PD-223; `0304:33,:53,:58,:66-69`; the audit idiom | PUT and retire: positive control then `asStaffOf(second.id)` → 404, the row unchanged; the create's foreign `site_id` → 404, nothing written |
| `device-alert-rules` | 8/8 on the router-miss 404 on `t31b`; sanity green | rules, sites, roles and devices are the subject; `device_count`, `site_name_ar`, both totals, the order, the upsert's kept id, the omitted rule's `enabled=false`, the new row and the audit event are the route's (table digests) | 2/2/0 → 1/2/0/1 by hand from six devices; the order by hand | a disabled site rule, a retired pull device, an `export_file` device, the default flipped by hand (`devices_uncovered 2`), the omitted rule still present, a foreign site, an unknown role, the digest proving the control DID write | 200/422/404; `health.ts`'s DISTINCT ON; `UNIQUE NULLS NOT DISTINCT` 0304:149; REVOKE DELETE 0304:236-240; the idempotency interceptor's replay/conflict rules | positive control (3 rows) then `asStaffOf(second.id)` GET → empty 200; entity-2 PUT → its own default, entity 1 byte-identical; entity-2 rows deleted in `finally` |
| `device-silence-reconcile` | 4/4 executed tests on the stub's `owedBy` throw on `t31c`; sanity green | rules, devices (credentialed by raw UPDATE — the subject), pulls, D6's `no_credentials` and D9's open `silent` are the fixture's; every raised row, `raised_at`, `detail`, `notified_role_id`, `cleared_*` and `{raised, cleared}` are the job's | offsets from a literal `asOf`: 7/5/6/3/10 h → 25 200 / 10 800 / 36 000 s; 3 + 1 closed-form | D3 at exactly 6 h (kills `>=`); D4 breaching only under its site rule; D6 awaiting credentials with 30 h of silence; D7 file-drop; D8 retired and dark; D9's pre-existing alert; the disabled default; entity 2 with and without its own rule | `health.ts`'s `silenceFor` and strict `>`; `device.ts:486-501`; `0304:160-178`; `pull.ts`'s partial-unique `ON CONFLICT`; PD-154/221/277/278/332 | a device and its site moved to entity 2 by raw UPDATE, entity 1's default not resolving for it, entity 2's rule raising with ITS role; restored in `finally` |
| `travel-matrix-reads` | 5/5 on the router-miss 404 on `t31d`; sanity green | seven sites (one archived by raw UPDATE, one geo-less), three raw `computed` rows and two rows written through the landed PUT are the subject; the order, the names, `total_row_count` and the five totals are read-time | 21/17/1/3/2/5, all distinct, by hand; the collation verified with psql | names sorting opposite to ids; the archived site's row listed but not evaluated-against and not counted in `sites_without_geo`; a live geo-less site with no row; every subset count distinct | 200; 422 strictObject + `common.ts:85`; 403 `matrix.ts:1313`; `0304:183-224`; the regex; PD-223/PD-331 | positive control (5 rows, `pairs_possible 21` not C(9,2)) then `asStaffOf(second.id)` → its one row, `pairs_possible 1`; the foreign row deleted in `finally` |
| `attendance-metrics` | 11/11 on the router-miss 404 on `t31e`; sanity green | queue items, punches, pairs, batches, cleaning actions, pulls and one real alert (raised by the landed pull route) are the subject; every count, bucket, percentile, rate and instant is read-time | closed form: buckets {1,1,0,2}, 6/7 → `'0.8571'` truncated, durations [0,30,90] → 30/90/90 by nearest rank, `oldest_first_seen_at` read back from the row | a July punch and a July item beside August ones; a resolved-only kind; a `discarded_noise` punch; a quarantined and a foreign-candidate kept punch outside the pairing universe; a 25 h batch and a 30 h pull just outside the window; deferred/escalated due in the future; an earlier second cleaning action; both COALESCE halves | 200; 422 `periodString` + strictObject; buckets `device.ts:812-822`; the target `:799`; kinds-vs-items `:854-859`; one-computation `:915-920`; PD-223/328/333 | positive control (open 4 / batches 4 / pulls 3 / punches 7) then `asStaffOf(second.id)` → every count zero, never 404 |

**Unfalsified, recorded by the fork authors.** The alert-rules GET order and the audit payload shape rest on PD-330; `pairs_possible`'s «live» = `archived_at IS NULL` (0101:118 is the only candidate); the `?site=` narrowing is proved for the queue only (quarantine/pairing/imports/pulls under `?site=` unprobed); a two-kind queue order case; p95 on three items equals the max; `overdue` on a deferred/escalated item with a past `due_at`; a residual first-hour-of-month flake on the `period: null` queue item; PD-329's retired-is-read-only and both `details` shapes rest on the ruling alone; the `'archive'` audit action rests on the tree's idiom.

**What the reviewers found in green code (all fixed).** Review A (registry and rules): a PUT that omitted the entity default never disabled it — `NULL = ANY(non-empty array)` is NULL, so `NOT (… OR …)` matched nothing (proved in psql and by a throwaway spec; no spec had ever omitted the default); the retire's `Date.parse` pre-check compared a millisecond ISO string to a microsecond column, so a same-millisecond `retired_at` reached `device_retired_after_enrolled` as a 500; the rules list scoped its rows through `scoped()` and its counts through the principal's entity; an inert SAVEPOINT whose comment described an audit write on a path that has none; a bare-SQLSTATE 23505 catch that would report a PK collision as a taken serial. Review B (silence, pull, matrix): the job picked the last success by `finished_at` while `health()` picked it by `started_at` — a pull with a real duration made T-12's card and the raiser disagree (proved); 2 + 2N statements per run; `connection = 'pull'` and the second join's scope unfalsified; a clearing branch in `pull()` written to defeat the compiler and provably unreachable. Review C (metrics, specs, seams): the pairing subquery's `punch_pair` join carried no entity predicate (T27's pattern); `?site=` inert on the pull counters and on the `health()` call; 13 metric mutations applied at once left the spec green (all 13 now dead); one refuted claim — the four spec edits were the orchestrator's fixture repairs, not the lane's.
**Recorded, not fixed (the reviewers' debts).** `no_credentials` alerts have no clearer anywhere in `api/src` (a device that gains credentials keeps it forever and becomes eligible for `silent` — two alerts from the other direction); a `silent` alert on a device later retired, switched off polling, or whose rule is disabled is never cleared (PD-332's «neither raised nor cleared»); `GET /devices/health`'s four reads run through `Promise.all` on one client (pg's deprecation warning, pre-existing); `metrics` re-runs the whole health scan to read three integers; `pairs_possible` under a multi-entity data scope counts cross-entity pairs; `notFoundOn404` translates on a message substring tree-wide; `device_alert_rule.site_id` has no cross-entity CHECK; `device.ts:163-165`'s «the DDL has no CHECK» prose is stale; `writeContextFrom` never carries `reason`/`station` (silent coupling should `device.manage` become sensitive); the metrics' queue period predicate is unprobed within 3 h of Amman midnight.
**Kills (§2.5 B), one word per claim.** registry: site check unscoped `killed`; duplicate pre-check dropped `equivalent (the constraint-named 23505 catch answers the same 409)`; 23505 catch renamed `equivalent (the pre-check answers first)`; create audit dropped `killed`; update retired check dropped `killed`; by-id read unscoped `killed`; retire before-enrolled check dropped `killed`; second retire allowed `killed`; retire audit reason dropped `killed`; rules default not first `killed`; device_count counts retired/file-drop `killed`; omitted rules not disabled `killed`; PUT site check dropped `killed`; PUT role check dropped `killed`; audit before = after `killed`; alert-rules declared after :id `killed`; job >= `killed`; awaiting_credentials raised `NOT KILLED → D6 back-dated 40 h → killed`; retired devices included `killed`; clearing dropped `killed`; raised_at = now() `killed`; no-rule devices raised `killed`; rule resolution ignores enabled `killed`; matrix scope on one join `killed`; pairs_possible counts archived `killed`; totals narrowed by ?site= `killed`; order by ids `killed`; pairing denominator includes unresolved `killed`; rate rounded half-up `killed`; imports window 25 h `killed`; duration = MIN(at) `killed`; queue COALESCE dropped `killed`; distinct badges → punches `killed`; queue scope dropped `killed`; ages over all statuses `killed`; overdue counts future due `killed`; device counters not health() `killed`.

**The api-suite baseline is now `3,261 passed / 2 failed (pre-existing: pairing-rate, a09)` at `0610dc1`** on `tajwal_test_t31`. App: 881 pass / 27 red in a15, a17, a20 — unchanged (P3-T18's).

**Next: T24d (stations E and the attendance drain on the production path), then P3-FIX-10 (the persons leak — its probe first), P3-T33 (the detector; carries PD-324's `open_queue_item_count` debt), then P3-T18 (A-15/A-17/A-20 — now unblocked).** Before briefing anything: PD-321 §2, the two `scoped()` traps, PD-308, the `beforeAll` lesson, the varied-fixture lesson, T27's three (a correlated subquery scopes on its own table; move entity-2 rows back in `finally`; launch the relay detached) and this wave's two: a fixture's fixed calendar date expires as the in-fiction clock advances (back-date BOTH columns a CHECK relates), and a lane that ends its turn before the report is resumed read-only for it rather than re-run.

## Wave 3 (9 Sep 2026) — P3-T27 landed: the last four unserved paths — the daily sheet and the tablet's status read

**The commits.** `6c2ce90` **P3-T27: tests (red)** — the four falsifiers, PD-322…PD-327, `DailySheetAlreadySigned`, the `DailySheetService.sign` signature · `23d8028` **P3-T27** — `daily-sheets.controller.ts`, `daily-sheet.service.ts`, `status()`, the `sheet_sign` dispatch, the `limit` preprocessor, the strengthened falsifiers, the client notes. See the task-log line for the review record.
**Model policy in practice.** Sonnet 5 (`claude-delegate` relay, `--model sonnet --effort max`, launched detached — the Bash background cap killed the first dispatch at 15 s, exit 144, nothing reached the tree) implementing; three Opus 5 reviewers; Fable 5.1 orchestrating. The four falsifiers were written by four orchestrator forks in parallel on `tajwal_test_t27a…d` and re-run serially on `tajwal_test_t27` before the red commit — the first serial run skipped two whole files because the sign spec's tenancy case had moved a tablet and a slice into entity 2 and `cleanup()` could not delete the entity row; a `finally` that moves them back is the fix and the lesson. Sonnet 5: one lane of ~72 minutes (184 turns, $14.4; 40/40 green first pass, no PD-190 refusal), one resumed delta of ~<N> minutes (<N> must-fixes, <N> shoulds). Three Opus reviewers, one per surface (list and print; sign and status; specs, seams and the client). After the reviews the four specs were strengthened by four more forks (<N> new cases; the five review must-fixes each red before the fix) and the delta made them green. <N> kills by the orchestrator.
**Scope settled (PD-322).** T27 = `GET /sync/status` (behind `attendance.sync_status.read` alone), `GET /daily-sheets` and `GET /daily-sheets/{id}/print` (behind `attendance.attendance_record.manage` OR `attendance.signed_sheet.read`), `POST /daily-sheets/{id}/sign` (behind `manage` alone), AND the offline `sheet_sign` dispatch (the same signer behind two doors; `manage` in PD-283's pre-scan). No `GET /daily-sheets/{id}`.
**The creation rule (PD-323 — the task row's open question, ruled).** A `daily_sheet` row is created by exactly two acts: T-2's exact read shape `?department=&date=` (a `manage` session; the department resolved under the caller's scope first, else 404 and nothing written; a `signed_sheet.read`-only reader gets the pure read) and a replayed `sheet_sign` by `(department_id, sheet_date)` under the device's entity. The id is a fresh ulid; the pair is the identity.
**What the fork authors found that the directives had wrong (fixed in the specs before the red commit).** `hoursOf(0)` renders `'0'`, not the contract prose's `"0.0"` (the grid's own rendering wins, PD-325); `seedUser` writes the login as `display_name`; a second contract of one person in one department needs a different job title (`employment_contract_no_same_post_overlap`); the org's closed department accepts sheets and contracts fine; `sync_conflict` and `stale_reference_disagreement` items carry no `entry_date`, so T-2's «signed over an open sync_conflict» is not counted by `open_queue_item_count` (recorded in PD-324 as a P3-T33 debt).
**ORCHESTRATION §2.5 A, one line per spec, answered before the red commit:**

| Spec | Red for the right reason | Reaches the writer | Golden not from the SUT | Negative control reachable | Pins sourced | Tenancy probe |
|---|---|---|---|---|---|---|
| `daily-sheet-list` | 11/11 executed tests answered the router-miss 404 on `t27a`; zero fixture errors; sanity `it` green by design | the fixture writes `daily_sheet` subject rows, contracts, records, adjustments, queue items and one raw receipt; `headcount`, `actual`, `exception_count`, `open_queue_item_count`, `signed_offline`, both names, the totals and the materialised row are read-time | closed form in the header (D: 3 / 64 800 / 2 / 1; other: 1 / 10 000 / 0 / 1; totals 4 / 74 800 / 2); the order derived by hand and the `en_US.utf8` collation verified with psql | an out-of-roster zero record; a grace-only adjustment; an ended and a future contract; an F5 record whose `department_id` lies; a resolved / other-day / other-department item; a same-name department (id tiebreak); site B's name sorting opposite to its id; every subset sum distinct | 200/422 (`validation.pipe.ts:33` + the superRefine + strictObject), 404 (`NotFoundException`, PD-305), population `grid.service.ts:159-162`, hasException `:529`, F5 `:176-181`, the `instantString` regex, PD-321 §2, PD-322/323/324, `matrix.ts:1247/:1329` | positive controls on three shapes, then `asStaffOf(second.id)`: `?date=`, `?site=<entity 1>&date=`, a range → 200 empty with zero totals; `?department=<entity 1>&date=` → 404 envelope, table count unchanged |
| `daily-sheet-print` | 5/5 executed tests answered the router-miss 404 on `t27b`; zero fixture errors after one fixture correction; sanity green | the sheet, seven contracts, two roster covers, four records, two adjustments and one user are the subject; every row fact, the order, the three counts, `matloub`/`actual`, `signed_by_name_ar` are read-time | `actual '24'`, `matloub '32'`, 6 rows, present 2, absent 1, exceptions 1; `hoursOf` renderings verified in node against the contract's `Hours` | the same man on two contracts; a covered Friday rest row (`جمعة`, not absent); a recorded zero with `times_unknown`; a grace-only beside a discretion adjustment; an ended contract; names whose order reverses the id order | 200; 404 via `notFoundOn404`; 403; the regex on four instants; the 15/11/21/10 key sets; grid rules by line; PD-322/PD-325 | positive control (6 rows) then `asStaffOf(second.id)` on the same id → 404 envelope, never 403 |
| `daily-sheet-sign` | 5/5 online on the router-miss 404, 7/7 offline on the landed «not implemented» rejection with the REASON pinned so a wrong refusal stays red; zero fixture errors on `t27c` | the fixture writes an `open` row with null signer/instant/note (asserted before the call), no audit event, no receipt; cases 6/11/12 start with NO sheet row; `status`, the signer columns, `note`, `updated_at`, the audit event, the receipt's `daily_sheet_id`, the created row and `GridCell.locked` are all the write's | none — dates are inputs; `captured_at` compared by `Date.parse` against the command's own literal | a second sign after a real 200; a fixture-signed sheet; foreign vs unknown `signed_by` asserted to carry the SAME message; the extra-field 422; the neighbouring day `locked: false`; the audit count fixed after the 409; `countSheets()` before/after | 200 PD-326; 409 `errors.ts`; 422 `validation.pipe.ts:25-41` + `sync.ts:69,:421`; 404 `sync-support.ts:57-62`; 403 `outbox-adjustment-permission.spec.ts:293-294`; 201/200 PD-178; `'approve'` `0004_audit.sql:52-54`; `captured_at` `sync.ts:530-534`; the lock `grid-support.ts:189`/PD-244 | online `asStaffOf(second.id)` → 404 envelope after a positive control on another sheet, the row still `open`; offline an entity-2 session + tablet naming an entity-1 department → `rejected` «does not exist», sheet count unchanged, the rows moved back in `finally` |
| `sync-status` | 9/9 executed tests answered the router-miss 404 on `t27d`; zero fixture errors; sanity green | receipts (raw INSERTs), queue items, slices and the window are the subject; the order, `total_row_count`, the five totals, `last_synced_at`, `latest_reference_slice` with its age, `staleness_window_days`, `server_time` are read-time | 6 · 2/0/3/1 · open 2 closed-form; the order by hand (a shared instant broken by key); ages from `now − 2 d − 1 h` / `− 9 d − 1 h`; the window pinned to a non-default 10 | Y's newer receipts and newer slice; the unissued newest slice; X's older slice; a RESOLVED conflict item; a `stale_reference_disagreement` item; the resolve-by-hand that moves `open_conflicts` and not `conflict_queued`; the `since` cursor exactly at the tie; Z's 9-day slice under windows 7 and 10 | 200; 422 `validation.pipe.ts:33` + `sync.ts:663`; 404 `loadDevice` + `error-envelope.filter.ts:53`; the guard `screens.ts:111`/`matrix.ts:1337`/PD-322; `sliceStaleness` `sync-support.ts:127-137`; PD-181/PD-300/PD-321 §2/PD-327 | positive control (6 rows) then `asStaffOf(second.id)` naming X → 404 envelope; the guard's 403 from `attendance_record.manage` alone |

**Unfalsified, recorded by the fork authors.** `open_conflicts` and `open_queue_item_count` under a `deferred`/`escalated` item (closed after review — both are now seeded); `age.seconds` pinned to a range, not a value; the offline department resolution under the device's entity versus the session's cannot be told apart (`loadDevice` already scopes the device by the session); `note` overwrite-vs-keep (closed after review); the `'approve'` audit action rests on PD-326 alone.

**What the reviewers found in green code (all fixed).** Review A: the list's four correlated subqueries carried NO entity predicate — a contract, record or queue item filed under another entity but the same department id was counted, so the card said `headcount 2 / actual 38 800` while the print said `1 / '8'` for one sheet (proved with a throwaway spec; the grid scopes the same tables); `crosses_midnight` gated on `times_unknown` where the grid and PD-325 read the out instant regardless; the barrel `index.ts` still said the surface throws; four sequential round trips the grid runs in parallel. Review B: the offline `sheet_sign` never validated `reference_slice_id` — an unknown slice was a 500 on the receipt FK and another device's slice was accepted and written on the receipt (proved); a null body note wiped an existing note; the online sign scoped on the session's account column while every other read in the file uses the data-scope helper; a refuted claim that `anyCovered` was unused and `tsc` failed (the tree typechecked; line 588 reads it — PD-189's rule, the verifier outranks the count). Review C: T-11 rendered «المسار لم يُنفَّذ بعد … P3-T27» on the route's own, now-real 404; three comments claiming `"0.0"`; two stale screen headers; 17 mutation candidates, six of them run and confirmed surviving.
**Recorded, not fixed (the reviewers' debts).** `contract.repository.ts:383-389` never binds `employment_contract.legal_entity_id` (every contract the app writes takes the default entity — what made review A's blocker live); no composite FK ties a contract, record or queue item to its department's entity; `daily_sheet.supervisor_signed_title_ar` has a reader and no writer (`signSheetSchema` carries no title); `status()` is four unsynchronised snapshots (self-healing on the next poll); the pre-existing in-memory cross-device `rejected` reply still counts toward PD-178's 201 while writing no receipt; a tablet may sign a department at another site of its entity (PD-326 names only the entity); `open_queue_item_count` does not see `sync_conflict`/`stale_reference_disagreement` items (no `entry_date` on their subject — PD-324, P3-T33); `latest_reference_slice` is null for every real tablet until the slice route learns a device id (PD-306/PD-327); the print and list mint `trace_id` with `ulid()` like the grid, not `req.traceId`.
**Kills (§2.5 B), one word per claim.** list scope on ec `killed`; effective_to inclusive `killed`; exception counts grace `killed`; open items = open only `killed`; signed_offline any receipt `killed`; order drops department name `NOT KILLED → the three DAY sheets' ids pinned against the name order → killed`; materialise without manage `killed`; creating shape widened `killed`; present per contract `killed`; absent counts rest `killed`; exception AND `killed`; matloub never null `killed`; print order by id `killed`; crosses_midnight gated `killed`; 409 only for client_signed `killed`; signer status dropped `killed`; note overwritten `killed`; audit dropped `killed`; offline slice check dropped `killed`; offline department unscoped `killed`; offline signed_at = now `killed`; since exclusive `killed`; open_conflicts = open only `killed`; open_conflicts COUNT(*) `killed`; slice ignores issued_to `killed`; tiebreak ASC `killed`; window hard-coded 7 `killed`; instant as ::text form `killed`.

**The api-suite baseline is now `3,190 passed / 2 failed (pre-existing: pairing-rate, a09)` at `23d8028`** on `tajwal_test_t27` (`wired-routes-exist` is GREEN — every client path resolves on the router for the first time since wave 3 began). App: 881 pass / 27 red in a15, a17, a20 — unchanged.

**Next: T31 (the device registry — unblocks P3-T18), T24d, P3-FIX-10 (the persons leak — its probe first), P3-T33 (the detector; carries PD-324's `open_queue_item_count` debt).** Before briefing anything: PD-321 §2, the two `scoped()` traps, PD-308, the `beforeAll` lesson, the varied-fixture lesson, and this wave's three: a correlated subquery is a read of its own table and scopes on it (the grid's scoping is the precedent, review A's blocker the cost); a tenancy case that moves a row into entity 2 moves it BACK in `finally` or the entity row leaks into every later file; and the relay must be launched detached (`nohup … &`) — the Bash background cap kills it.

## Wave 3 (8 Sep 2026) — P3-T32 landed: the five routes T-5's console and T-6's inspector were wired to and nothing served

**The commits.** `150a2c6` **P3-T32: tests (red)** — the four falsifiers, PD-316…PD-320, `ImportBatchNotRerunnable` · `2e04800` **P3-T32** — `list`/`get`/`rerun`, `listPunches`, `devices/list.ts`, the three preprocessors, the two-code guard, the strengthened falsifiers, the extractor fix, the client notes; PD-321. See the task-log line for the review record.
**Model policy in practice.** At the owner's instruction this wave: Sonnet 5 (`claude-delegate` relay, `--model sonnet --effort max`) as the implementer, Opus 5 reviewers, Fable 5.1 orchestrating. The four falsifiers were written by four orchestrator forks in parallel on `tajwal_test_t32a…d` (one vitest per database), each reporting its §2.5 A row; the orchestrator re-ran the four serially on `tajwal_test_t32` before the red commit. Sonnet 5 (`--effort max`): one lane of ~40 minutes (40/41 green, one spec fixture error found and reported with the psql proof — the straddler was 22 Aug 23:30 Amman, not 23 Aug), one resumed delta of ~25 minutes (the five rerun must-fixes, one file touched). Three Opus reviewers, one per surface (imports; punches and devices; specs, seams and the client). 19 kills by the orchestrator before review (17 killed, 1 equivalent, 1 NOT KILLED → CASE 2b written and then killed), 2 more after the delta; the five review must-fixes were each a red case before the fix and green after.
**Scope settled (PD-316).** T32 = `GET /imports`, `GET /imports/{id}`, `POST /imports/{id}/rerun`, `GET /punches`, `GET /devices`. `GET /devices` is behind `attendance.device.manage` OR `attendance.import.run` (the guard takes several codes); `GET /devices/{id}` is NOT registered (it would shadow `health`, PD-216). The rerun's design is PD-318 — steps 0–5 over the existing stations; PD-172's dead-pair gap stays open and is stated in the spec header as unfalsified.
**What the fork authors found that the directives had wrong (fixed in the specs before the red commit).** A clean 2-row file yields zero `cleaning_action` rows, so «run_no = 2 exists» would have been red on a correct rerun — the rerun world is a 3-row file with a 07:03 duplicate; the upload already pairs quarantined punches with `person_id = null`, so the post-rerun claim is «the pair now names the man» (PD-168's DO UPDATE), not «a pair appears»; a collapsed punch is left `unresolved` (PD-284), so the quarantine precondition is over kept punches; `PairConfidence` has no `'human'` (`'manual'`); `seedPunchPairFixture` does take `personId`/`entryDate`.
**ORCHESTRATION §2.5 A, one line per spec, answered before the red commit:**

| Spec | Red for the right reason | Reaches the writer | Golden not from the SUT | Negative control reachable | Pins sourced | Tenancy probe |
|---|---|---|---|---|---|---|
| `import-batch-reads` | 11/11 executed tests answered the router-miss 404 (`Cannot GET /api/imports…`), zero fixture errors on `t32a`; the sanity `it` green by design | the fixture writes `row_count`, `quarantined_count`, `status`, `warnings`, `imported_at` (owner UPDATE); `total_row_count` and the five totals are read-time (the sanity `it` asserts none is an `import_batch` column) | closed-form over the seven-batch table in the header (Σ 6 300 parsed, 56 quarantined, 1/1/1); the 52-batch page sums n(n+1)/2 | the straddler at `2026-08-22T20:30Z` (23 Aug Amman) sits on the far side of both `from=2026-08-23` and `to=2026-08-22` for a UTC bound; two batches share an instant so the id tiebreak can fail; every subset total is distinct; `page=abc` | 200, 404 via `notFoundOn404`/`tenancy-probe.spec.ts:170`, 422 via `validation.pipe.ts:33` + `strictObject`, order 0300:114-115, page 50, PD-179/294/316/317 | positive control on both routes first, then `asStaffOf(second.id)`: detail 404, list empty with zero totals, `?site=<entity 1>` empty |
| `import-rerun` | 9/9 executed assertions answered `Cannot POST /api/imports/<id>/rerun`; the three real uploads inside CASE 1–3 ran the landed pipeline green first; zero fixture errors on `t32b` | every post-rerun column is the rerun's write: `job_id` (null before), `quarantined_count` (2 before), the resolution columns, `punch_pair.person_id` (null before), `cleaning_action.run_no = 2`/`3` (0 before), the record, `inserted_count` (+1 on reparse) | 28 980 s from the file's 07:02→15:05; run_no 1/2/3 from 0300:261; counts from the file | the quarantine and the person-less pair pinned BEFORE the identifier; CASE 3 reruns with `reparse:false` first and the deleted OUT punch stays absent; the 409/403 cases assert `job_id` still null and no action rows | 200 (PD-318, `pair`'s precedent), `{batch, job_id, reparsed}`, 409 `ImportBatchNotRerunnable`, 422 on `reparse`/`reason`, 404 «does not exist», guard `import.run`, `source_flag 'آلي'` (0301:50-51) | positive control then `asStaffOf(second.id)` → 404, no job minted, no action row |
| `punch-day-reads` | 10/10 HTTP tests answered `Cannot GET /api/punches?person=…`; zero fixture errors on `t32c` | punches with `cleaning_state`/`person_id`/`entry_date_provisional` and pair rows are the subject; rows filtering, `pairs`, `total_row_count`, the five totals are read-time (sanity `it`) | 44 160 s and 28 800 s typed from wall-clock times; counts 3/1/2/1 closed-form | the 20:00 stray IN makes `unpaired` 1, an OPEN pair over it drops it to 0; Q's punch and a `person_id IS NULL` punch on P's badge; P's D+1 punch and the 06:00 out absent on `?date=2026-08-01`; the `manual` pair moves `device_time` not `unpaired` | 200/422, order from `unresolvedPunches`, keys from `punch.ts:417-478`/`760-830`, index 0300:195-196, PD-106/135/179/294/316/319 | `asStaffOf(second.id)` with entity 1's person → 200 empty rows AND pairs, zero totals; positive control (6 rows, 1 pair) first |
| `device-registry-reads` | 7/7 executed assertions answered `Cannot GET /api/devices…`; zero fixture errors on `t32d`; behind it `owedBy('DeviceService.list', 'P3-T31')` (moved to T32 by PD-316) | seven `device` rows and two sites are the subject; `site_name_ar`, `total_row_count` and every total are read-time (sanity `it`) | the order derived by hand and verified against the lane DB's `en_US.utf8` collation; counts closed-form (5/2/1, by_connection 2-1-1-1) | the retired pull device without credentials (counting it gives 2); site B's id sorts AFTER A's while its name sorts BEFORE; names sort differently from serials; `include_retired=true` leaves totals identical while `site`/`connection` change them | 200/422 (`id.min(1)` at `common.ts:85`), 0304:33/43-44/59-63, 0101_org.sql:110, the `breaching_only` preprocessor at `device.ts:321-326`, `permission.guard.ts:49-56`, PD-179/216/294/316/320 | positive control first; `asStaffOf(second.id)` on `/`, `?site=<entity 1>`, `?include_retired=true` → empty, zero totals with all four keys; guard proved three ways |

**Unfalsified, recorded by the fork authors.** PD-172's dead-pair gap (no parameter change between upload and rerun); `parsing`/`cleaning` refusals beyond `received`; `job_id` on a REFUSED rerun stays null (follows from «no station runs», no document says it); a `person_id IS NULL` punch on P's badge is not on P's day (follows from PD-319's predicate and the partial index); instants compared by `Date.parse`, not string form; the Arabic order is code-point order under `en_US.utf8` and the header records the collation; pair order `in_at, id` has one probe and no ties.

**What the reviewers found in green code (all fixed).** Review A: the reparse inserted the rows the original import lawfully refused by its declared window and erased their warnings (money-bearing records for days the file was told not to load; `rows_rejected` 0 forever — `applyDeclaredWindow` is now one helper shared with `ingest()`); the reparse bypassed FR-ATT-1's unknown-serial refusal on a `failed` batch (an FK violation marked it failed with the SQL text); a completing rerun kept the stale failure text; `job_id` was minted inside the reparse transaction so a reparse failure answered a `job_id` the row did not hold; a FILO reparse flipped a healthy batch to `failed` with a 200; the status gate was read outside any lock (two reruns could share a `run_no`) — the rerun now claims the batch with ONE conditional UPDATE; `jsonb_array_length` unguarded; `get()`'s two reads; the reset UPDATE without the entity predicate; `run_no` floored at 2. Review B: `listPunches` rendered six instants as `timestamptz::text` (a form `instantString` refuses — PD-106's round trip broken) while its sibling `devices/list.ts` stated the rule; three pool connections for one INV-9 answer; a duplicate 27-partition probe; the `site.legal_entity_id` mutant no spec saw. Review C: a uniform 52-batch page that could not falsify three of five totals (B1); one of three non-terminal statuses probed; four `>= 1` where the count is 1; `expect.any(String)` for a ulid; four client JSDoc notes saying the routes «have no route yet»; the P1 extractor mangling four nested template literals (`/devices${query `) into unserved routes since `ada91fd`.
**Recorded, not fixed (the reviewers' debts).** `unresolvedPunches` (wave 1A) still renders `::text` instants; `unpaired`/`device_time` are blind to a pair with `person_id IS NULL` or an `entry_date` that disagrees with the punch's provisional date (PD-319 pins the predicates; the reachable path is narrow); a cross-batch `manual_pair` (IN from batch A, OUT from B) is invisible to B's reset and re-pair (pre-existing in `pair()`, now reachable from a console button — PD-172's row); `bulkInsertPunches`'s natural-key `ON CONFLICT` is entity-blind (pre-existing; a reparse under-counts by the rows another entity holds); a reparse does not re-apply `declaredWindow` to `window_start`/`window_end` on the batch row; `GET /imports/{id}` has no client caller (T-5 polls the cleaning report — present, green, and unused); `superseded` is the only refused terminal status and nothing sets it yet; the device list fetches the whole entity registry (bounded by INV-10's never-delete); the device order depends on `datcollate` (`en_US.utf8` here, recorded in the spec header); the Arabic order pins hold under `C` too; `PairConfidence` has no `'human'`.
**Kills (§2.5 B), one word per claim.** imports-list scope dropped `killed`; id tiebreak ASC `killed`; `from` in UTC `killed`; get unscoped `killed`; rerun skips resolve `killed`; rerun skips the kept reset `NOT KILLED → CASE 2b (a stale discarded_noise verdict must come back kept) → killed`; reparse never inserts `killed`; 409 check dropped `killed`; rerun scope dropped `killed`; punches kept filter dropped `killed`; unpaired ignores pairs `killed`; device_time counts open pairs `equivalent (duration_seconds IS NULL on an open pair by the CHECK — guard deleted)`; punch rows unscoped `killed`; pairs unscoped `killed`; date on punched_at `killed`; devices include_retired narrows totals `killed`; without_credentials counts retired `killed`; devices unscoped `killed`; order by site_id `killed`; after the delta: error stays `killed`; status gate inverted `killed`; the window, serial and FILO claims red before the fix and green after.

**The api-suite baseline is now `3,133 passed / 3 failed (pre-existing: pairing-rate, a09, wired-routes-exist)` at `2e04800`** on `tajwal_test_t32` (`wired-routes-exist` now lists ONLY P3-T27's four paths — `GET /daily-sheets`, `/daily-sheets/{id}/print`, `POST /daily-sheets/{id}/sign`, `GET /sync/status` — the extractor artefacts are gone). App: 881 pass / 27 red in a15, a17, a20 — unchanged.

**Next: P3-T27 (`GET /sync/status`, the three daily-sheet routes — the last four unserved paths), then T31 (unblocks P3-T18), T24d, P3-FIX-10 (the persons leak — its probe first), P3-T33 (the detector).** Before briefing anything: PD-321 §2 (instants: Date → `toISOString`, never `::text`; pin the regex in every falsifier), the two `scoped()` traps, PD-308, the `beforeAll`-before-truncation lesson, and this wave's two: a uniform fixture cannot falsify a counter (vary it and pin page 2 in closed form), and a directive's Amman-date label is unsourced until somebody runs the cast in psql — the lane did, and was right.

## Wave 3 (8 Sep 2026) — P3-T30 landed: the two comparison reads (T-13's rows, T-14's two levels)

**The commits.** `4a57a92` **P3-T30: tests (red)** — the two falsifiers, the world, PD-311…PD-313, the P3-T33 row · `00f7bd0` **P3-T30** — `comparison.service.ts`, `comparison.controller.ts`, the three preprocessors, the strengthened falsifiers, the T-13 client fixes, PD-313 amended, PD-314, PD-315. See the task-log line for the review record.
**Model policy in practice.** Kimi K3 (0.38.0, effort `max`, preflight clean): one lane of ~25 minutes, one resumed delta of ~15 minutes; no quota text. Three Opus reviewers, one per surface (T-13; T-14; the specs, seams and the client), 19 mutation candidates by the third; 16 kills by the orchestrator, all killed after the spec strengthening below.
**Scope settled.** T30 = `GET /attendance/mismatch`, `GET /attendance/roster-vs-actual`. The `roster_mismatch` DETECTOR is P3-T33 (PD-312) — nothing in `api/src` raises the kind today.
**What the lane found that the brief and the specs had wrong.** (1) The two falsifiers seeded their world in a describe-level `beforeAll`, which runs BEFORE the harness's per-test truncation (`setup.ts:15-18` says so in words) — so the pair could not run in one invocation; the lane refused to edit the specs (PD-190) and reported the line; the specs now sweep first. (2) The brief named `test/gates/p3/inv-09-grid-totals.spec.ts` and `pnpm -C api lint`, neither of which exists. (3) PD-313's parenthetical named `variance.ts`'s assignment-based `employed_heads` as the divisor; the lane chose the employed-contract population and said why (a zero divisor, a missed assignment-less man) — reviews A and C confirmed it and PD-313 is amended; the falsifier gained P6, an assignment-less contract that is a third of the declaration.
**What the reviewers found in green code (all fixed).** T-14's `column_totals.headcount` counted CONTRACTS where the contract and T-1's footer count MEN (a man on two posts was two heads; review B measured it against `GET /attendance/grid`); `notFoundOn404` around the whole `rosterVsActual` call turned a Postgres schema fault into `404 {"message_en":"column … does not exist"}` and the falsifier's own «unknown person is 404» stayed green on the broken query (PD-315 — a narrow catch on `ComparisonSubjectNotFound`; the kill now answers 500); two entity-wide scans per request (now bounded to the departments on the page); the T-13 client's «النمط المُسنَد» cell put `pattern_code` INSIDE the `pattern_label_ar` branch, and the server ships the label `null`, so the column was a permanent dash; the slider seeded 6 h against PD-311's 4 h (now from the constant; `t13.spec.tsx`'s pin follows); a stale «T30 must coerce» note in the client hooks. **Spec gaps the kills and review C exposed, closed before landing:** every fixture row had `device_seconds = payable_seconds`, so «Σ payable, never device» was unfalsifiable (P2's boundary day now reads 8 h and pays 4); no recorded zero anywhere (P2 day 12; P3's Friday 17); the queue slot's `kind` and `period` predicates unguarded; `?tolerance_seconds=0` indistinguishable from omitted (`??` vs `||`); the divisor invisible under a filter (`?person=P1` alone still carries a third); `rest_days_worked`'s order and positivity rule (two Fridays, seeded out of order); `attendance_type`, `trace_id`, and headcount-per-man pinned.
**Recorded, not fixed (PD-314 and the reviewers' debts).** A worked public holiday is neither in `rest_days_worked` nor tinted `عطلة رسمية` (`deriveDayKind` puts out-of-roster first — T-1's vocabulary, shared); the fixture world has no holiday and no special period, so the PH-inclusive and `payroll`-face claims in both spec headers are unfalsified; the declared share is not prorated to the days a contract was employed inside the month while `roster_hours` is (PD-313, open for the owner); `Math.trunc` vs `Math.round` on the share is unobservable with 31-day months over 2, 3 or 4 heads (111 600 = 2⁴·3²·5²·31); ordering ties on equal names untested; `pattern_label_ar` ships `null` (no honest label at pattern-code grain — `pattern_assignment.roster_pattern_id → roster_pattern.name_ar` is the honest source, owed); `RosterVsActualRow` carries no `site_name_ar` (the employee level across two sites shows an id); the row total on T-14 fabricates the −112 h the day cells refuse (contract shape, same as T-13's); `trace_id` is a fresh ulid, not the request's (the siblings' convention); `?tolerance_seconds=007` parses as 7.
**ORCHESTRATION §2.5 A, one line per spec, answered before the red commit:**
| Spec | Red for the right reason | Reaches the writer | Golden not from the SUT | Negative control reachable | Pins sourced | Tenancy probe |
|---|---|---|---|---|---|---|
| `mismatch-three-way` | 13/13 executed assertions answered the router-miss 404 in the envelope (`Cannot GET /api/attendance/mismatch…`), zero fixture errors on `tajwal_test_t30`; behind it `owedBy('GridService.mismatch', 'P3-T30')` | the world writes contracts, a cover, records and one declaration row; `roster_hours`, `declared_hours`, `actual_hours`, both deviations, `beyond_tolerance`, `rest_days_worked`, the rollup and the totals are read-time (a sanity `it()` asserts none is an `attendance_record` column); `review_queue_item_id` reads a fixture-seeded OPEN item and a resolved one is asserted absent | every number is closed-form over the fixture's hours: 26 work days × 8 h = `'208'`, `2 × "8*1" × 31 ÷ 2 = '248'`, P2's 6 × 8 + 2 + 4 = `'54'`; the band is the contract constant or the request's string | P1 is within the roster band and beyond the declared one (either-gap rule); the boundary test asserts `= gap` is NOT flagged and `gap − 1` is; `mismatch_only=false` and unknown-department empty list; the GET's queue-row count before = after | 200/422 (`validation.pipe.ts:33`, the schema's `.min/.max`, `strictObject` on `?scope=`/`?tolerance=`), ORDER BY from `grid.service.ts`'s `contractsQuery`, the population predicate from `grid.service.ts:163-180`, PD-226/PD-243/PD-293/PD-294/PD-311/PD-312/PD-313 | `asStaffOf(second.id)` on `{}`, `?contract=`, `?person=`, `?department=`, `?site=` of entity 1 → 200, empty rows, empty rollup, zero totals; positive control first |
| `roster-vs-actual` | 6/6 executed assertions answered the router-miss 404 (the department-level `describe`'s four sit behind the same 404 in its `beforeAll`), zero fixture errors after the circular-import fix; behind it `owedBy('GridService.rosterVsActual', 'P3-T30')` | the day rows, `deviation`, `deviation_flagged`, `kind`, the row and response totals and `column_totals` are read-time; the fixture writes only `payable_seconds`/`device_seconds` per day and the roster | `'8'`/`'0'`/`'2'`/`'4'` from the fixture's seconds; `−21 600`, `−14 400`, `+28 800`; `flagged_days: 1`; `headcount` 2/1/0 from which contracts have a non-zero record | day 9 (−4 h at a 4 h band) NOT flagged beside day 8 flagged; a missing day is `null` never −8 h; `deviations_only` leaves `total_row_count`/`totals`/`column_totals` intact; unknown department → empty 200 vs unknown person → 404 | 422 from the schema's own `superRefine` and `strictObject`; 404 through `notFoundOn404` (`grid-support.ts:33`); `deriveDayKind` (`grid-support.ts:162-171`) for `جمعة`/`عمل`/`خارج الروستر`; PD-226/PD-243/PD-293/PD-294/PD-311 | `asStaffOf(second.id)`: entity 1's department → 200 empty with zero column totals; entity 1's person → 404 in the envelope; positive controls first |

**§2.5 B kills, all killed (`killed` ×16):** strict `>` → `>=` on the roster clause, on the declared clause and on T-14's day; the apportionment divisor = the filtered set; `status <> 'resolved'` dropped; the contracts read unscoped (bare query); the T-14 person check unscoped; a missing day synthesised as −roster; `headcount` counting a recorded zero; `headcount` counting contracts not men; a VALID INSERT on read; the rest kind ignored; `mismatch_only` / `deviations_only` narrowing the totals; a schema fault inside `fetchActuals` (500 now, was 404). Review A killed the rollup comparator; review C killed `pattern_code`, `period`, `row_count`, string-arithmetic column totals, the department join, `total_row_count` post-filter, `level`, the response `person_id`, the T-14 `tolerance` echo.

**The api-suite baseline is now `3,087 passed / 3 failed (pre-existing: pairing-rate, a09, wired-routes-exist)` at `00f7bd0`** on `tajwal_test_t30` (`pairing-rate` owed by T25; `a09`'s ECONNRESET; `wired-routes-exist` listing the NINE paths owed by T27/T31/T32/T24d — `mismatch` and `roster-vs-actual` left that list this wave). App: `881 pass / 27 red in a15, a17, a20 — unchanged`.

**Next: P3-T32, then T27 (`GET /sync/status`, `limit` coercion, the daily sheet), T31 (unblocks P3-T18), T24d, P3-FIX-10 (the persons leak — its probe first), P3-T33 (the detector).** Before briefing anything: the two `scoped()` traps, PD-308, and this wave's two lessons — a describe-level `beforeAll` seeds BEFORE the harness truncates (sweep first, or seed per `it`), and a fixture whose columns agree everywhere (`device = payable`, `trunc = round`, no ties, no holiday) cannot falsify the claim its header makes.

## Wave 3 (8 Sep 2026) — P3-T26 landed: the two review-queue reads and the reference slice (T-7's list, T-10's refresh and T-11's cards read the API)

**The commits.** `1a545d9` **P3-T26: tests (red)** — the two falsifiers, PD-302…PD-307 · `8e2f242` **P3-T26** — the routes, the slice cutter, the hardened falsifiers, the app comments. See the task-log line for the review record.
**Model policy in practice.** Kimi K3 (0.38.0, effort `max`, preflight clean): one 75-minute lane, then two resumed deltas of ~15 minutes each; no quota text. Three Opus reviewers, one per surface (the queue reads; the slice; the specs and the seams), 11 kill experiments by the third, plus three by the orchestrator on the assertions added afterwards — all killed.
**Scope settled (PD-302).** T26 = `GET /review-queue`, `GET /review-queue/{id}`, `GET /sync/reference-data`. `GET /sync/status` → T27.
**What the lane found that the brief had wrong.** (1) `scoped()`'s `/\bwhere\b/i` also matches `FILTER (WHERE …)`, so the totals and rail aggregates the brief called «already correct» were a second 42601 — both now aggregate over a pre-scoped subquery. (2) Four of the orchestrator's pins were unsourced and wrong (a Friday rest day is `جمعة`, hours are the grid's unpadded string, `size_bytes` is a BIGINT string, the fixture derives a past `due_at`) — PD-190's case, the lane refused with cited lines and was right on every one; PD-308 rules the slice row byte-for-byte the online suggest's. (3) The lane's own two deviations built to satisfy those pins were reverted, not kept.
**What the reviewers found in green code (all fixed).** A department-less contract vanished from a site-wide slice with `counts` agreeing (PD-309: excluded by decision, asserted); rows synthesised outside employment (a man on the sheet before he was hired); the walk read 32 times non-transactionally so one row could carry a rest day beside a 12 h suggestion and the hash a roster that never existed (one walk now); the rail's `?? false` on `blocks_close` when no rule resolves (PD-122's fallback now); `dateString` admitting `2026-13-45` → 500 (shared primitive, fixed at the edge); six falsifier assertions a broken implementation passed — the site scope masked by the department scope (and the masked failure WROTE a cross-entity row), the department-in-site check, the hash blind to the roster, `stale`/`age_days` as constants, three unprobed scope predicates, an unscoped totals aggregate, garbage query strings.
**Found outside the diff, recorded, not fixed.** **P3-FIX-10 / PD-310**: `GET /api/persons?include_drafts=true` with no other filter leaks every entity's persons — the same regex, the predicate landing inside a trailing `LEFT JOIN … ON`; review A measured it. The falsifier is the orchestrator's, first.
**ORCHESTRATION §2.5 A, one line per spec, answered before the red commit:**

| Spec | Red for the right reason | Reaches the writer | Golden not from the SUT | Negative control reachable | Pins sourced | Tenancy probe |
|---|---|---|---|---|---|---|
| `review-queue-reads` | 20/20 assertions answered the router-miss 404, zero fixture errors on `tajwal_test_t26` | the fixture writes `detected_at`/`aged_since`/`due_at`/`status`; `age`, `overdue`, the totals and the rail are read-time (a sanity `it()` asserts none is a column) | rail numbers = the fixture's own `rule`-row reader, never `resolveQueueSla()` or 48; page size 50 | the `?kind=` case seeds two kinds and asserts the OTHER still counts; the 403 case seeds an account without the code; garbage strings | 200/404/422 and the ORDER BY cited; PD-303/PD-304 | `asStaffOf(second.id)` → 404 on the item, an all-zero list, rail and totals |
| `reference-slice` | 10/10 answered the router-miss 404; behind it `owedBy('SyncService.referenceSlice', 'P3-T26')` | the fixtures write contracts, a cover, one record; the rows, ids/versions, age, row, object and hash are the route's | 43 200 s from `hours: 12`; `جمعة` from `restWeekdays: [5]`; window 3 from `withAttendanceSettings`; `version` read back | the retired and the foreign reason code; the foreign site and the cross-site department (slice rows stay 1); the account holding only `queue.manage` | every status, default and unit cited; PD-305/PD-306/PD-308/PD-309; `leave_days = []` declared green-by-ruling | site-only and site+department from entity 2 → 404 and no row written, positive control first |

**Debts recorded by the reviewers, not fixed.** `stored_object.legal_entity_id` is never bound by the platform store (every `put()` caller; this is the first to write bulk person data) — fix at the store; no retention for `sync_reference_slice`/`sync-slices` (one row + one object per refresh per tablet, no DELETE grant); the object commits before the row (an orphan on a failed INSERT); `employee_count` counts persons while `contracts` may be more; a two-contract person takes the first contract's title and type on `employees`; two staleness formulas in `sync.service.ts` (record-level ms under PD-181 vs the slice's whole days) — consistent with the PWA, not with each other; `kindsRail` resolves the SLA on `principal.legalEntityId` while counts follow `ctx.scopes` (PD-248's family); 20 sequential SLA resolutions per list request; `notFoundOn404` matches any «does not exist» (a schema fault reads as 404); `roster-day.ts:88-91`'s comment is inaccurate (phase 2's file); a department-less contract cannot be captured offline (PD-309); `?overdue=false` is the unfiltered list.
**The api-suite baseline is now `3,059 passed / 3 failed` at `8e2f242`** on `tajwal_test_t26` (`pairing-rate` owed by T25 at 98.2 %; `a09`'s ECONNRESET, reproduced alone twice; `wired-routes-exist` listing the eleven paths owed by T27/T30/T31/T32/T24d — `review-queue` left that list this wave). App: 881 pass / 27 red in a15, a17, a20 — unchanged.

**Next: P3-T30 (+PD-294), then T32, T27 (`GET /sync/status`, `limit` coercion, the daily sheet), T31 (unblocks P3-T18), T24d, and P3-FIX-10 (the persons leak — its probe first).** Before briefing T30: read PD-303's rule (every `GET` schema's coercion), the `scoped()` traps (ORDER BY, and now `FILTER (WHERE …)` — scope a plain SELECT first), and this wave's spec-quality lesson: the orchestrator's own pins are as unsourced as anyone's until the lane cites a line.

## Wave 2 (8 Sep 2026) — P3-T19 landed: T-10 and T-11 are wired and the PWA exists (all fourteen T screens now read the API)

**The commits.** `91f426b` the shared surface and the two red pwa specs · `d6088b1` **P3-T19**. See the task-log line for the review record.
**Model policy in practice.** Kimi K3's window was open (preflight clean, 0.38.0, effort `max`); two parallel lanes, ~75 min each, each ran `typecheck` once, last, and the orchestrator re-ran it serially — no collision. Three Opus reviewers, one per surface: fifteen findings on the mechanism, thirteen on T-10, eleven on T-11 and the guide; every MUST-FIX and all six BLOCKERs applied by the orchestrator.
**What the orchestrator built first (ORCHESTRATION §2.3, PD-179).** `app/src/pwa/{db,device,online,outbox,cache,staleness}.ts` real, `{capture,replay,register}.ts` throwing and owed, `app/src/api/sync.ts`, `fake-indexeddb` in `app/test/setup.ts` with a per-test clear of both databases, and `app/test/pwa/outbox-survives-restart.spec.ts` + `degrade-not-refuse.spec.ts` — 16 red on the two owed throws, 16 green on the surface, every green declared as such in the header. Two of the surface's own decisions were wrong and were found by the lanes and the reviewers (PD-295, PD-296): the age clock and the live-query device read.
**Decisions.** PD-295 (the clock: server age + elapsed since received; today always offered), PD-296 (device row, default site, two databases), PD-297 (T-10's sign-off), PD-298 (T-11's connection override, site-scoped conflicts, the sanctioned static pair, no confident zero), PD-299 (the replay's reconciliation; the hand-written production-only worker), PD-300 (PD-294 on `covers_days`/`limit`), PD-301 (three assertions awaited; T18/T19 numbering).
**Owed, with owners.** P3-T26 (`GET /sync/reference-data` + `GET /review-queue` — T-10's refresh and T-11's cards show a callout until then, T-10 renders from the cache regardless), P3-T27 (`GET /sync/status` per `sync.service.ts:958`; T26's row also lists it — settle when either lands), P3-T30, P3-T32, T31, T24d as before. **P3-T18 (A-15/A-17/A-20) waits on T31's four device routes** — the last three red app specs are its.
**Debts recorded by the reviewers, not fixed.** No stable per-batch `Idempotency-Key` on the replay POST (per-command receipts cover it); the shell cache prunes only on a suffix bump; the conflicts card shows page 1 with the server's total beside it; `Num` has no hours-string branch (T-10 renders the decimal string in a `num` span); `todayLocal` gone but the day list's fallback with NO slice is the device's own clock; the empty-sheet guard on T-10 has no spec (the reviewer's throwaway proved it; a red spec is owed if it is ever touched); `evictCache()` racing a concurrent `storeSlice()` is unverified; `DEFAULT_SITE_ID = 'JPMC'` is a seed value on a wired screen until provisioning — the owner's call whether an unprovisioned tablet should capture at all.

**Next: the owed server tasks — P3-T26 first (it unblocks T-10's refresh and T-7/T-11's lists), then T30 (+PD-294), T32, T27, T31 (which unblocks P3-T18), T24d — the orchestrator writes each falsifier FIRST (PD-179).** Before briefing T26: read PD-300 and `queue.service.ts:90-99`'s ORDER BY precondition on the T26 row; the rail's three properties; `sync.service.ts:863` is the slice cutter's throw.

## Wave 2 (7 Sep 2026) — P3-T17 landed: T-7, T-12, T-13 are wired and T-14 exists (twelve of fourteen T screens now read the API)

**The commit.** `078a4d5` **P3-T17**. See the task-log line for the review record.
**Model policy in practice.** Kimi K3's window had reopened (probe at 15:28, 23 s). The task was split into two
parallel Kimi lanes because `pnpm -C app typecheck` is `tsc -b` and two lanes cannot share it — each ran it once,
last, and the orchestrator re-ran it serially after both; no collision occurred. Three Opus reviewers, one per
surface; nine must-fixes between them, all applied by the orchestrator, plus one more the exact enum typing found.

**Decisions.** PD-293 (T-14 on T-13's permission code; the three new prototype queue kinds do not block a close).
PD-294 (a `GET` schema's string coercion is the route owner's precondition — T30 owes three preprocessors).
**Owed, with owners.** P3-T26 (`GET /review-queue`, `/{id}` — T-7 shows a callout until then), P3-T30 (both T-13/T-14
routes + PD-294), P3-T32, T27, T31, T24d as before. `docs/screens.md` now says 82 (81 + T-14, third meeting §4.1);
`PRD.md` §6.7/§9 still say 81 — the owner's document. Carried-forward 46 («ستة عشر» told to the client) unchanged.
**Debts recorded by the reviewers, not fixed.** t07 proves the four actions by DOM change and stub refusal, never by
inspecting the POST body directly (assertion text is frozen); no test drives `POST /escalate {}`; T-7's list has no
pager (`page` is keyed, never set); the defer note is collected and not sent (0302 has no defer note); T-12's alert
rules editor and «إعلام الآن» still flash without a route; `ALERT_ROLES` is a hand copy of seed-data's `ROLES`
(and `DEFAULT_RULES`' «مشرف الموقع» matches no option — pre-existing).

**Next: P3-T18 (T-10 offline capture) and P3-T19 (T-11 sync status, the PWA specs).** Before briefing: T-11 reads
`GET /api/sync/status` and `/reference-data` — both P3-T26's (unlanded); T-10 renders from Dexie stores and replays
through `POST /api/sync/outbox` (landed, T13); carry PD-286/PD-291/PD-292 and the disabled-until-loaded rule.

## Wave 2 (7 Sep 2026) — P3-T16 landed: T-4, T-5, T-6 are wired (eight of thirteen T screens now read the API)

**The commits.** `005973a` PD-291 on T-2 · `ada91fd` **P3-T16**. See the task-log line for the review record.
**Model policy in practice.** Kimi's 5-hour window was still closed at the probe, so Sonnet 5 through
`claude-delegate` ran the whole lane (55 minutes, one pass, nothing refused); Opus 5 reviewed (LAND with four
must-fixes, all applied by the orchestrator, who also found two more on its own read).

**Decisions.** PD-291 (disabled-until-loaded, not a queued intent — now the house rule for any action whose
payload needs a catalogue still in flight). PD-292 (polling the cleaning report, no SSE this phase).
**Owed, with owners.** **P3-T32** (new row): the five unowned routes above — the orchestrator writes their
falsifiers first (PD-179's rule). P3-T27 (daily sheets), P3-T31 (device registry), P3-T24d, T30 as before.
T-6's «سجل الإصلاحات» has no audit endpoint contract — it renders the day's non-machine pairs.

**Next: P3-T17 (T-7 «إجراءات تحت التحقق», T-12, T-13, T-14 new).** Before briefing: `GET /api/review-queue`
and `/{id}` are P3-T26's (unlanded — T-7 wires to contracts and 404s until then); T-14 needs a new
`screens.ts` row + component (PD-144) — the one lane that may edit `screens.ts`; carry PD-286/PD-291/PD-292.

## Wave 2 (7 Sep 2026) — P3-T15 landed: T-2, T-3, T-8, T-9 are wired

**The commits.** `e5bcbeb` lane A (T-3 as a week slice of the department grid — two `useGrid` calls across a
month boundary, rows the union of both months; T-9 printing `DailySheetPrintView`; `app/src/api/sheets.ts`) ·
`b283714` lane B (T-2 as a day slice with the suggestion pre-loaded, out-of-roster accepted positively, the sign
through `useSignSheet`; T-8 adjusting a grid cell's record; `useAcceptOutOfRoster`). Gate: the four specs green
(t02 7/7, t03 5/5, t08 6/6, t09 5/5 — t09 gained one falsifier), t01 still 13/13; app suite **777 pass / 81 red
in the 11 still-unwired specs** (t04–t07, t10–t13, a15, a17, a20); typecheck, lint, `lint:money` clean.

**Model policy in practice.** Kimi K3 delivered lane A whole and lane B's two pages before its 5-hour window
closed at 13:13 (`provider.auth_error: 403 … 5-hour usage limit`); Sonnet 5 through `claude-delegate` finished
lane B from the partial tree (the spec fixtures, the verification loop) in 48 minutes and refused nothing. Opus 5
reviewed both lanes; the orchestrator applied every fix and ran the kills. See the task-log line for what the
reviews found — the two that matter most were a timezone defect inherited from the prototype (`addDaysIso`) and
T-2 asking the sheet list before it knew its department.

**Decisions.** PD-289 (T-8's record id and version come from the grid cell; a day with no record cannot be
adjusted from T-8). PD-290 (the capture screens are slices of the department grid: T-2 the day, T-3 the week; no
per-sheet capture contract is owed). PD-286's pattern was applied to t02, t03 and t08 (fixture-only, with a
converter from `buildGridRows` that keeps t02's golden numbers computed); t09 needed no edit.

**Owed, with owners.** P3-T27: the three daily-sheet routes and the creation rule — until then T-2's sign and
T-9's print answer 404 in the real app (rendered as callouts); `DailySheetPrintRow` has no `times_unknown`, so
T-9 prints «بلا أوقات» for absence and totals-only alike; the sign response has no contract (`useSignSheet` types
it `DailySheetRow`). PD-145's `GET /attendance/{id}` still has no contract — T-8 renders only the session's own
write results. T-2's queued sign intent (a confirm while the list is landing) is a design the owner may prefer
to disable in favour of a disabled button.

**Next: P3-T16 (T-4, T-5, T-6).** T-5 needs the import job's SSE progress (`/events`) and T-6 manual pairing
with a reason — check which of those routes exist before briefing (T24 landed `POST /imports`; the cleaning-report
and rerun routes are in `imports.controller.ts`; `/events` is not). Carry PD-286 and PD-290 into the brief.

## Wave 2 (7 Sep 2026) — P3-T14 landed: T-1 is wired

**The commit.** `8f931e4` **P3-T14** — Kimi K3 back in the lane for this session at the owner's instruction (config effort
raised to `max` per ORCHESTRATION Appendix A; preflight clean; no quota text in 80 minutes), Opus 5 reviewing, Sonnet 5
held as the fallback and not needed. `app/src/api/attendance.ts` (seven hooks, the `rules.ts` shape),
`T01MonthlyGrid.tsx` rewritten in place (1,250 lines: every client memo `grid.ts:26-44` names is gone and its payload
field is rendered; real row virtualization on `@tanstack/react-virtual` with a jsdom 0×0-rect fallback; the toolbar on
`useSites`/`useDepartments`; the F2 editor with hours and from-to modes; Ctrl+D through `POST /suggest` and PD-140's
manual entries; native paste → server diff → apply). Gate: t01 **13/13**; app suite **755 pass / 102 red** in the same
fifteen unwired-screen files as HEAD (t02–t13, a15, a17, a20); typecheck, lint, `lint:money` clean.

**What reviewing the green diff found** (two adversarial Opus readers, one Opus verifier over the rework, the
orchestrator's own read and an eight-mutant kill pass): see the task-log line and PD-286…PD-288. The pattern held again —
the lane's first pass was green on every named test and carried four money-adjacent defects and one bulk-write
confirmation surface with no identity on it; my own brief had listed the six columns that omitted the name. Two
spec pins survived their mutants (`expected_version: 1` against a fixture whose version was 1; no assertion that a PUT
refetches) and were strengthened in the same commit.

**Decisions the owner should see.** PD-286 (the pickers read the server; two fixture-only spec edits). PD-287 (the
contract's identity columns win over the brief). PD-288 (the editor's five guards). Recorded, not ruled: Tab inside the
F2 editor commits and moves along the day axis (gate.md:136), which leaves the kind/reason/note controls mouse-only;
and a note typed against an unchanged number is discarded, because `adjustRecordSchema` has no note-only adjustment.

**Owed by later tasks, found here.** `POST /attendance/{id}/accept-out-of-roster` has no hook yet (T-1 renders the
violet state and its tooltip only) — T15/T17's call; `GET /api/attendance/{id}` still has no contract (carried-forward 49);
`inv-09`'s `groups_with_alerts` debt unchanged. The `تصدير` button is still the prototype's toast.

**Next: P3-T15 (T-2, T-3, T-8, T-9 + sign-off).** Same lane shape. Carry PD-286 into its brief: the spec files for
those screens were written against seed-data pickers too, and each will need the same three served routes and an
awaited option pick — check each file's `chooseOption`-style helper before dispatch.

## Sub-wave D (7 Sep 2026) — step 2 landed: the ingestion pipeline and three defect rows

**The commits.** `6399131` docs (PD-282…PD-285, the app typecheck repair) · `fbbfe39` **P3-FIX-08** ·
`0485070` **P3-FIX-07** (+ the `permission_pkey` fixture repair) · `eb23315` **P3-FIX-09** · `dc0e423`
**P3-T24 + T24b + T24c**. Four Sonnet lanes through the relay, three in the shared checkout and the
ingestion lane in its own git worktree (`../tajwal-laneA`, since two lanes were adding migrations to
the shared tree); each on the orchestrator's falsifier from step 1, each reviewed by two adversarial
Opus readers, each killed before landing. **The grid now reads real hours off a real `POST /imports`**
— STATUS.md:196-198's 0.0 is closed.

**What reviewing the green diffs found, lane by lane.**

*P3-FIX-07 (outbox, 25 + 43 turns).* The lane chose a per-command `rejected` receipt for a
permission gap, with a sound-looking batch argument, and PD-283 first accepted it. Two reviewers
refuted it on the module's own charter: a receipt is write-once under a client-chosen,
actor-independent key, so the refused key answers `duplicate` to the permitted manager and
`sync.ts:583-601` makes the tablet drop the correction — a silently lost record. PD-283 was amended to
the paste shape: a pre-scan of the whole batch, a 403 before any write, no receipt. The falsifier grew
the mixed-batch case and the burned-key proof. Also found: the first spec's «either shape» helper
would have been green for both.

*P3-FIX-08 (32 turns).* Two lines and a migration, exactly the row. The lane caught that the row
cited PD-251 — which is the version-conflict ruling, a numbering slip in the C3a synthesis — and
proceeded on the row's own substance (PD-282 records it; PD-190's read-the-cited-line rule again).

*P3-FIX-09 (62 + 26 turns).* The generation design landed; reviewers refuted the read-then-mark race,
the isolation, the deadlock and the completeness questions with evidence, and found two real items:
`RefreshPair.generation` optional with a `?? 1` default that was load-bearing by fixture accident, and
the bump rewriting an indexed `enqueued_at` column nothing reads. Both closed; plus `ORDER BY 1, 2` on
the enqueue for a deterministic lock order. **The orchestrator's own kill script destroyed the lane's
uncommitted `drain.ts` once** (`git checkout --` on a dirty file); restored by resuming the session,
rule recorded in memory. The falsifier's race case had to grow a second cycle: the first only reached
the INSERT branch, and the «record the current generation» mutant survived on the UPDATE branch.

*P3-T24 + T24b + T24c (102 + 54 + a short third pass).* The lane wired all five stations and refused,
correctly, the falsifier's `punch_pair_id` assertion (PD-239). Two reviewers then found: **the resolve
pass derived the provisional entry date from the UNCLEANED stream**, so a noise pair re-dated the real
check-out onto the wrong day (PD-284 — clean first, resolve over the kept stream); the 201 body was
the station-A snapshot (`cleaning_report = {}`); **the queue items resolve's verdicts owe were never
raised**, so a pair among quarantined punches was dropped with no record and no ticket (PD-285 —
tasks.md row T24's own item (c), which the lane had skipped and its comment claimed was covered); the
device read unscoped; a dead duplicate guard; the catch swallowing `DomainError`. The second review
found the reorder's consequence: the stored cleaning report's quarantine counters frozen at 0. The
lane also claimed a probe green that its checkout did not contain — corrected in its own third report.

**Killed.** FIX-07 3/3 · FIX-08 2/2 · FIX-09 7/7 (after the race case grew) · T24 10/10. Gate: typecheck,
lint, `lint:money` clean; `test/gates/p3` + `test/gates/p2` + `test/cases/c` on a fresh database: **66 files,
476 passed, 2 todo, 1 red — pairing-rate at 98.2 % (19/1,054), red by design, unchanged.**

**Owed and open, with owners.** `resolution.service.ts`'s own entity scoping and one transaction per
punch in the resolve pass (T05/P3-T20); FILO pairs' `person_id` (T06); `readBatchRowById` unscoped and
the crash window between a verdict and its ticket (T24, defence in depth); `replyFromReceipt` spreading
`rejection_reason` on a `duplicate` and the cross-device collision path's 201 with no receipt (T13,
pre-existing); the unscoped re-reads by subject at `punches.service.ts:231` / `import.service.ts:767`
(PD-231/232 class); `yearly-plan.ts:313-321`'s «paid ONCE» comment and the perf budget re-measured with
drains in the section (PD-281); **P3-T24d** — `personDay()`, `geographic()` and
`drainAttendanceOutOfRoster` still have no production caller; P3-T30, P3-T31 as before. PD-248 parked.

**Next: wave 2, P3-T14 (T-1).** The grid API is live, scoped, falsifier-backed and reads real hours.

## Sub-wave D (7 Sep 2026) — step 1 landed: the owed falsifiers, killed

**What landed.** Eleven spec files, 78 cases: 68 green, 8 red by design, 2 todo. The green ones are the
nineteen owed assertions plus what they grew into — P3-FAL-C3 F1–F7 (`fal-c3-manual-writes.spec.ts` 7,
`fal-c3-device-health.spec.ts` 5 + 1 todo), C2's carried list plus PD-276 (`fal-c2-records-layer.spec.ts`
12), P3-FAL-C3b-01…12 (`fal-c3b-paste-money.spec.ts` 14, `fal-c3b-paste-edges.spec.ts` 2,
`fal-c3b-suggest-drain.spec.ts` 4, probe 12 in `tenancy-probe.spec.ts`). `asStaffWith(codes)` in
`test/support/app.ts` mints a subset-permission session (PD-164 said `asStaff()` could not see a wrong
code; now a spec can). The 8 reds are the four step-2 falsifiers, each red for its lane's reason:
`ingestion-pipeline-end-to-end.spec.ts` (3 — zero `punch_pair` after a real `POST /imports`, PD-176),
`queue-uniqueness-per-entity.spec.ts` (1 — PD-251's suppression), `outbox-adjustment-permission.spec.ts`
(2 — a `manage`-only session applies a from-to adjustment offline, PD-211),
`refresh-queue-redirty-after-drain.spec.ts` (2 — PD-281, below).

**Killed (§2.5 B).** 48 mutations, one per assertion, serial on one database: 44 killed on the first
pass; 2 equivalent mutants recorded (the apply's `lockedMoved` is subsumed by the `expected_change_count`
re-read, PD-267; a `packages/contracts` mutation needs `pnpm -C packages/contracts build` before vitest
sees it — `dist/` is what the tests import); 2 real gaps, both fixture shapes that could not observe the
mutated line, fixed and re-killed: F7b's five-row streak had nothing past the `succeeded` row, so
`break`→`continue` was invisible (a sixth, older `failed` row now makes it 4 under the mutant); FAL-C3b-01a's
excepted set {B, C} put the dropped row outside the anchor's neighbourhood, so filtered and unfiltered
orders agreed at position 2 (now {A, C}, the dropped B between anchor A and neighbour C). Final: 46 of 48
killed, 2 equivalent.

**What writing them found.** (1) **PD-280** — the C3a F7 paragraph pinned `consecutive_failures = 2`,
reading a skip as a streak breaker; the landed contract (`device.ts:357-361`) says a skip is not counted,
i.e. transparent, and the code is faithful — the orchestrator's own arithmetic was the defect, refuted by
the writer against the contract. (2) **PD-281 / P3-FIX-09 — a phase-2 production defect.** The refresh
queue never re-dirties a consumed pair: 0201's five enqueue triggers are `ON CONFLICT … DO NOTHING`, and
neither 0205 (`consumed_at`) nor 0298 (the consumption table) touched the enqueue side, so once any
consumer has drained a (contract, period) a later write to it leaves no trace and `outstandingRefreshPairs`
never returns it again. Every production write path drains inside its own transaction, so the SECOND
roster edit in a month is silently unprojected: the falsifier's end-to-end case does `PUT /assignments`
then `POST /holidays` in the same July and المطلوب stays 748,800 where 720,000 is required. Found by the
FAL-C3b-11 writer (who needed `markRefreshConsumed` to make «only A outstanding» reachable), verified by
the orchestrator at the trigger level, ruled as a monotonic `generation` on the queue row (no DELETE —
INV-10). (3) `drainAttendanceOutOfRoster`, `personDay()` and `geographic()` have no production caller —
now an owned row, **P3-T24d** (PD-273's debt made a task). (4) `P3-T24` itself — resolve → clean → pair
wired into `upload()` — never landed (PD-176, this file's :394), so lane A of step 2 carries T24 + T24b +
T24c together.

**Step 2 dispatches next, four lanes, disjoint files, each on the falsifier above:** A = P3-T24 + T24b +
T24c (`ingestion/import.service.ts`); B = P3-FIX-08 (migration `0308` + `review-queue-writer.ts:85`);
C = P3-FIX-07 (`surfaces/sync/*`); D = P3-FIX-09 (migration `0309` + `projections/drain.ts`). Briefs are in
the session scratchpad (`briefs/P3-T24abc.txt`, `P3-FIX-07.txt`, `P3-FIX-08.txt`, `P3-FIX-09.txt`). Then T14.

## Sub-wave C landed (6–7 Sep 2026) — and what reviewing it found

**The commits, in order.** `10e0753` docs (PD-191's preconditions) · `70b8a15` **P3-T29 + P3-FIX-06** (the `asStaffOf()`
second-entity fixture, ten tenancy probes, and `POST /api/overtime-authorizations`, which answered 201 and wrote a row
INTO entity 1 from an entity-2 session — the probe showed the 201 before the fix) · `e202250` PD-192…PD-225 and the
re-cut task rows · `e450642` **P3-C-SURFACE** (factories split per sub-lane, the drain out of the barrel, two error
codes, seven falsifier specs FAL-1…7, five sub-wave C probes) · `95ee72d` C2 surface (PD-226…PD-249) · `7a40610`
**P3-T12a** · `51aced6` **P3-T11a** · `e09c09e` **P3-T08** · `e577d36` C3a surface (PD-250…PD-263) · `106b044`
**P3-T12b** · `b34eb71` **P3-T11b** · then **P3-T11c**. ~6,500 lines across the attendance module; the 14 spec files C
owed went **46 red / 50 green → all green**; the whole sub-wave C gate set (32 files, 216 tests) is green but for
`pairing-rate` (P3-T25's 98.2 % against ≥ 99 %, red by design). Typecheck, lint, `lint:money`, contracts tests clean.

**What was re-cut before a line was written.** Three Opus dossiers, thirteen refute-by-default Opus verifiers (4 drafts
refuted outright, 6 narrowed, 3 upheld) and a completeness critic that found six contradictions in the survivor list,
one blocking (PD-208 was rewritten by the orchestrator: the 409 is ruled, the `seconds`-body 422 struck). Out of it:
`inv-07` and grace's four `PUT` tests came out of T08's cell; `c8` out of T11's; T-13/T-14 to P3-T30; T12 shipped only
its three asserted routes (PD-216 — metrics, cron, the registry to P3-T31); **T11 depends on T08** (the write result
carries a payable trace) and was cut T11a/T11b/T11c; the barrel's `create(ctx)` should require `legalEntityId` (S3).

**What reviewing the green diffs found — three rounds, each over code whose named tests all passed.**

*C2 (T08 ∥ T11a ∥ T12a):* six dimension reviewers → ~90 findings → 25 unique blockers/must-fixes → thirteen verifiers:
2 refuted, 2 downgraded, the rest confirmed or narrowed; the critic found four collisions and **one brief that had
instructed the opposite of PD-143** (the cell lock; PD-244 — the brief was the defect, the lane implemented what it
was told and reported the contradiction, correctly). Landed as PD-226…PD-249. The ones that matter: hours strings
were rendered at 40 digits (`"8.333…"`) and green only because every fixture is a whole hour (PD-226); the attribution
upsert never wrote `punch_pair_id`, so grace, degraded-to-day-sum and the geographic check were all dead downstream
(PD-239 — the fix is a lateral MIN/MAX over the day's pairs, not a single pair id, because a two-pair day has no
single pair); grid totals were keyed on `attendance_record.department_id` while rows were keyed on the contract
(PD-227); **production code minted rows into the IAM `role` catalogue** to make one assertion non-null (PD-233);
the payable layer's resolver subject carried only the legal entity, silently dropping every site- or
department-scoped rule (PD-238 — and the landed `cleaning/parameters.ts` built the identical narrow subject); the
GUC reset in a `finally` would have replaced every SQL error with 25P02 (PD-230, amending PD-194); the grace window
test wrapped modulo 24 h (PD-235); the same tenancy predicate was missing again in T08's contract lookups and
alert reads (PD-231/PD-232 — latent while `legal_entity` holds one row, and the fifth instance of the class).

*C3a (T11b ∥ T12b):* three reviewers, one verifier over 27 findings. **The money blocker: a discretion's
`from_seconds` was taken from `device_seconds` «because every fixture is rounding-no-op» — the fold then overpays by
exactly the rounding delta (device 40,920 under `nearest_half` → 480 s / 8 min per day), and no landed fixture sits
on a rounding step** (PD-250: the running base, from a `payable()` call inside the same transaction; perf is P3-T20's).
Also: a from-to correction re-INSERTed a pair (23505 on the manual-pair unique, and an orphan the day-grain readers
summed twice — PD-256); accept-out-of-roster had no guard and overwrote a standing approver (PD-252); a stale
`expected_version` left the envelope as a bare Nest `ConflictException` (PD-251); the online row shipped
`captured_at > synced_at` (PD-262); `?breaching_only=true` was a 422 (PD-253); the T11b lane's two refusals under
PD-190 were both right (`fixtureId()`'s 26-char truncation collided two reason codes in one landed test — renamed by
the orchestrator; the from-to `correction` writes no `attendance_adjustment` row, PD-257).

*C3b (T11c):* two reviewers, one verifier over 14 findings (12 confirmed, 1 amended, 1 refuted — the drain's
narrowing was right). **The money finding: every pasted cell was written as a `correction`, so a paste that raised a
day above what the device recorded bypassed BR-16's discretion ceiling** (PD-270 — the kind is derived per cell from
the freshly re-read `device_seconds`). Also: paste's position matching ignored `exceptions_only` — the one field the
contract calls «the whole safety of position matching» — and re-queried its own row order instead of the grid's
(PD-264: a shared `orderedGridContracts` the grid and the paste both call); a mixed create+adjust diff was
permission-checked with an if/else, so one code passed where PD-210 requires both (PD-266); `expected_change_count`'s
409 compared the stored diff to itself and could never fire (PD-267 — re-read at apply, `PreviewStale`); a spent diff
was re-spendable (PD-268 — 404); the apply reported the preview's string, not the written number (PD-269);
out-of-range cells were dropped silently (PD-265 — counted); and the lane's own PD-190 refusal was right again:
with the derived kind, the gate spec's `change` row is a discretion and its world had no `grace_policy` rule
(PD-275 — the spec now activates the legal-entity rounding + grace pair; the refusal stands). Twelve falsifiers owed
(P3-FAL-C3b).

**Every diff was killed before it landed (§2.5 B).** C2: 11 specs × 1–2 mutations, all killed except one — mutating
person-month's per-day cell to render a blank day as zero left `inv-07` green because nothing read the contract-row
cells; the orchestrator added the assertion and re-killed it. T29: seven mutations (four route predicates, the two
halves of the fixture, the FIX-06 revert) each flipped exactly the probes they should, and the explicit-bind half
was killed by a positive entity-2 create the review demanded.

**An environment failure that looked like a regression.** Killing a relay (`pkill -f relay.mjs`) does not kill its
vitest children; 46 orphaned workers drove the Postgres container into an I/O collapse — checkpoints of 500 buffers
taking 5–16 minutes, single specs 900 s, «Hook timed out» in `setup.ts` — on an unchanged tree. `pkill -9 -f vitest`
and `docker restart tajwal-postgres` brought a 5-file run from >900 s back to 15 s. **After any relay kill, kill
vitest.** Recorded in ORCHESTRATION §4's spirit: a red on an unchanged tree is an environment question first.

**Owed and open, with owners.** P3-FAL-C3 (seven falsifiers the C3a review proved nothing in the tree makes —
running base, the 409, times_unknown × PUT, accept's guards, INV-9 device totals, the alert write, 24 h/consecutive
counters) plus C2's list (negative fold, disabled rule, the 23:00 wrap, two-entity attribution/alerts, the
three-record geographic day, one-record `insufficient_records`) — the orchestrator's, before T14 asserts anything
against these surfaces. P3-T24b/T24c: `attribute()`, `payable()`, `personDay()` and `geographic()` have NO production
caller (PD-176 covers only resolve/clean/pair) — the automatic path produces no `attendance_record` at all and the
grid reads 0.0 hours until they land. P3-FIX-07 (the outbox's `adjustment` command under `manage` alone), P3-FIX-08
(`review_queue_item`'s open-item uniqueness is global across entities), P3-T26's two preconditions (the
`scoped()`+ORDER BY trap in `queue.service.ts`; the trace's `ceiling`/`above_ceiling` always null/false), PD-230's
twin in `rostering/projections/refresh.ts`, PD-248's scope-source divergence, the `tags: []` narrowing at every
resolver call site, `Repository.writeAudited`'s missing scope (carried-forward 41 — still open).

## Sub-wave B landed (6 Sep 2026) — and what reviewing it found

**The numbers.** Three Sonnet lanes, disjoint file sets, one checkout, a test database each
(`tajwal_test_t09`/`_t10`/`_t13`, migrated to head by the orchestrator before dispatch so no lane discovered it).
~2,800 lines across ten new files and ten touched. **Zero test files, zero migrations, zero contracts, zero docs
moved by any lane.** The api suite went **2,870 / 81 → 2,902 / 50**: all 27 reds these lanes owed, plus three more
that were blocked on `createQueueService` (`c6`, `c9`, `inv-18`), plus the orchestrator's own new falsifier. Every
remaining red is owed by P3-T08, T11, T12 or T25. Typecheck, lint and `lint:money` clean.

**`offline-week.spec.ts` passes end to end** — P3-T19's file, and `gate.md`'s own exit criterion for this surface.
It reaches and passes both traps its lane's brief named as the likeliest place to fail silently: the mixed
six-applied-plus-one-conflict batch in a single request, and `source_flag` reading `'مقترح'` on day 4's fresh
slice against `'يدوي'` on day 5's stale capture of an otherwise identical accepted suggestion.

**The review was again worth more than the wave.** Six reviewers over six dimensions — money/time, SQL and
transactions, data scope and tenancy, contract conformance, present-green-and-dead, and «how is this green without
being right» — produced **59 findings against a diff where every test already passed**. The 30 most severe each
went to a SEPARATE adversarial verifier whose default was to refute. **Six were refuted; 24 survived.**

**The two blockers were each found independently by three or four dimensions**, which is the strongest signal this
method produces — and the first of them is a defect this project has now shipped twice:

- **`POST /api/sync/outbox` and all four review-queue actions read, locked and wrote entity-scoped rows with a
  bare `WHERE id = $1`.** That is wave 1A's `POST /punches/pair` finding reproduced in two more modules, one
  month later, by two different lanes. It is invisible to every test in the repository because `asStaff()` seeds
  a role holding all thirteen attendance permission codes, so a wrong scope and a right one are indistinguishable
  to the suite. Both are scoped now, and the offline writes bind `legal_entity_id` rather than letting the column
  default supply it. **The root cause is one level below all three lanes and is carried forward**: `WriteContext`
  carries no legal entity at all, and `repository.ts:62` says «P0-T07 wraps the query in `scoped()`» above a
  `writeAudited` that does no such thing — the one false line that makes every module re-discover this for itself.

- **The outbox replay had no error boundary.** Nothing in the HTTP path opens a transaction, so `inTransaction`
  gives every command its own: the commands before a throw had already COMMITTED their receipts, the throwing
  command's rolled back leaving none, and the throw escaped the loop and 500'd the whole request — so every
  command after it was never attempted either. The tablet clears only what it has a receipt for, so it resends
  the same batch, forever. Three Zod-valid requests reached it today. **The fix had to be narrow and the brief
  said why**: the receipt is write-once (`idempotency_key` is the primary key and the app role has no DELETE), so
  a blanket catch that receipted a pool timeout as `rejected` — which the contract defines as «it will never
  apply» — would destroy a supervisor's captured day and be worse than the bug. An existing person-day is now the
  CONFLICT it always was, and only an enumerated set of deterministic refusals becomes a `rejected` receipt.

**Six more that survived**, each invisible to the specs that cover the code around them: a duplicate reply could
return another tablet's receipt (the key is a global primary key and nothing compared the device); stale
re-validation skipped the direction where hours appear from nowhere — a day cached as REST that the roster now
says is WORK, because a null cached suggestion was read as «nothing to compare»; the offline replay wrote
money-bearing hours with no `audit_event` and, on a correction, no before-image, against four documents that say
it does; `scope_ref` was stored raw and resolved against nothing, so an authorisation covering nobody is
indistinguishable from one covering somebody until phase 4 prices the hours; three `0303` constraints fired after
the document bytes were already on the volume; and both new detectors raised queue items with a NULL `period`,
invisible to every per-month view of the queue including the one phase 5's close reads.

**One item was refused by a lane, with evidence, and the lane was right — and this time the orchestrator's own
brief was the defect.** PD-190. The review found that segregation of duties compares `requested_by`, an
unresolved free string, against the session's account, so the two-man rule is defeated by not naming yourself.
The brief asked for the obvious fix. `authorisation-document-required.spec.ts:172` posts a literal that names no
account and asserts **201**, and `inv-21`'s own header states that neither column carries a foreign key — so the
fix would have turned a landed green spec red, and an implementer may not edit a spec. **Fourth lane refutation
of phase 3, fourth time the lane was right.**

**And one the review's own consensus got wrong.** THREE reviewers, from three different dimensions, demanded that
`cover()` split the below-threshold hours out of the ceiling charge per phase 4's `MIN(ot, free)`. An adversarial
verifier refuted all three and the orchestrator upheld it (PD-189): `remaining_of(threshold, subject, period)` is
period-cumulative, and phase 3 has no period accumulator, so the split is phase 4's by the only data that can
produce it. **Three independent reviewers agreeing is not evidence — it is three readers of the same file.** The
money would have moved on a contested reading, which is the failure PD-175 exists to refuse.

**One process note, and it is the same one as wave 1A.** A lane triggered a GitNexus re-index, which
`ORCHESTRATION.md` §2.2 forbids because it commits and pushes. Nothing was committed or pushed this time — the
damage was two doc headers in the working tree, reverted before the commit. Three lanes in one checkout is
efficient and it is still not free.

## Sub-wave B's preparation (6 Sep 2026) — 87 findings, and a survivor list that contradicted itself

Sub-wave B is **P3-T09 (review queue), P3-T10 (overtime authorisation), P3-T13 (sync server side)** — nine spec
files, 27 red and 12 green at `1ace05f`. The pass that preceded wave 1A was run again at a larger size because it
had earned it: **seven readers over the nine files, the contracts, the migrations and PD-105…PD-177; one
adversarial verifier per deduplicated finding with REFUTED as its default; then a completeness critic over what
survived.** 34 agents, ~1,620 tool calls, 3.9 M tokens. No agent ran a test — the orchestrator held the database.

**87 findings. 26 went to refuters: 4 refuted outright, 1 upheld as stated, 21 AMENDED.** That ratio is the
result worth reading. Almost nothing was pure invention and almost nothing was right as written: the readers
found real things and stated them wrongly — wrong severity, wrong mechanism, wrong owner, or a resolution that
would not compile. A pass that only sorted findings into true and false would have shipped twenty-one wrong
briefs.

**Then the critic found the thing no reader could: the survivor list contradicted itself.** Two surviving
findings gave opposite answers to «are T13's daily-sheet routes in this sub-wave» — one shipping them
unconditionally, one deferring all three — and two more gave `GET /api/daily-sheets` two different permission
codes. All four were written as brief text to be issued verbatim, all four were marked blocker, and nothing in
the list said which won. **That is why PD-179 is ONE route policy covering all nine untested routes rather than
three answers to one question.**

**What the pass actually found, in the order it matters.**

**A live data defect in landed code, which the test written to catch it could not.** `raiseQueueItems` never
wrote `queue_sla_rule_id` — P3-FIX-05 above. R-35/PD-155 had specified an assertion for exactly this failure and
the spec that carries it seeds through a fixture that writes the column itself, so it is green for every possible
implementation of the writer. **The lesson is the same one wave 1A's review taught in 102 places: ask what a
green assertion would still permit.**

**Two sequencing facts `tasks.md` had wrong.** T13's row read `Depends: T03`, and T13 must write
`attendance_record` from replayed `manual_entry` commands whose payload IS `manualEntrySchema` — the same input
P3-T11's online `GridService.manualEntry` takes in the NEXT sub-wave. Left alone, this phase would have shipped
two writers of money-bearing attendance hours. The seam is declared before dispatch and T11's brief will be told
to build on it. Separately, `GET /api/sync/reference-data` READS like a T11 dependency (`SliceRosterDay` is a
`SuggestedFillRow`) and is not one: `rosterDays()` and `suggestedSeconds()` have been exported from
`operations/rostering/index.ts` since P3-T00b for precisely this reason (PD-118). **One of those two apparent
dependencies was real and the other was not, and they look identical from the type alone.**

**A carried-forward item marked BLOCKS that was half-closed a week ago, and half of it still open.** Item 33 says
the reference slice carries no records and no versions, and therefore blocks T13 and T19. The SHAPE was closed by
T03a's own contract — `SliceRosterDay.version` exists and `sync.ts` argues at length that it is «what makes an
offline adjustment possible at all» — but no PD ever said so, and no code produces it. Three readers concluded
independently that the item was closed; the critic caught that they were half right. It is now recorded as
shape-closed / producer-owned-by-P3-T26 rather than left marked BLOCKS, because an item that says «blocks» when
it does not gets waved past, and the second time it is waved past correctly it is waved past wrongly.

**Three contract and spec documents that said the opposite of four governing sources each**, all of which a lane
would have implemented: `Idempotency-Key` documented «mandatory» for the one route where a spec sends no key and
pins a 422 for something else entirely; `per-department-policy`'s threshold boundary describing itself as «this
file's own reasoned call» when phase 4's own formula forecloses the alternative; and
`sync-conflict-never-lww:136` naming `queue-actions.spec.ts` as the owner of resolving a `sync_conflict`, which
resolves no such thing — **nobody owned that act, three files each named one of the others, and neither T09 nor
T13 would have failed for answering it differently** (PD-184).

**Every one of the twelve currently-passing assertions was accounted for by name**, because «a red that describes
today» inverting on green is this project's second-costliest defect class. Eleven are raw statements against
merged migrations or fixture writes, in describes that never build the test app, and are out of every lane's
reach — which makes them a tripwire: any of them going red is a bootstrap or fixture regression and never a
lane's business logic. **The twelfth is not**, and nobody had joined the two facts that make it fragile: it sits
under a `createTestApp()` in its own file-level `beforeAll` although it never uses the app, so it falls with the
whole api suite if any lane resolves a factory in a constructor. That instruction is now in all three briefs.

**What it cost and what it bought.** About two hours of wall clock and two orchestrator commits before a line of
implementation — the same shape as wave 1A's preparation, at three times the size. Against that: a NULL column in
every review-queue ticket the system has ever raised, a second writer of attendance hours, a wrong overtime
boundary that no lint can see (the operand is a decimal string), three doc errors that read as instructions, and
nine routes that would have shipped present, green and dead in three different styles.

## Wave 1A landed (6 Sep 2026) — and what reviewing it found

**The numbers.** Three Sonnet lanes, disjoint file sets, one checkout, own test database each.
~2,950 lines, four existing source files touched, **zero test files touched by any lane**. The api
suite went **2,832 / 119 → 2,870 / 81**: 38 tests green, none red.

**The review was worth more than the wave.** Five reviewers over five dimensions — money/time,
SQL/schema/transactions, contract conformance, present-green-and-dead, and «how is this green
without being right» — each finding then handed to a SEPARATE adversarial verifier whose default
was to refute it. **102 survived.** Every test was already passing when they started.

The two the orchestrator verified by hand before dispatching the rework:

- **`POST /punches/pair` had no legal-entity predicate anywhere.** `findPunchById` was
  `WHERE id = $1` and the pair took whatever entity the punch carried, so a caller in one entity
  could pair another entity's punch by naming its id. Every sibling query in the same file is
  scoped; this one was not, and no test covers cross-tenant access on a route that did not exist
  until this morning.
- **`ingest()` never returned `result: 'duplicate'`.** The checksum check existed only in
  `upload()`, so the PORT raised a raw 23505 — against its own doc comment, which promises
  «re-feeding one file is a `result: 'duplicate'` carrying the EXISTING batch, never a second
  batch and never a 409». `import-biotime-idempotent` was green throughout, because it goes
  through HTTP.

Also fixed in the rework round: `pair()` was not idempotent (23 extra pairs on a second run,
against PD-168's explicit words); `clean()` zeroed `rows_rejected` and re-labelled out-of-window
rejections as `punch_events_already_present`, which is PD-170 inverted; `department_string_mismatch`
fired on every resolved BioTime punch, making `matched_identifier` unreachable; `clean()` and
`pair()` both wrote the same `orphan`/`queued` row; queue and action rows landed in the default
legal entity; a punch that was both a collapsed duplicate and half of a noise pair was subtracted
from `kept` twice; a failed batch consumed its checksum forever.

**The lanes refuted four findings with evidence, and were right each time.** The best was
`punch_state_breaches_monitored`: told to either produce spec.md's «14» or report the field
unimplemented, the P3-T07 lane swept dozens of groupings, found none reproduces 14, established
that 14 exists ONLY in a hand-written note — the audited Python unit and `biotime_analysis.py`
never compute alternation at all — and declined to tune the engine to a number with no source.
That is PD-128's own failure mode, refused by a lane. **PD-175 corrects the documents instead.**

**One deliberate deviation from a ruled spec, and it was right.** §2.6's `else` branch still said
`displaced := every q in pending strictly before ok[0]` above a `pending := []` that clears
everything — so every pending check-in AFTER `ok[0]`, all inside the window and all still open,
was dropped without being queued. **That is PD-134's silent drop surviving one level down inside
the block PD-134 rewrote to remove it.** No pinned number moves (706 / 265 / 263 / 45 / 13), which
is exactly why every count-based test was green on the wrong reading. PD-174; `spec.md` corrected.

**Three things this wave deliberately did NOT do, each now a task rather than a silence.**

| | |
|---|---|
| **P3-T23 — landed `4f2ec2b`** | The deferred reader now has a fabricated byte-fed acceptance test and uses the official SheetJS CE 0.20.3 tarball. The raw customer workbook remains confined to the Python verifier. Production `filo_xls` upload wiring and the reparse ruling are explicitly P3-T34, not silently claimed here |
| **P3-T24** | Nothing calls `resolve()` → `clean()` → `pair()` from a real import. Both lanes reached this and both correctly refused to wire it: `c1` and `c2` call `ingest()` then `clean()`/`pair()` separately, so an `ingest()` that ran the pipeline would run it twice. PD-176 puts the call site in `upload()`. This is the wave's one accepted «present, green and dead», accepted only because it is named, owned and dated |
| **P3-T25** | `pairing-rate` is RED at 98.2 % against ≥ 99 %, and **the bar does not move**. The lane traced all 19 failing cells and showed every fix either invents a punch or breaks PD-128's 13. The resolution is in the same report: every pair this wave ships is `state_machine`, and §2.6's `roster_window` rule is not implemented — 99.6 % is a claim about ROSTER-AWARE pairing, so the gap is the missing feature, not a bad bar (PD-177) |

**One process note.** A lane wrote a temporary debug `console.error` into ANOTHER lane's file to
test a hypothesis, and the second lane found and removed it. Three lanes in one checkout is
efficient and it is not free; the file-changed-on-disk notice is what caught it.

## Wave 1A's preparation (6 Sep 2026) — four readers, a critic, and four rulings that were wrong

The nine wave-1 lanes are dispatched three at a time. Sub-wave A is **T05, T06, T07** — the three
that depend only on T03 and whose file sets are disjoint. Before dispatch, five agents read the
seventeen spec files those lanes own, the contracts, the migrations and PD-128…PD-165; a critic
then verified every claim against the tree. **The critic's job was to find what would make the
wave fail, and it found five things.** Three of them were defects in the tree, not in the plan.

**Two spec files could not be made green by any implementation, and a third asserted nothing.**
`c6:583`, `c9:325` and `inv-18:455` each assert the five-key ERROR envelope UNCONDITIONALLY,
above the `.toBe(200)` they exist to flip — so the day P3-T05 registers those routes each file
fails on the envelope line and **inverts instead of turning green**. This is P3-T03b's own
«inverse defect» surviving its critics in three files at once, and `inv-18:446-448` says the
false thing in words: «they hold on both sides of the red/green transition». Separately,
`c6`'s manual-pair test ends on «`resolved_review_item_id` is not null — the unpaired_punch item
this repair closed» with no such item anywhere in its world (a correct endpoint returns null),
and `inv-18`'s cleaning-report test reads `body.quarantined[0]` and asserts both ids are «not
null» — which on an empty array is `expect(undefined).not.toBeNull()`, and **passes**. All three
fixed in `4179ffb` (PD-166) and `cf113a0`, because an implementer may not edit a spec.

**Four of the six rulings the orchestrator drafted were wrong.** Each was sent to an adversarial
reviewer told to refute it, and settled by a synthesiser that spot-checked both against the tree:

| Draft | Outcome |
|---|---|
| `clean()` is «station B in full» — resolution, cleaning and pairing | **REFUTED** (PD-167). Three passes: resolve → clean → pair, an order the schema's own COMMENTs state. `c2` is the decisive witness: it seeds no identity and still requires `noise_pairs_discarded === 1` |
| both pairing rules persist; the second reconciles | **REFUTED** (PD-168). Unimplementable — no DELETE grant, no `status`/`run_no` on `punch_pair`. `naive` writes nothing |
| `physical_rows` lives in the `cleaning_report` JSONB | **REFUTED** (PD-169). That JSONB's EMPTINESS is the «has cleaning run?» signal. Real column, `0307`; T20's indexes move to `0308` |
| T05 registers the two `/punches` routes, and they are greenable | **REFUTED as one sentence** (R-I). True in substance, but it needed splitting into five, and it surfaced the two vacuous assertions above |
| `row_count` is distinct source rows | **NARROWED** (PD-171) — the all-or-nothing fallback undercounts a mixed batch |
| T05's `ingest()` forms the `filo_row` pair | **CONFIRMED** (R-C), with every column it must set |

**Two more things nobody owned.** `c2-noise-pair.spec.ts` sat in no lane's cell — struck from T06
because it imports no T06 symbol, never picked up by T05 or T07 — and it is *the only spec that
proves the `filo_row` pair the importer forms*. `pairing-rate.spec.ts` was in no cell either,
though it is the file that proves clean-then-pair composes. Both assigned in `tasks.md`.

**What this cost and what it bought.** Five reader agents and five refuters, about two hours of
wall clock, and two orchestrator commits before a single line of implementation. Against that:
three specs that would have inverted mid-wave with no legal move for the lane that met them, a
`clean()` written to the wrong shape in the largest lane of the phase, a migration collision on
`0307`, and a `row_count` defect that passes every test its own lane can run.

## P3-T04's four seed lanes (4 Sep 2026) — and what reviewing them found

Four Sonnet lanes wrote one seed loader each against the landed migrations; four Opus critics
then read each loader back against those same migrations, its sibling loaders and the corpus.
**Every one of the four was found to contradict something, and two of the contradictions were
blockers the drafting agent could not see about itself.** The pattern is worth keeping: writing
the consumer of a schema against the schema catches a lot, and having a second agent read the
consumer against the schema catches the rest.

- **`payable_seconds` was written without the rounding rule that governs it.**
  `insertAttendanceRecords` opens PD-110's guard — declaring, in SQL, that this transaction IS
  the payable layer — and then wrote `payable_seconds = duration_seconds` verbatim. The system
  rule set v1 is seeded ACTIVE with a `rounding` rule on `nearest_quarter` / `per_day`, i.e. a
  900-second step. So every non-zero payable value in the demo month was a number the rule that
  governs it could not have produced, written by the code that had just claimed to be that
  rule's engine. Fixed: the seed reads the active rule and rounds symmetrically; 100 % of 5,892
  non-zero values are now multiples of 900, and `device_seconds` stays exact.
- **Forty-two queue items named punch rows that do not exist.** `queue.ts` derived each subject's
  `punch_event_id` from a timestamp it formatted as `2026-08-02T05:00:00+03:00`, while
  `month.ts` — three steps earlier in the same `seedPhase3()` — derived the real ids from the
  same instant written `2026-08-02T04:00:00.000Z`. Same instant, different string, different
  sha256. The general fix is the one that removes the class: **the queue reads its subjects back
  out of the database** rather than re-deriving them, so a subject cannot fail to exist and its
  evidence is taken from the row it points at instead of from arithmetic.
- **A `DO UPDATE` would have broken the idempotency it was added to protect.** The review asked
  for `ON CONFLICT … DO UPDATE` in place of `DO NOTHING`, which is right. `review_queue_item`
  also carries a `BEFORE UPDATE` trigger (`review_queue_item_touch`, 0302) that stamps
  `updated_at := now()` on ANY update regardless of the SET list — so a plain `DO UPDATE` would
  have re-stamped a fresh wall clock on all 162 rows every re-seed. Neither the drafter nor the
  critic saw it; the fixing agent found it while verifying, and guarded the update with
  `IS DISTINCT FROM` so an unchanged re-seed never enters the branch. **No reviewer had
  mentioned the trigger. Verifying the fix is what found it.**
- **A يدوي record carried no `punch_pair`, and a comment asserted that was correct.** PD-12 and
  PD-108 both say the opposite in as many words — a manual from-to entry SYNTHESISES a pair with
  `pairing_method = manual`, «without it the entry-day rule and night/day split break». 1,127
  manual pairs now exist, with NULL event ids and exact durations, which is the shape 0300's
  CHECKs were written for.
- **One person, two sites, one full shift each, most days of the month.** About 8 % of seeded
  employees hold a second contract at a different site and both contracts have rosters, so the
  generator was manufacturing the exact `geographic_implausibility` and `over_16h_person_day`
  the detectors exist to find. A secondary contract is now seeded only on days its holder's
  primary is not working; zero people have records at two sites on one date.
- **Punches on a device the corpus says had gone dark.** GAS-DEV-01 is «صامت» from 2026-08-24 in
  `DEVICES`, has a failed batch, and raises a `silent` alert — and the month kept punching on it
  through the 31st. Those days now fall to يدوي, which is also the true story: a silent device is
  *why* a supervisor types the hours, and `gate.md` §3 item 10 walks exactly that.
- **The punch id was three columns and the natural key is four.** `punchEventId(device, badge,
  punchedAt)` omitted `punch_state`, so an in-punch and an out-punch on one badge in the same
  minute collided on `(id, punched_at)` and one was silently swallowed by `ON CONFLICT DO
  NOTHING`. The windows genuinely overlap around 06:35 in this generator.
- **Two numbers in the drafts were simply wrong, and are now measured rather than asserted.**
  The month's stated source mix was «آلي ≈ 80.5 %, يدوي 12 %» — but contracts with no usable
  badge and fingerprint-exempt contracts are 100 % manual on every work day, on top of the
  per-day draw. Measured against the seeded database on 4 Sep 2026: **آلي 78.6 % (4,770) ·
  يدوي 18.6 % (1,127) · مقترح 2.8 % (170)** of 6,067 records. The header now quotes the query.
- **Reported, not resolved:** no seeded `punch_pair` actually clears 20 hours, because every
  shift is roster-shaped (8–12 h). `over_20h_span`'s ten items therefore describe REAL pairs
  correctly and are not real examples of the condition. Said so in the loader rather than
  inventing a duration the row does not have.
- **And the eight month batches claimed to be successful BioTime pulls** in an estate where
  every device has `has_credentials = false` and every seeded `device_pull` is
  `skipped_no_credentials`. They are `csv_upload` now, with placeholder objects — which is what
  an estate with no credentials actually receives.

**`pnpm db:reset && pnpm db:seed` is idempotent in the strong sense** — same ids AND same
instants after a re-run and after a reset. That is what phase 3 newly made possible to get
wrong: phases 0–2 seeded reference data whose values are static, and this phase seeds a month of
TIME. Three clock reads were found and removed (`device.enrolled_at`, `stored_object.uploaded_at`
and the trigger above), and `gates/p3/seed-idempotent.spec.ts` compares the instants, not only
the ids, precisely because a `now()` in a seeded window is invisible until the demo is a day
older.

## Wave 2 (3 Sep 2026) — and what the four lanes found

Every one of the four reported something the plan had not seen, and three were real:

- **`api/src/platform/object-store/` was empty.** Phase 0 shipped the decision and the ledger
  table and no adapter; `onboarding.spec.ts`'s own header said so and nobody had read it. E-7
  could not have stored a photograph.
- **pg turns a DATE into a JS `Date` at local midnight**, so a `2031-01-01` expiry read in
  Asia/Amman is `2030-12-31T21:00:00Z`. The lane found it, measured the one-line fix against
  1,586 tests, and REVERTED it rather than change a file shared by three other running lanes
  — then reported it. That is the behaviour the brief asked for and it is worth naming.
- **`gate.md`'s A6 clause is not satisfiable**, which PD-42 had already recorded and the spec
  file had gone on asserting anyway. A `merge_candidate` names two persons; there is only ever
  one.
- And `movers-registered.spec.ts` contained two assertions that could not both pass — found by
  a lane that proved it rather than working around it.

**`pnpm -C api test` is green: 61 files, 1,867 tests.** typecheck, lint, lint:money,
`packages/contracts` (24) and `app` (172) are all green too.

## Wave 1 review (2 Sep 2026)

A five-dimension adversarial review over the ~5,500 uncommitted lines — money and dates,
authorisation and scope, resolution and cohorts, seed and transactional integrity, dead
controls — raised **30 findings**; each was then handed to three independent refuters with
distinct lenses (does the path exist · what else already prevents it · does anything actually
break). **Six survived**, and all six were real:

| Severity | Finding | Where it hid |
|---|---|---|
| critical | `ContractCohortSource` had no caller; every production completeness check and dry run still enumerated phase 0's seed array | every spec built its own checker |
| high | the seed wrote no `data_scope` rows, so every seeded login saw zero of 261 persons | every fixture writes its own scope rows |
| high | the price-list diff compared money as text, reporting rate changes that never happened | the gate spec only ever wrote canonical 4-decimal strings |
| high | a withdrawn role grant or data scope stayed live for a day, or came into force later | nothing asserted the resolved principal after a withdrawal |
| medium | `close()` could extend a contract forward, across its own successor | the exclusion constraint keys on the job title |
| medium | `GET /persons/by-job-number/{n}` bypassed the scope predicate | the scoped list in front of it looked like the boundary |

Four of the six are the same shape the project keeps producing — a control that is present,
green and dead — and the critical one is the fourth instance this session. Each fix now
carries a regression case in the spec file that owns it, and each case was verified by
SABOTAGE: the fix was reverted one line at a time and the case confirmed red, then restored
byte for byte. 24 findings were refuted by two or three refuters and are recorded in the
review transcript rather than acted on.

## Kimi quota log (closed 3 Sep 2026 — PD-98)

Kimi K3 is retired to `ORCHESTRATION.md` Appendix A and this log takes no further entries. It is
kept because it is the evidence behind PD-98: a primary implementer that delivered four lanes of
phase 0 and nothing afterwards. Lane failures from here are logged in *Implementer log* below.

The entry format was (ORCHESTRATION.md §3.2 step 4, as it then stood): `YYYY-MM-DD HH:MM · P<n>-T<nn> · matched text: "<…>" · tree: <clean | kept partial | stashed as …> · fallback: sonnet-5 · sticky for session: yes/no`

2026-09-02 14:35 · P0-T10 · matched text: "403 You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends." (matches `quota`, `usage limit`, `billing`, `subscription`) · tree: kept partial — `api/src/platform/http/http-request.ts` and `session.guard.ts` were written, compile cleanly and are on the right track, so they were left for the fallback to continue from (§3.2 step 1) · fallback: sonnet-5 · sticky for session: YES. The message names no reset time inside this session, so §3.2 step 5's re-probe exception does not apply; every remaining task goes to Sonnet 5. P0-T12 and P0-T13 were already in flight when the window filled and were left to run.

2026-09-02 14:50 · P0-T12 · matched text: same 5-hour usage limit · tree: clean — the lane was still reading when the window closed and had written nothing · fallback: sonnet-5 · sticky: yes
2026-09-02 14:50 · P0-T13 · matched text: same 5-hour usage limit · tree: kept partial — monthly-evaluator.ts, dry-runner.ts and activation.service.ts (~37 KB) were written and compile, but dry-run.factories.ts was never wired to them, so the three gate specs were still red · fallback: sonnet-5 · sticky: yes

All three lanes in flight at 14:35 hit the same account-wide window. Kimi K3 delivered T05, T07, T08 and T09 before it closed — the four hardest lanes of wave 1, including the resolver and the money value types.

2026-09-02 18:58 · P1-T03, P1-T04, P1-T05 (all three lanes, one window) · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." (matches `quota`, `usage limit`, `403`, `subscription`) · tree: CLEAN — all three read the repo and wrote nothing · fallback: sonnet-5 · sticky for session: YES.

This is a different limit from phase 0's. Phase 0 hit the FIVE-HOUR window, which reset overnight — and it did: the re-probe at the start of this session succeeded, Kimi accepted all three briefs and began work. What it hit this time is the SEVEN-DAY window, which by definition cannot reset inside this session and will not reset inside the next one either. §3.2 step 5's re-probe exception ("the error text names a reset time that falls inside the session") therefore does not apply, and neither does step 6's "re-probe at the start of the next session" in any useful sense until the week turns.

**Consequence the owner should weigh (PD-16, ORCHESTRATION §8):** the model policy makes Kimi K3 the primary implementer and Sonnet 5 the fallback. With the weekly window closed, ALL of phase 1's implementation — waves 1 and 2, sixteen tasks — runs on Sonnet 5 and costs Claude budget rather than Kimi quota. Kimi delivered four of phase 0's hardest lanes (T05, T07, T08, T09) and, so far, none of phase 1's. Nothing is blocked; this is a cost question, not a correctness one.

2026-09-02 21:12 · re-probe · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." · tree: CLEAN (the probe brief only reads one file) · fallback: the session's own model · sticky for session: YES.

The weekly window has not turned, exactly as the previous entry predicted, so §3.2 step 6's
re-probe was run and failed as expected. **The owner had already been told this is a cost
question and delegated the decision, so this session ran every implementer lane on the
session model (Opus 5) rather than on Sonnet 5.** That is a deliberate departure from PD-16's
fallback rung, taken because the previous session's Sonnet lanes stalled mid-implementation
on these same briefs and phase 1 is the identity and authorisation kernel that phases 2–8
build their scope predicates on. Kimi K3 has delivered none of phase 1.

2026-09-03 11:36 · P2-T04, P2-T05, P2-T06 (all three lanes, one window) · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." (matches `quota`, `usage limit`, `403`, `subscription`) · tree: CLEAN — all three relays failed at authentication and touched zero files (`result.json` → `touchedFiles: []`, `status: "failed"`) · fallback: sonnet-5 · sticky for session: YES.

The preflight passed — `kimi --version` 0.38.0, `kimi doctor` valid, `default_effort = "max"`
on both K3 aliases — which is worth recording because it means the preflight cannot detect
this failure. Kimi's config is correct and its binary works; the account's weekly window is
closed. §2.2 checks the configuration, and quota is not configuration.

The weekly window that closed on 2 Sep has still not turned, so §3.2 step 5's re-probe
exception does not apply and phase 2's remaining lanes (T07, T08 and everything in waves 2
and 3) went straight to Sonnet 5 without a probe — the sticky rule, applied at the top of
the wave rather than task by task. **Kimi K3 has now delivered none of phase 1 and none of
phase 2.** Phase 0's four lanes remain the only work it has done on this project.

One thing this session does differently from the last: the previous session recorded that
its Sonnet lanes «stalled mid-implementation on these same briefs» and ran phase 1's lanes
on Opus 5 instead. Phase 2's lanes start on Sonnet 5 as PD-16's fallback rung specifies,
and the orchestrator reviews every diff against the tests before anything lands — if a lane
stalls or returns work that does not hold up, the orchestrator takes that task directly
rather than re-dispatching it down the same rung.

## What writing the thirteen screen specs found (3 Sep 2026)

Twenty-six agents — one author and one adversarial critic per file — wrote `app/test/pages/{a08,r01…r11}.spec.tsx`
and `app/test/r07-has-no-mutations.spec.ts` against the LANDED api. None of the findings below
was fixable from inside a test file; every one was reported rather than worked around, which is
what the brief asked for. **Ten of them were found independently by more than one author**, which
is the strongest signal in the list.

Fixed in the same commit (`ed9210a`): the ten screen permission codes. Everything else is open
and belongs in T12/T13/T14's briefs or in the gate.

### The one that is a control failing on the screen it was written for

- **`Segmented touch` renders `min-h-[40px]`** (`app/src/ui/Tabs.tsx:81`), four pixels under
  DS-54's 44. R-6 is the phase's ONLY `device: 'touch'` screen and uses `Segmented touch` for both
  the scope and the transition rule, so `gate.md` §3.6's «≥ 44 px targets» is false on the screen
  the clause was written for. `Button touch` (`min-h-[44px]`) and `IconButton touch` (`w-11 h-11`)
  are correct — it is one primitive, one character. `app/src/ui/` is DO-NOT-EDIT (PD-6), so this
  needs the owner's word before the R-6 lane runs.

### Validation that is not there (a 500 where the envelope promises a 422)

- **`TransitionDayController.list` applies no query schema.** `listTransitionDaysQuerySchema` is
  exported and used nowhere, while its sibling `ProjectionController` validates with
  `@Query(zodBody(...))`. A malformed `period` reaches `read.ts`, is interpolated as
  `${period}-01` and cast `::date` — a Postgres error, so a 500 instead of a 422, and unknown
  filters are silently dropped.
- **`PatternController.duplicates` validates nothing.** `query['period'] ?? ''` bypasses
  `periodString`, so `2026-13` reaches `periodStartOf` → `$1::date` → 500; `department` and
  `include_retired` are dropped though the list endpoint beside it accepts them.
- **One BR-14 refusal, two codes.** `GET /patterns` answers `422 PatternScopeRequired`;
  `GET /patterns/duplicates` answers `422 ValidationFailed` with a different Arabic message. A UI
  branching on `code` has to know both.

### Round trips that cannot round trip

- **`GET /shift-types` returns `HH:MM:SS`; `updateShiftTypeSchema`'s `timeString` accepts `HH:MM`
  only.** Read a shift type, change its name, PUT it back — 422 on a field nobody touched.
- **`PgShiftTypeService.list` appends `site_id = $1` with no `OR site_id IS NULL`**, so the
  every-site catalogue entries migration 0200's own comment describes are invisible the moment
  R-1 filters by site.
- **Nothing maps `23505` on `shift_type_code_live` to a 409** though `calendar-support.ts` has the
  pattern; **`ShiftTypeRepository.create` returns a literal `0 AS usage_count`**; and **a 24-hour
  window** is CHECKed in 0200 and branched in `boundarySplit` but refused by
  `createShiftTypeSchema.superRefine`, and would compute `nominal_seconds = 0` in `create`.

### The projections, and what R-7 cannot say

- **`rosterHoursQuerySchema` has no `face` field** while `requiredHoursQuerySchema` does, and
  Zod's non-strict object SILENTLY STRIPS it — so `gate.md` §3 check 8's «switching the face»
  moves المطلوب and can never move `roster_hours`. A lane that sends `face` to both gets no 422
  and watches one number sit still.
- **Neither projection query schema accepts `site`** (silently stripped), **neither response
  carries a name or job number** — so R-7 must join `GET /persons`, which has no id-batch filter —
  and **`read.ts` returns `totals: {}`** for both, so INV-9's totals are empty on the two endpoints
  the phase is named for.
- **`GET /transition-days` carries no name or job number either**, while the approved R-11 layout
  has an «الموظف» column. `read.ts` already joins `employment_contract`; `p.name_ar,
  p.master_job_number` is one line.
- **`spec.md` line 294 describes `breakdown` with a `seconds` field**; the landed contract has
  `required_seconds` AND `roster_seconds` (PRD-INV-22 is the whole point) and
  `special_period: {id, name_ar, adjust_kind, adjust_value, face}`. The spec must follow the
  contract, or the R-7 lane invents `seconds`.
- **`spec.md` §5's R-7 row against `gate.md` §3.8.** §3.8 asks the breakdown for «6 + 6» and the
  outgoing/incoming pattern; after migration 0207 `boundary_split` says the day IS two crews'
  halves but never which two or how big — those live only on `TransitionDayRow`. Either §5's R-7
  row names `/transition-days`, or §3.8 relaxes to «this day is split». One of the two is wrong.

### Filters and columns the screens need and the API does not have

- **`listPatternsQuerySchema` has no `period_kind`**, so R-4 must filter yearly plans in the
  browser; and **no `cycle`**, so R-2's «الأنماط المستخدِمة لهذه الدورة» card has no endpoint at
  all. Either add the filters or drop the card — a decision, not a wiring task.
- **`PatternRow` carries no member or assignment count**, so R-3's «إجمالي الأعضاء المُصرَّح بهم»
  cannot be wired to anything.
- **`findDuplicateCandidates` has no `dedup_of_pattern_id` filter**, so the finder keeps proposing
  a pair somebody has already marked. Whether the drawer should settle after a mark is decided by
  neither `spec.md` §2.7 nor `gate.md` §3.4.
- **`varianceQuerySchema` and `VarianceRow` have no site dimension**, so R-10's «الفروقات مجمَّعة
  حسب الموقع» card is not buildable from this endpoint (the department→site join is INV-8's), and
  nothing gives R-10 a period control.
- **`raw_source` is write-only** — neither `DeclarationRow` nor `DeclarationImportPreview['rows']`
  returns it — so nothing in phase 2 can render a D/N/OFF grid.
- **There is no bare `GET /commercial-contracts`**, so A-8's recognition matrix costs one call per
  client.
- **`special_period_adjustment.archived_at` has no route that sets it**; spec §4 ships GET/POST/PUT.
- **`PgHolidayService.list()` has no `archived_at IS NULL` filter** while `calendars()`'s
  `holiday_count` excludes archived, so the two disagree; and `holiday_one_per_date` plus
  `findExistingHoliday()` together make an archived date impossible to re-enter.

### Shapes and labels that contradict each other

- **`DataTable`'s footer prints «الإجمالي عن {rows.length}» over the rows it was handed.** A wired
  screen that feeds `col.total` from the server's `totals` prints the whole-set figures under a
  label saying they were computed over the page. Affects R-3, R-5, R-9, R-10 and R-11 alike.
  `app/src/ui/` is DO-NOT-EDIT: either `DataTable` gains a `totalRowCount` prop or paged screens
  stop using its footer.
- **`R06Flip.tsx:39` offers «تقسيم 6/6» · «ساعات كاملة لليوم الداخل» · «ساعات كاملة لليوم الخارج»**
  against `TRANSITION_DAY_RULES = double_shift | enforced_rest | split_at_handover`. Two offered
  values name nothing the enum contains and two enum values have no control anywhere in the app.
  R-2 and R-4 render the same seed strings, so the gap is phase-wide.
- **`flip.ts`'s `cutover_moment` comment says «midnight for `enforced_rest` and `double_shift`»**;
  `computeTransitionDay` returns `null` for both. The comment is the wrong half of the pair, and a
  `null` rendered as `00:00` would be a cut-over the operator was never shown.
- **`preview.ts` computes exactly one month** (`periodOf(input.effective_from)`), while spec §5's
  R-6 row and README §6 promise Δالمطلوب and Δ`roster_hours` PER MONTH — and a mid-month flip
  changes every later month.
- **R-11's «أيام الانقسام 6/6» tile contradicts migration 0207**: 0207 counts any day two crews
  worked, which includes a `double_shift` 12 + 6. One line of the spec or the label settles it.
- **`RecognitionWarning` is exported from nowhere.** `HolidayController.list` widens it to
  `unknown[]`, and the shape is now hand-copied in three places. It belongs in
  `packages/contracts`.
- **`gate.md` §2's app row is stale twice over**: «the twelve wired pages against **msw** with
  **OpenAPI examples**» — msw is not installed (phase 1 established `vi.stubGlobal` instead) and
  there is no OpenAPI document (`openapi.controller.ts` serves `paths: {}`, recorded in §2a) — and
  it says R-7 «renders no button that posts» where `spec.md` §5 says a test «greps the page». Only
  the grep is verifiable.
- **`gate.md` §3.3's Cementra 6×1 cannot legally carry a `boundary_day`** — segment two starts on
  day six, and both `createCycleSchema`'s refinement and `cycle_boundaries_aligned()` refuse it —
  so §2's «58/58 boundary Sundays» is a property of 7-on/7-off only.
- **`spec.md` §4's generate row** (`period_kind: yearly_plan | monthly_slice`, no `pattern_codes`)
  contradicts the landed `generateSchema`, where `pattern_codes` is required.
- **`spec.md` §5's R-4 «per-month المطلوب»** is `roster_hours`, not المطلوب (PRD-INV-22).
- **`b6` and `spec.md` §2.7 write «mapping `"12*2"` → …» as if `12*2` were the CODE**, while
  `code`'s regex in `packages/contracts/src/common.ts` forbids `*`. Landed, `D`/`N` are the codes
  and `12*2` is the duty string — so the unmapped set is `N` and `OFF`, not `6*1`.
- **`spec.md` §4 annotates the declaration import `(multipart)`** while `DeclarationController.import`
  is `@Body(zodBody(importDeclarationSchema))` with no `FileInterceptor` anywhere, and
  `declaration.ts`'s comment describes a parser that does not exist. One of the two documents has
  to move; the spec assumes browser-side parsing.
- **A-8's landing year is specified nowhere.** The fixture seeds 2026/2027/2028 and
  `HolidayCalendarController.list` orders `year DESC`, so a wiring that opens on the newest
  calendar opens on an empty 2028. Correct today by accident; rots on 2027-01-01.

### Two that are decisions, not defects

- **R-9's «نسبة التطابق» and «الفروقات بين إعلان العميل والإسناد الداخلي» cards** have no data
  behind them and the spec deletes them by assertion. Removing surface from an approved screen is a
  PD-6 change and wants a decision record.
- **Where R-9's `(contract, department)` scope comes from** is named by neither `spec.md` §5 nor
  README §6. The spec makes it reachable, not specified.

## One test database, one vitest at a time (3 Sep 2026)

**The api suite is green.** `pnpm -C api exec vitest run test/gates test/invariants test/cases
test/authz test/platform`, with nothing else running: **93 files, 2,512 tests, 0 failures.**

That number is here because getting it cost an hour, and the reason is worth writing down
plainly so the next session does not pay it again.

**What happened.** Two vitest invocations were running against `tajwal_test` at the same time —
an implementer lane verifying its own work, and the orchestrator verifying the same work. The
harness truncates every business table in a `beforeEach` (`test/setup.ts`), so one process's
`TRUNCATE` lands inside the other's `seedAll()`. The failures are never assertions; they are
whatever the half-applied seed happens to violate next, and they move between runs:

```
insert or update on table "role_permission" violates foreign key constraint
  "role_permission_permission_id_fkey"        ← in seedRolePermissions
duplicate key value violates unique constraint "permission_code_key"
duplicate key value violates unique constraint "reason_code_domain_code_key"
conflicting key value violates exclusion constraint "user_role_no_overlap"
deadlock detected                              ← inside truncateAll's TRUNCATE
```

The first is the tell: `role_permission` cannot reference a `permission` row that does not
exist unless something removed it between two consecutive awaits in `seedAll()`.

Four runs of one file reported 13, 6, 3 and 4 failures. **Every one was this.** An earlier
version of this section called it a latent harness flaw and told P2-T15 to fix it first; that
was wrong and is retracted. `api/vitest.config.ts`'s `fileParallelism: false` does its job.
`pnpm gate` in ONE process is a trustworthy signal.

**Three rules, each learned the expensive way:**

1. **One vitest at a time against `tajwal_test`.** If an implementer lane is verifying, do not
   verify alongside it — wait, or point one of them at a different `TEST_DATABASE_URL`. Phase 1
   already established the mechanism for that (`tajwal_test_l1`…`l8`), and about twenty of those
   databases are still on the server.
2. **Never run `pnpm db:reset` while any vitest is alive.**
   `api/src/platform/db/reset.cli.ts` reads `TEST_DATABASE_URL` as well as `DATABASE_URL` and
   drops BOTH databases `WITH (FORCE)`, terminating every open connection. Doing it once, to
   time the seed, produced `database "tajwal_test" does not exist` in the middle of a run.
3. **A SIGKILLed run poisons the next one.** Its backends can still hold locks and the next
   run's `TRUNCATE` deadlocks against them. Before believing a red run, check
   `SELECT count(*) FROM pg_stat_activity WHERE datname = 'tajwal_test'`.

**One thing phase 2 did change, and it is real.** `seedAll()` went from about 2 s to **17–20 s**
on a from-scratch database while T11-2 was being written — the generator's 3,224 `pattern_day`
cells, 297 assignment segments and eleven real flips. PD-102 brought it back to **2.0 s fresh,
1.2 s repeat** by stopping the seed warming a cache that every read refreshes anyway. It matters
because the harness truncates and reseeds PER TEST: at 20 s a seed, phase 0's thirteen-case seed
gate alone would spend four minutes seeding. Phase 5's seed will be larger again, and the same
discipline applies — measure `pnpm db:seed` when it grows.

## Implementer log (from PD-98, 3 Sep 2026)

One line per lane that did not deliver, and who finished the task
(`ORCHESTRATION.md` §3.2 step 4): `YYYY-MM-DD HH:MM · P<n>-T<nn> · <what the lane did> ·
finished by: <sonnet-5 delta | opus-5 orchestrator>`. This is how the owner sees what the model
policy costs against what it delivers — the Kimi quota log above is the same record for the
policy it replaces.

2026-09-03 15:45 · P2-T11-1 · the lane wrote all four files and died on `API Error: 529 Overloaded` — a server-side fault, not quota and not its own — one step before its verification loop · finished by: opus-5 orchestrator (ran the gates, found the `dist/` rebuild the lane never reached, reviewed the diff line by line). The work itself needed no change.
2026-09-07 13:13 · P3-T15 lane B · Kimi K3 wrote `T02DailySheet.tsx`, `T08Adjustments.tsx` and `useAcceptOutOfRoster` (typecheck clean) and died on `provider.auth_error: 403 You've reached your 5-hour usage limit` before the spec edits and the verification loop; tree kept partial · finished by: sonnet-5 continuation via `claude-delegate` (48 min, the spec fixtures + gates), then the orchestrator's review fixes

## Phase 0 gate evidence (gate.md §5)

Commit: `c6c4d9e`. `pnpm gate` exits 0.

| Suite | Files | Tests |
|---|---|---|
| `packages/contracts` | 1 | 24 |
| `api` | 30 | 630 |
| `app` | 8 | 172 |
| **total** | **39** | **826** |

**PRD §9 exit gate, clause by clause**

| Clause | Where it is proved |
|---|---|
| `INV-5` green | `inv-05.spec.ts` — `lint:money` rejects all 10 bad fixtures by rule, accepts the ok set, trips INV-2 on the same file without the projection exemption, exits 2 rather than 0 when the linter itself cannot run, and NUMERIC arrives as a string |
| `INV-10` green | `inv-10.spec.ts` — DELETE, TRUNCATE and CREATE all raise `insufficient_privilege` as the app role; the three append-only tables refuse UPDATE while still accepting inserts |
| `INV-15` green | `inv-15.spec.ts` — the freeze holds against the OWNER role, a draft still edits freely, activation cannot be faked past its constraints |
| overlapping targeting across ≥3 scope levels incl. person resolves deterministically | `resolution-three-scopes.spec.ts` — four scope levels, four subjects each landing on a different rule, 100 identical resolutions, `not_in` leaving the excluded person on the next scope down, and an activated site profile NOT winning |
| a deliberate tie halts naming both rules | `tie-halts.spec.ts` — 9 cases incl. 50 concurrent resolutions halting on the same pair, no fall-through to the system rule beneath, and a different priority on the same overlap resolving cleanly |
| completeness rejects a seeded gap and a seeded ambiguity with the cohort named | `completeness-gap-and-ambiguity.spec.ts`, `completeness-person-scope.spec.ts` — including a person-scope finding reported for that person's cohort ONLY |
| a dry run reports a per-employee money difference | `dry-run-money-difference.spec.ts` |
| a template version change leaves an activated snapshot resolving unchanged | `template-version-snapshot.spec.ts` |

**§4 performance** — trace retrieval median **0.3 ms**, worst **0.6 ms** over 100,000 rows across 12 partitions (budget 200 ms). Completeness check **14 ms** over 240 cohorts × 24 kinds (budget 5 s).

**§3.9 backup and restore, run for real** — `ops/backup.sh` then `ops/restore.sh` into `tajwal_restore`: **24/24 tables match row for row**. The refusals were tested too: pointing `restore.sh` at `tajwal_dev` exits 1 and leaves it untouched.

**§3 manual checklist** — items 1 and 9 were exercised against the running server and the real database (login 201 with an HttpOnly signed cookie, `/auth/me` returning realm `staff` with `payroll_accountant` and 21 permissions, `/rule-sets` returning `total_row_count` 5, `/auth/me` 401 immediately after logout; and the restore above). Items 2–8 are covered by the five screen specs at component level with a stubbed fetch, which is strong evidence but is NOT the same as a person clicking through the built app. **A human should still walk items 2–8 before the phase is shown to the customer.**

## Phase 1 gate evidence (gate.md §5)

Run 3 Sep 2026 at `e9f8a6b`. Full record, including every status code the walk produced, is
`docs/phases/phase-1-org-identity-access/gate.md` §6.

**Suites.** `pnpm gate` green: typecheck, lint (0 errors), `lint:money`, contracts 24/24,
**api 1,870 tests across 62 files**, **app 511 tests across 24 files**. `pnpm gate:phase 1` green.

**Tests per group.** Group A **81** — A1 8, A2 12, A3 7, A4 6, A5 9, A6 5, A7 7, A8 13, A9 8,
A10 6. `invariants/` **52** — INV-5 18, INV-8 16, INV-10 10, INV-15 8. `gates/p1` **240** across
20 files (largest: `external-lifecycle` 30, `merge` 21, `scoped-external-rep` 17, `seed-witnesses`
16, `identity-resolution` 15, `mobilization-preview` 15). `gates/p0` **283** (still green — the
cohort rewiring and the reason-code superset were the two it needed). `authz/` **1,206** —
`matrix.spec.ts` 1,202 plus 4 coverage cases. `platform/` **8**.

**Matrix rows asserted: 1,090** — 10 roles × 109 permissions, every cell written out in
`api/test/authz/matrix.ts`. The ten roles are the PRD's eight plus the two this phase seeded:
**`internal_auditor`** and **`data_entry`**.

**§4 timings** (recorded, not gated — no PRD §7.1 budget names this phase). `GET /persons` first
page, 50 of 281: **6–20 ms** against a «< 600 ms locally» expectation. Completeness check over
`ContractCohortSource`: **21–27 ms** for **302 cohorts, 0 errors, 0 warnings**, against phase 0's
5 s. Both measured on the real server over the seeded dev database, after the walk had grown
the population by 20.

**Read audit events from the manual walk: 9** (`action='read'`, `entity_type='person'`), within
83 audit events for the whole walk — 48 `create`, 16 `update`, 9 `read`, 4 `login`, 2
`login_failed`, and one each of `import`, `approve`, `suspend`, `apply`.

**INV-17 deviation (PD-14).** PRD §9 gates `INV-17` («every advance voucher carries a person
key» — `NOT NULL` + FK on `advance`) in phase 1. `advance` is created in **phase 5**, so
`INV-17` is asserted there and phase 5's `gate.md` lists `inv-17.spec.ts`. This gate does not
claim it, and §1 of `gate.md` says so verbatim.

**What the walk itself found.** Nothing that needed a code change — every refusal was the right
refusal. Three are worth naming because a walk is the only thing that could have produced them:
`rules.site_profile.apply` is held by `hr` and `payroll_accountant` while `rules.rule_set.activate`
is held by `project_manager` and `super_admin`, so applying a profile and activating the result
are genuinely two pairs of eyes; a **renewal** of a commercial contract suspends nobody, and only
ending a client's last live contract cascades; and setting a field to *hidden* takes effect on a
session that is already open, with no re-login, because the visibility matrix is read per request.

## Phase 2 gate evidence (gate.md §5)

**Gate run commit:** `73088e4` (P2-T15, 3 Sep 2026). `pnpm gate` exits 0 — `typecheck`, `lint`
(0 errors), `lint:money` clean, then the three suites. `pnpm gate:phase 2` exits 0: **16 files,
174 tests**.

| Suite | Files | Tests |
|---|---|---|
| `packages/contracts` | 2 | **41** |
| `api` | **95** | **2,522** |
| `app` | 37 | **726** |

**Per group, counted by vitest rather than by grep** (`--reporter=json`, one run, whole suite):

| Group | Files | Tests | | Group | Files | Tests |
|---|---|---|---|---|---|---|
| `invariants/` | 10 | **103** | | `gates/p0` | 25 | 285 |
| `gates/p2` | 16 | **174** | | `gates/p1` | 20 | 240 |
| `cases/b` (B1–B9) | 9 | **156** | | `cases/a` (A1–A10) | 10 | 81 |
| `authz/` (matrix 1,462 + coverage 4 + screen-permissions 4) | 3 | 1,470 | | `platform/`, `fixtures/p2` | 2 | 13 |

`invariants/` per file: `inv-02-ci-grep` 7 · `inv-02-no-write-path` 9 · `inv-02-refresh-requires-tx`
8 · **`inv-02-absence-reduction-scope` 5 (new, P2-FIX-06)** · `inv-03` 8 · `inv-05` 21 · `inv-08` 16
· `inv-10` 10 · `inv-15` 8 · `inv-22` 11.

`gates/p2` per file: `assignment-split-and-open-ended` 17 · `special-period-window` 17 ·
`dedup-finder` 14 · `roster-variance-hours` 14 · `holiday-change-regenerates-day-kind` 13 ·
`g4-single-employee-midmonth-flip` 12 · `flip-forward-only-and-role` 11 · `generate-idempotent` 10 ·
`generator-handover-split` 10 · `projection-ph-difference` 10 · `flip-preview-stale` 9 ·
`transition-rules` 9 · `projection-reads-override-first` 7 · `required-hours-faces` 7 ·
`seed-idempotent` 7 · `seed-phosphate-plan-matches-fixture` 7.

`cases/b` per file: b1 32 · b2 15 · b3 8 · b4 22 · b5 17 · b6 13 · b7 19 · b8 14 · b9 16.

**The twelve wired screens** (`app/test/pages/`): a08 19 · r01 19 · r02 18 · r03 18 · r04 13 · r05 14
· r06 21 · r07 17 · r08 17 · r09 17 · r10 16 · r11 18 = **207**, plus `r07-has-no-mutations` 8 =
**215 across 13 files**. `render.test.tsx` mounts all **81** screens bare and green.

**Performance (gate.md §4), measured this session on a clean database.** The three numbers are
`console.log`ged and the default reporter hides them — read with
`pnpm -C api exec vitest run --config vitest.perf.config.ts --reporter=verbose`:

| Measurement | Result | Budget |
|---|---|---|
| المطلوب recompute, **456 contracts × 2026-08** | **673 ms** | < 2,000 ms |
| 403-day plan generation, **8 crews** | **59 ms** | < 3,000 ms |
| Monthly slices for a year, one yearly plan | **21 ms** | < 1,000 ms |

Each has its denominator asserted before its timing — 912 projection rows, 3,224 `pattern_day`
cells, 12 slices — because a refresh that got fast by computing less has not got fast. The
regeneration path is NOT in these numbers; carried-forward item 26.

**SUPERSEDED AS A BASELINE, 4 Sep 2026 (carried-forward item 44).** These three were measured on
a tree whose six non-Phosphate site patterns covered January only, so `rostering_day()` returned
NULL for **208 of 286 contracts** and the 456-contract آب recompute walked a roster that did not
exist for most of the estate. P3-FIX-02 took `pattern_day` from 217 authored rows to 2,343 and
made six more sites' walks real. The denominators above are exactly what changed — 912 projection
rows is a count taken against the same wrong data — so the numbers are kept here as the record of
what was run, and are NOT to be cited as the current baseline until `pnpm perf` is re-run on the
corrected seed.

**The corpus fixture.** `shasum -a 256 api/test/fixtures/p2/phosphate-roster-2026.json` →
`02e74e4a8c9b7acf0018c8f44865f5e6e9ebbe077de91ce93f987a12cd1d6f80`, recomputed at the gate and
identical to `PHOSPHATE_FIXTURE_SHA256` (`api/test/fixtures/p2/index.ts:135`), which lives in a
different file and is asserted first and alone in `b3`. Added in **`e56a049`** (P2-T02) and never
modified since. It records its own source: `Phosphate_Salary_7_2026.xlsx`, sheet `Roster`, workbook
sha256 `0dd9cbc1…`, range 2026-01-01 → 2027-02-07, 403 days, 58 Sundays. **b3 is the only file in
case group B whose goldens are hash-pinned** — a future «fix» to any other case-B constant is a doc
diff, not a test failure.

**The G4 note, in the words §5 asks for:** *re-approval hook called; approvals exist from phase 3/6.*
`g4`'s `ApprovalReopenSource` double is called with the contract and the range from the effective
date; the live preview walked in `gate.md` §6 returns `reopen_days: []` with
`reopen_source: "NoApprovals"`. That sentence is §1's «acceptance note», which existed nowhere in the
repository until now — §1 was the only place the phrase appeared.

**`unconfirmed` tags left in the seed,** measured against `tajwal_dev`: `holiday_calendar` **1 of 1**
(the whole 2026 calendar — «أنا ما حدّدت العطل بالسنة», third meeting §9); `holiday` **15 of 15**;
`special_period_adjustment` **1 of 5** (the Shutdown SM-03 window, س7 — the other four are the two
confirmed Ramadan mappings and the two re-expressed SPECIAL_MONTHS rows). Neither hedge maps to a
numbered DD; both belong to the third meeting's open questions.

**Migrations phase 2 added:** `0200` the twelve rostering tables · `0201` the projections and their
refresh queue · `0202` `flip_preview` · `0203` `cycle_definition.name_en` (declared in the contracts
and never a real column) · `0204` the walk as one set-oriented SQL pass · `0205` the queue's
`consumed_at` (PD-96) · `0206` `idempotency_key.released` (PD-97) · `0207` the transition day drawn
as the split it is (PD-99). `0205`–`0207` are all fixes landed inside the phase.

**Authorisation.** 26 `rostering.*` permissions, **every one held by at least one role** (checked
against `role_permission` on a fresh seed, not against the matrix file). The twelve screens gate on
eleven of them; `screen-permissions.spec.ts` fails in both directions.

**The gate audit.** Eight read-only lanes over §2 clause by clause, the client–server seam and the
"present, green and dead" class, each lane's findings then handed to an adversarial verifier
instructed to refute: **12 raised, 6 confirmed, 6 refuted.** None `blocks-gate`. A completeness
critic on top found the one thing no lane had looked at — that §5 and §1's acceptance note did not
exist — and the absence-reduction seam that became P2-FIX-06. All of it is in *Carried forward*,
items 21–30.

**Two defects the gate itself found, both fixed before it closed.** **P2-FIX-05:** `pnpm gate` was
green on its first run and RED on three of the next four — `app/test/pages/e06.spec.tsx` waited on
`waitForAccountRequest()`, which the `fetch` stub satisfies before its promise settles, then ticked
twice; under 37 files in parallel that caught a loading render where a settled one was expected.
Five runs of the file alone were green every time, which is why nobody had seen it. **This is
P2-FIX-04's own lesson** — *waiting for a request is not waiting for a render* — in a phase-1 file it
never reached. Ten consecutive full-suite runs green after the fix. **P2-FIX-06:** carried-forward
item 21 / PD-103.

**State left behind:** the walk mutated `tajwal_dev`; `gate.md` §6's last paragraph lists exactly
what, and `pnpm db:reset && pnpm db:migrate && pnpm db:seed` restores it. `tajwal_test` was never
touched by the walk.


## Open blockers

Questions only the owner can answer, with the exact question and what is blocked. Everything else continues.

**Still open for the owner (30 Sep 2026):** PD-501 (bill on the signed paper's figure or the computed one — left open by owner instruction; `signed_sheet` refuses 409 meanwhile) · Q-P2-1 below · A34 (the daily-sheet template catalogue — a design question from BURNDOWN-2).

**Q-P6-1 · CLOSED 30 Sep 2026 by PD-624 — the run keeps computing every classified day; a day with `payroll_eligible = false` is a non-overridable close blocker and refuses the payment-run freeze (P-11 «أيام بانتظار الاعتماد»). PD-629 adds the booking-month lock on payment start/settlement. The original question is kept below for the record.**

**Q-P6-1 (as raised) · Does the payroll run compute an UNAPPROVED person-day?** (18 Sep 2026, PD-453.) Phase 5's
run reads every classified day of the period; phase 6 adds `attendance_record.payroll_eligible`
(true once every holding station up to payroll intake has approved — never the client, FR-WFL-4)
and M2 pins it, but the run does not filter on it. The customer's lifecycle (requirements §6:
«… → HR → payroll intake») reads as «payroll takes approved days», and the corpus's practice is
«payroll computes the sheet as it stands at month end». Shipped default: today's behaviour — the
run reads every day; `payroll_eligible` is exposed for the intake to adopt. Blocked: nothing —
the wiring is a P5-FIX with a chain seed in the twelve corpus fixtures once answered.

**Go-live checklist item (PD-449, not a question):** `pnpm perf` on the VPS (DD-2) recorded
before P9 — the phase-3 §4 import line is accepted on the laptop ladder until then.

(none — nothing in phase 0 was blocked on a decision only the owner could make)

**Q-P2-1 · What should `PUT /assignments` do when the date equals the standing segment's own start?**
Found in review of P2-T06, not by a test — no test and no line of `spec.md` covers it. The
segment cannot be split there: shrinking it to its own start makes an empty range and
migration 0200's `pattern_assignment_valid_range CHECK (valid_from < valid_to)` refuses it,
so the request came back `500` rather than in the error envelope. It is reachable from R-5 by
dragging a boundary onto the day the segment begins, or by re-assigning a contract on the
same day its current segment started — correcting a mistake the same day it was made.
Shipped behaviour is now an explicit `409 AssignmentOverlap` naming the standing segment
(PD-90). The alternative the owner may prefer is REPLACE-IN-PLACE: change the standing
segment's pattern and keep one row, which is what someone correcting a same-day mistake
probably means. That is a data-model question — replace-in-place loses the fact that the
first pattern was ever assigned, and this project's other tables all keep it — so it is not
being decided in a lane. Nothing is blocked: the refusal is honest and the tests are green
either way.

**Q-P3-1 · CLOSED 18 Sep 2026 by PD-448 — it was already answered by PD-142 (4 Sep): `c10` is SPLIT, its CSV-validator half is `l9-units-ambiguity.spec.ts` (green), its check-out-clock half is phase 7's. The P3-T22 ledger recorded the question without reading PD-142. No owner decision is outstanding. The original question is kept below for the record.**

**Q-P3-1 (as raised) · Is `c10-checkout-time-kept.spec.ts` deferred to phase 7, or does phase 3 commission a
fifth corpus extraction for it?** Raised by the P3-T03a analysis (ruling R-13, `docs/handoffs/`).
The case cannot be written in phase 3 as things stand: `api/test/fixtures/corpus/` holds only the
four JSON files `spec.md:456` names and **there is no AMCO fixture**; no CSV parser exists; no
task's «tests to make green» column claims the file; and **no document states the decoding rule**
for the paper notation `6.3` meaning 15:30 — read as decimal hours it is 6 h 18 m, so the gate row's
own example cannot be evaluated. `phase-3-attendance/README.md:45` already assigns AMCO's
check-out-time source to **phase 7**, beside `by_checkout_time`. Writing it now yields either a
vacuous test or invented numbers, and CONVENTIONS §5 forbids both («golden numbers come from the
corpus, never from the implementation»). The alternative is a fifth extraction from the committed
AMCO workbook, mirroring P3-T01 — roughly 3 h of orchestrator work for one spec file. **This is the
owner's call because it drops a PRD case-bank case from phase 3's exit gate**, which is a scope
decision rather than a technical one. Nothing else is blocked: the other 62 spec files proceed
either way, and the FILO importer already keeps the check-out clock (`0300`), so phase 7 inherits
what it needs whichever way this goes.

**Q-P4-2 · RESOLVED 16 Sep 2026 by PD-351 / P4-FIX-14 (`801a95d`) — from the documents, no owner decision was needed.** A superseded system set governs its closed window `[effective_from, effective_to)`; `activate()` closes the predecessor at the successor's `effective_from`; every as-of resolver reads `status IN ('active', 'superseded')`; migration 0406 backfills and adds the EXCLUDE rail. The original question is kept below for the record.

**Q-P4-2 (as raised) · After a v2 rule set activates, what resolves a record dated before its `effective_from`?**
Found while scoping P4-FIX-12b (16 Sep 2026), not by a test. Both live resolvers —
`kernel/rules/resolver.ts`'s `loadCandidates` and the runner's `resolveActiveRuleSet` — consult
only the system set with `status = 'active'`, and `activate()` (`dry-run/activation.service.ts`)
marks the previous set `superseded` WITHOUT closing its `effective_to`. So the moment v2 goes
live on the 16th, every record dated the 1st–15th resolves no set at all: `POST /classification/run`
for that month answers 500 (`NoActiveRuleSetError`), and an attendance edit on such a record now
classifies nothing (P4-FIX-12a's «no set ⇒ no run» rule). The P4-T14 gate review met this on the
dev seed and P4-FIX-11 patched the SEED (window normalised to the corpus year start), not the
resolver. AD-2 («recomputing May 2026 in 2027 uses May's rules») is honoured in phase 5 by the
explicit `rule_snapshot_id`, and P4-FIX-12b's activation run sidesteps it by starting its window at
`effective_from` — which is also why gate §3 item 8 on the dev seed needs a current-month record
before the activation shows a non-empty run. The fix is date-correct resolution across active AND
superseded sets (close `effective_to` on supersede; resolve by the window that covers the date) —
a kernel change with every resolver caller in its blast radius, outside P4-T14's recorded repair
scopes. Nothing in phase 4 is blocked; the owner decides whether it lands in phase 4's remaining
work or as a phase-5 precondition.

## Carried forward (not blockers, but do not lose them)

1. **`api/Dockerfile` does not exist.** `docker-compose.prod.yml`'s `build: ./api` fails until it lands. No phase-0 task owned it.
2. **The dry run is synchronous.** spec §4 describes it as a pg-boss job whose report arrives over SSE; the landed controller answers inline. Fine at seed scale, wrong at 650 employees × a real payroll. Reconcile before A-9 is demonstrated on a large dataset.
3. **74 screen permission codes were invented** by P0-T11 for the phase 1–8 screens, since only 7 are backed by `api/test/authz/matrix.ts`. Each phase should correct its own screens' codes as the matrix grows.
4. **The a11y audit has open FAILs** (`docs/ops/a11y-tokens.md`): `text-slate-400` on white 2.56:1 and on slate-50 2.45:1 against a 4.5:1 threshold, `text-slate-300` on white 1.48:1, and DS-33's locked-field pairing 4.34:1 — the mechanism DS-59 depends on. §8.5 says these are DS notes, not silent changes; somebody who owns `design-guidelines.md` has to weigh them.
5. **The two production volumes share one filesystem** until an operator partitions the 320 GB disk, so they are not yet the capacity firewall third meeting §5.5 asked for.
6. **Capacity re-check in early 2029** against real numbers. The base case says the disk fills ~March 2042; if attachments are undercounted by 2.5× it is ~December 2033, and attachments are the term the PRD never quantified.
7. **PD-32** — a site profile's rules carry `$PROFILE` as `site not_in ['$PROFILE']`, not the `eq` spec §1.4's wording implies. Phase 1's `apply(profile, site)` must find them by the TOKEN.
8. **`TemplateRegistry.retire()` is a no-op on the unpinned path** — `rule_template` has no retirement column and the app role cannot write the table. The refusal half is implemented and tested. Runtime withdrawal needs a migration and a column-level grant.

Added by phase 1 (the nine below survived the gate; none is reachable damage today, all are real):

9. **`contracts.forPerson` and `listIdentifiersFor` scope on `legal_entity` only.** Spec §2.7's «خارج نطاقك» placeholder count on E-3 has no implementation, and the identifier list would need the person predicate the day a `portals.*` identifier read exists.
10. **`ContractService.list()` — the department/site headcount — is not audited.** §2.7 enumerates the person read paths and does not name it; it does return person ids. Worth a ruling before phase 3 builds on it.
11. **The commercial contract behind a cohort is picked `LIMIT 1`** when a client has two versions live in one period, so the earlier version never enters `missing_correction_policy`'s denominator. The walk made two-live-in-a-period ordinary on CL-01, so this is now easy to reproduce.
12. **`POST /identity/resolve` has no HTTP test** — the service is covered fifteen ways, the route only by the app booting with `ResolveModule` in it. `wired-routes-exist.spec.ts` proves the path is *registered*, not that it answers.
13. **`reverify()` does not un-suspend a lapsed account** and nothing in phase 1 moves one back to `active`. §5.8 describes the lapse and never the recovery. The walk left CL03-REP2 suspended and there is no endpoint that would revive them.
14. **The client's delegated admin cannot reach `offboard` over HTTP** — the service admits them and the gate proves it, but `iam.external.offboard` is a staff code and `permissionRealm()` derives the realm from the module (PD-34). §5.8's «the client offboards its own person» needs a `portals.*` code with a matrix row.
15. **`PriceListItemsDiffResponse` lives in the controller**, not in `packages/contracts`.
16. **A submitted onboarding draft is still editable** through `PUT /onboarding/{id}` — HR can correct a draft between submit and approve, which is probably right and is nowhere written down. `identity.onboarding.create` guards it, so a field engineer can edit a draft they already submitted.
17. **The GitNexus index is stale.** `detect_changes()` returned nothing all through phases 0 and 1 and cannot see a single phase-1 file. Run `node .gitnexus/run.cjs analyze` before relying on it.


Added by phase 2 (found by the lanes, all real, none blocking):

18. **Two shift types the corpus needs are not in the catalogue.** `SHIFT_TYPES`
    (`packages/seed-data/src/roster.ts`) carries no 12-hour shift scoped to GAS and no
    16-hour shift at all, so spec §6's GAS1/GAS2 (mirrored 13×12 / 12×12) and Golden S1/S2
    (the 16-hour guards) have no seeded cycle and no seeded pattern. Cases `b9` and `b5`
    build their own fixtures and are green; what is missing is the DEMO DATABASE, so R-3
    and R-4 show neither roster. Adding the two shift types is a `packages/seed-data` change
    plus two cycles in `api/db/seed/p2/cycles.ts`.
19. **BR-20's «declared 12-hour day» has nowhere to live.** Spec §6 gives the Shutdown 7×0
    cycle «a declared 12-hour day (BR-20, phase 4 reads it)», and `cycle_definition` has no
    column for a DECLARED length distinct from the shift actually worked. The seeded cycle
    runs the real 10-hour shift. Most likely this belongs on `client_roster_declaration`
    (what the client says it is buying) rather than on the cycle; phase 4 should settle it
    before it reads the number.
20. **`previewFlip` mints a `ulid()` for every `flip_preview` row, including the seed's.**
    `flip_preview` is not one of the twelve tables `seed-idempotent` fingerprints, so this
    breaks nothing today — but a re-seed accumulates preview rows rather than reusing them,
    and the table has a TTL nothing prunes. Worth a look when phase 6 touches the flip.

Added by P2-T15's gate audit (eight read-only lanes, adversarially verified — 12 raised, **6
confirmed**, 6 refuted; none `blocks-gate`). Two more came out of the §3 walk itself:

21. **The absence-reduction seam is keyed by contract, and the projection it feeds is keyed by
    (contract, period, face).** `RefreshScope.absenceReductionSeconds` is
    `Record<employment_contract_id, seconds>` with no period in the key, while the same scope carries
    `periods: string[]`; `0207`'s walk subtracts that one number from every row it emits.
    `absenceReductionsFor(source, contractIds, period)` takes the period and the scope drops it. **The
    guard landed as P2-FIX-06** — a non-zero reduction over more than one period is now refused with
    `RefreshScopeInvalid` — but the guard is a refusal, not the fix. **Phase 3 owns the re-key**, and
    it is the phase that first has a non-zero number to put in it. Two questions phase 3 must also
    settle while it is in there: whether the reduction belongs on the BILLING face at all (0207
    subtracts it from both), and that `roster_hours` correctly never sees it. **And there is a
    second place the same shape is waiting.** `drainRefreshQueue` does not pair its queue rows: it
    de-duplicates the outstanding rows' `employment_contract_id`s and their `period`s SEPARATELY and
    hands the full cross-product to one `refreshProjection` call. That is harmless today — it never
    populates `absenceReductionSeconds` at all, so P2-FIX-06's guard is vacuous over it — and it is
    the first place the defect resurfaces the day a real `AbsenceSource` is wired into the drain
    path.

22. **`special-period.ts` has no callers.** Its five exports are imported by nothing in `api/src`,
    `api/test`, `app/src` or `packages/contracts`; the live face precedence is `0204`/`0207`'s SQL,
    which declares itself that file's «SQL twin» rather than reimplementing it silently. The
    orchestrator re-read both sides during the gate and they agree branch for branch — payroll takes
    the window's own pair, a row-level `billing_*` override wins over the contract setting,
    `bill_original` yields no adjustment, otherwise the window's pair; ratio truncates toward zero on
    both sides and `explicit_hours` is whole-second at the edge (PD-95). **What is missing is
    anything that would notice them drifting apart.** This file's own P2-T07 task-log line says «T09's
    walk imports the face precedence rather than copying it» — that was never true and is corrected
    below. Either delete the orphaned exports or give them the unit test that makes the file a real
    source of truth.

23. **Four phase-2 write routes are reachable from no screen and exercised by no test at any layer:**
    `POST /patterns`, `PUT /patterns/{id}`, `PUT /patterns/{id}/days`, `POST`/`PUT /holidays/{id}`.
    The only green over them is `wired-routes-exist.spec.ts`'s router-registration check. If phase 2
    intends manual pattern authoring and holiday correction to be reachable from the app, they need a
    screen; if not, say so in `gate.md` the way PD-77 records the other prose-vs-contract gaps. Ten of
    `app/src/api/rostering.ts`'s 45 hooks have no importing page, four of them mutations.

24. **The seed writes a `declared_shift_code` the API refuses.** `api/db/seed/p2/declarations.ts:66`
    stores `'12*2'` in the code column; `POST /client-roster-declarations/import` validates that
    column with `common.ts`'s `code` (no `*`) and returns **422**. `duty_string` is the column that
    takes `12*2`. Nothing on the read, mapping or variance path is affected, but the demo database
    holds a line the endpoint could not have produced, and a re-import of that department would land
    a SECOND row rather than update the first — `UNIQUE (commercial_contract_id, department_id,
    period, declared_shift_code)` keys on the code. Decide which side moves: a `declaredShiftCode`
    validator that admits the duty-expression shape, or a seed that files `12*2` as a duty string.

25. **`inv-02-ci-grep.spec.ts` does not pin `lint:money`'s target list.** `app/src` was added to
    `DEFAULT_TARGETS` by P2-T03 (PD-78) and `pnpm lint:money` does walk it today — INV-2 mechanism 3
    is live, not dead. But `DEFAULT_TARGETS` is not exported, no spec asserts its contents, and
    `app/src` currently contains none of the forbidden words, so **deleting that entry turns nothing
    red**. The projection allowlist is pinned only by accident (a factory comment happens to name all
    four words). And no `.tsx` file is scanned at all, which is the surface PD-78 was written for.

26. **The perf suite's generate budget is measured only on the branch that never drains.** The 3 s
    case always creates fresh patterns, so `drainRefreshQueue` stays outside the timed region. The
    REGENERATION path — the one R-2's synchronous dialog takes on an existing plan — was measured
    once at **4,151 ms against the same 3,000 ms budget** and that number lives in a source comment
    (`generator/yearly-plan.ts:317`), not in `gate.md` §4 or here. Either add a timed regeneration
    case or state in §4 that the budget is a first-generation budget with a one-time queue toll
    (PD-96).

27. **`compensation_allowance_rule_id` (FR-PAY-14) is plumbed through five layers and is never once
    given a value.** Request schema, preview hash, `flip_preview`, `flip_event`, the report, and
    `R06Flip.tsx:148` — every occurrence in every test, in the seed and on the only screen that posts
    a flip is the literal `null`. A confirm that dropped the column on the way through would be green
    everywhere. One case posting a non-null id and reading it back off `GET /flips/{id}` closes it;
    otherwise phase 5 owns the round trip.

28. **R-10 builds its department filter from its own filtered result.** `R10Variance.tsx:68-70`
    derives `departmentOptions` from `rows`, which is the server-filtered response, so choosing a
    department leaves the select holding «كل الأقسام» and that one department; during the refetch
    `rows` is `[]` and the controlled value matches no option at all. Reaching a second department
    costs one extra selection rather than being impossible, so this is a rough edge and not a dead
    control — the fix is to build the options from `useDepartments()`, which R-9 already uses.

29. **The duplicate finder's «cell» is `(date, day_kind, seconds)`,** not the whole `pattern_day` row
    `spec.md` §315 names — `shift_type_id` and `boundary_role` are out of it. No false positive exists
    in the corpus (the finder's own signature over `tajwal_dev` yields exactly the one A1/A3 pair, and
    it is identical on all five columns), and the narrowing is deliberate in `dedup-finder.spec.ts`'s
    fixture. It needs one sentence in `dedup.ts`'s header saying so, or a widened signature — R-3
    tells a person two rosters are the same.

30. **Phase 3's two stated dependencies on phase 2 do not exist.** `phase-3-attendance/spec.md:86-88`
    expects phase 2 to «emit an event on assignment/override/holiday» that refreshes
    `attendance_record.out_of_roster`. Phase 2 emits no event: the five triggers write
    `rostering_projection_refresh_queue`, and `drainRefreshQueue` marks what it read `consumed_at` —
    **one nullable column, so whichever module drains first hides the row from the other.** And the
    rostering module exposes nothing at day grain, so phase 3's `suggest(contract, date)` would be a
    fourth implementation of the override-first precedence. Both are named in the handoff below.


Added by phase 3's wave 0 (4 Sep 2026). Fourteen agents drafted and adversarially reviewed the
eight contract modules against the landed DDL; twelve DDL defects were fixed in the migrations
before they merged (see the P3-T02 log line). These are what the same pass raised and this wave
did NOT fix. Three of them block a wave-1 or wave-2 lane and are marked **BLOCKS**.

31. **CLOSED by PD-126 — the owner's decision, 4 Sep 2026.** Spec §2.12 said apply writes each
    change row «as a manual entry or adjustment» while §2.11 and PD-12 say manual entry is
    from-to, never total hours; a numeric block cell (`"11.5"`) on a day with NO record has no
    `in_at` and no `out_at`, and numeric totals are exactly what the customer's supervisor
    spreadsheets hold. **Answer: the row is written as a `times_unknown` record.** From-to is
    this phase's normal and preferred representation and `times_unknown` is kept for records
    that genuinely cannot supply one — which a pasted total is. **The recommendation recorded
    here until now was to FABRICATE the times from the roster window, and it is withdrawn:**
    invented in/out times on a record nobody timed would silently re-arm the concurrency and
    geographic checks against fabricated evidence, which is worse than a check that reports it
    is running on the day-sum. `grid.ts`'s diff row keeps `parsed_in_at`/`parsed_out_at`, both
    null on such a row, so the decision stays visible rather than assumed.
32. **CLOSED by PD-126 — and the site-mode half is refused.** T-10's `CaptureRow` is
    `{suggested: number, hours: number}` with no in/out anywhere, so the offline screen could
    not emit the command it exists to emit. **Answer: T-10 is rebuilt toward from-to, and
    `manualEntrySchema` gains a totals path gated on the RECORD's own `times_unknown` — not on
    any site flag.** The «totals-only site such as Cementra cannot use offline capture at all»
    corollary dissolves with the site mode: capture mode is not a property of a site here.
    §8's «totals-only mode per site profile» is a deviation note, not a requirement, and it
    could not have been built as written — **Cementra carries no `site_profile`**; five of the
    eight sites carry none and one of the four profiles has no sites. `0301` already has the
    column and its CHECK, so nothing new is built. `gate.md` §2a carries the correction to
    `manual-from-to.spec.ts`'s «a totals-only site» clause.
33. **HALF-CLOSED 6 Sep 2026 (sub-wave B's preparation). The SHAPE is closed; the PRODUCER is
    unbuilt and now owned by P3-T26.** `SliceRosterDay = SuggestedFillRow & { date, version }`
    (`sync.ts:252-268`), and `SuggestedFillRow` already carries `record_id` — so the slice DOES
    carry the id and the expected version an offline adjustment needs, and `sync.ts:255-268`
    argues at length that this is «what makes an offline adjustment possible at all». T03a's
    contract closed it and no PD said so, which is why three readers concluded independently
    that the item was closed and a critic had to catch that they were half right. **What is
    still true**: nothing in the tree produces a slice. `GET /api/sync/reference-data` is
    unimplemented, no api spec asserts it, and the three sync gate specs plant slices by direct
    INSERT. It is NOT blocked on P3-T11 — `rosterDays()`/`suggestedSeconds()` (P3-T00b, PD-118)
    are the walk — it is deferred for want of a test (PD-179). **It stops blocking anything when
    P3-T26 lands.** The original text follows, kept because the reasoning is still the record:
    the reference slice carries no records and no
    versions. §7.2's slice is employees · contracts · roster slice · suggested fill · reason
    codes · leave state — no attendance records. Yet §2.15 detects a conflict «by
    `attendance_record.version`», so an offline `adjustment` has no way to learn the id or the
    expected version of the record it is adjusting. The only path today is «the device happened
    to cache a grid response while online», which is nowhere in the design. Either the slice
    gains a records collection (id, contract, entry_date, payable_seconds, source_flag,
    **version**) or conflict detection degrades to `updated_at > slice.generated_at`, which is
    weaker and should be a decision rather than a discovery.
34. **A deferral does not move `due_at`, and the escalation job would escalate a deferred item.**
    `review_queue_item_overdue` indexes `status IN ('open', 'deferred')`, so an item legitimately
    deferred to next week is overdue for the whole deferral, counts on T-7's «متأخر» KPI, and
    gets escalated — turning an accepted deferral into an escalation. Either the deferral moves
    `due_at` or the job excludes `deferred`. Related: `aged_since` is documented CONTRADICTORILY
    in 0302 (the inline comment says a deferral moves it «rather than resetting to zero»; the
    column comment says moving it keeps «its true age» — moving it forward is what makes the age
    not true). One sentence settles both. **HALF-CLOSED (PD-155, 4 Sep): the job excludes
    `deferred` and a deferral does NOT move `due_at`. The `aged_since` half is STILL OPEN and no
    PD has ever ruled it** — the token appears nowhere in `DECISIONS.md`. Sub-wave B's
    preparation found `seedReviewQueueItemFixture`'s doc comment attributing an `aged_since`
    ruling to PD-155 that PD-155 does not contain; the comment is corrected and P3-T09 is briefed
    to do the simplest thing and report it rather than assert either reading.
35. **Nothing writes `overtime_authorization.status = 'expired'`,** and there is no uniqueness or
    overlap constraint on authorisations at all — two byte-identical grants for one scope and
    period insert cleanly and then two ceilings exist for one grant. `Idempotency-Key` is all
    that stands between a flaky submit and a doubled ceiling. Also `ceiling_not_exceeded` makes
    A-17's own prototype seed unrepresentable (OTA-2603 is 71/60, OTA-2608 is 340/300), which
    means phase 4's classify must clamp at the ceiling and route the excess to
    `unauthorised_overtime` rather than let the CHECK raise.
36. **Two homes and two semantics for the overtime gate date.** Phase 3 puts
    `ot_authorization_gate_from` on `legal_entity` (0303) and compares per DAY
    (`entry_date < gate_from`); phase-5 spec puts it on `payroll_setting` and compares per
    PERIOD («a period ending before the gate prices ALL overtime as authorised»). For any month
    straddling the gate these are different money. Phase 3 ships the per-day rule.
37. **A non-polled device would raise a permanent, unclearable `silent` alert.** A
    `client_device` or `export_file` device never writes a `device_pull`, so
    `silent_since = now − last succeeded` grows from enrolment forever — on the devices
    behaving correctly. Same for `has_credentials = false`, which would raise both
    `no_credentials` and `silent` for one condition. And §2.16's sentence has no answer for a
    device that never succeeded, which every device is on its first day.
38. **`payable()` never reads out-of-roster acceptance (spec §2.8).** Taken literally, an
    unaccepted out-of-roster record carries its full payable hours into phase 4, and the half of
    FR-ATT-6 the spec claims to implement has no enforcement point. `record.ts` encodes it as a
    withheld-seconds step in the payable trace so an implementation that skips it produces a
    self-contradicting trace; the spec should say it outright.
39. **Smaller, all real:** `attendance_record.department_id` is nullable while the grid's index
    and query key on it, so a record that acquires a NULL disappears from the grid rather than
    failing · `POST /attendance/suggest` is a POST that writes nothing and takes no body, and
    `Idempotency-Key` handling will be wired to a read · `GridCell.locked` and `locked_days` have
    no source in phase 3 at all (the closed period is phase 5, the signed sheet is another
    table) · `review_queue_item.assigned_to` and `resolved_by` are bare TEXT with no FK, which is
    the house convention for `created_by` stamps but wrong for a live pointer · `due_at`,
    `escalates_to_role_id` and `queue_sla_rule_id` are nullable while §3 says every kind
    resolves a rule, so a NULL `due_at` is a silent opt-out of the whole SLA mechanism ·
    `useQueueKinds` (§5) has no endpoint in §4 and no `status` filter, so resolved history is
    unreachable through the API · a pair can never be REMOVED from the travel matrix (no DELETE,
    no status, and 0 is not the same answer as «not evaluated») · `clock_drift` is a device-alert
    kind with no detector anywhere · `data_source` is overloaded (BioTime's own column value and
    the parser's `'filo'` marker share one unchecked TEXT column) · BioTime's section header
    (name, position, department) has nowhere to go but `foreign_evidence`, which is named and
    documented for one use and now serves two · FILO's `punched_at` is minute-resolution, so two
    same-minute rows for one badge silently become one punch under the natural key ·
    `daily_sheet.template_id` references a `daily_sheet_template` table that does not exist in
    any phase · CONVENTIONS §4 says «pagination as CONVENTIONS §4» and defines no pagination
    convention, so every list contract in the repo invents its own.

Added by sub-wave B's review (6 Sep 2026) — 59 findings over an all-green diff, 24 surviving adversarial
verification. These are the ones deliberately NOT fixed in the wave, each with the reason.

41. **THE ROOT CAUSE UNDER TWO OF THIS WAVE'S BLOCKERS, and it is below every lane.**
    `WriteContext` (`api/src/platform/db/repository.ts`) carries NO legal entity, and
    `repository.ts:62` says «P0-T07 wraps the query in `scoped()`» above a `writeAudited`
    that does nothing of the kind — it calls `apply(tx)` and writes the audit event. That
    one false line is why every module re-discovers by-id tenancy for itself, and why the
    same defect has now shipped twice (wave 1A's `POST /punches/pair`, sub-wave B's sync
    and queue routes). Both were fixed locally, per module, which is coverage that does not
    generalise. **A reviewer claimed three landed, registered phase-2 routes carry the
    identical hole; the orchestrator verified the false comment and the missing field but
    NOT that claim.** Verifying it is the first step of whatever task closes this, because
    it decides whether this is a phase-3 tidy-up or a repo-wide fix.
42. **The segregation-of-duties control is open and cannot be closed in a lane** — PD-190.
    `requested_by` is an unresolved free string, so the two-man rule is defeated by sending
    anything that is not your own account id. The fix needs a spec change and possibly a
    foreign key (a migration), neither of which an implementer may write.
43. **Phase 4 must state whether it hands `cover()` the whole overtime or only the excess**
    (PD-189). Under `required_above_threshold` the two readings give different money for
    the same day, and nothing in either phase's documents says which. `cover()` is correct
    for what phase 3 can know; this is the seam, not a defect in it.
44. **Smaller, all verified, all deliberately deferred out of sub-wave B:** a repeated
    from-to correction on one person-day collides with `punch_pair_one_manual_per_person_start`
    and orphans the previous pair · `payable_seconds` goes stale after an offline correction
    with nothing recording that a recompute is owed · `offline-capture.ts` hard-codes UTC+3
    where the rest of the tree reads `BUSINESS_TIMEZONE` and Postgres reads tzdata · the
    offline manual path accepts `reason_code_id` and `note` and writes neither, while the
    adjustment path beside it persists both · `POST /api/sync/outbox` accepts commands from
    a RETIRED `sync_device_client` · the 201/200 status heuristic reports 201 for a batch
    whose only row is the synthetic cross-device rejection, which persists nothing ·
    `kindsRail` resolves the one `queue_sla` rule twenty times per list call and re-reads
    the same role rows twenty times (unreachable today: PD-179 leaves the two GETs
    unregistered) · `otPolicyReport` runs a resolver call and a count query per department,
    sequentially, on an unpaged endpoint · nothing ever reads `deferred_until` back, so a
    deferral is permanent · `otPolicyReport` drops any department that opened mid-period,
    so a `not_required` department can be absent from the control that exists to surface it.
45. **A THIRD known flake.** `b8-rest-day-diversity.spec.ts` failed one full-suite run with
    `{"type":"authentication_error","message":"Invalid authentication"}` — an EXTERNAL API
    envelope, not a Postgres or session error — and passed 14/14 alone immediately after.
    Beside `inv-05` (money linter, timeout under load) and `a09` (ECONNRESET on two
    concurrent requests through one supertest agent). Re-run alone before believing any of
    the three.

Added by P3-T04 (4 Sep 2026), which seeded a month of attendance and therefore became the
first thing in this repository to look at the demo month.

40. **CLOSED by P3-FIX-02, and it had blocked T-13, T-14 and half of the phase-3 demo.** In
    آب 2026 — the month `CURRENT_PERIOD` names and T-1 opens on — six of the eight sites had
    NO ROSTER AT ALL. `rostering_day()` returned a NULL `day_kind` for **208 of 286 contracts**
    across August, because the six non-Phosphate site patterns (`CEM-D8-A`, `GLD-D8-A`,
    `GAS-D8-A`, `TAD-D8-A`, `AMCO-HK-A`, `ATR-D8-A`) were **January-2026 monthly slices** — 31
    days each — while the assignments pointing at them are open-ended. Only Shutdown's pattern
    (August) and the eight Phosphate yearly plans (`2026-01-01 → 2027-02-07`) covered the demo
    month. المطلوب was undefined for those contracts, T-13's three-way comparison and T-14's
    roster-vs-actual had nothing to compare on six sites, and every attendance record captured
    there came out `out_of_roster = true` — correctly, which is exactly what made it invisible.
    The fact was already WRITTEN DOWN: `p2/assignments.ts`'s header states «every non-Phosphate
    authored pattern covers exactly one month» and uses it to justify scoping the flip
    population to JPMC. Nobody followed it through to the month the application opens on, and
    phase 2's gate could not — its cases target the Phosphate plans and the January window.
    **The fix** extends the six to `2026-01-01 → 2026-12-31` (Shutdown keeps its August start:
    it is a seasonal surge and a January roster would be a claim about a crew that did not
    exist) and moves their `period_kind` from `monthly_slice` to `date_range`, which is what
    they always were — a site's standing roster, not a cut from a yearly plan. `period_start`
    does not move, because `authoredPatternId()` derives the pattern id from it and every
    assignment, special-period window and client declaration already points at those ids.
    **Result**: 281 contracts now have work days in August and no date anywhere in the month
    comes back with a NULL `day_kind`. P3-T04's generated month went from 96 contracts / 1,554
    records to **251 / 6,067** — every one of the 240 `EMPLOYEES` primary contracts the roster
    gives a work day, which is what `seed-idempotent.spec.ts` asserts. (Not 286: the twelve
    `p1/witnesses.ts` case-study contracts are deliberately excluded, and a SECONDARY contract
    is seeded only on days its holder's primary is not working, so one person is never seeded
    at two sites on one date.) Phase 2's own suite stayed green (25 files, 330 tests).
41. **The prototype's import history and its user list disagree about who could have uploaded a
    file.** `IMPORT_BATCHES`' `IMP-2026-0810` credits «هبة القضاة» with an SHD upload on
    2026-08-26; `USERS`' `U-160` is the same person, `موقوف`, scoped to «الجولدن + AMCO», last
    seen 2026-08-18. The seed keeps the corpus's attribution and records the conflict rather
    than picking a different actor, but a suspended account writing an import eight days after
    its last sign-in is either a permissions hole the prototype does not model or a corpus
    typo, and only the customer can say which.
42. **Two device-health gaps the model cannot express, which are carried-forward 37 in the
    flesh.** Now that the estate is seeded: (a) `ATR-DEV-01` is a `client_device` and will never
    write a `device_pull`, so `silent_since` — defined by `0304` as «now minus the last
    succeeded finish» — grows from enrolment forever on a device that is behaving exactly as
    designed; (b) `has_credentials = false` raises both `no_credentials` and `silent` for one
    condition, so T-12 shows two alerts for one fact on every device in the estate. The seed
    tells the true story (no device has ever succeeded, so every polled device is silent) and
    the duplication is visible in it, which is the point.
43. **`0304`'s own `COMMENT ON TABLE travel_time_matrix` and spec §1.3 name a travel formula
    that cannot produce spec §6's stated number.** They say great-circle ÷ 70 km/h with no road
    factor, which gives Shidiya↔Sahab ≈ **186 min**; spec §6 says «Shidiya ≈ 270 min from
    Amman-side sites», and the seeded formula (haversine × 1.35 ÷ 65 km/h, PD-123) gives exactly
    270. So the document that describes the seeding and the document that states its result
    disagree, and the seed follows the RESULT. A migration is never edited once merged
    (CONVENTIONS §3), so correcting the comment means a `COMMENT ON` in a later migration —
    small, and worth doing when phase 3 next opens the range. Spec §1.3's sentence should move
    at the same time.
44. **Phase 2's three performance budgets were measured on data that was wrong, and they must
    be re-baselined before anyone trusts them again.** `gate.md` §4 and the phase-2 row record
    **673 ms / 59 ms / 21 ms** against 2,000 / 3,000 / 1,000, measured 3 Sep 2026 on a clean
    database — one whose six non-Phosphate site patterns covered January only, so
    `rostering_day()` returned NULL for **208 of 286 contracts** and the المطلوب recompute
    walked a roster that did not exist for most of the estate. The headline number is «456
    contracts × 2026-08», which is precisely the month and the population P3-FIX-02 changed:
    the walk now does real work for six more sites and 2,343 `pattern_day` rows instead of 217.
    The budgets may well still hold — 673 ms against 2,000 ms has room — but **the recorded
    numbers no longer measure what their labels say**, and a later regression would be hidden by
    a baseline taken against near-empty work. `pnpm perf` on a freshly reset, migrated and
    seeded database, with the phase-2 gate row and `phase-2-rostering/gate.md` §4 both updated
    to say which tree the numbers came from. Not a blocker for phase 3; a blocker for anyone
    citing 673 ms.

Added by this session (4 Sep 2026), landing P3-T04 and running the gate twice.

45. **`b4-personal-patterns.spec.ts` STALLS for 30 s roughly one full-suite run in two, and it is a
    hang rather than slowness.** `GET /patterns` with its period totals answers in **426 ms** in a
    green run — every test in that file runs 244–443 ms, and the slowest test in the whole 2,589-test
    suite is 12.1 s. In the red run the same request consumed **30,372 ms** and timed out, while its
    21 siblings in the same file ran at normal speed. **Seventy times, on one request, with the file
    itself taking 39 s instead of 10 s.** Two explanations are already ruled out with evidence:
    `api/vitest.config.ts` sets `fileParallelism: false`, so files run serially and this is not
    cross-file connection contention; and `AppModule` registers no pg-boss and no `ScheduleModule`, so
    no background job is competing (the job modules require a caller-owned `PgBoss` that tests never
    start). It is not a phase-3 regression either — `git status` showed **0 modified and 0 untracked
    files under `api/src`** when it first appeared, and `setup.ts` truncates every table before every
    test, so the seed changes cannot reach it. What remains, and what the next look should start from:
    `truncateAll()` runs `TRUNCATE` over ~60 tables in a **`beforeEach`, per TEST**, taking ACCESS
    EXCLUSIVE on all of them, while `appPool()` is a process-wide singleton capped at 10 connections
    that is closed only in the file's `afterAll`; an audited read INSERTs into a partitioned
    `audit_event` inside the request. A connection left `idle in transaction` by an earlier error path
    would produce exactly this signature — a lock wait inside one request, intermittent, invisible to
    the file that leaked it. **This is P2-FIX-05's lesson in a new file**: that flake was found only by
    running the gate five times instead of once, and it was fixed rather than tolerated. **A third
    run then came back red on a DIFFERENT file with a DIFFERENT failure mode** —
    `gates/p2/flip-forward-only-and-role.spec.ts` answered **401 where 422 was expected, in 365 ms**,
    and it too passes alone (11/11 in 5.2 s). So the suite is red-green-red across three runs of one
    unchanged tree, in two places, one hanging and one mis-authenticating. **And run 3's response body
    was not this application's**: it read
    `{"type":"error","error":{"type":"authentication_error","message":"Invalid authentication"},"request_id":null}`,
    while `authentication_error` and `Invalid authentication` appear NOWHERE in `api/src` or
    `packages/` and this app's 401 is `error-envelope.filter.ts:22`'s `message_ar:
    'غير مصرّح بالدخول'`. That is the envelope shape the local LLM endpoints on this machine emit —
    `curl 127.0.0.1:11434` (ollama, listening) returns it. **A request from the test suite reached
    something that is not the application under test**, and the mechanism was NOT established: no
    proxy variables are set (`HTTP_PROXY`, `ANTHROPIC_*`, `NODE_USE_ENV_PROXY` all unset), Node is
    v24.15.0, and supertest binds `nest.getHttpServer()` over a real TCP socket to an ephemeral port.
    Not a blocker for phase 3, and a blocker for anyone who needs `pnpm gate` to mean something on a
    single run: **a red on a phase-0/1/2 file is suspect until re-run.**

**46. The client was told «ستة عشر» review-queue kinds, and PD-146 rules twenty.**
`docs/answers/2026-09-01-review-queues.md:9` carries a `مثبت` (confirmed) answer sourced to
`app/src/nav/screens.ts (T-7)`, the exact string PD-146 changes. **T03a deliberately did NOT edit
that file** — correcting an answer already given to a client is the owner's call and its timing is a
relationship decision, not a spec commit's side effect. The technical position is settled: `enums.ts`
declares twenty, `queue.ts:668` and `:709-710` say the rail draws all twenty in `QUEUE_KINDS` order
with five greyed by `detector_shipped: false`, and `packages/seed-data`'s prototype array — read by
**six** pages, not one — must grow from seventeen to twenty in P3-T17. **Owner: decide whether and
how the client is told.**

**47. Both `docs/handoffs/` files were deleted from the working tree during this session, and the
cause was never established.** They were found as ` D` in `git status` at the start of the first
implementation wave, restored from `HEAD`, and a guard was left running for the rest of the session —
which never fired again. **No subagent ran a destructive command**: a regex sweep for `rm`, `git
clean`, `git checkout`, `git restore`, `git stash`, `shutil`, `os.remove`, `unlink` and `mv` across
every agent transcript of every workflow returned nothing, and all four lanes of that wave
independently found the files already missing and fell back to `git show HEAD:`. Recorded because it
is unexplained, not because it is believed to be a lane's doing — the files are committed, so the
blast radius was one restore, but a session that had not checked `git status --porcelain` before
committing would have landed the deletion. **`ORCHESTRATION.md` §3.1's rule earned its keep twice in
two sessions.**

**48. `pnpm gate` ran green TWICE consecutively on the T03a tree**, with identical counts (contracts
41, api 101 files / 2,723 tests, app 37/726). That is evidence about this tree, not a refutation of
carried-forward 45: the owner parked 45 for this session, and two greens do not disprove a flake that
the previous session measured at roughly one red in two to three runs. **The standing rule holds — a
red on a phase-0/1/2 file is a re-run candidate before it is a regression.**

46. **The «one vitest at a time» rule holds across SESSIONS, not only across lanes, and the
    section that states it does not say so.** A second Claude Code session running `pnpm gate`
    against `tajwal_test` during P3-T03b wave 3 produced exactly the failures that section
    catalogues — `role_permission_role_id_fkey` inside `seedUser`, a rule set vanishing between
    its INSERT and its read — which are indistinguishable from real defects and moved between
    runs. Re-running on `tajwal_test_l7` was clean. **Before believing a red run, check
    `ps aux | grep vitest` for a process you did not start**, and `SELECT count(*) FROM
    pg_stat_activity WHERE datname = 'tajwal_test'`. The lane databases `tajwal_test_l1`…`l8`
    exist for this and are the right answer whenever anything else might be running.

47. **`scratchpad/p3-t03b-wave.js` has no attempt cap and will re-dispatch a non-returning agent
    forever.** Every stage is a bare `await agent(...)`. In wave 12 the verify stage stopped
    returning and the same three step keys were re-dispatched 6, 5 and 6 times — 22 attempts
    against 6 results over three hours — with nothing in the script that would ever stop.
    Eleven waves ran through it without hitting this. **Cap the attempts before reusing it**, and
    prefer a `for` loop with an explicit bound over a bare `await` for any stage that can hang.

48. **App-side fan-out cannot typecheck itself.** `pnpm -C app typecheck` is `tsc -b` and writes
    shared build output, so concurrent lanes cannot run it; vitest transpiles past type errors, so
    a lane will report «typecheck clean» and be wrong. This shipped a TS1294 parameter property in
    wave 10 and six TS18048s in wave 11. **Run `pnpm typecheck` serially after any app-side
    fan-out**, and tell app lanes that `erasableSyntaxOnly` forbids parameter properties, `enum`
    and `namespace` — the constructs a test double reaches for first.

49. **Two phase-3 debts the specs record against themselves.** `inv-09-grid-totals` deliberately
    does not assert `groups_with_alerts` — no phase-3 fixture can produce a person-day alert, so
    both sides answer 0 and `expect(0).toBe(0)` is the vacuous green PD-137 forbids by name; it is
    `person-day-alerts.spec.ts`'s to close once P3-T08 ships a detector. And `t08` names
    `GET /api/attendance/{id}` as an endpoint with **no contract at all** — no query schema, no
    response type, no history type — rather than inventing a shape P3-T15 would build to (PD-145).
    Somebody has to design it before T-8 is wired.

50. **Two T-1 behaviours the T14 brief decided and the owner may want otherwise.** (a) Inside the F2 editor
    Tab commits and moves to the next day (gate.md:136's model), so the kind / reason-code / note fields are
    reachable by mouse only; a keyboard-only supervisor cannot pick a reason. (b) A note typed against an
    unchanged hours value is discarded on Enter — `adjustRecordSchema` has no note-only adjustment, and the
    dirty check (PD-288) keys on the hours text. Either is a one-line change once ruled. Also owed from the
    same review: the Ctrl+D toast's «تخطّي» is counted over the rows walked, not from `SuggestResponse.totals`.

51. **[CLOSED by PD-291 — the button is disabled until the list lands.]** T-2's queued sign intent. A supervisor who confirms the signature while the day's sheet list is still
    landing has the POST fired for them when the row arrives (released with the error if the list settles
    without one). It is bounded and only locks on the server's 200, but a disabled confirm button until the
    list lands is the simpler contract; the owner may prefer it. Also owed from the T15 reviews: the T-2 row
    editor's write failures go to a 2.6 s toast while every other error is a callout.

## Handoff notes

One paragraph per finished phase: what the next phase inherits, deviations from `spec.md` and why, parameters left `unconfirmed`.

**Phase 0 → phase 1.** Phase 1 inherits a running system with an empty business. The migration runner refuses a merged migration that has been edited, and numbers migrations per phase, so phase 1 starts at `0100`. `Repository.writeAudited()` is the single write path and already joins the request transaction and writes its `audit_event`; `scoped()` throws `MissingScopeContext` rather than answering an unscoped query, and `project()` applies field visibility server-side with a missing row meaning VISIBLE (PD-25), guarded by an authorisation matrix that fails when a sensitive field has no explicit row. The rules engine resolves against the SYSTEM set only, halts on a tie naming both rules, and its targeting compiler produces one predicate twice — in memory and in SQL — with a property test holding the two together across 14 trees and 1,000 subjects; PD-22 and PD-23 are where they would otherwise diverge and both are settled. `CohortSource` is the seam phase 1 replaces: swap `SeedCohortSource` for one backed by `employment_contract` and the completeness check starts seeing real people, which is the whole point of third meeting §5.3. `app/src/api/rules.ts` is the reference data module, and its one non-obvious property is deliberate — every hook survives being rendered with no `QueryClientProvider`, because `render.test.tsx` mounts all 81 screens bare and TanStack Query throws at render without a client.

**Phase 1 → phase 2.** Phase 2 inherits a populated business and, more importantly, the
seams it has to stand on. `employment_contract` is the spine: half-open `[effective_from,
effective_to)`, one row per (person, site, department, title) period, enforced by a gist
`EXCLUDE` that returns 409 `DatedRowStarted` rather than letting two rows cover one day, and
amended through `POST /contracts/{id}/amend` which closes the predecessor and opens a successor
carrying `supersedes_contract_id` — never by an `UPDATE` of the dates. Rostering keys on
contracts, so `ContractCohortSource` is already the rules engine's population and the
completeness check already runs over 302 real cohorts in 27 ms; phase 2 adds rows to that
population and should not need to touch the source. Identity is settled and phase 2 should not
re-derive it: `resolve(kind, value, scope, asOf)` is the only way from a badge to a person,
`person_identifier` is dated and scoped, and INV-8 has a static test that fails the build on a
name-keyed join. Access is settled too: `scoped()` fails closed per dimension, `project()`
applies field visibility server-side with `hidden` meaning the key is absent and `masked` meaning
`•••` plus a `_masked` sibling (PD-26), and the matrix states all 1,090 cells explicitly — a new
phase-2 permission with no row fails `permission-coverage.spec.ts` rather than defaulting open.
Every write goes through `Repository.writeAudited()`, which joins the request transaction; there
is no second write path and phase 2 should not create one.

Deviations phase 1 recorded rather than left in the code, all as PD entries: **PD-42** — case A6's
last clause («the scanner then lists the four as `pending`») is not satisfiable, because a
`merge_candidate` names two persons, `person_national_id_live` makes a national id unique across
live persons, and commit deliberately creates nobody for the four; the queue the four arrive in is
the batch's own uncommitted rows, and the spec asserts that instead, plus that the scanner still
proposes a genuine live-vs-archived pair so «proposes nothing» cannot be satisfied by a scanner
that has stopped working. **PD-52** — a mover registers plural person columns, because eight
tables carry nine of them. **PD-53** — the pg DATE parser is set globally to return the string, so
a `DATE` column crosses the boundary as `'2026-09-01'` and never as a `Date` in the server's
timezone. **PD-56** — `rules.site_profile.apply` is its own permission rather than borrowed from
`rules.rule_set.fork`. And the sixteen screen specs T12–T18 named did not exist when wave 3
started; they were written first, and the route gate (`gates/p1/wired-routes-exist.spec.ts`) that
was written alongside them found **eight** client hooks calling routes no controller served.

The lesson phase 1 adds to phase 0's three is the same lesson in a fifth costume: **a control that
is present, green and dead**. It happened six times. `can()` was matrix-tested 1,196 ways and
called by no controller. The completeness report was wired to `createSeedCohortSource()` and so
reported perfect health over fixtures while the real population went unchecked. `useRoles()` and
seven sibling hooks pointed at routes that answered 404 against a real server, so three surfaces of
A-13 were correct in tests that stub `fetch` and empty in the running app. Every one was found by
running the thing rather than by testing it, which is why `wired-routes-exist.spec.ts` now reads
`app/src/api/*.ts` as text, extracts every call path, and matches it against the Express layer stack
of an initialised Nest app — with an anti-tautology guard so it cannot pass by finding nothing —
and why `gate.md` §3 makes somebody start the server and log in.


Deviations from `spec.md`, all recorded as PD entries rather than left in the code: `MoneyScale` is `2 | 3 | 4` so PD-17's invoice scale needs no second truncation function; migration `0008_platform.sql` was added because CONVENTIONS §3 wants one concern per migration, which moved the override trigger to `0009`; a site profile's placeholder is `not_in` rather than `eq` (PD-32); and the masked-field marker is a map rather than a list (PD-26, corrected to match the shipped contract rather than the other way round).

Parameters left `unconfirmed` in the seed, each against the DD that owns it: DD-3 qualifying day, DD-4 the OT base, DD-5 income-tax brackets, DD-6 end of service, DD-8 billing recognition, DD-14 the allowance denominator, DD-15 leave tiers, DD-16 rounding, DD-17 midnight/PH, DD-18 the correction policy. Every one ships the plan's default and is tagged; none of them blocked a session and none was silently changed.

Three defects are worth carrying forward as lessons rather than as items, because each was found by a different means and none by the thing that should have found it. The shipped `ot_rule` template defaulted `premium_denominator` ABOVE `basic_denominator`, so a rule set on pure defaults tripped BR-3 and could never be activated — the first thing anyone did with the engine would have been to hit an error the engine created; it came from a test fixture and was mirrored faithfully into the real template. `saveRule()` never moved `rule_set.version_hash`, so activation's stale-report guard could only fail when a test rewrote the column by hand — the guard was present, green, and dead. And the auth endpoints did not exist at all: two lanes each deferred the controller to the other, every auth test called the service directly, 826 tests passed, and nobody could log in. That last one was found by starting the server and trying.

**Phase 2 → phase 3.** Phase 3 inherits a roster it must not re-derive and three seams written for
it by name. **`pattern_day` is the roster**, one row per (pattern, date) carrying `day_kind`,
`seconds`, `shift_type_id`, `boundary_split` and `boundary_role` — the attendance grid's «suggested
fill» reads it through the covering `pattern_assignment` segment, never through a pattern code.
**المطلوب and `roster_hours` are `GET`-only by construction and they are not the same number**: the
first excludes public holidays, the second includes them at the day's own pattern seconds, they are
distinct branded types on `Hours`, and `lint:money` refuses a cast into either outside the mint file
(PRD-INV-22). The gate measured the difference on live data and it is exactly the PH days' seconds —
30.0 h over three days in March, 72.0 h over six in May. **Read the override FIRST.** A
`transition_day_override` row is a stored fact the flip wrote and nothing else may write (0200's
`transition_day_override_only_by_flip` trigger); `0207`'s walk reads it before the segment's
`pattern_day` on every date, and `projection-reads-override-first.spec.ts` fails if the order is
swapped. An 18-hour `double_shift` day carries `over_16h` in the flip preview for FR-ATT-9 to raise
and never blocks.

**The three seams, and what each one owes.** `AbsenceSource.phAdjacentReduction(contract, period)` —
phase 3 replaces `NoAbsences`, and FR-ROS-4 / case E10's «168 → 160 around the Eid block» becomes
real the moment it does. **Read carried-forward item 21 before wiring it**: the scope that carries
the reduction to the walk is keyed by contract alone while the walk emits one row per (contract,
period, face), so a two-period refresh would take June's absence off July as well. P2-FIX-06 makes
that a refusal (`RefreshScopeInvalid`) rather than a wrong number; **re-keying it per period is phase
3's, and it is the first thing phase 3 should do in this module.** `ApprovalReopenSource` — phase 2
calls `touched_approved_days(contract, from_date…)` on every preview and gets `[]` back with
`reopen_source: "NoApprovals"` in the response; phase 6 executes the re-open, phase 3 supplies the
approvals. `PayImpactEvaluator` — the flip's money delta is `indicative` and phase 5 makes it exact;
note that on a freshly seeded database it answers `not_computed`, because the seed activates the
system rule set through the real path and that stamps `effective_from = today()` (gate.md §3a).

**Two things phase 3's own spec assumes and phase 2 did not build**, both in carried-forward item 30
and both worth settling before phase 3 opens rather than during it. `phase-3-attendance/spec.md`
expects phase 2 to «emit an event on assignment/override/holiday» to refresh
`attendance_record.out_of_roster`; phase 2 emits none. What exists is
`rostering_projection_refresh_queue`, filled by five triggers and drained by `drainRefreshQueue`,
which marks rows `consumed_at` — **one nullable column, one consumer.** A second consumer needs its
own cursor or its own trigger set; two modules sharing `consumed_at` means whichever drains first
hides the row from the other. And the module exposes nothing at day grain, so a `suggest(contract,
date)` written inside phase 3 would be the fourth implementation of the override-first precedence
(the SQL walk, `special-period.ts`, the flip's own resolution, and it). If phase 3 needs one, phase 2
should export `rosterDay(contract, date)` rather than let it be re-derived.

**What phase 2 got right and phase 3 should copy rather than reinvent.** The single walk: one
set-oriented SQL function, no TypeScript twin to drift — `projections/walk.ts` holds only the literal
`INSERT` text, on purpose, because `0201`'s guard trigger fires on the statement and
`inv-02-refresh-requires-tx.spec.ts` counts it by that text. The refresh takes the caller's
transaction as a PARAMETER and never opens one, which is what lets phase 5 recompute inside its own
snapshot. Reads refresh before they select (`projections/read.ts`, PD-102), so an absent projection
row means «not computed yet» and never a wrong number — that is why the seed can mark the whole queue
consumed and compute nothing, and why `pnpm db:seed` is 2.0 s fresh rather than 20. And every refusal
this phase added names its row: `409 AssignmentOverlap` carries the conflicting segment, `422
PatternScopeRequired` says why a bare pattern code is not a key, `409 PreviewStale` carries the hash
that moved.

**The lesson phase 2 adds, and it is not a new one.** Both of this phase's worst defects were
invisible to every check on the sum. `boundarySplit()` collapsed a window's two edges into one
reading, so a handover at a window's END credited the ARRIVING crew — and `outgoing + incoming =
nominal` holds either way, which is why all 3,224 corpus cells passed over it (PD-92). `0204`
hard-coded `breakdown[].boundary_split` false on the override path, and المطلوب was never wrong —
what was lost was the ability to say WHY the day is twelve hours (PD-99). Neither was found by a test
of the total; the first was found by an implementer lane reading the orchestrator's own contract, the
second by a positive control whose comment named the trap it was written against. **A quantity can be
right in aggregate and wrong in every part.** Carried-forward item 21 is the same shape waiting for
phase 3, and it was found by asking that exact question of this gate.

**Phase 4 → phase 5.** Phase 5 inherits a classified month it must not re-derive and the seams
written for it by name. **`day_classification` is the classified contract-day**: one CURRENT row
per `attendance_record` carrying the six buckets in seconds (`basic`, `overtime`, `rest_day`,
`holiday`, `ph_allowance`, and the authorised / unauthorised split of overtime), the
`resolved_multipliers` it was computed with (informative — spec §2.9 makes the payroll snapshot
authoritative), `rule_set_id` / `rule_set_version`, `trace_id`, `input_hash` and
`computed_by_run_id`; `person_day_classification` is the append-only person-day layer (PD-347:
one current row per person-day, `superseded_at IS NULL`, the statutory split and
`concurrency_check_kind`); `classification_run` is the audit of every run with its counters and
halts. **Payroll re-runs classification inside its own transaction with an explicit
`rule_snapshot_id`** (`validateRuleSnapshot` accepts an `active` or `superseded` system set of
the caller's entity and refuses anything else); a difference between the stored row and the
in-run result is `classification_stale` on the run, never silently overwritten. **PD-351 is
the law of dates now**: a system rule set governs `[effective_from, effective_to)` whether
`active` or `superseded`, `activate()` closes the predecessor's window, the schema rail
`rule_set_system_windows_disjoint` makes two governing sets per date impossible, and every
as-of resolver reads both statuses — phase 5's `rule_snapshot_id := rule_set active on
decision_date(period)` (its spec §2.1) is a window test, and `PgRuleSetService.activeFor(entity,
date)` already answers it. **The triggers are wired** (P4-FIX-12a/b/c): every attendance write,
roster / holiday / authorisation writer and rule-set activation opens its own run in the same
transaction through the hook registry (`platform/hooks.ts`) — phase 5 registers its own consumer
rather than calling the runner from a controller. **The set-oriented write idioms** P4-FIX-15
added are phase 5's to reuse, not reinvent: `AuditWriter.writeMany` and
`Repository.writeAuditedMany` keep one `audit_event` per row with one `is_sensitive` lookup per
distinct `(entity_type, action)`; `TraceStore.insertMany` keeps the id↔`computed_at` identity;
`raiseQueueItems` is one statement for a batch; a run-scoped resolver caches candidates per
governing rule set. A payroll run over 650 employees should plan, then write in chunks, the way
`processRecords` does — six statements per record was the whole reason the department-month
budget depended on which machine ran it.

Deviations phase 4 recorded as PD entries rather than left in the code: **PD-346** (an explicit
JSON `null` is FILLED when the parameter's schema admits null and defaults to null — the مقطوع
warning is phase 5's cross-kind assertion, `gate.md` §3a item 6), **PD-347** and **PD-348**
(append-only supersession for the person-day layer and the midnight decision), **PD-349** (the
entry-day-is-PH orientation, classified by physical local-midnight segment), **PD-350** (the
overtime pool per contract-month), **PD-351** (above), **PD-352** (T-4's buckets come from the
person-month read, filled server-side). Parameters left `unconfirmed`: none touched; DD-17 ships
`overtime_first`.

Residues phase 5 inherits by name: T-1's trace popover renders the trace's English step keys
(`input`, `formula`, `split`) as labels — DS-11 holds for digits, not for prose — and the adapter
in `app/src/api/traces.ts` is where Arabic labels would land; T-4's strips card is a bounded
scroll region on a 1,000 px viewport; the batch import path classifies device files by a scoped
run, not per record, by design; the a09 baseline; the shared `createAuditWriter()`
non-default-entity attribution limitation; and phase 3's waiver.

The lesson phase 4 adds is phase 1's, in two more costumes. A month picker that offered three
months hid the very witnesses the gate seeded, and a popover that rendered 600 px below the
fold held all twelve trace steps in the DOM — both green in every test, both dead on the
screen, both found in the first ten minutes of a real browser walk. And a budget that is 85 %
network latency measures the machine: the same tree measured 17.8 s and 32 s on two days, and
the statement log, not the stopwatch, said why. **Measure the shape, not the clock**, and
**walk the screen, not the route.**

## Where the next session resumes (post-phase-8 burn-down — 30 Sep 2026)

> **Every phase 0–8 is done; there is no phase 9 folder.** Work continues as owner-driven burn-down and QA programmes
> (task log entries BURNDOWN, BURNDOWN-2, QP1-FIXES, OWNER-30, PD-628/629). main is at `ea13f720` — origin is behind
> (PD-623…PD-629 not pushed). tajwal_dev is migrated to 1090.
>
> **Open for the owner:** PD-501 (invoice basis «as signed»), Q-P2-1 (same-day assignment replace-in-place vs 409),
> A34 (daily-sheet template catalogue design).
>
> **Open follow-ups (no ruling needed):** A22/A16 perf measured on a quiet machine; card refIds (FR-/BR-) still visible
> to end users; tajwal_dev months need approved days before a close (PD-624); `pnpm perf` on the VPS (DD-2, go-live
> checklist); GitNexus impact/detect-changes were not run for OWNER-30 (runner could not launch) — re-run once the index
> is healthy. Carried from phase 8: `attendance/grid/comparison.service.ts`'s float `dutyHours`, `/rows` partition
> pruning, RP-3 per-domain masking, the leave-opening audit's NULL reason_code_id.

## Where an earlier session resumed (kept as history — phase 8, the gate P8-T18)

> **Phase 8 wave 3 is CLOSED (28 Sep 2026) on branch `issues/p8` (worktree
> `~/projects/corex-customers/tajwal-p8-work/wt-p8`, head `aa8ce6de` + this STATUS commit). NOTHING is on main yet.**
> Every task T01–T17 (+T05b, T10b) is merged there. Merge main again before the gate if it moved.
>
> **Read first:** `tajwal-p8-work/P8-RULINGS.md`, the wave rulings `briefs/w1-*`, `w2-*`, `w3-*` (W3-1…W3-14; later
> override earlier), and **`briefs/w3-common.md`'s «WAVE-3 LESSONS»** — binding for every new brief (stub validates
> bodies, no raw ids/English, server counts, red proofs, fresh OpenCode session from round 3).
>
> **T18 = run `docs/phases/phase-8-reporting-migration/gate.md`:** the automated table (a full api run on an EMPTY DB is
> the owner's call at a phase gate — ask before skipping it), the manual items §3.1–§3.9 walked in the RUNNING app
> (incl. a real paste with a deliberate typo caught by reconciliation — the E-9 flow: supply control totals from the
> required keys, verify every edited plan BEFORE reconcile/explain, post with a reason), the perf lines (recorded
> above), `gate.md` edits per A-15, and the `awaiting_customer_layout` list; then STATUS + handoff, and the landing on
> main: rulings → PDs, the dev DB migrated (0801–0851) + reseeded (ask first).
>
> **Template DBs:** `tajwal_test_p8w3base` is STALE (pre-0851) — rebuild from empty. **Carried (not blockers):**
> `attendance/grid/comparison.service.ts` keeps its own float `dutyHours` (the bug W3-5's round fixed in rostering);
> main has the same `movers-registered` red since PD-579 until p8 lands (W3-14 / 0851 fixes it); `/rows` partition
> pruning; RP-3 per-domain masking; the leave-opening audit's NULL reason_code_id.

## Where an earlier session resumed (kept as history — phase 8 wave 3)

(was: phase 8 wave 3 — T10b · T13 · T14 · T15 · T16 · T17, then the gate T18)

> **Phase 8 wave 2 is CLOSED (27 Sep 2026) on branch `issues/p8` (worktree
> `~/projects/corex-customers/tajwal-p8-work/wt-p8`, head `681d3b83` + this STATUS commit). NOTHING is on main yet.**
> Main was merged in at `b59b12fd` (b8df63c7); merge main again before wave 3 if it moved.
>
> **Read first:** `tajwal-p8-work/P8-RULINGS.md`, the wave-1 rulings `briefs/w1-*.md`, and the wave-2 rulings W2-1…W2-23
> in `briefs/w2-common.md` + `w2-t*-delta*.md` (later ones override). Load-bearing for wave 3: exports read rows ONLY
> through the checked projection re-projected with the caller's ctx (W2-18); an export failure lives in
> `report_run.export_errors`, never on status/error (W2-10); a schedule is its creator's (W2-12); every fixed runner is
> bounded by the caller's data scope (W2-14); RP-3 amounts fail closed under `ss_registered_wage` and the ledger sums
> nothing (W2-15/17); hours in Excel are numbers (W2-20), instants are Amman wall-clock (W2-21); print tokens are
> stateless — consume rebuilds the context from the run's `scope_snapshot`, only the requester issues (W2-22); PDF
> logical text is read with `pdftotext -layout`, never by joining pdf.js items (W2-23); the v1 export carries the same
> 50,000-row cap as the run (W2-19 → a PD at landing).
>
> **Model policy (owner):** implementation → Codex `gpt-6-luna` effort max (codex-delegate, `--sandbox
> danger-full-access`, nohup … & disown, deltas by `--session`); the orchestrator (Opus) rules, reviews every diff with
> an Opus pass AND verifies every fix round with a second Opus pass, fixes wave-0 test defects itself, commits and
> merges. Owner, 27 Sep: close a wave with targeted spec sets, not the whole suite from an empty DB.
>
> **Wave 3 (tasks.md):** first **P8-T10b** (new, carried from wave 2): the calendar-strip print layout the gate's bidi
> row demands («the day axis of a calendar strip reads day 1 leftmost», spec §6.0(3)) — `roster_variance` is a
> department × month aggregate, so it needs a per-day variance read (T11's runner over `operations/rostering/variance.ts`)
> plus a strip component in `app/src/print/`; bidi-pdf's day-axis assertion must move to poppler word boxes (W2-23 —
> pdftotext -bbox words are per-word VISUAL order for Arabic, digits are fine). Then T13–T16 (screens RP-1, RP-2, RP-3 +
> RP-4, E-9) and T17 (bidi baselines, perf budgets, records, runbook). Template DB `tajwal_test_p8w2b3` (empty →
> 0850, merged tree) — clone per lane. The api global-setup builds `app/dist-print` once when absent.
>
> **Carried (not blockers):** `/rows` partition pruning (rows are stored with a ms-precision `created_at`, `queued_at`
> keeps µs — a join on them never matches); a lane once connected to `tajwal_dev` and ran `seedRoles()` +
> `seedFieldVisibility()` (ON CONFLICT DO NOTHING; no role created — field_visibility unprovable, no timestamps);
> RP-3 per-domain masking (W2-17 fails closed on one field for now); the leave-opening audit's NULL reason_code_id,
> the dedicated opening-balance transfer path and E-6's per-person total from wave 1.

## Where an earlier session resumed (kept as history — phase 8 wave 2)


> **Phase 8 wave 1 is CLOSED (27 Sep 2026) on branch `issues/p8` (worktree
> `~/projects/corex-customers/tajwal-p8-work/wt-p8`, head `e79f384e` + this STATUS commit). NOTHING is on main yet.**
> Main was merged in at `032e7fbb` (6652eae4); merge main again before wave 2 if it moved.
>
> **Read first:** `tajwal-p8-work/P8-RULINGS.md` (R-1…R-19, A-1…A-25) and the wave-1 rulings W1-1…W1-41 in
> `tajwal-p8-work/briefs/w1-common.md` + `w1-t0*-delta*.md` (the later ones override: W1-19 reversed —
> `person.ss_registered_wage` stays summable; W1-16's "4 dp" withdrawn — an hours value is the exact seconds ÷ 3600,
> totals sum seconds). Load-bearing for wave 2: the builder IGNORES undeclared params (W1-36) — T08 stores them on the
> run as given; `ReportQueryBuilder.totals(root, …)` takes the root explicitly; the builder serves only
> `roots.ts`'s allowlist — service-backed fixed reports have semantic_field rows but NO view (T11 maps service fields
> onto `fixed:<key>` rows, A-11); every audit event now carries its real entity (W1-4) — T08's run-read and export
> audits must pass `legalEntityId` when the actor is 'system'; a monthly statement is a SETTLED settlement (W1-37).
>
> **Model policy (owner, 27 Sep):** implementation → Codex `gpt-6-luna` effort max (codex-delegate,
> `--sandbox danger-full-access`, nohup … & disown, deltas by `--session`); the orchestrator (Opus) rules, reviews
> every diff with an Opus pass AND verifies every fix round with a second Opus pass (every wave-1 lane needed 2–4
> rounds; "all green" never meant correct), fixes wave-0 test defects itself, commits and merges.
>
> **Wave 2 (tasks.md + A-9):** T08 runs + drain + schedules + `/report-runs` routes + close hook (the 404s in
> report-access-no-widening, report-read-audited, migration-report-reads); T09 Excel; T10 PDF + print bundle +
> `/print/data/{token}`; T11 fixed catalogue + `/reports/*` sync routes (exceptions-ledger,
> opening-balance-reconciliation, eos-accrual, hire-date-coverage); T12 standing-override migration — NOTE
> `migration-http-tenancy.spec.ts` calls `/api/overrides/{migrationId}/approve` while R-16 says
> `/overrides/migrate/{migration_id}/approve`: rule it before briefing T12. Migration blocks per A-1. Lane DBs:
> `CREATE DATABASE tajwal_test_p8<lane> TEMPLATE tajwal_test_p8w1base` is STALE (it predates 0802) — build a new
> template from an empty DB migrated on the merged tree.
>
> **Carried (not blockers):** the leave-opening audit event's reason_code_id stays NULL (platform Repository
> hardcodes it); `createOpeningBalanceDraft` is a dedicated transfer path (phase-5 create needs existing slips); the
> phase-5 advances list now honours site/department scope (a PD); E-6's approved total is per person; merging two
> lanes that both touch `identity/index.ts` or `app.module.ts` needs a manual look (git merged a duplicate export
> silently once).

## Where the previous session resumed (kept as history — phase 8 wave 1 — T03 · T04 · T05 (+T05b) · T06 · T07)

> **Phase 8 wave 0 is CLOSED (25 Sep 2026) on branch `issues/p8` (worktree
> `~/projects/corex-customers/tajwal-p8-work/wt-p8`, head `11e6db3` + this STATUS commit). NOTHING is on main yet** —
> main still lacks the three pre-phase fixes (`864e3bc` T-4 coverage spec + lint, `7118090` migration 0715); land them
> with the phase or cherry-pick them earlier if another session needs a green main.
>
> **Read first:** `~/projects/corex-customers/tajwal-p8-work/P8-RULINGS.md` — R-1…R-19 and the Amendments A-1…A-25
> (they OVERRIDE spec.md/gate.md; A-15 lists every reworded gate row; A-9 names every cross-phase file owner and adds
> **P8-T05b**, the E-6 financial-account wiring). The rulings become DECISIONS PDs when the phase lands (re-grep the
> last PD number first — concurrent sessions take numbers). Recon: `tajwal-p8-work/lanes/recon-{a,b}/final.txt`.
> Briefs to reuse: `tajwal-p8-work/briefs/common.md` + `verify.md` (implementation lanes), `tests-common.md`.
>
> **Owner's model policy (25 Sep):** implementation → Codex `gpt-6-luna` effort max via
> `~/.codex/skills/codex-delegate/scripts/relay.mjs --sandbox danger-full-access` (nohup … & disown; deltas by
> `--session <threadId>` from `result.json`); the orchestrator (Opus) rules, reviews every diff with an Opus pass, and
> commits. Owner context: **no client data to migrate yet** — every migration fixture is synthetic.
>
> **Wave 1 (tasks.md + A-9):** T03 read models `0802` + semantic registry (the view column contract is
> `P8_READ_MODEL_COLUMNS` in `api/db/seed/p8/semantic-fields.ts`; T03 is the ONLY lane that creates views); T04 filter
> compiler (A-21) + query builder + template service; T05 opening-balance services + the R-6 posted-predicate sites +
> **a merge Mover for `opening_balance_plan`** (`gates/p1/movers-registered` is red for it — decide: move unposted plans
> to the survivor, and what an A-16 unique clash does) + T05b; T06 paste + L01–L10; T07 audit explorer (A-22).
> Migration number blocks per A-1. Each lane: worktree off `issues/p8`, copy the root `.env`,
> `pnpm install --prefer-offline --frozen-lockfile && pnpm exec tsc -b`, DB `CREATE DATABASE tajwal_test_p8<lane>
> TEMPLATE tajwal_test_p8base` (migrated through 0803), migrate with the EXPLICIT `DATABASE_URL=<lane db>`.
>
> **The red set (closing run on an EMPTY DB, `11e6db3`):** api 82 failed = 80 new p8 tests (gates/p8 + cases/l/l01…l10,
> each naming its owing task via `owedBy(…,'P8-Tnn')` or an unregistered route) + 2 `gates/p1/movers-registered` (T05);
> app 18 = 17 new page specs (e09, p06-migration-posted, rp1…rp4 — T13…T16) + 1 r04 load flake. Green guards: the EOS
> hand calculation (PD-369: 3602.1355 / 1362.7926) and two sabotage-proven greps.
>
> **Traps seen this wave:** a lane's «app typecheck clean» from `tsc -p` under app/ is meaningless — run
> `pnpm -C app typecheck`; `pnpm lint` flakes exit 1 on a first run (re-run and read the exit); the Bash background
> wait loops die at the time cap (exit 144) — use a Monitor; poppler (`pdftoppm`, `pdffonts`) is needed by bidi-pdf.

## Where the previous session resumed (kept as history — phase 8 start)

> **Phase 7 is DONE (24 Sep 2026, main at the merge of `issues/p7-w3`).** Read first: DECISIONS PD-528…PD-541;
> `tajwal-p7-work/P7-RULINGS.md` R-31…R-44 (+ R-41's amendments and the withdrawn second one);
> `docs/phases/phase-7-billing/client-review.md` (the owner's checklist — 14 gate rows + «found while building» + the
> walk items below); the walk evidence `tajwal-p7-work/runs/walk3/RUN-REPORT*.md` and `runs/walk3/shots/`.
>
> **Open, for the owner (not blockers):** PD-501 — bill on the signed paper's figure or the computed one; the four
> walk items: (1) the seed has no `internal_auditor` account (U-152 is labelled auditor, seeded super_admin);
> (2) a project manager cannot open A-10 (`rules.rule.update` is payroll/HR's) — B-5's link shows only to holders;
> (3) the checkout profile is a seeded DRAFT — on seeded data B-5 shows roster_comparison; applying it on A-11 activates
> from the apply date (PD-538); (4) gate §3.9's «E-3 shows the pending rate proposal» — spec §2.11 shows the change in
> the acceptance preview, never on an HR screen.
>
> **Carried (not blockers):** the phase-1 org lists (/clients, /sites, /work-packages) are not entity-scoped (the org
> tables have no RLS) — the new root /commercial-contracts is; B-1 has no site filter (the lines list has none); the
> billing run's remaining time is classification/audit/trace inserts (42–52 s under load — batch them if the budget
> tightens); the perf full shape seeds one attendance record per worker-month, not spec §6's ~720k rows.
>
> **tajwal_dev:** needs `pnpm db:seed` against it (the phase-7 seed + `exact_amount`'s visibility row) — ask the owner
> first; other sessions use it. Never name a DB `tajwal_test_w<N>` (vitest's worker cleanup drops it).

## Where the previous sessions resumed (kept as history — phase 7 wave 3: T13 · T14 · T15 · T16 · T17, then the gate T18)

> **Phase 7 wave 2 is CLOSED (23 Sep 2026, main fast-forwarded to `issues/p7-billing`).** T09 the billing run (0713; idempotent on a canonical
> input snapshot, approved records only, the T05 pricer with R-2's held twin and the midnight PH hold, rest/holiday
> from each contract's current payroll run, lump sums per R-30, billable/title overrides as reasoned per-class
> overrides, one advisory lock shared with invoice issue; the correction detector runs after every run), T10
> corrections + credit notes (R-27: 0714 `billing_correction_id` / `carried_correction_id`, three policies, the
> second approver, supersede-safe), T11 profitability + variance + coverage (R-28: the owner's billing-face split;
> R-29 precision/scope), T12 the reconciliation classifier. Closing run from an EMPTY database: lint / lint:money /
> typecheck clean, contracts 301, api 6,889 passed + 7 failed (T17 only: profiles-complete-billing 4,
> seed-idempotent 3), app 1,516 + 19 (T13–T16 screens), zero regressions. HTTP walk `runs/walk-w2.mjs`: GREEN 133/133 (the built api on a p6-seeded walk DB, port 3110).
>
> **Read first:** DECISIONS PD-520…PD-525; `tajwal-p7-work/P7-RULINGS.md` R-27…R-30 (+ amendments);
> `runs/w1-review-notes.md` («Wave 2 — for the client-review list»).
>
> **Model policy that closed wave 2 (the owner's):** Codex `gpt-5.6-luna` effort max via codex-delegate
> `--sandbox danger-full-access`; the orchestrator rules, reviews and commits; an Opus review subagent over EVERY
> money diff and again over each fix round — wave 2 needed 2–3 review rounds per task (T09 ~60 findings, T10 ~35,
> T11 ~35), most of them money-wrong in all-green code. Lanes must migrate with
> `DATABASE_URL=<lane db> pnpm -C api db:migrate` — plain db:migrate hits tajwal_dev (it did, twice).
>
> **Before any wave-3 lane:**
> - **tajwal_dev carries unmerged/edited 0713/0714** applied by lanes (checksums differ from the landed files):
>   reset + re-seed tajwal_dev (it also carries wave-1 walk debris — CNT-2026-052's two ACTIVE «m1» versions).
> - **OWNER QUESTION still open (R-26/PD-501):** billing on the signed paper's figure (`signed_sheet` refuses).
> - Wave-0 test fixtures have ONE systemic defect wave 2 patched spec by spec: the p1 catalogue prices `gradeIds[2]`
>   only while engine-world/p5 contracts carry `gradeIds[0]` and the p5 month contract has no billing title. Fix it
>   ONCE in the fixtures before T17's seeds and the screen specs lean on it.
>
> **Wave 3 (tasks.md):** T13 B-1 + B-3, T14 B-2 + B-6, T15 B-4 (+ coverage tab, recompute with SSE — the compute
> job publishes per-period progress to the requester), T16 B-5 generic + B-7 + A-1 parameters + A-10 bands, T17
> seeds + `client-review.md` (the seed's work packages end 2026-03-30 — a walk of «this month» has none). The 19 app
> reds name their owing task. Then T18 the gate — walk it in a browser (the phase-6 lesson).
>
> **Carried (not blockers):** the §2.7 event hooks (flip, rejected day, …) do not trigger detection — only a run
> or a direct `detect()`; billing_classification is not re-written when a special-period window or a contract's
> face changes after issuance (a re-run does it); the billing run's pg-boss worker path is registered like
> payroll's but runs inline; the walk DB has no billing user in the second legal entity.
>
> **Add to gate.md §6 (client review) when T17 writes client-review.md** (with waves 0–1's lists): R-28 — under
> accept_adjustment an hour beyond the reduced roster bills as OVERTIME; R-6 vs the paper — a month that is an exact
> half cent bills one cent less (K1 rows 5, 8, 16, 18, 26); a correction credit note may carry positive lines;
> a monthly lump sum prices from the version in force on the period's first day; a supersede's replacement draft
> cannot be cancelled.

## Where the previous sessions resumed (kept as history — phase 7 wave 2)

> **Phase 7 wave 1 is CLOSED (23 Sep 2026, main `<sha>`).** T05 pricing (the §2.2 chain over price-list
> LINEAGES, R-25; the line pricer with R-2's held twin and R-3's classes), T06 (`checkout_threshold` and
> `calendar` registered for payroll AND billing, PD-483; the billing classification writer; the signed-sheet
> parser; the band cross-check — AMCO July reproduces OT 2,071 h / OT-Holiday 1,759 h / regular 8,655.5 h
> exactly), T07a invoices (preview/draft/regenerate/issue/cancel and the TWO-HAND supersede, R-23/PD-498,
> migrations 0711 + 0712), T07b templates + non-labor, T08 quotations (R-24: no draft contracts; the accepted
> version is active and supersedes its source). Closing run from an EMPTY database: api 467 files, 6,788 passed + 54 failed, app 1,516 + 19, contracts 301, lint/lint:money/typecheck clean; every
> remaining red names its owing task (T09 · T10 · T11 · T12 · T17) except correction-next-period's two cases
> (see T10 below). An HTTP walk of the new routes (the built api on a p6-seeded DB, `runs/walk-w1.mjs`) is
> GREEN 21/21 and found three defects no spec had.
>
> **Read first:** DECISIONS PD-483…PD-502; `~/projects/corex-customers/tajwal-p7-work/P7-RULINGS.md` (R-1…R-26 +
> the R-23 amendment); `runs/w1-review-notes.md` (every wave-1 finding, the orchestrator's fixes inside lane
> trees, and the items queued for wave 2).
>
> **Model policy that closed wave 1 (the owner's, 23 Sep):** Codex `gpt-5.6-luna`, effort max, via
> `~/.codex/skills/codex-delegate/scripts/relay.mjs --sandbox danger-full-access` (the lane reaches its own
> `tajwal_test_p7<lane>`); the orchestrator (Opus) rules, reviews every money diff line by line, sends
> deltas by `--session <threadId>`, and commits; Opus review subagents for the large money diffs (the
> invoice service needed two passes: 13 defects, then 5 regressions). Briefs = `briefs/<lane>-task.md` +
> P7-RULINGS.md + `<lane>-change.md` + `briefs/w1-common.md` (the house rule set — reuse it).
>
> **Wave 2 — settle BEFORE briefing:**
> - **R-8 (T09):** how the special-period BILLING face reaches the invoice — reclassify window days on the
>   billing face, or keep `billing_classification` on the payroll face (T06 writes face = 'billing' from the
>   payroll-face row) and post the difference only as T11's `special_month_gap`. `special-period-gap-both-
>   faces.spec.ts` asserts only T11's snapshot.
> - **T09 run:** `billing_run` is **0713** (0711/0712 are taken — R-23); the run writes the pricer's drafts,
>   raises `billing_no_rate` (PD-495), is idempotent on its input snapshot (R-15); DEBT: no spec proves the
>   invoice's client-approval blocker (FR-WFL-4) — it now runs through `invoiceClientApprovalHooks`
>   registered by `WorkflowModule`; T09 or T14 must walk a client-gated record to a 409 over HTTP.
> - **T10 corrections:** `correction-next-period.spec.ts` opens an EMPTY August draft, which PD-502 refuses —
>   rework the spec with the routing design first (an adjustment carries a link to its target draft; never
>   «any adjustment with an earlier period», which would also take a supersede's re-bill lines); the
>   detector nets L with all its non-void adjustments and follows `superseded_by_invoice_id`; a supersede's
>   own adjustment lines are never correction subjects.
> - **T11:** revenue counts invoices in issued/credited/superseded plus issued credit notes (R-23 amended).
> - **OWNER QUESTION (R-26/PD-501):** does the client want to be billed on the signed paper's figure
>   (AMCO July 12,484.9 h, with the «6.3» misreadings) rather than the computed 12,485.5 h — and if so, how are
>   «as signed» totals entered? Until answered, a `signed_sheet` contract refuses loudly.
> - **Seed (T17):** every seeded work package ended 2026-03-30 — a walk of «this month» has no package.
>   `tajwal_dev` carries walk debris (CNT-2026-052 with two ACTIVE «m1» versions in force — PD-500 makes it
>   an AmbiguousRuleResolution); reset/re-seed before a demo.
>
> **Add to gate.md §6 (client review) when T18 writes client-review.md** (with wave 0's list): signed-sheet
> durations are quantised by TRUNCATION (6:57 → 6.9 h); a quotation acceptance supersedes the price list
> from its valid_from and keeps the old end date; an issued invoice's number carries the ISSUE year; a
> supersede needs a second person (R-23).

## Where the previous sessions resumed (kept as history — phase 7 wave 1)

> **Phase 7 wave 0 is CLOSED (22 Sep 2026, `fff4d99` on main).** Schema 0701–0710, the billing seam
> (contracts, `api/src/money/billing/index.ts` interfaces, one `*.factories.ts` per task whose `createX()`
> throws `owedBy(…, 'P7-Tnn')`, and `amounts.ts` — the ONE file with billing's three `truncate()` calls),
> the K1–K6 fixtures (AMCO's 31 signed daily sheets transcribed with IN/OUT/JOB), and 133 failing tests.
> The closing run from an EMPTY database: lint/lint:money/typecheck clean, contracts 301, api 6,692 passed +
> 106 failed, app 1,516 passed + 19 failed — every failure a new phase-7 test red for its owing task
> (T05 9 · T06 14 · T07 41 · T08 4 · T09 7 · T10 2 · T11 11 · T12 5 · T17 7 · phase-4 source halt 6 ·
> b01…b07 19), zero regressions.
>
> **Read first:** the phase folder; `DECISIONS.md` PD-483…PD-497 (phase 7's binding rulings — they
> OVERRIDE spec.md where they differ); the full rulings with their evidence in
> `~/projects/corex-customers/tajwal-p7-work/P7-RULINGS.md` (R-1…R-22 + «Amendments»; quote them verbatim
> into briefs). Briefs and lane reports of wave 0: `tajwal-p7-work/briefs/`, `tajwal-p7-work/lanes/` —
> reuse the skeletons (`t04-common.md` is the rule set for test lanes; `laneA1-schema.md` for code lanes).
>
> **Model policy (the owner's, 22 Sep):** implementation and exploration → OpenCode
> `opencode-go/deepseek-v4.1-flash --variant high`; on its rate limit → `opencode-go/kimi-k3 --variant high`;
> then Codex `gpt-5.6-luna` effort max. The orchestrator (Opus) rules, reviews every diff (money code line by
> line), and commits; up to 3 Opus review subagents when needed. What worked in wave 0: an adversarial Opus
> pass over the rulings BEFORE briefing (6 of 14 were wrong) and a second Opus pass over each money diff
> (26 defects in all-green DDL).
>
> **Mechanics:** one worktree per lane under `tajwal-p7-work/` (`git worktree add … -b issues/p7-<lane>
> issues/p7-billing`, copy the root `.env`, `pnpm install --prefer-offline --frozen-lockfile`, `pnpm exec tsc -b`);
> one DB per lane `CREATE DATABASE tajwal_test_p7<lane> TEMPLATE tajwal_test_p7w0` (migrated through 0710);
> relay `nohup node ~/.codex/skills/opencode-delegate/scripts/relay.mjs --brief … --cd <wt> --model … --variant
> high --timeout 3h --out-dir tajwal-p7-work/lanes/<lane> … & disown`, 15 s between launches; deltas by
> `--session <id>` from `result.json`; watch `result.json` with a Monitor. **Never trust a lane's "typecheck: no
> errors"** — `rtk` masks tsc output and vitest never typechecks: run
> `NO_COLOR=1 pnpm -C api exec tsc -p tsconfig.json --noEmit --pretty false | grep "error TS"` yourself.
> Classify a full run with `vitest run --reporter=json --outputFile=…` + `tajwal-p7-work/runs/classify.py`
> (its right-reason regex misses «T13/T14/T15 owes» in the app specs — read those by eye). A lane's
> `pgrep vitest` wait loop matches its own shell; tell lanes to use `ps -axo pid,command | grep "[v]itest.mjs run"`.
> Integration branch: `issues/p7-billing` (worktree `tajwal-p7-work/wt-p7`); merge reviewed lane branches into
> it, run the full gate there from an empty DB, then fast-forward main (check overlap with the live tree's
> dirty files first — another session edits main's checkout).
>
> **Wave 1 — four lanes, each makes its owedBy tests green (grep the red table by task id):**
> - **T05 pricing** (`pricing.factories.ts` → `money/billing/pricing/*`): the §2.2 chain (person → contract
>   billing_rate × `billing_class_multipliers` — no key = step 2 does not apply → department override →
>   price list in force on the day → none); `rate_source` recorded; a missing rate = a HELD line with NULL
>   rate/exact/amount, `rate_source = 'none'`, and a `billing_no_rate` queue item (PD-495) — never 0.0000;
>   R-2's held twin for unauthorised OT. Specs: rate-precedence, no-rate-fails-loudly, K3's rate part, K2's
>   system-rate case.
> - **T06 sources + writer** (`classification.factories.ts`, `operations/classification/sources/*`): register
>   `checkout_threshold` (R-18/PD-487: holiday weekdays → all holiday; else basic = min(actual, regular_hours),
>   OT = the rest) and `calendar`; retire the phase-4 pin `gates/p4/continuity-guard-all-sources.spec.ts:81`
>   with a note; the writer MAPS the persisted `day_classification` (PD-483) with R-3's classes (PD-485); the
>   signed-sheet parser («6:30» → 6.5 h, «6.3» refused by name); `CheckoutBandCrossCheck`; the completeness
>   pairing (checkout_threshold ⇔ billing_ot by_checkout_time, `regular_hours` required). Specs: K4 (the
>   51 × 31 × 3 AMCO grid — the big one), source-continuity-property, checkout-hhmm-parsing. NOTE: registering
>   the sources changes PAYROLL for a contract that resolves them (PD-483) — the documented design.
> - **T07 invoices + templates + non-labor** (`invoices.factories.ts`, routes `/invoices*`,
>   `/invoice-templates*`, `/non-labor-*`; map SQLSTATE P7001 → `InvoiceImmutable` 409): preview applies
>   nothing; draft/regenerate (void + re-insert invoice_lines); issue in ONE transaction (number from
>   `document_number_sequence`, stamp the lines BEFORE `status = issued`, tax and grand_total through
>   `amounts.ts`, `issued_snapshot`); an invoice row aggregates lines of ONE unit_rate; K4's
>   `billing_invoice_basis` preview; K6's non-billable exclusion; cancel; supersede. Largest lane (41 reds):
>   consider splitting non-labor + templates into a second lane.
>   **OPEN — the owner decides before T07 is briefed:** supersede must ISSUE a full credit note and open a
>   replacement draft in one transaction (spec §2.6; `supersede-one-transaction.spec.ts:77` expects the credit
>   note `issued`), but 0704's `credit_note` CHECKs require `approved_by` (≠ `prepared_by`) on an issued note.
>   (a) [recommended] supersede is requested by one user and APPROVED by a second, and the approval executes
>   the one transaction (credit note issued with prepared_by = requester, approved_by = approver); or
>   (b) the supersede's credit note is exempt from the second approver because the supersede itself is the
>   sensitive reasoned act (a CHECK exception keyed on the supersede link). Pick one, record it as a PD, then brief.
> - **T08 quotations** (`quotations.factories.ts`, routes `/quotations*`): draft → sent → accepted | rejected |
>   expired | superseded; only drafts editable (409); accept needs `accepted_evidence_key` (422) and runs
>   preview → confirm → write: title/grade AND person `price_list_item` rows (`person_id`, PD-494) into a new
>   dated price-list version (or a draft contract for a new client), never touching `employment_contract.billing_rate`.
> - Then wave 2 (T09 run — adds `0711_billing_run.sql`, R-15; T10 corrections/credit notes; T11
>   profitability/coverage; T12 reconciliation), wave 3 (screens T13–T16 — B-5 rename, B-7 page, A-1's
>   editable billing terms and template picker per PD-492 — and T17 seeds), then the gate T18.
>
> **Walk the gate in a browser from wave 1** (the phase-6 lesson: the suite was green while records never
> entered a chain). The old Playwright kit lived in a retired scratchpad — rebuild it per the
> `browser-walk-mechanics` memory note.
>
> **Add to gate.md §6 (client review) when T18 writes client-review.md:** PD-483's payroll consequence;
> PD-487 (AMCO OT = hours beyond 8; the bands as cross-check); PD-485's rest-day → OT-Holiday; PD-496's
> coverage definition; PD-492's A-1 as the writer of the commercial terms. gate.md's K1–K3 wording is
> corrected by the data (K1's «pasted» rates are implied AM÷AH quotients; K2's salaries are stored nowhere;
> K3's AG/AH are pasted constants) — see `fixtures.spec.ts` and the K-spec headers.

## Where the previous sessions resumed (kept as history — phase 7 opening)

> **Phase 6 is DONE (19 Sep 2026, `e8a09b2`, gate GREEN — `docs/handoffs/2026-09-19-p6-gate.md`).**
> Start phase 7 from `docs/phases/phase-7-billing/` (README → spec → tasks → gate) under ORCHESTRATION §6:
> preflight (`pnpm install`, `pnpm db:migrate` to 0609 on `tajwal_dev`), re-run phase 6's `gate.md`
> automated table on a fresh clone (the record to reproduce: the *Phase 6 gate* section above — api
> **413 files / 413 passed — 5,955 passed / 0 failed / 1 expected fail / 1 skipped / 2 todo** (11:45–12:54, 69 min), `gate:phase 6` 20 / 113, app 90 / 1,111), confirm the DD decisions phase 7 consumes
> (DD-8, DD-10, DD-18 are `unconfirmed` — build with the shipped defaults, tag, never block; the billing
> area is the ONE the client has not reviewed, README §0). Before the first phase-7 lane, file the two
> phase-6 carry-forwards that are code and cheap: `reason_code`'s list scoped by `legal_entity_id`
> (`kernel/audit/reason-code.controller.ts`, one predicate), and spec §3's `reason_code(domain = close)`
> seeded the way FIX-04 seeded `workflow` (P-11's override modal uses payroll's RC-P07). Q-P6-1
> (`payroll_eligible` not yet filtering the run) stays a phase-5 follow-up — phase 7's client gate on the
> invoice (`FR-WFL-4`) reads the chain's client station, never payroll's flag. Model policy that closed
> phase 6: Sonnet 5 via the Agent tool (`model: "sonnet"`) writes every line; one DB clone per lane
> (`CREATE DATABASE tajwal_test_p7<lane> TEMPLATE tajwal_test_p6final`), briefs say `pnpm -C api exec
> vitest run <spec>` (never `pnpm -C api test -- <spec>`), a lane never commits or stashes; the orchestrator
> (Opus 5) rules from the docs, reviews every diff line by line, kills every fix, **walks the gate in a
> browser from the first wave** (the phase-6 lesson: the suite was green while records never entered a
> chain and the bell never connected — every spec called the service, none walked the route), and
> commits. Carry: PD-39's `[from, to)` on every dated read; the `scoped()` traps; a fixture creates the
> SUBJECT never the OUTCOME; a route's permission is declared or the guard 403s it (the events-route
> gate's static scan now pins that at []); GitNexus rewrites AGENTS.md/CLAUDE.md counters — `git checkout
> --` them before every commit; the walk's Playwright kit lives in the session scratchpad (`walk/lib.mjs`,
> `serve.mjs` — a static/proxy server on 4173 in front of `node api/dist/src/main.js`; login needs the
> realm `<select>`). The dev walk left `tajwal_dev` with JPMC's August 17/28 records moved through the
> chain and the AMCO laundry chain forked client-OFF from 19 Sep — reset from `tajwal_dev_p6walk_backup`
> or re-seed before a demo.

## Where the previous sessions resumed (kept as history — phase 6 — workflow portals)


> **Phase-3 debt (18 Sep 2026, `4d88e6f`): closed but for one measurement.** The seven closable T22
> blockers are closed (P3-FIX-11, P3-T35…T38, PD-444…PD-448, P5-T30a's seed); the gate re-ran AMBER:
> every automated and manual line green, the §4 import line 184.6 s vs 180 s on this laptop's Docker
> Postgres, with the T22 base itself measuring 262 s here the same day (see *P3-T39 gate run*). Before
> phase 6's first lane: measure `pnpm perf` on the target VPS (DD-2) or accept the ladder; either way
> record it and flip the phase-3 row. DD-16 is the customer's. Keep the pruned Postgres (10 test
> databases, not 112) — the clone count was the perf environment's problem.
>
> **Phase 5 is DONE (18 Sep 2026, `03e5905`, gate GREEN — `docs/handoffs/2026-09-18-p5-gate-green.md`).**
> Start phase 6 from `docs/phases/phase-6-workflow-portals/` (README → spec → tasks → gate) under
> ORCHESTRATION §6: preflight, re-run phase 5's `gate.md` (the handoff's table is the record to
> reproduce: api 4,438 / 1 a09 on a fresh clone, app 1,034, corpus (d) = 0 on twelve units with (b)
> verified), confirm the DD decisions phase 6 needs (DD-3…DD-7, DD-14, DD-15 still `unconfirmed` —
> build with the shipped defaults, tag, never block). Before the first phase-6 lane, file the two
> phase-5 carry-forwards that are code: P-4 shows a `leave_pay` line's type (`GET /payslips/{id}` already
> returns `leave_type_id`), and spec §1.2's `payslip_line` column list gains `leave_type_id`. Model
> policy that closed phase 5: OpenCode DeepSeek (`opencode-go/deepseek-v4.1-flash` / high) while its
> WEEKLY cap holds, Sonnet 5 via `claude-delegate --model claude-sonnet-5 --effort max
> --dangerously-skip-permissions` when it does not; one DB clone per lane (`CREATE DATABASE …
> TEMPLATE tajwal_test_fix17`), `nohup … & disown`, briefs say `pnpm -C api exec vitest run <spec>`
> (never `pnpm -C api test -- <spec>`), a Sonnet lane's backgrounded suite never reports back — the
> orchestrator runs the full suite itself; the orchestrator (Opus 5) rules from the docs, reviews every
> diff line by line, kills every fix, and commits. Carry: PD-39's `[from, to)` on every contract read;
> the `scoped()` traps; a fixture creates the SUBJECT never the OUTCOME; kill the fix before landing;
> bucket (b) is verified, never tagged — a gate figure nobody derived is the v1.0 failure repeated.

## Where the previous sessions resumed (kept as history — phase 5 — payroll)

> **Phase 4 is DONE (17 Sep 2026, `c5bd8be`).** Start phase 5 from
> `docs/phases/phase-5-payroll/` (README → spec → tasks → gate) under ORCHESTRATION §6: preflight,
> re-run phase 4's `gate.md` (§6a is the record to reproduce), confirm the DD decisions phase 5
> needs (DD-3, DD-4, DD-5, DD-6, DD-8, DD-14, DD-15, DD-16 are still `unconfirmed` — build with the
> shipped defaults, tag, never block). Model policy that closed phase 4: OpenCode
> `opencode-go/deepseek-v4.1-flash` / high via `opencode-delegate` implementing (test-only pass,
> orchestrator review of the red, implementation pass in the same session; one DB clone per lane
> via `TEST_DATABASE_URL`, `nohup … & disown`, `--session` for deltas), the orchestrator (Opus 5)
> ruling, briefing, reviewing every diff line by line, killing every fix, and committing. Carry:
> PD-351's window law into every payroll read; the `scoped()` traps (scope a plain SELECT, then
> aggregate — `person-month.service.ts`'s `fetchContractBuckets` is the idiom); a fixture may
> create the SUBJECT, never the OUTCOME; kill the fix before landing; walk the screen in a browser
> (`browser-walk-mechanics` in the session memory has the recipe) before calling a gate item green.

## Where the previous sessions resumed (kept as history — phase 3 wave 3: T26, T27, T30, T31, T32 and T24d landed)

> **P3-T24d HAS LANDED (9–10 Sep 2026, `75feac6` red, `242df92`) — see *Wave 3 (9–10 Sep 2026) — P3-T24d landed* above. Station E runs on the production path (`personDay()`/`geographic()` have their production caller; the unsubjected geographic finding is a batch warning, PD-334 amended) and the attendance drain is wired to rostering's drain through the hook registry (PD-335). Next is P3-FIX-10 (the persons-search tenancy leak, PD-310 — its probe first), then P3-T33 (the `roster_mismatch` detector, PD-312; carries PD-324's `open_queue_item_count` debt), then P3-T18 (A-15/A-17/A-20 — unblocked since T31). The api baseline is now 3,274 passed / 2 failed (pre-existing: pairing-rate, a09) at `242df92` on `tajwal_test_t24d`. The 9 Sep session hit its weekly limit with T24d's converged tree uncommitted; the 10 Sep kimi-code session reconstructed it from the tree and landed it — carry the lesson: commit the converged tree BEFORE the final verification re-run. Before briefing anything: PD-321 §2, the two `scoped()` traps, PD-308, the `beforeAll` lesson, the varied-fixture lesson, T27's three, and T31's two (a fixture's fixed calendar date expires as the in-fiction clock advances; a lane that ends its turn early is resumed read-only for its report, never re-run).**
> **P3-T31 HAS LANDED (9 Sep 2026, `51da956` red, `0610dc1`) — see *Wave 3 (9 Sep 2026) — P3-T31 landed* above. P3-T18 (A-15/A-17/A-20) is unblocked. Next is T24d (stations E and the attendance drain on the production path), then P3-FIX-10 (PD-310 — its probe first), P3-T33 (the detector, PD-312; carries PD-324's debt), then P3-T18. The api baseline is now 3,261 passed / 2 failed (pre-existing: pairing-rate, a09) at `0610dc1` on `tajwal_test_t31`. Model policy this wave: Sonnet 5 via `claude-delegate` (`--model sonnet --effort max`, `nohup … &`) implementing, Opus 5 reviewing, Fable 5.1 orchestrating. Carry PD-321 §2, the two `scoped()` traps, PD-308, the `beforeAll` lesson, the varied-fixture lesson, T27's three and this wave's two: a fixture's fixed calendar date expires as the in-fiction clock advances (back-date BOTH columns a CHECK relates), and a lane that ends its turn early is resumed read-only for its report, never re-run.**
> **P3-T27 HAS LANDED (9 Sep 2026, `6c2ce90` red, `23d8028`) — see *Wave 3 (9 Sep 2026) — P3-T27 landed* above. Every client path now resolves on the router (`wired-routes-exist` GREEN). Next is T31 (the device registry — unblocks P3-T18), then T24d, P3-FIX-10 (PD-310 — its probe first), P3-T33 (the detector, PD-312; carries PD-324's `open_queue_item_count` debt). The api baseline is now 3,190 passed / 2 failed (pre-existing: pairing-rate, a09) at `23d8028` on `tajwal_test_t27`. Model policy this wave, at the owner's instruction: Sonnet 5 via `claude-delegate` (`--model sonnet --effort max`, launched with `nohup … &` — never the Bash background cap) implementing, Opus 5 reviewing, Fable 5.1 orchestrating. Carry PD-321 §2, the two `scoped()` traps, PD-308, the `beforeAll` lesson, the varied-fixture lesson, and this wave's three: a correlated subquery scopes on its own table; a tenancy case that moves a row into entity 2 moves it back in `finally`; the relay runs detached.**
> **P3-T32 HAS LANDED (8 Sep 2026, `150a2c6` red, `2e04800`) — see *Wave 3 (8 Sep 2026) — P3-T32 landed* above. Next is P3-T27 (`GET /sync/status` and the three daily-sheet routes — the four paths `wired-routes-exist` still lists, PD-302), then T31 (unblocks P3-T18), T24d, P3-FIX-10 (PD-310 — its probe first), P3-T33 (the detector, PD-312). The api baseline is now 3,133 passed / 3 failed (pre-existing: pairing-rate, a09, wired-routes-exist) at `2e04800` on `tajwal_test_t32`. Model policy this wave, at the owner's instruction: Sonnet 5 via `claude-delegate` (`--model sonnet --effort max`) implementing, Opus 5 reviewing, Fable 5.1 orchestrating. Carry PD-321 §2 (Date → `toISOString`, never `::text`; pin the regex), the two `scoped()` traps, PD-308, the `beforeAll` lesson, and the varied-fixture lesson into every brief.**
> **P3-T30 HAS LANDED (8 Sep 2026, `4a57a92` red, `00f7bd0`) — see *Wave 3 (8 Sep 2026) — P3-T30 landed* above. Next is P3-T32, then T27 (`GET /sync/status` — PD-302), T31 (unblocks P3-T18), T24d, P3-FIX-10 (PD-310 — its probe first), and P3-T33 (the `roster_mismatch` detector, PD-312). The api baseline is now 3,087 passed / 3 failed (pre-existing: pairing-rate, a09, wired-routes-exist) at `00f7bd0` on `tajwal_test_t30`. Carry the two `scoped()` traps, PD-308, and the `beforeAll`-before-truncation lesson into every brief; a fixture must break every tie the spec header claims to guard.**
> **P3-T26 HAS LANDED (8 Sep 2026, `1a545d9` red, `8e2f242`) — see *Wave 3 (8 Sep 2026)* above. Next is P3-T30 (+PD-294/PD-303), then T32, T27 (`GET /sync/status` — PD-302), T31 (unblocks P3-T18), T24d, and P3-FIX-10 (a live tenancy leak in the persons search, PD-310 — its probe first). The api baseline is now 3,059 / 3 at `8e2f242`. Carry the two `scoped()` traps and PD-308 into every brief.**
> **P3-T19 HAS LANDED (8 Sep 2026, `91f426b`, `d6088b1`) — see *Wave 2 (8 Sep 2026)* above. All fourteen T screens read the API; the PWA exists. Next is the owed server work, P3-T26 first, then T30 (+PD-294/PD-300), T32, T27, T31, T24d — the orchestrator writes each falsifier first (PD-179). P3-T18 (A-15/A-17/A-20) waits on T31. Kimi K3's window was OPEN on 8 Sep (two ~75-min lanes clean); policy unchanged. Read PD-295…PD-301 before briefing anything that touches the PWA.**
> **P3-T14…P3-T17 HAVE LANDED (7 Sep 2026, `8f931e4`, `e5bcbeb`, `b283714`, `005973a`, `ada91fd`, `078a4d5`) — see the four *Wave 2* sections above. Next is P3-T18 (T-10) and P3-T19 (T-11); then the owed server tasks P3-T26, T30 (+PD-294), T32, T27, T31, T24d — orchestrator writes each falsifier first (PD-179).**
> Kimi K3's window is OPEN again (probe 7 Sep 15:28; two 60-min lanes ran clean). Policy unchanged: Kimi via `kimi-delegate` (effort `max`), Opus 5 reviewers, Sonnet 5 via `claude-delegate` as fallback. Two app-side lanes may run in parallel if each runs `typecheck` once, last, and the orchestrator re-runs it serially.
> Kimi K3's 5-hour window closed at 13:13 on 7 Sep during lane B; re-probe with the preflight before the next lane, and keep Sonnet 5 via `claude-delegate` as the fallback (it finished lane B cleanly from Kimi's partial tree).
> This session's model policy, at the owner's instruction: implementer Kimi K3 through `kimi-delegate` (config effort
> `max`, Appendix A preflight), reviewers Opus 5, Sonnet 5 as the fallback if Kimi is unavailable. Kimi delivered T14 in
> one pass plus one rework, no quota text — the *Kimi quota log* stays closed. Before briefing T15 read PD-286…PD-288.
>
> **SUB-WAVE C HAS LANDED (6–7 Sep 2026): P3-T29, P3-FIX-06, P3-T08, P3-T11a/b/c, P3-T12a/b — see *Sub-wave C landed* below.**
> Orchestrator: Fable 5.1; implementers: Sonnet 5 through the `claude-delegate` relay (one `claude -p` process per
> lane, its own `tajwal_test_tNN`); reviewers/refuters/verifiers: Opus 5 in-harness. **SUB-WAVE D HAS LANDED (7 Sep 2026,
> `d6b645d`…`dc0e423`) — see *Sub-wave D step 1* and *step 2* below.** The nineteen owed falsifiers plus four
> lanes: P3-T24/T24b/T24c (the pipeline; the grid reads real hours), P3-FIX-07, P3-FIX-08, P3-FIX-09 (a phase-2
> production defect found on the way, PD-281). **The next work is wave 2, the screens — P3-T14 (T-1) first**,
> then T15–T19. P3-T30 (T-13/T-14, needed by T17), P3-T31 (the device registry, metrics, the silent raiser, no
> cron — PD-278; needed by T18) and P3-T24d stay owed with their falsifiers.
>
> **Read *Sub-wave C landed* before briefing anything.** It records a money defect that was green in every fixture
> (PD-250), a brief that instructed the opposite of a standing PD (PD-244), the same tenancy predicate missing a
> fourth and fifth time (PD-231/PD-232), a production INSERT into the IAM `role` catalogue (PD-233), and an
> environment failure that looked exactly like a regression (orphaned vitest workers).
>
> **Owner questions answered 7 Sep 2026, all on the shipped default** — PD-276 (`rejected` counts toward the
> person-day sum), PD-277 (`gate.md:67` deferred to T31, not failed), PD-278 (no pg-boss device cron this phase),
> PD-279 (`reason_code` entity-scoped for the overtime create). **Still parked**: PD-248 — writes scope on
> `principal.legalEntityId`, reads on `data_scope`, on six routes now — a platform question.

**The api-suite baseline every lane is now measured against**: `2,902 passed / 50 failed` at `0004402`, on
`pnpm -C api exec vitest run` with nothing else running. The 50 are owed by P3-T08, T11, T12 and T25. `pnpm gate`
stays RED BY DESIGN for the rest of phase 3 and is not a pass/fail signal until T22.

**THREE known flakes now, none a regression. Re-run alone before believing any of them.** `inv-05.spec.ts` shells
out to the money linter once per test and can exceed its timeout under full-suite load. `a09-hand-rate-override`
fires two requests through one supertest agent with `Promise.all` and can answer `ECONNRESET`.
`b8-rest-day-diversity` failed one full run of this session with an EXTERNAL API authentication envelope and
passed 14/14 alone immediately after (carried-forward 45).

**The api-suite baseline every lane is measured against**: `2,870 passed / 81 failed` at
`1ace05f`, on `pnpm -C api exec vitest run` with nothing else running. The 81 are owed by
P3-T08…T13 plus `pairing-rate` (P3-T25) and one pre-existing `a09` flake. `pnpm gate` is RED BY
DESIGN for the whole of phase 3 — those 118 are the specs phase 3 has not implemented yet — so it
is not a pass/fail signal until T22. Per-file baselines are in the scratchpad
(`baseline-red-files.txt`), and regenerating one is a single vitest run.

**Two known flakes, neither a regression. Re-run alone before believing either.**
`inv-05.spec.ts` shells out to the money linter once per test, so under full-suite load one can
exceed the timeout. `a09-hand-rate-override.spec.ts` fires two requests through one supertest
agent with `Promise.all` and can answer `ECONNRESET`; **it was attributed properly on 6 Sep — it
reproduces identically at HEAD with a clean working tree**, so it is not wave 1A's.

**What P3-T03b delivered.** 62 files, 32,656 lines, 366 tests: **239 red and 127 green, zero
fixture errors.** Twelve commits, `cde5536`…`d30650a`. Every red is a 404 on a route nothing
serves, arriving in the real error envelope, or a named not-implemented-yet throw — either
`owedBy()` from `operations/attendance/not-implemented.ts` (the nine factories) or the private
`notImplemented()` inside the barrel (the three free functions: `escalateOverdueQueueItems`,
`otPolicyReport`, `drainAttendanceOutOfRoster`). The green ones are green on purpose: a migration
CHECK that already ships, a corpus identity, a Zod refusal, a type-level boundary.

**Read this before briefing T05.** Every spec file's HEADER is its own brief. They carry the
ruling that governs them, the boundary against the specs that already own neighbouring ground,
and — where a lane found the tree disagreeing with a ruling — what it found and did not fix. A
lane briefed to «make `c1-cleaning-parameters.spec.ts` green» should read that file first and
`tasks.md` second.

**The method, because it earned its cost and the numbers say so.** Each file: a Sonnet 5 lane
wrote it on its own test database (`tajwal_test_l1`…`l6`, because the «one vitest at a time» rule
holds across LANES and across SESSIONS — see below); an Opus 5 critic re-ran it and read it back
against PD-128…PD-164; a Sonnet lane reworked what the critic could evidence. **47 of the 62
needed rework.** The recurring defect was never a wrong answer. It was an unfalsifiable one:

- `c6` proved «neither credited 12 h nor 0 h» against a table `PairingService` cannot write, so it
  passed for every possible implementation of P3-T07.
- `t05`'s two headline numbers — including the negative guard against the stale 49, the whole
  point of PD-128 — both matched `[]` forever, because `RowCount` renders inside a nested span.
- `out-of-roster`'s rollback test PASSED while asserting nothing: the drain throws as its first
  statement, so the deliberate failure it raises to force a rollback was never reached.
- `paste-diff-applies-nothing` derived its golden number from the parser under test.
- `queue-actions` compared the response to the function that builds it.
- `geographic-implausibility` never verified its negative control's fixture — the half that makes
  it a control rather than a decoration.

**And the inverse defect, which is subtler: a red that describes today instead of specifying
tomorrow.** Three wave-1 lanes wrote `expect(status).toBe(404)`, which passes now and goes RED the
day the feature ships. `t08` asserted the whole screen makes zero fetch calls — unfailable against
a prototype with no fetch anywhere, and inverting on wiring. Every such assertion was rewritten to
target the future correct behaviour, so it fails today on the 404 and turns green when its owner
lands, with no edit. **That is the property to preserve when these go green: if a spec needed
editing to pass, ask what it was actually asserting.**

**Five things the lanes found that the rulings had wrong**, all corrected in the documents:

1. **`spec.md` §2.6 said «260 in July» two lines below the paragraph saying 263 naive / 265
   oldest-plausible**, and §6's fixture note still listed the whole pre-correction set
   (172, 49, 260) with a population of 36. R-27 and PD-131 corrected three other lines in T03a and
   missed these two. Found by the `c1` lane, which had been told to quote counts from
   `TRANSACTION_JULY.expected` and never from prose — it did, then reported what the prose said.
2. **Four rounds of citation drift**, corrected in `gate.md`, `DECISIONS.md` and the handoff:
   `spec.md:226` → `:229`; `fixtures/p3/index.ts:69` → `:164`; `punch.ts:101-104` → `:103-106`;
   and R-31's `punch.ts:766-772` for `manualPairSchema`, **now at `:850`, with `:766` holding an
   unrelated field's doc comment** — an author following it reads the wrong rule about
   exactly-one-versus-at-least-one, which is the distinction R-31 exists to make. See §2a's new
   last row for the rule the briefs now carry.
3. **`tasks.md` gave P3-T20 migration `0306`, which is taken** by `0306_partition_privileges.sql`
   (P3-FIX-01). T20's row now reads `0307`, and records that the 456 × 31 dataset fixtures already
   exist (`seedAttendanceMonthFixture`, `seedPerfCohort`) — so T20 owns index tuning and the
   recorded numbers, not a generator. Found by the `grid.perf` lane, by listing the directory.
4. **«الشيدية» is `JPMC`, not `SHD`** — `SHD` is «الشت داون», a different site with a different
   client. Nothing landed made the substitution, but the prose in three gate rows invites it.
   New §2a row.
5. **`over_16h_person_day` and `over_24h_person_day` are independent, not a ladder** — ruled as
   **PD-165** on evidence a lane assembled and correctly declined to rule on itself.

**Two process facts worth more than they look.**

**The «one vitest at a time» rule holds across SESSIONS, and STATUS.md did not say so.** A second
Claude session ran `pnpm gate` against `tajwal_test` during wave 3's verification and produced
exactly the failures the «One test database, one vitest at a time» section catalogues —
`role_permission_role_id_fkey` inside `seedUser`, a rule set vanishing between its INSERT and its
read. They are indistinguishable from real defects. Re-running on `tajwal_test_l7` was clean.
**Before believing a red run, check `ps aux | grep vitest` for a process you did not start.**

**App-side lanes cannot typecheck themselves, and it cost two waves.** `pnpm -C app typecheck` is
`tsc -b` and writes shared build output, so three concurrent lanes cannot run it — and vitest
transpiles past type errors, so a lane reports «typecheck clean» and is wrong. Wave 10 shipped a
parameter property (TS1294 under `erasableSyntaxOnly`); wave 11's `t09` shipped six TS18048s.
**Run `pnpm typecheck` serially after any app-side fan-out.** Wave 11's critic caught its own
before the orchestrator did, which is what the brief hardening was for.

**The workflow runner has a real defect and it is recorded so nobody inherits it.** Wave 12's
verify stage stopped returning results and the script re-dispatched the same three step keys 6, 5
and 6 times — 22 attempts against 6 results over three hours — because every stage is a bare
`await agent(...)` with **no attempt cap**. Eleven waves ran through it without hitting this, and
nothing in it would ever have stopped. The wave was finished from a second session (`d30650a`).
**Cap the attempts before reusing `scratchpad/p3-t03b-wave.js`.**

**Still open, and none of it blocks T05.**
- **Q-P3-1 is now moot for phase 3**: `c10` deferred to phase 7 (PD-142), the CSV-validator half
  landed in `l9`. The owner's split stands.
- The four perf files are red and **excluded from `pnpm gate`** (`vitest.config.ts` excludes
  `test/perf/**` and its include glob is `*.spec.ts`). They run under
  `--config vitest.perf.config.ts`. `import.perf.ts` throws by design naming P3-T20 — it cannot be
  measured against 1,560 corpus punches against an 80k budget, and PD-149 forbids measuring the
  wrong dataset.
- `inv-09-grid-totals` deliberately does NOT assert `groups_with_alerts`: no phase-3 fixture can
  produce a person-day alert (it is detector output, P3-T08), so both sides would answer 0 and
  `expect(0).toBe(0)` is the vacuous green PD-137 forbids by name. **Recorded as a debt for
  `person-day-alerts.spec.ts` to close once T08 ships a detector.**
- `t08` names `GET /api/attendance/{id}` as an endpoint with **no contract at all** — no query
  schema, no response type, no history type — rather than inventing a shape T15 would build to
  (PD-145). Somebody has to design it before T15 wires T-8.

---

## Where the previous sessions resumed (kept as history — wave 0, T04, T03a)

> **P3-T03a HAS LANDED. The next task is P3-T03b — the 62 spec files, twelve waves, three lanes at
> a time.** Read `docs/phases/DECISIONS.md` PD-128…PD-164 first: they are the rulings every brief
> must carry, and nine of them REVERSE what
> `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md` §C recommends. **Where that document and a PD
> disagree, the PD wins** — it was written after eighteen agents re-verified all 44 of its findings
> against the tree. The file list and the wave order in its §D still stand, minus `t14` (P3-T17) and
> half of `c10` (phase 7), and `tasks.md`'s new §P3-T03a records every re-assignment.
>
> **What T03a already wrote, so no spec lane writes it again:** nineteen fixture helpers across
> `p0/p1/p2/p3/corpus` (so no spec-writing lane touches a fixture file at all), the attendance
> barrel with nine throwing factories, six empty Nest modules, and the thirteen attendance
> permission codes. A spec's red must be a 404 on a route nothing serves or an explicit
> `not implemented yet — P3-Tnn` throw — **never a fixture error**.
>
> The two documents below remain the record of how this task came to exist.

> **START WITH `docs/handoffs/2026-09-04-session-handoff.md`.** It carries this session's three
> outcomes — T04 found unlanded and landed as `50a8d52`; the gate running red-green-red on one
> unchanged tree (carried-forward 45); and a thirteen-agent analysis finding that **T03 as
> `tasks.md` scopes it cannot be executed** — 44 findings, 26 of them blocking, five re-verified by
> hand. The analysis is persisted in full beside it as
> `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md`: the fixture module, the module surface, the
> contradiction ledger and a 62-file / 12-wave plan. **T03a — the shared surface — comes before any
> spec-writing fan-out.** The section below is wave 0's own record and remains accurate.


**`pnpm gate` is green.** Contracts 2 files / 41 tests, api **101 files** (the two new phase-3
gate specs), app 37 / 726. Typecheck, lint (0 errors) and `lint:money` clean. `pnpm db:reset &&
pnpm db:seed` runs clean and is idempotent in the strong sense — same ids AND same instants
after a re-run and after a reset, which is what `gates/p3/seed-idempotent.spec.ts` exists to
prove now that the seed writes a month of TIME rather than only reference data.

**One deviation from `ORCHESTRATION.md` §6, recorded rather than hidden** (from wave 0, kept
here because the correction it produced is still load-bearing). Step 3 says re-run the previous
phase's gate before any brief. It was attempted three times and each attempt was spoiled: the
first by two vitest runs racing on `tajwal_test` (the exact failure the «One test database, one
vitest at a time» section documents — `pnpm -C api test -- <path>` does NOT filter to that path,
it runs the whole suite, so the preflight command in §2.1 is itself a second runner), the second
by the phase-3 migrations having already been applied to the test database before they were
parked, and the third by source edits landing mid-run. **The §2.1 preflight command is wrong and
should be `pnpm -C api exec vitest run <path>`.**

**What is done.** Wave 0's four orchestrator tasks, the three prerequisites the handoff deferred
here, P3-T04, and two fixes that reach back into earlier phases:

- **P3-T00a/b/c** — the two things «to settle before the first brief» and carried-forward
  item 21. The refresh queue has a consumer dimension (PD-117); `rostering_day()` is the walk
  unrolled rather than a fourth copy of the precedence (PD-118); the absence reduction is keyed
  `(contract, period)` and `RefreshScopeInvalid` survives with a new meaning.
- **P3-FIX-01** — INV-10's append-only half was bypassable through the partition on all three
  append-only tables, since phase 0, demonstrated before it was fixed.
- **P3-T01** — the corpus fixtures, the FILO verification unit with its sabotage test, and
  three corrected numbers (48 / 148 / 263, and 37 employees not 36).
- **P3-T02** — fourteen tables in six migrations, eight contract modules, the four rule
  templates widened until they can express this phase's own rules.
- **P3-FIX-02** — six of the eight sites had NO ROSTER in آب 2026, the month `CURRENT_PERIOD`
  names and T-1 opens on: the non-Phosphate authored patterns were January-only slices under
  open-ended assignments, so `rostering_day()` answered NULL for 208 of 286 contracts. Extended
  to the year (PD-124). Carried-forward 40, closed. Phase 2's own suite stayed green.
- **P3-T04** — the four templates final, the five rule sets seeded, and `api/db/seed/p3/`:
  the estate and its alerts, the 28-pair travel matrix computed from coordinates this task also
  had to seed (`site.geo_lat`/`geo_lng` had never been filled — PD-123), T-5's import history,
  **one generated month** of punches → pairs → records, 162 review-queue items resolving their
  SLA from the real `queue_sla` rule, and eight overtime authorisations with their documents.
  Two new gate specs, `queue-sla-per-kind` and `seed-idempotent`.

**What T04 found that was not on anybody's list.** `queue_sla` claimed the queue kind was chosen
by a targeting attribute (`review_queue_kind`) that does not exist and cannot, because
`TARGETING_ATTRS` is closed and every member is a property of a PERSON — so all twenty kinds
would have shared one `blocks_close` against PRD §4.3's eighteen-and-two (PD-122). The overtime
gate was seeded one month AFTER the seeded data, so step 1 of `seedPhase3()` switched off what
step 9 demonstrated (PD-125). And the adversarial pass over the four seed lanes returned two
more blockers the drafts could not see about themselves: `payable_seconds` written without
applying the ACTIVE `rounding` rule by a transaction that had just declared itself the payable
layer, and 42 queue items naming punch rows that do not exist because the queue loader derived
ids from an offset-form timestamp while `month.ts` — three steps earlier in the same seed —
used the UTC form. The fix for the second is the general one: **the queue reads its subjects
back out of the database instead of re-deriving them.**

**What is next, in order.** `tasks.md` is the plan; T04's row now names the files it actually
delivered and why the list is wider than it was written.

1. **P3-T03**, the ~45 failing specs. Phase 2's standard holds: red, but COMPILING, and red for
   the right reason — «a 404 on a route nothing serves, or a `not implemented yet — P3-Tnn`
   throw», never a fixture error. That needs the module surface first (`operations/attendance/
   index.ts` is still one comment line), which is T03's own P2-T03b moment.
2. **Then wave 1**, nine Sonnet lanes, three at a time. Write the shared surface before the
   fan-out — P2-T03b and P2-T11a exist for exactly that, and skipping it is the reliable way
   to lose a wave.

**Read carried-forward items 31–43 before briefing T11, T13 or T19.** Item **33 is already
answered** and its wording here is stale: `sync.ts` carries `SliceRosterDay.version` and makes
`expected_version` required, so an offline adjustment has the number it needs. Items **31 and 32
are one decision, not two**, and half of it is already settled by `gate.md` — the
`manual-from-to.spec.ts` row requires a totals-only path («a totals-only site stores
`times_unknown` and the concurrency check reports day-sum mode»). What is open is **where the
«this site records totals, not times» flag lives**: nothing decides `times_unknown` today.
Recommended: `site.records_times_from DATE` (NULL = totals-only forever), the same shape this
phase already chose for the same class of question in `legal_entity.ot_authorization_gate_from`
(PD-13) — one column in `0307`, and Cementra's device rollout becomes a one-row UPDATE. The
alternative is a 25th rule kind (`attendance_capture_mode`), which buys per-department targeting
and a trace and costs `RULE_KINDS` 24 → 25 plus `gates/p0/rule-validation.spec.ts:143`, which
asserts the list is closed at 24 on purpose. **Neither answer fabricates times**, and the
earlier recommendation on item 31 to synthesise in/out from the roster window is WITHDRAWN: it
invents evidence nobody asserted, and the concurrency and geographic checks would then run on
invented numbers.

**And one thing this session's own method is worth keeping.** The fourteen-agent contract pass
returned more defects in the DDL than in the contracts it was writing — twelve, fixed before the
migrations merged, of which four would have reached production as silent wrong numbers. T04's
four-lane pass repeated it at a different layer: every one of the four seed loaders was written
by an agent that had read the migrations, and every one of them was then found by a second agent
to contradict either a migration, a sibling loader, or the corpus — including a `DO UPDATE` that
would have re-stamped `updated_at` on 162 rows every re-seed through a trigger nobody had
mentioned. **Writing the consumer of a schema against the schema is a stronger check than
reading the schema; having a second agent read the consumer against the schema is stronger
still.**
