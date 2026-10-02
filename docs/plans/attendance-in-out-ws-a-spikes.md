# WS-A spikes — findings for `docs/plans/attendance-in-out-model-study.md` (rev 5)

**Lane:** WS-A spikes (read-only exploration). Worktree `wt-inout` at `issues/inout-model` 1e98c39b.
**Date:** 2 Oct 2026. **Scope:** four spikes asked in §21 WS-A. PD-673 is decided; nothing here re-argues it.

Every claim carries a `file:line` or the SQL that produced it. Anything not read directly is marked **(inferred)**.

---

## Spike 1 — exempt billing inventory (R13, §12.4)

### 1.1 Schema facts (read from the live DBs)

| Fact | Evidence |
|---|---|
| `employment_contract.billing_title_id` is a **job_title**, not a separate billing-title table | `\d employment_contract` → `employment_contract_billing_title_id_fkey FOREIGN KEY (billing_title_id) REFERENCES job_title(id)`. There is no `billing_title` table: `select … where column_name='billing_title_id'` returns only `billing_line`, `credit_note_line`, `employment_contract`, `invoice_line`, `price_list_item`, `quotation_line`. |
| `price_list_item` **already has a person-level marker**: `person_id` | `\d price_list_item` → `person_id text` (nullable, FK-less in the listing), and the live unique index `price_list_item_live UNIQUE (price_list_id, billing_title_id, grade_id, hour_class, person_id) NULLS NOT DISTINCT WHERE archived_at IS NULL`. |
| `price_list_item.uom` has **no CHECK constraint** and defaults `'hour'` | `\d price_list_item` shows `uom text NOT NULL DEFAULT 'hour'`; the only CHECK on the table is `price_list_item_hour_class_check` (hour_class enum). So `uom = 'month'` is representable in the schema but **unvalidated**. |
| The `lump_sum` writer selects **`uom = 'month' AND person_id IS NULL`** | `api/src/money/billing/run/service.ts:1912-1913` |
| `billing_line` has **no** `quantity_basis` column yet | `information_schema.columns` → only `classification_source`; the `classification_source` CHECK is `('roster_comparison','checkout_threshold','calendar','none')` — **`roster_required` has not landed**. |
| `billing_line.hold_reason` is a DB CHECK of 5 values | `billing_line_hold_reason_check` → `('unauthorised_overtime','no_rate','midnight_choice_pending','no_punch_times','roster_unassigned')` |

### 1.2 How exempt titles are priced today

**Every live `price_list_item` in all three DBs is `uom = 'hour'`. There is not one `uom = 'month'` row anywhere.**

```sql
select uom, (archived_at is null) as live, count(*) from price_list_item group by 1,2 order by 1,2;
```
- `tajwal_dev`: `hour | t | 151`
- `tajwal_fresh`: **0 rows** (no price lists at all)
- `tajwal_qa_e2e_r03`: `hour | t | 129`

The single person-level cell (identical row in dev and in the QA DB — same id `ebc8eaa6…`, `person_id 07112032bfca44d29c51d3b954`, `uom = 'hour'`, `unit_rate 7.0000`, `hour_class regular`, live) is priced **per hour**, not per month:

```sql
select pli.id, pli.price_list_id, pli.person_id, pli.billing_title_id, pli.grade_id,
       pli.hour_class, pli.uom, pli.unit_rate
from price_list_item pli where pli.person_id is not null;
```

### 1.3 Per-commercial-contract inventory (R13 case verdict)

The chain is `employment_contract → work_package → commercial_contract → price_list (pointer) → price_list_item`. Query run in full is `/tmp/s1g.sql`; shape:

```sql
with ex as (
  select ec.id, ec.person_id, ec.billing_title_id, ec.grade_id, ec.pay_rate_kind, ec.work_package_id
  from employment_contract ec join person p on p.id=ec.person_id
  where p.fingerprint_exempt and ec.status='active'
),
ccx as (
  select distinct wp.commercial_contract_id, ec2.billing_title_id, cc.price_list_id, cc.code
  from ex join work_package wp on wp.id=ex.work_package_id
       join commercial_contract cc on cc.id=wp.commercial_contract_id
       join employment_contract ec2 on ec2.billing_title_id=ex.billing_title_id and ec2.status='active'
  where wp.commercial_contract_id is not null
)
select ccx.code, ccx.billing_title_id, count(distinct ex.id),
  (select count(*) from price_list_item pli where pli.price_list_id=ccx.price_list_id
     and pli.billing_title_id=ccx.billing_title_id and pli.archived_at is null
     and pli.uom='month' and pli.person_id is null)   as lump_sum_cells_month_anyperson,
  (select count(*) from price_list_item pli where … and pli.person_id is not null) as person_level_cells,
  (select count(*) from price_list_item pli where … and pli.uom='hour')            as hourly_cells
from ccx join ex on ex.billing_title_id=ccx.billing_title_id
group by 1,2,ccx.price_list_id order by 1,2;
```

**tajwal_dev — 4 exempt titles, all under one commercial contract, all CASE 3:**

| commercial_contract | billing_title_id | exempt contracts | monthly | non-monthly | monthly lump_sum cells | person-level cells | hourly cells | R13 case |
|---|---|---|---|---|---|---|---|---|
| CNT-2026-011 | `0113fcfa…` | 2 | 2 | 0 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-011 | `67f6c8ef…` | 2 | 0 | 2 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-011 | `bcdc7444…` | 1 | 0 | 1 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-011 | `f99f9f3c…` | 1 | 0 | 1 | 0 | 0 | 5 | **3 `roster_required`** |

**tajwal_qa_e2e_r03 — 8 exempt titles over 5 commercial contracts:**

| commercial_contract | billing_title_id | exempt contracts | monthly | non-monthly | monthly lump_sum cells | person-level cells | hourly cells | R13 case |
|---|---|---|---|---|---|---|---|---|
| CNT-2025-188 | `0f123640…` | 2 | 2 | 0 | 0 | 0 | **0** | **4 not billable** |
| CNT-2025-204 | `0113fcfa…` | 2 | — | — | 0 | 0 | **0** | **4 not billable** |
| CNT-2026-011 | `0113fcfa…` | 2 | 2 | 0 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-011 | `67f6c8ef…` | 2 | 0 | 2 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-011 | `bcdc7444…` | 1 | 0 | 1 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-011 | `f99f9f3c…` | 1 | 0 | 1 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-033 | `0e4fba1d…` | 1 | 0 | 1 | 0 | 0 | 5 | **3 `roster_required`** |
| CNT-2026-033 | `67f6c8ef…` | 2 | 0 | 2 | 0 | 0 | 5 | **3 `roster_required`** |

**tajwal_fresh: zero rows.** No exempt person, no active contract, no price list. The owner's real Phosphate data carries **no fingerprint-exempt population at all**, so R13 has no data there to migrate and nothing can regress on it.

**CASE 2 (`fixed_staff`) count: 0. CASE 1 (`lump_sum` monthly cell): 0.** Not one exempt title anywhere is priced by a monthly item, and not one is priced by a person-level monthly item — because no monthly item of any kind exists.

Unpriced titles: 2 exempt `employment_contract` rows carry `billing_title_id IS NULL` in dev and in the QA DB (9 exempt persons, 11 live contracts, 2 without a billing title).

### 1.4 `isFixedPayExempt` pass/fail today

The predicate needs the flag **and** `pay_rate_kind = 'monthly'` **and** a resolved `fingerprint_exempt_policy` of `fixed_salary_no_premiums`. In the DB the policy is `rule.parameters->>'policy'`, read at `api/src/money/payroll/run/compute.ts:419-421` (`const policy = input.resolved.fingerprint_exempt_policy?.parameters['policy']`).

```sql
select case
    when ec.pay_rate_kind <> 'monthly' then 'FAIL: pay_not_monthly ('||ec.pay_rate_kind||')'
    when not exists (select 1 from rule r join rule_set rs on rs.id=r.rule_set_id
                     where r.kind='fingerprint_exempt_policy' and r.archived_at is null
                       and r.parameters->>'policy'='fixed_salary_no_premiums')
      then 'FAIL: policy_not_fixed (no fixed_salary_no_premiums rule exists in this DB)'
    else 'PASS' end as verdict, count(*)
from employment_contract ec join person p on p.id=ec.person_id
where p.fingerprint_exempt and ec.status='active' group by 1 order by 1;
```

