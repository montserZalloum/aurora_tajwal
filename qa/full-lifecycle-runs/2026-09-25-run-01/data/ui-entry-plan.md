# UI entry plan

This is the planned entry order for later browser lanes. Values prefixed **QA** are synthetic fixture values. Source-derived values and all unresolved unit/date mappings are called out separately. Screen IDs and permissions were read from `app/src/nav/screens.ts`; field shapes were checked against the screen components and `packages/contracts` schemas. Lane A does not submit these entities through the UI.

## 1. Organisation and commercial shell — U-152 (`super_admin`)

### A-1 Clients and commercial contracts

Create one client:

| Field | Value |
|---|---|
| `code` | `QA-PHX` |
| `name_ar` | `شركة QA للفوسفات` |
| `name_en` | `QA Phosphate` |
| `tags` / `status` | `[]` / `active` |

Create commercial contract `QA-PHX-CC-01`, synthetic `valid_from=2026-01-01`, open-ended `valid_to=null`, `price_list_id=null`, `billable_default=false`, and `client_approval_enabled=false`. These are fixture values so attendance/payroll screens have an organisational customer. No source commercial contract dates, billable prices, or invoice terms were supplied.

### A-5 Job titles and grades

Create `QA-PHX-JT-01` (`مسمى QA-PHX-JT-01`, non-billing title) and `QA-PHX-G-01` (`درجة QA-PHX-G-01`, sort order 1). These generic labels avoid copying customer job descriptions. Do not create a title-rate matrix; E-3 stores the contract’s own rate.

### A-4 Price lists

Do not create a price list for this payroll-only dataset. A-1 contract accepts a null `price_list_id`; A-2 department stays inside the base commercial contract. No invoice/billing calculation is in this lane.

### A-2 Sites and departments

Create site `QA-PHX-S1`, name `موقع QA-PHX-S1`, client `QA-PHX`, timezone `Asia/Amman`, with no coordinates or site profile. Create department `QA-PHX-D1`, name `قسم QA-PHX-D1`, `opened_on=2026-01-01` (synthetic), `outside_base_contract=false`, and no price-list override. One site and department cover all four selected source rows; the source rows resolve to the same Phosphate work site/department group.

## 2. People and contracts — U-133 (`hr`)

### E-7 Field Onboarding (chosen individual path)

Create one draft per alias, with `name_ar` values `موظف QA-E01 تجريبي`, `موظف QA-E02 تجريبي`, `موظف QA-E03 تجريبي`, and `موظف QA-E04 تجريبي`, `site_id=QA-PHX-S1`, and synthetic `hire_date=2026-01-01`. `createPersonSchema` allows a null national ID; no fake number is needed in the data model. After submission, HR approves each draft before E-3, since a draft cannot hold an employment contract.

E-7 requires an identity/passport image and a personal photo before submission. Later UI lanes need QA-only, visibly synthetic placeholder files; source customer identity documents are not part of this dataset. The UI exposes OCR suggestions for national ID, date of birth, nationality, and name; do not accept any unsupported values from OCR without checking the synthetic fixture.

### E-8 Mobilization (read, not chosen)

The batch screen takes one site, optional work package/department, one attendance type, and row fields for Arabic name, national ID, ID/passport value, job title, daily rate, start date, readiness flags, and notes; the user previews before commit. It is a valid alternate new-person path but asks for a daily rate, while all selected source rows are shifts-paid. Do not use E-7 and E-8 for the same aliases; that would duplicate them. Possible rate-unit limitation is listed below.

### E-3 Contract Linking

Create one contract per approved person, linked to site `QA-PHX-S1`, department `QA-PHX-D1`, title `QA-PHX-JT-01`, grade `QA-PHX-G-01`, `attendance_type=شفتات`, synthetic `effective_from=2026-01-01`, `effective_to=null`, `overtime_eligible=true`, and mark the first/only contract primary. The contract source dates are `UNVERIFIED`.

**Rate field: POSSIBLE limitation to confirm in the UI lane.** The source provides a salary/rate numerator (763.00 / 1,010.00 / 1,391.10 / 1,194.20 JOD) and the independent rule prices shifts as `basic × salary ÷ المطلوب`. The E-3 schema and form lock `pay_rate_kind=hourly` for `شفتات`, while the source numerator is not stated as an hourly contract rate. Do not enter the numerator as a per-hour amount or invent a rate conversion. Confirm what E-3 accepts and whether payroll configuration has a separate salary input before committing these four contracts. The `qa-dataset.json` preserves both the source rate and `pay_model=shifts` without claiming a resolved UI conversion.

## 3. Roster — U-152 (`super_admin`)

### R-1 Shift Types

The customer roster gives hours per calendar day and broad morning/evening labels, but no exact planned clock start/end or handover time. These windows are **synthetic placeholders** needed by R-1’s required window fields and must be confirmed by the UI lane:

| Code | Window | Use |
|---|---|---|
| `QA-PHX-SH-12N` | 18:00–06:00 | A2 / B4 12-hour evening placeholder |
| `QA-PHX-SH-06N` | 18:00–00:00 | B4 short evening placeholder |
| `QA-PHX-SH-12D` | 06:00–18:00 | A1 12-hour morning placeholder |
| `QA-PHX-SH-06D` | 06:00–12:00 | A1 short morning placeholder |

