# G-93 sick leave vs attendance — QA lane 3

**Run date:** 17 Oct 2026 · Asia/Amman

**Branch:** `qa/gd-verify-3` · **Build under test:** `89a1557f` (`issues/gd-integration`)

**Stack:** API `3753`, app `4953`
**Overall G-93 verdict:** **BLOCKED — environment**, with the conflict/hold/correction behavior verified. The target person computes once after correction, but the required freeze acceptance is unavailable because the run is halted for 22 unrelated negative-net items. The standalone sick-pay amount also differs by 0.0001 from the requested four-decimal oracle; see the precision note below.

## Environment

The fixed-build retest used a fresh clone of the Maint May world. Migration ran with an explicit `DATABASE_URL` and reached schema version 1295. Screens were driven with owning roles. The original source snapshots were not changed.

| QA database | Clone source | Use / schema |
|---|---|---|
| `tajwal_qa_gdv3_attfirst` | `tajwal_qa_maint05_202605_snap_world2` | Earlier lane run, migrated to 1295 |
| `tajwal_qa_gdv3_late` | `tajwal_qa_maint05_202605_snap_computed_r2` | Earlier date-eligibility check, migrated to 1295 |
| `tajwal_qa_gdv3_t1_smoke` | `tajwal_qa_maint05_202605_snap_world2` | Earlier shared T-1 action smoke, migrated to 1295 |
| `tajwal_qa_gdv3_attfirst_after_g93` | `tajwal_qa_gdv3_attfirst` | Earlier post-run snapshot |
| `tajwal_qa_gdv3_g93_r3` | `tajwal_qa_maint05_202605_snap_world2` | Fresh fixed-build Case 2 and Case 1 copy check, migrated to 1295 |

The fixed-build run used N12 as the sick-leave target and N25 for the Case 1 copy check. No real names or personal identifiers are retained. The department-head QA persona was added only to the run seed helper so the existing four-station daily-sheet chain could be exercised.

## Case results

| Case | Fixed-build verdict | Expected | Observed |
|---|---|---|---|
| 1. Attendance first | **VERIFIED — refusal-copy recheck** | Refuse while positive payable attendance overlaps; show exactly the sorted attended dates, actionable Arabic naming a real screen, no internal codes, and keep the request requested. | Fixed build refused N25's request with dates 2026-05-03 and 2026-05-04, named «شبكة الدوام الشهرية», included the neutral authorized-review guidance, and kept the request `requested`. One fixed-build outcome screenshot and SQL read-back are linked below. The full correct-one-day/retry/approve journey was completed earlier in this lane. |
| 2. Sick first, late T-5 import | **BLOCKED — environment** overall; core conflict behavior **VERIFIED**; exact amount **UNCERTAIN** | Keep imported attendance; create one conflict per date; halt the affected person at zero while peers compute; allow an audited human correction; auto-close conflicts; price sick leave once with zero basic attendance on those dates; freeze the resolved run. | T-5 kept four punches and created two pairs. T-7 showed one item per sick date, with no manual resolve/discard. Pre-correction payroll halted N12 at zero with no lines while 19 other people computed. The attendance manager reduced each device-origin day to zero payable hours through T-1; the device evidence stayed read-only. Both items auto-closed as `condition_cleared`, each with an audit row. Recompute produced one N12 slip, with zero basic seconds on both sick dates and one 16-hour sick-leave line. Freeze acceptance was blocked by 22 negative-net holds on other aliases. The stored leave line was 0.0001 above the standalone formula's four-decimal truncation; this is not marked as a strict oracle match. |
| 3. Rerun before/after resolution | **VERIFIED on earlier lane build; not repeated on 89a1557f** | Every pre-resolution version keeps the person at zero; after correction, the conflict closes and the person is priced once. | Earlier evidence shows pre-resolution N25 at zero with no lines and a post-correction sick-leave line of 38.7096. Payment start was blocked by a separate daily-sheet gate. |
| 4. Fixed-pay exempt control | **N/A — fixture** | Exempt punches do not block approval or payroll. | Earlier read-back found no monthly fingerprint-exempt person in the fixture. |
| 5. Closed-month protection | **N/A — fixture** | Late attendance remains evidence-only in a closed/proposed month. | Earlier read-back found no closed or proposed period in the fixture. |
| 6. Permissions / entity visibility | **Permission VERIFIED; cross-entity N/A — fixture** | A role without `payroll.leave.decide` cannot approve; items stay entity-scoped. | Earlier supervisor check showed no approval control. The fixture has one active entity only. |

## Case 2 — fixed-build trace

