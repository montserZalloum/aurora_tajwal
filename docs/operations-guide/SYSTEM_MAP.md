# Tajwal — Business System Map

> A BUSINESS map, not a software map. It answers: what does the company do, which business areas exist in the system, how do they connect, and in what order must things be done. Updated as the guide grows. Last updated: 2026-09-22 (Phase 4).

## 1. What the business does

Tajwal (تجوال) is a Jordanian **manpower contractor**. It employs ~650 permanent workers (and mobilises hundreds more in emergency "shutdown" surges) and places them at industrial clients' sites — Jordan Phosphate (الفوسفات), Attarat, AMCO, Cementra (سمنترا), GAS, Golden Triangle, Tadamon, the refinery and others.

The money loop is simple to state and complicated to run:

1. A **client** signs a **commercial contract** that fixes the **sale rates** (what the client pays per hour, per job title and grade).
2. Tajwal **hires people** and gives each of them one or more **employment contracts** (what Tajwal pays them, per site).
3. Every worker is put on a **roster** (a shift pattern) at a client **site → department**.
4. Every day, **attendance** is captured (fingerprint devices, client devices, Excel imports, or a supervisor's tablet sheet).
5. The captured hours are **cleaned** (review queues), **classified** into basic / overtime / rest-day / holiday hours, and pushed through an **approval chain** that can include the client's own representative.
6. Approved hours drive **payroll** (monthly cycles or free-date "shutdown" cycles; advances, leave, social security, settlements, payment channels) and — the same hours priced at sale rates — **billing** to the client.

Everything is **Arabic-first, right-to-left**. Almost every rule (pay model, divisors, overtime multipliers, holiday recognition, approval stations, queue deadlines) is **configuration**, not a fixed rule — each client, site, department, month and even person can differ.

## 2. Build status (what exists today)

| Business area | Screens | Status |
|---|---|---|
| Foundation: rule sets, tags, site profiles, configuration completeness | A-9, A-10, A-11, A-12, A-16 | Built |
| Clients & commercial contracts, sites & departments, work packages/POs, price lists, job titles & grades, lookups | A-1 … A-6 | Built |
| Users, roles, data scope, field visibility; external (client) users & delegations | A-13, A-18 | Built |
| Employees, contracts, badge mapping, duplicate merge, financial account, field onboarding, bulk mobilisation | E-1 … E-8 | Built |
| Holiday calendar, shift types, cycles, patterns, yearly plan, assignments, flip, المطلوب, special months, client roster declaration, variance, transition days | A-8, R-1 … R-11 | Built |
| Attendance: monthly grid, daily/weekly sheets, per-employee month, import console, punch inspector, review queues, adjustments, signed sheet, offline capture & sync, device health, roster mismatch | T-1 … T-14, A-15, A-17, A-20 | Built |
| Hour classification (no screen of its own; feeds queues and payslip traces) | — | Built |
| Approval chains and client portal (daily/monthly) | A-14, T-16, C-1, C-2 | Built and documented (Phase 6) |
| Queue SLAs, employee portal and notification centre | A-19, S-1, N-1 | Documented only where noted; deeper operational guides remain for later phases |
| Payroll: cycle dashboard, run, version diff, payslip, leave, advances, settlements, social security, free-date cycle, disbursement, close, settlement assembly, transfers, leave types, end of service | P-1 … P-13, A-7, E-10 | Built |
| Billing: billing lines, invoice builder, non-labour catalogue, profitability, AMCO sheet, credit notes | B-1 … B-6 | **Not operational** — since 2026-09-23 the six screens open from the menu but work on built-in sample data (nothing they do is saved); parts of the server (invoices, non-labour items, invoice templates) exist without a screen calling them; the rest is still being built (Q-64). Do not teach or use for real invoicing. |
| Reporting, audit explorer, opening balances (migration) | RP-1 … RP-4, E-9 | **Not built** |

## 3. The end-to-end lifecycle

```
SETUP (senior admin, once)
  rule sets · tags · site profiles · configuration completeness check
        │
        ▼
COMMERCIAL ONBOARDING (per client)                 ◄── Phase 1 of this guide
  client → commercial contract (period, price list, invoice template,
  holiday recognition) → sites → departments (dated: open / close)
  → work packages / POs → price list rows (title × grade × hour class → rate)
        │
        ▼
REFERENCE DATA (once, then maintained)             ◄── Phase 1 of this guide
  job titles & grades · lookups — seven lists (nationalities, contract types,
  banks, exchange houses, allowance types, settlement categories, non-labour
  items; reason codes live in their own catalogue) · holiday calendar
        │
        ▼
ACCESS (per person who uses the system)            ◄── Phase 1 of this guide
  internal users with roles + data scope · external client representatives
  (invitation → verification → re-verification → offboarding) · delegations
        │
        ▼
PEOPLE (per hire)                                  ◄── Phase 2 of this guide
  a person enters ONLY through field onboarding (E-7: photos → temporary
  file → HR approval = job number, status تحت التجربة) or the bulk
  mobilisation sheet (E-8: preview → commit = person + one contract per row);
  no «new employee» form on the desktop
  → employee file completed (E-2: SS, disbursement channel, documents)
  → employment contract(s) (E-3: site [+ department], title, نوع الدوام,
    pay rate in the unit نوع الدوام dictates, OT eligibility, [from, to);
    one primary per person; amend = close + successor; move = close + new;
    the client's sale rate is NOT entered here — it belongs to A-1/A-4 and
    shows on E-3 read-only)
  → device registered per site (A-15) → badge mapped from the unresolved-badge
    queue (E-4; a never-seen badge cannot be mapped from any screen)
  → duplicates merged onto the survivor (E-5) → financial account (E-6, read-only
    until payroll)
        │
        ▼
ROSTERS (per site/department/month)                ◄── Phase 3 of this guide
  shift types (window, midnight, handover) → cycle (length, anchor, pieces;
  only its first piece is authorable on screen) → generated patterns (one per
  crew offset; identity = code + scope + period) → assignment segments per
  CONTRACT ([from, to), department = the contract's, never overlapping; the
  FIRST segment of a worker is not on screen) → المطلوب and ساعات الروستر
  (derived, never typed; refreshed in the same transaction as every change)
  → flip (preview → confirm, forward-only) writes the transition day (split at
  the OUTGOING shift's handover — 6 + 6 for a 12:00 handover, 0 + 12 when the
  handover is the window start — / double / rest) → holidays turn work days into PH on save (confirmation is
  governance; recognition is billing) → special periods (Ramadan) scale hours
  → the client's declaration (D/N/OFF, «12*2», heads; loaded by the system team)
  mapped to patterns → variance declared − employed (unpriced)
        │
        ▼
ATTENDANCE CAPTURE (every day)                    ◄── Phase 4 of this guide
  punch files imported on T-5 (BioTime export / FILO / CSV — device pulls do
  not bring punches in this version, Q-45) → cleaning (duplicates, noise; never
  deletes) → badge identification (unknown/ambiguous → quarantined + review
  item) → pairing IN/OUT (entry day = the IN punch's day; nights count once)
  → one attendance RECORD per contract × entry day (source آلي)
  and/or the supervisor's daily sheet per DEPARTMENT × day (T-2; the roster's
  suggested fill pre-loaded into empty cells, confirmed → مقترح; typed → يدوي;
  a device record wins; out-of-roster days pay nothing until accepted)
  or the same on a tablet offline (T-10 → outbox → «مزامنة الآن» on T-11)
  → SIGN the day (open → supervisor-signed; the day's cells lock; later changes
    are adjustments) → printed signed sheet (T-9) signed by the client on paper
  → read-only checks: per-employee month (T-4), roster vs actual (T-13/T-14),
    device health (T-12)
  Department-less contracts (the E-8 crew) cannot be captured anywhere (Q-20).
        │
        ▼
CLEANING & REVIEW (every day, BEFORE signing)      ◄── Phase 5 of this guide
  → review items — T-7 «إجراءات تحت التحقق» (unknown badges, unpaired punches,
    >16 h days, geographic impossibility, sync conflicts, unauthorised overtime …):
    assign / defer / escalate / resolve; a resolution closes the TICKET only —
    the data change is made on its own screen (Q-62); due time 48 h → رئيس القسم
  → adjustments to an EXISTING record: T-1/T-2 F2 before signing, T-8 after
    («تصحيح» / «تقدير (BR-16)» within the 1-hour ceiling / «إصلاح»; reason +
    note; immediate; re-classifies) — T-8 reaches only آب 2026 (Q-53)
  → overtime = work-day hours above the roster; uncovered = «إض. غ.مفوَّض» +
    a blocking item; an authorisation on A-17 (document mandatory, authoriser ≠
    requester) re-classifies and closes the item — A-17's lists are demo data
    in this version (Q-54); rest-day / PH work is never overtime (Q-58)
  A signed day locks direct editing in T-2. After submission, changes follow the
  approval rules below; a return is not a separate recall request (Q-55 resolved).
        │
        ▼
APPROVAL (one daily sheet: department × day; the dated chain that governs the department: its own, its site's or its client's)
  T-2 supervisor sign = submit; missing valid chain refuses signing (F-9)
  → sender chooses one allowed forward destination; required stations cannot skip
  → T-16 internal inbox and, when configured, the external client portal
  → actual path is stored; every rejection needs a reason and returns one path step
  → returned internal holder gets temporary edit authority; client never edits
  → changes while waiting stay at that station with a visible diff
  → changes after completion invalidate approval and restart at the preparer
  T-4 shows the employee's approval path read-only; it is not an action inbox
        │
        ▼
CLASSIFICATION (automatic)
  basic + overtime + rest-day + holiday = total actual hours (the continuity rule)
        │
        ▼
PAYROLL (monthly, or free-date for shutdowns)
  full-chain approval gates payment-run start, freeze and close
  «N كشف يومي لم يكتمل اعتماده»; audit/post-audit previews remain available
  final payment version is frozen with a reason in P-2 while the month stays open
  P-12 settles that frozen version → P-10 creates current files → P-11 closes (PD-689…691)
  leave · advances · run (audit → post-audit → payment versions) · payslip (السلب)
  · social security · settlements & فروقات · internal transfers (نقل / على راتبه)
  · disbursement by channel (bank, cash, exchange house, wallet) · held (موقف)
        │
        ▼
PERIOD CLOSE (per department × month)
  after settlement and current disbursement files: propose → approve (a different person)
  → snapshot the already-frozen version → reopen only with a reason
        │
        ▼
BILLING
  full-chain completion gates source lines, invoice preview and issue; no override
  «اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية» (PD-657)
  screens in this checkout remain demonstration-only (Q-64)  →  REPORTING (not built)
```

## 4. Dependency rules a new admin must know

| To do this … | … this must already exist |
|---|---|
| Create a site or department | The client (a commercial contract is a business prerequisite for rostering and billing, not a validation of the site form) |
| Create a work package (A-3, since 2026-09-21) | The client; an optional commercial contract that belongs to that client; a name and a start date; super_admin / project_manager |
| Create an employment contract for a person | An **approved** person (not a draft — a draft is refused), a job title, and the site (department optional) — chosen by name from searchable pickers («الموقع», «القسم», «المسمى الوظيفي», code shown as a hint; since 2026-09-21); only مدير المشروع and الموارد البشرية may create/amend/close, HR alone sets the primary. Grade / contract type / work package are not fields on the form (Q-17) |
| Map a fingerprint badge to a person | A registered device on the person's site (A-15), an approved person, and — in the inspected version — a badge that already appears in E-4's unresolved-badge queue (there is no «add badge» form) |
| Put a person on a roster | A pattern generated for the period (needs shift types and a cycle) and the person's employment contract; the segment's department must equal the contract's *exactly* (empty for empty — E-8 crew contracts take department-less segments; R-5 always sends the contract's department, it has no department field); the contract's dates are NOT checked (Q-23). The first segment is created on R-5 «إسناد جديد» (person → start date → a contract live on that date → a pattern overlapping that month at the contract's site, site-wide or of the contract's department); existing segments are split and closed from their bar (Q-29 resolved 2026-09-23) |
| Generate a pattern | A cycle whose pieces add up to its length (R-2 authors one piece; the rest is a hand-off, Q-28) and the shift types it names; a rerun with the same inputs changes nothing |
| Flip a roster | Segments covering the effective date in the scope (otherwise the preview is empty), a pattern for the same site/department/year, an effective date ≥ today, a reason ≥ 3 characters; only super_admin / project_manager confirm (the configured authority); the preview must be the confirmer's own and younger than 30 minutes |
| Declare a special period | A site (the screen always writes site scope), optionally one pattern, a window that does not overlap another window of the same scope/pattern; ratio > 0 or whole-second hours |
| See a roster variance | The client's declaration rows for that contract × department × month (entered on R-9 with «إدخال إعلان العميل» — typed or pasted from Excel — previewed and confirmed) mapped or not, and segments WITH a department |
| Approve a field registration (E-7) | The draft was «أُرسل للاعتماد»; it waits in HR's «بانتظار الاعتماد» list (since 2026-09-21) and opens in «مراجعة التسجيل» from HR's own session or the notification link; only الموارد البشرية may approve/reject; a rejected draft cannot be resubmitted on screen (Q-52) |
| Commit a mobilisation sheet (E-8) | A preview whose fingerprint still matches; every row has a national ID or passport, a known job title, a daily wage and a start date not older than 60 days; only الموارد البشرية may commit |
| Merge two employee records (E-5) | A candidate pair produced by the duplicate scan (same national ID / passport / birth date + phone / badge — never a name alone), a fresh preview, a reason code and a note; HR only; irreversible |
| See المطلوب (required hours) for a month | An assignment segment inside the contract's dates — it is derived, never entered; R-7 shows only 2026 (Q-36) |
| Import a punch file (T-5) | A registered device whose serial matches every row (otherwise the whole batch fails); the badge mapped to the person on that device for that day (otherwise the punch is quarantined; after mapping, rerun the batch); مدير النظام / مدير المشروع / مدير الموقع |
| Get a suggested fill on the daily sheet | A roster segment for that contract covering the day with a WORK day (rest days and public holidays suggest nothing), a contract WITH a department (the sheet is per department), and no record already on that cell |
| Change the hours of a day that already has a record | An adjustment («نوع التعديل», reason code, note) by مدير النظام / مدير المشروع / مدير الموقع / رئيس القسم — not مشرف الموقع: on T-1/T-2 (F2) while the day is open, or T-8 after signing (T-8 reaches only آب 2026, Q-53). A returned internal holder also gets temporary, additive edit authority for that sheet. Changes during approval stay at the current station with a visible diff; changes after completion restart approval at the preparer. A «تقدير (BR-16)» may exceed DEVICE hours by at most the ceiling (1 h default); adjustment cannot create a record and is not refused on a closed month (Q-56) — Phase 5/6 |
| Sign a daily sheet (T-2 / T-10) | An open sheet for one department × day, a valid dated chain that governs its department on that date, and the capture permission (مشرف الموقع and above); open review items do NOT block it (Q-49). Signing starts the workflow in the same transaction. Already-signed legacy sheets are not backfilled (PD-660; Q-67) |
| Capture offline (T-10) | A reference slice downloaded for the tablet's site on T-11 while online (fresh 7 days); the worker's contract has a department; sending needs «مزامنة الآن» (Q-44) |
| Submit attendance into approval | A valid dated chain that governs the sheet's department on that date: its own, its site's or its client's. A missing or invalid chain refuses T-2 submission and never falls back to a less specific chain; there is no skip-as-approved state |
| Have a client representative approve on the portal | An invited external user tied to that client, a client station in the chain, and the sheet currently at that station |
| Start / freeze / close a payment run | Full-chain approval for every source daily sheet; audit and post-audit calculations/previews may run before completion. Freeze the final payment version in P-2; settle it in P-12 while open, prepare current P-10 files, then close through P-11 (PD-689…691). |
| Preview / issue a billing invoice | Full-chain approval for every billable attendance source; no approval override (PD-657). Billing screens in this checkout are demonstration-only (Q-64) |
| Compute payroll for a department-month | Classified hours and an open accounting period; any payment action also meets the approval gate above |
| Resolve a review item (T-7) | The item open / deferred / escalated; the queue permission (مدير النظام / مدير المشروع / مدير الموقع / مشرف الموقع / رئيس القسم); the data fixed first on its own screen (T-6, T-1/T-2/T-8, E-4, A-17) — the resolution itself changes nothing else (Q-62); a resolved item cannot be reopened |
| Authorise overtime (A-17) | A supporting document (PDF/image), a department, dates (one day for «شخص-يوم»), a reason; the signed-in authoriser different from the requester; مدير النظام / مدير المشروع / مدير الموقع / رئيس القسم. In this version the dialog lists demo data only — NUR authorisations go through the system team (Q-54) |
| Propose closing a month | No open "blocks-close" review-queue item for that department × month — by default the kinds «عمل إضافي غير مفوَّض», «فجوة راحة سالبة», «صافي سالب», «شرائح الضريبة مفقودة», «الروستر يتجاوز اليوم الاسمي» (a site rule may change the list) |
| Approve closing a month | The period is proposed, a payment-version run exists, and the approver is **not** the proposer |