| DB | verdict | contracts |
|---|---|---|
| tajwal_dev | FAIL `pay_not_monthly` (daily) | 5 |
| tajwal_dev | FAIL `pay_not_monthly` (hourly) | 3 |
| tajwal_dev | FAIL `policy_not_fixed` | 3 |
| **tajwal_dev total** | **0 pass / 11 fail** | **11** |
| tajwal_fresh | (no exempt contracts) | 0 |
| tajwal_qa_e2e_r03 | FAIL `pay_not_monthly` (daily) | 5 |
| tajwal_qa_e2e_r03 | FAIL `pay_not_monthly` (hourly) | 1 |
| tajwal_qa_e2e_r03 | FAIL `policy_not_fixed` | 5 |
| **tajwal_qa_e2e_r03 total** | **0 pass / 11 fail** | **11** |

The `policy_not_fixed` limb is absolute, not scoped: **no `fingerprint_exempt_policy` rule with `policy = 'fixed_salary_no_premiums'` exists in any of the three DBs.** Every such rule is `{"policy": "standard", "enabled": true}` (12 rows in dev, 7 in fresh, 11 in the QA DB), including the one live `system`/`active` rule (`01M6BB1X…`, version 3, from 2026-09-19). This confirms the plan's §12.0 claim ("In dev, all 12 policy rules are `standard`") with counts.

So the failure is a **conjunction of two independent gaps**: 8 of 11 dev contracts fail on pay kind alone, and the remaining 3 fail on policy. Fixing only the policy, or only the pay kind, still leaves 0 passing. Both §12.0b halves are required.

### 1.5 Decision for the plan

**`fixed_staff` (§12.4 case 2) is not needed, and `lump_sum` cannot serve the exempt cohort. `roster_required` is the only replacement that the data requires.** The evidence is uniform across all three DBs: **zero** exempt titles priced by a monthly item, **zero** priced by a person-level cell, and 6 of 8 exempt titles in the two seeded DBs priced by hourly cells only. R13 case 1 and case 2 are reachable only by *creating* a monthly item that no commercial contract has, and R13 case 2 additionally needs the new line kind, unique index, void-on-rerun membership and corrections path that `service.ts:1904-1951` and `line-service.ts` do not have. Building `fixed_staff` now would be speculative schema with a zero-row population behind it.

The corollary is stronger than the plan states: **because no `uom='month'` row exists anywhere, the existing `lump_sum` source emits nothing at all today** (its selector at `service.ts:1912` requires `uom='month'`). `billing_line` holds **0 rows in all three DBs**. So §12.4's "covered by a monthly item … unchanged" is untested code against untested data — R13 case 1 is currently a no-op, and the `lump_sum` path needs its own first-run proof before WS-F relies on it (inferred from the selector plus the empty `billing_line`; I did not run a billing run).

Two corrections to the plan's Spike-1 ask, both cheap:
1. R13 says `fixed_staff` is "reachable only through an explicit person-level marker on the price-list item". **That marker already exists** — `price_list_item.person_id`, with the `lump_sum` writer already excluding it (`service.ts:1913`). WS-F does not need a new marker column for case 2; it needs the line kind and the writer. (This also removes the double-bill risk §12.4 rev-3 review cited: a person-level cell is already excluded from `lump_sum`.)
2. R13's case 3 requires `billing_line.quantity_basis` and a `classification_source = 'roster_required'` value. Both are absent (no `quantity_basis` column; CHECK is 4 values without it). **These two are the real WS-F schema work for R13** — the monthly/person-level scaffolding is not.

Also worth recording: `uom` carries **no CHECK**, so a `uom='month'` item can be created freely while nothing validates the vocabulary. The rate resolver's missing `uom='hour'` filter (§12.4 prerequisite) is the live risk, and it is now demonstrable against a table where every cell is `hour` — the filter is a no-op today, so landing it is safe and the WS-F `uom='hour'` filter test must be written against a *newly created* monthly cell, not existing data.

---

## Spike 2 — person-scoped halt and hold paths (R7, §15.4)

### 2.1 `persistHaltedSlip` and how a halt reason is chosen

`persistHaltedSlip` is one 24-line function, `api/src/money/payroll/run/compute.ts:669-692`. It INSERTs a `payslip` row with `gross=0, deductions=0, net=0, status='halted', halt_reason=$6, period_ref`, and returns `net: '0.0000'`. **It is already person-scoped and already pays 0** — exactly the §15.4 semantic. The work is to add a *reason*, not a mechanism.

There are **two** call sites, and they are the two ways a reason is chosen:

| Call site | How the reason is decided | Today |
|---|---|---|
| `compute.ts:408-416` (top of `computeContract`) | A **pre-declared** halt on the input: `if (input.halt)` → `persistHaltedSlip(..., input.halt.reason)`. The type is a literal union `'no_rule' \| 'ambiguous_rule'` with `ruleIds` | `inputs.ts:208` declares `halt: { reason: 'no_rule' \| 'ambiguous_rule'; ruleIds: string[] } \| null`; set at `inputs.ts:540`, `:546`, `:624`, `:635` from the rule resolver (`:523-555`) |
| `compute.ts:499-504` (around `evaluator.evaluate`) | An **exception** from the evaluator is mapped to a reason by `haltReasonFor(error)` (`compute.ts:300-308`), or rethrown when unmapped | `ContinuityViolation→continuity`, `NoRuleResolves→no_rule`, `AmbiguousRuleResolution→ambiguous_rule`, `Error.name==='PremiumDenominatorInversion'→denominator_inversion` |

There is a third halt path that does **not** go through `persistHaltedSlip`: `rosterHalt` (the `ss_pot_missing` / `tax_brackets_empty` cases at `compute.ts:823` and `:845`) UPDATEs an already-persisted slip to `status='halted'` and is also what sets `status` at `:558` and `:663`.

**A `segment_conflict` halt belongs in call site 1, not call site 2.** It is a known, decidable condition (an open conflict item on the person for the period), not an evaluator throw. The concrete insertion point is the `input.halt` branch at `compute.ts:408-416`: widen the union in `inputs.ts:208` to include `'segment_conflict'`, and populate it in the same reader that already produces `halt` (`inputs.ts:523-555`) from a new check that an unresolved `segment_conflict` `review_queue_item` exists for the person and period. This costs one new clause in one existing resolver and reuses `persistHaltedSlip` unchanged.

**What a new reason needs:**

| # | Change | Location |
|---|---|---|
| 1 | Add `'segment_conflict'` to `PAYSLIP_HALT_REASONS` | `packages/contracts/src/payroll/enums.ts:96-108` (11 values; `PayslipHaltReason` is derived at `:111`) |
| 2 | **Widen the DB CHECK** `payslip_halt_reason_check` | Currently an 11-value enum CHECK — verified live. Without this the INSERT at `compute.ts:678-683` fails 23514. **A migration; this is the hard blocker for the reason to exist at all.** |
| 3 | Widen `PayrollInputs['halt']` | `api/src/money/payroll/run/inputs.ts:208` |
| 4 | i18n label for the halt reason in the close/slip surfaces | `HALT_QUEUE_KIND` map + any label table beside it; no dedicated `HALT_REASON_LABEL_AR` exists today (verified by grep) — labels for halt reasons are absent, so this is net-new or falls out of the queue-kind label |
| 5 | Queue-kind mapping for the close blocker + owner/SLA lookup | `api/src/money/payroll/close/support.ts:169-174` — `HALT_QUEUE_KIND` maps only 4 of 11 reasons; **`segment_conflict` is absent**, so `close/support.ts:790` would fall back to `'negative_net'`, which is the exact mis-labelling the comment at `:163-168` calls out (the E2E-008 `ss_pot_missing` case). It must map to `segment_conflict`. |

### 2.2 How a halted slip is surfaced and released on rerun

**Surfaced:** `close/support.ts:762-812` reads the **latest** `payroll_run` for the period (`ORDER BY sequence DESC, started_at DESC LIMIT 1`, `:754-761`), then selects `WHERE p.payroll_run_id = $1 AND p.status = 'halted'` (`:781`), and pushes one `BlockingItem` per halted slip. The `queue_item_id` is matched back through the run's `halt_reasons` JSONB by `person_id` (`:783-789`), falling back to the slip id. Owner/SLA resolution uses `HALT_QUEUE_KIND[reason] ?? 'negative_net'` (`:790`).