1. HR approved N12's clean two-day sick request before any late attendance was imported.
2. T-5 imported four fingerprint punches (two complete pairs). T-6 showed eight hours of device-origin attendance on each of 20 and 21 May.
3. T-7 showed one sick/attendance conflict for each date and no manual resolve/discard action. Both pre-resolution audit versions halted N12 at zero, with zero gross/net and no payslip lines; 19 other employees computed.
4. As the attendance manager, T-1 accepted two reasoned `adjustHours` reductions with `requireDeviceEvidence: true`. Each displayed zero payable hours, while the imported device evidence remained read-only.
5. T-7 then showed both items resolved by `condition_cleared`. SQL read-back found one auto-close audit row per date.
6. Recompute priced N12 once. Both attendance records still show 28,800 device seconds, but payable seconds and classified basic seconds are zero on the sick dates. P-4 shows one 57,600-second (16-hour) sick-leave line at the approved 100% tier. Its separate basic line is 4.6920; the two sick dates themselves have no basic seconds.
7. See the [structured final Case 2 summary](data/g93-case2-fixed-r3-final-summary.json) and [final SQL read-back](sql/1792250159379-g93-case2-r3-payment-freeze-review-readback.txt). A payment run was created after the daily-sheet blockers were cleared. It contains 42 slips: 20 computed (including N12) and 22 halted for negative net on N03, N05, N08, N09, N13, N17, N19, N22, N24, N26, N27, N28, N30, N31, N33, N34, N35, N36, N37, N38, N40 and N42. The run status is `halted` / `محجوب`; N12's own slip is computed.

### Independent price and precision

The explicit sick-day arithmetic is `2 × 8h × ($400 ÷ 248h) = $25.8064516129`. Under PRD-INV-6's ordinary four-decimal truncation, that standalone value is **$25.8064**, matching the requested oracle.

The P-4/SQL leave line is **$25.8065**, with `exact_amount = 25.80653372434017595307`. PD-767 says the final basic/paid-leave line carries the month-level remainder; that carry explains why the stored line is not the standalone result. Since the requested oracle explicitly names $25.8064, the line-price comparison is classified **uncertain**, not silently treated as a match. The attendance and classification read-backs independently confirm zero basic seconds on 20–21 May. Evidence: [payment SQL read-back](sql/1792250159379-g93-case2-r3-payment-freeze-review-readback.txt), [post-correction P-4](screenshots/g93-case2-fixed-r3-post-correction-p4.png), and [target payment review](screenshots/g93-case2-fixed-r3-p4-payment-run-review.png).

### Blocker and freeze result

The first post-correction payment-start attempt returned 409 `BlockingItems`: one `unapproved_days` blocker, `no_sheet`, for 20 and 21 May, owned by payroll accountant («محاسب رواتب»). A real operator could clear that gate through T-2, so the configured chain was completed through the UI: site supervisor → department head → HR → client representative. Each station returned HTTP 200. This changed sheet approval only; N12's approved leave, imported punches, zero-payable reductions, and conflict resolutions remained intact.

The fixed-build Case 1 spot check added N25 attendance on 3–4 May to this clone. After the 20–21 May sheets were approved, the next payment attempt exposed the corresponding `no_sheet` blocker on 3–4 May; those two sheets were also approved through the same configured chain. The final SQL read-back shows all four sheets locked/completed.

Payment start then succeeded, but the run was halted by the 22 other negative-net slips. P-4 offers carry-forward, company-absorbed, and documented-suspension decisions, each requiring a reason and a second user's approval/application. Those are financial choices for unrelated employees; choosing one without payroll direction would change unrelated outcomes. The documented-suspension option itself leaves an amount open for a later decision. We left all 22 unchanged.

P-2 did not expose a freeze control for the halted run. The shared API probe captured the service refusal directly: HTTP 409 `ValidationFailed`, Arabic message `لا يمكن تجميد إلا نسخة دفع مكتملة`, and SQL confirms the run remains `halted`. An acceptance could not be paired on this run without resolving the 22 unrelated negative-net cases and recomputing. The freeze subcheck is **BLOCKED — environment**; no G-93 conflict remains open.

Evidence: [N12 sick request approval](screenshots/g93-case2-fixed-r3-sick-approved.png), [T-5 import](screenshots/g93-case2-fixed-r3-fingerprint-imported.png), [T-7 conflicts](screenshots/g93-case2-fixed-r3-t7-conflict-1.png) / [second date](screenshots/g93-case2-fixed-r3-t7-conflict-2.png), [pre-correction P-2 halt](screenshots/g93-case2-fixed-r3-p2-audit-conflict-halt.png), [T-1 corrections](screenshots/g93-case2-fixed-r3-t1-zero-hour-20.png) / [second date](screenshots/g93-case2-fixed-r3-t1-zero-hour-21.png), [auto-closed conflicts](screenshots/g93-case2-fixed-r3-t7-after-correction.png), [post-correction compute](screenshots/g93-case2-fixed-r3-post-correction-compute.png), [negative-net blockers](screenshots/g93-case2-fixed-r3-payment-run-blockers.png), [freeze API refusal](screenshots/g93-case2-fixed-r3-payment-freeze-api-refusal.png), and [fixed-build Case 1 refusal copy](screenshots/g93-case1-fixed-r3-refusal-copy.png).

