# Attendance approval chains: department and site overrides (PD-720)

**Status:** owner decision 10 Oct 2026; supersedes CR-1 and PD-651's "client scope only" rule.
**Base:** `docs/plans/attendance-approval-routing-gap-analysis.md` rev 4. Everything there still holds
unless this note changes it.

## 1. Business rule

- Attendance approval chains may be configured at three levels: **department**, **site**, **client**.
- For a daily sheet (department × day) the **effective chain** is the chain valid on the sheet date at the
  most specific level: department → site → client. A more specific chain **replaces** the inherited one
  completely: its own stations, number of stations and order. Stations are never merged across levels.
- The client chain is the default. It is no longer mandatory as such. What is mandatory is that **every
  department that carries attendance resolves to a valid effective chain** on each sheet date (F-9 restated).
- An effective chain that exists but is **invalid** (fails the §6.3 rules) is a configuration blocker. It
  **never falls back** to a less specific chain, because the override is deliberate configuration.
- Station rules are unchanged at every level: the first station is the required preparer, the final station
  is required, sequences are contiguous, client_rep roles are external and other roles are staff, and the
  preparer role needs `attendance.attendance_record.manage`.
- Chains stay dated (`[valid_from, valid_to)`). Versions of the **same** scope never overlap (existing EXCLUDE).
  Chains at **different** levels may overlap in time, because that is what an override is.

## 2. In-flight and completed approvals (no change to the pinning rule)

- An approval instance keeps the chain it started on (`approval_instance.chain_id`). Creating, forking,
  ending or removing a chain at any level never moves an in-flight instance and never invalidates a
  completed one. A configuration change is not a content change (F-11 is unchanged).
- A **new cycle** (a reopen, or F-11 invalidation) resolves the effective chain for the sheet date again, so
  it can land on a different chain than the previous cycle did.
- Payroll and billing gates are unchanged: a worker-day is approved only if its sheet's latest
  non-superseded instance is `completed` and the fingerprint matches. The only change is which chain the
  "no chain" blocker checks: the **effective** chain, not the client's chain.

## 3. Ending an override

- A site or department chain can be **ended** from a date (`valid_to`, which must be > `valid_from`).
  From that date the scope falls back to the next level. This uses the same dated mechanics as a fork.
- A site or department chain that **no approval instance references** can be **removed**. This fixes a
  mistaken override. Removal **archives** the chain (`archived_at`/`archived_by`; INV-10 forbids hard delete):
  an archived chain never resolves, is hidden from every chain read, and frees its dates for a new version of
  that scope (the overlap EXCLUDE ignores archived rows). A referenced chain can only be ended. `resolve()`
  locks the chain `FOR SHARE`, so an archive and a sign racing on one chain serialise.
- Client chains cannot be ended or removed (A-14 chain end stays out of scope, per the owner on 2 Oct).
- Both actions are audited and need `workflow.approval_chain.update`.

## 4. Design (single source of truth)

- **DB function** `attendance_effective_chain_id(p_legal_entity_id text, p_department_id text, p_date date)
  RETURNS text STABLE`: the department chain valid on the date, else the site chain for the department's
  site, else the client chain for the site's client, else NULL. Every SQL path that needs "the chain for a
  department-day" uses it: the `attendance_day_approval` view, coverage, portal `client_approval_enabled`,
  the escalation stats, and the TS resolver. Never re-implement the ladder in another query.
- `approval_chain.scope_kind` CHECK narrowed to `('client','site','department')`. Every chain is an
  attendance chain. `CHAIN_SCOPE_KINDS` in contracts shrinks to match. `legal_entity`/`work_package` chains
  and the legacy non-attendance specificity ladder (`resolve(..., attendanceOnly=false)`) are deleted.
- `ChainService.resolve({ legalEntityId, departmentId, entryDate }, tx?)`: no `attendanceOnly` flag, no
  `siteId`/`clientId`/`workPackageId` in the subject (the function derives them). It returns
  `{ chain, stations }` or throws `ChainNotResolved`, with details naming the level and scope that failed.
- `scope_ref` integrity (no polymorphic FK, so it is checked at save): client → `client`, not archived;
  site → `site`, not archived; department → `department` (not closed on `valid_from`). All belong to the
  caller's legal entity.
- Code that tests `scope_kind = 'client'` to mean "this is an attendance chain" (client-final attendance,
  batch, the 1122/1124/1133 view lineage) drops that test.

## 5. Read models

- **Coverage** (`GET /approval-chains/coverage`) becomes **per department**: active departments (open today,
  site not archived) whose effective chain today is `missing` or `invalid`, plus `ending_soon`. Ending soon
  means the effective chain ends within N days and **nothing resolves on its `valid_to`**, counting fallback.
  Rows carry the department, site and client ids and names, the reason, the effective chain id and level,
  and the `valid_to`.
- **Inheritance tree** (`GET /approval-chains/tree?client_id=&date=`): the client chain valid on the date,
  each site of the client (own chain or inherited), and each department (effective chain id, its level, its
  name, and whether it overrides an inherited chain). Computed from the DB function only.
- Chain warnings (`single_person_chain`) and `unstaffed_client_station_ids` are computed over the
  departments the chain **governs today**, meaning departments in its scope whose effective chain today is
  this chain. A chain that governs no department gets no warnings, and the tree shows that it governs none.
- Every chain read carries `scope_name_ar` (the client, site or department name) and `governed_department_count`.

## 6. UI

- **سلاسل الاعتماد** screen: per client, an inheritance tree with the client's default chain at the top, then
  sites, then departments. Each row shows a badge: «تتبع سلسلة العميل», «تتبع سلسلة الموقع», «سلسلة خاصة
  بالموقع» or «سلسلة خاصة بالقسم». A row that overrides says what it replaces («تحل محل سلسلة العميل»).
- Actions: «إنشاء سلسلة خاصة» on a site or department. It opens the editor prefilled with the inherited
  chain's stations and states the effect before saving: «من تاريخ X ستتبع الأقسام التالية هذه السلسلة: … ؛ الكشوف
  التي في مسار الاعتماد تبقى على سلسلتها». Also «إنهاء التخصيص» (end from a date) and «حذف» (only when unreferenced).
- The coverage panel lists departments, grouped by client, with the reason and a link that opens the right
  create action.
- **كشف الحضور اليومي**: shows which chain governs the sheet and its level («سلسلة الاعتماد: خاصة بالقسم — <name>»).
  The missing-chain error names the department, site and client.
- **إقفال الرواتب** and **بنود الفوترة**: the no-chain blocker names the department.
- No internal codes (A-14, PD-n, §n) and no raw ids in rendered text.

## 7. Tests (minimum)

- Resolution: department beats site beats client; dated fallback when an override ends; an invalid override
  does not fall back; a missing chain at every level is refused.
- Two departments of one client with different station counts and orders route differently end to end
  (sign → approve → complete), including a reject one step back along each path.
- Pinning: an override created after a sheet is signed does not move it; a reopen resolves the new chain.
- Payroll gate and billing gate: a department with a valid override and a completed instance is approved; a
  department whose override is invalid is blocked with `no_chain`, even when the client chain is valid.
- Coverage: missing, invalid, ending-soon with and without fallback.
- Tree: badges and sources for each level.
- Validation: unknown, archived or cross-tenant scope_ref; end and remove rules; overlap within a scope.
