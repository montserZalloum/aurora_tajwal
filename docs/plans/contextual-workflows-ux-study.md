# Contextual workflows — repository UX study

**Status: investigation and proposed design only. No implementation is authorized by this report.**  
**Reviewed:** 26 September 2026. **Application:** Tajwal.  
**Output boundary:** this Markdown file only; no product, test, configuration, dependency, database, or existing-document changes; no commit or push.

## Executive recommendation

Prioritize **reliable task handoffs with explicit record identity and a recoverable return**, then place a small number of focused operations beside the information they change. The largest confirmed problems are not the sidebar hierarchy:

1. **A source knows the exact problem, but the destination forgets it.** Payroll and import screens already construct queue-item links, yet T-7 does not consume their item/kind parameters. T-13 has a queue item ID but links to the general queue. T-5 additionally uses an unregistered queue path.
2. **Related work restarts selection.** Invoice correction and supersede handoffs discard the selected invoice. Employee attendance, payslip and advance screens make their own person selections. Roster assignment creation starts with an empty person despite a contract already being available in employee work.
3. **Returning does not reliably restore the worklist.** E-1 filters are local state; only paging is URL-backed. E-2 tabs are local. A correct record link alone will not preserve a search, tab, selected row, or the originating period.
4. **Some apparent navigation problems need capability work first.** E-6's real HTTP endpoint returns an empty financial-account envelope. RP-4 reads real audit events through seeded entity selectors. These are not ready-made destinations merely awaiting buttons.

Use the existing **Global Work Context plan** as the single source for context precedence, URL state, history, account isolation and dirty-state rules. Contextual actions should carry explicit task targets into that system. They should not introduce a second global selection store.

**Preserve:** the sidebar for starting different work; dedicated pages for complex pricing, payroll, approval, invoice and roster decisions; server authorization, field masking, dated associations, source evidence, audit behavior, and approval separation. Keep only relevant actions beside a section or row; put occasional actions in a compact secondary menu. Search, favorites and a command palette may supplement this work later, but cannot repair missing task identity or unsafe defaults.

The user's tag example is **already a strength in the current application**: E-2 can assign an existing contract tag and end its dated membership through the same `TagMembershipModal` as A-16. Do not build a duplicate version. Remaining tag opportunities are A-16's raw-reference entry and, only after validation, carefully scoped bulk membership work.

## Review coverage

### Method and evidence limits

- Started from `app/src/nav/screens.ts:66`, checked actual route mounting in `app/src/App.tsx:9`, authentication interception in `app/src/api/AuthBoundary.tsx:69`, and invitation path construction in `app/src/lib/invitation-link.ts:16`.
- Inventoried **84 registered screen routes**, including E-2, which is hidden from the sidebar. Also accounted for Home, the Login surface, AcceptInvitation, and the wildcard redirect. Appendix A lists every registered route and the depth of this review. There is no separate `/login` route in `App.tsx`; Login replaces the app at the requested location when authentication fails.
- Scanned every registered page's source for local state, navigation, dialogs/drawers and actions. Deep review means the **specified workflow**, supporting hooks and selected server boundaries were examined; it does not mean every behavior on that screen was audited. Other rows are explicitly partial. Full end-to-end business coverage is not claimed.
- Used **GitNexus**, bound to `/Users/montaser/projects/corex-customers/tajwal` rather than another same-named worktree. `list_repos` completed its one page (21 entries). MCP graph reads failed because the reader supported storage version 41 while this index used 42. The repository CLI (`rtk proxy node .gitnexus/run.cjs … --repo .`, version 1.6.12) successfully supplied graph context and queries.
- Useful graph results included `TagMembershipModal` → E-2/A-16 callers and membership hooks; T-7 `Screen` → queue detail/action hooks; `B02InvoiceBuilder` → invoice, correction and contract hooks; R-5 `Screen` → assignment hooks and `NewAssignmentForm`; P-6 `Screen` → advance operations; `useAudit` → RP-4; `useMapBadgeSighting` → E-4. Graph process examples included `B02InvoiceBuilder → AllContractsList` and `B02InvoiceBuilder → WorkPackages`. Broad concept queries returned mostly definitions; source inspection, not those rankings, established behavior. Some graph edges on generic `get` names were visibly ambiguous and were not treated as proof of cross-module calls.
- Initial index status: indexed commit `077be05`, matching HEAD, with two QA-file content differences. During this investigation another actor advanced HEAD; later graph calls reported three commits behind, and a read of HEAD returned `457c7b8569cb3d1f5ac30263bf931b573c8e7dbe`. Existing edits were present at the start. **This is a live-working-tree source study, not a reproducible frozen release audit.** The index was not rebuilt because the user restricted writes to this report. Important conclusions were verified against actual source, including newer employee wage editing and badge reprocessing behavior.
- Before creating the report, GitNexus impact on its path returned **UNKNOWN / target not found**. File existence was separately checked: this is a new document, not an indexed code symbol. No callers or processes can be inferred from that response; no application symbol was edited. No commit was made, so no pre-commit graph-change claim is made.
- No live application session was exercised. No runtime measurements, database inspection or writes, broad test campaign, or workflow execution was performed. Existing test bodies were read as evidence of intended contracts, **not reported as passing tests**. Keyboard, touch, RTL layout, focus restoration and actual browser Back behavior need a later browser walk.

### Deep workflow sample

| Area | Work examined closely | Boundaries / limitations |
|---|---|---|
| Employee | E-1 search → drawer/file/contracts; E-2 contract tags, section state, sensitive wage fields; E-3 contract actions; E-4 badge focus/return; E-6 endpoint and empty state | No complete onboarding, merge, EOS or opening-balance audit |
| Attendance | T-4 person/month selection; T-5 quarantine → mapping/queue; T-7 detail/actions/reference entry; T-13 queue handoff | Every queue kind's resolver and all attendance calculations were not traced |
| Roster | R-5 new assignment, contract/date/pattern choice, split/open service semantics; R-2/R-3 handoffs sampled | No complete flip, annual plan or projection audit |
| Payroll | P-2 halted rows; P-11 readiness/queue/rerun handoffs; P-6 person selection/request boundaries; P-4 selection sampled | No complete accounting, settlement, recovery, SS or file-generation audit |
| Billing | B-1 missing-rate/classification presentation; B-2 preview/issue/correction; B-6 correction/approval/supersede; A-4 pricing selection | Invoice/credit-note server guards sampled; all rate precedence and audit-event emission paths not exhaustively verified |
| Shared/admin | A-16 membership input; route gates, paging, person picker, modal/drawer, screen help; RP-4 entity/audit query | Scope questions below remain unresolved; not a security certification |
| Portals/bulk | C-1 expected-count/view-receipt batch approval, S-1 contextual request, N-1 link routing, E-8 preview and T-1 paste preview sampled | Read-only code sampling; external scopes and offline replay not dynamically validated |

### Documentation and test reconciliation

Read `docs/plans/global-work-context-plan.md` in full, including settled decisions, module prerequisites, HP-1 and CH-1. Reviewed relevant pagination wire-check rows, operations-guide notes/open questions, and the existing QA improvement notes UX-001/UX-002. Sampled tests include:

- `app/test/pages/e02.spec.tsx:1982`: exact contract tag, required reason, membership ending, hidden controls without grant.
- `app/test/pages/t05.spec.tsx:1110`: badge + device + batch return path and permission-gated E-4 link.
- `app/test/pages/e04.spec.tsx:1155`: focused sighting and missing-target scenarios; mapping scenarios at `:1202` and manual mapping at `:1458` were inspected by test inventory.
- `app/test/pages/b06.spec.tsx:308` and `api/test/gates/p7/credit-note-second-approver.spec.ts:95`: preparer cannot approve their own note; issuance needs approval.
- T-7 action/pagination tests (`app/test/pages/t07.spec.tsx:725`) and B-2 preview/link tests (`app/test/pages/b02.spec.tsx:295`, `:360`) were sampled. A test that asserts a link exists does not demonstrate that the receiving route restores the right task.

| Existing document statement | Current evidence / treatment in this study |
|---|---|
| Global context is planned, not implemented | Preserve that status. `app/src/App.tsx:9`, `app/src/nav/screens.ts:6` and the reviewed local state do not implement the proposed shared resolver. D-1…D-12 remain design constraints, not authorization. |
| Billing pages are disconnected / B-7 unwritten (global plan §6.9) | Outdated for this checkout: B-1/B-2/B-6 use live hooks; B-7 includes acceptance preview/confirmation (`B07Quotations.tsx:436`, `:502`). Re-baseline Dep-2 before implementation; do not defer all billing work on that old statement. |
| E-9 and RP-1…3 depend on real data integration | Still applicable to the inspected UI: seed imports in `E09OpeningBalances.tsx:13`, `RP1ReportDesigner.tsx:15`, and seeded catalogues/workflows in RP-2/RP-3. These were not explored as production workflow destinations. |
| E-6 receives phase-5 financial data | The endpoint still constructs empty sections (`api/src/kernel/identity/person.controller.ts:244`). A real request is not evidence of a completed read model. |
| Unknown badge requires mapping followed by batch rerun | T-7 still says this (`T07ReviewQueues.tsx:575`), but E-4 now displays automatic reprocess results and requests a rerun only for pending/unprocessed batches (`E04IdMapping.tsx:77`). Use the server outcome. |
| UX-002 / E2E-007: no registered-wage input | Historical observation, not current fact: E-2 now has the input, enrollment date and missing-wage callout (`E02EmployeeFile.tsx:771`). The remaining opportunity is a targeted handoff from the halted payroll row. |
| R-5 has no first-assignment screen (old operations note) | Already resolved in `docs/operations-guide/OPEN_QUESTIONS.md` Q-29 and current `R05AssignmentTimeline.tsx:149`. Recommend context reuse, not a new assignment operation. |
| HP-1 portal scope and CH-1 payment-file semantics | Keep as separately owned dependencies from global plan §8. This study does not declare them fixed or reclassify CH-1 as a bug. No month/person-scoped payment-generation shortcut is proposed. |