Full sanitized traces cover Case 2 import, resolution/recompute, payment and freeze review, and the Case 1 copy check: `traces/g93-case2-fixed-r3-import-role-1.zip`–`role-4.zip`, `traces/g93-case2-fixed-r3-resume-role-1.zip`–`role-3.zip`, `traces/g93-case2-fixed-r3-payment-freeze-review-role-payroll.zip`, and `traces/g93-case1-fixed-r3-refusal-copy-role-1.zip`–`role-2.zip`.

## Case 1 — fixed-build refusal copy

Exact P-5 copy: «لا يمكن اعتماد الإجازة المرضية: يوجد حضور مسجّل في الأيام 2026-05-03، 2026-05-04. صحّح الحضور من شبكة الدوام الشهرية ثم أعد المحاولة. وإذا كان الحضور صحيحاً، فتواصل مع المسؤول المخوّل لمراجعة الحالة.» The date list is sorted and exact; the message names the monthly attendance grid, contains no internal codes, and the request stays `requested`. See [screenshot](screenshots/g93-case1-fixed-r3-refusal-copy.png) and [SQL read-back](sql/1792248458036-g93-case1-fixed-r3-refusal-readback.txt).

## Classification and proposed GAPS row

The freeze **BLOCKED** result is **environment**, not a G-93 product failure: the run cannot freeze while 22 unrelated employees remain halted for `صافي سالب`. The line-price comparison is **uncertain** because the supplied standalone $25.8064 oracle and PD-767's month-level remainder carry produce different four-decimal line values. Core sick/attendance conflict, zero-pay hold, audited T-1 resolution, auto-close, and no-basic-on-sick-dates checks pass.

Proposed register row text (not applied to `qa/coverage/GAPS.md`):

```text
G-93 | BLOCKED — environment; price precision UNCERTAIN | On build 89a1557f, sick-first late T-5 attendance is retained, creates one T-7 conflict per date, halts N12 at zero, and is resolved only by audited T-1 payable-hours reductions; recompute leaves zero basic seconds on both sick dates and one 16-hour sick-leave line. The standalone BR-10b/PD-760 oracle truncates to 25.8064, while P-4 stores 25.8065 with PD-767 remainder carry. Freeze API refusal is 409 ValidationFailed because the payment run is halted by 22 unrelated negative-net items. No G-93 item remains open; clarify the line-price oracle and recompute and retry freeze after authorized negative-net decisions.
```

## Shared action change and verification

Added `p2.probeFreezeRefusal` to `tools/e2e/actions/p2.ts` for a same-session API refusal when P-2 hides the freeze control. It asserts status, domain code, optional details reason, and Arabic copy. The existing `probeStaleFreezeRefusal` name remains as a compatibility wrapper. Updated `tools/e2e/ACTIONS.md` and the existing `p2-recompute-allowance` smoke to exercise the generic action.

The browser scenarios reused `p5.approveRequest`, `t5.uploadPreview`/`confirmImport`/`readCleaningReport`, `t1.adjustHours`, `t7.listQueueByKind`/`openItem`, `p2.runPayroll`/`startPayment`/`freezeRun`/`probeFreezeRefusal`, `p4.readPayslip`/`inspectNegativeNetDecision`, and the T-2/T-16/C-1 approval actions. The T-1 adjustment used the fixed-build device-evidence option; no app code or product data was changed.

Verification: `pnpm -C tools/e2e actions:smoke -- --only p2-recompute-allowance` — **PASS**; `pnpm -C tools/e2e typecheck` — **PASS**. The actual fixed-build API probe returned the expected 409 and Arabic message. Freeze acceptance was not verified because the run remains halted. A direct `freezeRun` UI attempt waited for a hidden control; the subsequent API probe established the service-level refusal.

## GitNexus impact

Before editing the existing P-2 freeze-probe function, GitNexus reported **LOW** upstream risk: one direct caller in the P-2 smoke, no affected execution processes, one module. The generic action reuses the same scoped run selection and same-session API route. Final `detect-changes --scope all --repo .` reported 10 changed files, 14 symbols, 0 affected processes, LOW risk. `git diff --check` passed after the final review.

## Lane metrics

Final lane metrics for all six cases, including this fixed-build continuation: `gpt-6-luna/max`, 125 minutes, 752 shell commands, 126 non-zero exits, 69 script reruns, 14 scripts created and 15 retained (0 SQL scripts), 10 scripts edited after creation, 10 shared action files touched, and 40 named actions used. The run folder has 86 screenshots, 30 traces and 14 data files for six business cases (125 commands per case). The run scripts contain zero direct Playwright selector calls. Non-zero commands include setup, expected refusals, diagnostics and harness retries; they are not failed business cases. Raw output: [lane-metrics-fixed-r3.json](data/lane-metrics-fixed-r3.json). Benchmark row: [QA performance benchmark](../../../../../QA-PERFORMANCE-BENCHMARK.md).
