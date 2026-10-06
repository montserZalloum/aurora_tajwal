# Phosphate Run-01 integration report — Lane INT

Date: 2026-10-06  
Branch: `issues/pf-integration`  
Worktree: `wt-pf-int`

## API suite and validation

The single detached full API run used a fresh `tajwal_test_pf_int2` clone of
`tajwal_test_tpl_head`. Its JSON is at
`/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-pf/int/full-2.json`, the
runner log is `full-2.log`, and `full-2.exit` is `1`. The terminal summary was 8,583 passed,
27 failed, 1 expected failure, 31 skipped, and 2 todo (8,644 tests; 741 passing files, 9
failing files, 1 skipped file).

Twenty failures are the known failures on base `a7bc9de1`, left unchanged as requested:

| Spec | Failures | Base classification |
|---|---:|---|
| `gates/p3/mismatch-three-way.spec.ts` | 7 | Pre-existing |
| `gates/p3/roster-mismatch-detector.spec.ts` | 1 | Pre-existing |
| `gates/p3/roster-mismatch-trigger.spec.ts` | 5 | Pre-existing |
| `gates/p3/roster-vs-actual.spec.ts` | 7 | Pre-existing |

These predominantly fail while seeding zero-length attendance records, which the current
segment constraint rejects. The other seven failures from that run were corrected and passed
focused reruns after the run:

| Failure from `full-2.json` | Classification and evidence after correction |
|---|---|
| J3: expected 24 zero-payable reduced days, found 20 | Fixture interaction, not a product regression. Four dates were default rest days and the readiness fixture accepted them as payable out-of-roster work. The J3 fixture now makes its 24 reduced days in-roster; the case passes. |
| Offline sheet-sign: 2 `classification_stale` failures | Product gap in offline sign: unlike online sign, it did not drain pending classification requests before readiness. Offline sign now validates the issued slice/department, drains the addressed department-day queue, then signs. The shared fixture also drains September roster work for empty-date cases; both formerly failing cases pass. |
| P4 historical seed witnesses: 2 hook failures/timeouts | Test-scope issue. The historical rows belong to P3 and the window audit belongs to P0. Those checks now seed through their owning phase; both pass. Other P4 cases still exercise the full dev seed. |
| P3 seed idempotency: 1 generated-ID mismatch | Test-scope issue. A P3 idempotency test called `seedAll({walk:false})`, which also ran later P5/P7 runtime writers that generate IDs in tables outside P3's derived seed. It now calls `seedThrough('p3')`; the entire P3 spec passes 13/13. |
| P6 approval-reset witness: 1 hook timeout | Test-scope issue. The assertion owns P6's reset and does not require P5/P6 runtime walks. Its two seeds now use `seedThrough('p6', {walk:false})`; it passes. |

Focused post-run results: P3 seed idempotency 13/13; the two offline sign cases 2/2; J3
reduced-day case 1/1; both P4 cases 2/2; and P6 reset case 1/1. The official full run was
not repeated, honoring the one-run instruction, so its recorded count remains red even though
all seven non-baseline failures now pass in focused runs. A post-correction full-suite green
count is not claimed.

The other three reported non-fixture concerns were classified as follows:

- `inv-18` and `a01-four-id-chains`: intended rule change under PD-686/687. A device-specific
  client badge overrides a site-wide BioTime identifier. The invariant and A01 cases now assert
  that precedence; the P1 gate still asserts that two same-tier live owners remain
  `ambiguous_badge`. All 7 INV-18 and 8 A01 tests passed in the official run.
- `p7/non-labor-lines`: deterministic test-fixture collision, not a flake or product regression.
  The fixture reused `NKND`, already owned by seeded lookup IDs `NKND1/NKND2`; the new row uses
  its own `NKNEW` namespace. All 3 cases passed in the official run.

Validation after the focused fixes:

- `pnpm -C api typecheck` — passed.
- `pnpm -C app typecheck` — passed.
- `pnpm exec tsc -b` — passed.
- `pnpm -C app exec vitest run` — 152 files and 2,299 tests passed.
- `git diff --check` — passed.

## Task A — readiness fixtures and classification freshness