**Released:** there is no release path for a halt. A halted slip is released by **re-running the run**, which inserts a *new* `payslip` row — `runComputeInline` returns early for an already-`completed`/`halted`/`frozen` run (`compute.ts:1261`) and the comment at `:1252-1256` states it outright: *"Re-running a failed/halted run INSERTs a NEW row (runbook 1), so the old row is never recomputed in place."* This is already the right model for `segment_conflict`: resolving the conflict and rerunning produces a fresh computed slip, and the old halted slip stays as history in the prior run. **No new release code is required.**

Consequence to record: because the close blocker reads only the **latest** run, a person whose conflict is resolved but whose run has not been recomputed is still blocked, and a person whose conflict is still open but who is absent from the latest run's halted slips is *not* blocked by this path. The `segment_conflict` close block must therefore be raised from the **queue item**, not only from the halted slip — see 2.4.

### 2.3 Billing line holds and the `midnight_choice_pending` precedent

`hold_reason` is declared in **`packages/contracts/src/billing/enums.ts:81-89`** (`HOLD_REASONS`, 5 values), with Arabic labels at `:91-97` (`HOLD_REASON_LABEL_AR`) and a zod enum at `:90`. The DB mirrors it in `billing_line_hold_reason_check` (5 values) with three further CHECKs: `hold_reason IS NULL OR status IN ('held','void')`; `status <> 'held' OR hold_reason IS NOT NULL`; and `billing_line_no_rate_has_no_money` (a `no_rate` hold is the only reason with a null rate/amount).

**Two write sites set the precedent, and they must both be handled:**

1. **The run writer** — `api/src/money/billing/run/service.ts:1364-1382`, inside the per-draft loop over `result` from `pricer.price(...)`. It is gated on `midnightChoiceIds.has(candidate.id) && draft.hold_reason === null` and sets `hold_reason='midnight_choice_pending'`, `status='held'`, `billable=false`, and appends a `parameter` trace step. **This is the exact insertion point for `segment_conflict`**: same loop, same `=== null` guard, same three assignments plus a trace step naming the `review_queue_item`. The candidate is already in hand, and the run already reads the queue for `midnightChoiceIds` — the same read can collect `segmentConflictIds`.
2. **The title-override correction path** — `api/src/money/billing/run/line-service.ts:564-579`, a parallel block in the corrections service that re-applies the hold when a `midnightChoice` row exists and the replacement draft is otherwise unheld. **A `segment_conflict` hold must be preserved here too**, otherwise a title override silently releases a conflict hold. Note `line-service.ts:313-320` already refuses a billable edit on a held line with `HeldLines`, so the release is not a free path — but the override path is a real re-pricing path and needs the guard.

**Release:** lines are released by a **rerun** — the void-on-rerun list at `service.ts:931-940` voids `source_kind IN ('rest_pay','holiday_unworked','lump_sum','non_labor')` when the scope is not `commercial_contract`, and the whole draft set is rebuilt. A `segment_conflict` hold is on a `regular`/`overtime` attendance line, so it is voided by the normal rerun path (the lines are recreated by the run writer). `line-service.ts:485`, `:497` and `:620` accept both `draft` and `held` as the pre-state. **No new release code is required**; the hold is a function of the queue item's state at run time, so resolution + rerun releases it.

**What a `segment_conflict` hold reason needs:**

| # | Change | Location |
|---|---|---|
| 1 | Add `'segment_conflict'` to `HOLD_REASONS` | `packages/contracts/src/billing/enums.ts:81-89` |
| 2 | Add the Arabic label | `packages/contracts/src/billing/enums.ts:91-97` — the zod enum at `:90` picks it up automatically; the spec pin list `packages/contracts/test/billing-enums.spec.ts:40` enumerates all 5 and must be extended |
| 3 | **Widen the DB CHECK** `billing_line_hold_reason_check` | Verified live, 5 values. Same blocker as the payslip one: a migration. |
| 4 | Set the hold in the run writer | `api/src/money/billing/run/service.ts:1364-1382` (new sibling branch; keep the `=== null` guard so an already-held line keeps its own reason) |
| 5 | Preserve it in the override correction path | `api/src/money/billing/run/line-service.ts:564-579` |
| 6 | `billing_line` has no `quantity_basis` column and `classification_source` has no `roster_required` value | Verified live. Required for R13, independent of this spike (see Spike 1 §1.5). |

The `no_rate` CHECK (`billing_line_no_rate_has_no_money`) is worth noting: it ties rate/amount nullity to the `no_rate` reason alone, so a `segment_conflict` hold **keeps** its rate and amount while `billable=false` and `status='held'` — which is what §15.4 wants (visible money, not moving).

### 2.4 The close block

Three mechanisms exist, and §15.4's "blocked for the department-month until resolved, **with no override**" needs a specific one:

1. **Open queue items** — `collectBlockers` (`close/support.ts:610-...`) selects all `review_queue_item` with `status <> 'resolved'` scoped to `legal_entity_id`, `department_id`, `period` (`:632-650`), and pushes each as a blocker **unless** it is in the `overridden` set (`:657`) or its SLA says `blocks_close=false` (`:658-659`). `overriddenQueueItemIds` (`:185-195`) reads approved/applied `override` rows with a `queue_item_id`. **This path IS overridable**, which is wrong for a critical conflict.
2. **Unapproved department-day sheets** — `unapprovedDaysBlocker` (`close/support.ts:494`), pushed at `:812-814` with the explicit comment that it is *"Never overridable — the override set is not consulted: sheets are approved, not waved through."* **This is the precedent to copy.**
3. **Halted slips** — `close/support.ts:762-812`, per 2.2. Overridable in the sense that the item's `queue_item_id` is looked up in the same `overridden` set (`:793`).

And the forced-`blocks_close` precedent: `api/src/operations/attendance/queues/queue.service.ts:1052` — `blocks_close: kind === 'cross_contract_overlap' || sla.blocks_close`. `cross_contract_overlap` (PD-661, added at `packages/contracts/src/attendance/enums.ts:234-236` with its label at `:275`) is exactly the same shape as `segment_conflict`: an attendance money-integrity conflict that must always block. **The rail and the queue item can be forced, but the `overridden` set at `close/support.ts:657` and `:793` would still waive the item** — so "no override" needs an explicit exclusion, not just `blocks_close = true`.

**Insertion points for the `segment_conflict` close block, exactly:**

- **Queue kind + label:** `packages/contracts/src/attendance/enums.ts:204-236` (`QUEUE_KINDS`) and `:239-276` (`QUEUE_KIND_LABEL_AR`, add e.g. «تعارض بين الحضور المعتمد وبصمة الجهاز»). Also widen `review_queue_item_kind_check` (verified live, 29 values) — a migration. Per §11 R10, `segment_conflict` is **critical** and **not presence-holding**, so it must **not** be added to `PRESENCE_HOLDING_KINDS` (`api/src/operations/attendance/facts/day-facts.ts:85-90`) — the day stays `present`.
- **Forced close block:** `api/src/operations/attendance/queues/queue.service.ts:1052` — extend the forced set to `kind === 'cross_contract_overlap' || kind === 'segment_conflict' || sla.blocks_close`.
- **No-override exclusion:** `api/src/money/payroll/close/support.ts:657` (open-queue-item loop) and `:793` (halted-slip loop) — skip the `overridden.has(...)` waiver for `segment_conflict`, exactly as `unapprovedDaysBlocker` never consults it (`:812-814`). Without this the override route silently waives a critical conflict.
- **Queue-kind mapping for the halt:** `api/src/money/payroll/close/support.ts:169-174` — add `segment_conflict: 'segment_conflict'`, or `:790` mislabels it `negative_net`.

### 2.5 Decision for the plan

**The three person-scoped mechanisms R7/§15.4 need all exist and all are person-scoped already; `segment_conflict` is a new *reason* on each, not a new path.** The payroll halt is `persistHaltedSlip` (`compute.ts:669-692`) already paying 0; the billing hold is the `midnight_choice_pending` block (`service.ts:1364-1382`, mirrored in `line-service.ts:564-579`); the close block is `collectBlockers` (`close/support.ts:610`) with the `cross_contract_overlap` forced-`blocks_close` precedent (`queue.service.ts:1052`).

The plan's §15.4 statement is right, and the spike sharpens two of its claims:

1. **"No release code" is true for both money paths** — a halt and a hold are both released by a rerun inserting a new row (`compute.ts:1252-1261`, `line-service.ts:620`). WS-C should not budget a release service; it should budget the *resolution* service plus a rerun.
2. **"Close … with no override" is the one clause that is not yet achievable and needs new work.** `overriddenQueueItemIds` waives any queue item whose id appears in an approved `override` (`close/support.ts:185-195`, applied at `:657` and `:793`). `blocks_close = true` does not beat it. So the no-override clause needs an explicit exemption in the two loops, and this should be stated in §15.4 as a concrete code change rather than a property. The `unapprovedDaysBlocker` precedent at `:812-814` is the model.

**Three migrations, not one.** `segment_conflict` needs `review_queue_item_kind_check`, `payslip_halt_reason_check` and `billing_line_hold_reason_check` all widened. The plan's §21 lists the queue kind and `held_by_item_id` under **WS-B (schema)** but the halt reason and the hold reason are not currently assigned to any workstream — **they belong in WS-B with the rest of the enum widening**, because WS-C cannot write a reason the DB rejects. That is a scoping gap worth closing before WS-B starts.

One correctness note for the witnesses: the close blocker reads only the **latest** payroll run (`close/support.ts:754-761`). A `segment_conflict` that is resolved but not yet recomputed stays blocked, and one that is open but whose person is missing from the latest run's halted slips is not caught by that path at all. The WS-A witness «the person's slip is halted (rest of the run proceeds)» should therefore also assert the **queue-item** close block, not only the halted slip, or a conflict can sit open and unblocked.

---

## Spike 3 — suggested-segment derivation classes (R5)

### 3.1 Function facts (read, not inferred)

| Function | Last defining migration | Signature |
|---|---|---|
| `rostering_day` | `api/db/migrations/0299_rostering_day_grain.sql:34` (never replaced) | `(p_contract_ids TEXT[], p_from DATE, p_to DATE, p_face TEXT DEFAULT 'payroll')` → `TABLE(employment_contract_id, date, source, day_kind, pattern_code, required_seconds, roster_seconds, boundary_split, special_period)` |
| `rostering_projection_walk` | `api/db/migrations/0745_roster_coverage_exception.sql:383` (replaces 0311 → 0297 → 0207 → 0204) | `(p_contract_ids TEXT[], p_periods TEXT[], p_absence_reductions JSONB DEFAULT '{}')` |
| `rostering_day_overrides` | `0745:320` | `(p_contract_ids TEXT[])` — precedence 1 approved `coverage_exception`, 2 `override` (transition day) |
| `rostering_shift_windows` | `0745:692` | `(p_person_ids TEXT[], p_from DATE, p_to DATE)` → `TABLE(person_id, employment_contract_id, date, window_start, window_end, crosses_midnight, source)` |

No migration above 0745 defines or ALTERs any of these (full-directory grep; `0850`/`0851` checked). `rostering_out_of_roster` (0299:88) and `rostering_suggested_seconds` (0299:103) are likewise never replaced. `jit = off` on `rostering_day` (0310:25) and `rostering_shift_windows` (0745:746).

**`rostering_shift_windows` is NOT boundary-half-aware.** Its `segment_windows` CTE (`0745:713-724`) joins `pattern_assignment → pattern_day → shift_type` and returns `st.window_start, st.window_end, st.crosses_midnight` verbatim. It **never selects or filters on `pd.boundary_split` or `pd.boundary_role`** — the two columns carrying the boundary fact (`0200_rostering.sql:277-284`, comment `:300-309`).

Confirmed against live data — on a boundary half-day the day is 6 h but the window is the full 12 h shift:

```sql
SELECT pd.boundary_role, pd.seconds, st.window_start, st.window_end, st.handover_moment,
       shift_offset_seconds(st.window_start,st.window_end) AS window_sec, count(*)
FROM pattern_day pd JOIN shift_type st ON st.id=pd.shift_type_id
WHERE pd.date BETWEEN '2026-09-01' AND '2026-09-30' AND pd.boundary_split
GROUP BY 1,2,3,4,5,6;
```
```
 incoming | 21600 | 06:00 | 18:00 | 12:00 | 43200 | 24
 outgoing | 21600 | 06:00 | 18:00 | 12:00 | 43200 | 24
```
and **74 of 74** boundary work contract-days in 2026-09 get a window whose length ≠ the day's seconds.

The half-window arithmetic **exists in TypeScript only**: `boundaryDayWindow(shift, role)` at `packages/contracts/src/rostering/cycle-expansion.ts:114-123` — `incoming` → `{handover_moment, window_end}`; `outgoing` → `{window_start, handover_moment}`; no handover → the whole window. It is the pure half of the generator (`dayAt` `:205-261`), used at write time, never at read time.

**Return shape:** per resolved day one row; `source ∈ {'coverage_exception','segment'}` (0745:729, 0745:732) and nothing else. **An unresolvable day produces NO ROW, not a NULL row** — it is a `UNION ALL` of two plain SELECTs (0745:725-739), not a LEFT JOIN. So rest, `source='none'`, uncovered dates and a work day with no shift type are all **indistinguishable from each other by this function alone**. There are **no reason codes in SQL**: the only discriminating column is `source`. Any derivation must join `rostering_day()` to supply the reason.

Suppression rule (`0745:734-739`): a segment window is dropped when the layer has a row for that (contract, date) with `source='coverage_exception'` **or** `day_kind='rest'`. A `coverage_exception` work day wins outright (0745:729). `rest` also drops structurally (rest `pattern_day` rows have `shift_type_id IS NULL` — 356/356 in 2026-09 — and the join is inner). **`public_holiday` days DO return a window** (277/277 in 2026-09, 0 of 27 PH `pattern_day` rows have a null `shift_type_id`), so a derivation must gate on `day_kind`, never on window presence. Multiple windows per (person, date) are returned as multiple rows with no de-duplication: `pattern_assignment_no_overlap` is per-contract, not per-person (`0200:375-379`), and `roster-window.ts:58-66` drops ambiguous days in TS (`roster-window.ts:107-109`: `if (tuples.size !== 1) continue`).

### 3.2 The case table

`day_kind`/`source` are `rostering_day()` values; the window is `rostering_shift_windows()`.

| # | Roster day source/kind | `day_kind` | `source` | Suggested segments? | Reason code | Evidence |
|---|---|---|---|---|---|---|
| 1 | Segment pattern day (work) | `work` | `segment` | **YES** — 1 segment, the shift's own window | — | 0745:731-733; 6890 days in 2026-09 |
| 2 | Roster override — transition day | `work` | `override` | **YES but WRONG** — the segment's window, not the day's seconds | `transition_day_window_is_segment_shift` *(proposed)* | 0745:686-688 comment; the layer row carries `window_start/end = NULL` (0745:361), so it never wins the first arm |
| 3a | Transition `double_shift` | `work` always | `override` | **NO — must be null** | `double_shift_transition_day` | `api/src/operations/rostering/flip/transition.ts:199-216`; `boundary_split=true` (0745:570); a 24 h day has no single window |
| 3b | Transition `enforced_rest` | `rest` | `override` | **NO** (correctly suppressed) | `rest_day` | `transition.ts:187-197`; suppressed by 0745:738 |
| 3c | Transition `split_at_handover` | `work` | `override` | **AMBIGUOUS** — segment window returned; on a 6+6 day it is 12 h against 12 h `roster_seconds` (two crews, one window) | `split_transition_day` *(proposed)* | `transition.ts:218-240` |
| 4a | Boundary half-day, handover inside | `work`, `boundary_split=true` | `segment` | **NO — must be null** | `boundary_half_no_window` | 0745:713-724 (no `boundary_role`); 0745:567 `roster_seconds`=21600 vs 43200 window |
| 4b | Boundary half-day, **no** handover | `work` or `rest` | `segment` | Not a boundary case — whole shift, or rest → null | `rest_day` | `cycle-expansion.ts:72-81`, `:99-108`, `:260`; 0 such rows exist |
| 5a | Coverage exception day (work) | `work` | `coverage_exception` | **YES** — its own window | — | 0745:729; 0 rows in DB |
| 5b | Coverage exception, 24 h window | `work` | `coverage_exception` | **YES** — `06:00→06:00` crossing midnight | — | 0745:166-172 CHECK; `roster-window.ts:54-56` |
| 5c | Coverage exception rest day | `rest` | `coverage_exception` | **NO** (correctly suppressed) | `rest_day` | 0745:729 requires `day_kind='work'` |
| 5d | Coverage day that changes nothing | *(underlying)* | *(not an override)* | Falls through to the segment | — | 0745:356 — an unchanged day is recorded but is NOT an override |
| 6 | Work day, shift type exists, NULL window | `work` | `segment` | **NOT REACHABLE** | n/a | `shift_type.window_start/end` are `NOT NULL` (`0200:109-110`) |
| 7 | Work day, no shift type at all | `work` | `segment` | **NO — must be null** | `work_day_no_shift_type` | 0745:720 inner join drops it; 0 rows in data; `transition.ts:224-229` throws on the analogous case |
| 8 | `rest` | `rest` | `segment` | **NO** | `rest_day` | 0/1421 have a window |
| 9 | `public_holiday` | `public_holiday` | `segment` | **NO** — a window EXISTS, so gate on `day_kind` | `public_holiday` | 0745:606-619; `roster-day.ts:159-160` |
| 10 | `not_rostered` | `NULL` | `none` | **NO** | `not_rostered` | 0745:556, 561; `0299:82-83`; `day-facts.ts:288` |
| 11 | `not_employed` | *(no row at all)* | — | **NO** | `not_employed` | `day-facts.ts:285-287`; 0745:434-442 bounds the series, so no row exists |
| 12 | Windows disagree across 2+ contracts | `work` on both | `segment`/`override` | **NO — must be null** | `windows_disagree` | 408 person-days in 2026-09 have 2 distinct tuples; `roster-window.ts:58-66`, `:107-109` |

