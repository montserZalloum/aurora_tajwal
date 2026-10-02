# Full-lifecycle acceptance run 01: QA-PHX (Phosphate), July 2026

> **Re-verified 26 Sep 2026 at `1e0d89a`:** see [verification-2026-09-26/VERIFICATION-REPORT.md](verification-2026-09-26/VERIFICATION-REPORT.md). E2E-001/003/004/007/008 fixed; E2E-006 partly fixed; E2E-005 still reproduces. July is now closed after one owner-approved DB reset (E2E-009). New: E2E-009…016.

**Verdict: FAIL, with the month close BLOCKED.**

A real user can take a new customer from creation through import, automatic classification, review and a payroll computation using only the UI. The July close cannot be completed, for two reasons:
- No UI can record the registered SS wage, so every SS-covered payslip halts ([E2E-007](issues/E2E-007.md)).
- Attendance classification invents holiday hours on every overnight shift ([E2E-004](issues/E2E-004.md)). This moves hours out of basic and overtime into a premium bucket.

The payroll formulas themselves reproduce exactly from the attendance the product recorded.

- **Run:** `2026-09-25-run-01`, executed 25–26 Sep 2026 (Asia/Amman).
- **Product:** commit `2767bd7` (a detached worktree, so the live tree's uncommitted work was excluded).
- **Environment:** an isolated DB `tajwal_qa_e2e_r01`, API on :3100, app on :4273. Details are in [scope-and-environment.md](scope-and-environment.md).
- **Division of work:**
  - Execution was by Codex `gpt-6-luna`/max in lanes A, B and C.
  - Orchestration, review, adversarial checks, the C04 approval-evidence capture and this report were by Claude.
  - The Codex lane lost API access (HTTP 401) during C04. Everything after that point is labelled as orchestrator work in the [journey log](journey-log.md).

## 1. Cohort, and why it was chosen
Phosphate July 2026 is the only period in the customer files that has device punches (`Transaction_July_2026.xlsx`), the customer's own payroll workbook (`Phosphate_Salary_7_2026.xlsx`) and a roster, all together. That makes it the only period where import, classification and payroll can each be checked against source.

All four employees are real source rows, pseudonymized ([source-manifest.md](data/source-manifest.md)). Only the file/sheet/row trace appears here; the name crosswalk is private and outside the repo.

| Alias | Source rows (SALARY / الدوام / Roster / Transactions) | Pattern | What it exercises |
|---|---|---|---|
| QA-E01 | 57 / 32 / 5 / 774–805 | A2, fixed evening | 14 overnight shifts, all crossing midnight |
| QA-E02 | 50 / 25 / 11 / 1002–1042 | B4, rotating | an absence (29 Jul), an orphan check-out, 7 crossings, mixed morning and evening segments |
| QA-E03 | 41 / 16 / 4 / 1043–1086 | A1, fixed morning | 4 worked roster rest days (out-of-roster acceptance), excess hours, an 18 h shift |
| QA-E04 | 43 / 18 / 4 / 1670–1708 | A1 | duplicate and noise punches, an unmatched check-in rescued by roster-assisted pairing (22 Jul) |

All four are شفتات (shifts pay). The source has no contract dates, so `2026-01-01` is a visibly synthetic start date.

## 2. Reused prerequisites versus what the UI created
- **Reused (seed, not created by this run):**
  - the accounts U-152 (super_admin), U-133 (hr), U-104 (payroll_accountant) and U-140 (project_manager)
  - the legal entity, rule set and templates, the 2026 holiday calendar (no July holiday), the close policy (proposer payroll_accountant → approver hr), and the OT authorisation gate (2026-01-01)
  - the seed was run with `TAJWAL_SEED_SKIP_WALK=1`, so there was no demo payroll history
- **Created through the UI:**
  - client `QA-PHX` and commercial contract; job title and grade; site `QA-PHX-S1` and department `QA-PHX-D1`
  - 4 persons (E-7, HR-approved); 4 شفتات contracts (E-3)
  - 4 shift types, 3 cycles, and 3 generated July patterns; 4 assignments
  - device `QA-PHX-DEV-01` and 4 badges
  - the BioTime import (T-5)
  - the out-of-roster acceptances (T-2) and the OT dispositions (T-7)
  - SS enrolment ticks (E-2)
  - 3 payroll runs (P-2), a close proposal and 4 blocker overrides (P-11)
- **No API or SQL business writes were made.** Every DB and API access was a guarded SELECT or GET.

## 3. Stages completed
Full table: [coverage.md](coverage.md).

| Group | Result |
|---|---|
| Login and organisation (B01–B02) | PASS |
| People (B03) | PASS via the alternative path. The original draft was stranded (E2E-001). |
| Contracts (B04) | FAIL (E2E-006, rate unit) |
| Roster, device, badges, import, automatic classification, review (B05–B09) | PASS |
| Targeted checks (B10) | FAIL (E2E-003) |
| Attendance checkpoint AC-1 (B11) | FAIL (E2E-004) |
| Payroll run (C01) | FAIL: all runs `halted` (E2E-007) |
| Payslip review (C02) | PASS |
| Payroll comparison (C03) | Payroll layer PASS; overall FAIL (inherited) |
| Close (C04) | BLOCKED: approval refused, 409 `no_payment_run` (E2E-007, E2E-008) |
| Post-close restrictions (C05) | BLOCKED (never closed) |

## 4. Expected versus observed
### Attendance (AC-1, [attendance-checkpoint.md](data/attendance-checkpoint.md))
| Alias | المطلوب | Actual h | Expected basic / OT / rest / holiday | Observed basic / OT / rest / holiday |
|---|---|---|---|---|
| QA-E01 | 168 ✓ | 179.25 ✓ | 168 / 11.25 / 0 / 0 | 89.82 / 0 / 0 / **89.43** |
| QA-E02 | 204 ✓ | 204.25 ✓ | 191.25 / 13 / 0 / 0 | 152.97 / 6.25 / 0 / **45.03** |
| QA-E03 | 168 ✓ | 235.50 ✓ | 167.25 / 19.75 / 48.5 / 0 | 167.25 / 19.42 / 48.5 / **0.33** |
| QA-E04 | 168 ✓ | 182.00 ✓ (roster-assisted) | 167.25 / 14.75 / 0 / 0 | 167.25 / 14.43 / 0 / **0.32** |

Also MATCH:
- worked days
- QA-E02's absence on 29 Jul
- QA-E03's accepted rest days
- entry-day attribution of overnight shifts (BR-5)
- duplicate-import refusal
- automatic classification

The QA seed has no holiday between 18 Jun and 25 Aug. All the holiday hours are produced by E2E-004.

### Payroll ([payroll-comparison.md](data/payroll-comparison.md))
All product values are **halted previews**; nothing was settled or frozen.

| Alias | Oracle baseline net (rules) | Oracle priced on observed attendance (pre-tax, SS 0) | Product preview net (after tax, SS 0) | Customer sheet net |
|---|---|---|---|---|
| QA-E01 | 705.77 | 1017.18 | 1003.8228 | 705.775 |
| QA-E02 | 871.12 | 1091.77 | 1074.6850 | 872.3627 |
| QA-E03 | 1782.55 | 1991.42 | 1867.7119 | 1657.1132 |
| QA-E04 | 1014.00 (kept-only) / 1099.30 (roster-assisted) | 1192.24 | 1168.8540 | 1182.884 |

- **Payroll layer:** every product earning line equals the oracle priced on the product's own attendance. Pricing (`basic × rate ÷ المطلوب`), 4 dp truncation and the traces all check out.
- **The gap from the rules baseline is inherited**, from three sources:
  - E2E-004's phantom holiday lines: JOD 951.22 over the four employees, of which 317.07 is premium.
  - Rest-day ×1.5 instead of ×1.25 for QA-E03 (CONFIG: the new site has no site profile, and a profile can only be chosen when a site is created).
  - SS 0 (E2E-007).
- **Income tax** (13–124 JOD per slip) is UNVERIFIED because the brackets are undecided (DD-5).
- **The customer-sheet differences are explained**:
  - the customer paid 6 h and 13 h of OT to QA-E03 and QA-E04 with no authorisation evidence in the source
  - BR-3/BR-6a are intentional rule differences
  - the customer caps attendance at the roster, where Tajwal uses punch-duration rounding

## 5. Confirmed issues
| ID | Severity | Category | Title |
|---|---|---|---|
| [E2E-007](issues/E2E-007.md) | **Critical P0** | Missing workflow | No UI path for `ss_registered_wage`, so SS-covered payslips halt and the month cannot close |
| [E2E-004](issues/E2E-004.md) | **High P1** | Calculation (classification) | The midnight second pass creates holiday hours with no recognised holiday (23 crossings, 135 h) |
| [E2E-006](issues/E2E-006.md) | **High P1** | Calculation / data integrity | A شفتات rate is stored as "JOD/hour" but priced as a monthly salary |
| [E2E-001](issues/E2E-001.md) | Medium P2 | Functional workflow | An in-progress E-7 draft is unreachable after reload |
| [E2E-008](issues/E2E-008.md) | Medium P2 | Functional / UI | P-11 labels an SS halt «صافي سالب», and its checklist turns green while the close is impossible |
| [E2E-005](issues/E2E-005.md) | Low P3 | Identity validation | No duplicate-name disambiguation (`requirements.md` L360) |
| [E2E-003](issues/E2E-003.md) | Low P3 | Validation feedback | A duplicate client code gets a generic server error |

**Not a defect:** [E2E-002](issues/E2E-002.md) is a requirements question. U-140 sees all clients, which matches `api/test/authz/matrix.ts` L865–876, where clients are configuration.

## 6. Improvements
- [UX-001](improvements/UX-001.md): a duplicate-candidate notice in E-7.
- [UX-002](improvements/UX-002.md): explain a missing registered wage before running payroll. It is a companion to E2E-007, which the orchestrator reclassified as a defect: the product itself treats a NULL pot as a data defect and offers no UI remedy.
- Two observations with no issue filed:
  - A site profile can only be chosen when a site is created; A-11 «تطبيق على موقع» is disabled.
  - P-2's 3-month window will drop July on 1 Oct.

## 7. Blockers and their downstream effect
**E2E-007 → C01 halted → C04 approval refused → C05 not run.**

The only UI escape is to untick SS enrolment. That contradicts the source (the customer deducts SS) and would force a closure, so it was deliberately **not** done. E2E-004 does not block the close (`blocks_close=false`), but it makes any payroll produced unreliable.

## 8. Untested areas and remaining uncertainty
- **Untested:**
  - the post-close edit restrictions, re-running a frozen month, and فروقات routing
  - billing
  - leave, allowances and advances (none in the cohort)
  - holidays actually in the month (July has none)
  - a monthly (شهري) or daily pay model
  - OT authorisation through A-17
  - the U-104 self-approval refusal (response not captured, so UNVERIFIED)
  - the client portal and approval chains other than the close
- **Assumptions:**
  - The shift clock windows are QA-derived, so the lateness figures are UNVERIFIED.
  - The synthetic contract dates mean the first-month SS rule was not exercised.
  - The SS base is a proxy (the source rate).
  - Tax is undecided (DD-5).
  - The customer holiday calendar is unconfirmed.
- **Scope:** this sample is 4 employees × 1 month of one pay model. It does **not** show that the system is correct in general, and passing stages here are evidence only for the paths exercised.

## 9. Recommended fix order
1. **E2E-007:** a UI path (and permission) for the registered SS wage and enrolment date. It unblocks payroll completion and close for every UI-onboarded employee.
2. **E2E-004:** only split at midnight when the next or previous date is a recognised holiday. It affects every night-shift employee.
3. **E2E-006:** decide one meaning for the شفتات rate (a unit rule change, a pricer input change, or a separate monthly field), then check the seed's شفتات contracts.
4. **E2E-008:** show the real halt reason and include "completed payment run" in the P-11 readiness checklist.
5. **E2E-001:** list `in_progress` drafts in E-7 so they can be resumed.
6. **E2E-005, E2E-003:** validation and feedback polish.

Then re-run this cohort from C01 to cover C04 and C05.

## 10. Candidates for automated regression tests
- **Classification:** a work-day overnight interval with no holiday on either side should give `holiday_seconds = 0` and `midnight_split_applied = false`, and create no `midnight_ph_choice` item.
- **Classification:** an overnight interval that does cross into a real holiday should still split (a guard against over-correcting).
- **Payroll:** an SS-enrolled person created via the onboarding API path gets a registered wage through the new UI/API, and the payment run completes.
- **Payroll/contracts:** pricing a شفتات contract round-trips its unit, so an hourly-labelled rate is never priced as a monthly salary.
- **Close:** the close-blockers endpoint maps `ss_pot_missing` to its own kind, and the readiness checklist exposes "no completed payment run".
- **E-7:** an `in_progress` draft appears in a list and can be resumed.
- **Import:** re-uploading an identical BioTime file warns and creates no second batch. This PASSED here and is worth locking in.

## 11. Evidence and confidentiality notes
- Screenshots are in `screenshots/`, traces (sanitized, no network bodies) in `traces/`, and read-only verification outputs in `data/`.
- **Treat traces and data as confidential.** Do not commit or publish them.
- The run folder contains no real names, IDs or IBANs; this was confirmed by a scan against the private alias map.
- **Disclosure:** Lane A's executor printed source identity and bank fields into its own tool transcript while it was profiling (`tajwal-qa-work/lanes/lane-a/events.jsonl`, outside the repo). Nothing reached the run folder. Delete those transcripts when the run is archived.
- **Run-record corrections by the orchestrator:**
  - Lane C deleted `coverage.md` mid-rewrite; it was rebuilt.
  - Lane C's version of E2E-006 was overwritten by the orchestrator's version, which covers the same finding.
  - Lane C's override record lists 1 override, but the DB shows 4.
