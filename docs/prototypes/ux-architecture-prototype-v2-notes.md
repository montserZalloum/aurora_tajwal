# Tajwal UX prototype V2: design review notes

**Files:** `ux-architecture-prototype-v2.html` is self-contained: inline CSS and JS, fictional data, no backend. V1 (`1.html`) is unchanged so the two versions can be compared.
**Basis:** `docs/plans/ux-architecture-redesign.md` (9 Oct 2026). Business behaviour was checked against the code at `main` `5faacc3e`: the authz matrix, the contracts package, migrations, and `docs/phases/DECISIONS.md`.
**"Today" in the prototype:** Saturday 10 October 2026. The month being worked is September 2026.

## How to use it

- Switch the working view (role) from the card at the top of the navigation rail. The roles are مشرف الموقع، مدير الموقع، رئيسة القسم، الموارد البشرية، محاسب الرواتب، مدير المشروع، مدققة داخلية، مدير النظام.
- Every page has its own URL, so reload and back/forward keep context. `Ctrl K` opens the search and action palette.
- Simulated actions change one shared in-memory world. Approving, fixing, freezing or settling in one place updates every other page that shows the same subject. A page reload resets the world.

**Journeys worth walking:**

| # | Role | Path |
|---|---|---|
| 1 | مشرف الموقع → مدير الموقع | الصيانة — أيلول day strip → 15 Sep → investigation → add the missing OUT punch → re-classify → sign the sheet → رئيسة القسم approves from عملي. |
| 2 | محاسب الرواتب | الحراسة الغربية — أيلول → freeze the payment run → settlement for أيلول. EMP-1049 appears once, with both departments → execute → propose close → الموارد البشرية approves. |
| 3 | مدير المشروع | Clients → شركة نور → the contract without a price list (the first-contract gap) → create a list → attach it via a new version. Then «عقد تجاري جديد» runs the 5-step wizard. |
| 4 | الموارد البشرية → محاسب الرواتب | EMP-1056 (no SS wage, slip halted) → record the wage on the Employee 360 → new run version → the slip is computed and the old version stays halted. |
| 5 | مدير المشروع | Planning board الحراسة — تشرين الأول: gap after 16 Oct, pending temporary coverage, assign, permanent change. |

## Major changes from V1

1. **Page composition, not just navigation.** Each task gets the pattern that fits it, and the page is not a stack of cards:
   - work list: عملي
   - decision split view: queues
   - relationship navigator: client
   - document: payslip
   - board: planning, approvals
   - grid with inspector: attendance month
   - investigation workspace: punches
   - full-page wizard: commercial contract
   - preview → execute → outcomes: settlement batch
   - parallel-state workspace: work-month
2. **Calmer visual language.** Arabic type is set in IBM Plex Sans Arabic. Hierarchy comes from type and whitespace, not boxes. Status is a dot plus a word, not a badge. There is one solid primary action per page. Hatching is reserved for "missing / not available", so missing never looks done.
3. **The workflows are real.** Six V1 placeholders are now working journeys: the contract wizard, roster planning, the month grid with its day inspector, punch investigation, approval progress, and the settlement batch.
4. **V1 conceptual errors corrected:**
   - **Settlement belongs to the person**, across all of that person's department-periods in the month. The batch preview lists each person once, shows every contributing department, and excludes a person whose other department's run is not frozen.
   - **Classification is rules-driven.** No screen lets a user set present, absent or rest. Users fix evidence (punches), record decisions (accept out-of-roster work, authorise overtime with a document, attach leave) and then re-classify. The rule that produced each result is named, and the before → after result is shown.
   - **A missing daily sheet is not a completed day.** Missing sheets appear as «لا يوجد كشف» everywhere: in the work-month strip, the grid header, the approvals board, the person strip, and the supervisor's queue as «إنشاء الكشف».
   - **Run versions are distinct.** A halt belongs to a run version, and fixing the SS wage does not silently rewrite an old version.
   - **Social security and allowances are person-level.** For people with two contracts they sit on the primary contract's slip only.
   - **Close follows the product order:** final sheets → no close-blocking items → classification → frozen payment run → executed settlement → close. The proposer cannot approve their own proposal, and approval is refused while any prerequisite is open.
5. **Permission-sensitive presentation.** Actions are shown, disabled with a reason, or hidden. A handoff names the role that can act. Amounts are hidden from roles without money read. The site supervisor gets an honest "not available for your role" state on the work-month page and is pointed to the attendance grid. The read-only auditor gets no action affordances.

## Client record: three layout alternatives

All three are built with the same data. Switch between them with «بدائل التخطيط» on any client page, or with `?layout=a|b|c`.