The readiness gate remains enabled. `completeDepartmentDaysFixture` prepares attendance
through the production classifier, drains roster/classification refreshes, and accepts
out-of-roster work through the attendance service before approval. Cases that need an
approved-but-unresolved state for a downstream defence use
`api/test/fixtures/approval/legacy-approved.ts` through the owner pool and identify the state
as pre-gate legacy data. `gates/inout/conflict-money.spec.ts` still proves the payroll and
close hold against that legacy conflict, while T-7 now refuses the post-final resolution.

The product-path check found synchronous attendance writers running their classification hooks
before returning: T-2 cell/manual/paste, manual entry and adjustment, out-of-roster acceptance,
T-6 pairing repair, and T-7 conflict resolution. Durable async producers include rule
activation, imports, contract-rate refresh, and badge reprocessing. Online readiness/sign
already drained relevant pending work; offline `sheet_sign` was the uncovered writer. It now
drains the queued work for its validated department/day before evaluating readiness. A request
already pending or running is described to the preparer as recalculating —
`يجري تحديث تصنيف الحضور لهذا اليوم؛ أعد التحقق بعد اكتمال المعالجة.` — so the gate gives a
clear retry action while work is in progress.

GitNexus rated the online daily-sheet service CRITICAL (499 impacted symbols, 176 processes,
20 modules) and the offline sign processor CRITICAL (402 symbols, 176 processes, 20 modules).
The offline change is limited to a preflight validation and scoped queue drain, covered by the
offline sign cases. GitNexus did not resolve the test-only `seedRoutingWorld`/`seedThrough`
targets (`UNKNOWN`); text search confirmed the routing helper's callers and the seed-prefix
definition before those fixture changes.

## Task B — client-final attendance immutability

PD-701–PD-705 are recorded in `docs/handoffs/pf-int-decisions.md`. Client-final means the
latest completed approval belongs to a client-scoped chain whose terminal station is the client
representative, with no later active approval cycle. Interactive human writers fail before
mutation with HTTP 409 `DailySheetImmutable` and Arabic copy: “اعتمد العميل هذا الكشف نهائياً، ولا
يمكن تعديل بيانات الحضور بعد الاعتماد.” This covers T-2 cell/paste/manual and acceptance, T-6
repair, T-7 resolution, T-8 attendance/overtime decisions, and offline replay. Timesheet import
reports a row-level `daily_sheet_immutable` refusal with the same Arabic copy at preview/confirm
and leaves the attendance row unchanged.

System work preserves client-final attendance, classification, and payable values while
continuing other rows in the batch:

- Rule activation and classification-request runs skip final records and persist
  `classification_run.client_final_skipped` (migration 1186); payable recompute reports a
  client-final skip to its caller.
- Contract-rate correction refresh skips final days and updates mutable days in the same run.
- Badge reprocessing and ordinary late punch import/pairing retain final-day evidence for
  review with `client_final_attendance_held` warnings; they do not create or change approved
  attendance for that day.
- Migration 1185 excludes completed client-final days. Open days and days in an in-progress
  approval remain eligible; changed fingerprints follow the existing changed-after-submit
  handling.
- Payroll continues to price the approved values.

`g-client-final-system-preservation.spec.ts` covers mixed final/mutable batches for
classification and payable recompute, contract-rate correction, badge reprocessing, T-6 repair,
late upload, and migration 1185. All six cases passed in the official API run. The readiness
suite and its human-writer immutability cases also passed there.

## Fixture and spec changes

- Shared approval fixtures classify and drain upstream roster work, accept incidental
  out-of-roster work through the domain service, and materialize ready days before signing.
- Legacy downstream-defence fixtures are explicit and owner-seeded. Conflict, overtime, and
  close/payroll defence assertions remain in place.
- Offline sheet-sign now drains its relevant classification queue; its empty-date world drains
  the September roster refresh it creates.
- P3/P4/P6 seed witnesses now stop at their owning seed phase/walk contract. J3 explicitly
  keeps its 24 reduced-day witnesses in-roster.
- INV-18/A01 tests encode PD-686/687 device-over-site precedence and preserve same-tier
  ambiguity coverage. The P7 non-labor fixture uses a unique key namespace.
- The P7 seed restores its legacy overtime close witness after the billing walk.
