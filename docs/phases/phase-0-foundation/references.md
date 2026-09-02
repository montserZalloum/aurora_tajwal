# Phase 0 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 117–175 | §2.1–2.2 architectural drivers, system context | the AD-n drivers the platform must satisfy (AD-2 recomputation, AD-3 evidence, AD-5 no floats, AD-7 transactional integrity) |
| 175–231 | §2.3 module map | folder layout, dependency law, kernel modules |
| 231–255 | §2.4 technology stack | DD-1 text; the .NET alternative; "decide once, in Phase 0" |
| 255–287 | §2.5 deployment topology | environments; the pull scheduler shape (phase 3) |
| 297–318 | §3.2.1 `legal_entity` | the reserved company dimension |
| 788–870 | §3.2.8 rules & governance tables | `rule_set` `rule` `rule_template` `tag` `resolution_trace` `override` `reason_code` `audit_event` (+ approval tables, which are phase 6) |
| 870–920 | §3.2.9 IAM tables | `user_account` … `external_user_link` (the last two are phase 1) |
| 920–955 | §3.3 invariants | INV-5, INV-10, INV-11, INV-15 are this phase's; the whole table shapes the schema conventions |
| 955–969 | §3.4 temporal model | validity / decision / transaction time; `Asia/Amman` |
| 995–1193 | **§4 the rules engine** | the core deliverable: layers, scope chain, resolution, template catalog, guardrails, trace format, completeness check |
| 1963–1994 | §5.8 users, permissions, audit | roles, sensitive operations, override doctrine, error behaviours |
| 2055–2073 | §6.0 four decisions | device classes, day axis, Arabic typography — unchanged by wiring |
| 2073–2098 | §6.1 admin screens | rows A-9…A-12, A-16 |
| 2220–2254 | §7.1 scale and performance | the trace-retrieval budget; sizing for partitions |
| 2282–2293 | §7.3 security and permissions | realms, field visibility, scopes, segregation of duties, audited reads, the authorisation matrix suite |
| 2293–2313 | §7.4 audit, retention, partitioning | append-only grants; partitioning **is P0 schema work** |
| 2354–2362 | §8.1 invariant suite | how invariant tests are written |
| 2436–2452 | §8.5 performance, security, access | threat model in P0; accessibility token audit; authorisation matrix generated from the matrix |
| 2452–2528 | §9 delivery plan | the P0 row and gate |
| 2569–2592 | §11.2 decisions | DD-1, DD-2, DD-13 |
| 2613–2686 | §12.1 API sketch | endpoint nouns; the two API-level laws |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 263–267 | §4.9 users, permissions, audit | the prose requirements behind the IAM kernel |
| 289–336 | §5 business rules BR-1…BR-25 | BR-13 (truncation), BR-16 (override doctrine) bite here |
| 354–373 | §7 validation rules | the 14 rules the invariants come from |
| 390–419 | §9.1 per-site parameters (observed value sets) | the values that seed the four site profiles |
| 419–423 | §9.2 per-employee overrides | why person-scope rules exist |
| 427–458 | §9.4 rule-engine architecture (decided) | the mandate and the four guardrails |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 40–62, 165–191 | A-9…A-12, A-16 rows; build order |
| `design-guidelines.md` §8 (line 107) | the frontend stack law |
| `app/AGENTS.md` | the prototype's build contract — rewrite for the wiring era, keep the design law |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Section | What | Where it lands |
|---|---|---|
| §1.1 | hosting closed | ops deliverables, PD-2 |
| §1.4 | rules engine, profiles, completeness report approved as-is | scope confirmation |
| §2.4 | companies deferred, dimension reserved | `legal_entity_id` on scoped tables |
| §4.2 | person include/exclude in the editor | targeting grammar |
| §4.3 | fix links from the completeness report | report row → `fix_link` |
| §5.2 | override vs exceptions ledger | two entities |
| §5.3 | completeness sees person scope | `CohortSource` + gate test |
| §5.4 | tags on contracts | `tag.applies_to` |
| §5.5 | server capacity | capacity note, backups, partitions |

## Prototype code to reuse or move

| Path | Use |
|---|---|
| `app/src/data/*.ts`, `app/src/lib/utils.ts` (`seeded`, `pick`) | becomes `packages/seed-data` (PD-7); the seed loaders read it |
| `app/src/pages/admin/A09RuleSets.tsx` … `A12Completeness.tsx`, `A16Tags.tsx` | the screens to wire; keep their layout, replace their data |
| `app/src/nav/screens.ts` | add `permission` per screen; the sidebar filters on it |
| `app/src/shell/*` | wrap in the auth boundary; status bar shows the session user |
| `app/src/ui/Trace.tsx` | the "Why this number" component already renders a `TraceStep[]`; the API's trace shape must feed it |

## Analysis (evidence)

| Path | Use |
|---|---|
| `analysis/verification-analysis.md` | the ~200-override ledger — the reason the override/ledger entities exist |
| `analysis/docs-analysis.md` | the acceptance-case bank inventory |
