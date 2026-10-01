# Classification reclassification lifecycle — audit

*Read-only audit, 30 Sep 2026, against the working tree on `main` (HEAD `ea13f720` + uncommitted changes). No code, data, tests or migrations were changed.*

Standing rule applied throughout: **closed periods are immutable** — nothing here recommends reclassifying or superseding a closed month.

Paths are relative to `api/src/` unless they start with `api/db/`, `api/test/` or `app/`.

---

## 1. The classification lifecycle today

### Result and freshness tables

| Table / function | Role |
|---|---|
| `day_classification` (`api/db/migrations/0400`) | One row per `attendance_record`, **updated in place** with `input_hash`; a new `resolution_trace` per change. |
| `person_day_classification` (0401) | Person-day statutory layer, append-only supersession (PD-347). Recomputed by the runner for every touched person-day. |
| `classification_run` (0402, 0404) | Run evidence: `status running/complete/failed`, `halts`, `locked_skipped`, `trigger_kind`. |
| `classification_request` (0407) | The **only durable queue**: `pending/running/complete/failed`, `attempts`, `not_before`, `last_error_code`; coalesces pending rows per entity × scope × period; scopes `department`/`contract` only. |
| `rostering_projection_refresh_queue` + `rostering_refresh_consumption` (0201/0309/0311/0405/0745) | Roster invalidation: DB statement triggers bump a `(contract, period)` generation; each consumer (projection, out-of-roster, **classification**) records the generation it consumed. |
| `classification_coverage()` / `classification_coverage_gaps()` (0408) | **Freshness is computed live, never stored.** `missing` = record has no `day_classification`; `stale` = `actual_seconds ≠ payable_seconds` **or** an unconsumed classification refresh generation. |
| `review_queue_item(kind='classification_missing')` (0409) | The human-facing alert per department-month, opened/auto-resolved by `reconcileClassificationCoverage` (`operations/classification/coverage-reconcile.ts:100`). |

**What «stale» cannot see.** The input hash covers the rule ids, rule-set version, record instants, roster cover, midnight outcome and authorisation split (`operations/classification/input-hash.ts`), but coverage never compares it. A rule-version drift, a classifier code fix, or a contract-attribute change (attendance type, job title, work package, OT eligibility) leaves coverage **`complete`** with old buckets.

### Execution paths

| Path | Mode | Evidence |
|---|---|---|
| Attendance writes (manual, adjust, accept out-of-roster, T-6 pair, paste, timesheet import, offline replay) | **Sync, in the writer's tx** via `attendanceRecordWriteHooks` → `attendance_change` → `reclassifyWithTrigger` | `operations/classification/classification.module.ts:77-104` |
| Roster writers that call `drainRefreshQueue` (assignment, flip, special period, holiday create/update/archive/unarchive, cycle edit/generate/sweep, coverage exception) | **Sync, in the writer's tx**; the drain processes **every** outstanding pair, whole contract-month per pair | `operations/rostering/projections/drain.ts`, `operations/classification/roster-refresh-drain.ts`, `classification.module.ts:186` |
| Holiday confirm/unconfirm/archive/unarchive/recognition | **Sync** via `holidayRecognitionHooks` (holiday date + preceding date, PD-621) | `classification.module.ts:194-218`, `triggers.ts` |
| OT authorisation create/revoke | **Sync** via `overtimeAuthorisationHooks` | `classification.module.ts:220-240` |
| Rule-set activation | **Sync, in the activation tx**, legal-entity scope, **every month** from `effective_from` to today that has attendance; re-pays `payable_seconds` first (PD-563) | `classification.module.ts:112-176`, `:267` `activationPeriods` |
| Import, import re-run, badge reprocess, manual «صنِّف الآن»/«أعد التصنيف» | **Async**: `classification_request` → in-process drainer (`setImmediate`) | `operations/attendance/ingestion/classification-requests.ts:53`, `operations/classification/request-drain.ts` |
| Payroll run | **Reclassifies in its own tx** (department/contract × month of the window, frozen rule set), then gates on live coverage | `money/payroll/run/service.ts:243-320, 635-660` |
| `run.job.ts` (pg-boss) | **Dead code** — never registered; `main.ts` starts only the dry-run worker | `operations/classification/run.job.ts`, `main.ts:19` |

### Background sweep — it IS bootstrapped

