# Phase 0 — exit gate

## 1. PRD §9 gate, verbatim

> `INV-5`, `INV-10`, `INV-15` green. **And the rules engine is exercised for real, not trivially** *(v1.1 — v1.0's gate was "a trivial rule resolves and emits a trace", for the module every later phase inherits)*: a rule set with **overlapping targeting across ≥3 scope levels including a person-scope rule** resolves deterministically; a deliberate tie **halts** with both rules named (§4.2); the **completeness check rejects a seeded gap and a seeded ambiguity** with the cohort named (`INV-11`); a **dry run reports a per-employee money difference**; a template version change leaves an activated snapshot resolving unchanged

## 2. Automated — `pnpm gate:phase 0` (plus `pnpm gate` green)

| Test file | Proves |
|---|---|
| `api/test/invariants/inv-05.spec.ts` | `lint:money` fails on each bad fixture (bare `+` on Money, `toFixed`, `Math.round`, `Number(money)`, `float` in a migration, `target_hours` column) and passes on the ok fixtures; `Money` has no `toNumber`; a NUMERIC column read comes back as a string |
| `api/test/invariants/inv-10.spec.ts` | `DELETE` as the application role on every business table raises `insufficient_privilege`; `UPDATE` on `audit_event`, `exception_ledger_entry`, `resolution_trace` likewise |
| `api/test/invariants/inv-15.spec.ts` | `UPDATE rule` / `UPDATE rule_set` on an active set raises; `fork()` produces a draft that accepts edits; the active set's rules are byte-identical after the fork is edited |
| `api/test/gates/p0/resolution-three-scopes.spec.ts` | rules at system, site (JPMC), department (الصيانة المركزية) and **person** (one seed person) for `ph_multiplier`; the person wins for that person, the department wins for their colleagues, the site wins elsewhere, system everywhere else; the same input resolves identically 100 times; the trace names the winning scope |
| `api/test/gates/p0/tie-halts.spec.ts` | two site-level rules, same priority, both matching → `AmbiguousRuleResolution` with **both rule ids** and the subject; no `rule_id` fallback; API returns 409 with `details.rules = [a, b]` |
| `api/test/gates/p0/completeness-gap-and-ambiguity.spec.ts` | a seeded gap (a cohort with no `rounding` rule) and a seeded ambiguity (the tie above) are both reported with `code`, `kind`, the **cohort vector**, the rule ids and a `fix_link`; `activate()` is blocked with 409 `CompletenessErrors` |
| `api/test/gates/p0/completeness-person-scope.spec.ts` | a person-scope rule that beats a site rule is visible to the check: removing the site rule's default parameter is reported **for that person's cohort only** (third meeting §5.3) |
| `api/test/gates/p0/completeness-denominator.spec.ts` | `premium_denominator > basic_denominator` → error; flat OT 1.00 below basic 1.75 → warning requiring acknowledgement, activation allowed after acknowledgement (INV-16 as narrowed in PRD §3.3) |
| `api/test/gates/p0/dry-run-money-difference.spec.ts` | draft = active + one changed `pay_model.monthly` parameter (a fixture salary override for one person) → the report lists that person with `before`, `after`, `delta` as Money strings and everyone else with `delta = "0.0000"`; the report's `total_row_count` equals the population |
| `api/test/gates/p0/monthly-golden-576-9230.spec.ts` | spec §2.6 numbers exactly: line `576.9230`, net `576.92`, perfect attendance `600.0000`; trace steps match the PRD §4.5 example in kind order, `from` strings and `formula.expr`; `truncate` is called at exactly the allowed call sites |
| `api/test/gates/p0/template-version-snapshot.spec.ts` | register `pay_model.monthly` v2 (adds an optional parameter); the active set still points at v1 and resolves the golden case unchanged; a new draft may adopt v2; deleting v1 is rejected while any non-draft set references it |
| `api/test/gates/p0/activation-guardrails.spec.ts` | activate without a dry-run report → 409 `DryRunRequired`; with a stale `version_hash` → 409; `activated_by = created_by` with a second staff account present → 409 `AuthorActivatorSame`; success supersedes the previous active set in one transaction |
| `api/test/gates/p0/audit-spine.spec.ts` | a rule save writes `audit_event` with `before`/`after`, actor, role, realm, request id; a sensitive action without `reason` → 422; a read of `user_account` by a non-owner writes `action = 'read'` |
| `api/test/gates/p0/override-ledger.spec.ts` | `proposed → approved → applied` writes one `exception_ledger_entry`; `void` writes the reversal; the ledger rejects `UPDATE`; `applied` without `approved` is impossible |
| `api/test/gates/p0/auth.spec.ts` | login/logout/me; wrong password rate-limited; an `external` realm session cannot satisfy a staff permission even with a staff role row inserted directly |
| `api/test/gates/p0/scope-context.spec.ts` | a repository call without `ScopeContext` throws; a scoped query on `rule_set` filters by `legal_entity` |
| `api/test/gates/p0/field-visibility.spec.ts` | `masked` → `"•••"` with metadata; `hidden` → key absent; the UI has no code path that can un-mask (string search in `app/src` for the masked fields' raw keys in render paths) |
| `api/test/authz/matrix*.spec.ts` | every P0 `(role, permission)` and `(role, entity, field)` row asserted allow/deny — generated from `matrix.ts`, so a row added to the table without a matching seed fails |
| `api/test/gates/p0/idempotency.spec.ts` | same key + same body → same response, one side effect; same key + different body → 422 |
| `api/test/gates/p0/pagination-row-count.spec.ts` | every list endpoint returns `total_row_count` computed over the full set regardless of page |
| `api/test/gates/p0/partitions.spec.ts` | `audit_event` and `resolution_trace` are partitioned monthly, current ± 12 exist; the maintenance job creates the next month and is idempotent |
| `api/test/gates/p0/seed-idempotent.spec.ts` · `profiles-complete.spec.ts` | `pnpm db:seed` twice → identical row counts; each of the four profiles passes the completeness check with zero errors |
| `packages/contracts/test/money.spec.ts` | `Money`/`Hours` arithmetic, construction rules, `truncate(…, 4)` and `(…, 2)` never round (`0.99999 → 0.9999`, `-0.12345 → -0.1234`) |
| `app/test/*.spec.tsx` | client, auth boundary, and the five wired pages against msw with OpenAPI examples |

## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. Login as the seeded payroll accountant; the sidebar shows only permitted screens; the status bar shows the user and realm.
2. A-9: the system rule set v1 is active with a completeness report and a dry-run report attached; *fork* creates v2 draft; *activate* on v2 is disabled and says why.
3. A-10 on v2: add a `ph_multiplier` rule targeting site JPMC **and** excluding one person; save; the scope level shows `person`; try to save on v1 → locked («مقفل» badge, disabled fields, no error toast — DS-59).
4. A-12 on v2: run; the seeded gap fixture appears with its fix link; clicking it lands on A-10 with the rule and parameter focused; acknowledge the flat-OT warning.
5. A-9: run dry run on v2 for 2026-05; the report arrives via SSE; the changed person shows a non-zero delta as a monospace, LTR, 4-dp string; the footer states the row count.
6. A-11: clone Phosphate → edit one parameter → the clone passes completeness; *apply to site* is disabled with the phase-1 hint.
7. A-16: create a tag with `applies_to = [contract]`; add a membership with a reason; it appears in the audit endpoint.
8. Log out; open a deep link → login screen; log in → lands on the deep link.
9. `ops/backup.sh` then `ops/restore.sh` into `tajwal_restore`; row counts match for every table.

## 4. Performance (PRD §7.1)

| Target | Dataset | Budget | How |
|---|---|---|---|
| Trace retrieval by id | 100k seeded `resolution_trace` rows across 12 partitions | < 200 ms | `api/test/perf/trace-retrieval.perf.ts` (`@perf`) |
| Completeness check | seed population (≈ 10³ cohorts) × all kinds | < 5 s | same file set |

## 5. Evidence to record in `STATUS.md`

Test counts per file group, the timing lines from §4, the restore row-count comparison, the commit hash of the gate run, and any `unconfirmed` parameter left in the seed.
