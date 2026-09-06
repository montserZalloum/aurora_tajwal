# `docs/reports/` — audit reports of the build, written for the next agent

This folder holds point-in-time audits of the Tajwal build: what has been done, whether it still matches `docs/PRD.md`, whether the code asserts the numbers the verification units established, and what is stale, open or dead. It exists so a new session does not have to re-derive the state of the project from 1,300 lines of `STATUS.md`, 164 plan decisions and 108 commits, and so that what one session found is not lost to the next.

## Start here
1. [`AGENT-BRIEFING.md`](AGENT-BRIEFING.md) — the cold-start briefing: precedence rules, traps, counts, stale documents, who is owed what. Kept current by every report. **If its «current as of» hash is behind `git log -1`, re-verify before citing.**
2. The latest state report (below) — the three answers, where the tree is, gate evidence, risks, next actions.
3. The per-lens evidence files only when you need the table or the finding behind a claim.

## Reports (newest first)

| Date | Tree | Report | Answers |
|---|---|---|---|
| 2026-09-05 | `4f7e0df` (launched at `b5bc6e5`) | [`2026-09-05-state-of-the-build.md`](2026-09-05-state-of-the-build.md) | What is done (phases 0–2 done, phase 3 at T03b 3/12 waves); still on the PRD? (yes in substance, no as a document); aligned with the verification units? (exact where consumed, 4 of 13 consumed, two seeded layers contradict the corpus) |
| | | [`2026-09-05-prd-alignment.md`](2026-09-05-prd-alignment.md) | R1 — PRD element → phase → evidence → status for phases 0–2; drift ledger; gate-wording corrections |
| | | [`2026-09-05-phase-3-state.md`](2026-09-05-phase-3-state.md) | R2 — phase-3 task table; the 62-file T03b checklist per file; document disagreements; blocked-on-customer register |
| | | [`2026-09-05-verification-traceability.md`](2026-09-05-verification-traceability.md) | R3 — number traceability unit → consumer → status; per-unit summary; site parameter matrix vs seeded profiles |
| | | [`2026-09-05-test-and-gate-evidence.md`](2026-09-05-test-and-gate-evidence.md) | R4 + the orchestrator's gate run — test inventory; INV-1…22 and case-bank coverage; gate.md rows with missing files; evidence reconciliation per commit |
| | | [`2026-09-05-decisions-and-open-items.md`](2026-09-05-decisions-and-open-items.md) | R5 — DD/PD classification; PDs that change PRD text; open-items register (blockers, carried-forward 1–48, unregistered); customer-owed deliverables; stale sections |
| | | [`2026-09-05-verified-findings.json`](2026-09-05-verified-findings.json) | every finding with verdict, correction and evidence, plus the critic's contradictions, gaps, risks, next actions and `for_future_agents`; grep-able |

## How a report is produced (so the next one is comparable)
The 5 Sep report used a Workflow of eleven agents in three phases, with the orchestrator running the only test runner:

- **Read** — five Opus 5 readers at max effort, one lens each, all read-only, each returning structured findings (`id`, claim, `path:line` evidence, category, severity, confidence), markdown tables, open questions and next steps. Lenses: R1 PRD alignment of the delivered phases; R2 the current phase's exact state; R3 verification-scripts traceability; R4 test suite and gate evidence; R5 decisions, PRD drift and open items.
- **Verify** — one Fable verifier per reader, pipelined (no barrier), briefed to *refute* every finding against the tree with its own commands, mark each `confirmed` / `corrected` (with the correct statement) / `refuted` / `unverifiable`, correct the tables, and list omissions.
- **Critique** — one Fable critic over all five verified bundles: cross-report contradictions (resolved with its own replays), areas no lens covered, ranked risks, the two verdicts, ordered next actions, and `for_future_agents`.
- **Orchestrator** — scouts the repo first (layout, `STATUS.md`, git log, the untracked files), runs the gate sequentially as the single permitted vitest (`db:migrate` → typecheck → lint → lint:money → contracts → api with `--reporter=json` → app), re-runs contaminated files in isolation, reverts any tree mutation a lane made, and writes this folder from the verified bundles.

Rules the agents were given, and which the next run should keep: read-only; no vitest, `db:seed`, `db:reset`, `reindex` or GitNexus analyze; every claim with `path:line` / hash / command; distinguish what `STATUS.md` claims from what the tree shows; run a verification unit only with the committed path form or `TAJWAL_NO_REPORT=1`, and `git status --porcelain verification-scripts` afterwards. Cost of the 5 Sep run: 11 agents, 750 tool calls, ~2.7M subagent tokens, 54 minutes, plus ~35 minutes of gate.

## How to write the next report
1. Date-prefix every file (`YYYY-MM-DD-<slug>.md`); keep the same lens names so tables can be diffed across reports; put the tree hash at launch and at close in the header, because the tree moves under a long audit.
2. Keep the verdict column. A finding without a verifier verdict is a claim, not a fact (`ORCHESTRATION.md` §2.4 says the same of a lane's report).
3. Regenerate `verified-findings.json` from the workflow journal (`journal.jsonl`, one `result` line per agent) rather than by hand.
4. Update `AGENT-BRIEFING.md`: its «current as of» line, the stale-document list, the counts, the traps (add new ones, drop cured ones with the commit that cured them), and «who is owed what». Add a row to the table above.
5. Do not change anything outside `docs/reports/` in the report commit, and do not commit while another session's wave files are untracked (see the briefing §3 on `git add -A`).
6. If the gate is run, run it alone, sequentially, with `--reporter=json`, and decompose the reds into «red by design» (each naming its owing task) and «contamination / flake» by an isolated re-run before calling anything a regression.