`ClassificationModule`'s constructor (`classification.module.ts:75`) calls `startClassificationRequestDrain()` (`request-drain.ts:397`): one boot sweep, then `setInterval` every 60 s (`CLASSIFICATION_REQUEST_SWEEP_MS`, `unref`'d). Each sweep:

1. resets `running` requests older than 30 min to `pending` (`attempts+1`);
2. drains pending requests (`FOR UPDATE SKIP LOCKED`, honours `not_before`);
3. runs `sweepClassificationCoverageGaps()` (`coverage-reconcile.ts:303`) — current month plus `open`/`reopened` earlier months, capped at 500 department-months.

**It only raises and resolves `classification_missing` items. It never enqueues classification.** A gap with no request is surfaced, not healed. It is disabled only by `CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED=1` (tests). `docs/system-operational-map` says the sweep is not wired — that is out of date.

### Failure and recovery

- **Async request:** `NoActiveRuleSetError` → `failed` (no retry). Any other error → exponential backoff (1 s doubling, ≤ 30 s), terminal `failed` after 3 attempts, then `reconcileClassificationCoverage` opens `classification_missing` with the error as evidence (`request-drain.ts:179-223, 440`). Deterministic defects are retried three times like transient ones.
- **Sync write path:** the hook **swallows** `NoActiveRuleSetError`, subject halts and locked-period errors (`classification.module.ts:88-97`) — the write commits; the day stays missing/stale; a halt/lock leaves a run row, no-rule-set leaves nothing. **No automatic retry.** Recovery = sweep's `classification_missing` item → a human presses «صنِّف الآن».
- **Sync standalone run:** `failRun` marks the run `failed`; it does not itself reconcile coverage.

### Period lock

`createAccountingPeriodLock` (`money/payroll/close/lock.ts:17`): locked **only** when the contract's department has `accounting_period.status = 'closed'` for the month. `proposed`, `open`, `reopened` are all reclassifiable. Bulk runs count `locked_skipped`; single-record runs throw 409, which write hooks swallow. Activation's re-pay also skips closed (`classification.module.ts:314-360`). **Closed months are never automatically reclassified — confirmed on every path traced** (`INTENTIONAL_LOCKED_PERIOD`).

---

## 2. Trigger matrix

Verdicts: **SAFE_AUTOMATIC**, **EVENTUALLY_AUTOMATIC**, **MANUAL_REQUIRED**, **GAP**, **INTENTIONAL_LOCKED_PERIOD**.
"Can go stale?" = can T-1/T-4 show old buckets after the change commits.