**The R5 null-reason list this code supports:** `rest_day`, `public_holiday`, `not_rostered`, `not_employed`, `work_day_no_shift_type`, `boundary_half_no_window`, `double_shift_transition_day`, `split_transition_day`, `windows_disagree`, `no_window_resolved`. **None of these codes exists anywhere in the repo today** — every one is new and must be fixed by the plan.

### 3.3 DB census — tajwal_dev, latest finished month

Latest finished month: `2026-09` (the only `closed` in `accounting_period.status ∈ open|proposed|closed|reopened`), though only 1 of 6 department-periods for 2026-09 is closed, so it is finished but thin. `billing_run` has 0 rows.

```sql
SELECT d.source, d.day_kind, count(*), count(DISTINCT d.employment_contract_id),
       sum(d.roster_seconds), count(*) FILTER (WHERE d.boundary_split)
FROM rostering_day(ARRAY(SELECT id FROM employment_contract),
                   DATE '2026-09-01', DATE '2026-09-30', 'payroll') d
GROUP BY 1,2 ORDER BY 1,2;
```
```
 source  | day_kind       | contract_days | contracts | roster_sec | boundary_split_days
---------+----------------+---------------+-----------+------------+---------------------
 none    | (null)         |             9 |         2 |          0 |   0
 segment | public_holiday |           277 |       277 |    8136000 |  24
 segment | rest           |          1421 |       253 |          0 |   0
 segment | work           |          6890 |       287 |  213220800 |  74
 segment | (null)         |         13680 |       456 |          0 |   0
```

Window resolution — 7301 rows, 292 contracts, 260 persons, all `source='segment'`:

```sql
-- work days with/without a window
-- 6890 | 6890 | 0     ← every work day resolves a window today
-- by day_kind: public_holiday 277/277 ← window EXISTS on a public holiday
--              rest 1421/0 · work 6890/6890 · (null) 13689/0
```

Multi-contract and disagreement classes:

```sql
-- 30 people hold >1 live contract (of 714)
SELECT contracts, tuples, count(*) AS person_days FROM (
  SELECT w.person_id, w.date,
         count(DISTINCT (w.window_start,w.window_end,w.crosses_midnight)) AS tuples,
         count(DISTINCT w.employment_contract_id) AS contracts
  FROM rostering_shift_windows(...) w JOIN work USING (employment_contract_id, date)
  GROUP BY 1,2) x GROUP BY 1,2;
```
```
 contracts | tuples | person_days
         1 |      1 |        5724
         2 |      1 |         175   ← 2 contracts, IDENTICAL window: usable
         2 |      2 |         408   ← 2 contracts, DISAGREEING: must be null
```

Boundary halves: `pattern_day.boundary_split=true` → 24 `incoming` + 24 `outgoing` in 2026-09, 0 with a null shift type. All from `boundary_day = 7` cycles (`fixed_morning` 20, `flipping` 16, `PH-A1-MORNING` 8, `PH-B1-MORNING` 4). At contract-day grain: **74 boundary work days, 74 with a window, 74 with a length mismatch.**

Zero-row classes (unreachable in this DB, behaviour read from code not measured): `SELECT count(*) FROM roster_coverage_exception` → **0 DB-wide**; `transition_day_override` → 11 rows, all on 2026-06-16, none in 2026-09. So cases 2, 3a–3c and 5a–5c have **no data coverage here** and must not be treated as data-verified by WS-A.

### 3.4 SQL or TS

**TypeScript, in `api/src/operations/attendance/grid/suggest.service.ts` (or a new sibling under `operations/attendance/grid/`), as one batch call — not a new SQL function.**

1. **The precedence already lives in SQL and is correct.** `rostering_day_overrides()` (`0745:320-367`) is the single precedence layer and `rostering_shift_windows()` (`0745:692`) already reads it. A TS derivation calling both **inherits** the precedence with no second implementation — the pattern `roster-window.ts:19-23` already uses, and the reason `rostering_shift_windows` was moved to SQL at all (0745:679-690: the old TS join "never saw a transition day").
2. **R5's need cannot be expressed in that function anyway.** It returns a *window*; R5 needs a *window plus a reason when there is none*. A SQL function would add a `reason` column and re-derive `day_kind` — i.e. re-implement the join PD-118 (`docs/phases/DECISIONS.md:256`) forbids duplicating. TS composes `rostering_day()` (owns `day_kind`/`source`/`boundary_split`) with `rostering_shift_windows()` (owns the window) with **zero new precedence logic**.
3. **Ambiguity resolution is already TS.** The "windows disagree" rule is a Map-of-tuples fold at `roster-window.ts:88-117` — SQL returning N rows is the right primitive; *choosing* among them is a caller decision.
4. **Batching.** `POST /attendance/suggest` is a department-day of 40–456 contracts (`roster-day.ts:177-181`; 673 ms for 456×1 month per 0299:25-27). Two array-shaped calls per request; N per-contract calls would be the wrong shape.
5. **The boundary fix is a generator artefact, not a read-time one.** The half-window arithmetic is already in `packages/contracts/src/rostering/cycle-expansion.ts:114`, shared by the generator and R-2's preview *by design* (`:5-11`). TS can import it; SQL could only copy it.

### 3.5 Decision for the plan

**Put `suggestedSegments` in TypeScript and fix R5's null list to the ten codes in §3.2 — but do it knowing that four of the twelve classes are unreachable today and two are wrong today, not merely null.**

Three findings change the plan:

1. **R5's premise that a null window is the failure mode is only half right.** On a boundary half-day the window is not missing, it is **wrong** — 74/74 boundary work days in 2026-09 return a 12 h window for a 6 h day. A derivation that only checks "did a window resolve?" would confidently suggest 12 h on a 6 h boundary day, which is worse than a null. `suggestedSegments` must **reject a window whose length disagrees with `rostering_day().roster_seconds`**, and `boundary_half_no_window` should be read as `boundary_half_window_wrong`. This is the single highest-value correction in this spike: it is silent, it is 1.1% of work days, and it is the R-12 24 h / half-shift family the plan is already worried about.
2. **The plan's "boundary half with no handover" class does not exist.** `entryDay`/`exitDay` return `null` when nothing is left behind (`cycle-expansion.ts:72-81`, `:99-108`), so a no-handover boundary day is not a half-day at all, and `dayAt` falls through to the other half or `PLAIN_REST` (`:260`). 0 rows DB-wide. R5 can drop it or keep it as a defensive branch, but it must not be counted as a real class.
3. **The public-holiday gate must be on `day_kind`, not on the window.** All 277 PH contract-days in 2026-09 return a window (0 of 27 PH `pattern_day` rows have a null `shift_type_id`), so a derivation that filters "has a window" would suggest segments on 277 public holidays.

Coverage caveat for WS-A's witnesses: `roster_coverage_exception` is **empty DB-wide** and `transition_day_override` holds 11 rows on a single June date. **Every coverage-exception and transition class in §3.2 (cases 2, 3a–3c, 5a–5d) is currently unverified against data**, and `double_shift` is the one R5 explicitly names. WS-A must build those fixtures rather than discover them in a QA run. The classes with real 2026-09 data are work (6890), rest (1421), PH (277), boundary (74) and windows-disagree (408) — those five are where the red witnesses can be written against real data today.

