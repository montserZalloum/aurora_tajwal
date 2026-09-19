# Tajwal QA — State

**Phase 1 (discovery):** 17 Sep 2026, 19:35–20:40 (Asia/Amman) — sections 1–6 below.
**Phase 2 (baseline + first module):** 17 Sep 2026, 23:10 → — section 7. **Phase 3 (M3):** 18 Sep — section 8. **Phase 4 (M5):** 18 Sep — section 9. **Phase 5 (M4):** 18 Sep — section 10. **Phase 6 (M2):** 18 Sep — section 11. **Nothing was tested, no product code or docs were modified**; the only writes are under `qa/`.

## 0. Current position (read this first)

| Item | State |
|---|---|
| Baseline | **`QA-BASELINE-1` = `8010a27`** (`qa/BASELINE.md`), frozen 17 Sep 23:10; sources read from a detached worktree at that commit. Re-freeze after the P5 T30 gate (recorded AMBER at `722db90`) before M6/M7 |
| Module in progress | **M2 Org & identity — scenario catalog complete** (`qa/modules/M2-org-identity/`: `RULES.md` 121 rules · `SCENARIOS.md` 220 scenarios · `SELF-REVIEW.md` · `README.md`). M1 Platform & access, M3 Rostering, M5 Classification and M4 Attendance remain complete |
| Open questions | `qa/OPEN-QUESTIONS.md` now 170 items; §L (`QA-155`…`QA-170`, sixteen) raised by M2, plus `(update)` rows on `QA-07`, `QA-11`, `QA-17`, `QA-34`/`QA-44`, `QA-80`, `QA-90`/`QA-99` |
| Baseline drift | HEAD `4d88e6f`, 21 commits past the baseline; **no org/identity rule differs** (`qa/BASELINE.md` drift table, 18 Sep row 5 — two files: `matrix.ts`'s payroll row PD-425 and the payroll migration `0519`). **The phase-5 gate is now GREEN at `7ad1799`** (PD-427…PD-443, Σ(d) 0 on all twelve units) — the re-freeze trigger for M6/M7 has fired; `QA-BASELINE-2` is the next act |
| Next module | **Re-freeze `QA-BASELINE-2`, then M6/M7 Payroll** (`§6` step 8) — see §11.4: the phase-5 gate closed GREEN at `7ad1799` while M2 was being written, so the pre-condition M6/M7 waited on is met; open with `M2-S-066` (`QA-155` — contract liveness by status), `M5-S-089`/`M5-S-132` (`QA-121`), `M4-S-067`/`M4-S-218` (`QA-135`), `M4-S-097` (`QA-137`), `M2-S-149` (`QA-17`), `M2-S-144` (`QA-157`) |
| Not started | No Playwright, no test code, no runs against the application |

## 1. What this phase produced

| File | Answers |
|---|---|
| `qa/QA-MASTER.md` | What exists: build state, corpus-gate state, 13 domain cards, dependency graph, where the calculations are, ranked risks, 22 historical defect classes, the proposed QA module split |
| `qa/SOURCE-MAP.md` | Where the truth for each domain lives: docs (with line numbers), workbooks/sheets, verification units, screens/routes/permissions, code areas, existing tests |
| `qa/COVERAGE-PLAN.md` | Kinds of QA each domain needs (UI, workflows, calculations, permissions, imports, reports, edge cases, cross-module), the ops runbook scenarios, the evidence gaps |
| `qa/OPEN-QUESTIONS.md` | 78 `QA-nn` items (102 after M1) plus the sources' own ids (س, DD, PD, Q-Pn, R, VA) — contradictions and unknowns, none resolved |
| `qa/discovery/` | The six verified reader-lane reports (L1–L6) and the briefs that produced them — the evidence behind the four files above. `L3-application.pre-trim.md` is the fuller version before the lane condensed itself |

## 2. How the work was done (and verified)

**Orchestration.** One orchestrator (this session, Opus 5) split the reading into six independent lanes with a shared domain vocabulary (D0–D11, DX) and hard read-only rules, dispatched them, verified each report against the sources, then composed the artifacts.

| Lane | Sources | Model | Outcome |
|---|---|---|---|
| L1 requirements & PRD | `docs/requirements.md`, `docs/PRD.md` (§1–5, 7–11), `left-questions.md`, `مراجعة PRD v1.0`, `analysis/docs-analysis.md` | Kimi K3 (relay `~/.codex/skills/kimi-delegate`) | complete; 9/9 spot-checked line pointers exact |
| L2 Excel & verification scripts | 13 workbooks (opened read-only with `tools/corpus/.venv`), 13 verification units, `analysis/excel-05/07`, `verification-analysis.md` | Kimi K3 | complete; byte-identity of duplicates, script function lines, docx image-only claim all reproduced |
| L3 application structure | `app/src/**`, `api/src/**`, `api/db`, `packages/*`, `api/test/**`, `app/test/**`, build/gate scripts | Kimi K3 | complete; SSE-guard hole, the 16 unmatrixed permission codes, missing `cases/k` / `inv-19`, prototype screens all reproduced by set-difference and grep |
| L4 phase specs, gates, ops, DECISIONS | `docs/phases/**` (all spec/gate/README, DECISIONS in full), `docs/ops/**` | Sonnet 5 (`~/.codex/skills/claude-delegate`, effort max) | complete; CONVENTIONS L79, PD-408, PD-250, PD-292, runbook `23505`, threat-model §6.1, phase-7 B-7/RP-5 all reproduced |
| L5 customer voice | first/second/third/fourth meeting files, `docs/answers/*`, `questions-adjudication.md`, `docs/samples/*.html`, the two third-meeting HTML files | Sonnet 5 | complete; fourth-meeting multi-company decision, third-meeting §5.6 (س6 unanswered), L319 (holidays undefined), the samples-are-new-mockups correction all reproduced |
| L6 build state, debt, audit reports, handoffs, corpus out | `STATUS.md` (named sections), `docs/reports-for-phases-1-to-3-implementation/*`, `docs/handoffs/*`, phase-3/5 `tasks.md`, `api/test/corpus/{expected-deltas.json,out/*}` | Sonnet 5 | complete; pg-boss-never-constructed, `api/Dockerfile` absent, 15 tracked workbooks, per-unit bucket (d) counts (159/131), `skipIf(!HAS_VENV)` all reproduced |

**Model policy as executed.** Kimi K3 ran the first three lanes; it hit its 5-hour usage limit at 20:07 (`provider.auth_error: 403 … 5-hour usage limit`) after all three had written their reports — only their final polish was cut. Per instruction, L4–L6 ran on Sonnet 5. All six relays reported `touchedFiles` limited to files already modified in the baseline or by the concurrent session (below); no lane wrote inside the repo.

**Two lessons for the next dispatch.** (1) A size *target* in a brief ("25–45 KB") made L1 and L3 condense finished reports; the Sonnet briefs said "no upper bound" instead. (2) This machine's shell hook requires `rtk` as a command prefix; the Kimi lanes lost a few turns discovering it — the Sonnet briefs stated it.

**Concurrent activity to be aware of.** A separate P5 implementation session was running throughout (OpenCode relay pid 83329 since 19:05; vitest on `test/gates/p5/corpus` with its own `TEST_DATABASE_URL`). It landed `16e8157` (P5-T27-B1, Σ(d) 1418 → 576), `06d7c8c` (P5-FIX-07) and `085011b` (docs) at 20:03–20:07, regenerated `api/test/corpus/out/*.md`, and was rewriting `tools/corpus/units/*.py` and `api/test/corpus/units/*/inputs.json` in the working tree. HEAD moved from `500fff6` to `085011b` and then `6503dbf` (P5-T27-C1, PD-413) while this file was being written; the line numbers in `SOURCE-MAP.md` were taken at `500fff6` for `docs/` files — of the concurrent commits only `085011b` touched `docs/` (`docs/phases/DECISIONS.md` +5 lines, `STATUS.md` +3/−1), so pointers into those three files may have drifted by a few lines.

## 3. What was inspected

- **Docs:** every Markdown under `docs/` except the two `PRD copy.md` (diffed only) and `docs/screens-ar.md` (assumed to mirror `screens.md`; not read). PRD §6 read partially (§6.0 + tables via L3); PRD §12 appendices not read. `DECISIONS.md` read in full by L4; `STATUS.md` read by named sections (phase table, task-log heads, open blockers, carried-forward register in full, handoff notes, resume block, P3-T22/P4-T14/phase-4 close-out/phase-5 wave-0 sections, implementer log, one-DB section) — the per-task wave narratives (STATUS lines ~290–1,500) were **not** read.
- **Workbooks:** all 13 in `docs/files-sent-from-them/` opened read-only for sheet names, dimensions and headers; cell-level content taken from the verification units and `analysis/*.md`, not re-derived. The six duplicates in `first-meeting-docs/` verified byte-identical. `old hr system.docx` confirmed image-only. Audio/video recordings (`first-meeting-records/*`, `second-meeting/*.m4a`) not transcribed. The two Aqaba customs PDFs named only (out of scope).
- **Verification scripts:** all 13 units' `تحقق برمجي.md` and reports read; `.py` skimmed for inputs/rules/sabotage; scripts **not executed** (they rewrite their own committed report headers — `AGENT-BRIEFING.md` §3).
- **Application:** `app/src/nav/screens.ts` in full; every page file's header and API imports; shell/pwa/api/data listings; `api/src` module tree, every controller's routes and permission codes, engine file names; migrations by name; contracts and seed-data exports; test tree counts and names. **Engine logic was not read** — this phase maps where code is, not whether it is right.
- **Not inspected:** `.claude/`, `.codex-delegation/`, `.agents/`, `.github/workflows/gate.yml` (grepped only), `analysis/scripts/*.py` (not run), `tools/corpus/*.py` internals, `app/src/ui`, `app/src/lib`, `design-guidelines.md`, `docs/phases/*/tasks.md` for phases 0, 1, 2, 4, 6, 7, 8 and every `references.md`, the GitNexus index (MCP not used — read-only discovery had no symbol edits to impact-check).

## 4. What is complete

- Domain split and vocabulary (D0–D11, DX) used consistently across all five files.
- Screen inventory: all 82 registered screens mapped to route, permission, device, phase, page file, wiring state and API routes (`discovery/L3-application.md` §1; summarised in `SOURCE-MAP.md`).
- Source of truth per domain, with the hierarchy of evidence stated once (`QA-MASTER.md` §0).
- Business-rule and calculation index by domain, with pointers (`discovery/L1` §2, `discovery/L4` §2, condensed in `QA-MASTER.md` §5).
- Evidence catalogue: 13 workbooks × sheets, 13 units × what they prove, formula matrix per site × pay model (`discovery/L2` §1–§3).
- Build state per phase and the corpus gate state at the moment of reading (`QA-MASTER.md` §1, §1a).
- Debt register seed: open blockers, carried-forward items 1–51 by domain, the 5 Sep findings never acted on, 24 high-severity audit findings (`discovery/L6` §2).
- Open questions consolidated (`OPEN-QUESTIONS.md`), including the three-numbering-systems trap for «سN».

## 5. What remains unexplored (for the next phases)

1. **Engine logic vs rules** — no code path was read for correctness; the corpus bucket-(d) rows (512 at 20:20) are the first place to look, unit by unit.
2. **The running application** — nothing was launched; T-1's four-fact cell, the LTR-day-axis rule, keyboard paths and the offline PWA have never been checked by automation (phase-2 gate: "this repository has no browser automation").
3. **`STATUS.md` wave narratives** and `tasks.md` for phases 0/1/2/4/6/7/8 — they hold per-task findings not surfaced here.
4. **The customer's own numbers beyond the units' ledgers** — e.g. the ~200 override cells are listed by unit, not yet turned into fixtures with expected values per line.
5. **Phase 6–8 designs** are read (L4) but unbuilt; their case banks (M, K, L-as-migration) have no specs.
6. **Meeting recordings** — the Arabic analyses were trusted; the audio was not.
7. **Security posture now** — `docs/ops/threat-model.md` is a 2 Sep snapshot; each "not mitigated" row needs re-verification against current code.
8. **GitNexus** — the index (`aurora_tajwal`, reindexed by the concurrent session at ~19:55) was not queried; useful for blast-radius questions once QA starts touching code.

## 6. Recommended order for the next QA phases

| Step | Do | Why first |
|---|---|---|
| 1 | **Freeze a baseline commit and a QA database.** Decide QA-26/QA-28 (`OPEN-QUESTIONS.md`): pick a commit after the P5 T30 gate, clone `tajwal_test` by `TEMPLATE` per lane, never share a DB with another session (STATUS *One test database*) | Every number in `QA-MASTER.md` §1a is commit-specific |
| 2 | **Resolve the process questions QA-27…QA-31** with the owner: is bucket (d) = 0 the acceptance bar or does QA build its own oracle; who walks `gate.md §3`; how offline QA runs without tablet enrollment; who owns statutory revalidation | Changes the shape of M6/M7 and M4 |
| 3 | **M1 Platform & access** (D0, DX): authz matrix at portal scope, SoD, fail-closed guard incl. `/api/events` (QA-15), tenancy probes on every by-id route (QA-44), idempotency error branch (PD-97), money/time primitives | Everything else resolves through it; cheapest to falsify |
| 4 | **M3 Rostering** (D3): Phosphate 403-day plan, boundary edges (PD-92), pattern month-scoping, Q-P2-1, transition days | المطلوب is the denominator for D5/D6; ground truth is strongest here after classification |
| 5 | **M5 Classification** (D5): BR-1 on every (R, A) shape, both midnight/PH orientations, multi-contract person-day, BR-20, denominator inversion | One pass feeds both money domains; ten-times-confirmed formula |
| 6 | **M4 Attendance** (D4): BioTime/FILO pairing ledgers, rounding/grace/discretion (PD-250, PD-249, PD-270), queue kinds and `blocks_close`, paste diff, T-1 totals/INV-7/INV-9; treat the phase-3 RED items as known findings | Truth enters here; the RED items need an owner decision |
| 7 | **M2 Org & identity** (D1, D2): dated entities, badge validity on entry date, merge, mobilization, external lifecycle (CF-13/14) | Feeds M4 attribution and M7 SS |
| 8 | **M6 / M7 Payroll** (D6) after P5's T30 gate: run the 12-unit corpus with QA's own reading of each unit's exception ledger; assert the ten expected deltas incl. row 7's still-uncomputed 456-worker figure; the 22 defect classes in `QA-MASTER.md` §7; runbook scenarios | Largest money; phase must close first |
| 9 | **MX end-to-end** on the Phosphate pilot data (the only machine-backed site): punch → pair → classify → payroll → close → payment file | PRD §8.4's pilot choice |
| 10 | **M8–M11** as phases 6–8 land; write Group M with the customer, obtain report templates and control totals first (PRD §11.3) | No ground truth yet |

Throughout: log every new contradiction in `OPEN-QUESTIONS.md` with both pointers; never cite a bare «سN»; tag every corpus-derived assertion with its evidence tier (`docs/ops/attendance-evidence-ladder.md`).


## 7. Phase 2 — baseline and M1 (17 Sep 2026, 23:10 →)

### 7.1 What was done

1. **Baseline frozen**: `qa/BASELINE.md` records `8010a27` with file fingerprints; a detached `git worktree` at that commit was the only source read (the concurrent P5 session kept committing: 21 commits since the discovery HEAD `6503dbf`; `docs/` changed only in DECISIONS/STATUS between the two).
2. **Module selected**: M1 per §6 step 3 (step 2's process questions QA-26…31 remain with the owner; QA-26 is answered by the baseline).
3. **Sources studied** (list in `qa/modules/M1-platform-access/README.md`): requirements §4.9/§7/§9/§11; PRD §3.2.8–§3.4, §4, §5.8, §6.0, §7, §8.1/§8.5; third meeting §1.1/§2.4/§4.2/§4.3/§5.1–5.5; phase-0 README/spec/gate; phase-1 spec/gate IAM parts; CONVENTIONS; ~60 PDs; threat model; a11y audit; the verification READMEs' negative evidence; the code *surface* (every HTTP route enumerated with its permission decorator — `scratchpad/routes.tsv`, 309 routes — the matrix, the guard, sessions, login, activation, `saveRule`, the seeds, the schedules).
4. **Rule inventory**: 115 rules in 18 sections (A targeting … R performance), each with evidence tier T1–T6, enforcement point, existing coverage, and contradictions in the Notes column.
5. **Scenario catalog**: 92 scenarios with the twelve required fields; every rule attached to ≥ 1 scenario (script-checked); 13 scenarios carry a *Predicted at baseline* that differs from the expected result.
6. **Self-review**: source-by-source table, 9 rules the sources state but the baseline cannot satisfy, 8 evidence gaps, the predicted-failing list.
7. **Open questions**: QA-79…QA-102 appended (§H), QA-26 marked resolved for M1.

### 7.2 Findings the owner should see before the next module

| Finding | Pointer |
|---|---|
| Editing a rule in A-10 is predicted to **create a duplicate** (no update route; controller forces `id: ''`) — the completeness check then blocks activation with `ambiguous` | QA-81, S-035 |
| **No pg-boss instance exists** → the partition job, the re-verification lapse and the contract-expiry job never run: audited writes fail 13 months after install; "silence deactivates" is false in production | QA-92, S-151/S-121/S-123 |
| The client's own admin **cannot offboard** a rep over HTTP (realm law vs `iam.external.offboard`) — PRD §5.8's "both sides" | QA-93, S-122 |
| Seeded accounts contradict the phase-1 spec: the customer's read-only auditor is `super_admin`; no `internal_auditor`/`data_entry` account exists | QA-99, S-097 |
| The role × permission grid has **no customer source** — a UAT sign-off item, not a test | QA-90 |
| `GET /api/events` (SSE) is dead over HTTP; no screen uses it | QA-15, S-092 |
| Activation is effective from `today()` only; dated activation is undesigned | QA-83, S-013 |
| Statutory parameters carry no marker; the exceptions report for statutory overrides does not exist | QA-101, S-024 |

### 7.2a Drift during this phase

HEAD moved again to `6bab2c8` (PD-420…PD-425 recorded) and the working tree carries uncommitted changes to the **override controllers and `matrix.ts`** (`payroll.override.read` added, PD-425). M1's pointers are pinned to `8010a27`; the override scenarios (S-074, S-075, S-093) must be re-read against the next baseline (`qa/BASELINE.md`, drift table).

### 7.3 Lessons for the next module

- Reading the code *surface* (routes, decorators, seeds, schedules) is cheap and found the biggest gaps; reading engine logic is M3+'s job and must stay behind the sources.
- Fifteen matrix codes are declared by no route: the matrix over-promises; a scenario that asserts a permission must first find its route.
- Any number in a gate document (302 cohorts, 24 + 24 rules, 261 vs 32 persons) is a **drift detector**, not a truth — say so in the scenario.
- Every refusal whose code no source names goes to QA-80's list, not into an assertion.

### 7.4 Recommended next step

M3 Rostering (`§6` step 4) with the same shape: baseline unchanged, rules first, scenarios second, self-review third — ground truth there is the Phosphate `Roster` sheet + `07/phosphate` unit + case group B, so the oracle column will finally carry T1 rows.

## 8. Phase 3 — M3 Rostering (18 Sep 2026)

### 8.1 What was done

Baseline unchanged (`QA-BASELINE-1` = `8010a27`). Four lanes, same shape as M1's:

| Lane | Output | Model | Outcome |
|---|---|---|---|
| C — code surface | `code-surface.md` (C1–C9, 3,456 lines): every rostering route, the full 26×10 permission grid, every migration/table/trigger/function, every engine entry point, every seed number, every test title, every screen's wiring, 68 compiled hypotheses | Kimi K3 wrote parts C1–C6 and C8 before hitting its 5-hour usage quota; Sonnet 5 completed C7 (the test inventory) and C9 (the hypothesis index) and merged the parts | complete; 8 orchestrator-named hypotheses all confirmed, none refuted |
| R — rules | `RULES.md`: 196 rules across 14 sections (A–N), 8 candidates `QA-M3-a…h`, a 14-row predicted-failing table (P1–P14) | Kimi K3 died on its quota before writing this lane at all; Sonnet 5 wrote it from scratch, then ran a second, delta pass folding lane C's code-surface findings in (the source of most `Predicted at baseline` notes and several Notes-column corrections) | complete; orchestrator sampled 17/17 pointers, all reproduced exactly |
| S — scenarios | `SCENARIOS.md`: 142 scenarios (`S-001`…`S-170` before this lane's own repairs), 196/196 rules attached, 21 carrying a *Predicted at baseline* line (20 differing at the baseline; `M3-S-142` records a prediction already closed in-tree before it), 2 further candidates `QA-M3-i/j` | Sonnet 5 | complete; orchestrator found three repairs owed (heading ids, one blended `Expected API` line, twelve scenarios short a field) — all fixed by lane V below |
| V — self-review (this lane) | `SELF-REVIEW.md`, `README.md`, this section, `OPEN-QUESTIONS.md` §I | Sonnet 5 | complete; made the three repairs, ran the five mechanical checks (0 orphans, 0 dangling ids, 0 incomplete scenarios, ids unique/ascending, 0 missing T1 oracles), independently re-verified 15 source pointers across every source family (all 15 reproduced exactly), renumbered `QA-M3-a…j` to `QA-103…QA-112` |

Orchestrator and verifier throughout: Opus 5 — read the D3 sources itself before briefing every lane, spot-verified 17 `RULES.md` pointers, 5 code-surface pointers and the seed/holiday/regex/flip-route facts independently, ran the coverage script, and found the `S-066` Expected/Predicted blend lane V then fixed.

### 8.2 Findings the owner should see before the next module

| Finding | Pointer |
|---|---|
| HR and the payroll team are named by **two** customer-facing documents as roster-edit and flip authorities; the shipped matrix denies both on `assignment.write` and `flip.confirm` entirely | `QA-103`, `M3-S-137` |
| A `split_at_handover` flip onto an ordinary rest day — the everyday case, since this is the default rule — crashes `500` and leaks an internal pattern id in the response | `QA-107`, `M3-S-066` |
| The FR-ROS-4 PH-adjacent absence reduction is unreachable two independent ways: no real `AbsenceSource` exists, and payroll's own roster-read function has no parameter for one even once it does | `QA-108`, `M3-S-086`/`M3-S-148` |
| The seeded 2026 holiday calendar disagrees with the corpus in two directions at once: `2026-05-26` is missing from a corpus-attested six-day block, and `2026-05-01` is seeded despite the corpus contradicting it | `QA-35 (update)`, `M3-S-114` |
| The FR-ROS-8 "24 declared / 39 employed" translation example does not reproduce on the seeded/demo database at all — three different number sets now exist for "the declared-vs-employed example" depending which world is walked | `M3-S-124`, existing `QA-68` |
| Spec §3's `threshold_diverges` dry-run warning has zero implementation anywhere, including after phase 5 landed the very `all_or_prorate` pay-model template the warning is about | `QA-109`, `M3-S-093` |
| Two rostering GET-list routes accept a raw, unvalidated query record; a malformed `period` reaches Postgres and answers an unenveloped `500`, contrary to the standard-envelope law | `QA-110`, `M3-S-139` |
| BR-20's "declared 12-hour day" for Shutdown — an open question in the discovery phase ("has item 19 been closed by phase 4?") — is now answered directly: no, the roster's own cycle still runs the real 10h shift | `QA-67 (update)`, `M3-S-018`/`M3-S-143` |

### 8.2a Drift during this phase

HEAD moved to `7469de5`, 8 commits past the baseline (`P5-FIX-11/17/18` payroll-screen and override work; one docs commit adding `PD-420`…`PD-425`). The orchestrator ran `git diff 8010a27 HEAD --stat` over every rostering path (`api/src/operations/rostering`, `contracts/rostering`, migrations, seeds p2, app roster pages, `gates/p2`, `cases/b`, invariants, phase-2 docs, requirements, PRD): **no rostering file changed**. The only touched file in the set is `api/test/authz/matrix.ts` (+11/−1, `payroll.override.read`, `PD-425` — a payroll-override row, not a rostering one). M3's pointers therefore hold at HEAD too, but the baseline of record stays `8010a27`.

**Re-measured at the close of the phase (18 Sep, ~02:40):** HEAD advanced to `9182f11` (13 commits past the baseline: `P5-FIX-19`/`PD-426`, the phase-5 gate run recorded AMBER, the twelve corpus reports regenerated at Σ(d) 95, a GitNexus index refresh). The same `git diff 8010a27 HEAD --stat` over the rostering paths now shows two files: `api/test/authz/matrix.ts` (+11/−1, the `payroll.override.read` row above) and `api/test/invariants/inv-12.spec.ts` (+9/−2, a payroll invariant). **Still no rostering file changed.** The phase-5 gate closing AMBER is the event `qa/BASELINE.md` names for re-freezing before M6/M7; the baseline of record stays `8010a27` until that is done explicitly.

### 8.3 Lessons for the next module

- Splitting the code-reading lane (C) from the rule-writing lane (R) and letting R fold C's findings in on a second pass worked well once Kimi's quota died mid-programme — a Sonnet delta pass over an already-complete code-surface document is cheap and caught most of the module's sharpest findings (the `500` on `split_at_handover`, the two unvalidated GET routes, the absence-reduction's architectural gap).
- A scenario's mechanical field check must grep the EXACT label text, not trust that a merged or renamed label (`Expected API/backend state`) satisfies the same requirement — two perf scenarios in this module used that merged form and silently evaded the `Expected API` check until this lane's own count-based re-run caught it.
- When a scenario's entire point is a predicted defect, it is easy to let the prediction leak into the `Expected *` fields themselves ("PREDICTED — 500...") instead of keeping expectation (what the sources require) and prediction (what the code will likely do) in their own separate fields — worth a dedicated grep for `Expected.*[Pp]redicted` on every future module before calling it done, not just when the orchestrator happens to spot one.
- Cross-checking a new module's own findings against the EXISTING `OPEN-QUESTIONS.md` ids it touches is worth doing item by item, not just by title: `QA-60` (discovery-phase, unrelated to this module's own briefing) turned out to be right about one of its three cited items and almost certainly wrong about the other two once this lane actually opened `STATUS.md`'s carried-forward register at the cited line numbers — a stale existing id can hide inside a module's own read as easily as a stale rule can.
- `docs/requirements.md`'s own case-bank table (§10) sometimes carries a T1 number a rule's paraphrase does not repeat (Golden `S1`/`S2`'s exact 256h/240h totals, present in the table, absent from every M3 rule about the same pair) — a future module citing a case-bank row for a scenario's oracle should open the row itself rather than trust an earlier rule's summary of it.

### 8.4 Recommended next step

**M5 Classification** (`§6` step 5), unchanged from the original plan — this self-review found no reason to move M2 or M4 ahead of it. M3 hands three dependency rows to M4 Attendance (`M3-S-140`…`M3-S-142`) and one to M2 (`M3-S-042`'s mobilisation/merge variant), but none of them makes M5's own falsifier depend on M2 or M4 landing first: BR-1's classification formula is independently well-attested (T1, "ten-times-confirmed" per `§6`'s own note) and reads the roster at day grain (`M3-S-143`) regardless of which attendance or org module has run. The messier reason to hold M4 back — the phase-3 RED gate items needing an owner decision (`§6` step 6's own rationale) — still applies and is unrelated to anything this phase found. Ground truth for M5 is BR-1 itself, tested against every `(R, A)` shape the case bank offers, both midnight/PH orientations, and the multi-contract person-day case — the same order `§6` already recommended before this phase began.

## 9. Phase 4 — M5 Classification (18 Sep 2026)

### 9.1 What was done

Baseline unchanged (`QA-BASELINE-1` = `8010a27`). **One session, no relay lanes**: the orchestrator (Opus 5) read every D5 source itself, read the engine directly (the six pure engine files in full, the runner's critical regions, controller, contracts, the seven templates, migrations 0400–0406, seeds, the three screens' classification parts, the coverage reader, the payable gate, payroll's rollup and holiday allowance), profiled the five corpus grids by script and re-derived every case-bank number from the JSON, then wrote the four files and ran the mechanical checks on them. The lane machinery M3 used was not needed for a 25-file module whose T1 oracle is already extracted; the trade-off is stated in `SELF-REVIEW.md` (nothing was run; `runner.ts` was read in regions, not whole).

| Output | Content |
|---|---|
| `RULES.md` | 166 rules in 14 sections (A inputs & identity · B standard day · C midnight/PH · D authorisation split · E multipliers · F person-day · G runs/triggers · H schema · I API/permissions · J screens · K corpus oracles · L handovers · M defect classes · N perf/ops); 19 `QA-113`…`QA-131` minted directly; a 21-row predicted-failing table |
| `SCENARIOS.md` | 141 scenarios (`M5-S-001`…`M5-S-144`), twelve fields each; oracle tiers tallied: 17 T1-grid, 2 T1-unit, 19 T1-other (corpus facts via analysis/reports), 2 T1-negative, 12 T1-authored, 10 measured, 74 spec-derived, 4 meeting-derived, 1 statutory; 31 carry a *Predicted at baseline* that differs from the expectation |
| `SELF-REVIEW.md` | eight mechanical checks (0 orphans after 14 repaired, 0 dangling, 141/141 complete, ids ascending, 0 blended Expected/Predicted lines, 0 dangling scenario refs, 0 missing M1/M3 cross-refs, 0 missing T1 oracles); source-by-source coverage with 20 statements re-verified at their lines; 13 evidence gaps; the handover table (15 rows) |
| `OPEN-QUESTIONS.md` §J | 19 new + 5 updates |

### 9.2 Findings the owner should see before the next module

| Finding | Pointer |
|---|---|
| **The forward midnight/PH split fires on every timed night on a work cover, PH or not** — `resolveMidnight` never looks at the next day; every 24/7 night crew gets 6 h moved to `holiday` and a critical `midnight_ph_choice` item per night. No test runs an ordinary night through the runner. Run `M5-S-032` first; the 15-Sep walk's «0 opened items» on 237 August records is the one observation that could refute it | `QA-113`, `M5-S-032` |
| **Payroll prices the stored `day_classification` rows** — never re-runs classification under its snapshot; no `classification_stale`; `NoPricer` is the only pricer; an unclassified imported month prices as zero hours with no halt naming the cause | `QA-121`, `M5-S-089`, `M5-S-132` |
| **The site roles that own T-1/T-4 cannot read the classification those screens show** (every GET needs `classification.run.execute`); `hr` may decide the midnight choice but cannot open T-7 | `QA-119`, `M5-S-104` |
| Inside a multi-day PH block (the corpus's six-day May), the reverse orientation classifies the post-midnight PH hours as basic; rest-cover and standard-day nights are never split | `QA-114`, `M5-S-031` |
| `midnight_ph` and `qualifying_day` templates admit only their defaults — DD-17's alternative and DD-3's per-site threshold cannot be configured | `QA-115`, `M5-S-028`, `M5-S-060` |
| Multipliers are per profile, not per attendance type; the MAINT/GOLDEN profiles disable PH; the MAINT profile is described three incompatible ways (seed / customer answer / corpus) | `QA-116`, `M5-S-059` |
| An undecided midnight choice does not block the close (PRD §5.4.3 says «before close»; PRD §4.3's default and the code say no) | `QA-117`, `M5-S-029` |
| A settled midnight decision cannot be corrected over HTTP (PD-348's «new item» is produced by nothing); the 409s borrow `DatedRowStarted` | `QA-118`, `M5-S-034` |
| Every engine's rule subject carries `tags: []` — tag-targeted rules pass A-12 and never match | `QA-120`, `M5-S-063` |
| `ph_allowance_seconds` is a dead output, 0 on a worked PH while the customer stacks the allowance there; T-1 shows it as «بدل عطلة» | `QA-123`, `M5-S-133` |
| `client_holiday_recognition` is not a classification input; phase-4 spec §2.1 and M3-S-143's third clause are stale (the code sides with FR-FRI-11 and M3-S-112) | `QA-122`, `M5-S-009` |

### 9.2a Drift during this phase

HEAD stayed at `9182f11` throughout (13 commits past the baseline). `git diff 8010a27 9182f11 --stat` over every classification path (`api/src/operations/classification`, `packages/contracts/src/classification`, `api/db/migrations`, `api/test/gates/p4`, `api/test/cases/d`, `api/test/operations/classification`, `inv-01`/`inv-16`, `docs/phases/phase-4-classification`, `docs/requirements.md`, `docs/PRD.md`, the T-1/T-4/T-7 pages and their specs, `api/src/money/payroll/run/inputs.ts`) shows **one file**: `docs/phases/DECISIONS.md` +7 lines (PD-420…PD-426 — payroll/UI decisions, none classification's). M5's pointers hold at HEAD; the baseline of record stays `8010a27`. **Concurrent activity observed at the close of this phase**: a separate implementation session left ~84 uncommitted working-tree changes, all payroll/corpus (`api/src/money/payroll/templates/pay-model/all-or-prorate.ts`, `packages/contracts/src/rules/templates/pay_model.ts`, `api/test/corpus/{harness,derivations,profiles}.ts`, `expected-deltas.json`, eleven `units/*` manifests/exceptions, `tools/corpus/units/*.py`, two new `gates/p5` specs, `STATUS.md`/`DECISIONS.md`) — **none under `operations/classification`, `contracts/classification` or migrations `04xx`**; M5 read the committed baseline only, as the rules require. The phase-5 gate closing AMBER (`722db90`, before M3 closed) remains the re-freeze trigger for M6/M7 — and `QA-121`'s payroll-side facts are the first to re-read there.

### 9.3 Lessons for the next module

- Reading the engine DIRECTLY (rather than through a code-surface lane) found the module's sharpest defect in the runner's own control flow (`QA-113`): a spec clause («**and** one side of local midnight is a recognised PH») with no implementing branch. A lane summarising routes and titles would have listed `resolveMidnight` as «implements §2.3» — the absence of a lookup is only visible by reading the function. For M4, whose engine files are larger, budget for reading the cleaning/pairing state machine's branches themselves, not their summaries.
- A test's NEGATIVE control is worth reading for HOW it is built: `grid-midnight-split.spec.ts`'s «no split» case inserts its row directly and proves nothing about the runner. Every «existing coverage» cell should say whether the spec reaches the code path or seeds its outcome.
- The per-day corpus grids (`api/test/fixtures/corpus/*/grid.json`) are the best T1 oracle any module has had — machine-extracted formula output with provenance and `cell_kinds`. Six units have no grid; extending `extract-grid.py` is cheaper than hand-typing report totals and would give M6 the same footing.
- «Measured» numbers from the gate walks (1.92 h, ±3, 36 · 28.08 · 6) are seductive as oracles; each was labelled measured and treated as a drift detector. The ±3 turned out to be a definition question (`QA-125`), not a fact.
- Cross-module handover rows from an earlier module must be re-checked clause by clause at the consumer: M3-S-143 carried three clauses; the third was stale (`QA-122`), contradicted by M3's own M3-S-112 — a row can be internally inconsistent without either module noticing until the consumer reads the code.

### 9.4 Recommended next step

**M4 Attendance** (`§6` step 6). M5 leaned on four D4 facts it could only state, not falsify: the withheld out-of-roster payable (`QA-126`), the punch-pair instants the crossing reads (`M5-R-L8`), the phase-3 alerts the person-day pass reconciles (`QA-128`'s second half), and the coverage reader's narrow subject (`QA-127`) — all four are M4's to own, and M4's engine (cleaning, pairing, attribution, rounding/grace/discretion with PD-249/PD-250/PD-270 already recorded as regression templates) is the last un-inventoried step between a punch and a payslip. The phase-3 RED items (`QA-23`) are to be treated as known findings. M2 stays after M4: nothing M5 found makes identity's inventory a prerequisite (the two-contract witness works; the merge movers are tested), while M4's rounding seam (DD-16 `per_month_total` vs per-day classification, gap 12 in `SELF-REVIEW.md` §3) is a live question M5 could not close. M6/M7 wait for the re-freeze after the AMBER phase-5 gate — and should open with `M5-S-089`/`M5-S-132`.

## 10. Phase 5 — M4 Attendance (18 Sep 2026)

### 10.1 What was done

Baseline unchanged (`QA-BASELINE-1` = `8010a27`). **One session, no relay lanes** (as M5): the orchestrator (Opus 5) read every D4 source itself — requirements §4.3/§7/§8/§10 C+L and the FR-EMP-15/16 rows, PRD §3.2.4/§3.5/§4.3/§5.3/§5.4.5/§6.4/§6.4.1/§7.1/§7.2, v3 ثالثاً, the third meeting's attendance sections, the review-queues answer, the T-2 mockup, the phase-3 spec and gate in full (incl. §2a's 31 corrected rows and §3a), 241 phase-3 PDs (~60 in full), the STATUS gate run with every wave's «recorded, not fixed» paragraph and carried-forward 31–51, the three ops docs, the two fingerprint units' docs and their pairing functions, X7 §7–§8 — then read the engine directly (the pairing state machine and pairing service in full, the cleaning walk, resolution, attribution, record-upsert, the payable fold, the alert branches, the manual-entry refusals, the paste verdicts, `deriveDayKind`, the grid's group builder, the offline composition, the sync replay predicates, the queue actions and the escalation job, pull/health, every controller's decorators, the enums, the 0300–0310 CHECK/INDEX/TRIGGER list, the matrix block, the seeds' gate date and estate), extracted the 544 phase-3 test titles, and wrote the four files. Nothing was run; no workbook or JSON fixture was opened; 24 file:line pointers were spot-checked against the baseline worktree (23 exact; one corrected).

| Output | Content |
|---|---|
| `RULES.md` | 181 rules in 21 sections (A ingestion · B identity · C cleaning · D pairing · E attribution · F payable layer · G suggest/manual/paste · H alerts & geography · I queues · J authorisation · K devices · L sheets · M offline/sync · N T-13/T-14 · O screens · P schema · Q API/permissions · R corpus oracles · S handovers · T defect classes · U perf/ops/RED); 23 `QA-132`…`QA-154` minted directly; a 23-row predicted-failing table |
| `SCENARIOS.md` | 228 scenarios (`M4-S-001`…`M4-S-232`), twelve fields each; oracle tiers tallied: 31 T1-corpus, 10 T1-unit, 4 T1-workbook, 15 T1-other, 8 T1-negative, 6 measured, 17 meeting-derived, 5 build-authored, 2 computed, 1 design, 129 spec-derived; 35 carry a *Predicted at baseline* line (26 the module's own, 2 recording two readings, 7 restating the known RED items) |
| `SELF-REVIEW.md` | eight mechanical checks (0 orphans after one repair, 0 dangling, 228/228 complete, ids ascending, 0 blended Expected/Predicted, 0 dangling scenario refs after two repairs, 0 missing M3/M5 cross-refs, 0 missing T1 oracles); source-by-source coverage with statements re-verified at their lines; five repairs; thirteen evidence gaps; the handover table (eleven rows) |
| `OPEN-QUESTIONS.md` §K | 23 new + 6 updates |

### 10.2 Findings the owner should see before the next module

| Finding | Pointer |
|---|---|
| **The >24 h hard flag is defeated by the shipped rounding on the production path**: the alerts sum ROUNDED `payable_seconds`; the corpus's three over-24h days (86,460 / 86,580 / 86,460 s) round to 86,400 under `nearest_quarter` and raise nothing; `c5` keeps them alive by seeding payable directly and says so in its header. Run `M4-S-097` first | `QA-137`, `M4-S-097` |
| **`PUT /attendance/{id}` with `kind: correction` above device seconds has no ceiling** — an unbounded hours grant with a reason code; PD-270 closed the paste door only | `QA-134`, `M4-S-071` |
| **`department_string_mismatch` has no definable agreement** — exact equality of the client's English label with `department.name_ar`; on a real Attarat estate every resolved FILO punch raises it | `QA-133`, `M4-S-018` |
| **Six present-green-dead controls in one module**: the FILO night repairer (upload never calls it — `state_machine`, `filo_night_repairs: 0`), the hourly escalation, the `roster_mismatch` detector, the silence reconcile, `first_day_back_allowance_enabled`, `per_month_total` (DD-16's alternative is inert — M5's gap 12 closed) | `QA-138`, `QA-92` (update), `QA-142`, `QA-150`, `QA-136`, `QA-135`; `M4-S-223` |
| **T-1's group header never shows the person-day alerts and its bucket totals are null** (`alerts: []`, `basic: null` hard-coded); `inv-09`'s vacuous `groups_with_alerts` is structural | `QA-138`, `QA-71` (update), `M4-S-166` |
| **Geographic implausibility measures in-to-in** — a long first shift hides an impossible transition | `QA-140`, `M4-S-100` |
| **The audited pairing unit and the spec/code disagree on the over-window fallback** (newest vs oldest; zero gap excluded vs included) | `QA-132`, `M4-S-041` |
| **A worked public holiday tints `خارج الروستر`; `غياب`/`إجازة معتمدة` never render** — three unreachable rows of PRD §6.4.1's tint table | `QA-151`, `M4-S-159`/`S-167` |
| The offline path is dead for a real tablet at the two exact lines (`issued_to NULL` vs `= device`; no enrollment route; login on cold start) — the known RED, now located | `QA-29` (update), `QA-23` (update), `M4-S-142`/`S-143` |
| The attendance permission grid contradicts the role names: the site supervisor cannot adjust an existing cell from T-1; «مدخلة بيانات» enters nothing; HR cannot open T-1 | `QA-154`, `M4-S-193` |
| A rerun's pair-only itemisation is skipped (`runNo: 1`) and invisible to the report; manual + machine pairs on one key sum; re-attribution deferred; a contract-less punch is an empty-candidate ambiguity | `QA-139`, `QA-147`, `QA-144`, `QA-145` |

### 10.2a Drift during this phase

HEAD stayed at `9182f11` throughout (13 commits past the baseline). `git diff 8010a27 9182f11 --stat` over every attendance path shows **two files, neither an attendance rule** (`api/test/authz/matrix.ts` +11/−1 — `payroll.override.read`, PD-425; `api/test/gates/p3/seed-idempotent.spec.ts` +9/−3 — `seedAll({walk:false})`, P5-T30a). M4's pointers hold at HEAD; the baseline of record stays `8010a27`. The working tree carried the concurrent payroll session's uncommitted changes (`all-or-prorate.ts`, `pay_model.ts`, `api/test/corpus/*`, `tools/corpus/units/*.py`, new `gates/p5` specs, `STATUS.md`/`DECISIONS.md`) — **none under an attendance path**; M4 read the committed baseline only. The phase-5 gate closing AMBER (`722db90`) remains the re-freeze trigger for M6/M7.

### 10.3 Lessons for the next module

- **Read the spec that makes a control green for HOW it reaches the control.** Three of this module's sharpest findings were visible only there: `c5` seeds `payable_seconds` directly (its header admits rounding would erase its alerts — `QA-137`); `filo-verification-unit` calls the repairer, never the upload (`QA-138`); `inv-09` cannot assert `groups_with_alerts` because the builder hard-codes `alerts: []` (`QA-71`). M5's «negative control built by INSERT» lesson generalises: every «existing coverage» cell should say whether the spec reaches the production path.
- **A caller-chosen discriminator is a hole wherever a rule branches on it.** `kind: correction` skips the ceiling; the paste path derives the kind per cell and the `PUT` path trusts the body (`QA-134`). Grep every `if (input.kind === …)` guard in a money path for who chooses the kind.
- **`grep` for the consumer of every configurable value before writing a rule about it.** `per_month_total` and `first_day_back_allowance_enabled` are parameters with schemas, seeds, DD notes and no reader (`QA-135`, `QA-136`); M1's «fifteen matrix codes declared by no route» is the same class at the permission layer.
- **The verification unit is the T1 oracle for what it measured, not for what it happens to code.** `build_shifts`'s newest-pending fallback (`QA-132`) is an implementation choice the unit's own report never states as a rule; where a unit's code and the spec's pseudocode disagree, both pointers go to the owner, never a silent pick.
- **The audited corpus ledger and the requirements document can disagree for a month without anyone noticing** (`QA-152`: 49/172 vs 48/148) — every T2 number that a T1 unit superseded needs a documentation-debt row, not a footnote.
- **A domain with fourteen screens needs the screen predictions BEFORE the pixel walk**: `alerts: []`, `basic: null`, `deriveDayKind`'s precedence and the missing `GET /attendance/{id}` were all payload facts a browser walk would have attributed to «not loaded yet».

### 10.4 Recommended next step

**M2 Org & identity** (`§6` step 7). M4 handed M2 the identifier lifecycle it could only state (`M4-S-219`: badge ↔ person mapping, scopes, validity windows, merge redirects, `device_work_code`) and three customer questions the resolution rules cannot answer without M2's inventory (the 24 missing BioTime ids, `TEJ` vs `TB`, the six FILO departments — `QA-11`, `QA-133`). Nothing M4 found makes M6/M7 runnable before the re-freeze: the phase-5 gate is AMBER at `722db90` and M5's `QA-121` (payroll prices stored rows) plus M4's `QA-135` (`per_month_total` inert) and `QA-137` (the rounding hole under the alerts) are the first three things M6 must re-read at the new baseline. MX (the pilot end-to-end on Phosphate — the only machine-backed site) follows M6/M7, and M4's §R now gives it the ladder-tiered oracles it needs punch by punch.

## 11. Phase 6 — M2 Org & identity (18 Sep 2026)

### 11.1 What was done

Baseline unchanged (`QA-BASELINE-1` = `8010a27`). **One session, no relay lanes** (as M5 and M4): the orchestrator (Opus 5) read every D1/D2 source itself — requirements §3.1/§3.2/§4.1/§4.8/§4.10/§5 (BR-9c/9d/16/21/23)/§6/§7/§8/§10 A+L, PRD §3.2.1/§3.2.2/§3.3 (INV-4/8/10/18/20 + the v1.1 corrections)/§3.4/§3.5/§5.1/§5.4.4–5/§5.5.6/§5.7.5–6/§5.11/§6.1/§6.2, v3 أولاً, the third meeting's §2.4/§3.1/§5.3/§5.4, the fourth meeting's multi-company decision, the phase-1 README/spec/gate (incl. §6's walk record)/tasks in full, 26 phase-1 PDs in full plus the later identity-touching PDs (62, 67, 68, 133, 372, 375, 378, 391, 396, 400), STATUS's phase-1 evidence, P3-FIX-10, T27's debt paragraph and carried-forward 1–17, the shutdown unit's §[5]–§[7], the Cementra-main «أخطر», `07/README.md`, the two fingerprint units' customer questions, X7 §4.2/§4.4/§5.2 — then read the code DIRECTLY (the resolver, the person service and the identifier service in full; the contract service's four verbs and the repository's insert/close; the merge service and the mover registry; the mobilization preview; the sighting map; the disbursement validator; the org services' refusals; the EOS service's inputs; the THREE consumers of `employment_contract.status` outside identity; the envelope filter; migrations 0101–0110; every controller's decorators; the whole module grid and field grid extracted by script to `scratchpad/m2-grid.tsv`; the screen rows; the witness/persons/sightings seeds; the page headers), extracted the 353 phase-1/A/inv-08/EOS test titles, and wrote the four files. Nothing was run; no workbook opened; 70 file:line pointers spot-checked against the baseline worktree (51 exact on the first pass; 19 corrected, none changing a claim).

| Output | Content |
|---|---|
| `RULES.md` | 121 rules in 19 sections (A org & commercial · B persons · C identifier chains · D resolution · E contracts · F merge · G onboarding/mobilization · H disbursement/documents · I the sighting queue · J cohort source · K EOS inputs · L financial account · M screens · N schema · O API/permissions/tenancy · P corpus oracles · Q handovers · R defect classes · S perf/ops/the dead set); 16 `QA-155`…`QA-170` minted directly; a 15-row predicted-failing table |
| `SCENARIOS.md` | 220 scenarios (`M2-S-001`…`M2-S-220`), twelve fields each; oracle tiers tallied: 61 T1 (13 unit ledgers, 4 the Cementra «أخطر», 4 the fingerprint units' questions, 36 workbook facts via X5/X7, 3 fixture literals, 1 T1-negative), 14 measured, 4 meeting-derived, 22 build-authored, 2 design, 117 spec-derived; 34 carry a *Predicted at baseline* line (30 the module's own, 4 sharpening existing records) |
| `SELF-REVIEW.md` | eight mechanical checks (0 orphans, 0 dangling, 220/220 complete, ids ascending without gap, 0 blended Expected/Predicted, 0 dangling scenario refs, 0 missing M1/M3/M4/M5 cross-refs, 0 missing T1 oracles); source-by-source coverage with statements re-verified at their lines; three repairs; thirteen evidence gaps; the handover table (thirteen rows) |
| `OPEN-QUESTIONS.md` §L | 16 new + 8 updates |

### 11.2 Findings the owner should see before the next module

| Finding | Pointer |
|---|---|
| **`employment_contract.status = 'ended'` is written the moment an amend or a close runs, and payroll's `readContracts`, attribution step 3 and the EOS last-wage read all filter `status = 'active'` beside the date** — the identity repository's own comment forbids exactly this. عتويل's superseded May pair (the seeded A2 witness) prices NOTHING in a May re-run; every A8 predecessor vanishes from its months; a future-dated close removes the man from THIS month's run today; a late import attributes to an empty candidate list; E-10 404s for a man whose contract was closed first. AD-2 does not survive one amendment. Run `M2-S-066` first; no payroll or corpus spec seeds a superseded contract, so nothing green contradicts it | `QA-155`, `M2-S-066`/`S-067`/`S-079`/`S-145` |
| **A real unknown badge cannot be mapped to a person through the application**: the E-4/A-15 sighting queue has no production writer (the seed's five rows are all it will ever hold), T-7's «ربط بطاقة» resolution writes no identifier, and no screen calls `POST /persons/{id}/identifiers` — `curl` + a rerun is the only path. Joint with M4 | `QA-156`, `M2-S-130`/`S-131`/`S-132`/`S-048` |
| **E-6 returns literals after phase 5**: `advances/ledger/leave` empty, `suspense {balance '0.0000', held false}` for every person; nothing in the phase-5 record names the screen — a payroll accountant sees zero for a man who owes 666.67 | `QA-17` (update), `M2-S-149` |
| **`person.ss_enrolled_from` has no writer but the walk seed**; an enrolled person with a NULL date is «enrolled the whole span» at share 0 ⇒ **EOS = 0 for every SS-enrolled employee the app creates** | `QA-157`, `M2-S-144` |
| **Every INSERT of the org and identity modules lands in the default legal entity and no org read is scoped** — an entity-2 session reads and edits entity-1's clients, sites, departments, price lists and contracts; harmless only under the fourth meeting's «separate databases» (`QA-34` unreconciled) | `QA-159`, `M2-S-083`/`S-119`/`S-187` |
| **The person lifecycle stops at `probation`** (no route writes `active`/`suspended`); archive needs no reason, is not sensitive, closes no contract or identifier — the archived man's badge still resolves and his contracts still price | `QA-158`, `M2-S-025`/`S-026` |
| A live-duplicate identifier is a raw 500 (spec: 409); no CHECK ties kind to scope (a scope-less badge is accepted and dead; a device-scoped BioTime id contradicts PD-133); the identifier routes check no person and no scope | `QA-160`, `M2-S-042`/`S-043`/`S-044`/`S-046` |
| The merge's `MergeConflict` catches 23P01 only: two primaries meeting on the survivor are a raw 500 on «the most dangerous write in the module» | `QA-161`, `M2-S-100` |
| The SS pot, enrolment flag and hire date are free edits on `PUT /persons/{id}` — no reason, no bounds, outside PD-396 | `QA-165`, `M2-S-027` |
| The audited shutdown unit calls DD-9's «effective day at the OLD rate» a systematic ERROR (+40.00); the PRD, A8, the gate and E-3 ship it as the default | `QA-07` (update), `M2-S-069`/`S-200` |
| Amend/close never check the closed accounting period (spec §2.2's deferred clause; phase 5 landed the periods); a department closes over live contracts silently; the gate walk records `422 PreviewStale` where the code throws 409; the job-number allocator is `MAX + 1` unlocked; the seeded world has ONE account able to create a person and it is not the administrator | `QA-162`, `QA-163`, `QA-164`, `QA-168`, `QA-166` |

### 11.2a Drift during this phase

HEAD `4d88e6f`, 21 commits past the baseline. `git diff 8010a27 4d88e6f --stat` over every org/identity path (`api/src/kernel/{org,lookups,identity}`, `money/payroll/eos`, `packages/contracts/src/{identity,org,lookups,onboarding}.ts` + `payroll/eos.ts`, migrations, `seed/p1`, `seed-data/{employees,core}.ts`, `gates/p1`, `cases/a`, `inv-08`, the A/E pages, `app/src/api/{identity,org,onboarding,lookups}.ts`, the phase-1 docs, `requirements.md`, `PRD.md`, `matrix.ts`, `screens.ts`) shows **two files, neither an org/identity rule**: `api/test/authz/matrix.ts` (+11/−1, `payroll.override.read`, PD-425) and `api/db/migrations/0519_payslip_line_leave_type.sql` (+56, P5-FIX-26). M2's pointers hold at HEAD; the baseline of record stays `8010a27`. **The event this file has been waiting for happened during the module**: the eight commits since M4 (`99dd23c`…`4d88e6f`) include `03e5905` (P5-T27-D: Σ(d) 0 on all twelve units) and `7ad1799` («docs: phase 5 GREEN — PD-427…PD-443, the phase-6 resume block»), then P3-T35…T38 (the OOXML BioTime reader PD-444, tablet enrolment PD-445, the cold-offline session PD-446, the paste dialog's BR-16 note) — i.e. three of M4's known RED items (`QA-23` items 2, 3 and 4) have been addressed in-tree AFTER the baseline, and the phase-5 gate is GREEN. The working tree at the close carried uncommitted changes to `AGENTS.md`, `CLAUDE.md`, `STATUS.md`, the phase-3 gate/tasks and eleven regenerated corpus reports — none under an org/identity path; M2 read the committed baseline only.

### 11.3 Lessons for the next module

- **A module's own law can be broken by its consumers.** `contract.repository.ts` states «liveness is the range, never the status» in its header and every read inside identity obeys it; the defect lives in three files in other modules that read the same column. A rule inventory that stops at the module boundary would have recorded the law and missed the break — for M6/M7, grep every consumer of every identity column (`status`, `is_primary`, `primary_contract_id`, `ss_registered_wage`, `hire_date`) before writing the rule about it.
- **A queue's WRITER is the rule, its screen is not.** E-4, A-15 and T-7 all render a badge-mapping action; only reading the importer showed that none of the three can receive a real badge or produce a real identifier. M4's «read the spec that makes a control green for HOW it reaches the control» generalises to «find the production writer of every table a screen lists».
- **A phase's «empty until phase N» stub needs a task row in phase N or it stays empty forever** (`QA-17`): E-6 was honest about its emptiness on 3 Sep and nothing in phase 5 owned filling it. Every «wired to a real endpoint that returns empty» deviation row should be re-read at the phase that was to fill it.
- **A walk record is a build document, not an oracle**: gate §6 item 6's `422` against the code's `409` (`QA-164`) is the same class as M4's gate numbers — a drift detector, and here a plain error. Quote a walk's status codes as «measured», never as expected.
- **Read the seed's witness builders for what they DON'T exercise**: the A2 witness carries superseded rows and no payroll test ever runs them; the fixture that would have caught `QA-155` exists (`withSuccessor`) and is called by identity's specs only.

### 11.4 Recommended next step

**Re-freeze the baseline (`QA-BASELINE-2`), then M6/M7 Payroll** (`§6` step 8). The trigger `qa/BASELINE.md` names — the phase-5 gate closing — fired during this module (`7ad1799`, GREEN, Σ(d) 0 on all twelve units), so the pre-condition M6/M7 waited on through four modules is met, and the same re-freeze picks up the three M4 RED items addressed in-tree since (`QA-23` items 2, 3 and 4 — the OOXML parser, tablet enrolment and the paste note, PD-444…PD-446). M6/M7 open with the identity fact that changes money: `M2-S-066` (`QA-155` — a superseded contract prices nothing), then `M5-S-089`/`M5-S-132` (`QA-121` — payroll prices stored rows), `M4-S-067`/`M4-S-218` (`QA-135` — `per_month_total` inert), `M4-S-097` (`QA-137` — the rounding hole under the alerts), `M2-S-149` (`QA-17` — E-6's literals) and `M2-S-144`/`S-145` (`QA-157`/`QA-155` — EOS's inputs). Nothing M2 found makes another pre-payroll module a prerequisite: M8–M11 wait on phases 6–8, and MX (the Phosphate pilot end to end) follows M6/M7 as before. The re-freeze must re-read `QA-155`'s three consumers, `QA-156`'s importer join and `QA-17`'s controller at the new commit before any M2 scenario is run — they are the pointers most likely to have moved.