## Existing strengths worth reusing

1. **One operation, multiple contextual entry points.** E-2's contract-tag picker filters incompatible/retired/already-applied tags (`E02EmployeeFile.tsx:255`), finds the exact membership before ending it (`:248`), and shares `TagMembershipModal.tsx:29` with A-16. The modal collects a date/reason; hooks invalidate membership and person reads (`app/src/api/tags.ts:139`). This is the best existing model for reuse.
2. **A focused destination can be better than embedding.** T-5 passes the actual badge, device and batch return path to E-4 (`T05ImportConsole.tsx:394`). E-4 validates its return path, focuses the sighting and explains missing or reprocessed data (`E04IdMapping.tsx:133`, `:170`, `:331`). Improve its return-state completeness; preserve its identity disambiguation.
3. **Contextual explanation and recovery exist.** `ClassificationCoverageCallout.tsx:27` takes explicit targets/period, gates execution on `classification.run.execute`, shows queued/running/failed states and refreshes coverage. A-12's server-supplied fix link (`A12Completeness.tsx:237`) opens the relevant rule editor; B-5 similarly links source rules (`B05BillingSheet.tsx:84`). Extend this pattern by cause, not by placing a generic “fix” mutation beside every warning.
4. **Local inspection already keeps users in their work.** E-1 employee drawer, T-4 day drawer, R-5 assignment drawers, P-6 installment drawer, B-1 number trace, and N-1 notification drawer provide existing interaction structures. They are not automatically reusable forms: many are coupled to their page's state.
5. **Meaningful bulk patterns exist.** T-1 paste has a preview, expected change count and stale/expired rejection (`T01/PasteConfirmModal.tsx:66`); E-8 uses a preview hash (`E08Mobilization.tsx:326`); C-1 sends exact scope, expected count and view receipt (`C01ClientDaily.tsx:137`). Reuse these principles rather than looping individual writes without a result model.
6. **Self-service already groups work around the person.** S-1's advance tab can request an advance beside its list (`S01EmployeePortal.tsx:419`). This is a product pattern, not permission to call staff endpoints from self-service.
7. **Useful shared building blocks exist.** `PersonPicker.tsx:36` searches the server and retains an off-page selected person's label; `keepPreviousWithin` avoids displaying a previous parent's rows (`api/query-plumbing.ts:57`). `ScreenHelp.tsx:8` and R-8 help provide simple Arabic explanations without moving away. Modal/Drawer visuals exist, but their inspected implementation (`ui/Modal.tsx:17`, `:50`) does not itself provide a focus trap, Escape handling or dirty guard; do not assume those requirements are solved.

## Prioritized opportunities

Priority reflects evidenced disconnection and feasible task completion, **not measured frequency**. Complexity: S = a bounded route/state change; M = several adapters or UI extraction; L = read model, batch support or substantial workflow design. Risk refers to implementing the recommendation, not a claim that existing behavior has caused loss.

| ID | Opportunity | Priority | Preferred pattern | Complexity / risk | Confidence |
|---|---|---|---|---|---|
| CW-01 | Open the exact queue item and return to its source | P1 | Context-preserving link → existing detail pane | M / medium | High |
| CW-02 | Continue badge resolution from the queue with its evidence | P1 | Focused E-4 handoff + truthful completion state | S–M / medium | High |
| CW-03 | Follow one employee into attendance, payslip and advance work | P1 | Section links; focused request dialog later | M / medium; E-6 dependency large | High |
| CW-04 | Resolve a halted payroll cause and resume the same period | P1 | Cause-specific link; explicit rerun on return | M / high correctness sensitivity | High for sampled wage case |
| CW-05 | Carry invoice identity through correction and supersede | P1 | Existing dedicated page + focused wizard | M / high financial sensitivity | High |
| CW-06 | Assign a roster from the employment contract being reviewed | P2 | Contextual drawer or prefilled R-5 page | M / medium–high | High gap; medium placement confidence |
| CW-07 | Replace tag management's raw references with entity selection | P2 | Small typed subject picker + shared modal | M / medium; scope prerequisite | High |
| CW-08 | Turn billing blockers into precise resolution handoffs | P2 | Diagnosis panel + dedicated editor link | M–L / high pricing sensitivity | High gap; medium routing confidence |
| CW-09 | Inspect the actual record's audit history | P2, gated | Read-only drawer / exact RP-4 link | M–L / high disclosure sensitivity | High gap; scope unresolved |
| CW-10 | Support repeated contract-tag assignment only if demand is confirmed | P3 | Previewed bulk association workflow | L / high fan-out risk | Hypothesis for demand |

### CW-01 — Open the exact queue item, not a fresh queue search

**Goal / start.** Investigate the blocking item visible in P-2 `/payroll/run`, P-11 `/payroll/close`, P-1 `/payroll/cycle-dashboard`, T-13 `/attendance/roster-mismatch`, or T-5 `/attendance/import`.

**Confirmed journey and friction.** P-2 sends `?item=…` (`P02PayrollRun.tsx:389`); P-11 sends `?kind=…&queue_item_id=…` (`P11Close.tsx:320`); T-13 discards its `review_queue_item_id` (`T13RosterMismatch.tsx:124`). T-7 initializes kind and item locally, defaults to the first returned kind and never reads these URL keys (`T07ReviewQueues.tsx:129`, `:185`). The user therefore receives a general queue and must locate the known item again. T-5's `/attendance/review-queues?item=…` (`T05ImportConsole.tsx:384`) is additionally absent from the registry: the real path is **`/attendance/queues`** (`nav/screens.ts:122`), so `App.tsx:15` redirects the wrong path to Home. P-2/P-11's `/attendance/queues` path is valid; their defect is lost destination state, not a nonexistent route.

**Proposed journey / alternatives.** Keep T-7 as the review workspace. Every source opens its precise authorized item in the existing detail pane. Normalize item aliases at the destination; use the registry path in link construction. A link is preferable to embedding every queue-specific review workflow in every payroll/attendance screen. A later compact read-only preview is optional, not necessary for completion.

**Context / lifecycle.** Carry the item ID, optional kind hint, and source visit return reference. Preserve source department, month, filters, page and row focus. Fetch item detail independently of the visible list page; a record need not be on page 1 to open. The detail's actual kind wins over a conflicting hint, with a notice. If the item is closed, show its current state; if missing or unauthorized, show an unavailable state with Return and no first-item substitution. Cancel/Back changes nothing. After resolution, refresh source blockers and return to the same period; do not automatically rerun or close it.

**Permissions / correctness.** T-7 and all reviewed queue handlers use `attendance.queue.manage`, not an invented read grant (`queues/queue.controller.ts:50`). Scope-filtered detail reads and 404 behavior are in `queue.service.ts:142`; resolve validates admissibility (`:226`) and the action wrapper audits (`:365`). A source's payroll permission does not imply queue access. Show an accessible owner/escalation explanation when the destination is unavailable; do not expose a blocked link as the sole recovery route. Preserve closed-period restrictions and server-provided admissible resolutions.

**Reuse / missing support.** Reuse `useReviewQueueItem`, existing payload renderers, actions and cache invalidation. Add URL interpretation and alias validation, direct-item loading independent of list defaults, permission-aware source links and return restoration. Department is supported by `useReviewQueue` (`app/src/api/queues.ts:125`); a month filter is not in that hook's contract. Do not promise a period-filtered queue without an additive backend contract. Exact item navigation needs no new resolve operation.

**Benefit / cost / confidence.** Removes a known second lookup and repairs a dead destination. M complexity, medium navigation risk; high confidence from both source and receiver. Depends on global-plan PR-T2 plus its URL/history foundation. Validate whether operators prefer returning after each resolution or staying in the queue for the next item; offer an explicit Return in either case.

### CW-02 — Carry unknown-badge evidence into mapping and report the actual outcome

**Goal / start.** Resolve `unknown_badge` from a selected T-7 queue item.

**Confirmed friction.** T-7 explains mapping and rerunning but links to bare E-4 and T-5 routes (`T07ReviewQueues.tsx:575`). T-5 already implements the better handoff with badge/device/batch (`T05ImportConsole.tsx:394`). E-4 has focused query handling (`E04IdMapping.tsx:170`) and a richer completion result: successful mapping may automatically reprocess punches; only pending batches need rerun (`:77`). The queue's blanket rerun instruction is now stale.