---

## Spike 4 — zero-hour-record consumers (R10 cut-over gate)

Evidence legend: **[R]** = read the code. **(inferred)** = reasoned from a grep hit plus surrounding structure. Unread areas are listed as NOT DETERMINED rather than guessed.

### 4.1 The census correction that reframes this spike

`payable_seconds = 0` is **not** the R10 population. R10 (§11) *keeps* "a record whose segments exist but whose payable an adjustment reduces to 0 — a reduced day, not a state"; it abolishes only the **typed zero**, a row with no evidence at all. Splitting dev's zero-payable rows on whether they carry evidence:

```sql
select case when punch_pair_id is not null or manual_in_at is not null
            then 'has_evidence(reduced day)' else 'no_evidence_pure_typed_zero' end as shape,
       count(*) as rows, count(distinct person_id) as people
from attendance_record where payable_seconds=0 group by 1 order by 2 desc;
```
| shape | rows | people |
|---|---|---|
| `has_evidence(reduced day)` — **R10 KEEPS** | **1066** | 219 |
| `no_evidence_pure_typed_zero` — **R10 ABOLISHES** | **189** | 130 |

**Of the 189 true typed zeros, 172 are on WORK days (124 people), 11 on rest, 6 on public holiday.** So the plan's headline figure — §12.4b's "all 75 holiday-allowance days sit on zero-hour records" — is **numerically correct (verified: 75 = 52 يدوي + 18 آلي + 5 مقترح) but points at the wrong population**. 75 is 75 *reduced or typed* holiday rows, of which only **6 / 6 people** are pure typed zeros. The real SS exposure is the **172 work-day rows over 124 people**, because §12.3(a) requires "at least one effective segment on the date" and those have none.

dev by roster day kind, zero-payable:
| day_kind | يدوي | مقترح | آلي | total | people |
|---|---|---|---|---|---|
| `work` | 998 | 166 | 0 | **1164** | 231 |
| `public_holiday` | 52 | 5 | 18 | **75** | 75 |
| `rest` | 0 | 0 | 16 | **16** | 7 |
| **total** | 1050 | 171 | 34 | **1255** | |

```sql
select source_flag, count(*) filter (where payable_seconds=0) as zero_payable,
       count(*) filter (where device_seconds=0) as zero_device, count(*) as total
from attendance_record group by source_flag order by 1;
```
- **dev**: 18,484 rows. `آلي` 34/0/17,170 · `مقترح` 171/171/172 · `يدوي` 1050/1142/1142.
- **fresh**: 64 rows, all `آلي`, **0** zero-payable, **0** `times_unknown`. The fresh DB holds no evidence on typed zeros; every figure above is a dev figure.
- `times_unknown` (dev): **7** — `يدوي` 6, `مقترح` 1. All 7 on `work` days, all with neither `punch_pair_id` nor `manual_in_at` ⇒ all 7 are pure typed zeros. fresh: 0.
- Zero-payable rows with **no** roster day: **dev = 0, fresh = 0**. A roster-based replacement finds every one; nothing is orphaned by a missing roster.

### 4.2 The cascade root [R]

`billing_classification.attendance_record_id TEXT NOT NULL REFERENCES attendance_record(id)` — `api/db/migrations/0702_billing_classification.sql:42`, verified in the live DB (both `day_classification` and `billing_classification` have `is_nullable = 'NO'`). **No record ⇒ no classification ⇒ no billing classification ⇒ no hourly line.** Consumers 1, 2, 5, 17, 31 below all lose their input simultaneously from this one fact. `api/src/operations/classification/day-input.ts:50` is where a day's actual seconds come from.

### 4.3 Consumer inventory