| | A — Overview with contextual index | B — Structured workspace (section nav) | **C — Relationship navigator (selected)** |
|---|---|---|---|
| Shape | One long page: relationship sentence, readiness, anchored sections, sticky in-page index. | Header plus section navigation (contracts, sites, chain, packages, billing). Each section is its own focused page. | A persistent structure tree (contracts → versions → price lists; sites → dated departments; chain; packages; billing) beside the selected node's page. Each node has its canonical URL. |
| Strengths | Reads top to bottom. Good for a first look at a client. | Predictable. Each section gets full width. Works well on a phone. | The only option that shows how contracts, price lists, sites and departments connect. Context persists across every sub-page. Readiness markers sit on the exact node that needs work. Closed department instances stay visible with their dates. |
| Weaknesses | Long. Every action leaves the page. Lower sections are far from the top. | Relationships are invisible. Sections feel thin. Readiness does not follow you into a section. | The tree takes width at desktop (collapsible). Small readiness markers are easy to miss. |

**Why C.** Managing a customer relationship means moving between related subjects: a contract version, its price list, the sites it covers, a department's dates, the approval chain. C keeps that structure on screen while each subject keeps its own page and URL. It does not fall back to tabs or cards. A and B stay in the prototype for comparison.

## Important UI/UX decisions

- **عملي is one ordered work list, not widgets.** Close-blocking items come first, then the oldest. Safe decisions can be taken inline (sign or approve a sheet with no blockers). Others open the typed queue's split view with the evidence beside the decision. «بانتظار غيري» lists only items this role has already passed on.
- **The work-month is a coordination page.** It has a 30-day strip with honest sheet states, then aligned lanes for attendance completeness, sheets, classification readiness, open decisions, payroll, settlement and close. It also has the ordered close checklist, «بانتظار من؟» handoffs, and one next step for the viewer's role. There is no progress bar and no single "current stage".
- **The investigation workspace follows a symptom → evidence → remedy → read-back order.** It has a 24-hour timeline with the roster window and neighbouring days. Only the remedies valid for the case are offered, and re-classification shows the result before and after.
- **The contract wizard** has five steps: basics → pricing → billing → holidays & scope → review. Validation is inline, a live summary sits beside the form, there are unsaved-changes guards, and there is a simulated conflict on save. Unresolved business points are labelled «افتراض تصميمي».
- **Population work** (payroll for many department-months, settlement batches) follows preview → exact subjects and exclusions → execute → per-subject outcomes. It is simulated here and labelled as a durable server job in the real design.
- **Employee 360 is organised around tasks:**
  - an attention band, shown only when something needs doing, with inline fixes
  - a "now" view: the month strip across all contracts, a few numbers, the current assignment and the latest slip
  - contracts as dated parallel bands
  - pay: versions labelled, settlement per person
  - identity
  - history

## Outside the prototype

- **Not built:** billing, reports and settings beyond honest placeholders; payment files (shown as "not available" in the close checklist); field mode and offline; the client and employee portals; device health and imports beyond summary lines.
- **Simplified:** the year view of the planning board; price-matrix paste; leave and advance effects on payroll; audit timelines (partial).
- **Fictional numbers:** amounts and hours are illustrative and do not reproduce the product's calculator.

## Unresolved product questions

1. **First commercial contract pricing (G-01 / OQ-1).** The wizard assumes a contract and price list can be created together as an initial bundle. Today the price list can only follow the contract. The noor contract shows today's workaround.
2. **Billing parameters at contract creation.** The current create path does not store them; they take the defaults. The wizard assumes they are stored.
3. **Settlement with an unfrozen contributing department (OQ-2).** The prototype blocks full-month settlement for that person until every department's run is frozen. The alternative is an explicit partial settlement.
4. **Range signing of daily sheets (OQ-3).** The prototype keeps per-day signing with a guided day-by-day walk.
5. **Close vs payment files.** The close checklist marks payment files as not available. Confirm whether files gate close.
6. **Price-less contract and close.** Payroll close does not depend on the client price list, so a department under a contract with no price list can still close its payroll month while its billing cannot compute. Should the work-month show a billing-readiness lane?
7. **Approval of a close proposal.** The prototype refuses approval while any prerequisite is open. Confirm against the product rule.
8. **Work-month for site supervisors (OQ-6).** They get the not-available state and a pointer to the grid.
9. **Out-of-roster work that is not accepted.** The prototype treats it as unresolved, blocking the sheet. There is no explicit "reject" decision.

## How it was validated

- **Business facts.** Three read-only research passes over the code produced the facts the prototype follows: the authz matrix, contracts and enums, migrations, the settlement service, daily-sheet readiness, and the decisions log. Some product labels are inconsistent between screens. In those cases the prototype picks one, for example «مفتوح / مقترح للإقفال / مقفل».
- **Browser QA.** Three independent QA passes walked the journeys in headless Chrome at 1440 and 390 px, for every role. They found 66 issues: 6 P1, 38 P2 and 22 P3. All P1 and P2 issues were fixed and re-verified, apart from the owner questions listed above. The P1 issues were:
  - SS and allowances duplicated on concurrent contracts
  - the project manager able to freeze a run
  - a stale payslip link after the SS fix
  - close proposable before settlement ran
  - coverage approvable by the system admin
  - close approval impossible from the queue
- **Final sweep.** 40 routes × 8 roles × 2 widths, with no JS errors, error states or horizontal page scroll. Each module's end-to-end journey scripts pass on the final file.