**Proposed journey / alternatives.** “Map this badge” opens E-4 focused on the badge and device, with the source item retained. Keep the dedicated identity screen because date validity, same-name candidates, foreign badges and duplicate holders need deliberate review. Do not compress mapping to a one-click “resolve,” and do not pick an employee from incidental global context. For other T-7 actions currently collecting a raw `resolution_ref` (`T07ReviewQueues.tsx:279`), first identify the owning workflow; only add an entity picker where the reference genuinely represents an existing authorized entity.

**Context / lifecycle.** Carry `badge`, `device`, batch ID if available and a source return reference. Show the observed date as evidence, not an automatically accepted validity date. Cancel restores the selected queue item. Success displays mapped identity and server reprocess counts; refresh the queue before describing it as resolved. For pending batches, offer their exact import destination only if accessible. Keep Back/Return available even when no rerun is needed. E-4 currently labels its return link “Return to batch”; generalizing it to a queue source requires a source-aware label, not blindly reusing that text.

**Permissions / correctness.** Require E-4's `identity.unresolved_badge.read` to open it and the mapping operation's actual write grant for submission. Independently require `attendance.import.run` for an import/rerun destination. Preserve explicit candidate selection, validity, conflict handling and idempotency from `useMapBadgeSighting` (`app/src/api/identity.ts:888`) and the mapping tests (`app/test/pages/e04.spec.tsx:1268`). Opening the workflow is not permission to resolve a queue item manually; its authoritative lifecycle remains the mapping/reprocessing service. A complete server-side scope audit of mapping was not performed and remains an integration gate.

**Reuse / missing support.** Reuse E-4 focus, mapping dialog and outcome display; do not copy the form. Need an evidence-to-destination adapter, generalized return label, and queue refresh. Confirm that every eligible item supplies badge/device/batch in a stable payload; where absent, add typed evidence support or a clearly explained manual lookup rather than inventing values.

**Benefit / cost / confidence.** Removes repeated badge/device/batch searching and unnecessary reruns. S–M, medium identity risk. High confidence for the disconnected link and stale guidance; payload completeness needs validation. Depends on CW-01 return behavior. No runtime savings measured.

### CW-03 — Continue employee work without searching for the same person

**Goal / start.** From E-2 `/employee/file?id=…` or E-1's selected employee, inspect that person's attendance/pay or request an advance; from a real financial record, continue its related task.

**Confirmed friction.** E-1/E-2 offer contextual contract links (`E01EmployeeList.tsx:368`, `E02EmployeeFile.tsx:726`). The inspected links do not lead to E-6, despite E-6's empty-state text telling the user to open it from E-1/E-2 (`E06FinancialAccount.tsx:162`). T-4 starts with no person (`T04EmployeeMonth.tsx:185`); P-4 starts with local selection and may fall back to the first person (`P04Payslip.tsx:240`); P-6 does not pass a person filter to its list and its request dialog falls back to the first person (`P06Advances.tsx:116`, `:178`). Navigation drops a known identity and invites a second lookup or an unintended target.

**Proposed journey / alternatives.** Place “Attendance for this employee” near employment/attendance information and a small pay/advance menu near the financial section. Link to T-4/P-4/P-6 with the exact person and supported period. Retain their dedicated comparison and approval workspaces. A short “Request advance” dialog could later be extracted for contextual use; approval, recovery and write-off remain in P-6. Do not place every employee-related screen in the profile header.

**Context / lifecycle.** Standardize explicit `person` with legacy `id` accepted. Carry calendar `period` to attendance/payslip where meaningful; preserve P-4 run/version and contract tab on return if explicitly selected. Do not turn an accounting-period ID or free-date cycle into a calendar month. Show a verified name/job number even when the person is absent from the first catalogue page. Capture source tab/filter/page/selection. Cancel a request leaves E-2 edits intact; success refreshes the relevant request list and reports **requested**, not approved or paid. A changed/merged/unavailable person must be revalidated; never substitute the first person.

**Permissions / correctness.** T-4 needs `attendance.attendance_record.read`; P-4 needs `payroll.payslip.read`; P-6 list needs `payroll.advance.read`; request needs `payroll.advance.request`. Review, approval, voucher, disbursement and write-off have separate permissions (`payroll-advance.controller.ts:55`). Person lookup scope and sensitive field masking remain authoritative. A read-only reader must not acquire an edit path just because they can see the file. Self-service keeps its own endpoints and server-bound identity.

**Reuse / missing support.** Reuse `PersonPicker` and existing person/month and payslip hooks. `useAdvances` already accepts `person` (`app/src/api/advances.ts:87`). Destination URL adapters, exact selected-record loading, permission-gated links and source restoration are missing. P-6's request dialog is page-local; extraction needs explicit target/close/success inputs and must remove the unrelated first-row default.

**Critical dependency: E-6 is not a trustworthy financial hub yet.** `PersonController.financialAccount` returns `current_advance: null`, empty advances/ledger/leave and zero suspense (`api/src/kernel/identity/person.controller.ts:244`). Do not promote its apparent zero balances or build “resolve this outstanding balance” around them. Connecting its read model is separate substantive work. Pilot T-4/P-4/P-6 against their actual APIs; defer E-6 financial-summary integration.

**Benefit / cost / confidence.** Removes repeated employee lookup and makes target identity visible. M / medium; E-6 requires larger backend work. High confidence; validate which two or three destinations deserve prominence. Depends on global-plan WP-5/WP-6 and FB-1/FB-2, not a competing context mechanism.

### CW-04 — Resolve the actual payroll halt, then resume the same period

**Goal / start.** From a halted slip in P-2 or a blocker in P-11, correct the named cause and finish payroll readiness.

**Confirmed friction.** P-2 has person IDs/names but uses the presence of `queue_item_id` to offer a link; otherwise it prints “no queue item” (`P02PayrollRun.tsx:375`). P-11's halted-slip action goes to bare `/payroll/run` (`P11Close.tsx:330`), and its period selection can fall back to `periods[0]` if the explicit tuple is not found (`:159`, `:186`). These are incomplete repair journeys. The wage case is now actionable in E-2: editable registered wage, enrollment date and missing-value callout exist (`E02EmployeeFile.tsx:771`). The historical UX-002 report is not evidence that this input is still missing.

**Proposed journey / alternatives.** Map a known halt reason to its actual resolution screen. For `ss_pot_missing`, offer the specific employee's compliance section to an authorized editor. After saving, return to the original P-2/P-11 department/month and offer a deliberate rerun/refresh. Use the dedicated profile for sensitive source data; a generic inline amount field on the halt row would obscure field visibility, reason requirements and the difference between registered wage and actual pay. Classification gaps should reuse the existing classification readiness action rather than a new universal “fix all” control.

**Context / lifecycle.** Carry person, halt cause, source run, exact department/month and source visit. A proposed E-2 `section=compliance` parameter needs implementation; it is not currently read. Do not inherit the month as a wage effective date. Snapshot write target and show the return period. Cancel returns with no run/close action. On save, refetch evidence, show if the halt persists, and let the user explicitly rerun. Never automatically approve close, withdraw an approval, override a blocker or reopen a period. If the linked period is outside the loaded page/window, resolve it explicitly or show unavailable; do not fall back to another row.

**Permissions / correctness.** E-2 route access alone is insufficient: the source field must be visible/editable and the person-update grant must permit the change. Preserve `SensitiveField`, `reasonedChanges` and existing update body/audit path (`E02EmployeeFile.tsx:79`, `:157`, `:285`). Preserve payroll compute and close-specific permissions, closed-period rules and two-actor requirements. If the operator cannot edit the source, show a safe owner/action explanation without exposing a masked wage. Never infer registered wage from salary arithmetic.

**Reuse / missing support.** Existing E-2 update form and P-11 classification request controls are reusable at the operation level. Add a typed halt-to-action mapping and focused E-2 section; carry the run context back. P-2 has a person on its halt rows, but P-11's blocking schema only guarantees queue ID/kind/optional halt reason (`packages/contracts/src/payroll/periods.ts:118`); it may need a typed subject reference or a detail lookup. Do not synthesize a person from display text.

**Benefit / cost / confidence.** Converts a dead-end warning into a complete recovery path and avoids reselecting payroll scope. M, high correctness sensitivity. High confidence for sampled wage/queue paths; other halt kinds need separate analysis. Depends on global-plan PR-P1/PR-P2 and current close work settling before implementation. Validate ownership and exact editable-field policy per grant.

### CW-05 — Correct or supersede the invoice already under review

**Goal / start.** From B-2 `/billing/invoice-builder`, correct its issued invoice; from a supersede note in B-6 `/billing/credit-notes`, continue approval on that invoice.

**Confirmed friction.** B-2 sends the user to bare `/billing/credit-notes` (`B02InvoiceBuilder.tsx:361`). B-6 initializes invoice/note/line selection empty and loads broad lists (`B06CreditNotes.tsx:96`, `:106`); its correction wizard asks for the invoice again (`:395`). A supersede note links back to bare B-2 (`:347`), where contract selection defaults to a first row and the month to current (`B02InvoiceBuilder.tsx:110`, `:152`). The known document is lost in both directions.