## 5. Who does what (roles at a glance)

Detailed in Phase 1, lesson 3. In short: a **Super Admin** configures everything; **project / site managers** and **site supervisors** capture and sign attendance for their scope (but import files and adjust existing records only from site manager upward); **department heads** and **HR** approve stations; the **payroll accountant** runs, closes and disburses; **external client representatives** approve or reject on the portal only; **employees** see their own data on the employee portal. In the roster area (Phase 3) the **site manager (مدير الموقع)** builds the roster — shift types, cycles, generation, special periods, declaration import and mapping, splits and closes — and the **site supervisor** may split/close segments and preview flips; only the **project manager** (and super admin) confirms a flip and sets holiday recognition; HR shares holiday writing with them and reads the rest; the payroll accountant reads. In the people area (Phase 2) **HR (الموارد البشرية)** is the gatekeeper: it approves field registrations, commits mobilisation sheets, creates/amends/closes employment contracts (shared with the project manager), sets the primary contract, maps badges and merges duplicates; site managers and supervisors register people in the field and read; the super admin reads the people screens, may create/submit E-7 drafts (since 2026-09-21), and registers devices.

## 6. Where the guide goes next

Recommended training order (dependency order): Orientation & commercial setup (Phase 1, done) → People: employees, contracts, badges (Phase 2, done) → Rosters & required hours (Phase 3, done) → Attendance capture & the daily sheet (Phase 4, done) → Cleaning, review queues, adjustments & overtime authorisation (Phase 5, done) → Approval chains & the client portal (Phase 6, done) → Payroll cycle (Phase 7, next) → Month close & reopen (Phase 8) → Shutdown / free-date cycles (Phase 9) → Employee portal, delegations & notifications (Phase 10) → Billing & reporting (when built).