| # | Consumer (file:line) | Zero row today | Missing row | R10 replacement | WS | Severity |
|---|---|---|---|---|---|---|
| 1 | **SS day count** `api/src/money/payroll/ss/assessment.service.ts:194-205` [R] — `COUNT(DISTINCT ar.entry_date) … WHERE ar.payable_seconds > 0 OR dc.roster_day_kind = 'work'` | counts on a work day | not counted at all; `statement_ids` (via `punch_pair_id`) also empty | `statusOf` (`day-facts.ts:277-291`) + `rostering_day().day_kind`; `statusOf` already walks a contract×date with no record and `rosterDays()` is already loaded (`day-facts.ts:365`) | WS-F + WS-X | **BLOCKER** |
| 2 | **PH allowance** `api/src/operations/classification/sources/roster-comparison.ts:66` [R] — `case 'public_holiday': phAllowance: actual === 0 ? roster.seconds : 0` | full-day allowance; the only way `ph_allowance_seconds > 0` | **no `DayInput`, so no `day_classification` row at all** | option (a) billing reads payroll's per-date holiday computation (`compute.ts:459-465`) | WS-F | **BLOCKER** |
| 3 | **Holiday → billing dates** `api/src/money/payroll/payslip-line.reads.ts:208-235` [R] — `WHERE dc.ph_allowance_seconds > 0` | one row per date; reconciles | `dated.length === 0` ⇒ fallback `{holidayDate: null}` ⇒ `run/service.ts:1785` `if (holidayDate === null) continue` ⇒ **no holiday ever recognised** | same as (2)(a) | WS-F | **BLOCKER** |
| 4 | **`holiday_unworked` line** `api/src/money/billing/run/service.ts:1785, 1817, 1830-1846` [R] | written with `attendance_record_id` **NULL** | no difference at write time — depends entirely on (3) | none needed; `service.ts:940` already voids it on rerun | WS-F | **BLOCKER** (via 3) |
| 5 | **Billing candidates** `api/src/money/billing/run/service.ts:288-345` (`loadAttendance`) [R] | candidate with 0 payable ⇒ all-zero buckets | no candidate, no hourly line; for rest days the net effect is nil today | §12.4 exempt exclusion; R10 fix is upstream | WS-F | FIX |
| 6 | **Daily-sheet signature → approval** `api/src/surfaces/sync/daily-sheet.service.ts:709-721` [R] → `workflow/action.ts:167` requires `attendance_record_id: id` non-nullable | is an approvable worker row | the person is **absent from the approval instance** | roster×contract driven (`daily-sheet.service.ts:296-300` already computes headcount from contracts alone) | WS-D + WS-A | **BLOCKER** |
| 7 | **`attendance_day_approval` view** `api/db/migrations/1124_…sql:56-110` [R] — `FROM attendance_record ar` | full approval row with a `structural_reason` | view emits nothing ⇒ the day is **neither approved nor unapproved** | the view must become roster×contract×day | WS-A + WS-D | **BLOCKER** |
| 8 | **Sheet fingerprint** `api/src/surfaces/workflow/sheet-fingerprint.ts:80-87, 93-135` [R] — `canonicalRow()` includes `attendance_record_id`; rows loaded `FROM daily_sheet ds JOIN attendance_record ar` | present in the hash | array shrinks ⇒ **different fingerprint** ⇒ `attendance-approval-predicate.ts:158-163` returns `changed_after_approval` ⇒ approved sheets re-open | fingerprint v2 over day state + segments (§21 WS-F anticipates this) | WS-D + WS-F | FIX (migration-time) |
| 9 | **Payment-start gate** `api/src/money/payroll/close/support.ts:252-290` [R] | an unapproved zero-hour worker **blocks** payment for that department-day and appears in `worker_count`/`reasonCounts` | the day drops out of `count` and `reasonCounts` entirely | day state / roster | WS-F | FIX (loosening is intended) |
| 10 | **Period-matrix floor** `api/src/money/payroll/close/matrix.query.ts:63` [R] — `LEAST(…, MIN(entry_date) FROM attendance_record …)` | month reachable | a month whose only records were typed zeros becomes unreachable | add a third `LEAST` term (same pattern) | WS-F | READ-ONLY |
| 11 | **Department close guard** `api/src/kernel/org/department.service.ts:260-270` [R] — `refuseCloseWithDependents` | a zero row **refuses** the close | the close becomes **allowed** where it was refused — a control weakening | count `day_classification`/`billing_line`/`payslip_line`/roster days | WS-F | FIX |
| 12 | **Corrections detector** `api/src/money/billing/corrections/detector.ts:191-197, 1215-1220` [R] — filter `bl.source_kind='attendance' AND bl.attendance_record_id IS NOT NULL` | decorates the line | **the line is dropped entirely** ⇒ a changed re-run on a re-billed day produces **no correction line** — revenue silently under-corrected | re-base `billing_line.attendance_record_id` on segments | WS-C + WS-F | **BLOCKER** |
| 13 | **Internal-transfer fallback** `api/src/money/payroll/transfers/service.ts:687-693` [R] | makes the fallback non-empty, can explain a duplicate group | a self-explaining transfer becomes `cross_statement_duplicate` | segments or `payslip_line` | WS-C + WS-F | FIX |
| 14 | **Duplicates detector** `api/src/money/payroll/duplicates/detector.ts:20-45` [R] — two records, one person-day, different contracts, equal payable | two zero `يدوي` rows satisfy "equal payable" ⇒ false positive | no item — this is §12.2's rebase on segment overlap | segments (WS-B) | WS-C + WS-F | FIX |
| 15 | **Cycle-window breach** `api/src/money/payroll/cycles/window-breach.ts:103-124` [R] — **one item per record**, subject `{pay_cycle_id, attendance_record_id}` | raises `cycle_window_breach` | a state day outside the window raises nothing | subject kind must change | WS-C + WS-D + WS-F | FIX |
| 16 | **Person-day alerts** `api/src/operations/attendance/records/alerts.service.ts:54-71, 221-240` [R] | contributes a zero entry to `contributions[]`; can anchor `geographic_implausibility` | no contribution, no anchor; **`totalSeconds` is unaffected** — totals are safe, evidence lists are not | segments for clocks, day state for whether the day is assessed | WS-C | FIX |
| 17 | **Classification coverage** `api/db/migrations/1102_…sql:8-110, 173-190` [R] — `LEFT JOIN day_classification`; gap = `'missing'` when `dc.id IS NULL` | enumerated; a `missing` gap **blocks the billing run** | never enumerated ⇒ a day with no record **cannot block a run**; the report's denominator silently shrinks | gap set becomes "days with a segment but no classification" | WS-B + WS-C + WS-F | FIX (gate) / READ-ONLY (report) |
| 18 | **Classification reconciliation** `api/src/operations/classification/person-day.ts:710-742, 835-867` [R] — `loadFrozenPersonDayKeys` and `loadGroupDayRows` are record-keyed; folds `ar.times_unknown` (`:843`) | contributes a frozen key and a group row | an open item anchored on that record is **orphaned permanently**; `:738-742` only covers a *repair*, not cut-over | day state | WS-C + WS-F | FIX |
| 19 | **Client portal worker count** `api/src/surfaces/portals/client-portal.service.ts:240-247` [R] | counts as **1 worker**, 0 seconds | not counted; a PH day shows fewer workers | headcount from contracts | WS-E | READ-ONLY |
| 20 | **Daily-sheet counters** `api/src/surfaces/sync/daily-sheet.service.ts:296-320` [R] | `actual_seconds` unchanged (zeros add 0) — **safe**; `exception_count` = `COUNT(*)` over out-of-roster/adjusted records **drops** | exception badge shrinks | adjustments reachable without the record | WS-E + WS-F | FIX |
| 21 | **T-9 print** `api/src/surfaces/sync/daily-sheet.service.ts:483-507, 513-521` [R] | printed | the person is not printed | roster×contract for state rows; §21 WS-E's exempt row must extend to leave/rest/PH | WS-E | FIX |
| 22 | **Grid suggestions** `api/src/operations/attendance/grid/suggest.service.ts:66-72` [R] — `WHERE employment_contract_id = ANY($1) AND entry_date = $2` | the day already has a record | a work day with no record becomes the **normal** case (171 `مقترح` zero rows in dev) | §21 WS-A suggested-segment derivation + `rostering_suggested_seconds()` | WS-A + WS-C + WS-D | FIX |
| 23 | **Roster-mismatch trigger** `api/src/operations/attendance/grid/roster-mismatch-trigger.ts:112-118` [R] | period enqueued | work days still have a record post-R10 ⇒ still enqueued; only PH/rest/leave days lost — exactly what §12.3 wants | none strictly required | WS-C | READ-ONLY |
| 24 | **PD-661 overlap gate** `api/src/money/cross-contract-overlap-gate.ts:23-31, 116-124` [R] | contracts/period resolve | `employment_contract_ids`, `period`, `attendance_record_ids` unresolvable | segments — the constraint moves there under R7 | WS-B + WS-C | FIX |
| 25 | **Midnight-decision display** `api/src/operations/classification/midnight-decision.service.ts:476-479` [R] | labels resolve | `entry_date_label` and department label go null; a `midnight_ph_choice` item loses its anchor | segments | WS-C + WS-D | FIX |
| 26 | **Batch approval** `api/src/surfaces/workflow/batch.service.ts:210-250, 318-321` [R] | a batch candidate | not a candidate, cannot be batch-approved | same as (6) | WS-D + WS-E | FIX |
| 27 | **Employee portal T-1** `api/src/surfaces/portals/employee-portal.service.ts:221-241` [R]; contract `packages/contracts/src/workflow/portal.ts:190-194` | one approval reason per record | the day is absent; the throw at `:241` cannot fire, so no crash | **the grid contract is already R10-ready** (`packages/contracts/src/attendance/record.ts:858-862` has `attendance_record_id: id \| null`, "or `null` for no record") — the portal shape is not | WS-D + WS-E | FIX |
| 28 | **Rule activation** `api/src/kernel/rules/dry-run/activation.service.ts:232-238` [R] | month reclassified | nothing to reclassify — no classification, no segment | **PROVEN SAFE** | — | — |
| 29 | **Roster-change departments** `api/src/operations/rostering/calendar-support.ts:53-61` [R] | affected departments listed | nothing to redo | **PROVEN SAFE** — but it feeds (30), which is not | — | — |
| 30 | **FLIP approval-reopen preview** `api/src/operations/rostering/flip/approval-reopen-source.ts:26-49` [R] | sheet listed as a possible reopen | fewer sheets — safe direction, but a user-visible FLIP change | roster/approval basis | WS-C | FIX |
| 31 | **Profitability** `api/src/money/billing/profitability/service.ts:646-680, 901-928, 1233-1252` [R] — all `INNER JOIN attendance_record` | a report row with 0 hours | a missing grid row; **no money changes** | §12.4 exempt exclusion only | WS-A + WS-F | READ-ONLY |
| 32 | **Dry-run preview** `api/src/kernel/rules/dry-run/kind-preview.ts:822-827` [R] — `count(*) … billable = true` labelled `billableLineCount` | counted | not counted; the preview figure drops. **Already mislabelled today** (it counts records, not lines) | count `billing_line` | WS-A | READ-ONLY |
| 33 | **Audit explorer** `api/src/kernel/audit/explorer.service.ts:124-131, 232-248` [R] | searchable | post-cut-over state days unsearchable; historical rows survive | consistent with R12/R2 | WS-G | READ-ONLY |
| 34 | **Classification day input** `api/src/operations/classification/day-input.ts:50` [R] + runner/module/`person-day.ts:96`/`day.query.ts:59-134` | keyed on the record | **the cascade root** — see 4.2 | WS-B (FK shape) | WS-B + WS-C + WS-F | **BLOCKER** |
| 35 | **Merge / identity** `api/src/kernel/identity/merge/movers.ts:655-662, 756-762` [R] — `NOT EXISTS (… JOIN attendance_record …)` | refuses on a conflict | marginally easier — cannot lose money or days | **PROVEN SAFE** | — | — |

**Grouping by workstream**

| WS | Consumers |
|---|---|
| **WS-F** (enforcement and data) | 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 17, 18, 20, 31 — the largest group, and the cut-over gate |
| **WS-C** (write rules) | 12, 13, 14, 15, 16, 18, 22, 23, 24, 25, 30 |
| **WS-D** (API contracts) | 6, 8, 15, 25, 26, 27, 12 (queue subjects) |
| **WS-E** (screens) | 19, 20, 21, 26, 27, 8 |
| **WS-A** (read model) | 7 (view), 31, 32, 33, 34 |
| **WS-B** (segment schema) | 14, 17, 24, 34 — all blocked on segments existing |
| **WS-X** (exempt correctness) | 1 — SS policy parameter, leave paid flag |
| **WS-G** (legacy removal) | 33; 16 and 18 for the `times_unknown` reads |

### 4.4 Proven-safe hits (the sweep was wide, and these are not blockers)