**Proposed journey / alternatives.** Open B-6 filtered/focused on the exact invoice, with the existing correction wizard available for its eligible source lines. A chosen supersede note opens B-2 for its exact invoice and pending request. Keep this as dedicated financial work: correction source, reason, separate approver, document state and issue outcome deserve space. Do not make “correct” an immediate inline amount edit or duplicate B-6's wizard inside B-2 initially.

**Context / lifecycle.** Carry `invoice`, optional credit-note/correction ID, commercial contract, package and period only as validated supporting context. Invoice identity is authoritative; conflicting tuple values must be explained and reconciled, not used to select another invoice. Preserve origin preview inputs but invalidate stale preview results. Cancel restores the same document and source state. After draft creation, show its status and next permitted action; success does not imply approval/issuance. Returning to B-2 refetches invoice and note status, preserving its scope. For an obsolete/superseded invoice, show its actual state and an explicit successor link if readable.

**Permissions / correctness.** B-6 requires `billing.credit_note.manage`, while correction choice, approval and invoice supersede are different grants. `BillingCorrectionsController` enforces invoice scope (`corrections/controller.ts:45`, `:96`). `credit-note.service.ts:311` requires an issued invoice and reason; `:402` rejects supersede-purpose notes on the correction route and rejects self-approval. Preserve these checks, source-line eligibility, billing mutations and audit/ledger behavior. Do not create a local approximation of document transitions. Audit emission across every financial transition was not independently certified in this review.

**Reuse / missing support.** Reuse B-6 source-line selection and `useInvoiceSourceLines` (`app/src/api/invoices.ts:87`), credit-note hooks and B-2 supersede actions. Need explicit URL adapters and targeted record loading; a 500-row invoice list is not a reliable record resolver. Do not reject a valid invoice merely because it is outside that list. Invoice changes must clear stale line IDs; previous invoice's placeholder rows must not be actionable. Existing wizard is page-local, so embedding it later would require extraction, not just import.

**Benefit / cost / confidence.** Removes repeated document selection and reduces the chance of continuing on a different contract/month. M, high financial sensitivity; high confidence. Depends on context/return foundation and re-baselining global-plan billing Dep-2. Existing second-approver tests remain mandatory future regression cases.

### CW-06 — Continue from an employment contract into roster assignment

**Goal / start.** While reviewing the actual employment contract in E-3 `/employee/contracts?person=…` or E-2's contracts section, assign an existing roster pattern for a chosen date.

**Confirmed friction.** E-3 rows offer amendment/closure and display tags, but no roster handoff (`E03ContractLinking.tsx:370`). R-5 already creates first assignments, but `NewAssignmentForm` starts with an empty person, derives a primary/first contract and independently chooses dates (`R05AssignmentTimeline.tsx:149`). This makes an operator rediscover the person and contract already in hand. This is an opportunity inferred from supported tasks, not an observed frequency claim.

**Proposed journey / alternatives.** Secondary contract-row action “Assign roster” opens a drawer retaining the employment terms, with person/contract fixed visibly and date/pattern explicit. Show any existing segment so “open first assignment” and “split existing assignment” are distinguishable. If extracting the form is not justified, a context-preserving R-5 link is a valid first release. Pattern authoring and site/department roster flips remain dedicated workflows; assigning an existing pattern does not create a pattern.

**Context / lifecycle.** Carry exact employment-contract ID, person ID and proposed start date; derive department/site from the authorized contract. Do not replace it with another concurrent/primary contract. Changing date revalidates contract validity and pattern eligibility. Cancel preserves the original contract view; success refreshes assignments and shows server outcome `opened` or `split`. A conflict retains inputs and offers the actual conflicting segment only when readable. End association closes its interval; it does not delete the pattern or employment contract.

**Permissions / correctness.** Assignment read/write/close are distinct (`assignment.controller.ts:28`, `:44`, `:56`); pattern and contract reads are also required. The service opens or splits, rejects a same-start overlap and drains refresh work transactionally (`assignment.service.ts:182`, `:333`). Preserve this operation and audit path. **Scope verification is a prerequisite:** the inspected assignment write-context helper passes actor metadata but not the read `ScopeContext` (`assignment-support.ts:23`). Do not assume scope-filtered reads prove write authorization for arbitrary contextual IDs; verify or separately address that boundary before wider entry points.

**Reuse / missing support.** Reuse `usePutAssignment`, eligible-pattern logic and conflict display. `NewAssignmentForm` is a private page function taking only `onDone`; it needs a proper controlled initial target, success/cancel contract and no silent primary/first replacement before reuse. Long pattern lists currently cap at 500 and warn of truncation (`R05AssignmentTimeline.tsx:135`); contextual assignment must offer a way to reach every eligible pattern or clearly block incomplete selection.

**Benefit / cost / confidence.** Avoids re-identifying a known contract and supports a coherent hire-to-roster task. M, medium–high due to dated side effects and unresolved write scope. High confidence in current disconnection; validate drawer desirability and scope first. Depends on global-plan WP-4/WP-5, W-4/W-5 and the scope review. Not selected for the first pilot until that prerequisite is settled.

### CW-07 — Select tag subjects by identity rather than typing technical references

**Goal / start.** In A-16 `/admin/tags`, add an existing person, contract or department to the selected tag.

**Confirmed friction.** A-16 passes raw `subjectRef` into the shared modal, derives subject kind from `applies_to[0]`, and presents a free-text reference field with a pre-phase-1 “no picker yet” hint (`A16Tags.tsx:299`). The application now has a server person picker and contract/department reads. The user otherwise needs to find and transcribe a reference. E-2 already solves the inverse contract-first task; extending that existing behavior is preferable to duplicating it.

**Proposed journey / alternatives.** Keep A-16's short modal. Choose the supported subject kind when a tag supports several; use a person picker for people, person → dated contract picker for contracts, and a permitted department picker for departments. Show human labels and send IDs. A simple picker is sufficient; a drawer/full page adds little here. Keep creating a new tag as the distinct catalogue action with its own permission.

**Context / lifecycle.** Snapshot tag ID, subject kind and as-of date on open. Carry an explicitly selected subject only when compatible. Confirm membership start date and reason. Cancel keeps selected tag, member filters and pages. Success refreshes membership counts and the affected person/contract reads without switching tags. Stale/retired tag, closed contract or duplicate interval remains an explicit error; no auto-create of a tag, employee or contract to make the assignment succeed.

**Permissions / correctness.** Read catalogue/membership separately from `tags.tag_membership.create`; creating tags uses `tags.tag.create` (`tag.controller.ts:128`, `:168`). Ending membership uses a dated PATCH, not DELETE (`:214`). Preserve required reason and overlap checks. **Scope cannot be assumed:** reviewed membership writes directly insert/update using submitted refs, and no subject-scope predicate is visible in those handlers (`:175`, `:228`). Verify the intended globally authorized capability versus limited grants and lower-level checks before exposing new subject discovery; a filtered picker is not server enforcement. This is an unresolved boundary, not a proven exploit claim.

**Reuse / missing support.** `TagMembershipModal` and hooks are genuinely shared; only the subject selector should change. `PersonPicker` supports id/label but not site-scoping props (`PersonPicker.tsx:36`); contract and department adapters need capability-aware reads. Existing lookup caps cannot define the universe of eligible subjects. Handle multiple `applies_to` values explicitly.

**Benefit / cost / confidence.** Eliminates transcription and off-screen reference lookup while preserving catalogue management. M / medium, high confidence. Depends on scope verification and global-plan W-2/W-4. Validate the subject kinds actually managed in A-16; do not assume all tag work is employee-level.

### CW-08 — Give billing blockers a resolution path tied to the offending source

**Goal / start.** Complete a billing run or invoice from B-1 `/billing/lines` or B-2 preview when a line lacks a rate or classification.

**Confirmed friction.** B-1 displays null rates and a no-rate count (`B01BillingLines.tsx:168`, `:328`), while B-2 renders preview blockers as message-only callouts (`B02InvoiceBuilder.tsx:365`). B-1 now shows classification gap rows (`:249`). A-4 starts from client/contract/list selection with first-row fallbacks (`A04PriceLists.tsx:101`). There is no reviewed source-specific pricing handoff between them, so resolving the warning requires discovering which configuration and dated version owns it.

**Proposed journey / alternatives.** A blocker detail panel should identify the commercial contract, source date, billing title/grade/hour class and applicable source hierarchy, then offer one permitted next action. If the resolution is a price-list row, open A-4 on that list/version and highlight the missing cell. If no applicable list exists, open the appropriate explicit creation workflow. Keep pricing/version activation on its dedicated page; inline edits on billing lines would conflate calculated output with source configuration. Classification gaps should reuse current classification/readiness controls where their permissions and target semantics match.

**Context / lifecycle.** Carry line/run or preview identity, contract/package/period, actual source date and resolved pricing target. Never assume month-start pricing applies to every day or that the price list is always the source. Preserve original filters and preview request. Cancel returns unchanged; successful source editing invalidates the prior preview, then offers an explicit rerun/repreview. No automatic rate activation, invoice issue, override or suppression of a blocker. If the target source is ambiguous, show the alternatives/evidence and require selection.