| Trigger | Scope affected | Automatic action | Sync/async | Can go stale? | Downstream risk | Recovery path | Evidence | Verdict |
|---|---|---|---|---|---|---|---|---|
| Attendance import (new) | Dept (or contract) × month of paid records | Enqueue `classification_request` after commit | Async | Yes, `missing` until drain (seconds) | Payroll reclassifies; billing/close gate on live coverage | Drainer + 3 retries; terminal fail → `classification_missing` → human | `attendance/ingestion/import.service.ts:~1450,1462`; `test/operations/classification-coverage/import-enqueues-and-drains.spec.ts` | EVENTUALLY_AUTOMATIC |
| Import re-run | Same | Same (`import_rerun`) | Async | Yes, `stale` until drain | Same | Same | `import.service.ts:~2675-2690`; same spec ("badge mapping and import rerun…") | EVENTUALLY_AUTOMATIC |
| Import enqueue fails after commit | Dept × month | `console.error` only | — | Yes, `missing` with no request | Gated by coverage; payroll self-heals | Sweep raises `classification_missing` → human | `import.service.ts` enqueue wrapper | MANUAL_REQUIRED |
| Request fails (no rule set / 3 attempts) | Dept × month | `failed` + `classification_missing` | Async | Yes | Gated | Human «صنِّف الآن» | `request-drain.ts:179-223,440`; `request-drain-failures.spec.ts` | MANUAL_REQUIRED |
| Manual attendance create | Record (+ person-day) | `attendance_change` reclassify | Sync, same tx | No (except swallowed halt / lock / no rule set) | — | Swallowed cases → sweep item → human | `attendance/grid/manual-entry.service.ts:524-598`; `test/gates/p4/attendance-write-triggers-classification.spec.ts` | SAFE_AUTOMATIC |
| Attendance adjustment | Record | Same | Sync | No (same exceptions) | — | Same | `manual-entry.service.ts:636-821`; same spec | SAFE_AUTOMATIC |
| Accept out-of-roster | Record | Same | Sync | No | — | — | `manual-entry.service.ts:856-941`; same spec | SAFE_AUTOMATIC |
| Punch repair / manual pair (T-6) | Record (+ previous record if moved) | Attribution + payable + `attendance_change` | Sync | No | — | — | `attendance/ingestion/punches.service.ts:~446-613`; `test/gates/p3/manual-punch-repair.spec.ts` | SAFE_AUTOMATIC |
| T-7 resolve `attribution_ambiguous` (`assigned_contract`) | Would-be record | **Status-only UPDATE; no record is built** | — | N/A — no record exists, so coverage cannot see it | Day never reaches payroll/billing until re-import/manual entry | Human re-import or manual entry | `attendance/queues/queue.service.ts:271`; no consumer of `assigned_contract` in `api/src` | GAP |
| T-7 resolve/discard other punch items | None | Status only | — | No classification input changes | — | — | `queue.service.ts:227-290` | SAFE_AUTOMATIC (nothing to do) |
| Badge mapping → reprocess | Batch → dept × month | Resolve/pair/pay, then enqueue | Async | Yes until drain | Gated | Busy/failed batch → `batches_pending` → human T-5 rerun | `attendance/ingestion/import.service.ts:2780-2831`; `import-enqueues-and-drains.spec.ts` | EVENTUALLY_AUTOMATIC (busy batch: MANUAL_REQUIRED) |
| Midnight-PH decision | One `day_classification` | Direct in-place bucket UPDATE (not via runner) | Sync | No; the next run re-derives consistently (hash includes midnight source) | — | — | `operations/classification/midnight-decision.service.ts:219-360`; `test/gates/p4/api-decide.spec.ts` | SAFE_AUTOMATIC |
| Assignment create/split/close | Contract × whole month per pair | `drainRefreshQueue` → `roster_change` | Sync | No | — | — | `operations/rostering/assignment.service.ts:345-378`; `test/gates/p4/writer-triggers-classification.spec.ts` | SAFE_AUTOMATIC |
| Cycle edit (PD-628 snapshot sync) | Contracts on moved patterns | Drain if anything synced | Sync | No | — | — | `rostering/cycle.service.ts:~214-231`; `test/operations/cycle-generation-sync.spec.ts` (no classification assertion) | SAFE_AUTOMATIC (untested end-to-end) |
| Cycle generate / regenerate | Live assignments on regenerated patterns | Drain (actor `system`) | Sync | No | — | — | `rostering/generator/yearly-plan.ts:473` (no classification test) | SAFE_AUTOMATIC (untested) |
| Cycle coverage sweep (daily + boot) | Extended assignments | Drain if rows written | Sync | No | — | — | `rostering/generator/cycle-cache-sweep.ts:22` | SAFE_AUTOMATIC |
| **Pattern days edit** (`PUT /patterns/:id/days`) | Every contract assigned to the pattern × month | DB trigger enqueues refresh pairs; **no drain** | — | **Yes, `stale`**, until an unrelated writer drains or payroll starts | Close and billing **block**; payroll self-heals by reclassifying | A later unrelated drain (runs under that writer's actor), payroll start, or human «صنِّف الآن» | `rostering/pattern.service.ts:337-360` (no `drainRefreshQueue`) | GAP |
| Pattern metadata edit | None | — | — | No | — | — | `pattern.service.ts:299` | SAFE_AUTOMATIC (nothing to do) |
| Roster flip / transition-day overrides | Affected contracts × months | Drain | Sync | No | — | — | `rostering/flip/confirm.ts:405`; `writer-triggers-classification.spec.ts` | SAFE_AUTOMATIC |
| Special period create/update | Assignments in window | Drain | Sync | No | — | — | `rostering/special-period.service.ts:103,149` (no classification test) | SAFE_AUTOMATIC (untested) |
| Coverage exception approve/revoke (R-12) | Exception window | `applyRosterChange` → drain | Sync | No | — | — | `rostering/coverage-exception/service.ts:341`; `test/operations/roster-coverage-exception.spec.ts:489` | SAFE_AUTOMATIC |
| Holiday create | Work-cover patterns converted to PH | Drain (no recognition hook; an unconfirmed holiday is not recognised anyway) | Sync | No | — | — | `rostering/holiday.service.ts:164-200`; `writer-triggers-classification.spec.ts` | SAFE_AUTOMATIC |
| **Holiday update** (date/calendar move) | Old and new date + preceding dates | Drain for work covers; **no `holidayRecognitionHooks`** | Sync (partial) | **Yes** for a *confirmed* holiday moved on/off a rest cover — **not** flagged stale | Silent: payroll re-runs; billing and close cannot see it | Only a later touch of those records, or payroll | `holiday.service.ts:208-250` | GAP |
| Holiday archive / unarchive | Date (entity-wide) + preceding date | Drain + recognition hook | Sync | No | — | — | `holiday.service.ts:306-348`; `test/gates/p4/ph-rest-holiday-triggers.spec.ts` | SAFE_AUTOMATIC |
| Holiday confirm / unconfirm | Date + preceding date | Recognition hook | Sync | No | — | — | `holiday.service.ts:362-385`; same spec | SAFE_AUTOMATIC |
| Client holiday recognition | Records of that commercial contract on the date + preceding date | Recognition hook, `scope:'recognition'` | Sync | No | — | — | `holiday.service.ts:258-291`; same spec | SAFE_AUTOMATIC |
| OT authorisation create / revoke | Its scope × window, per month | `authorisation_change` | Sync | No | — | Closed month refused up front | `attendance/authorisation/overtime-authorization.service.ts`; `writer-triggers-classification.spec.ts`; `test/gates/e2/r2-010-authorisation-closed-period.spec.ts` | SAFE_AUTOMATIC |
| Rule-set activation | Legal entity × every month `effective_from`→today with attendance | Re-pay, then `rule_activation` run per month | **Sync, one tx, entity-wide** | No | Heavy transaction (see §3) | — | `classification.module.ts:112-176,267`; `test/gates/p4/rule-activation-whole-population-run.spec.ts`; `test/gates/p5/rule-activation-repays-rounding.spec.ts` | SAFE_AUTOMATIC |
| Rule activation over a **proposed** month (effective date = today) | Current month | Re-pays and reclassifies the proposed month | Sync | No, but the proposed payroll no longer matches | Close can approve a payroll priced on superseded buckets | None | `kernel/rules/dry-run/activation.service.ts:157-173` (the `today` path skips the proposed/closed scan); no test | GAP |
| Rule edits | — | Only drafts are editable (INV-15); nothing takes effect without activation | — | No | — | — | `kernel/rules/rule.service.ts:524` | SAFE_AUTOMATIC |
| Classifier code fix deployed (E2E-012) | Any open month | None | — | **Yes, and coverage reads `complete`** | Payroll self-heals; billing and close accept old buckets | Human «أعد التصنيف» (the only purpose of the complete-state button) | `app/src/pages/attendance/ClassificationCoverageCallout.tsx:87-100` | MANUAL_REQUIRED |
| **Contract amend** | Days from `effective_from` (re-keyed to the successor) | Moves `attendance_record`/`day_classification` by UPDATE; the assignment split enqueues refresh pairs; **no drain, no reclassify** | — | **Yes.** Roster part shows `stale`; attribute changes (attendance type, job title, grade, contract type, work package, OT eligibility) are **invisible** | Close and billing block only when the roster part fires; attribute drift is silent to them | Unrelated drain, payroll, or human | `kernel/identity/contract.service.ts:610-760` (`moveDaysToSuccessor`); `api/test/cases/a/e2e-r02-016-amend-relinks-attendance.spec.ts` (no classification assertion) | GAP |
| Contract close / set primary | — | None | — | No classifier input changes (`device_work_code` is not read by the runner) | — | — | `contract.service.ts:769,843` | SAFE_AUTOMATIC (nothing to do) |
| Leave approve / change | — | None — leave is **not** a classification input | — | No | — | — | No leave read in `day-input.ts` / `input-hash.ts` / runner | SAFE_AUTOMATIC (by design) |
| Supervisor sign / approval status | — | Status only | — | No | — | — | `surfaces/workflow/approval.service.ts` | SAFE_AUTOMATIC (nothing to do) |
| Sync write hits halt / no rule set | Record | Hook swallows; write commits | — | Yes, `missing`/`stale`; no request exists | Gated | Sweep → `classification_missing` → human | `classification.module.ts:88-97` | MANUAL_REQUIRED |
| Any change in a **closed** month | — | Refused by writers, or skipped by the runner (`locked_skipped`) | — | Frozen by design | فروقات route | — | `money/payroll/close/lock.ts:17-33`; `runner.ts:662,721,843` | INTENTIONAL_LOCKED_PERIOD |
| Site → client, person subject vector | Records of that site/person | Not traced | — | Unknown | — | — | `site.client_id` and `buildSubject` (`runner.ts:960`) writers not traced | UNVERIFIED |

---

## 3. Suspicious areas — verified

| Question | Answer |
|---|---|
| Does activation reclassify every affected open/reopened historical month? | **Yes.** Every month from `effective_from` to today that has attendance, entity-wide, in the activation tx. Closed months are skipped (re-pay and runner). A backdate through a proposed or closed month is refused (`inside_proposed`/`inside_closed`). **But an activation effective today skips that check**, so a proposed current month is re-paid and reclassified. |
| Do roster changes always reclassify? | **All but two.** Assignment, flip, special period, holiday, cycle and coverage-exception writers drain synchronously. **Pattern-days edit and contract amend enqueue but never drain.** Their pairs sit until an unrelated writer's drain (which then classifies them under that writer's actor and transaction) or payroll start. |
| Does punch repair itself update attendance and classification? | **Yes for T-6 manual pairing** (record + payable + classification in one tx). **No for a T-7 `attribution_ambiguous` resolution**: it only closes the ticket and builds no record, so the day needs a re-import or manual entry. |
| Is `sweepClassificationCoverageGaps()` bootstrapped? | **Yes** — module constructor → boot sweep + 60 s interval. It **surfaces** gaps (queue item) but **never enqueues** classification. |
| Stale states with no automatic drainer? | Pattern-days edit, contract amend, request terminal failure, sync halt / no-rule-set, import enqueue failure, holiday update on rest covers, classifier code fix. All need a human or an unrelated event. |
| Proposed periods? | **Not locked for classification.** Any trigger can reclassify a proposed month. Roster governance, coverage exceptions, advances and backdated activation refuse proposed. Attendance writers, holidays, OT authorisations, pattern days and today-effective activation do not (grep for proposed guards; not reproduced). Close (`money/payroll/close/support.ts:289-450`) checks live coverage, halted payslips and unapproved days — **it never checks whether classification changed after the payroll run that priced the month** (`classification_stale` is not read anywhere under `money/`). Attendance edits are partly caught because they reopen approval (PD-624 blocker); holiday, OT and pattern changes are not. |
| Closed periods frozen? | **Confirmed** on every traced path (lock, re-pay skip, writer refusals). |
| Payroll: reclassify or consume? | **Reclassifies** its window in its own tx against the frozen rule set, then gates `missing + stale > 0` (overridable with permission). It is the one consumer that self-heals. |
| Billing protects itself? | **Gate only, no reclassify, no override** (`money/billing/run/classification-gate.ts:72`). Same SQL definition, so it shares the rule-drift and contract-attribute blind spots. |
| Close: live or stored? | **Live** coverage at propose and approve time. No stale stored flag, but the same blind spots, plus the post-payroll gap above. |