1. `api/src/money/payroll/allowances/support.ts:129-173` — the general-allowance ratio takes PH dates from the **roster**, not the record; `workedDays` from `day_classification.basic_seconds > 0` with an `attendance_record` fallback. A zero adds nothing either way.
2. `api/src/money/payroll/run/inputs.ts:1209-1233` — `dates.map(...)` builds a `PayrollClassifiedDay` for **every** date with `hasRecord: false` and `rosterDayKind` from the roster. **Payroll already reconstructs a day with no record — this is the model the other consumers should copy.**
3. `api/src/money/payroll/allowances/rate-change.ts:137-143` — `SUM(payable_seconds)`; zero and missing both contribute 0.
4. `api/src/money/billing/run/service.ts:1830-1846` — `holiday_unworked`/`rest_pay`/`lump_sum` are written by `writeManual` with a **NULL** `attendance_record_id`: record-independent by construction.
5. `api/src/money/billing/run/service.ts:940` — the void-on-rerun list is keyed on `source_kind`, not on a record.
6. `api/src/money/billing/profitability/service.ts:1233-1252` — unbilled-lines requires `source_kind='attendance' AND attendance_record_id IS NOT NULL`, so the record-less kinds are already outside it.
7. `api/src/surfaces/sync/daily-sheet.service.ts:296-300` — `headcount` comes from `employment_contract` with effective-date predicates.
8. `api/src/money/payroll/close/support.ts:294-300` — `approvalBasis` is keyed on `(daily_sheet_id, approval_instance_id, approved_fingerprint)`, all sheet-level; only the *set* of approved sheets shrinks.
9. `api/src/kernel/identity/rule-subject.ts:170-176` — only called for records that exist.
10. `api/db/migrations/0725_…`, `0724`, `1134_…` — `attendance_record_closed_period_guard()` is a **trigger**, not a reader.
11. `api/db/migrations/0508_social_security.sql:114` — the `COUNT(DISTINCT (person, entry_date))` mention is a **comment** recording BR-9b; the real code is consumer 1.
12. `api/src/money/payroll/run/diff.ts:96-131` — `attendance_record_ids` is *reason evidence* on `reopened_day`, never an input to the verdict. Loss is cosmetic.
13. `api/src/operations/rostering/projections/roster-day.ts`, `drain.ts`, `roster-refresh-drain.ts`, `request-drain.ts:801-807` — record-scoped only to compute the affected `(contract, period)`; with no record there is nothing to redo.

### 4.5 Blockers for WS-F cut-over

1. **The SS day count's exposure is 172 work-day rows over 124 people, not 75 holidays.** `assessment.service.ts:194-205`; §12.3(a) requires ≥1 effective segment, and those rows have none. **The plan's headline number points at the wrong population** — see 4.1. WS-F + WS-X.
2. **The holiday allowance stops entirely** through the chain `roster-comparison.ts:66` → `payslip-line.reads.ts:208-235` → `service.ts:1785`. **6 dev rows / 6 people**, plus every post-cut-over PH on an attendance-based contract. WS-F.
3. **The approval chain silently loses workers.** View `1124:56` + `daily-sheet.service.ts:709-721` + non-nullable `attendance_record_id` in `workflow/action.ts:167, 192, 225`. Affects the supervisor's sheet, batch approval, and the payment-start gate. WS-A + WS-D **before** WS-F.
4. **Billing corrections stop finding re-billed lines** — `detector.ts:193-194, 1218-1219`. Silent under-correction of revenue. WS-C + WS-F.
5. **The structural FK cascade** — `day_classification` / `billing_classification` both `NOT NULL REFERENCES attendance_record(id)` (verified live). §12.4b option (a) avoids changing the FK; option (b) does not. **This choice is a WS-B decision and it is currently unowned in the plan.**

Two FIX items that are **guards, not reports**, and would be lost in the noise: `kernel/org/department.service.ts:267` (department close becomes *allowed* where it was refused — a control weakening) and `money/payroll/cycles/window-breach.ts:103-124` (out-of-window state days stop raising items, and its contract-pinned subject needs a WS-D change).

### 4.6 NOT DETERMINED in this pass

Stated rather than guessed. `api/src/surfaces/sync/sync.service.ts` (39 `attendance_record` hits) was **not read** — the offline outbox write path is inferred-safe under R4/R11 (every surviving command carries clocks, so it *writes* records rather than depending on them), but that is inference. `money/billing/invoices/service.ts` (17) and `money/billing/classification/writer.ts` (22) appeared in hit lists but were not read. Whether the live T-1 grid reads the `rm_attendance_day` view (`0802:97-128`, record-rooted) or its own query is undetermined; the contract shape at `packages/contracts/src/attendance/record.ts:858-862` is already R10-ready, which suggests it does not. Separately: whether dev's 172 work-day pure zeros are `مقترح` rows where a suggestion was recorded but no attendance happened, or `يدوي` rows where a supervisor typed a 0-hour manual entry — the **payment** consequence is the same either way, but the **UI** story differs, so WS-A should not treat them as one thing.

### 4.7 Decision for the plan

**R10's cut-over is not blocked by the holiday allowance; it is blocked by the SS day count and by the approval chain, and the plan's headline number measures the wrong population.** Three changes to the plan:

1. **Replace the "75 holiday-allowance days" figure in §12.3/§12.4b with the two-population split: 1066 reduced days (R10 keeps) vs 189 pure typed zeros (R10 abolishes).** Within the 189, the SS-relevant population is **172 work-day rows over 124 people** and the holiday-allowance population is **6 rows over 6 people**. The 75 is real but is mostly reduced days that R10 explicitly preserves, so planning against it overstates the holiday work and understates the SS work by ~29×. §12.3(a)'s "at least one effective segment" test is what makes the work-day rows the exposure — that clause is doing more damage than §12.4b's holiday sentence.
2. **Promote consumer 7 (`attendance_day_approval`) and consumer 6 to WS-A's own scope, ahead of WS-F.** Both are the "read only" approval payload work §21 already assigns to WS-A, but neither is named, and they are the only two blockers that must land *before* any zero record disappears rather than in the same pass. Consumer 27 shows the wire contracts are half-ready already — `packages/contracts/src/attendance/record.ts:858-862` models `attendance_record_id: id | null` — so WS-D's actual work is narrower than §21 implies, and WS-A's read model is the real gap.
3. **Give §12.4b's option (a) vs (b) choice an owner in WS-B.** It is a FK-shape decision (`day_classification` and `billing_classification` are both `NOT NULL REFERENCES attendance_record(id)`, verified live), and it gates consumers 1, 2, 5, 17 and 31 all at once. Option (a) — billing reads payroll's per-date holiday computation, which `compute.ts:463-465` already computes independently of any record — avoids the migration entirely and is available today. That is the cheaper default, and the plan should say so rather than leaving both options open across two workstreams.

One item belongs in WS-F's checklist as a guard, not a report: consumer 11 (`kernel/org/department.service.ts:260-270`) turns a *refusal* into an *allowance*. Nothing flags a weakening control in a data-retention spike, and it is one line to re-base.

---

## Cross-spike summary

| Spike | Headline | Plan action |
|---|---|---|
| 1 | **0** exempt titles priced monthly, **0** person-level; every cell is `uom='hour'`; **0/11** exempt contracts pass `isFixedPayExempt` today; `price_list_item.person_id` already exists | Drop `fixed_staff`; `roster_required` is the only case the data needs; the real WS-F schema is `quantity_basis` + the `classification_source` value; R13's marker already exists |
| 2 | All three person-scoped mechanisms exist; `segment_conflict` is a new *reason* on each. **"No override" needs a real code change** — `blocks_close` does not beat the override set | Three CHECK widenings (`review_queue_item`, `payslip`, `billing_line`) go to **WS-B**, currently unowned; add the two `overridden`-exemption sites |
| 3 | `rostering_shift_windows` is **not** boundary-half-aware: 74/74 boundary work days return a 12 h window for a 6 h day. TS derivation reuses SQL precedence; the null list is **10 new codes** | Reject windows whose length ≠ `rostering_seconds`; gate PH on `day_kind`, not window presence; build coverage-exception and `double_shift` fixtures (0 rows today) |
| 4 | **189** pure typed zeros, not 1255. SS exposure is **172 work-day rows / 124 people**, not 75 holidays. The FK cascade is the structural blocker | Reframe the census as reduced-day vs typed-zero; promote the approval chain to WS-A before WS-F; own §12.4b's option choice in WS-B |