**Permissions / correctness.** Distinguish `org.price_list.read`, `.update`, `.create`, `.clone` from `billing.run.start` and `billing.invoice.issue` (`price-list.controller.ts:60`, `:87`, `:97`, `:110`; `B01BillingLines.tsx:128`). Active list immutability and dated cloning remain in the pricing workflow. Do not expose unavailable commercial configuration to an attendance-only operator. Preserve existing billing calculation and trace/audit paths; the UI must not compute replacement rates.

**Reuse / missing support.** Reuse B-1 trace, A-4 matrix/version lifecycle, and B-2 preview. Need actionable typed blocker targets and exact A-4 destination selection. A complete rate-source resolution audit is still required: trace representation alone does not establish every target needed for automatic routing. Classify unknown causes as “needs configuration review,” not a guessed editor link. This is larger than a route fix.

**Benefit / cost / confidence.** Makes missing-data messages actionable and avoids repeated contract/list search. M–L / high; high confidence in the presentation gap, medium in final target mapping. Depends on global-plan billing/org adapters and source-resolution support. Validate with real billing maintainers before prioritizing which causes to support first.

### CW-09 — Open the current entity's audit history without reconstructing its identity

**Goal / start.** From a person, contract, invoice or approval record, inspect who changed that exact entity and why.

**Confirmed friction.** RP-4 `/reports/audit` calls real `useAudit`, but entity/actor choices come from seed data (`RP4AuditExplorer.tsx:12`, `:44`). It defaults to a seeded employee job number and constructs `entity_id` from that selected key (`:116`). The API accepts `entity_type` and `entity_id` (`audit.controller.ts:20`), so the record the user has is more reliable than the current reconstructed selector.

**Proposed journey / alternatives.** A secondary “History” action opens a read-only drawer for one exact entity, with a link to RP-4 for broader investigation. Alternatively, first add a proper direct entity route to RP-4. Do not clutter the page with a full audit timeline by default, and do not treat a payslip number, employee job number or rule code as the database entity ID without an explicit resolver.

**Context / lifecycle.** Carry allowlisted entity type + stable entity ID, with verified display label and optional date bounds. Cancel returns focus to the record action; no business mutation occurs. Preserve source edits and audit paging. If access is revoked while open, clear the displayed sensitive history and show unavailable. Empty history and unreadable history must be distinct.

**Permissions / correctness.** Requires `audit.audit_event.read`; record read alone is insufficient. **Blocked pending scope/field review:** the controller does not pass request scope, and `buildAuditFilter` only applies optional entity/actor/time predicates (`api/src/kernel/audit/index.ts:213`). Verify whether this permission deliberately grants global history and how before/after sensitive fields are protected before widening discovery. Never imply that an entity filter enforces authorization. Reuse existing audit reads only after that boundary is settled.

**Reuse / missing support.** Reuse audit hook, event display and paging after decoupling seed pickers. Need real labels, supported entity-type mapping, exact-ID route, and a reviewed scope/masking strategy. P-11's own accounting-period audit is a useful narrower example; do not replace it with a broad audit feed.

**Benefit / cost / confidence.** Avoids reconstructing record identity and helps explain changes in place. M–L / high disclosure risk; high confidence in the seeded-picker gap. Depends on global-plan PR-X1 and a separate authorization review. Not a low-risk pilot.

### CW-10 — Bulk contract-tag assignment, only after confirming the real repeated task

**Goal / start.** If operators regularly give the same existing tag to a selected cohort, begin from E-1's filtered employees or a contract-scoped worklist.

**Evidence versus hypothesis.** E-2 already supports one contract membership; E-1 shows person rows and tag filters (`E01EmployeeList.tsx:72`, `:215`). Neither the reviewed UI nor tag controller provides a previewed bulk membership operation. **Repeated usage and demand are unmeasured hypotheses.** A person can have concurrent contracts, so “tag selected employees” is not a complete target definition. The existing E-1 tag filter also passes a code (`E01EmployeeList.tsx:280`) where the server compares `tms.tag_id` (`api/src/kernel/identity/search.ts:147`); do not base a bulk cohort on that filter until corrected separately.

**Proposed journey / alternatives.** If research justifies it, select explicit rows, choose an existing tag and start date, then preview the **contract memberships** to add. Where a person has several eligible contracts, require explicit contract selection or an expressly confirmed site/department rule. Show already-assigned, ineligible, inaccessible and ambiguous entries. Keep single-record E-2 assignment as the default until the cohort task is demonstrated. Do not add bulk deletion, blanket queue resolution, same-name merge, financial overrides or approval bypasses.

**Context / lifecycle.** Freeze selected IDs and their scope at preview time; distinguish “selected rows” from “all matching results.” Preserve filters/page and surviving selections on cancel. Success shows applied/skipped/failed counts with reasons and permits retry only of failed entries. Changed scope clears selections; changed membership or permission invalidates the preview. Never serialize a large sensitive employee selection into a URL.

**Permissions / correctness.** Every member requires the same membership grant, supported subject kind, date validity, no-overlap constraints, reason and audit semantics as individual assignment. The server must revalidate all subjects in scope. Decide atomicity explicitly; do not simulate a batch by a hidden loop of single-item requests and present it as atomic. Ending an association is distinct from deleting a tag/entity and needs a separate design.

**Reuse / missing support.** Reuse tag selection/validation vocabulary, not the single-item modal's mutation loop. Borrow E-8/T-1/C-1 preview principles; their batch endpoints cannot be reused for tags. Needs server preview/commit or an explicitly specified partial-result batch contract, idempotency, bounded selection and audit correlation. CW-07 scope verification and E-1 filter correction are prerequisites.

**Benefit / cost / confidence.** Potentially avoids repeating a complete association workflow for a real cohort; no frequency or productivity gain asserted. L / high fan-out risk. High confidence in technical prerequisites, low confidence in demand. Defer until pilot observations demonstrate sufficient need.

## Cross-cutting interaction principles

### 1. A small decision rule for choosing the interaction

| Task shape | Default | Application example |
|---|---|---|
| Simple choice with no extra evidence | Small picker / inline choice | Choose an existing tag or subject; if a date/reason is required, continue into the existing short dialog |
| Short mutation with clear target and few inputs | Dialog | Dated tag membership; future contextual advance request |
| Inspection or bounded work needing surrounding information | Drawer | Audit preview after scope review; contract roster assignment after extraction |
| Complex, versioned, multi-step or high-risk decision | Dedicated page | Pricing, invoice correction, payroll rerun/close, roster flip |
| Existing specialized workflow already solves the task | Context-preserving link | Queue item, badge mapping, employee month, invoice supersede |
| One deliberate operation on many verified targets | Preview + confirmation + outcome | Existing paste/mobilization; possible later tag cohort |

Never load an entire destination page inside a modal simply to avoid navigation. Embedding is useful only when its operation can accept an explicit target and preserve the same validation, authorization and result behavior.

### 2. One context model, with explicit task identity above inherited context

Adopt global-plan D-1…D-12 and §3.3–3.8 unchanged:

- Explicit destination selection → compatible global value → legitimate page fallback. Explicit “all” differs from unset. A contextual record ID must never be silently replaced by a global employee/site or a first returned row.
- Global client/site/department/month/person is per tab and user-scoped on restore. Page links and local pickers never mutate it. No new share-link/snapshot feature is proposed.
- Keep calendar month, department × accounting month, free-date pay cycle, roster cycle and effective/as-of date distinct. Links carry only dimensions that the destination supports.
- Existing explicit destination picks win over later inferred defaults. A user changing a field updates this visit's URL; a late request cannot put the original default back.
- Validate existence, permissions, granted scope, hierarchy and temporal compatibility. Missing IDs, merged people, retired tags, superseded invoices, closed departments and unauthorized context are visible states. Avoid an automatic first-row or “all” fallback for a failed explicit target.
- Do not auto-switch an established view/tab because global context changed (D-7). A deliberate “open this employee's compliance section” action may explicitly name that section on the **new visit**; inheritance alone may not change it.

### 3. A return contract complements the global plan

This is a proposed narrow extension to its visit model, not a second global-context system:

| State | Representation / behavior |
|---|---|
| Record IDs, supported filters, dates, page, page size and meaningful tabs | Validated URL fields via the global-plan codec/adapters; accept legacy aliases at the boundary |
| Source visit | Existing history entry plus a validated same-app return reference; preserve its full URL, not just pathname |
| Scroll/focus and small transient row selection | Per-visit memory, optionally tab-session storage keyed by user/legal entity and visit; exclude sensitive form data; revalidate IDs |
| Unsaved forms / open mutation | Snapshot target and register dirty guard; confirm discard before navigating; do not persist sensitive edits as query strings |
| Bulk selection | Bounded explicit IDs in visit state, or a server preview token for an approved batch design; never “whatever currently matches” at submit |

Filter and paging changes **replace** the visit URL; real navigation pushes it (D-5 / FB-2). Cancel restores the origin without mutation. On success, invalidate/refetch affected source data, retain unrelated filters, and restore focus to the source row or a nearby surviving row if it disappeared. Say why a resolved item vanished. Back/Forward must restore the last state of each visit rather than replaying each filter change. For direct/new-tab entry with no origin, provide the relevant parent/list instead of an unreliable `navigate(-1)`.

Validate return references against allowed internal paths; reject external/protocol-relative destinations and recursive/unbounded return chains. A return URL is never authorization. E-4's current helper is a useful starting point, not a complete shared protocol.

