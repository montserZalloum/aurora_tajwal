# Tajwal operational learning journeys

These are dependency paths, not a required click order. A screen shown after another may be reached from the sidebar rather than by a direct in-app link. The map is anchored to commit `cc909cb0` (28 Sep 2026). Follow the linked screen and concept notes for prerequisites and limits. Sources: [operational lifecycle](../OPERATIONAL-LIFECYCLE.md), [workflow map](../WORKFLOWS.md), [dependencies](../DEPENDENCIES.md), [typed screen relationships](../SCREEN-RELATIONSHIPS.md).

## 1. Start a client operation

**Why:** establish the commercial party and the place where work can occur. **Start:** default legal entity and base catalogues/rules exist. **End:** client, dated commercial contract, site and department exist; pricing/package setup is available.

**Sequence:** [[A-1 - Clients & commercial contracts]] → [[A-2 - Sites & departments]] → [[A-4 - Price lists]] → [[A-3 - Work packages & POs]]. [[Client and Site]] → [[Commercial Contract]]; job/grade cells in [[A-5 - Job titles & grades]] support price lists. The first contract precedes its price list; after activation, the list still needs the contract pointer. Optional site profile is documented in A-2; client approval configuration is a later branch through [[A-14 - Approval chains]]. See WF-01 and lifecycle Phase 2.

## 2. Bring workers into service

**Why:** create a person and the employment contract needed for assignment and attendance. **Start:** site and job title exist. **End:** approved or committed person and dated contract are available.

**Sequence:** individual path [[E-7 - Field onboarding]] → [[E-1 - Employee register]] → [[E-3 - Employment contracts]] or bulk path [[E-8 - Bulk mobilization]] → [[E-1 - Employee register]] → [[E-3 - Employment contracts]]; use [[E-2 - Employee file]] for the person file and payment profile. [[Employment Contract]] is distinct from [[Commercial Contract]]. A field draft cannot yet hold a contract; E-8 commits people and daily contracts. Unknown badge later branches to [[E-4 - Badge mapping]]. See WF-13–17 and lifecycle Phase 3.

## 3. Plan work and assign it

**Why:** express the expected work before comparing it with actual attendance. **Start:** site/department and employment contracts exist. **End:** dated pattern assignments and derived required hours are visible.

**Sequence:** [[R-1 - Shift types]] → [[R-2 - Cycle definitions]] → [[R-3 - Pattern register]] → [[R-5 - Assignment timeline]] → [[R-7 - Required hours]]. [[Shift]] → [[Cycle]] → [[Work Pattern]] → [[Roster Assignment]] → [[Required Hours]]. The yearly-plan route [[R-4 - Yearly plan]] creates monthly slices where used; it is not universal. Special periods [[R-8 - Special months]] affect projections. A forward [[Roster Flip]] uses [[R-6 - Roster flip]] → [[R-11 - Transition days]]; assignment split/close stays in R-5. A client's declaration [[R-9 - Client roster declaration]] → [[R-10 - Roster variance]] is a comparison input, not the internal assignment. See WF-18–21 and WF-37–38.

## 4. Capture and review daily attendance

**Why:** turn observed work into evidence and a reviewed department day. **Start:** device/site, identifier, person and active contract are available for imported punches; a roster helps comparison but is optional for classification. **End:** attendance records, classification requests and, when signed, a daily sheet exist.

**Sequence:** device setup [[A-15 - Fingerprint devices & enrolment]] → template [[T-15 - Import templates]] → import [[T-5 - Attendance import]] → pairing repair when needed [[T-6 - Punch inspector]] → day review/sign-off [[T-2 - Daily attendance sheet]] → [[T-9 - Signed daily sheet]]. The manual route uses [[T-1 - Monthly attendance grid]] → [[T-2 - Daily attendance sheet]] and corrections [[T-8 - Attendance adjustments]]. Unknown badges go to [[E-4 - Badge mapping]]; imported file preview is not ingest. [[Attendance Pairing]] → [[Attendance Record]] → [[Daily Sign-off]]. See WF-24–26, WF-40–42.

## 5. Resolve exceptions and review the month

**Why:** establish complete, trustworthy classification before money operations. **Start:** daily records and rule-set coverage have been generated. **End:** coverage and blocking exceptions are reviewed for the department-month.

**Sequence:** [[T-4 - Employee month]] → [[T-7 - Review queue]] → [[P-1 - Monthly cycle dashboard]]. [[Classification]] and [[Review Queue]] link the observed days to readiness. Queue resolution may route back to [[T-6 - Punch inspector]] or [[E-4 - Badge mapping]]; overtime policy uses [[A-17 - Overtime authorisations]]. Roster comparison uses [[T-13 - Roster mismatch]] or [[T-14 - Roster vs actual]]; required hours are read in [[R-7 - Required hours]]; holidays use [[A-8 - Public-holiday calendar]]. Roster-null classification is valid, while missing/stale classification is a payroll gate. See WF-27, WF-43–48 and lifecycle Phases 6–7.

## 6. Pay, disburse and close

**Why:** convert reviewed attendance into pay, settle it and close the month after disbursement is ready. **Start:** open/reopened period, active system rules and complete classification by default. **End:** frozen final payment run, settled net payable, current payment file(s) and approved close.

**Sequence:** [[P-1 - Monthly cycle dashboard]] → [[P-2 - Payroll run]] payment version → freeze with reason → [[P-12 - Settlement assembly]] → [[P-10 - Disbursement]] → [[P-11 - Period close]]. Use P-3 and P-4 to review versions and payslips as needed. [[Payroll Run]] → [[Payroll Override]] / [[Negative Net]] review → freeze the selected version → [[Settlement]] → [[Payment Instruction]] → [[Month Close]]. P-2 has audit → post-audit → payment versions; a guarded classification override requires separate permission and reason. P-11 proposes then a different actor approves and snapshots the frozen run. Closed-month differences route to later-period P-7, or a reasoned reopen at P-11; do not teach direct closed-month editing. See WF-29–30 and WF-49–52.

## 7. Bill the client and correct invoices

**Why:** turn classified, priced work into invoices and profitability. **Start:** in-force computed-basis commercial contract, complete classification, and completed/frozen payroll for payroll-derived components. **End:** issued invoice and reviewed profitability.

**Sequence:** [[B-1 - Billing lines]] → [[B-2 - Invoice builder]] → [[B-4 - Profitability]]. [[Billing Line]] is invoice source. Client approval, if enabled, branches through [[A-14 - Approval chains]] → [[C-1 - Client daily portal]] or [[C-2 - Client monthly portal]] before issue; [[Client Approval]] never gates payroll. Issued-invoice correction uses [[B-6 - Credit notes]]. Billing may proceed after close; close is not itself the billing computation. See WF-33–35 and lifecycle Phase 11.

## Source boundaries

The operational map describes `cc909cb0`, while the live working tree has newer edits. R-12 temporary coverage exception is branch-only in that map and is **not** a screen to teach as shipped. `SCREEN-INVENTORY.md` counts 85 registered screens; other docs say 82. Verify a newer source snapshot before teaching changed behavior. See [coverage gaps](../COVERAGE-GAPS.md) and [navigation gaps](../NAVIGATION-GAPS.md).
