# M1 — Platform & access (D0 + DX)

| | |
|---|---|
| **Baseline** | `QA-BASELINE-1` = `8010a27` (`qa/BASELINE.md`) |
| **Why first** | `qa/STATE.md` §6 step 3: everything else resolves through the rules engine, the guard and the primitives; cheapest to falsify |
| **Scope** | Rules engine (targeting, resolution, templates, versions/activation, completeness, trace, site profiles) · audit spine / override / ledger · IAM (auth, sessions, authorisation matrix, realms, dated grants, data scopes, field visibility, external lifecycle, delegations) · money/hours/time primitives · API conventions (envelope, idempotency, row counts, SSE) · schema invariants (INV-5/6/10/15, partitions, grants) · shell/login/design law subset |
| **Not in scope** | The *values* inside the four profiles and every pay/attendance/billing rule (M3–M9); portal behaviour (M8); report content (M10) |
| **Files** | `RULES.md` — 115 rules with evidence tier, enforcement point, existing coverage · `SCENARIOS.md` — 92 scenarios, 12 fields each · `SELF-REVIEW.md` — source-by-source coverage, gaps, the predicted-failing list |
| **Open items raised** | `qa/OPEN-QUESTIONS.md` §H: QA-79 … QA-102 |

## Sources studied for this module (at the baseline commit)

| Family | Read in full | Read in part / grep-verified |
|---|---|---|
| Requirements | §4.9, §7, §9.2–§9.4, §11 | §3.2 glossary (terms only), §9.1 (values → M3–M7) |
| PRD | §3.2.8, §3.2.9, §3.3, §3.4, §4 (all), §5.8, §6.0, §7 (all), §8.1, §8.5 | §2.3 module map (via CONVENTIONS §1) |
| Meetings | Third meeting §1.1, §2.4, §4.2, §4.3, §5.1–§5.5 | fourth meeting (via discovery L5) |
| Build record | phase-0 README/spec/gate; phase-1 spec §1.5, §2.5, §2.7, §4, §6, gate §2/§3a/§5; CONVENTIONS (all); DECISIONS DD-1…18, PD-1…57, PD-97, PD-190, PD-233, PD-241, PD-248, PD-310, PD-346, PD-351, PD-358, PD-362, PD-373, PD-374, PD-411, PD-414; STATUS phase-4 close-out and carried-forward notes | other PDs by keyword sweep |
| Ops | `threat-model.md` (all), `a11y-tokens.md` §7, `capacity.md` §3 | `.env.example` |
| Evidence | `verification-scripts/05/README.md` §ما ثبت; `analysis/verification-analysis.md` TRUNC lines | — (no workbook expresses this module) |
| Code (surface only) | `api/test/authz/matrix.ts` (roles, 200 codes, 24 sensitive, 9 fields, grid); `permission.guard.ts`; `session.guard.ts`; `sse.ts`; `kernel/iam/index.ts` (login, lockout, `can()`), `auth.controller.ts`; `kernel/rules/rule-set.controller.ts`, `activation.service.ts` (effective_from), `rule-set.service.ts` (`saveRule`); `idempotency.interceptor.ts`; `platform/jobs/*.schedule.ts`; `contracts/errors.ts`, `money.ts`; `app/src/nav/screens.ts`; `A10RuleEditor.tsx` (save path); `db/seed/accounts.ts`, `p1/users.ts`, `access-control.ts`; `packages/seed-data` USERS; **every HTTP route enumerated** (`scratchpad/routes.tsv`, 309 routes) | migrations (grants/partitions taken from the spec), `platform/time.ts` (Intl-based, verified), `object-store`, `ops/*.sh`, `tools/lint-money.ts` |
| Existing tests (as intent, not proof) | `gates/p0/*` (25), `authz/*` (3), `invariants/inv-05,06,10,11,15`, `gates/p1/external-lifecycle`, `scoped-external-rep`, `audited-reads`, `gates/p4/api-run` (SSE in-process), `dependency-law`; `app/test/{auth-boundary, a09–a18}` | — |

## How to use this module

1. Run the **predicted-failing** scenarios first (`SCENARIOS.md` index): each is a hypothesis grounded in a specific file:line — confirm or refute, then file.
2. Then the **T1/T2-backed** scenarios (S-131 truncation, S-050 golden, S-142 row counts, S-042 denominator, S-074 override doctrine, S-097 seeded roles).
3. Then the grid (S-093, S-110) — knowing the grid is build-authored (QA-90): a mismatch is a finding against the *matrix*, a match is not a proof of business correctness.
4. Log every code/verb the sources never named (QA-80) as a fact, never as a pass.
