# M1 — self-review against every mapped source

Method: every source `qa/SOURCE-MAP.md` lists under **D0** and **DX** was re-opened at `8010a27` and each of its statements about this module was traced to a rule (`RULES.md`) and to at least one scenario (`SCENARIOS.md`). Mechanical check: 115 rules, every one attached to ≥ 1 scenario (script over the `**Rules**:` lines; 0 orphans after the pass that added A2, C5, D8, D10, F5, M5, O7, P3, R1, R3 to existing scenarios).

## 1. Coverage by source

| Source (SOURCE-MAP D0/DX row) | Statements about M1 | Rules | Scenarios | Status |
|---|---|---|---|---|
| req §4.9 L263–265 | eight roles, scopes, field visibility, delegated admin, sensitive ops audited (user, reason, time) | H3, J4, L1, M1 | S-071, S-093, S-110, S-120 | covered; **the role grid itself has no customer source** (QA-90) |
| req §9.3 L423–425 | new entities without code change; scope-chain resolution; every resolution auditable; config decisions loggable | B1–B5, F1, A6 | S-010, S-050, S-006 | covered; "configuration decision itself loggable" = the activation audit (S-031) |
| req §9.4 L427–454 | three layers, tags, four guardrails, why-this-number, **compliance-flavoured parameters** | A1–A7, B2, C1, D2, D4, D6, G1, F1, **C6** | S-001…S-006, S-011, S-020, S-030, S-031, S-033, S-043, S-050, **S-024** | covered; C6 is **unimplemented** (QA-101) |
| req §7 rules 4, 6 | zero-vs-blank (motivation for INV-11), totals integrity | E2, O3 | S-040, S-142 | covered (rule 4's mechanism is INV-7, M4) |
| req §11 L622–632 | TRUNC(net,2) ×7; 248-completion ×2; ~200 override cells; scripts are evidence extractors | N3, F2, H6 | S-131, S-050, S-074 | covered — the only T1 oracles in M1 |
| PRD §3.2.8 L788–868 | rule_set/rule/template/tag/trace/override/reason_code/audit shapes; template versioning; six added kinds | C2, C3, D1, F1, H1, H6, H8 | S-020, S-021, S-070, S-074, S-076 | covered |
| PRD §3.2.9 L870–918 | realms, roles, permission, dated grants, data scopes, field visibility, delegation, external lifecycle | J1, J2, K1, L1, M1–M6 | S-090, S-091, S-100, S-110, S-120–S-124 | covered; M3 "both sides" **unreachable over HTTP** (QA-93) |
| PRD §3.3 INV-5/6/9/10/11/15/16 (+ INV-2 grep) | primitives, truncation, totals, no delete, completeness, immutability, denominators | N1–N3, O3, P1, E1–E4, D2, E3, O7 | S-130–S-132, S-142, S-150, S-040, S-030, S-042 | covered; INV-16 has T1 support (GAS/JPMC) |
| PRD §3.4 L955–967 | three time kinds, AD-2, Asia/Amman | N5, D10, B1 | S-134, S-013 | covered; DST assumption unstated (QA-94) |
| PRD §4.1–§4.6 L995–1189 | layers, scope chain, tie halt, template catalog, guardrails, trace example, completeness | A*, B*, C*, D*, E*, F* | sections A–F | covered; template *values* → M3–M7 |
| PRD §5.8 L1976–2004 | roles, sensitive ops, external lifecycle, override doctrine, error/exception table | H3, H6, M1–M4 | S-071, S-074, S-120–S-123 | covered; hold-release not sensitive (QA-85); "Broken references fail loudly / silent-zero impossible" → B3/E2 (S-012, S-040) |
| PRD §6.0 L2068–2084 | device classes, DS-54/56 conflict, LTR day axis, Arabic exemption | Q3, Q4 | S-135, S-163 | covered at shell level; day axis asserted on M3/M4 screens |
| PRD §7.1 | trace < 200 ms; concurrency figures | R1, R3 | S-051, S-046 | covered (perf runs outside `pnpm gate`) |
| PRD §7.2 | offline — **M4** | — | — | out of scope by design |
| PRD §7.3 L2295–2304 | realms, field visibility, scopes, SoD (four named), secrets, audited reads, tested matrix, threat model, pen test | J1, L1, K1, J5, P6, H4, J4 | S-090, S-110, S-100, S-094, S-085, S-072, S-093 | covered; pen test is a pre-P9 event, not a scenario |
| PRD §7.4 L2306–2324 | no hard delete, append-only audit, original device data immutable (M4), retention deferred, snapshots, partitioning | P1, H1, P2 | S-150, S-070, S-151 | covered; **partition job unscheduled** (QA-92) |
| PRD §7.5 | RTL, LTR numerics, fonts, colours, DS-58/59, digits, bidi exports (M10) | Q2, Q3, N6 | S-135, S-162 | covered (shell subset) |
| PRD §7.6 | availability, RPO/RTO, restore drill | P5 | S-153 | covered; RPO **not achievable** as specified (threat model §8, QA-49/58) |
| PRD §7.7 | business metrics, trace_id logs, device silence (M4) | F5, O4 | S-140 | **metrics endpoint not covered** — `metrics.controller.ts` does not ship (PD-217); recorded as a gap below |
| PRD §8.1, §8.5 | invariant suite attempts the violation; matrix generated from data; accessibility per phase; DR measured | P1, J4, Q5, P5 | S-150, S-093, S-163, S-153 | covered |
| `docs/ops/threat-model.md` | §4 realm, §6 sessions/secret/cookies, §7 secrets, §8 RPO, §9 audit volume, §10 rate limiting, §11 residency | J1, I3–I5, P6, P5, H4, I2 | S-090, S-080, S-085, S-153, S-072, S-082 | covered; the document is **stale** on §6.1/§6.2 (QA-88); §10 and §11 are accepted/legal items, no scenario |
| `docs/ops/a11y-tokens.md` | failing tokens | Q5 | S-163 | covered; **open** (QA-96) |
| `docs/ops/capacity.md` | sizing; per-request vs per-row read audit | H4 | S-072 variant | covered as a note; capacity itself is an OPS review, not a test |
| Third meeting §1.1, §2.4, §4.2, §4.3, §5.1–§5.5 | hosting, company dimension, person include/exclude, fix links, OT gate date (M4), override/ledger split, completeness blind spot, tags on contract, capacity | K4, A3, E2, H6, E5, A6, P5 | S-103, S-003, S-040, S-074, S-041, S-006, S-153 | covered |
| Phase-0 README/spec/gate | everything in sections A–Q; gate §2 rows; gate §3 manual items 1–9; §4 perf | all | all | covered: gate §3 items 1→S-096/S-160, 2→S-036, 3→S-162, 4→S-045, 5→S-036, 6→S-061, 7→S-006, 8→S-160, 9→S-153 |
| Phase-1 spec §1.5, §2.5, §2.7, §4, §6; gate §2/§3a/§5 | IAM completion, external lifecycle, audited reads, scoping, A-13/A-18, seeded users/roles | I7, I8, J2, J7, K1, K5, L3, L4, M1–M6, **J4 (seed)** | S-086, S-091, S-095, S-100, S-104, S-110, S-111, S-120–S-124, **S-097** | covered; seeds contradict the spec (QA-99); spec sentence vs matrix (QA-91) |
| CONVENTIONS §1–§8 | layout/dependency law, stack, DB rules, API rules, testing rules, frontend wiring, scripts | **P7**, P1–P3, N4, N5, O1–O5, K3 | **S-154**, S-150, S-133, S-134, S-140–S-143, S-102 | covered; dependency law tested on one edge (QA-102) |
| DECISIONS PD-1…9, 22–32, 33–57, 97, 190, 233, 241, 248, 310, 346, 351, 358, 362, 373, 374, 414 | as cited in RULES | — | — | covered where they touch M1; **PD-420+ missing from the record** (QA-79) |
| `app/AGENTS.md` DS-01…59, `design-guidelines.md` | full design law | Q2–Q5 (subset) | S-135, S-162, S-163 | **partially covered** — only the PRD-named rules; a DS-by-DS walk is a UI-phase deliverable |
| Screens A-9, A-10, A-11, A-12, A-13, A-16, A-18, Login, shell (`docs/screens.md` L49–58, `screens.ts`) | fields, states, permissions | J8, Q1, Q2 + per-screen scenarios | S-036, S-035, S-061, S-045, S-161, S-006, S-124, S-160, S-096 | covered at behaviour level; empty/loading/error/offline states per screen **not enumerated** (gap below) |
| Code: routes, guard, IAM, rules controllers, seeds, contracts | — | C5, D9, J3, O5, J4 | S-092, S-093, S-035, S-061, S-097 | used to **predict**, never to define expected results |
| Tests: `gates/p0/*`, `authz/*`, `invariants/*`, `gates/p1/*`, `gates/p4/dependency-law`, `app/test/*` | intent | RULES "Existing coverage" column | every scenario names the spec that already asserts its rule, or "—" | covered as intent; 4 rules have **no** automated coverage at all (C6, D9, O6, Q6); others are covered only manually (P5), by UI page tests (G3, M6), or **in-process rather than over HTTP** (O5 SSE, M2/M3/P2 jobs, M3 offboard) — those are where the predicted failures live |

## 2. Rules the sources state that this module cannot currently verify

| Rule | Why not | Recorded as |
|---|---|---|
| M1-R-C6 statutory marker + exceptions report | no marker exists; report is phase 8 | QA-101, S-024 (predicted fail) |
| M1-R-M2/M4 daily jobs, M1-R-P2 partition job | no pg-boss instance; only callable in tests | QA-92, S-121(c), S-123(c), S-151(c) |
| M1-R-M3 offboard by the client's admin over HTTP | realm law forbids the staff code | QA-93, S-122(b) |
| M1-R-D9 rule update/archive, profile clone/update, tag update, override reject | routes absent | QA-81, S-035, S-061, S-006(d), S-074 variant |
| M1-R-O5 SSE over HTTP | undeclared handler | QA-15, S-092 |
| M1-R-H1 audit attribution for LE-2 | `createAuditWriter()` defaults the entity | S-078 (known) |
| M1-R-P7 tree-wide dependency law | one edge tested | QA-102, S-154 |
| M1-R-P5 RPO ≤ 15 min | hardware cannot | QA-49/58 (discovery) |
| M1-R-J4 grid correctness *as business intent* | no customer sign-off | QA-90 — a UAT item, not a test |

## 3. Evidence gaps (what no source answers)

1. **Who may do what** — the entire 10 × 200 grid, the 10 × 9 field grid and the SoD splits beyond PRD §7.3's four are build-authored (QA-90). Every "permission" scenario proves conformance to `matrix.ts`, nothing more.
2. **Activation dating** — no source says whether an operator chooses `effective_from`, what a same-day double activation means, or what happens with an open payroll run (QA-83).
3. **Codes and verbs for eight refusals/events** (QA-80) — QA records them; `errors.ts`'s closed union is the place they belong.
4. **Session semantics on suspension by lapse** (QA-89), **lockout counter after expiry** (QA-97), **self-scope** (QA-98), **field_visibility per entity** (QA-100), **unknown-route code** (QA-95), **DST** (QA-94).
5. **Empty / loading / error / locked / offline states per admin screen** — PRD §6.0 requires each screen row to carry them; `docs/screens.md` rows for A-9…A-18 do not enumerate them. Scenarios assert only DS-59 locked and the login/401 path. A per-screen state table is owed by the UI phase.
6. **Object store** (`stored_object`, sha256, separate volume) — P0 spec §1.1 L24–27; M1 touches it only in S-153; documents/imports are M2/M4's. No M1 scenario asserts the ledger row or the volume separation (`TAJWAL_OBJECT_ROOT` on a different disk — an OPS check).
7. **Observability** (PRD §7.7 business metrics) — no metrics endpoint ships (PD-217); `trace_id` correlation is asserted (S-140); the rest is M4/M6.
8. **Rate limiting beyond login / WAF / TLS** — threat model §6.3, §10: accepted gaps with no owner decision recorded; TLS is an operator step that gates the `Secure` cookie (S-080 note).

## 4. Predicted-failing at the baseline (run first)

| Scenario | Prediction | Root pointer |
|---|---|---|
| S-035 | editing a rule in A-10 creates a duplicate → `ambiguous` | `rule-set.controller.ts` L150; `A10RuleEditor.tsx` L185–194 |
| S-061 | clone / update profile → 404 | `routes.tsv` |
| S-092 | `GET /api/events` → 403 for everyone | `sse.ts` L32–34; guard L92–101 |
| S-097 | U-152 auditor = `super_admin`; no `internal_auditor`/`data_entry` account | `db/seed/accounts.ts` L18–27 |
| S-122(b) | client admin offboard → 403 | realm law + `iam.external.offboard` |
| S-121(c), S-123(c), S-151(c) | no job ever runs | `platform/jobs/*.schedule.ts` |
| S-078 | LE-2 audit rows stamped LE-1 | STATUS P4-T05 carried-forward |
| S-103(c) | `PUT /travel-matrix` scopes on the home entity | PD-248 |
| S-024 | no statutory marker | grep |
| S-154 | sibling/deep imports pass the gate | `package.json` |
| S-164 | «بيانات تجريبية» still shown | `Home.tsx` |

## 5. What this module deliberately did not do

- Did not read migrations 0001–0009, `ops/*.sh`, `tools/lint-money.ts` line by line — the rules are taken from the specs that mandate them; the scenarios will discover the exact SQLSTATEs and flags (recorded, not asserted — QA-80's rule).
- Did not verify the four profiles' *values* against req §9.1 (M3–M7).
- Did not write any test code or touch product code.