### 4. Gate the operation and every required lookup

Screen entry, data read, subject scope, field visibility and action permission are separate questions. Derive availability from `me.permissions`, granted scopes and realm; never from a role name alone. A shortcut should not make catalogue requests the session cannot read. Preserve a usable read-only state when an optional lookup is unavailable. If the task needs another authorized person, explain the necessary action/owner using safe information already available; do not invent a cross-user assignment or send a notification automatically.

The API remains authoritative. Existing tag, assignment and audit scope uncertainties in CW-06/07/09 must be resolved before broadening entry points. Client-side filtering cannot close an authorization gap. Cross-tab/account changes must clear stale sensitive state and selections using the global plan's storage rules.

### 5. Completion means server-confirmed outcome

A created request is not an approval. A corrected profile is not a completed payroll run. A price edit is not a refreshed invoice preview. Opening mapping is not manually resolving the queue. A tag association is not creation of the tag, and closing that association is not deletion. Preserve server errors, preview freshness, second approvers, effective dates and audit records. Explicitly show when follow-up remains.

### 6. Progressive disclosure, help and accessibility

Give the most relevant task one nearby action. Put occasional destinations in a section menu; avoid a profile with every screen represented. Explain missing prerequisites beside the blocked action, with a specific resolution path if available. Use the existing `Page.help` / `ScreenHelp` pattern for vocabulary and consequences, not as a substitute for missing workflow controls. Keep the Arabic UI descriptive (“Review this invoice's correction”), with names/date/scope visible and technical IDs hidden from normal copy.

Before reusing Modal/Drawer for more editing, establish labeled dialog semantics, keyboard focus management, Escape/cancel behavior, dirty/pending guards and RTL/touch layouts. These are not guaranteed by their current visual wrappers. Success/error announcements and focus return are part of task completion.

## Suggested pilot

Use **four bounded journeys**. They exercise distinct workflows without moving business rules or creating a new global dashboard. Implement only after separate authorization; this report authorizes no changes.

| Pilot | Scope and reason | Observable acceptance criteria |
|---|---|---|
| 1. Exact queue resolution (CW-01) | P-2 and T-13 → existing T-7 detail; include T-5 path repair. Strong evidence and existing detail API. | Each source opens the exact item even if absent from the first queue page; `item`/`queue_item_id` aliases work; invalid IDs never select another item; missing queue permission produces no dead link; resolve refreshes source evidence; Return restores source filters/page/period and focus. No action fires merely by following the link. |
| 2. Badge-resolution continuation (CW-02) | Extend T-5's proven badge/device pattern to T-7 and remove stale mandatory-rerun guidance. | Two identical badge values on different devices remain distinct; mapping requires deliberate person/validity selection; cancel performs no map; server reprocess success is displayed accurately; only pending batches offer rerun; an operator without import permission receives usable guidance; return reopens the same queue item/source batch. |
| 3. Employee → attendance month (CW-03 subset) | E-2 section action → T-4, with full E-1/E-2 return restoration. Avoid the incomplete E-6 read model. | Selected person is never replaced by catalogue row 1; explicit month wins over global/remembered defaults; cross-site contracts remain visible as T-4 intends; missing read grant suppresses the action; Back returns to the original employee tab and E-1 search/filter/page without retyping; dirty profile edits are protected. |
| 4. Invoice correction round trip (CW-05) | B-2 issued invoice → B-6 correction → same B-2 invoice; include supersede return. Reuses the owning workflow and tests financial safeguards. | Correct invoice opens even outside first 500 rows; source lines belong to it; conflicting URL context is explained; cancel creates nothing; a draft result is labeled draft; self-approval remains rejected; a supersede note returns to the matching invoice; source scope survives and old preview is invalidated. |

**Why not the other candidates first?** Roster form reuse has an unresolved write-scope boundary. Tag bulk adds new transaction/result semantics without demonstrated demand. Audit history needs disclosure review. E-6 needs a real financial read model. Billing configuration recovery needs deeper source-resolution mapping.

**Pilot observation plan.** Compare the same task using the current journey and a prototype with representative permission/scope combinations: operator able to perform the whole task, reader without the write grant, operator with a narrow department grant, and revoked/stale access. Observe whether users must repeat employee/document/badge selection, reconstruct filters, reopen the same record, or ask where to resolve a warning. Record task completion, wrong-target attempts, dead-end navigation and successful cancellation/return; measure elapsed time only if a repeatable study is actually run.

**Navigation estimates, not measured productivity gains:** CW-03 should remove one employee re-selection per E-2 → T-4 handoff; CW-05 should remove invoice re-selection on each supported leg; CW-01 should remove manual queue lookup after following an exact-item link. Exact click/time savings depend on the present lookup path, permission and dataset size and are deliberately not quantified here.

## Phased roadmap

### Phase 1 — Low-risk, bounded handoff work

- Correct T-5's registered queue path; implement exact item/kind aliases and record loading in T-7 (CW-01, global-plan PR-T2). Fix both ends, not just the outgoing URL.
- Extend badge/device focus and truthful reprocess guidance to T-7 (CW-02).
- Add explicit person/month handling for the E-2 → T-4 pilot and permission-aware source action (CW-03 subset).
- Plan invoice/credit-note identity adapters against the now-connected billing pages (CW-05); keep all existing mutation endpoints.
- Each thin slice includes its source's minimal URL/return integration using the shared foundation below. “Low-risk” does not mean it can claim full return preservation while local filters are still disposable.

### Phase 2 — Shared infrastructure and remaining pilot completion

- Follow global-plan WP-1: one resolver, account-scoped storage, FB-1/FB-2, URL-backed page state, scope-compatible cache behavior and dirty-target snapshots. Extend it with the narrow visit-return contract above.
- Introduce typed destination builders and per-screen accepted parameters, grounded in `SCREENS`; do not inject every context dimension into strict API schemas.
- Add exact selected-record reads/resolution beyond bounded catalogues and consistent unavailable/forbidden handling.
- Reuse/integrate permission-aware action availability, safe return paths, dialog focus/pending/dirty behavior and source cache invalidation.
- Complete the four pilots, then extend employee follow-through to P-4/P-6 and cause-specific payroll recovery (CW-04). Preserve CH-1 and HP-1 as separately reviewed work, and do not silently redefine payment-file scope.

### Phase 3 — Larger or prerequisite-dependent workflow work

- Resolve tag/assignment write-scope and audit visibility questions, then extract the bounded roster form and A-16 subject pickers (CW-06/07/09).
- Connect the E-6 financial read model before presenting it as a consolidated financial workspace. Coordinate with, but do not silently absorb, E-9 or reporting API work.
- Add typed billing cause/source resolution and exact pricing/configuration destinations (CW-08).
- Consider bulk contract tags only after validation (CW-10), with preview, stale checking, authorization, audit and partial/atomic outcome design.
- Revisit remaining partially reviewed areas in Appendix A: onboarding → contract/roster, client sheet → source evidence, device health → device/import repair, quotation acceptance → created commercial artifacts, and report → source drill-down. These are **research candidates**, not confirmed missing workflows.

## Open decisions and validation

1. **Which tasks recur often enough to earn prominence?** Observe employee, payroll and billing work with real operators. The repository proves available tasks and disconnections, not daily frequency. Keep secondary menus until prominence is validated.
2. **Return versus continue reviewing?** Test explicit Return alongside “stay in queue” after resolution. Preserve source state regardless; do not force auto-navigation on success.
3. **Scope and sensitive data contracts:** confirm tag and assignment subject authorization, audit global-versus-scoped access, and audit before/after field masking. Read permissions on origin records do not answer these questions.
4. **E-6 ownership:** is its empty envelope an accepted placeholder or overdue integration? Identify the intended advance/leave/suspense sources and authority before designing balance-driven actions. Do not equate zero in this response with a verified absence of obligations.
5. **Target lookup completeness:** decide dedicated record lookup versus filtered lists for invoice/note/contract destinations; support an authorized record beyond catalogue limits. Check stale/merged/superseded cases and never select a replacement by position.
6. **What queue evidence is stable?** Confirm badge/device/batch and cause-to-source payloads for each supported kind. Do not extend raw-reference resolution to unsupported cases from one example.
7. **Who owns each payroll/billing repair?** Validate the grant combinations and safe ownership labels. UX-002's prior wage-input gap is now implemented, but the payroll→profile→rerun journey remains incomplete. Additional halt causes need their own source audit.
8. **Bulk semantics:** if demand exists, choose contract selection rules, atomic versus partial commit, preview expiration and retry behavior. Validate against concurrent contracts and revoked scope. No new bulk financial approval is implied.
9. **Global-plan sequencing:** preserve all settled decisions. Refresh outdated Dep-2 and completed prerequisite status without rewriting that existing document in this task. Global-context implementation and this roadmap both require separate authorization.
10. **Runtime verification still needed:** browser Back/Forward/reload, wrong-path redirect, focused item outside page 1, RTL and touch layout, focus return, cancellation with dirty forms, multiple tabs/accounts, expired sessions and scope revocation. Use future focused checks for authorized changes, not a broad campaign as a substitute for this study.
11. **Evidence stability:** other work advanced HEAD during review. Before implementation, rerun GitNexus on the then-current approved baseline and recheck referenced findings. Do not revert intervening fixes merely to match this report.

## Appendix A — Complete registered-route inventory and review depth

**D** = deep review of the task named here and in findings above, not the entire screen. **P** = partial source/workflow inspection (state/actions/links and selected sections); business rules and every subdialog not fully traced. **I** = inventory only. No registered route is omitted; most workflows remain P. Registry references identify the route; source paths identify the page scanned. “No new proposal” means no sufficiently grounded recommendation was promoted from that partial review.

| ID | Route | Source / registry line | Work examined and depth |
|---|---|---|---|
| A-1 | `/admin/clients` | `app/src/pages/admin/A01Clients.tsx`; `screens.ts:68` | **P** — Client selection; commercial-contract create/edit/successor dialogs |
| A-2 | `/admin/sites` | `app/src/pages/admin/A02Sites.tsx`; `screens.ts:69` | **P** — Site/department selection, department drawer, create/close dialogs |
| A-3 | `/admin/work-packages` | `app/src/pages/admin/A03WorkPackages.tsx`; `screens.ts:70` | **P** — Client/search filters; work-package drawer and creation |
| A-4 | `/admin/price-lists` | `app/src/pages/admin/A04PriceLists.tsx`; `screens.ts:71` | **D** — Client/contract/list selection, pricing matrix and version lifecycle — CW-08 |
| A-5 | `/admin/job-titles` | `app/src/pages/admin/A05JobTitles.tsx`; `screens.ts:72` | **P** — Title/grade/rate and archive dialogs |
| A-6 | `/admin/lookups` | `app/src/pages/admin/A06Lookups.tsx`; `screens.ts:73` | **P** — Lookup entry editing and archive dialogs |
| A-7 | `/admin/leave-types` | `app/src/pages/admin/A07LeaveTypes.tsx`; `screens.ts:74` | **P** — Search param and leave-type dialog |
| A-8 | `/admin/holidays` | `app/src/pages/admin/A08Holidays.tsx`; `screens.ts:75` | **P** — Year/archive state; holiday and impact dialogs |
| A-9 | `/admin/rule-sets` | `app/src/pages/admin/A09RuleSets.tsx`; `screens.ts:76` | **P** — Rule-set selection/confirmation; completeness handoff sampled |
| A-10 | `/admin/rule-editor` | `app/src/pages/admin/A10RuleEditor.tsx`; `screens.ts:77` | **P** — Set/rule/param deep-link target; editor kept dedicated |
| A-11 | `/admin/site-profiles` | `app/src/pages/admin/A11SiteProfiles.tsx`; `screens.ts:78` | **P** — Profile clone/edit dialogs; apply-to-site not deeply verified |
| A-12 | `/admin/completeness` | `app/src/pages/admin/A12Completeness.tsx`; `screens.ts:79` | **P** — Completeness findings and exact editor fix links |
| A-13 | `/admin/users` | `app/src/pages/admin/A13Users.tsx`; `screens.ts:80` | **P** — User/grant/invite dialogs; security writes not contextualized |
| A-14 | `/admin/approval-chains` | `app/src/pages/admin/A14ApprovalChains.tsx`; `screens.ts:81` | **P** — Chain editing/fork target and date |
| A-15 | `/admin/devices` | `app/src/pages/admin/A15Devices.tsx`; `screens.ts:82` | **P** — Device, enrolled-badge and retirement dialogs |
| A-16 | `/admin/tags` | `app/src/pages/admin/A16Tags.tsx`; `screens.ts:83` | **D** — Catalogue versus dated membership, raw subject input — CW-07/10 |
| A-17 | `/admin/ot-authorisations` | `app/src/pages/admin/A17OtAuthorisations.tsx`; `screens.ts:84` | **P** — Authorization filters/create/revoke; deeper form validation deferred |
| A-18 | `/admin/external-users` | `app/src/pages/admin/A18ExternalUsers.tsx`; `screens.ts:85` | **P** — External invite/offboard state; explicit-client constraint |
| A-19 | `/admin/queue-slas` | `app/src/pages/admin/A19QueueSlas.tsx`; `screens.ts:86` | **P** — SLA editing and rules link |
| A-20 | `/admin/travel-matrix` | `app/src/pages/admin/A20TravelMatrix.tsx`; `screens.ts:87` | **P** — Travel matrix source scan; no new proposal |
| E-1 | `/employee/list` | `app/src/pages/employee/E01EmployeeList.tsx`; `screens.ts:90` | **D** — Server search, local filters, drawer → file/contracts — CW-03/10 |
| E-2 | `/employee/file` | `app/src/pages/employee/E02EmployeeFile.tsx`; `screens.ts:91` | **D** — Hidden-nav record; contracts/tags, sensitive fields and section state — CW-03/04/07 |
| E-3 | `/employee/contracts` | `app/src/pages/employee/E03ContractLinking.tsx`; `screens.ts:92` | **D** — Person-specific contracts, amendment/closure and roster handoff gap — CW-06 |
| E-4 | `/employee/id-mapping` | `app/src/pages/employee/E04IdMapping.tsx`; `screens.ts:93` | **D** — Badge/device focus, person disambiguation, mapping/reprocess/return — CW-02 |
| E-5 | `/employee/duplicates` | `app/src/pages/employee/E05DuplicateMerge.tsx`; `screens.ts:94` | **P** — Merge preview/reason source scan; not proposed for embedding or bulk |
| E-6 | `/employee/financial-account` | `app/src/pages/employee/E06FinancialAccount.tsx`; `screens.ts:95` | **D** — Person-only route, financial sections and empty backend envelope — CW-03 dependency |
| E-7 | `/employee/field-onboarding` | `app/src/pages/employee/E07FieldOnboarding.tsx`; `screens.ts:96` | **P** — Draft/notification entry and onboarding actions; QA duplicate note |
| E-8 | `/employee/mobilization` | `app/src/pages/employee/E08Mobilization.tsx`; `screens.ts:97` | **P** — Paste → preview/hash → commit and batch scope |
| E-9 | `/employee/opening-balances` | `app/src/pages/employee/E09OpeningBalances.tsx`; `screens.ts:98` | **P** — Seed-backed opening-balance UI; backend workflows not reviewed |
| E-10 | `/employee/end-of-service` | `app/src/pages/employee/E10EndOfService.tsx`; `screens.ts:99` | **P** — Person/date selection and EOS surface; monetary rules not reviewed |
| R-1 | `/roster/shift-types` | `app/src/pages/roster/R01ShiftTypes.tsx`; `screens.ts:102` | **P** — Shift type filtering/create/retire |
| R-2 | `/roster/cycles` | `app/src/pages/roster/R02Cycles.tsx`; `screens.ts:103` | **P** — Cycle selection, generation and pattern link |
| R-3 | `/roster/patterns` | `app/src/pages/roster/R03Patterns.tsx`; `screens.ts:104` | **P** — Site/month/cycle deep links and pattern inspection |
| R-4 | `/roster/yearly-plan` | `app/src/pages/roster/R04YearlyPlan.tsx`; `screens.ts:105` | **P** — Yearly plan/start-date/month selection |
| R-5 | `/roster/assignments` | `app/src/pages/roster/R05AssignmentTimeline.tsx`; `screens.ts:106` | **D** — New assignment drawer, person/contract/pattern/date, open/split — CW-06 |
| R-6 | `/roster/flip` | `app/src/pages/roster/R06Flip.tsx`; `screens.ts:107` | **P** — Flip target/date inputs; dedicated complex workflow |
| R-7 | `/roster/matloub` | `app/src/pages/roster/R07Matloub.tsx`; `screens.ts:108` | **P** — Required-hours context filters; calculations not audited |
| R-8 | `/roster/special-months` | `app/src/pages/roster/R08SpecialMonths.tsx`; `screens.ts:109` | **P** — Special-period form and existing screen-help pattern |
| R-9 | `/roster/client-declaration` | `app/src/pages/roster/R09ClientDeclaration.tsx`; `screens.ts:110` | **P** — Client declaration scope and editor state |
| R-10 | `/roster/variance` | `app/src/pages/roster/R10Variance.tsx`; `screens.ts:111` | **P** — Client/site/department/month variance view |
| R-11 | `/roster/transition-days` | `app/src/pages/roster/R11TransitionDays.tsx`; `screens.ts:112` | **P** — Transition-day filter state |
| T-1 | `/attendance/monthly-grid` | `app/src/pages/attendance/T01MonthlyGrid.tsx`; `screens.ts:115` | **P** — Local grid scope, edit/paste modal and classification recovery sampled |
| T-2 | `/attendance/daily-sheet` | `app/src/pages/attendance/T02DailySheet.tsx`; `screens.ts:116` | **P** — Daily scope, edit and sign-off dialogs |
| T-3 | `/attendance/weekly-sheet` | `app/src/pages/attendance/T03WeeklySheet.tsx`; `screens.ts:117` | **P** — Weekly scope/date state and edit dialog |
| T-4 | `/attendance/employee-month` | `app/src/pages/attendance/T04EmployeeMonth.tsx`; `screens.ts:118` | **D** — Person/month selection, day drawer, classification context — CW-03 |
| T-5 | `/attendance/import` | `app/src/pages/attendance/T05ImportConsole.tsx`; `screens.ts:119` | **D** — Import batch/quarantine → queue/mapping; upload/rerun boundaries — CW-01/02 |
| T-15 | `/attendance/import-templates` | `app/src/pages/attendance/T15ImportTemplates.tsx`; `screens.ts:120` | **P** — Import-template list/editor dialogs |
| T-6 | `/attendance/punch-inspector` | `app/src/pages/attendance/T06PunchInspector.tsx`; `screens.ts:121` | **P** — Person/day selection and manual punch inputs |
| T-7 | `/attendance/queues` | `app/src/pages/attendance/T07ReviewQueues.tsx`; `screens.ts:122` | **D** — Kind/detail selection, resolve/reference/deferral and badge handoff — CW-01/02 |
| T-8 | `/attendance/adjustments` | `app/src/pages/attendance/T08Adjustments.tsx`; `screens.ts:123` | **P** — Adjustment contract/day/reason inputs |
| T-9 | `/attendance/signed-sheet` | `app/src/pages/attendance/T09SignedSheet.tsx`; `screens.ts:124` | **P** — Signed-sheet date/record selection |
| T-10 | `/attendance/offline-capture` | `app/src/pages/attendance/T10OfflineCapture.tsx`; `screens.ts:125` | **P** — Offline capture/sign confirmation; replay internals not audited |
| T-11 | `/attendance/sync-status` | `app/src/pages/attendance/T11SyncStatus.tsx`; `screens.ts:126` | **P** — Sync/device context exclusion; offline state not exercised |
| T-12 | `/attendance/device-health` | `app/src/pages/attendance/T12DeviceHealth.tsx`; `screens.ts:127` | **P** — Device-health filters and drawer |
| T-13 | `/attendance/roster-mismatch` | `app/src/pages/attendance/T13RosterMismatch.tsx`; `screens.ts:128` | **D** — Mismatch row → queue-item identity loss — CW-01 |
| T-14 | `/attendance/roster-vs-actual` | `app/src/pages/attendance/T14RosterVsActual.tsx`; `screens.ts:129` | **P** — Department/employee comparison levels and filters |
| P-1 | `/payroll/cycle-dashboard` | `app/src/pages/payroll/P01CycleDashboard.tsx`; `screens.ts:132` | **P** — Period dashboard drawer and queue kind links |
| P-2 | `/payroll/run` | `app/src/pages/payroll/P02PayrollRun.tsx`; `screens.ts:133` | **D** — Run target and halted-person/queue actions — CW-01/04 |
| P-3 | `/payroll/version-diff` | `app/src/pages/payroll/P03VersionDiff.tsx`; `screens.ts:134` | **P** — Version comparison selectors |
| P-4 | `/payroll/payslip` | `app/src/pages/payroll/P04Payslip.tsx`; `screens.ts:135` | **P** — Person/month/run selection, tabs and print dialog — CW-03 destination |
| P-5 | `/payroll/leave` | `app/src/pages/payroll/P05Leave.tsx`; `screens.ts:136` | **P** — Person/leave request form and date/contract inputs |
| P-6 | `/payroll/advances` | `app/src/pages/payroll/P06Advances.tsx`; `screens.ts:137` | **D** — Advance list/person defaults, request and lifecycle boundaries — CW-03 |
| P-7 | `/payroll/settlements` | `app/src/pages/payroll/P07Settlements.tsx`; `screens.ts:138` | **P** — Settlement person/period filters and reasoned dialog |
| P-8 | `/payroll/social-security` | `app/src/pages/payroll/P08SocialSecurity.tsx`; `screens.ts:139` | **P** — SS period/site, acknowledgment/override drawers |
| P-9 | `/payroll/free-date-cycle` | `app/src/pages/payroll/P09FreeDateCycle.tsx`; `screens.ts:140` | **P** — Free-date cycle and participant dialog; not calendar-month substitution |
| P-10 | `/payroll/disbursement` | `app/src/pages/payroll/P10Disbursement.tsx`; `screens.ts:141` | **P** — Instruction channel editor/hold/release; CH-1 dependency |
| P-11 | `/payroll/close` | `app/src/pages/payroll/P11Close.tsx`; `screens.ts:142` | **D** — Explicit period selection, readiness/blockers, queue/rerun handoffs — CW-01/04 |
| P-12 | `/payroll/settlement-assembly` | `app/src/pages/payroll/P12SettlementAssembly.tsx`; `screens.ts:143` | **P** — Person/month/cycle selection; settlement semantics not fully audited |
| P-13 | `/payroll/transfers` | `app/src/pages/payroll/P13Transfers.tsx`; `screens.ts:144` | **P** — Transfer targets, void dialog and detail drawer |
| B-1 | `/billing/lines` | `app/src/pages/billing/B01BillingLines.tsx`; `screens.ts:147` | **D** — Live billing lines, billable mutation, traces and missing-data states — CW-08 |
| B-2 | `/billing/invoice-builder` | `app/src/pages/billing/B02InvoiceBuilder.tsx`; `screens.ts:148` | **D** — Preview/issue, invoice selection and correction/supersede handoffs — CW-05/08 |
| B-3 | `/billing/non-labor` | `app/src/pages/billing/B03NonLabor.tsx`; `screens.ts:149` | **P** — Contract usage/catalogue item dialogs |
| B-4 | `/billing/profitability` | `app/src/pages/billing/B04Profitability.tsx`; `screens.ts:150` | **P** — Profitability range/scope and coverage panel |
| B-5 | `/billing/sheet` | `app/src/pages/billing/B05BillingSheet.tsx`; `screens.ts:151` | **P** — Billing sheet and source-rule editor links |
| B-6 | `/billing/credit-notes` | `app/src/pages/billing/B06CreditNotes.tsx`; `screens.ts:152` | **D** — Source-line wizard, correction choice, second approval and supersede link — CW-05 |
| B-7 | `/billing/quotations` | `app/src/pages/billing/B07Quotations.tsx`; `screens.ts:153` | **P** — Real quotation editor and accept-preview/confirm; downstream artifacts not traced |
| C-1 | `/portal/client-daily` | `app/src/pages/portal/C01ClientDaily.tsx`; `screens.ts:156` | **P** — Department/date deep link, row review/reject and counted bulk approval |
| C-2 | `/portal/client-monthly` | `app/src/pages/portal/C02ClientMonthly.tsx`; `screens.ts:157` | **P** — Month/department state and batch/reject dialogs |
| S-1 | `/portal/employee` | `app/src/pages/portal/S01EmployeePortal.tsx`; `screens.ts:158` | **P** — Self-bound tabs and in-place advance request; endpoint realm distinction |
| N-1 | `/portal/notifications` | `app/src/pages/portal/N01Notifications.tsx`; `screens.ts:159` | **P** — Notification drawer and internal Link versus external anchor |
| RP-1 | `/reports/designer` | `app/src/pages/portal/RP1ReportDesigner.tsx`; `screens.ts:160` | **P** — Seed-backed report definition UI; no production design proposed |
| RP-2 | `/reports/runner` | `app/src/pages/portal/RP2ReportRunner.tsx`; `screens.ts:161` | **P** — Seed catalogue/run/schedule UI; no production design proposed |
| RP-3 | `/reports/exceptions` | `app/src/pages/portal/RP3Exceptions.tsx`; `screens.ts:162` | **P** — Seed exception/override UI; no production design proposed |
| RP-4 | `/reports/audit` | `app/src/pages/portal/RP4AuditExplorer.tsx`; `screens.ts:163` | **D** — Real audit read behind seeded identity/actor selectors — CW-09 |

### Surfaces outside that registry

| Surface | Actual entry | Review |
|---|---|---|
| Home | `/`, `app/src/App.tsx:11` | P — catalogue/home entry; KPI meaning not audited |
| Login | AuthBoundary replaces app at requested URL; `app/src/api/AuthBoundary.tsx:100` | P — denied deep-link preservation and authentication return; full login form not reviewed |
| AcceptInvitation | `/accept-invitation?u=…&t=…`, intercepted before app routes (`AuthBoundary.tsx:82`) | P — entry/realm boundary; invitation acceptance business flow not deeply reviewed |
| Unknown route | `*` → `/` with replace (`App.tsx:15`) | D for explaining T-5 wrong-path behavior; no runtime assertion |
| Overlays and section tasks | Not separate routes | Sampled throughout: E-1 drawer, E-2 tabs/tag modal, E-4 mapping, R-5 assignment drawers, T-4 day detail, T-5 upload preview, T-7 resolution/deferral, P-6 installments/request, B-2 issue, B-6 correction, C-1 batch/reject, N-1 drawer, ScreenHelp |
| PWA/offline lifecycle | T-10/T-11 plus `app/src/pwa/*` | Partial context-boundary review only; replay, conflicts, cache invalidation and device provisioning not deeply reviewed |

**Not reviewed deeply:** full backend operation coverage for all 84 screens; every queue resolver; all approval-chain permutations; report backend completeness; every field-level policy; every source rate/period rule; all migration constraints; all browser/device/accessibility behaviors; actual operator journeys and usage frequency. No claim of exhaustive UX or authorization coverage follows from the complete route inventory.