Site = `QA-PHX-S1`; handover is null; no device credentials are involved. These clocks do not alter the oracle, which prices exact source punch duration against source roster hours. They can affect lateness and roster-assisted pairing, so confirm before interpreting those UI outputs.

### R-2 Cycles

All cycles are department-scoped to `QA-PHX-D1`; set `boundary_day=null` because the source patterns do not consistently place every segment boundary on a whole-week boundary. Dates below reproduce the source roster sequence; cycle shift windows remain provisional as above.

| Code | Length / anchor | Sequence |
|---|---|---|
| `QA-PHX-C-A2` | 14 days / `2026-01-04` | `QA-PHX-SH-12N` × 7, rest × 7 |
| `QA-PHX-C-A1` | 14 days / `2026-01-04` | `QA-PHX-SH-06D` × 1, `QA-PHX-SH-12D` × 6, `QA-PHX-SH-06D` × 1, rest × 6 |
| `QA-PHX-C-B4` | 28 days / `2026-01-01` | `QA-PHX-SH-12N` × 3, rest × 7, `QA-PHX-SH-06N` × 1, `QA-PHX-SH-12N` × 6, `QA-PHX-SH-06N` × 1, rest × 6, `QA-PHX-SH-12N` × 4 |

Use `transition_day_rule=split_at_handover` only as the form default; no source transition rule was stated. This parameter has no effect on the July rows supplied here.

### R-3 Patterns and R-5 Assignment Timeline

Create three `date_range` patterns scoped to site/department, each for `2026-07-01` through `2026-07-31`, using the daily hours and work/rest dates in `qa-dataset.json`. Assign the A1 pattern to both `QA-E03` and `QA-E04`:

| Pattern | Source pattern | Assignment |
|---|---|---|
| `QA-PHX-P-A2` | Roster row 5 | `QA-E01` contract, July 1–31 |
| `QA-PHX-P-B4` | Roster row 11 | `QA-E02` contract, July 1–31 |
| `QA-PHX-P-A1` | Roster row 4 | `QA-E03` and `QA-E04` contracts, July 1–31 |

Each work day carries 6 or 12 hours and the matching provisional shift type; each 0-hour day is a rest day. Assignment rows depend on people and contracts being created first. Prefer source-derived daily date ranges over relying on a generated cycle when confirming the exact July slice. Training gap G-03 (pattern authoring and roster setup) is background to **confirm** in the UI lane, not a finding.

## 4. Device, badge mapping, and import

### A-15 Devices — U-152 (`super_admin`)

Create device serial `QA-PHX-DEV-01`, name `QA Phoenix BioTime Device 01`, site `QA-PHX-S1`, model null, `badge_source=device`, `connection=export_file`, `has_credentials=false`, poll interval default, and QA location. The serial is the import join key. No credential is supplied or needed for an uploaded export.

### E-4 ID Mapping — U-133 (`hr`)

For each alias, add a `biotime_id` identifier: values `9101`, `9102`, `9103`, `9104`; `scope_device_serial=QA-PHX-DEV-01`, `scope_site_id=QA-PHX-S1`, source `QA-PHX-2026-07-transactions.xlsx`, `valid_from=2026-07-01`, `valid_to=2026-08-01` (half-open). These are new synthetic badges, not the source BioTime IDs.

### T-5 Import Console — U-152 (`super_admin`)

Upload `data/imports/QA-PHX-2026-07-transactions.xlsx` as the primary `biotime_export`; select the QA device/site and the declared July-to-August-1 source window. Preview and review the imported row counts, pairing/cleaning notices, and orphan punch before confirming the import. The CSV twin is a fallback `csv_upload` only if the XLSX route is unavailable.

## POSSIBLE limitations to confirm (not defects)

- E-3 locks the `شفتات` contract unit to hourly while the customer sheet gives a monthly numerator for the shifts formula. Confirm the accepted representation before saving contracts.
- R-1 requires exact clock windows; the source only supplies daily hours and broad shift labels. The QA windows above are provisional and should not be treated as source facts.
- The source contains two same-state repeats and one adjacent short IN→OUT noise pair. M4-R-D6/PD-342 can reconsider discarded noise using an unambiguous roster clock window, but the source roster provides no clock windows. Confirm the kept-only import outcome and any roster-assisted disposition in the UI lane; do not treat the oracle's baseline as a confirmed product defect.
- Source hire/effective dates and a separate registered social-security wage are absent. Synthetic fixture dates support July coverage; the SS basis in the oracle is explicitly a proxy, and source eligibility for the first-month-under-16-days rule is UNVERIFIED.
- E-7 requires identity and photo files not supplied with these payroll/time sheets; later lanes must use QA-only placeholder images.
- The source `الدوام` / SALARY daily totals differ from exact punch durations after the documented daily rounding. The oracle reports that difference as an attendance-layer comparison; it is not classified as a product defect in Lane A.
- No public holiday falls in July in the QA seed, but the calendar has not been confirmed by the customer.