---

## Recommended Classification Freshness Architecture

### 1. What the system does today

A de-facto hybrid:
- **Model A** (sync in the writer's tx) for attendance, most roster writers, holidays, OT authorisations and rule activation.
- **Model B** (durable request + in-process drainer) for import, re-run, badge reprocess and manual requests.
- **Model C** for payroll only (reclassify-then-gate). Billing and close are gate-only.
- A live coverage function as the shared freshness oracle.
- A sweep that detects gaps and alerts a human but does not heal them.
- **Model D residue:** the «أعد التصنيف» button exists for a classifier-code change the oracle cannot see.

### 2. What is defective or incomplete

1. **Invalidation is not guaranteed for every writer.** Pattern-days edit and contract amend skip the drain. Holiday update skips the recognition hook. Contract-attribute changes invalidate nothing.
2. **The freshness oracle is blind** to rule-version drift, classifier-version drift and contract-attribute drift. It sees only payable seconds and roster generations. "Complete" therefore does not mean "current".
3. **Detection without healing.** The sweep and every swallowed sync failure end in a human-owned `classification_missing` item. Nothing re-enqueues automatically.
4. **Entity-wide synchronous activation.** One transaction reclassifies every attendance record of the entity for every month since `effective_from`. It holds locks for the whole run, and a single defect rolls back the activation. That cost grows with history.
5. **Proposed months are unprotected.** They are reclassifiable by several writers and by a today-effective activation, and close cannot tell that the priced payroll no longer matches classification.
6. **Dead and misleading surfaces:** the unregistered `run.job.ts` pg-boss path (defaults to `NEVER_LOCKED`), `docs/system-operational-map` saying the sweep is unwired, and the T-4 wording (§6).

### 3. Recommended architecture: durable invalidation, bounded sync execution, self-healing drain, consumer gates

**a. Invalidation is the invariant, execution is a policy.** Every mutation of a classifier input must, **in its own transaction**, durably record the affected scope:
- a refresh-queue generation for roster inputs (already true via DB triggers — keep that pattern, since a trigger cannot be forgotten by a new writer);
- or a `classification_request` row for everything else.

Add the missing writers: contract amend and attribute changes, holiday update's recognition dates. For pattern days the DB trigger already records the pairs; only execution is missing.

**b. Execute synchronously only when the scope is small and the user is waiting.** Keep today's in-transaction reclassify for a single record, a contract-month and a roster drain. Make pattern days and contract amend drain like every other roster writer.

For **entity-wide** scopes (rule activation, holiday dates that span the entity), commit the invalidation and let the drainer execute per department-month:
- The PD-563 re-pay becomes part of the request.
- Activation stays atomic for "which rules are in force".
- Classification becomes eventually consistent within seconds to minutes, and every gate treats the scope as stale until it drains.

**c. Make the oracle see what the hash sees.** Coverage should also flag `stale` when:
- a record's `day_classification` was produced under a rule-set version older than the one now effective for its date, or
- under an older **classifier version** (a code constant folded into the input), or
- an unconsumed request or invalidation exists for its scope.

Then "complete" means "current", and E2E-012 needs no button.

**d. The sweep heals, not only alerts.** For open and reopened (and current) months only, a gap with no live request is **enqueued automatically**:
- Backoff and a bounded retry budget still apply.
- `classification_missing` is raised only for terminal failures (no rule set, subject halt, retries exhausted), where a human decision is genuinely required.
- Distinguish deterministic defects from transient errors so a defect is not retried three times.

**e. Consumers keep their gates (defence in depth).** Payroll keeps reclassify-then-gate. Billing and close keep gating on the (now complete) oracle.

**f. Freeze proposed months for automatic reclassification.** Treat `proposed` like the roster governance already does:
- A writer whose change would reclassify a proposed month refuses with «اسحب الاقتراح أولاً».
- Today-effective activation applies the same scan as a backdate.
- Close verifies that no day in the period was reclassified after the latest payroll run's classification read.

**Closed months stay frozen, as ruled.**

### 4. Why this beats the alternatives

| Model | Verdict |
|---|---|
| **A — fully automatic, all sync** | Correct for small scopes, but entity-wide activation and holiday runs become unbounded transactions. Rapid batches (a roster planner editing 30 days) repeat whole-month runs. The input hash absorbs some of that, but locks are still taken. |
| **B — invalidate + async worker only** | Bounded transactions and natural coalescing. But T-4 would show stale buckets after every single-record edit, and a worker outage stalls everything. That is too weak for the interactive paths that are sync today and work. |
| **C — lazy / on-demand** | Payroll already does this correctly. Applied to billing and close it would put a full classification run inside every billing or close request, and screens would still show stale data. It is good as a safety net, not as the primary mechanism. |
| **D — manual** | Violates the principle that pay-affecting state must not depend on memory. Today's residual manual paths are exactly the gaps listed above. |
| **Recommended hybrid** | Durable invalidation gives correctness: nothing is forgotten, and gates always see it. Sync for small scopes gives interactivity. Async for large scopes gives bounded transactions and coalescing of rapid batches (the pending-row unique index already coalesces). The healing sweep gives recovery without humans. Gates give defence in depth. Observability comes from `classification_request` status, `classification_run` evidence, and terminal-only queue items. Races are handled by `SKIP LOCKED` claiming, `FOR UPDATE` day rows and the idempotent hash. |

### 5. The Reclassify button afterwards

- **Not a normal operational step.** Every legitimate input change must invalidate and heal automatically.
- **Recovery and admin only:**
  - retry a terminally failed scope once its cause is fixed (for example after activating the missing rule set);
  - support or diagnostic use;
  - an explicit re-run after a classifier deployment until (c) exists.
- Keep it permission-gated (`classification.run.execute`) and never offer it on a closed month (as today).
- The missing/stale action «صنِّف الآن» remains useful as a **manual trigger for a terminal failure**. Once the sweep heals automatically, it should appear only when the latest request is `failed`, alongside the error.

---

## 6. The T-1/T-4 «أعد التصنيف» wording

Current (`app/src/pages/attendance/ClassificationCoverageCallout.tsx:130`):
> التصنيف مكتمل لهذا الشهر. إن تغيّرت قواعد الاحتساب بعد آخر تصنيف، أعد التصنيف لتحديث الإجماليات.

- **Inaccurate.** Changing calculation rules means activating a rule set, which **already reclassifies every open month automatically** in the activation transaction. The real remaining reason is a classifier code change (E2E-012), which an end user cannot know about.
- **Legitimate human-initiated cases:** retrying a terminal failure, support diagnostics, and a re-run after a classifier fix while the oracle cannot see classifier versions.

Proposed direction (not applied):
- **Now:** «التصنيف مكتمل ويُحدَّث تلقائياً عند أي تغيير في الدوام أو الروستر أو القواعد. زر "أعد التصنيف" للاستخدام عند طلب الدعم الفني فقط.» — or move the button behind an admin-only permission.
- **After (c) and (d):** remove the complete-state button entirely. Keep «صنِّف الآن» only for a failed request, next to its error.

---

## 7. Test coverage gaps noticed

- There is no classification assertion for cycle generate/edit, special periods, contract amend or pattern-days edit.
- No test covers today-effective activation over a proposed month.
- No test covers holiday update on a rest cover.
- No app test pins the callout wording.

---

## Appendix — implementation status (30 Sep 2026, PD-631)

Implemented on branch `issues/classification-freshness`. Decision record: PD-631 in `docs/phases/DECISIONS.md`.

### Approved rules (owner, 30 Sep 2026)

| Period state | Rule |
|---|---|
| **CLOSED** | Frozen forever. Never automatically reclassified, superseded or backfilled. The path is فروقات. |
| **PROPOSED** | Frozen until the close proposal is withdrawn. A mutation that would change its attendance/classification inputs is refused with `PeriodProposed` (409, «… مقترحة للإقفال — اسحب اقتراح الإقفال أولاً»). Nothing withdraws the proposal automatically. |
| **OPEN / REOPENED / no period row** | Classification refreshes automatically. |
| **Manual «إعادة المحاولة يدوياً»** | Recovery/admin fallback only, never a normal step. |

### Gap status

| Audit gap | Status | How |
|---|---|---|
| Pattern-days edit never drained | **Resolved** | `putDays` drains the roster refresh queue in the writer's transaction. A change to a proposed/closed month's effective roster is refused through the assignment governance snapshot. |
| Contract amend never reclassified | **Resolved** | The kernel `contractChangeHooks` run inside `amend`. The classification consumer drains the refresh queue and dispatches `contract_change` runs for the contracts that keep attendance from `effective_from`. Re-keyed records take the successor's department. Amend/close refuse proposed months. |
| Holiday date move skipped recognition | **Resolved** | `update` runs the recognition hook for the old and new dates (PD-621 preceding dates included). Every holiday mutation refuses proposed months of departments with attendance or roster on the affected dates. |
| T-7 `attribution_ambiguous` resolution built nothing | **Resolved** | For phase-3 items, `assigned_contract` performs the attribution (pairs → records → payable → classification) in the same transaction. It refuses a non-candidate/inactive contract (422) or a day with nothing left to attribute (409). Every repair-claiming resolution now verifies the repaired fact. `corrected` is offered only for items that identify an attendance day; the server finds the adjustment made after detection. Person-day overlap items keep decision-only semantics until the overlap redesign. |
| Sweep only alerted | **Resolved** | The sweep enqueues bounded repairs for live, rule-governed months: 3 per scope per 24 h, and at most 25 new per tick. It raises `classification_missing` only when recovery stops (no active rule set, subject halts after the last change, budget exhausted), with the reason in its evidence. Failed requests and import-enqueue failures are rediscovered. Imports, manual retries and activations are claimed before sweep repairs. |
| Stale blind to rule/classifier drift | **Resolved** | `classifier_version()` (1101) is stamped on every row and hashed. Coverage (1102) reads `stale` for classifier or rule-set drift in LIVE months only, and only where a system rule set governs the date. Input drift counts in live and proposed months. Closed months are never stale. |
| Entity-wide synchronous activation | **Resolved** | Activation stays atomic for which rule set is active and enqueues one request per live department-month (proposed/closed skipped and reported). The drainer re-pays (PD-563) and classifies. Rule drift keeps billing and close refusing until then; payroll still reclassifies before pricing. The dry-run preview keeps the synchronous path in its rolled-back transaction. |
| Today-effective activation over a proposed month | **Resolved** | `evaluateEffectiveFrom` scans the current month too (`inside_proposed` / `inside_closed`). |
| Proposed months unprotected | **Resolved** | `PeriodProposed` refusals on manual create/adjust/accept, paste, timesheet, offline replay, punch repair, OT authorisation, midnight decision, flip, special periods, assignments, coverage exceptions, pattern days, holidays, contract amend/close and activation. Imports quarantine proposed-month records with a distinct warning. The period lock treats proposed as locked. The 0724 DB guards extend to proposed (1110); workflow/approval bookkeeping is exempt, and a row's old month is checked too, so closed months cannot lose rows by a move. |
| T-4 wording | **Resolved** | The callout states are **current** (quiet), **refreshing** («جارٍ تحديث التصنيف تلقائياً…»), **needs attention** (reason + «إعادة المحاولة يدوياً» only where retrying can help: `retry_budget_exhausted`, `request_failed`), and **frozen** (no action). The complete-state «أعد التصنيف» and its rule-change sentence are gone. The APIs are kept. |

### Advancing the classifier version

Ship a new migration with the code change whose outputs differ:

```sql
CREATE OR REPLACE FUNCTION public.classifier_version() RETURNS INTEGER
  LANGUAGE sql STABLE PARALLEL SAFE SET search_path = public AS $$ SELECT <n+1> $$;
```

Live months then read stale and the sweep reclassifies them, paced. Proposed and closed rows are never rewritten. Rows that predate versioning carry `NULL`, so the first deploy re-verifies every live month once: on a dev-data copy that was 37 department-months, with a sweep tick of about 1.8 s.

### Migrations

- 1100 — run-trigger/request-source vocabulary
- 1101 — `classifier_version`
- 1102 — version-aware coverage
- 1103 — request `source_kinds`
- 1110 — proposed/closed DB guards
- 1111 — timesheet `period_proposed`

### Remaining risks and deferred items

- ~~The drainer runs a request in one transaction. A crash rolls back the run row, and only the request row keeps the error.~~ **Fixed 1 Oct 2026 (1112).** Every failed background attempt, including re-pay failures and `worker_abandoned` stale recoveries, now leaves a `failed` run with the same error as its request, linked through `classification_request_id`. Latest-halt and sweep readers read complete runs only. Stale recovery no longer double-counts an attempt, and it completes a request whose linked run had already committed.
- A pending sibling merge resets a request's attempt count. The sweep's own 24 h budget still bounds automatic repairs.
- ~~A pattern-day re-save does not compare `boundary_split`/`boundary_role` in the frozen-month snapshot.~~ **Fixed 1 Oct 2026.** The real bypasses were a `shift_type` change, which alters clocks and midnight crossing and therefore pairing, and a base-seconds change that payroll rounding hides but `bill_original` does not. The snapshot now compares effective shift windows, base seconds and the boundary fields. The boundary fields alone could not be reached, because `putDays` refuses generated patterns.
- ~~The special-period freeze check … ignores transition-day site overrides. It over-refuses rather than under-refuses.~~ **Fixed 1 Oct 2026.** The check was wrong in both directions. It under-refused when an override moved a frozen day into the window's site, and over-refused when an override moved the day out. It now resolves each frozen day the way `rostering_projection_walk` does.
- Resolution kinds for non-attendance items (`corrected` on roster/advance kinds) now require acknowledging after fixing the source. There are no dedicated repair screens for them yet (for example tax brackets).
- `run.job.ts` (an unregistered pg-boss path defaulting to `NEVER_LOCKED`) remains dead code.
- The 16 `roster-vs-actual` / `mismatch` / detector failures fail on main as well and are unrelated.
