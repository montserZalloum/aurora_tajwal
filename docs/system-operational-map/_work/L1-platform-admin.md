# L1 — Platform, Administration, Organisation Setup, Access Control, Workflow/Approvals, Notifications, Home/Login/Invitation

> Read-only operational map of the Tajwal product **as it exists today** at commit `cc909cb0`.
> Every claim is cited `path:line`. Arabic UI labels are verbatim from source. Docs may be stale;
> where docs and code disagree, the CODE wins and the conflict is recorded (§7).
> Lane scope: screens A-1 … A-21 (`app/src/nav/screens.ts:68-96`), S-1 (`:167`), N-1 (`:168`),
> plus non-registry pages `Home.tsx`, `Login.tsx`, `AcceptInvitation.tsx`.

---

## 1. Scope & method

### 1.1 What I read
- **Registry/routing/shell:** `app/src/nav/screens.ts` (full), `app/src/App.tsx`,
  `app/src/shell/ScreenGate.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `StatusBar.tsx`.
- **Pages (read in full):** all of `app/src/pages/admin/A01…A21`, `app/src/pages/portal/{S01EmployeePortal,N01Notifications}.tsx`,
  `app/src/pages/{Home,Login,AcceptInvitation}.tsx`; sibling dirs `admin/A13/`, `admin/A18/`, `admin/rule-editor/`; shared `app/src/ui/TagMembershipModal.tsx`, `InvitationLinkModal.tsx`.
- **API clients:** `app/src/api/{org,lookups,leave,rostering,rules,tags,site-profiles,users,workflow,delegations,queues,devices,authorisations,identity,attendance,audit,auth,notifications,employee,portal,query-plumbing}.ts`, `AuthBoundary.tsx`.
- **API controllers/services/guards:** `api/src/kernel/{org,lookups,iam,rules,audit}/*`,
  `api/src/surfaces/workflow/*`, `api/src/operations/attendance/{authorisation,devices}/*`,
  `api/src/operations/rostering/holiday.controller.ts`, `api/src/money/payroll/*`, `api/src/platform/sse.ts`.
- **Authorisation data:** `api/test/authz/matrix.ts` (3004 lines; 12 roles, 250 permissions, the allow/deny `GRID`, `SENSITIVE_PERMISSIONS`, SoD split arrays, `SENSITIVE_FIELDS`/`FIELD_GRID`) and `api/db/seed/access-control.ts` + `api/db/seed/accounts.ts` + `packages/seed-data/src/core.ts` (`USERS`).
- **Migrations:** `0004_audit`, `0005_iam`, `0006_rules`, `0101_org`, `0102_lookups_and_price_lists`, `0103_identity`, `0105_iam_completion`, `0107_audit_actions_and_invitations`, `0108_price_list_item_lifecycle`, `0110_grant_withdrawal`, `0200_rostering`, `0303_overtime_authorization`, `0304_devices_travel`, `0502_accounting_period`, `0506_leave`, `0510_settlement_and_payment`, `0601_approval_chains`, `0603_delegation_behaviour`, `0604_external_lifecycle`, `0605_close_policy`, `0606_notifications` (+`0609`,`0613`), `0704_invoices_templates_credit_notes`, `0715_price_list_name`, `0728_dry_run_kind_outcomes`.
- **Secondary docs (never authority):** `docs/screens.md`, `docs/screens-ar.md`, `docs/PRD.md` (spot), `app/AGENTS.md`, `docs/operations-guide/PROGRESS.md`.

### 1.2 Screens covered (26)
| Group | IDs | Count |
|---|---|---|
| Admin — org & sites | A-1, A-2, A-3, A-4 | 4 |
| Admin — reference data | A-5, A-6, A-7, A-8, A-21 | 5 |
| Admin — rule engine | A-9, A-10, A-11, A-12, A-16 | 5 |
| Admin — access & governance | A-13, A-14, A-18, A-19 | 4 |
| Admin — devices & attendance config | A-15, A-17, A-20 | 3 |
| Portals | S-1, N-1 | 2 |
| Non-registry pages | Home, Login, AcceptInvitation | 3 |

The registry holds **85** screens (`component: p(` occurrences = 85); docs say 82 (`docs/screens.md:5,18`) and Home/TopBar say 81 (`Home.tsx:36,79`; `TopBar.tsx:32`). The three registry screens absent from `docs/screens.md` are **A-21, B-7, T-15** (verified: `| A-21 |`, `| B-7 |`, `| T-15 |` not found there).

### 1.3 Method & confidence
Each screen was traced **page → `app/src/api/*` endpoint string → API controller → `@RequirePermission` guard → migration constraints/COMMENTs**. Groups were read in parallel; the lane author independently re-read A-21 and spot-verified controllers (`client.controller.ts`, `overtime-authorization.controller.ts`), the SoD constraints, the matrix extraction, and the seed mapping. **Fully verified:** A-1…A-4 (spot), A-8, A-13, A-17, A-21, S-1/N-1/login flow. Residual uncertainty is in §8.

### 1.4 The authorisation surface (basis for §9)
- 12 seeded roles, never created at runtime (`matrix.ts:63-76`; `access-control.ts:44-54`); Arabic names `access-control.ts:26-42`.
- 250 permission codes; shape `module.entity.action` enforced by CHECK (`0005_iam.sql:102-103`).
- Realm is the first dimension: `external_client_rep`/`external_client_admin` are `external`; all others `staff` (`matrix.ts:88-101`). A client rep can never be granted a staff scope (`matrix.ts:82-86`).
- `SENSITIVE_PERMISSIONS` (`matrix.ts:496-594`): write path demands a `reason` (422 without one).
- `SENSITIVE_FIELDS`/`FIELD_GRID` (`matrix.ts:2660-2981`): national_id, passport, birth_date, ss_registered_wage, pay_rate, billing_rate, IBAN, wallet_phone, and all phase-7 money figures, per role.
- The seed is generated from the matrix (`access-control.ts:1-19,71-83`), so the matrix **is** the access-control seed.

---
## 2. Screen entries

### A-1 — العملاء والعقود التجارية (Clients & commercial contracts)
- Route: `/admin/clients` · Component: `app/src/pages/admin/A01Clients.tsx` · Module/group: `admin` «الإدارة والإعدادات» (`screens.ts:55`) / «العملاء والمواقع» (`screens.ts:68`).
- Permission to open: `org.client.read` (`screens.ts:68`; gate `ScreenGate.tsx:24-31`). Writes: `POST /clients` → `org.client.create` (`api/src/kernel/org/client.controller.ts:63`); `PUT /clients/{id}` → `org.client.update` (`:72`); `POST /clients/{id}/archive|unarchive` → `org.client.archive` (`:86,98`); `POST /commercial-contracts` → `org.commercial_contract.create` (`commercial-contract.controller.ts:79`); `PUT /commercial-contracts/{id}` and `POST .../successor` → `org.commercial_contract.update` (`:89,99`). Reads: `GET /clients` (`client.controller.ts:30`), `GET /clients/{id}/commercial-contracts` (`:50`), `GET /sites` (`site.controller.ts:30`), `GET /price-lists?contract=` (`price-list.controller.ts:60`).
- Classification: setup + master/reference data + operational (monthly billing configuration); a dated entity (`screens.ts:68`).
- Purpose: register clients and the effective-dated commercial-contract chain that billing hangs off — contract period, price-list pointer, client-approval flag, re-verification cadence.
- Primary persona(s): `super_admin`/`project_manager` (only holders of all write codes, `matrix.ts:907-942`); read-only `site_manager`, `hr`, `payroll_accountant`, `internal_auditor` (`matrix.ts:901-930`).
- Reads: `client`, `commercial_contract`, `site` (count), `price_list` (fan-out per version). `GET /clients?status=&q=&include_archived=&page=&limit=` (`app/src/api/org.ts:202-211`), `GET /clients/{id}/commercial-contracts?as_of=` (`org.ts:237-240`), `GET /sites?client=` (`org.ts:464-468`), `GET /price-lists?contract=` (`org.ts:760-770`).
- Creates/modifies: `client` (`POST/PUT`, full replacement, `client.service.ts:46-80`); archive/unarchive sets/clears `archived_at` + audit `activate`/`archive` (`:72-90`); first contract `POST /commercial-contracts` (`commercial-contract.service.ts:69-110`); in-place `PUT` only when `valid_from` future (`:339-368`); `successor` closes predecessor + inserts new row atomically, carrying 0701 parameters forward (`:166-254`). Side effects: audit per write; `cascadeIfNoLongerLive` runs the external-user expiry cascade in-txn (`:61-64,156,251`) — the called `createExternalUserService` still throws «P1-T09 has not run» (`:36-40`).
- Prerequisites: `client` before a contract (`commercial_contract.client_id NOT NULL REFERENCES client(id)`, `0101_org.sql:54`). Empty: «لا يوجد عملاء»/«لم يُسجَّل أي عميل مطابق…» (`A01Clients.tsx:680-683`); «لا يوجد عقد تجاري لهذا العميل» (`:797-800`); «لا توجد إصدارات» (`:810`). «إنشاء عقد» only when the chain is empty (`:311-316`); first-contract price-list picker inert: «تُنشأ قوائم الأسعار من شاشة قوائم الأسعار بعد حفظ العقد…» (`:333-339`).
- Reached from: no `navigate()`/`<Link>` to `/admin/clients` anywhere in `app/src` (only `screens.ts:68`); sidebar + Home grid (`Home.tsx:22-27,94-97`). Natural previous: none (root of org flow).
- Leads to: no router link out. Textual: price lists (`:237`), A-8 (`:841`), B-2 tag (`:255`). Natural next: A-2 / A-4.
- Related: A-4, A-8, A-14 (client-approval station), B-2 (not built).
- Important actions: «عميل جديد» (`:628`) → create modal (`:916-947`), `createClientSchema`, 409 `ClientCodeExists` mapped to the code field (`client.service.ts:21-29`); «تعديل بيانات العميل» (`:727`); «أرشفة»/«إلغاء الأرشفة» (`:729-743`, confirm `:980-1016`, **no reason**, `client.controller.ts:82-85`); «إنشاء عقد» (`:704-710`, requires «رقم العقد» + «ساري من تاريخ»); «تعديل العقد» (`:711-716`, disabled while `started`); «إصدار جديد للعقد» (`:717-722`) refuses an all-unchanged successor «الإصدار الجديد لا بدّ أن يغيّر بنداً واحداً على الأقل…» (`:584-588`), server requires `effective_from > predecessor.valid_from` (`commercial-contract.service.ts:376-395`).
- States: `client.status ∈ {active, renewing, ended}` «نشط / قيد التجديد / منتهٍ» (`:74-78`; CHECK `0101_org.sql:38-39`); «مؤرشف» (`:616-617`); started contract «مقفل» + «هذا الإصدار بدأ سريانه — للاطلاع فقط» (`:702,749-753`); `billing_terms_unconfirmed` «غير مؤكدة / مؤكدة» (`:903-907`); price-list «مسودة / سارية / مستبدلة» (`:93-97`).
- Doc-vs-code conflicts: invoice template listed as A-1 content (`docs/PRD.md:306,2090`; `docs/screens.md:41`) but rendered `ReadOnly` with no entity («— غير مسند · قوالب الفواتير تُبنى في مرحلة الفوترة», `A01Clients.tsx:204-207,253-259`); holiday recognition likewise read-only pending phase 2 (`:829-843`; `0101_org.sql:96-98`); `0701:9-14` says A-1 writes the seven commercial parameters but A-1 renders them `ReadOnly` (`:855-910`) and the PUT omits those columns (`commercial-contract.service.ts:123-143`).
- Open/unclear: `hr` holds `org.client.read` but not `org.price_list.read` (`matrix.ts:901-903,1011-1015`) → fan-out 403s; `usePage` un-namespaced (`A01Clients.tsx:297`; `query-plumbing.ts:101-109`); no `TESTIDS` for A-1.

### A-2 — المواقع والأقسام (Sites & departments)
- Route: `/admin/sites` · Component: `app/src/pages/admin/A02Sites.tsx` · Module/group: admin / «العملاء والمواقع» (`screens.ts:69`).
- Permission to open: `org.site.read` (`screens.ts:69`). Writes: `POST /sites` → `org.site.create` (`site.controller.ts:63`); `POST /departments` → `org.department.create` (`department.controller.ts:49`); `PUT /departments/{id}` → `org.department.update` (`:58`); `POST /departments/{id}/close` → `org.department.close` (`:69`); `POST /site-profiles/{id}/apply` → `rules.site_profile.apply` (`site-profile.controller.ts:110`). Reads: `GET /sites` (`site.controller.ts:30`), `GET /sites/{id}/departments` (`:46`), `GET /clients/{id}/commercial-contracts` (`client.controller.ts:50`), `GET /price-lists?contract=` (`price-list.controller.ts:60`), `GET /site-profiles` (`site-profile.controller.ts:36`).
- Classification: setup + master/reference data + operational (dated departments feed rostering/attendance).
- Purpose: define sites under a client (geo, timezone, site profile) and the dated departments (open/close dates, outside-base-contract flag, price-list override).
- Persona: `super_admin`/`project_manager` for site creation + profile apply (`matrix.ts:949-954,640-645`); `site_manager` for department create/update/close (`matrix.ts:969-989`); broad read.
- Reads: `site`, `department`, `commercial_contract`, `price_list`, `site_profile`, `client`. `GET /sites?client=` (`org.ts:464-468`), `GET /sites/{id}/departments?as_of=&include_closed=` (`org.ts:504-514`), `GET /clients/{id}/commercial-contracts` (`org.ts:237-240`), `GET /price-lists?contract=` (`org.ts:760-770`), `GET /site-profiles` (`site-profiles.ts:34`).
- Creates/modifies: `site` `POST /sites` (`site.service.ts:42-68`); `department` `POST/PUT` (`department.service.ts:50-136`; update cannot carry `closed_on`, `packages/contracts/src/org.ts:403-425`); `POST /departments/{id}/close` keeps the row (`:142-151`); `POST /site-profiles/{id}/apply` copies the profile's rules into a successor draft, retargets onto the site, points `site.profile_id` (`site-profile.controller.ts:90-152`). Side effects: audit; close carries `reason` into the audit event (`department.controller.ts:68,77`).
- Prerequisites: `site.client_id NOT NULL REFERENCES client(id)` (`0101_org.sql:108`); a site selected before «قسم جديد» (`A02Sites.tsx:435-441`). Empty: «لا توجد مواقع» (`:482-485`); «لا توجد أقسام» (`:588-591`); site-profile 403 degrades the picker to «بدون بروفايل» (`:156-158`).
- Reached from: sidebar/Home only (grep: `/admin/sites` only `screens.ts:69`). Previous: A-1. Leads to none; textual «راجع «قوائم الأسعار» (A-4)» (`:604`) and A-11 note (`:733`).
- Related: A-1, A-11, A-4, R-3/R-5 (rostering keys on site+department, `0101_org.sql:160-165`).
- Important actions: «موقع جديد» (`:430-434`, only with `org.site.create`, `:146`), modal `:689-746`, `createSiteSchema`, duplicate «رمز الموقع مستخدم من قبل» + 409 `SiteCodeExists` (`site.service.ts:17-25`); «قسم جديد» (`:435-441`); «تغيير البروفايل» (`:511-518`, only with `rules.site_profile.apply`, `:173`), **reason required** (`:188-189`; 422 `ReasonRequired`, `site-profile.apply.ts:165-168`); drawer «حفظ التغييرات» (`:996-1003`); «إغلاق القسم» → «تأكيد الإغلاق» (`:668`), **reason ≥3 chars** (`closeDepartmentSchema`, `packages/contracts/src/org.ts:433-436`), server repeats (`department.service.ts:210-218`) and refuses a second close 409 `DatedRowStarted` (`:220-229`).
- States: `archived_at` exists (`0101_org.sql:118`) but no archive/edit-site UI and no archive route (`site.controller.ts:22-26`); «مفتوح/مغلق» (`:392-400`), locked drawer «قسم مغلق — للاطلاع فقط» + «مقفل» (`:907-911`), outside-base-contract «نعم» (`:403-407`), `headcount` server-computed as-of (`department.service.ts:34-37`).
- Doc conflicts: title drift `docs/screens.md:42` \"Sites & departments\" vs `docs/screens-ar.md:42` «المواقع والأقسام المؤرَّخة» vs code «المواقع والأقسام» (`screens.ts:69`); docs \"price override\" (`docs/screens.md:42`; `docs/PRD.md:312`) but code is a price-LIST pointer (`:939-960`) consistent with FR-BIL-9 (`:303-306`).
- Open/unclear: `org.site.update` + `PUT /sites/{id}` exist (`site.controller.ts:72-80`) but no UI; override picker needs `org.price_list.read`, which site_manager/supervisor/department_head lack, so the drawer shows the read error (`:942-943`).

### A-3 — حزم العمل وأوامر الشراء (Work packages / POs)
- Route: `/admin/work-packages` · Component: `app/src/pages/admin/A03WorkPackages.tsx` · Module/group: admin / «العملاء والمواقع» (`screens.ts:70`).
- Permission to open: `org.work_package.read` (`screens.ts:70`). Writes: `POST /work-packages` → `org.work_package.create` (`work-package.controller.ts:40`); `PUT /work-packages/{id}` → `org.work_package.update` (`:49`).
- Classification: master/reference data + operational (billing key for shutdown packages); FR-BIL-9.
- Purpose: register work packages (and client PO numbers) that billing/profitability match against.
- Persona: writes only `super_admin`/`project_manager` (`matrix.ts:996-1007`); read broad (`matrix.ts:990-995`).
- Reads: `work_package`, `client`, `commercial_contract`. `GET /work-packages?client=&contract=&status=&q=` (`org.ts:655-662`), `GET /clients` (`:206`), contracts fan-out (`org.ts:283-288`).
- Creates/modifies: `POST /work-packages` (`work-package.service.ts:35-59`), full-body `PUT` (`:61-88`). The screen's only mutation is «تحديث الحالة», cycling `نشطة → معلّقة → مكتملة → نشطة` (`A03WorkPackages.tsx:63-67`) by sending the whole row (`:252-268`) because the repository writes every column unconditionally (`org.ts:691-695`).
- Prerequisites: `client` (`work_package.client_id NOT NULL REFERENCES client(id)`, `0101_org.sql:174`); `commercial_contract_id` optional (`:175`). Empty: «لا توجد حزم مطابقة» (`:468-470`); «لا توجد بيانات ميزانية» (`:444`); error callout refuses to claim \"none\": «فشل الطلب قبل أن يصل ردّ من الخادم…» (`:429-432`).
- Reached from / Leads to: sidebar/Home only. Natural next: B-1.
- Important actions: «حزمة عمل جديدة» (`:356-360`, only with `org.work_package.create`, `:154-155`), modal `:550-633`, `createWorkPackageSchema`, client-side contract/client cross-check `CONTRACT_CLIENT_MISMATCH_AR` because the server does NOT verify it (`org.ts:671-677`); row click → drawer (`:476`); «تحديث الحالة» (`:538-544`, **not permission-gated**).
- States: `status ∈ {active, completed, suspended}` «نشطة / مكتملة / معلّقة» (`:50-54`; CHECK `0101_org.sql:180-181`); «بلا سقف متفق عليه» (`:305-306`); consumed honest zero «لم يُحسب بعد — الاستهلاك تكتبه المرحلة 7» (`:401-407`); `overBudgetCount` hard-coded 0 (`:236-237`).
- Doc conflicts: docs list only client/contract/PO/period (`docs/screens.md:43`; `docs/PRD.md:2092`); code adds `status`+`budget` (`0101_org.sql:180-182`) — extension.
- Open/unclear: read-only holders get a «—» client column and an enabled «تحديث الحالة» that 403s.

### A-4 — قوائم الأسعار (Price lists)
- Route: `/admin/price-lists` · Component: `app/src/pages/admin/A04PriceLists.tsx` · Module/group: admin / «العملاء والمواقع» (`screens.ts:71`).
- Permission to open: `org.price_list.read` (`screens.ts:71`). Writes: `POST /price-lists` → `org.price_list.create` (`price-list.controller.ts:87`); `PUT /price-lists/{id}` (activation) → `org.price_list.update` (`:97`); `POST /price-lists/{id}/clone` → `org.price_list.clone` (`:110`); `PUT /price-lists/{id}/items` (preview + apply) → `org.price_list.update` (`:127`). Reads: `GET /price-lists?contract=` (`:60`), `GET /price-lists/{id}/items` (`:77`).
- Classification: master/reference data (priced rate card) + operational.
- Purpose: price the matrix billing title × grade × hour class → rate, per contract, with preview-before-write bulk editor and immutable active versions.
- Persona: writes only `super_admin`/`project_manager` (`matrix.ts:1017-1034`); read `payroll_accountant`, `internal_auditor` (`matrix.ts:1011-1015`). Site roles denied deliberately (margin visibility, `matrix.ts:1008-1010`).
- Reads: `price_list`, `price_list_item`, `client`, `commercial_contract`, `job_title`, `grade` (`0102:163,184-189`).
- Creates/modifies: `POST /price-lists` (draft, empty, `price-list.service.ts:367-384`); `PUT /price-lists/{id}` (header, only while `draft`, only way to set `status='active'`, `:386-429`); `POST .../clone` (`:431-469`); bulk `PUT .../items?preview=true|false` (`:608-736`). Active clone supersedes its source (`:124-186,416-423`); apply writes an audit event with the full diff (`:709-732`); a removed cell is ARCHIVED not deleted (`:697-707`; `0108:29-59`).
- Prerequisites: `commercial_contract` (`price_list.commercial_contract_id NOT NULL`, `0102:163`); a billing title to add rows (`A04PriceLists.tsx:159`). Empty: «لا توجد قوائم أسعار لهذا العقد» (`:532`); «لا توجد بنود سعرية… الخلية غير الموجودة فجوة فوترة… لا سعر صفر.» (`:666-672`); diff «لا توجد تغييرات» (`:718`).
- Reached from / Leads to: sidebar/Home only. Activation notes «الاعتماد لا يُسند القائمة إلى العقد تلقائياً…» (`:801-803`). Next: B-1.
- Important actions: «قائمة جديدة» (`:511-513`); matrix cell editing disabled when `locked` (`:438,440`); «إضافة صف» (`:649-655`); «مراجعة التغييرات» (`:557-563`) → preview then re-posts the same payload (`:258-271`), diff modal «تأكيد الحفظ» (`:698`); «اعتماد القائمة» (`:564-571`, blocked while dirty `:313-321`); «نسخ إلى قائمة جديدة بتاريخ سريان» (`:572-577`).
- States: `status ∈ {draft, active, superseded}` «مسودة / سارية / مستبدلة» (`:59-63`; CHECK `0102:167-168`); `locked = status !== 'draft'` → disabled cells, «مقفل» badge, lock callout (`INV-15`, `:586-590`); premium-inversion warning by decimal comparison (`:192-202`).
- Doc conflicts: `docs/PRD.md:316` sketch omits `name_ar`, added by `0715:2-14` and required in the form (`:752-754`); `docs/screens.md:44` omits clone/activation/preview/unconfirmed.
- Open/unclear: `payroll_accountant`/`internal_auditor` can open but no write button is permission-gated, so those users get enabled buttons that 403.

### A-5 — المسميات الوظيفية والدرجات (Job titles & grades)
- Route: `/admin/job-titles` · Component: `app/src/pages/admin/A05JobTitles.tsx` · Module/group: admin / «المرجعيات» (`screens.ts:72`).
- Permission to open: `lookups.job_title.read` (`screens.ts:72`). Writes: `POST /job-titles` → `lookups.job_title.create` (`job-title.controller.ts:63`); `PUT/:id`, `POST /:id/archive|unarchive` → `lookups.job_title.update` (`:72,85,106`); `POST /:id/grades` → `create` (`:137`); `POST /:id/grades/:gradeId/archive|unarchive` → `update` (`:155,173`); `GET /:id/rates` → `lookups.job_title_rate.read` (`:192`); `POST /:id/rates` → `lookups.job_title_rate.create` (`:211`).
- Classification: setup / master reference data (HR catalogue, effective-dated defaults).
- Purpose: one catalogue of job titles, each owning grades and effective-dated default pay/billing rates; the matrix tab projects rates *as of* a date; both table and matrix state rates are prefill defaults, never the paid amount (`A05JobTitles.tsx:43-46,521-529`).
- Persona: HR + `super_admin` for `job_title.create/update` (`matrix.ts:1071-1082`); everyone reads (`:1065-1070`); `payroll_accountant`+`hr` create rates (`:1086-1097`).
- Reads: `job_title`, `grade`, `job_title_grade_rate` (`0102:100,116,131`). `GET /job-titles` (`lookups.ts:309-342`), `/grades` (`:361-387`), `/rates?as_of=` (`:399-418`).
- Creates/modifies: `POST /rates` **closes the open predecessor** and opens a successor, returning `{predecessor, successor}` (`default-rate.service.ts:69-141`; `packages/contracts/src/lookups.ts:501-520`). Audit via `RowRepository` (`repository.ts:79-134`).
- Prerequisites: grades need a selected title («اختر مسمى وظيفياً لعرض درجاته», `:484`); history «لم يُسجَّل سعر افتراضي…» (`:512`); matrix «لا توجد درجات تحت هذا المسمى» (`:558`); list «لا توجد مسميات وظيفية» (`:446`). Buttons disabled with no selection (`:459,461,462,536`).
- Reached from / Leads to: no literal route link (only `screens.ts:72`). E-8 reads `GET /api/job-titles` (`E08Mobilization.tsx:62`); E-3 prefills from these defaults. Next: A-4 / E-3.
- Important actions: tabs «الجدول الرئيسي» / «مصفوفة الدرجات والأسعار» (`:337-338`); «الأسعار كما في تاريخ», `RefTag FR-EMP-6` (`:353`); «إضافة مسمى» (`:330`); «إظهار المؤرشفة» (`:408`); «أرشفة المسمى / إلغاء أرشفة المسمى / تعديل المسمى / إضافة درجة» (`:457-462`); «إضافة سعر» (`:537`); modals «حفظ المسمى» (`:580`), «حفظ الدرجة» (`:631`), «حفظ السعر» (`:660`), confirms «تأكيد الأرشفة» (`:736`), «تأكيد إلغاء الأرشفة» (`:731`). `code` immutable on edit (`:587-595`); rate fields required with `valid_from` hint (`:668-692`); reason «السبب» **optional** («اختياري — يُسجَّل في محضر التدقيق متى أُدخل», `:775`).
- States: live / «مؤرشف» (`:254`), «ساري» open rate (`:292`); archive dialog warns when `headcount > 0` (`:763-767`) and that grades do not archive with the title (`:769-773`). No delete (INV-10, `lookups.ts:55-59`).
- Doc conflicts: `docs/screens.md:45` matches. Registry calls rates «الرواتب المؤرَّخة» (`screens.ts:72`) but schema/page stress prefill defaults (`0102:151-157`; `A05JobTitles.tsx:524`).
- Open/unclear: matrix/history need `lookups.job_title_rate.read`, which site roles lack though they hold `.read` (`matrix.ts:1065-1091`); `useJobTitle` (`lookups.ts:344`) is unused by A-5.

### A-6 — القوائم المرجعية (Reference lookups)
- Route: `/admin/lookups` · Component: `app/src/pages/admin/A06Lookups.tsx` · Module/group: admin / «المرجعيات» (`screens.ts:73`).
- Permission to open: `lookups.lookup.read` (`screens.ts:73`). Writes: `POST /lookups/:kind` → `lookups.lookup.create` (`lookups.controller.ts:79`); `PUT /:kind/:id` → `.update` (`:99`); `POST /:kind/:id/archive|unarchive` → `.archive` (`:115,138`).
- Classification: setup / master reference data.
- Purpose: every dropdown is a table with its own editor; nothing deletes — rows archive (INV-10) (`A06Lookups.tsx:37-52`).
- Persona: HR + `super_admin` own writes (`matrix.ts:1047-1064`); everyone reads (`:1041-1046`).
- Tabs (9, `DOMAINS`): الجنسيات `nationalities` (`:76`), أنواع العقود `contract-types` (`:81`), البنوك `banks` (`:86`), شركات الصرافة `exchange-houses` (`:91`), أنواع البدلات والاستقطاعات `allowance-types` (`:96`), فئات التسويات `settlement-categories` (`:101`), أنواع البنود غير العمالية `non-labor-kinds` (`:106`), أسباب الضمان الاجتماعي `ss-reasons` (`:111`), أسباب السلف `advance-reasons` (`:116`).
- Reads: `GET /lookups/{kind}` (`app/src/api/lookups.ts:198-225`); entities `nationality`, `contract_type`, `bank`, `exchange_house`, `allowance_type`, `settlement_category`, `non_labor_kind`, plus `reason_code` for the last two (`0102:20,29,43,58,73,87`; `0611:31`; `lookup-catalogue.service.ts:59-81`).
- Creates/modifies: a row of the active kind via `payloadFor` (`:173-191`): banks carry `swift`; allowance-types `kind/taxable/prorated`; settlement-categories `sign`; rest `code/name_ar/name_en`. `code` immutable on edit. For `ss-reasons`/`advance-reasons` archive writes `reason_code.retired_at` scoped by domain (`lookup-catalogue.service.ts:50-57,116`). The API refuses a NEW reference to an archived row (`assertReferenceable`, `:384-420`) — issued by other screens.
- Prerequisites: list empty «لا توجد عناصر في هذه القائمة» (`:450`); read failure shows «القائمة غير متاحة للاطّلاع» warning not to add before reading (`:438-441`).
- Reached from / Leads to: no literal route link. Consumers: E-2 (`E02EmployeeFile.tsx:192,704,712,860,932,946`), E-8 job titles, P-7 settlement categories, P-8 ss reasons, P-6 advance reasons. Footer pointer to A-21 (`:351`).
- Important actions: «إضافة عنصر» (`:418`), «إظهار المؤرشفة» (`:414`), row «تعديل/أرشفة/إلغاء الأرشفة» (`:315-320`), modal «حفظ» (`:467`), «تأكيد الأرشفة» (`:559`), «تأكيد إلغاء الأرشفة» (`:555`), «تراجع» (`:552`). Fields: «الرمز» (immutable), «التسمية بالإنجليزية», «رمز السويفت», «طبيعة البند» (بدل/استرداد/مكافأة/استقطاع), «المعالجة الضريبية», «التناسب مع المدة», «اتجاه السطر» (يُضاف/يُخصم); reason «السبب» **optional** (`:592`).
- States: live / «مؤرشف» (`:265`); archive dialog warns when `usage_count > 0` (`:586-590`); unarchive callout (`:566`). No delete.
- Doc conflicts: `docs/screens.md:46` lists «Departments» and «reason codes» among A-6 tabs; code removed both (departments = `GET /sites/{id}/departments`; reason codes = A-21) and added exchange-houses + two reason vocabularies (`A06Lookups.tsx:50-59`); JSDoc says «**Seven tables, seven URL segments**» (`:27`) while there are nine (`packages/contracts/src/lookups.ts:310-320`).
- Open/unclear: allowance-types/settlement-categories/non-labor-kinds have no referencing table in this phase, so their `usage_count` is structurally 0 (`lookup-catalogue.service.ts:121-127`); exchange-houses/banks counts include historical profiles (`liveWhere: null`, `:142-163`).

### A-7 — أنواع الإجازات (Leave types)
- Route: `/admin/leave-types` · Component: `app/src/pages/admin/A07LeaveTypes.tsx` · Module/group: admin / «المرجعيات» (`screens.ts:74`).
- Permission to open: `payroll.leave.manage_types` (`screens.ts:74`; note this is a **write** code). Reads `payroll.leave.read` (`payroll-leave.controller.ts:76,86`); writes `payroll.leave.manage_types` (`:92,101`).
- Classification: setup / master reference data (payroll entitlement configuration).
- Purpose: leave-type catalogue: entitlement, accrual rule, carry-over/expiry, balance cap, documentation, rest-week counting, direct grant, accrual window, per-condition tier ladder (`A07LeaveTypes.tsx:1-22,264-283`).
- Persona: HR + `super_admin` only for writes (`matrix.ts:2073-2078`); read is wide (`:2080-2085`).
- Reads: `GET /leave-types` (`app/src/api/leave.ts:108-120`), `GET /leave-types/{id}` → `{leave_type, tiers, window_kind, contiguity_errors}` (`:127-139`); entities `leave_type`, `leave_tier`, `leave_accrual_window` (`0506:21,51,77`).
- Creates/modifies: one payload writes `leave_type` + tiers + accrual window (`packages/contracts/src/payroll/leave.ts:64-82`). `PUT` replaces the ladder as a set, 422 `details.errors[]` when a condition's days are non-contiguous (`leave.ts:211-233`; `contracts/.../leave.ts:84-91`).
- Prerequisites: none → EmptyState «لا توجد أنواع إجازات» («حين يُسجَّل نوع إجازة على الخادم يظهر هنا…», `:357-361`); a type with no ladder shows «بلا جدول شرائح» and flat-100% explanation (`:446-453`); errors «تعذّر جلب أنواع الإجازات» (`:337-342`), «تعذّر الحفظ» (`:564-568`).
- Reached from / Leads to: no literal route link. Consumer: P-05 (`P04Payslip.tsx:79`), E-9 opening balances (`leave.ts:236-252`), E-6. Next: P-5.
- Important actions: «نوع إجازة جديد» (`:298`); «إضافة شريحة» (`:427`); «حفظ الجدول» (`:430`); «نافذة الاستحقاق» options «سنة العقد / لكل طلب / مدى الخدمة» (`:437-441`); tier headers «تسلسل / من يوم / إلى يوم / النسبة / الشرط / المستند المساند»; condition options «بلا شرط / دخول مستشفى / قرار لجنة طبية» (`:28-32`); create «حفظ» (`:606`)/«إلغاء» (`:598`); fields «الكود», «اسم النوع», «الاستحقاق السنوي (يوم)», «طريقة التراكم» (شهري/سنوي/منحة مباشرة), «سقف الرصيد (يوم)» hint «اتركه فارغاً = بلا سقف», checkboxes «يُرحَّل الرصيد غير المستخدم», «ينتهي مع سنة العقد», «يتطلب مستند مساند», «يُحتسب ضمن أيام الراحة», «منح مباشر» (`:634-688`). Contiguity enforced server-side, rendered inline (`:545-562,577-582`).
- States: `accrual_rule` badge (`:38-48,270`), `requires_document` (`:281`), «ينتهي مع سنة العقد / منح مباشر / بلا سقف» stats (`:377-408`). No archive control on this screen.
- Doc conflicts: `docs/screens.md:47` matches (+ accrual window). `app/src/api/leave.ts:42-48` says `GET /leave-types/{id}` is not landed; the controller now serves it (`payroll-leave.controller.ts:85-90`).
- Open/unclear: `useLeaveTypes()` called with no page argument (`:152`), so always fetches `OPTION_PAGE` (`query-plumbing.ts:40`) and the Pager is cosmetic; the screen gates on a **write** code, contradicting the registry's own read-code rule (`screens.ts:12-15`).

### A-8 — تقويم العطل الرسمية (Holiday calendar)
- Route: `/admin/holidays` · Component: `app/src/pages/admin/A08Holidays.tsx` · Module/group: admin / «المرجعيات» (`screens.ts:75`).
- Permission to open: `rostering.holiday.read` (`screens.ts:75`). Writes (`holiday.controller.ts`): all GETs → `rostering.holiday.read` (`:47,68,95,104,115`); `POST holiday-calendars`, `POST holidays`, `POST holidays/confirm|unconfirm`, `PUT holidays/:id`, `POST holidays/:id/archive|unarchive` → `rostering.holiday.write` (`:56,129,143,153,163,186,197`); `PUT holidays/:id/recognition` → `rostering.holiday.set_recognition` (`:173`).
- Classification: setup / master reference data (annual calendar) + operational governance (confirmation/archive) + per-contract billing matrix.
- Purpose: a holiday is data, one row per day; a multi-day block shares a `block_id`. The internal payroll effect is entity-wide; per-client recognition is a **contract option** keyed `(commercial_contract_id, holiday_id)` (`A08Holidays.tsx:40-49`; `0200_rostering.sql:596-644`).
- Persona: read wide; `write` = super_admin + project_manager + hr only (site managers denied because the payroll effect is entity-wide) (`matrix.ts:1600-1613`); recognition = super_admin + project_manager (`:1616-1621`).
- Reads: `GET /holiday-calendars` (`rostering.ts:947-961`), `GET /holidays?year=&calendar_id=` (`:987-1019`), `GET /holidays/:id/impact` (`:1144-1155`), `GET /holidays/impact` (`:1163-1178`), `GET /clients` + contracts for matrix columns (`A08Holidays.tsx:307-310`). Entities `holiday_calendar`, `holiday`, `client_holiday_recognition` (`0200:585,596,617`), `pattern_day` (`0200:271`).
- Creates/modifies: `POST /holiday-calendars` (one per entity/year, `0200:593`); `POST /holidays` (one row/day, client sends `block_id`/`length_days`/`day_index`, `:527-547`). Create converts matching `pattern_day.day_kind` `work → public_holiday` and awaits `drainRefreshQueue` so classification/المطلوب refresh in-txn (`holiday.service.ts:189-200`); archive reverts and drains (`:306-324`); unarchive re-converts (`:334-345`). Payslips untouched; next run re-reads `day_classification` (`A08Holidays.tsx:146-162`). `PUT /holidays/:id/recognition` upserts and fires classification hooks (`holiday.service.ts:258-303`). Confirm/unconfirm stamp per member in one txn, one audit event per row (`:356-383,651-745`; `0610:37-78`). UI archives/restores block members sequentially (`A08Holidays.tsx:465-496`).
- Prerequisites: «عطلة جديدة» disabled with no calendar (`:768`); empty «لا توجد بيانات عطل رسمية لعام N» (`:821-828`); load failure callout (`:817-820`); Save disabled while `newHolidayLocked` or impact pending (`:1068`).
- Reached from / Leads to: no literal route link. `A01Clients.tsx:841` textually refers but does not link. Next: R-3/R-7, B-1/P-2.
- Important actions: «تقويم سنة جديدة» (`:765`), «عطلة جديدة» (`:768`); filters «السنة», «حالة الأرشفة» (النشطة/المؤرشفة/الكل, `:794-796`); derived badge «تقويم مؤكد / مؤكد جزئياً / غير مؤكد» (`:801-810`); KPI «أيام العطل الرسمية», «إجمالي أيام العطل», «فجوات اعتراف غير محسومة» (تُحسم افتراضياً حسب DD-8), «إجمالي الأنماط المتأثرة» (`:832-835`); overview day axis LTR Sunday-first (`:838-908`); bulk «تأكيد المحدد (n)» (`:922`), «إلغاء التحديد» (`:925`); per-row «إلغاء الأرشفة» (`:654`) or «تأكيد العطلة»/«إلغاء التأكيد» + «أرشفة» (`:663-668`); recognition matrix checkbox + `billing_treatment` options «تحتسب كيوم عمل / تحتسب كعطلة / لا تفوتر» (`:52-56,733-745`); impact modal actions «إلغاء التأكيد / أرشفة / إلغاء الأرشفة» (`:136-144`).
- Validation: new-holiday `date`, `days` (1–31), `name`; block pre-checked against paid payroll (`:372-380`). Archive/unarchive/unconfirm are **impact-gated**: confirm disabled while `locked || loading || impact.isError || !row || pending` (`:218`); **no reason text collected** (impact meaning shown instead, `:163-182`). `HolidayInPaidPayroll` 409 detail `paid_period_refs` surfaced («الأشهر: …», `:92-95,1078-1080,961-963`).
- States: «مؤكدة»/«غير مؤكدة» (`:635-637`), «مؤرشفة» (`:638`), confirmed-by name/date (`:640-645`), recognition cells «معترف / غير معترف / لم يُجب العميل بعد» (`:727`), amber «غير محدد» (`:749`). Impact tiers «none/rosters/calculations/payroll_unpaid/payroll_paid» (`:98-132`; `contracts/src/rostering/holiday.ts:133-161`).
- Doc conflicts: `docs/screens.md:48` / `screens.ts:75` omit block confirmation (PD-482, migration 0610) and say «لكل عميل» while the key is per contract (`A08Holidays.tsx:44-47`); `0200:589,604` `unconfirmed` columns were dropped by `0610:56-57`.
- Open/unclear: archive filter is a client-side projection because the list schema has no archive filter (`:288-296`); matrix unpaged (`:989-993`); a contract with no recognition row is reported but never written (`holiday.service.ts:442-447`).

### A-9 — إصدارات مجموعات القواعد (Rule-set versions)
- Route: `/admin/rule-sets` · Component: `app/src/pages/admin/A09RuleSets.tsx` · Module/group: admin / «محرّك القواعد» (`screens.ts:76`).
- Permission to open: `rules.rule_set.read` (`screens.ts:76`). Writes: fork → `rules.rule_set.fork` (`rule-set.controller.ts:133`; UI gate `A09RuleSets.tsx:362,589`); dry run → `rules.dry_run.run` (`:264`; gate `:354`); rebase → `rules.rule_set.rebase` (`:227`; gate `:358`); activate → `rules.rule_set.activate` (`:233`; gate `:366`); retire → `rules.rule_set.retire` (`:201`; gate `:357`). Reads: `GET /rule-sets[/{id}]` (`:74,114`), `GET /rule-sets/{a}/diff/{b}` (`:140`), `GET /rule-sets/{id}/activation-preview` (`:254`), `GET /dry-run-reports/{id}` (`rules.dry_run_report.read`, `dry-run-report.controller.ts:40`), `GET /rule-templates` (`rules.rule_template.read`).
- Classification: wired, write-capable governance/lifecycle.
- Purpose: version list + lifecycle (activate/diff/dry-run/fork/rebase/retire), guardrails 2–3 (`0006_rules.sql:6-12`).
- Persona: activator (`super_admin`, `project_manager` — hold `.activate`); authoring roles that may fork/dry-run; `internal_auditor` read-only.
- Reads: `rule_set`, `rule`, `rule_template`, `dry_run_report`, `rule_set_list_totals.pending_count` (`rule-set.controller.ts:96-103`).
- Creates/modifies: `POST /rule-sets/{id}/fork` (new v+1 draft + copied rules, `rule-set.service.ts:272-322`); `/dry-run` (writes `dry_run_report`, `:264-289`); `/activate` (`activation.service.ts:561-567`); `/rebase` (`:845+`); `/retire` (soft delete, `:618-643`). Activation side effects: supersede/empty intersecting system windows (`activation.service.ts:522-559`), classification activation hook same tx (`:584-606`), audit (`:626-649`).
- Prerequisites + empty: empty table «لا توجد مجموعات قواعد بعد» (`A09RuleSets.tsx:693`); activation disabled with reason when dry-run/completeness missing or draft stale (`:459-469,744-746`).
- Reached from: A-19 «إدارة عبر مجموعات القواعد (A-9/A-10)» link (`A19QueueSlas.tsx:224-226`); otherwise sidebar/Home.
- Leads to: none (no outbound nav). Related: A-10, A-12, A-11 (profiles are `kind='site_profile'` rule sets).
- Important actions: «تفريع» (`:589-599`); «تشغيل جاف» + MonthPicker (`:485-488,708-719`); «إعادة البناء على الإصدار الحالي» (only when `isStale && canRebase`, `:721-731`); «تفعيل» → confirm modal (`:985-1099`), **reason required** (`confirmActivate` bails without `reason.trim()`, `:491`), past `يسري من` needs reason + preview check, backdate to closed/proposed month refused (`:1065-1071`); «حذف المسودة» confirm (`:1101-1134`); tabs «الفرق عن السابق» / «التشغيل الجاف» (`:806-813`), stale-only «الفرق عن النسخة النشطة الآن» (`:837-859`).
- States: `draft, dry_run_ready, active, superseded, retired` «مسوّدة / جاهزة للتفعيل / نشط / مؤرشف / مسحوب» (`app/src/api/rules.ts:41-50`); edits only for draft/dry_run_ready (DB trigger `rule_freeze`, `0006_rules.sql:126-165`).
- Doc conflicts: A-12's comment claims A-9 hands A-12 `?set=` (`A12Completeness.tsx:124-127`) but A-9 has no link to `/admin/completeness`; registry lists «تقرير التشغيل الجاف» as a list column but it renders in the detail tab (`A09RuleSets.tsx:861-979`).
- Open/unclear: «الإصدار النشط» KPI derives from the current page, can show `—` (`:304`); `site_manager` can open A-9 but lacks `rules.dry_run_report.read`, so the dry-run tab 403s (`:870-871`).

### A-10 — محرّر القواعد (Rule editor)
- Route: `/admin/rule-editor?set=&rule=&param=` · Component: `app/src/pages/admin/A10RuleEditor.tsx` + siblings `app/src/pages/admin/rule-editor/{ConditionBuilder,ParamsForm,paramSchema,targeting,vocab}` · Module/group: admin / «محرّك القواعد» (`screens.ts:77`).
- Permission to open: `rules.rule.update` (`screens.ts:77`). Save rule → `rules.rule.create` (`rule-set.controller.ts:166`); archive → `rules.rule.archive` (`:211`; UI gate `A10RuleEditor.tsx:163,326`). Reads `rules.rule_set.read`, `rules.rule_template.read`, catalogues.
- Classification: wired, write-capable authoring.
- Purpose: three-layer builder — Layer 1 targeting, Layer 2 priority/scope, Layer 3 template+parameters (`:380,397,468`).
- Persona: rule author (`hr`, `payroll_accountant`) (`matrix.ts:681-686`).
- Reads: `rule_set`, `rule`, `rule_template`, org/identity/lookup catalogues (`:126-147`).
- Creates/modifies: `POST /rule-sets/{id}/rules` (create/update in place, `rule-set.controller.ts:166-194`; camelCase→snake_case `app/src/api/rules.ts:438-469`); `POST .../rules/{ruleId}/archive` (`rule-set.service.ts:655-709`).
- Prerequisites: must be reached with `?set=`; without it «لم تُحدَّد مجموعة قواعد» (`:351-355`); ≥1 condition before save (`:538-539,317`); template loading «جارٍ تحميل القوالب…» (`:405-416`).
- Reached from: server-built completeness fix links `/admin/rule-editor?set=&rule=&param=` (`api/src/kernel/rules/completeness/messages.ts:15-21`; A-12 «افتح المحرّر», `A12Completeness.tsx:258`); billing classification source link (`B05BillingSheet.tsx:84`); attendance policy report link (`policy-report.ts:104`).
- Leads to: none (unsaved-changes guard intercepts leaving, `:41-42,256-276`). Related: A-9, A-12, A-16.
- Important actions: Layer 1 «و — AND» / «أو — OR», «إضافة شرط», «إضافة مجموعة فرعية», trash (`ConditionBuilder.tsx:250,279,281,213-217`); Layer 2 «الأولوية», read-only «مستوى النطاق» (`:233-234,468-486`), sibling list «قواعد أخرى بنفس مجموعة القواعد — الأعلى نطاقاً ثم الأعلى أولوية يفوز» (`:490`); Layer 3 «نوع القاعدة», «قالب الاحتساب», «ملاحظات» (`:397-463`); «حفظ» disabled if locked/pending/no conditions/no set (`:317,531-537`), success «تم حفظ القاعدة ضمن نسخة المسودة.» (`:527-529`); «أرشفة القاعدة» confirm (irreversible, `:546-591`).
- States: editable only while set is draft/dry_run_ready; else «مقفل» + lock callout (`:236-239,347,510-514`); archive soft-deletes a rule.
- Doc conflicts: `targeting.ts:44-51` folds a server `not` group into AND on load (no `not` builder) — saving loses negation (documented in-file).
- Open/unclear: catalogue pickers capped at `OPTION_PAGE` (500) (`:148-158`); `grade` still fed from `@tajwal/seed-data` GRADES, not the live DB (`ConditionBuilder.tsx:32-37,64`); `attendance_type` local const.

### A-11 — بروفايلات المواقع (Site profiles)
- Route: `/admin/site-profiles` · Component: `app/src/pages/admin/A11SiteProfiles.tsx` · Module/group: admin / «محرّك القواعد» (`screens.ts:78`).
- Permission to open: `rules.site_profile.read` (`screens.ts:78`). Writes: clone → `rules.site_profile.clone` (`site-profile.controller.ts:65-66`); apply → `rules.site_profile.apply` (`:110`). **Neither is UI-gated.** Reads `rules.site_profile.read`, `rules.rule_set.read`, `org.site.read`, `rules.rule_template.read`.
- Classification: wired, write-capable configuration.
- Purpose: ship ready-made profiles and configure sites by cloning/applying (guardrail 4; `A11SiteProfiles.tsx:240-242`).
- Persona: `payroll_accountant` (only clone holder, `matrix.ts:746-751`); apply held by `hr` + `payroll_accountant` (`:640-645`).
- Reads/Creates: `site_profile` + `rule_set`/`rule`/`rule_template`/`site`. `POST .../clone` → new draft rule_set + deep-copied rules + new site_profile row + audit (`site-profile.clone.ts:92-152`); `POST .../apply` → fork of active system set retargeted + `site.profile_id` update + audit (`site-profile.apply.ts:161-279`). Apply requires **non-blank reason** (422 `ReasonRequired`, `:120-130,167-168`) and refuses a zero-retarget apply (PD-32, `:183-205`).
- Prerequisites: profiles must exist (seeded four); pending «جارٍ تحميل البروفايلات…» (`:244-245`); parameters empty «لا توجد قواعد على هذا البروفايل بعد» (`:435-436`).
- Reached from / Leads to: none (no link into `/admin/site-profiles`; sidebar only). A-2 consumes the same profile list but not via navigation (`A02Sites.tsx:158-159`). Success callouts point to A-10/A-9 in prose (`:215-224`).
- Important actions: «المعاملات» read-only parameter viewer (`:258,414-446`); «تطبيق على موقع» modal «تطبيق — <name>» (`:324-412`) with «أثر التطبيق» preview and **سبب التطبيق required** (`:403-411`), «تأكيد التطبيق»; «استنساخ» modal (`:297-322`) with draft name + «إنشاء المسودة». Every profile card badged «لم يُفعَّل» (`:265`).
- States: each catalogue entry is a DRAFT never activated directly (`:241`); activation via A-9; `cloned_from_id` provenance (`:266-270`).
- Doc conflicts: `screens.md:51`/registry say «أربعة بروفايلات جاهزة»; grid is paginated/data-driven, \"four\" is only KPI context text (`:228,248-289`). `rules.site_profile.update` exists in the matrix but `PUT /site-profiles/{id}` remains **unrouted** (`site-profile.controller.ts:20-22`).
- Open/unclear: no permission gating on clone/apply buttons (`:256-261`) — only payroll_accountant may clone, others get an enabled button that 403s.

### A-12 — اكتمال الإعدادات (Configuration completeness)
- Route: `/admin/completeness?set=` · Component: `app/src/pages/admin/A12Completeness.tsx` · Module/group: admin / «محرّك القواعد» (`screens.ts:79`).
- Permission to open: `rules.completeness_check.run` (`screens.ts:79`). Run check → `rules.completeness_check.run` (`rule-set.controller.ts:151`); acknowledge → `rules.completeness_report.acknowledge` (`completeness-report.controller.ts:49`; UI gate `A12Completeness.tsx:172,254`).
- Classification: wired, actionable governance.
- Purpose: surface gaps/ambiguities/missing defaults/premium inversions, each linked to its editor; block activation until clean (`:343-357`).
- Persona: activators (`super_admin`, `project_manager`) acknowledge; `hr`/`payroll_accountant` run the check (cannot acknowledge) (`matrix.ts:695-709`).
- Reads: `GET /rule-sets` (bounded 500, `:132`), `GET /rule-sets/{id}`, `GET /rule-templates`; the report arrives from the mutation response and lives in local state (no `GET /completeness-reports/{id}`, `:152-160`).
- Creates/modifies: `POST /rule-sets/{id}/completeness-check` (writes `completeness_report`, repoints `rule_set.completeness_report_id`, `rule-set.controller.ts:151-164`); `POST /completeness-reports/{id}/acknowledge` (`warningKeys` replaces the stored set, caller sends the union, `:174-181`; service `checker.ts:683-705`). Errors can never be acknowledged away (`:692-698`).
- Prerequisites: pick a draft/dry_run_ready set, else any active (`:134-137`); before running «لم يُشغَّل فحص الاكتمال بعد» (`:360-364`).
- Reached from: none (sidebar only; the claimed A-9 `?set=` hand-off is not backed by a link). Leads to: A-10 via `fix_link` rendered as a real `<a>` «افتح المحرّر» (`:109-120,258`); gap link to A-4 (`/admin/price-lists`, `checker.ts:427`); A-11 mention.
- Important actions: «تشغيل فحص الاكتمال» (`:269-277`); «إقرار صريح» only for warnings and with permission, else «لا تملك صلاحية الإقرار» (`:251-257`); «افتح المحرّر» deep link (`:258`); filter «التصنيف» + «ما الذي يحجب التفعيل؟» + «N من M بنداً» (`:286-296`).
- States: report is transient local state; `isBlocking = severity==='error'` (`:203`); `blocked` drives callout (`:344-357`).
- Doc conflicts: registry says findings are «حاجب للإقفال» (blocking *closing*, `screens.ts:79`), but the KPI is «بنود حاجبة للتفعيل» and the gate is in activation (`activation.service.ts:377-401`), not close.
- Open/unclear: report not re-fetched on mount, so `?set=` does not auto-load a prior report; the A-9→A-12 `?set=` trigger has no UI.

### A-13 — المستخدمون والأدوار والصلاحيات (Users, roles & permissions)
- Route: `/admin/users` · Component: `app/src/pages/admin/A13Users.tsx` (siblings `A13/GrantsEditor.tsx`, `A13/grants.ts`) · Module/group: admin / «الوصول والحوكمة» (`screens.ts:80`).
- Permission to open: `iam.user_account.read` (API `GET /users`, `user.controller.ts:41`). `GET /roles` and `GET /roles/{id}/field-visibility` require `iam.users.read` (`users-admin.controller.ts:282,306`); holders of both codes are identical (`super_admin`, `project_manager`, `hr`, `internal_auditor` — `matrix.ts:875-880,1350-1355`). Writes: `POST /users/invite` → `iam.users.invite|iam.external.invite|portals.external_admin.invite` (`users-admin.controller.ts:121`); `POST /users/{id}/link-person` → `iam.users.invite` (`:138`); resend same three (`:156`); deactivate/reactivate → `iam.users.deactivate` (`:179,196`); `PUT /users/{id}/roles` → `iam.users.grant_role` (SENSITIVE, `:242`; `matrix.ts:507`); `PUT /users/{id}/scopes` → `iam.users.set_scope` (SENSITIVE, `:252`; `matrix.ts:508`); `PUT /roles/{id}/field-visibility` → `iam.role.set_field_visibility` (SENSITIVE, `:317`; `matrix.ts:509`); `POST /users/{id}/accept-invitation` is `@Public()` (`:170`). `iam.session.revoke` exists in the matrix (`matrix.ts:158,883-888`) but has **no route and no UI**.
- Classification: wired.
- Purpose: three tabs — «المستخدمون» (directory), «مصفوفة الأدوار» (role catalogue, read-only), «ظهور الحقول» (per-role sensitive-column visibility) (`A13Users.tsx:99-103`).
- Persona: `super_admin` (all writes), `hr` (invite/deactivate/reactivate), `project_manager`/`internal_auditor` read-only.
- Reads: `GET /users` (`app/src/api/users.ts:131`), `GET /roles` (`:153`), `GET /roles/{id}/field-visibility` (`:179`), scope catalogues (`A13Users.tsx:133-136`).
- Creates/modifies: invite (`users.ts:311`), link-person (`:336`), resend (`:355`), deactivate/reactivate (`:397,417`), roles (`:442`), scopes (`:461`), field-visibility (`:485`). Invitation issues a one-time token (returned once; hash-only stored) shown via `InvitationLinkModal` (`A13Users.tsx:931`; `users.ts:72`). Deactivate revokes live sessions + audit `deactivate` (`users.admin.service.ts:539-558`). Grant/scope PUT writes whole before/after set to audit (`:703-715,788-798`); withdrawal closes `valid_to` + stamps `withdrawn_at` (`:685-691,761-767`; `0110:19-26`).
- Prerequisites + empty: «لا توجد حسابات» (`:648`), «لا توجد أدوار» (`:668`), «لا توجد أعمدة محقومة لهذا الدور» (`:693`).
- Reached from / Leads to: sidebar only. Text points the operator to A-18 for client-rep invites («دعوة ممثل العميل من A-18», `A13Users.tsx:885`). Related: A-18, A-9/A-10, S-1.
- Important actions: «دعوة مستخدم» (`:526`) → «إرسال الدعوة» (`:841`); ESS requires a person before API (`:288`). «الأدوار» (`:444`) → `GrantsEditor`: «حفظ» add (`:215`), «سحب» withdraw (`:147`), «تأكيد السحب» (`:256`); add requires «سبب التغيير» (`reasonGiven` ≥3 chars, `app/src/lib/reason-text.ts:3-4`), withdrawal requires «سبب السحب» (server 422 `ReasonRequired`, `users.admin.service.ts:642,727`). «ربط بموظف» (`:461`) → «تأكيد الربط» (`:905`), reason required (`:922`). «تعطيل» (`:465`) → «تأكيد التعطيل» (`:779`, reason required, `variant=\"danger\"`). «إعادة تفعيل» (`:470`) → «تأكيد إعادة التفعيل» (`:806`, reason required; an offboarded rep is re-invited not reactivated, `:812-814`; server `AccountOffboarded`, `users.admin.service.ts:588`). «حفظ» field-visibility sends the whole role matrix and requires «سبب تغيير الظهور» (`:701-707`). Self-row lock: `is_self` row read-only («مقفل — حسابك», `:428`; «لا يعدّل المستخدم صلاحياته بنفسه», `:441`); server 409 `SelfGrant` (`users.admin.service.ts:641,726`).
- States: account `status ∈ {invited, active, suspended, deactivated}` (`A13Users.tsx:71-76`; `0005_iam.sql:30-31`); grants/scopes are half-open periods `[valid_from, valid_to)` with no DELETE (`0005_iam.sql:123-133,147-154`); badges «سارٍ / فترة منتهية / مسحوب / مفتوح» (`GrantsEditor.tsx:157-167`); field visibility `visible|masked|hidden` «ظاهر/مقنّع/مخفي» (`A13Users.tsx:87-91`; `0005_iam.sql:168`).
- Doc conflicts: `app/src/api/users.ts:45-61` claims `GET /roles` unregistered and `GET /users` the narrow phase-0 SELECT — both stale (`users-admin.controller.ts:268-304` «P1-FIX-18»; `user.controller.ts:10-36` «P1-FIX-19»). `0107:36-37` promises a phase-6 `invitation_token` table; `0604:2-4` says none exists and invitations stay on `user_account` (code follows 0604).
- Open/unclear: no distinct session-revoke control; role picker offers external roles and `setRoles` does no cross-realm check (service `:633-719`), inert only at `can()` time (`api/src/kernel/iam/index.ts:244-247,551`).

### A-14 — سلاسل الاعتماد (Approval chains)
- Route: `/admin/approval-chains` · Component: `app/src/pages/admin/A14ApprovalChains.tsx` · Module/group: admin / «الوصول والحوكمة» (`screens.ts:81`).
- Permission to open: `workflow.approval_chain.read` (`approval.controller.ts:129-130`); KPI `GET /approvals/stats` needs `workflow.approval.read` (`escalation.controller.ts:33`). Writes: edit station `PUT /approval-chains/{id}/stations/{sid}` → `workflow.approval_chain.update` (SENSITIVE, `approval.controller.ts:179`; `matrix.ts:570`); toggle client approval `PUT /approval-chains/{id}` same guard (`:167-168`); `POST /approval-chains` same guard (`:135`) — **no UI**.
- Classification: wired (P6-T12).
- Purpose: station list per client/department scope; edit role, approver mode, turnaround SLA, escalation role; enable/disable the client-approval gate by forking a dated successor chain.
- Persona: `super_admin`/`project_manager` edit; `site_manager`, `hr`, `internal_auditor` read (`matrix.ts:2226-2231`).
- Reads: `GET /approval-chains?scope_kind=&scope_ref=` (`app/src/api/workflow.ts:113,128`), `GET /roles` (`:93`), `GET /approvals/stats` (`:245-260`). Writes: station PUT (`:213-229`), chain fork PUT (`:189-205`). Fork creates a new dated chain (`approval.controller.ts:167-177`; `0601:66-68`); in-flight subjects stay on their chain («السلاسل الجارية الآن تكمل مسارها», `A14ApprovalChains.tsx:379-382`); 409 `ChainOverlap` shown (`:387-392`).
- Prerequisites + empty: «لا سلاسل اعتماد معرَّفة بعد» / «لا توجد أي سلسلة محفوظة لهذا الكيان القانوني» (`:265-267`); loading (`:263`).
- Reached from / Leads to: sidebar only; none out. Related: A-19 (same station route), A-9/A-10, P-1/P-11 (close policy), C-1/C-2 (client station).
- Important actions: «تحرير السلسلة»/«حفظ التعديلات» (`:280`) toggles edit mode; only touched stations PUT (`:158-167`). Station fields: role select, mode «فرد / مزدوج / دوّار» (`:313-317`), «الهدف: … س», escalation role with «— لا تصعيد —» (`:342-345`). Client-approval `Toggle` «اعتماد العميل مفعّل» (`:215-220`) opens fork confirm («تفعيل/تعطيل اعتماد العميل», `:369`), date «سارية اعتباراً من» (`:384`), «تأكيد»; **no reason field**. Callout when off: «اعتماد العميل معطَّل… محطة «ممثل العميل»، إن وُجدت، تُتخطّى تلقائياً.» (`:358-362`).
- States: chain `valid_from/valid_to` half-open, no overlap per (entity, scope) (`0601:44,49-55`); `allows_dual` XOR `rotating` CHECK (`0601:102`); `client_rep` must `holds_subject=false` (`0601:98-99`); mode derived from booleans (`:44-50`).
- Doc conflicts: none material.
- Open/unclear: role dropdown unfiltered (`:306`); `sequence`/`station_kind` not editable (`workflow.ts:210-211`).

### A-15 — أجهزة البصمة والتسجيل (Devices & enrollment)
- Route: `/admin/devices` · Component: `app/src/pages/admin/A15Devices.tsx` · Module/group: admin / «الأجهزة والدوام» (`screens.ts:82`).
- Permission to open: `attendance.device.manage` (`screens.ts:82`). All A-15 writes under the same code: create (`devices.controller.ts:144-145`), retire (`:166-168`); server also has `PUT /devices/{id}` (`:154-155`) and `PUT /devices/alert-rules` (`:134-135`) unwired from this page. Reads differ: `GET /devices` accepts `attendance.device.manage` OR `attendance.import.run` OR `identity.identifier.create` (`:182-183`); `GET /devices/badges` accepts `manage` OR `identity.identifier.create` (`:115-116`); `GET /devices/health` requires `attendance.device_health.read` (`:90-91`).
- Classification: wired (P3-T18/T31/T32), desktop.
- Purpose: device registry giving a punch its site — serial↔site binding, badge-attribution source, enrolment/retirement; plus an unresolved-badge queue.
- Persona: estate/site engineer (`attendance.device.manage`: super_admin, project_manager, site_manager — `matrix.ts:1763-1768`).
- Reads: `GET /devices?site=&connection=&include_retired=` (`app/src/api/devices.ts:99-112`), `GET /devices/badges` (`:138-149`), `GET /devices/health` (`:171-188`), `GET /sites`, `GET /persons`, `GET /identity/unresolved-badges` (`identity.ts:599-624`).
- Creates/modifies: `POST /devices` (`devices.ts:218-229`), `POST /devices/{id}/retire` (`:237-251`, reason required). Side effects: query-key invalidation (`:223-225,243-247`).
- Prerequisites + empty: `GET /sites` must resolve (`:123-125`); empty «لا أجهزة مطابقة» (`:358`); error «تعذّر تحميل السجل — أعد المحاولة» (`:358`); unresolved empty «لا توجد بطاقات معلّقة — تم إسناد الكل» (`:365`).
- Reached from / Leads to: no inbound/outbound nav. The unresolved «إسناد» button only flashes a message, does **not** navigate to E-4 (`:380`). Related: T-12 health, T-5 picker (`T05ImportConsole.tsx:219`), E-4 mapping, A-02 geo.
- Important actions: «إضافة جهاز» modal «إضافة جهاز بصمة جديد»: «الرقم التسلسلي» (uppercased), «اسم الجهاز», «الموديل», «الموقع — ربط الرقم التسلسلي بالموقع», «الموضع الفعلي», «مصدر إسناد البطاقة», «جدولة السحب (دقيقة)» (`:408-425`); `connection` hard-coded `'pull'`, `has_credentials:false`, `ip:null` (`:172-175`); confirm «حفظ وربط بالموقع» (`:404`). Row click → «البطاقات المسجّلة على …» dialog (`:388-396,460-518`). «إيقاف الجهاز» → `إيقاف الجهاز {name} — الرقم التسلسلي {serial}` (`:429-448`), **reason ≥3 chars**, «تأكيد الإيقاف» (`:190,438`); retirement ≠ deletion (INV-10, `:443`). Filters «الموقع / كل المواقع», «الاتصال / كل الاتصالات», «إظهار المتقاعدة» (`:244-266`). Unresolved tab candidate `Select` narrowed to the sighting's site, «إسناد» disabled until chosen and only flashes «يُستكمل إسناد البطاقة من شاشة E-4…» (`:368-380`).
- States: `retired_at` → «متقاعد منذ {date}» (`:210-211`); active pull with/without credentials → «بيانات الاعتماد متوفرة / بلا بيانات اعتماد» (`:212-215`); retired rows muted and stay visible (`:353`).
- Doc conflicts: `docs/screens.md:55` lists only registry + serial↔site + badge attribution; code adds retirement and an unresolved-badge queue. `screens.ts:82` repeats the narrower doc list.
- Open/unclear: `PUT /devices/{id}` and `PUT /devices/alert-rules` exist server-side but no UI; A-15 fires `GET /devices/health` needing `attendance.device_health.read` (held by a superset in practice, implicit coupling); page deliberately renders no health verdict (`:26-28`).

### A-16 — التاغات (الوسوم) (Tags)
- Route: `/admin/tags` · Component: `app/src/pages/admin/A16Tags.tsx` (shared `app/src/ui/TagMembershipModal.tsx`) · Module/group: admin / «محرّك القواعد» (`screens.ts:83`).
- Permission to open: `tags.tag.read` (`screens.ts:83`). Writes: create tag → `tags.tag.create` (`tag.controller.ts:128`; holders super_admin + hr, `matrix.ts:777-782`); membership add/end → `tags.tag_membership.create` (`tag.controller.ts:168,220`; holders super_admin + site_manager, `matrix.ts:798-800`); membership read `tags.tag_membership.read` (`:101`). **Neither write button is UI-gated.**
- Classification: wired, write-capable reference-data + dated-membership.
- Purpose: tag catalogue (closed `applies_to` set) and dated membership as-of a date (`:22-36`).
- Persona: `hr` (catalogue), `site_manager` (memberships) (`matrix.ts:795-797`).
- Reads: `tag` (+ `contract_tag_count`/`person_tag_count`, `tag.controller.ts:80-87`), `tag_membership` (half-open filter, `:110-117`), name resolvers.
- Creates/modifies: `POST /tags` (server assigns `code`; `:128-160`); `POST /tags/{id}/members` (`:168-212`); `PATCH /tags/{id}/members/{memberId}` closes interval via `valid_to`, no DELETE (`:220-255`). Membership `reason` required by the shared modal (`tags.ts:146-165`; `TagMembershipModal.tsx:100-101`).
- Prerequisites: catalogue empty «لا توجد تاغات بعد» (`:217`); members empty «لا يوجد أعضاء لهذا التاغ في هذا التاريخ» (`:269`).
- Reached from / Leads to: none. Related: A-10 (tags are the only user-extensible targeting attribute; `A10RuleEditor.tsx:136-138`); E-2 shares the modal (`E02EmployeeFile.tsx:1127-1154`).
- Important actions: «تاغ جديد» modal with «اسم التاغ», «ينطبق على» (موظف/عقد/قسم/سجل), «وصف» (`:275-297`); «إضافة عضوية» modal with «المرجع» free text («لا يوجد منتقٍ بعد قبل المرحلة 1», `:319-321`), «من تاريخ» + required «السبب» (`TagMembershipModal.tsx:96-102`); «إنهاء» ends membership today (`:68-72`); «كما في تاريخ» re-queries (`:234-235`).
- States: membership DATED with `valid_from`/`valid_to` (`valid_to:null` = «مستمر», `:149`); ended rows never deleted; overlapping live rows refused by EXCLUDE (`0006_rules.sql:201-205`); retired tag filtered from A-10's picker (`A10RuleEditor.tsx:137`).
- Doc conflicts: registry says «العضوية الحالية» (`screens.ts:83`) but the screen is dated/as-of (`:196-197,242-244`); `tags.tag.update` exists in the matrix (`matrix.ts:783-788`) but no update/retire route and no UI.
- Open/unclear: «تاغ جديد» sends `applies_to` as a single-element array (`:100`) though schema allows multiple (`tags.ts:35`); membership subject picker is raw text.

### A-17 — تفويضات العمل الإضافي (Overtime authorisations)
- Route: `/admin/ot-authorisations` · Component: `app/src/pages/admin/A17OtAuthorisations.tsx` · Module/group: admin / «الأجهزة والدوام» (`screens.ts:84`).
- Permission to open: `attendance.ot_authorisation.manage` (`screens.ts:84`). Every A-17 route carries the same guard (`overtime-authorization.controller.ts:84-85` create, `:135-136` revoke, `:153-154` list, `:164-165` policy-report, `:186-187` unauthorised). Roles: super_admin, project_manager, site_manager, department_head (`matrix.ts:1755-1760`; site_supervisor denied).
- Classification: wired (P3-T18/T10/T28); outstanding list is a deliberate phase-3 zero.
- Purpose: the approve side of INV-21 — authorise overtime by scope/period/ceiling with a mandatory attached document; revoke with a reason; show unauthorised-outstanding that gates closing.
- Persona: authorisers — site/project manager, department head.
- Reads: `GET /overtime-authorizations?site=&scope_kind=&status=` (`app/src/api/authorisations.ts:96-102`), `GET /overtime/unauthorised?period=` (`:133`; period `2026-08`), `GET /reason-codes?domain=overtime_authorization` (`identity.ts:542-555`), `GET /users?realm=staff` (`users.ts:112-131`), `GET /sites`, `GET /departments`, `GET /persons`, `GET /work-packages`, `GET /persons/{id}/contracts`.
- Creates/modifies: `POST /overtime-authorizations` multipart (`authorisations.ts:167-176`, file part required); `POST /overtime-authorizations/{id}/revoke` (`:199-200`). Server runs a classification trigger hook in the same txn (create `overtime-authorization.service.ts:146-155`; revoke `:325-334`).
- Prerequisites + empty: reason-code catalogue non-empty (`:734-745`); sites/departments/persons/staff accounts resolve (`:210-237,362-365`). Empty authorisations «لا تفويضات مطابقة» (`:555`); error «تعذّر تحميل السجل — أعد المحاولة» (`:555`); empty outstanding «لا إضافي غير مفوَّض عن 2026-08 — القائمة تأتي من الخادم، ومصنِّفها يصل في المرحلة الرابعة» (`:592`).
- Reached from: T-7's unauthorised-overtime payload card `Link to \"/admin/ot-authorisations\"` labelled «منح تفويض بأثر رجعي — A-17» (`app/src/pages/attendance/queue-payloads/UnauthorisedOvertime.tsx:157-164`, path const `:33`). Leads to: `Link to \"/admin/reason-codes\"` (A-21) when the reason catalogue is empty and user holds `audit.reason_code.create` (`A17OtAuthorisations.tsx:738-740`). Related: A-21, A-12 (consumes `/overtime-authorizations/policy-report`), T-7, A-13.
- Important actions: «تفويض جديد» modal (`:596-769`). «النطاق» over five kinds (`:611-618`; `SCOPE_AR` `:67-73`: «شخص-يوم»، «شخص-فترة»، «عقد»، «قسم»، «حزمة عمل»); «الموقع» required; «القسم — يُقيَّد به الاعتراف» required; scope-dependent pickers; «سقف الساعات» hint «اتركه فارغًا لتفويض مفتوح السقف — الصفر حظر وليس سقفًا» (`:698-700`); «رمز السبب» required; «مقدِّم الطلب» required with hint «…يجب أن يختلف عن المفوِّض (أنت)…» (`:715-728`). «المفوِّض» is **not** a form field. Document-required: file input under «المستند المساند (إلزامي — لا يُحفظ التفويض بدونه، PRD-INV-21)» with red hint (`:751-768`); submit returns early without a file (`:332`), disabled while `!file` (`:607`). «إلغاء التفويض» → revoke modal (`:771-797`), «رمز سبب الإلغاء» required, «تأكيد الإلغاء» disabled without it (`:401,781`); revoke = status change not delete (`:786`).
- States: status `authorised|revoked|expired` → «نشط/ملغى/منتهٍ» (`:80-81,472`); only `authorised` rows revocable (`:476-478`); revoke of non-authorised refused 409 (`overtime-authorization.service.ts:257-274`); closed-month refused (`authorisation-support.ts:361-382`); consumed/ceiling shown `consumed / hours_ceiling` or «بلا سقف» (`:443-449`).
- Segregation of duties: `requested_by === session.userAccountId` → 409 `SegregationOfDuties`, «لا يجوز أن يكون طالب الساعات الإضافية هو نفسه من يعتمدها» (`overtime-authorization.controller.ts:95-104`); `authorised_by` bound from session (`:116`; service `:120`); DB `CHECK (requested_by <> authorised_by)` (`0303:80`).
- Doc conflicts: `docs/screens.md:57`/`screens.ts:84` list «authoriser» as content; code makes the authoriser the session and adds «مقدِّم الطلب» (`:55-59,713-728`); `packages/contracts/src/attendance/authorisation.ts:150` still says `requested_by` is «the man the hours are FOR» — stale vs R2-006 (`A17OtAuthorisations.tsx:116-123`); UI «الصفر حظر وليس سقفًا» vs `min={0}` permitting zero that the contract refuses (`authorisation.ts:72-75`).
- Open/unclear: outstanding list intentionally empty in phase 3 (`overtime-authorization.service.ts:412-422`); «مقدِّم الطلب» needs `iam.user_account.read`, not held by site_manager/department_head (`matrix.ts:875-880` vs `:1755-1760`), so their picker is empty.

### A-18 — المستخدمون الخارجيون والتفويضات (External users & delegations)
- Route: `/admin/external-users` · Component: `app/src/pages/admin/A18ExternalUsers.tsx` (siblings `A18/Delegations.tsx`, `A18/reverify-state.ts`) · Module/group: admin / «الوصول والحوكمة» (`screens.ts:85`).
- Permission to open: `iam.external.read` (`users-admin.controller.ts:98`). Writes: invite → three OR-ed codes (`:121`); resend (`:156`); reverify → `iam.external.reverify|portals.external_admin.reverify` (`:212`); offboard → `iam.external.offboard|portals.external_admin.offboard` (SENSITIVE, `:231`; `matrix.ts:510`); delegation read `iam.delegation.read` (`delegation.controller.ts:28`); create `iam.delegation.create|iam.delegation.create_own` (`:43`); revoke `iam.delegation.revoke` (`:54`).
- Classification: wired (reps lifecycle since P1; delegations writable in phase 6).
- Purpose: two tabs — «ممثلو العميل» (invitation, re-verification countdown, sponsor, offboard) and «التفويضات» (dated, scoped delegations).
- Persona: `super_admin`/`project_manager` (invite/reverify/offboard/delegations); `hr`, `internal_auditor` read.
- Reads: `GET /users/external?client=` (`users.ts:213`), `GET /delegations` (`delegations.ts:78`), `GET /auth/me`, `GET /users` (`Delegations.tsx:128`). Writes: invite (`users.ts:311`), resend (`:355`), reverify (`:511`), offboard (`:539`), delegation create (`delegations.ts:98`), revoke (`:118`).
- Offboard side effects (one txn): status → deactivated, sessions revoked (`external.service.ts:828`), every live delegation revoked either direction (`:835-840`), every `data_scope` closed + `withdrawn_at` (`:845-851`), audit `deactivate` with `offboarded_side` (`:853-866`). Invitation issues a 72-hour one-time token («إليه يُرسَل رابط الدعوة لمرة واحدة، ويعيش 72 ساعة», `A18ExternalUsers.tsx:485`; `0107:56-63`).
- Prerequisites + empty: reps «لا يوجد ممثلون» (`:451`); delegations «لا توجد تفويضات» (`Delegations.tsx:365`). Delegations list only fetched when its tab is active (`:102`) but the component is always mounted, so its error callout shows on both tabs (`A18ExternalUsers.tsx:377-378`).
- Reached from / Leads to: sidebar only; none out. Related: A-13 (cross-references A-18 at `A13Users.tsx:885`), C-1/C-2, S-1.
- Important actions: «دعوة ممثل جديد» (`:430`) modal «دعوة ممثل عميل جديد» (`:460`, fields «الاسم»/«العميل»/«البريد الإلكتروني», derived read-only «اسم الدخول» `:475-488`); role hard-wired to `external_client_rep` (`:103,166-168`), scope `[{scope_kind:'client', scope_ref: clientId}]` (`:187`). «توليد رابط دعوة جديد» only for `invited` (`:308-317`). «إعادة التحقق» for non-invited/non-closed (`:319-327`), no reason. «إنهاء الخدمة» → «تأكيد إنهاء الخدمة» (`:504`), `variant=\"danger\"`, requires «سبب إنهاء الخدمة» (`:512`). Delegations: «تفويض جديد» (`:349`) modal with «إلى (المفوَّض إليه)» picker, «النطاق» restricted to the session's own scopes (`:404-413`), optional «المحطة (اختياري)» raw id (`:414-416`), «من تاريخ»/«إلى تاريخ», required «السبب» (`:425-427`); «إنهاء مبكر» → «تأكيد الإنهاء» (`:439`), required «سبب الإنهاء المبكر» (`:449`), archival not delete.
- States: rep status «مدعو/نشط/موقوف/أُنهي» (`:66-71`); re-verification clock computed server-side in Asia/Amman, screen only buckets: closed → no-clock → overdue → soon(≤7) → ok (`reverify-state.ts:14-19`); clock starts at accept, default 90 days (`0105:44`); «Silence deactivates» (`A18ExternalUsers.tsx:38-60`). Reverifying a contract-expiry-suspended rep revives only if a live contract exists (`external.service.ts:729-759`). Self-reverify refused 409 `SelfGrant` (`:700-708`). Offboarding is terminal (`0608:18-20`; `users.admin.service.ts:585-588`). Delegation validity is **inclusive** `[from_date, to_date]` unlike every other dated table (`Delegations.tsx:249-256`; `0105:109`; `0603:25-29`); client-derived status active/upcoming/ended/revoked (`:57-64`).
- Doc conflicts: stale `GET /roles`-unregistered comments (`:91-103`; `users-admin.controller.ts:268-304`). `0604:25-47` defers `offboarding_has_side`; `0608` lands it NOT VALID (`:13-20`).
- Open/unclear: «تفويض جديد» not UI-gated (only `internal_auditor` lacks create, so its button 403s); `super_admin` holds `create` but not `create_own`, and the form hard-codes `from_user_id = me` (`Delegations.tsx:184`), so the service treats it as self-service (`delegation.service.ts:326-333`); station field is a raw id input (`:415`).

### A-19 — مدد الطوابير والتصعيد (Queue SLAs & escalation)
- Route: `/admin/queue-slas` · Component: `app/src/pages/admin/A19QueueSlas.tsx` · Module/group: admin / «الوصول والحوكمة» (`screens.ts:86`).
- Permission to open: `workflow.queue_sla.read` (`escalation.controller.ts:53`). Writes: station turnaround `PUT /approval-chains/{id}/stations/{sid}` → **`workflow.approval_chain.update`** (`approval.controller.ts:179`) — a different code from the gate, SENSITIVE, super_admin/project_manager only. Queue-kind rules have **no write route** here (locked DS-59; edits via A-9/A-10, `A19QueueSlas.tsx:33-44,228`). «أقدم العناصر المتأخرة» `GET /review-queue?overdue=true` → `attendance.queue.manage` (`queue.controller.ts:50`).
- Classification: wired (P6-T12).
- Purpose: show per-queue-kind SLA rules read-only, allow direct editing of per-station turnaround + escalation role, surface the oldest overdue queue items.
- Persona: `super_admin`/`project_manager` edit stations; `site_manager`, `hr`, `payroll_accountant`, `internal_auditor` read; queue holders for overdue.
- Reads: `GET /queue-slas` (`workflow.ts:266`; response `queue_kinds[]` + `stations[]`), `GET /roles` (`A19QueueSlas.tsx:55`), `GET /review-queue?overdue=true` (`queues.ts:195`). Writes: station PUT (`workflow.ts:213`; body assembled `:86-96`).
- Prerequisites + empty: «لا توجد قواعد مدد لأنواع الطوابير» (`:236`), «لا توجد محطات معرَّفة» (`:261`), overdue «لا توجد عناصر تجاوزت مهلتها حالياً» (`:273`).
- Reached from / Leads to: sidebar only. Leads to: A-9 via «إدارة عبر مجموعات القواعد (A-9/A-10)» link `to=\"/admin/rule-sets\"` (`:224-226`). Related: A-14, T-7, P-11.
- Important actions: queue-kind table **always locked**: status «مقفل» (`:136`), footer «كل صف مقفل (DS-59) — تعديل مهلة نوع الطابور يمرّ عبر مجموعة قواعد جديدة، لا عبر هذه الشاشة.» (`:228`); columns «المهلة (ساعة)», «يتصعّد إلى», «يمنع الإقفال» («حاجب»/«لا يحجب») (`:119-138`). Station table: «تحرير الإعدادات»/«حفظ الإعدادات» (`:250`), «هدف الدوران (ساعة)» (`:149-158`), footer documents the route (`:253`). KPI «أنواع الطوابير», «أنواع تحجب الإقفال», «متأخر عبر كل الطوابير», «يحجب إقفال الشهر الآن» (`:203-208`); callout «إعدادات مدد الطوابير والمحطات نطاقها محدود… لا توجد صفحات لهذه الجداول.» (`:217-219`).
- States: queue-kind SLA rows served whole; station `turnaround_sla_hours` nullable (`0601:85-86`) with `escalates_to_role_id` optional (`:87`). No reason fields.
- Doc conflicts: `app/src/api/workflow.ts:59-65` claims `queueSlaStationRowSchema` lacks `role_id`/`allows_dual`/`rotating` and A-19 falls back to `useChains()` — **wrong on both halves**: the schema carries them (`packages/contracts/src/workflow/chain.ts:214-225`) and A-19 imports neither (`A19QueueSlas.tsx:16-21,86-96`). Page header (`:36-40`) is correct.
- Open/unclear: escalation role names resolve via `useRoles`; if `GET /roles` fails both columns render «—»; `saveStations` fires one PUT per edited station without awaiting and immediately closes edit mode (`:80-111`) — per-row failure only via the shared `updateStation.isError` callout (`:197-201`).

### A-20 — مصفوفة أزمنة التنقّل (Travel-time matrix)
- Route: `/admin/travel-matrix` · Component: `app/src/pages/admin/A20TravelMatrix.tsx` · Module/group: admin / «الأجهزة والدوام» (`screens.ts:87`).
- Permission to open: `attendance.travel_matrix.manage` (`screens.ts:87`); both routes carry it (`travel-matrix.controller.ts:35-36` GET, `:44-45` PUT). Roles: super_admin, project_manager only (`matrix.ts:1781-1786`; site_manager denied because a cell is cross-site, comment `:1778-1780`).
- Classification: wired (P3-T18/T31).
- Purpose: edit the site-pair → minimum travel-minutes matrix feeding the server-side geographic-implausibility check (FR-ATT-5); report coverage.
- Persona: centralized admin/project manager (cross-site authority).
- Reads: `GET /travel-matrix[?site=]` (`devices.ts:266-273`), `GET /sites` (`A20TravelMatrix.tsx:72`). Modifies: `PUT /travel-matrix` bulk preview-then-commit (`devices.ts:294-297`); `putTravelMatrixSchema` requires 1–500 pairs, distinct sites, refuses both directions of one pair (`packages/contracts/src/attendance/device.ts:658-709`); `source` not accepted (`:642-644`).
- Prerequisites + empty: `GET /sites` non-empty (`:72-73,251`); unevaluated cell empty (`:91-94,160`); «أزواج غير مقيَّمة» KPI «يتخطّاها الفحص بصمت — الهدف صفر» (`:228-234`); nearest pair «لا أزواج مقيَّمة بعد» (`:245`).
- Reached from / Leads to: no inbound/outbound nav (grep: only `screens.ts:87`). Related: T-7 (`geographic_implausibility` queue items, `:262-267`), A-02 (site geo/`sites_without_geo`).
- Important actions: edit a cell clamps `[0,1440]`, keyed by sorted unordered pair (`:96-104`; `pairKey` `:45-47`); «حفظ التعديلات (n)» disabled with no pending edits/while saving (`:197-199`), flash «اعتُمدت المصفوفة — {updated+created} زوج محدّث» (`:120`); «تجاهل التعديلات» (`:196`); diagonal «—» (`:151`); input `min=0 max=1440 step=1` (`:155-160`), `minimumMinutes = z.int().min(0).max(1440)` (`device.ts:624`) — `0` means «لا حدّ» distinct from empty meaning «not evaluated» (`:23-27,209-210`).
- States: cell precedence pending → server → empty (`:91-94`); coverage KPIs from server `totals`: `pairs_possible`, `pairs_not_evaluated`, `computed`, `edited`, `sites_without_geo` (`:213-248`; server `travel-matrix.service.ts:189-191`). Storage: `travel_time_matrix_ordered_pair CHECK (site_a_id < site_b_id)` (PD-114, `0304:195`); helper `travel_minimum_minutes` reads either direction, NULL = not evaluated never zero (`:208-217`).
- Doc conflicts: `docs/screens.md:60` matches.
- Open/unclear: `useTravelMatrix` accepts a `site` filter server-side (`devices.ts:261-274`) but A-20 always calls it with no argument (`:68`), so the matrix is always the full set.

### A-21 — رموز الأسباب (Reason codes)
- Route: `/admin/reason-codes` · Component: `app/src/pages/admin/A21ReasonCodes.tsx` · Module/group: admin / «المرجعيات» (`screens.ts:96`).
- Permission to open: `audit.reason_code.read` (`screens.ts:96`). Write: create → `audit.reason_code.create` (`api/src/kernel/audit/reason-code.controller.ts`; UI gate `A21ReasonCodes.tsx:104,218`). The API has **list + create only** — no edit/archive route (`A21ReasonCodes.tsx:35-38`).
- Classification: setup / master reference data (closed reason vocabulary).
- Purpose: the single catalogue of reason codes across every domain the product's `useReasonCodes('<domain>')` call sites read — attendance correction, settlement, deduction, closure, billing, identity merge, payroll, workflow, close, overtime authorisation; **view + add only** (`screens.ts:96`; `A21ReasonCodes.tsx:52-67`).
- Persona: `super_admin` (holds create); `internal_auditor`, `hr`, `payroll_accountant`, site roles read.
- Reads: `GET /reason-codes?domain=&page=&limit=` (`app/src/api/identity.ts:542-555`); entity `reason_code` (`0004_audit.sql:22-34`; `UNIQUE (domain, code)`). Domains enumerated `KNOWN_DOMAINS` (`A21ReasonCodes.tsx:56-67`) plus `LOOKUP_MANAGED_DOMAINS` for `ss`/`advance` (`:70-73`).
- Creates/modifies: `POST /reason-codes` (`domain`, `code`, `name_ar`, `name_en`, `requires_note`, `requires_approval`). No update/archive. An unwanted row is superseded by a new code (`:35-38,195-197`). PD-571: `ss`/`advance` domains moved to A-6 and the server refuses them on `POST /reason-codes` (`:45-49,70-73`).
- Prerequisites: none; empty «لا توجد رموز أسباب في هذا النطاق بعد» (`:237`); read failure callout «تعذّر قراءة الكتالوج» (`:189-193`).
- Reached from: A-17's empty-catalogue link `Link to=\"/admin/reason-codes\"` (`A17OtAuthorisations.tsx:738-740`); otherwise sidebar/Home.
- Leads to: none. Related: A-6 (the `ss`/`advance` reason tabs per PD-571), A-17 (OT reasons).
- Important actions: filter by domain (`TESTIDS.a21.domainFilter`, `:209-217`); «إضافة رمز» (`:219`) → modal «إضافة رمز سبب» (`:241-292`); fields «النطاق» (+ «أخرى…» custom, `:257-268`), «الرمز» (unique within domain), «التسمية بالعربية», «التسمية بالإنجليزية», «يتطلب ملاحظة» («لا يكتمل الاستخدام دون ملاحظة»), «يتطلب اعتماداً إضافياً» («فعل حسّاس — يحتاج معتمِداً ثانياً»); submit blocked if domain/code/name blank or a lookup-managed custom domain is typed (`:123,251,265-267`); success flash «تمت إضافة «…» إلى نطاق …» (`:136`).
- States: none (no statuses/locks); callouts document the no-edit/no-archive rule (`:195-197`) and the A-6 split (`:199-201`).
- Doc conflicts: `docs/PRD.md:1249,2095` list reason codes among the lookups \"managed from their own screens\"; A-06 documents that reason codes are NOT one of its tabs («لها مصادرها الخاصة», `A21ReasonCodes.tsx:28-33`; `A06Lookups.tsx:50-59`). `docs/screens.md` has no A-21 row at all.
- Open/unclear: `domain` has no CHECK in migration 0004, deliberately open vocabulary (`A21ReasonCodes.tsx:40-43`); the OT domain seeds no codes yet (R2-008), so A-17 was unusable until one is added.

### S-1 — بوابة الموظف (Employee portal)
- Route: `/portal/employee` · Component: `app/src/pages/portal/S01EmployeePortal.tsx` · Module/group: `portal` «البوابات والتقارير» (`screens.ts:61`) / «بوابة الموظف» (`screens.ts:167`); device `touch`.
- Permission to open: `workflow.employee.view` (`screens.ts:167`). Writes: `POST /portal/me/leave-requests` and `POST /portal/me/advance-requests` → `workflow.employee.request` (`employee-portal.controller.ts:98,107`); all reads `workflow.employee.view` (`:55,61,70,80,89`). Both codes granted to `employee_self_service` only (`matrix.ts:2341-2353`).
- Classification: WIRED (P6-T14, FR-EMP-12) (`S01EmployeePortal.tsx:37`).
- Purpose: the worker's own self-service surface — identity, own attendance, payslip, advance balance, leave request — a responsive touch screen of the same SPA (`:38-39`).
- Persona: `employee_self_service` (bound to one `person_id`); a person-less account is refused even at `/portal/me` (`employee-portal.service.ts:165-171`).
- Reads: `GET /portal/me`, `/me/attendance`, `/me/payslip`, `/me/advances`, `/me/leave-balances` (`app/src/api/employee.ts:83,100,118,131,147`); payslip trace reuses `GET /payslips/{id}/trace` (`:44-45,340`). Writes: leave request (`:172`), advance request (`:195`), both create phase-5 rows `status:'requested'` (`:161,183`). Side effects: leave → notification to `hr` (`employee-portal.service.ts:122-136`, kind `assignment`), advance → `payroll_accountant` (`:142-153`), scoped to the contract's department/site; all reads hard-scoped `person_id = me` (`:214,236,241,251`), never `data_scope` (`:38-41,58-70`).
- Prerequisites + empty: authenticated session with `workflow.employee.view` and a person-linked account. Tabs «بياناتي / دوامي / قسيمتي / رصيد سلفتي / طلب إجازة» (`:167-173`). Empties: «لا يوجد عقد نشط على حسابك حالياً.» (`:245`), «لا يوجد دوام مسجَّل لهذه الفترة» (`:325`), «لا توجد قسيمة لهذه الفترة» (`:369`), «لا توجد سلف مسجَّلة» + «اضغط «طلب سلفة جديدة»…» (`:470`), «لا توجد أرصدة إجازات مسجَّلة» (`:572`).
- Reached from / Leads to: sidebar portal → «بوابة الموظف»; Home grid; TopBar global search. No outbound navigation; slip line traces open `WhyThisNumber` inline (`:421`).
- Important actions: month steppers «الشهر السابق»/«الشهر التالي» (`:64,74`, 44px); «طلب سلفة جديدة» (`:448`) modal (`:526`), «المبلغ المطلوب (د.أ)» required, «إرسال طلب السلفة» (`:533-534`), success «أُرسل طلب سلفتك — الحالة: …» (`:459-461`) — **no confirm, no reason**; «طلب إجازة جديد» (`:641`), «نوع الإجازة», «الرصيد المتاح لهذا النوع», «من تاريخ»/«إلى تاريخ», live balance checks and errors «الرصيد لا يكفي» / «تاريخ النهاية يجب أن يكون بعد تاريخ البداية أو يساويه.» (`:666-674`), «إرسال الطلب» disabled when `exceeds || days<=0` (`:683`), success «أُرسل طلبك ودخل طابور المراجعة — الحالة: …» (`:588`). «لماذا هذا الرقم؟» per line (`:421`); SS-employer line «معلوماتي — لا تُخصم من صافيك» (`:418`).
- States: leave `requested/approved/rejected/cancelled` (`:132-137`); advance `requested/under_review/approved/disbursed/completed/rejected/cancelled` (`:143-151`); attendance fallback labels (`:162-165`); `contentClass=\"text-sm\"`, 44px fields (`:83,183`).
- Doc conflicts: `docs/screens-ar.md:159` names S-1 «بوابة الموظف الذاتية» while the registry title is «بوابة الموظف» (`screens.ts:167`).
- Open/unclear: `employee-portal.service.ts:58-70` feeds money reads a synthetic `legal_entity` scope with empty roles/permissions, correctness resting on each read hardcoding `person_id = me` (file flags seeded empty `scopes` as OPEN, `:44-57`); multi-contract leave defaults to `contracts[0]` (server orders `effective_from DESC`, `:190-195`).

### N-1 — مركز الإشعارات (Notification centre)
- Route: `/portal/notifications` · Component: `app/src/pages/portal/N01Notifications.tsx` · Module/group: portal / «الإشعارات» (`screens.ts:168`); desktop.
- Permission to open: `workflow.notification.read` **+ alsoPermission `portals.client.view`** (`screens.ts:168`; OR logic `ScreenGate.tsx:26-27`, `Sidebar.tsx:44`). The `alsoPermission` exists because the external realm can hold no `workflow.*` code (PD-454, `screens.ts:29-35`). Writes: `POST /notifications/{id}/read` and `/read-all` → `workflow.notification.update|portals.client.view` (`notifications.controller.ts:41,59`); read guarded the same OR (`:31`). Recipient is always the session's own `userAccountId`, never a parameter (`:16-17,37-38`).
- Classification: WIRED (P6-T14) (`N01Notifications.tsx:29`).
- Purpose: the single in-system notification surface; «in-system notifications are the ONLY channel» (§4.11 rules out email) (`:146-147`; `docs/screens.md:161`).
- Persona: any authenticated user; staff via `workflow.notification.*`, external via `portals.client.view`.
- Reads/writes: `GET /notifications?unread=&kind=&page=&limit=` (`notifications.ts:85`); `POST /notifications/{id}/read` (`:105`); `POST /notifications/read-all` (`:120`). Live badge transport: module-level `EventSource` on `/api/events` (`:131,150-164`), consumed by `StatusBar.tsx:35`. Server `unread_count` whole-set ignores filters; `total_row_count` honours `kind` not `unread` (`service.ts:5-24,91-93`). Opening a row auto-marks read (`N01:99-102`).
- Prerequisites + empty: «لا توجد إشعارات مطابقة» + «جرّب تغيير الفلاتر أعلاه» (`:167`); loading (`:165`); error callout (`:151`).
- Reached from / Leads to: sidebar portal; StatusBar bell count (display only); TopBar bell `nav('/portal/notifications')` with a **hardcoded badge «7»** (`TopBar.tsx:102-104`); Home grid. Leads to: the drawer's «الانتقال إلى المرجع» — in-app paths via react-router `<Link>`, absolute URLs via `<a>` (`:207-228`).
- Kinds (16): `KIND_META` (`:43-60`); `NOTIFICATION_KINDS` from `@tajwal/contracts`; DB CHECK evolved from 14 (`0606:29-34`) to +`contract_expired` (`0609:10-15`) +`classification_missing` (`0613:5-10`).
- Producers: E-7 onboarding (`subscriptions.ts:143-162`), A-13/A-18 invitations (`external.service.ts:594-605`), approvals/escalation/close/batch (`approval.service.ts:415`, `escalation.job.ts:155,308,388`, `close-policy.service.ts:312`, `batch.service.ts:429`), device-silent (`subscriptions.ts:87-119`), S-1 requests (`employee-portal.service.ts:122-153`).
- Important actions: kind filter «النوع»/«كل الأنواع» (`:110-115`); read segmented «الكل / غير مقروء / مقروء» (`:122-124`); «تحديد الكل كمقروء» (`:137`) disabled while pending or once zero unread (`:135`). **No confirm/reason.**
- States: unread rows tinted/dotted (`:175,186`); opening marks read then invalidates `['notifications']` (`notifications.ts:185-187`); badge rise in StatusBar (`StatusBar.tsx:40-49`).
- Doc conflicts: `KIND_META` indexes without fallback (`:170,205,237`) — a served kind beyond the 16 labels throws; `StatusBar.tsx:69-71` still says «بيانات تجريبية — واجهة عرض فقط» and «قواعد الرواتب النشطة: إصدار 7» though the app is API-wired.
- Open/unclear: the `invitation` notification sets no `link`, so its drawer offers only «إغلاق»; it fires only for external invites with a `sponsor_user_id` (`external.service.ts:591-605`); TopBar bell «7» is static vs live StatusBar count (`docs/operations-guide/PROGRESS.md:53`).

### Home — دليل شاشات النظام (Screen catalogue / landing)
- Route: `/` · Component: `app/src/pages/Home.tsx` (no `screen` prop) · Module/sidebar group: none (not in `SCREENS`).
- Permission to open: **none** — `App.tsx:11` routes `/` without `ScreenGate`; any authenticated session reaches it.
- Classification: non-screen landing/index; KPI/subtitle copy is static demo material («بيانات تجريبية، بلا قاعدة بيانات», `Home.tsx:36,80`), not wired.
- Purpose: navigation index of the full catalogue, filterable by device class and phase, with search (`:22-27`).
- Persona: anyone signed in (dev/reviewer-facing index).
- Reads/Creates: none; reads `SCREENS`/`MODULES` in-process (`:10-11`).
- Prerequisites: session established by AuthBoundary; module card renders only when `g.screens.length` (`:31`); «{rows.length} من {SCREENS.length} شاشة» (`:59-61`).
- Reached from / Leads to: root route and catch-all (`App.tsx:11,15`); TopBar «مساعدة → دليل الشاشات (81 شاشة)» → `/` (`TopBar.tsx:32`); post-login default landing. Leads to: every screen via `onClick={() => nav(s.path)}` (`Home.tsx:96`).
- Important actions: search «ابحث في الشاشات…» matching `titleAr`/`id`/`summary` (`:23,42`); device segmented «الكل / سطح مكتب / لمس ميداني / مزدوجة» (`:47-52`); phase select `['الكل','P0','P1','P2','P3','P5','P6','P7','P8']` (`:14,54-58`).
- Doc conflicts: hardcodes «81 شاشة» / «81/81» (`:36,80`) while the registry has 85 and counts dynamically via `SCREENS.length` (`:60`); same stale «81» in `TopBar.tsx:32` and `docs/screens.md:175,187`; `app/AGENTS.md:3` says 82.
- Open/unclear: Home lists **all** screens unfiltered by permission (`:22-27` filters only q/device/phase), so the full catalogue is visible to any signed-in user even though the sidebar hides it; clicking lands on `ScreenGate`'s locked card. The phase filter omits `P4` (`:14`) — P4 ships no screens.

### Login — تسجيل الدخول (Sign in)
- Route: none — rendered by `AuthBoundary` in place of the shell when no session resolves (`AuthBoundary.tsx:122`; «it replaces the app, it is not a route inside it», `Login.tsx:14-16`) · Component: `app/src/pages/Login.tsx`.
- Permission to open: **none** — auth endpoints carry no permission code (`matrix.ts:18-21`; `app/src/api/auth.ts:6-10`).
- Classification: WIRED login form; dev quick-login buttons are dev-only (`Login.tsx:70-72`).
- Purpose: establish the cookie session; realm select + credentials validated by the same `loginSchema` the API parses (`Login.tsx:4,59-61`; `auth.controller.ts:38`).
- Persona: staff «طاقم تجوال» and external «ممثل عميل» realms (`Login.tsx:96-98`; `REALM_LABEL_AR`, `auth.ts:23-26`).
- Reads/Creates: `POST /auth/login` (`auth.ts:122`); on success invalidates `['auth','me']` (`:127`) so AuthBoundary re-bootstraps `GET /auth/me` (`:87-91`). Server sets an httpOnly signed cookie (`auth.controller.ts:48-58`).
- Prerequisites: no session; AuthBoundary renders this on 401/403 or any confirm failure (`AuthBoundary.tsx:100-108,120-123`). Error box `TESTIDS.login.error` (`Login.tsx:110-114,150-154`).
- Reached from / Leads to: AuthBoundary when unauthenticated; AcceptInvitation success `navigate('/', { replace: true })` (`AcceptInvitation.tsx:62`). Leads to: on success AuthBoundary renders `App`, returning to a parked deep link (`AuthBoundary.tsx:110-113,124-125`).
- Important actions: «النطاق» realm select (`:94-99`), «اسم المستخدم» required (`:102-104`), «كلمة المرور» required (`:106-108`), «دخول» (`:116-119`); dev-only «دخول كمشرف عام (تجريبي)»/«دخول كموارد بشرية (تجريبي)» under «للتطوير فقط» (`:37-49,121-143`).
- States: `pending = login.isPending || isSubmitting` disables inputs/buttons (`:68,134`).
- Open/unclear: login response is `{user, realm}` only; roles/permissions/scopes are not reconstructed client-side but re-read via `/auth/me` (`auth.ts:124-127`) — a deliberate extra round-trip.

### AcceptInvitation — تفعيل الحساب (Activate account)
- Route: `/accept-invitation` — **not a `<Route>`**: matched by `AuthBoundary` on `location.pathname === ACCEPT_INVITATION_PATH` and rendered outside `<Routes>` (`AuthBoundary.tsx:82,118`; `app/src/lib/invitation-link.ts:16`). Params `?u=<userId>&t=<token>` (`invitation-link.ts:19`; `AcceptInvitation.tsx:30-31`).
- Permission to open: **none** — «the token IS the authentication» (`AcceptInvitation.tsx:16-17`); the API route is `@Public()` (`users-admin.controller.ts:165-177`).
- Classification: WIRED; «The public half of the invitation flow» (`:13`).
- Purpose: set the first password for an invited account, spending the one-time token.
- Persona: anyone opening an invitation link, unauthenticated (`AuthBoundary.tsx:78-82`).
- Reads/Creates: `POST /users/{id}/accept-invitation` with `{token, password}` (`app/src/api/users.ts:371-384`); response is a plain `UserRow`, not a session (`:364-369`). Server `acceptInvitation` (`phase1.ts:192-204`); staff branch spends the invitation + audit `update` (`users.admin.service.ts:510-524`); external branch delegates and starts the re-verify clock (`:503-507`; `phase1.ts:318-323`). Token spend validates hash+expiry and nulls the columns (`external.service.ts:1023-1048`).
- Token store: hash + 72h expiry on `user_account` (`0107:54-67`); hashing `invitationTokenHash` (`external.service.ts:166`); TTL «the invitation link is good for 72 hours» (`phase1.ts:124`).
- Prerequisites: `u` and `t` present, else «رابط غير صالح» state (`:39-51`).
- Reached from / Leads to: the one-time link in `InvitationLinkModal` («هذا الرابط يظهر مرة واحدة فقط…», `InvitationLinkModal.tsx:59-64`), opened from A-13 (`A13Users.tsx:931`) and A-18 (`A18ExternalUsers.tsx:525`). Leads to: «تم تفعيل الحساب» then «الذهاب لتسجيل الدخول» → `navigate('/', { replace: true })` (`:53-67`).
- Related: Login (first login after activation), A-13/A-18 (issuers).
- Important actions: heading «تفعيل الحساب» + «حدّد كلمة مرور لإكمال قبول الدعوة» (`:88-89`); «كلمة المرور الجديدة» required, inline error «12 حرفاً على الأقل (الحالي: n)» (`:92-104`; `MIN_PASSWORD_LENGTH=12` `:10`); «تأكيد كلمة المرور» with «كلمتا المرور غير متطابقتين» (`:106-114`); «تفعيل الحساب» (`:122-125`); `canSubmit` requires ≥12 chars and match (`:70-72`). **No confirm/reason.**
- States: invalid link / success / form (`:39-68`); error «تعذّر تفعيل الحساب» (`:139-143`). Lifecycle: invite (hash+expiry+`status='invited'`, `external.service.ts:543-561`; staff `users.admin.service.ts:350-386`) → resend mints fresh token (`phase1.ts:182-190`) → accept moves to `active` (`users.admin.service.ts:519-522`) → ordinary Login.
- Doc conflicts: `external.service.ts:126` and `phase1.ts:126` still comment `expiresAt` as `external_user_link.invitation_expires_at`, but 0107 moved those to `user_account` (`0107:54-67`); `0107:36-37` + PD-37 promise a phase-6 `invitation_token` table, but no such migration exists (`glob api/db/migrations/*invitation*` → only 0107).
- Open/unclear: the page sends no session, so a user must still complete Login afterward (by design, `:22-25`); no client-visible rate limit (phase-1 spec calls for one on `/accept-invitation`, server-side).

### 2.1 Non-registry user-facing routes/pages/modals that act as screens
- **Department drawer (A-2)** — item editor + close modal, effectively a sub-screen (`A02Sites.tsx:817-1003`).
- **A-6 tabs (9)** — each lookup kind is its own editable surface within one screen (`A06Lookups.tsx:74-120`).
- **A-8 annual overview + impact modal + per-contract recognition matrix** (`A08Holidays.tsx:838-908,977-993,136-144`).
- **A-10 rule-editor sub-components** `rule-editor/{ConditionBuilder,ParamsForm,paramSchema,targeting,vocab}` — the three-layer builder split across files with no separate route.
- **A-13 tabs + `GrantsEditor` drawer + `InvitationLinkModal`** (`A13Users.tsx:99-103`; `A13/GrantsEditor.tsx`; `InvitationLinkModal.tsx`).
- **A-18 tabs (`A18/Delegations.tsx`) + invite/offboard modals** (`A18ExternalUsers.tsx:460-522`; `A18/Delegations.tsx:375-455`).
- **`ScreenGate` LockedScreen** — the URL-accessible locked card («هذه الشاشة خارج صلاحياتك الحالية» / «مقفل», `ScreenGate.tsx:34-49`).
- **Shell (not screens):** Sidebar (`Sidebar.tsx`), TopBar (`TopBar.tsx`), StatusBar (`StatusBar.tsx`).
- **Help surface:** TopBar menu «مساعدة → دليل الشاشات» (`TopBar.tsx:32`).

---
## 3. Entity dependency chains in this domain

Scope legend: **G**=global, **LE**=per legal entity, **C**=per client, **CC**=per commercial contract, **S**=per site, **D**=per department, **E**=per employee, **M**=per month. **Req**=required configuration, **Opt**=optional.

1. **legal_entity → client (LE, Req).** `client.legal_entity_id NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id)` (`0101_org.sql:33`). `client.code` UNIQUE across entities and archived rows (`:34`; `client.service.ts:17-29`).
2. **client → commercial_contract / site / work_package (C, Req).** `commercial_contract.client_id NOT NULL REFERENCES client(id)` (`0101_org.sql:54`); `site.client_id NOT NULL REFERENCES client(id)` (`:108`); `work_package.client_id NOT NULL REFERENCES client(id)` (`:174`).
3. **commercial_contract self-versioning (C × code × period).** `supersedes_commercial_contract_id REFERENCES commercial_contract(id)` (`0101_org.sql:65`); EXCLUDE `commercial_contract_no_overlap` on `(client_id, code, daterange(valid_from, valid_to, '[)'))` (`:79-83`); range CHECK (`:74`).
4. **commercial_contract ↔ price_list mutual (CC).** `commercial_contract.price_list_id` FK added after `price_list` (`0102:203-205`); `price_list.commercial_contract_id NOT NULL REFERENCES commercial_contract(id)` (`0102:163`). A chain's lists are spread across its version rows (`org.ts:746-753`).
5. **price_list → price_list_item (per list × billing title × grade × hour class).** `price_list_item.price_list_id NOT NULL REFERENCES price_list(id)` (`0102:184`); `billing_title_id REFERENCES job_title(id)` (`:185`); `grade_id REFERENCES grade(id)` (`:186`); `hour_class` CHECK closed to six classes (`:187-189`); live unique index on `(price_list_id, billing_title_id, grade_id, hour_class) WHERE archived_at IS NULL` (`0108:49-51`); surrogate `id` + `archived_at` added by 0108. **Req**: at least one billing title to add rows (`A04PriceLists.tsx:159`).
6. **job_title → grade → job_title_grade_rate (per title+grade+period).** `grade.job_title_id REFERENCES job_title(id)` (`0102:118`); `job_title_grade_rate` EXCLUDE on `(job_title_id, grade_id, daterange)[)` (`0102:145-149`); `CHECK (valid_to IS NULL OR valid_from < valid_to)` (`:142`). A new rate closes the predecessor (`default-rate.service.ts:95`). **Defaults never feed the money path** (`0102:151-157`; `job-title.controller.ts:34-39`).
7. **job_title/grade → live employment_contract headcount (E → title/grade, G aggregate).** `headcount` computed from `employment_contract` where `status='active'` (`job-title.service.ts:50-57`); never stored.
8. **site → department and site_profile (S, Req).** `department.site_id NOT NULL REFERENCES site(id)` (`0101_org.sql:138`); `site.profile_id REFERENCES site_profile(id)` (`:116`); `department_no_overlap` EXCLUDE on `(site_id, code, daterange(opened_on, closed_on, '[)'))` (`:152-156`); range CHECK (`:149`).
9. **department → price_list override (D, Opt).** `department.price_list_override_id` FK to `price_list(id)` (`0102:207-209`).
10. **work_package ↔ client/contract (C, sometimes CC, Opt).** `work_package.commercial_contract_id REFERENCES commercial_contract(id)` nullable (`0101_org.sql:175`); range CHECK (`:185`); no EXCLUDE — several concurrent packages allowed (`work-package.service.ts:16-21`).
11. **employment_contract → site/department/work_package (E).** `employment_contract.site_id NOT NULL REFERENCES site(id)`, `department_id REFERENCES department(id)`, `work_package_id REFERENCES work_package(id)` (`0103_identity.sql:147-149`); A-2's `headcount` = live contracts for the department as-of the list date (`department.service.ts:34-37`).
12. **billing_line → work_package / price_list_item (phase 7 consumers of A-3/A-4).** `billing_line.work_package_id REFERENCES work_package(id)` (`0703:70`); `billing_line.price_list_item_id REFERENCES price_list_item(id)` (`0703:103`) with a CHECK (`:161`) and index on `(commercial_contract_id, price_list_item_id, period_of_work)` (`:217`).
13. **commercial_contract 0701 billing parameters (CC, defaults).** `bills_rest_pay`, `billing_class_multipliers` (JSONB decimal strings), `cost_basis`, `tax_rate`, `currency`, `billing_invoice_basis`, `billing_terms_unconfirmed` (`0701:24-63`), NOT NULL with defaults; `billing_terms_unconfirmed` is the house "unconfirmed" idiom (`:85-88`).
14. **IAM: user_account → user_role → role → role_permission; user_account → data_scope; role → field_visibility (G/LE).** `user_account.legal_entity_id ... REFERENCES legal_entity(id)` (`0005_iam.sql:23`); `realm CHECK ('staff','external')` (`:24`); `status CHECK ('invited','active','suspended','deactivated')` (`:31`); `UNIQUE (realm, login)` (`:42`); `user_account_deactivation_is_reasoned` CHECK (`:50-51`); `role(code UNIQUE, realm)` (`:78-83`); `permission(code UNIQUE, module/entity/action CHECK)` (`:94-103`); `role_permission` PK (`:110-113`); `user_role` dated `[valid_from, valid_to)` + EXCLUDE no-overlap (`:117-133`); `data_scope(scope_kind ∈ legal_entity|client|site|department|work_package)` dated + EXCLUDE (`:140-158`); `field_visibility(role_id, entity, field, visibility ∈ visible|masked|hidden)` PK (`:160-168`). `data_scope` "applied as a MANDATORY predicate on every operations and money query" (`:160-163`).
15. **IAM phase-1 additions.** `user_account.person_id`/`client_id` FKs (`0105:28-32`); `external_user_link(user_account_id → user_account, → client)` (`0105:53-55`); reverify cadence copied from `commercial_contract.external_reverify_days` (`0105:43-50`); `delegation_not_to_self CHECK (from_user_id <> to_user_id)` (`0105:108`); delegation validity inclusive `[from_date, to_date]` (`0105:109`). Withdrawal is a timestamp, never a date shorten (`0110:19-29`).
16. **Invitations (account-scoped, not a table).** `user_account.invitation_*` hash + 72h expiry (`0107:54-67`); action CHECK includes `suspend` (`0107:42-46`). `0604:2-4` records no `invitation_token` table exists.
17. **Delegation realm/station (G).** `delegation.station_id FK → approval_station` (`0601:299-300`); realm-crossing trigger `delegation_check_same_realm` (`0603:35-52`); overlap rejected per delegator/station for live rows (`0603:18-23`).
18. **Rules: rule_set self-FKs → rule → rule_template; reports hang off the set (LE/system).** `rule_set.forked_from_id`/`superseded_by` (`0006:57-58`); `status CHECK ('draft','dry_run_ready','active','superseded','retired')` (`:52`); one-active-system unique index (`:77`); `rule.rule_set_id REFERENCES rule_set(id) ON DELETE RESTRICT` (`:94`); `rule.template_id REFERENCES rule_template(id)` (`:108`); `scope_level CHECK 0..7` (`:107`); `dry_run_report_id`/`completeness_report_id` FKs (`:290-294`).
19. **Site profile = a rule_set (LE/S).** `site_profile.rule_set_id` FK; `kind='site_profile'` (`0006:216-225`); `site.profile_id` points back (`site-profile.apply.ts:239-246`).
20. **Tag → tag_membership (LE, dated).** `tag.applies_to <@ ARRAY['person','contract','record','department']` (`0006:177-179`); `tag_membership(tag_id FK, dated)` with EXCLUDE no-overlap (`:187-205`).
21. **reason_code (LE, closed vocabulary per domain).** `domain`+`code UNIQUE`, `created_at`, `retired_at`; no `domain` CHECK (`0004:22-34`).
22. **Holiday calendar → holiday → pattern_day / recognition (LE/S/CC).** `holiday.calendar_id → holiday_calendar(id)`, `UNIQUE (calendar_id, date)`, `holiday_block_shape` (`0200:596-612`); `holiday_calendar_one_per_year UNIQUE(legal_entity_id, year)` (`:593`); create/archive flips `pattern_day.day_kind` work/public_holiday (`holiday.service.ts:192,317`; `0200:274`); `client_holiday_recognition` PK `(commercial_contract_id, holiday_id)` = **per contract** (`0200:617-626`); confirmation per block with `CHECK ((confirmed_at IS NULL)=(confirmed_by IS NULL))`, `confirmed_by → user_account` (`0610:37-44`); calendar `confirmation_status` derived, never stored (`holiday.service.ts:464-478`).
23. **leave_type → tiers + accrual window → leave_balance / leave_request (LE/E).** `leave_tier.leave_type_id` + `UNIQUE(leave_type_id, sequence)` (`0506:51-66`); `leave_accrual_window.leave_type_id` PK (`:77-83`); `leave_balance.leave_type_id` and `leave_request.leave_type_id` FKs (`:95,126`); contiguity asserted per `condition_kind` (`:68-72`; `A07LeaveTypes.tsx:577-582`); balance arithmetic CHECK `available = opening_days + accrued - taken + adjusted` (`:111-113`).
24. **Devices (G/S).** `punch_event.device_serial → device(serial)` (`0304:84-86`); `person_identifier.scope_device_serial → device(serial)` (`:76-78`); `import_batch.device_id → device(id)` (`:80-82`); a punch gets its site only via `device.site_id` (`:37`; `0300:121-124`); retirement never deletes — `device_retired_after_enrolled` CHECK (`:59-60`), no DELETE grant (`:224-225`).
25. **Travel matrix (G, cross-site).** `travel_time_matrix_ordered_pair CHECK (site_a_id < site_b_id)` (PD-114, `0304:195`); helper `travel_minimum_minutes`, NULL = not evaluated never zero (`:208-217`).
26. **OT authorisation (S/D/employee).** `hours_ceiling` CHECK (`0303:101-102`); `document_key NOT NULL` FK to `stored_object` (`:61`); `legal_entity.ot_authorization_gate_from` gate date (`:27-34`); revocation columns travel together (`:81-90`); app UPDATE limited to status/revoked_*/consumed_seconds (`:141-146`); REVOKE DELETE/TRUNCATE (`:136`).
27. **Approval chain → station (LE × scope).** `approval_chain` dated no-overlap on `(legal_entity_id, scope_kind, scope_ref, daterange)` (`0601:44,49-55`); `approval_station.chain_id REFERENCES approval_chain(id)`, `role_id REFERENCES role(id)`, `escalates_to_role_id REFERENCES role(id)`, `UNIQUE(chain_id, sequence)` (`:79-100`); `approval_station_client_rep_no_hold` (`:98-99`), `dual_xor_rotating` (`:102`), `gates <@ ARRAY['payroll','invoice']` (`:103`); `turnaround_sla_hours > 0` nullable (`:85-86`).
28. **Close policy (LE/D, dated).** `close_policy_proposer_ne_approver CHECK` (`0605:30`); no-overlap per (entity, coalesce(department,'')) (`0605:36-40`).
29. **Accounting period (D × month).** `UNIQUE (department_id, year_month)` (`0502:55-56`); `accounting_period_segregation CHECK` (`:53`); `closed` requires both approver+timestamp (`:57-59`); reopen names a reason code (`:45`, comment `:69-73`).
30. **Notification (per recipient, partitioned monthly).** `recipient_user_id TEXT NOT NULL REFERENCES user_account(id)` (`0606:27-28`); `kind CHECK` (14 → +`contract_expired` `0609` → +`classification_missing` `0613`); dedupe side table `notification_dedupe` key = kind+entity+recipient+day (`0606:12-16,52-56`); only `read_at` updatable, no DELETE (`:60-70`).

**Required-vs-optional summary:** A-1 client and contract are the mandatory root for billing; A-2 site requires a client and a site is required for a department; A-3's contract link is optional; A-4 requires a contract and a billing title; A-5 title/grade required for a price-list cell; A-7 leave types are required before leave requests/balances; A-8 calendar required before a holiday; A-9 needs a fork before editing rules; A-13 needs an account before grants; A-14 station requires a chain and a role; A-15 device requires a site; A-17 authorisation requires a reason code and a staff requester account; A-18 rep invite requires a client; a delegation requires a recipient and a scope.

---

## 4. Workflows in this domain

For each: trigger; prerequisites; screens in order; key actions; output; approvals / segregation of duties (who may NOT do the next step — cited); downstream consumers; exceptional branches; how the user verifies success.

### 4.1 Organisation setup (client → contract → site → department → price list → work package)
- **Trigger:** a new client relationship.
- **Prerequisites:** `legal_entity` (default `default_legal_entity_id()`).
- **Screens in order:** A-1 (client + first contract) → A-2 (sites, departments; optionally apply a site profile A-11) → A-4 (price list for the contract) → A-3 (work packages/POs) → A-5 (job titles/grades/rates as the substrate) / A-6 (lookups).
- **Key actions:** A-1 «عميل جديد»/«إنشاء عقد»/«إصدار جديد للعقد»; A-2 «موقع جديد»/«قسم جديد»/«تغيير البروفايل» (reason) / «إغلاق القسم» (reason); A-4 «قائمة جديدة»/«مراجعة التغييرات»→«تأكيد الحفظ»/«اعتماد القائمة»/clone; A-3 «حزمة عمل جديدة»/«تحديث الحالة».
- **Output:** effective-dated `commercial_contract`, `site`, `department`, `price_list`/`price_list_item`, `work_package`.
- **Approvals / SoD:** none at setup; writes are permission-bounded to `super_admin`/`project_manager` (A-1/A-3/A-4) and `site_manager` for departments (A-2). A-2's profile apply and department close are **reason-sensitivity** acts (422 without reason; `site-profile.apply.ts:165-168`; `department.service.ts:210-218`).
- **Downstream consumers:** roster/attendance key on site+department (`0101_org.sql:160-165`); billing keys on contract + price_list_item (B-1, `0703`); E-3 contracts; A-8 holiday recognition keyed on contract.
- **Exceptional branches:** a write that takes a contract out of "live today" runs the external-user expiry cascade in-transaction (`commercial-contract.service.ts:61-64,156,251`); an all-unchanged successor is refused (`A01Clients.tsx:584-588`); a second department close is 409 `DatedRowStarted`.
- **Verify success:** the version timeline on A-1 and the status labels (contract «مقفل» when started, `billing_terms_unconfirmed`); price-list «سارية» after activation; `GET` reload reflects the new rows.

### 4.2 Rule-engine lifecycle (fork → edit → completeness → dry-run → activate)
- **Trigger:** a rule/rate/config change that must affect future calculations.
- **Prerequisites:** an existing rule set (system set is active; `rule_set_one_active_system`).
- **Screens in order:** A-9 fork → A-10 edit layers → A-12 completeness (errors must be zero, warnings acknowledged by the activator) → A-9 dry-run → A-9 activate.
- **Key actions:** «تفريع» (`POST /rule-sets/{id}/fork`); rule create/update/archive; «تشغيل فحص الاكتمال» + «إقرار صريح»; «تشغيل جاف»; «تفعيل» (reason required).
- **Output:** a versioned `rule_set` transition `draft → dry_run_ready → active`, superseding the prior active set.
- **Approvals / SoD:** **authoring ≠ activation.** Authoring (`rules.rule_set.fork|retire|rebase`, `rules.rule.create|update|archive`, `rules.site_profile.apply`, `rules.site_profile.clone|update`) held by `hr`/`payroll_accountant` (`matrix.ts:646-692`); activation (`rules.rule_set.activate`) + acknowledgement (`rules.completeness_report.acknowledge`) held by `super_admin`/`project_manager` (`:653-658,704-709`); the two sets are disjoint (`RULE_AUTHORING_PERMISSIONS` `matrix.ts:2606-2616`, `RULE_ACTIVATION_PERMISSIONS` `:2618-2621`). Runtime guardrail **`AuthorActivatorSame` (409)** stops the same person activating their own set when another staff account exists (`activation.service.ts:436-453`). `rules.rule_set.activate` is SENSITIVE (reason required, `matrix.ts:496-498`; `activation.service.ts:490-500`). `super_admin` is deliberately denied authoring (`matrix.ts:607-615`).
- **Downstream consumers:** rule parameters drive attendance classification/payroll/OT gating (`activation.service.ts:584-606`); A-19's queue-kind rules ride this path.
- **Exceptional branches:** dry run may be partial/`not_previewable` (`0728:23-29`); activation backdated to a closed/proposed month refused (`A09RuleSets.tsx:1065-1071`); a stale draft requires rebase first (`:721-731`).
- **Verify success:** A-9 status «نشط»; diff tabs; A-12 report `blocked=false`.

### 4.3 IAM provisioning (invite → accept → grant → first login)
- **Trigger:** a new staff or external user.
- **Prerequisites:** a session with `iam.users.invite`/`iam.external.invite` (staff) or `portals.external_admin.invite` (external); for ESS, a person id.
- **Screens in order:** A-13 «دعوة مستخدم» (staff) or A-18 «دعوة ممثل جديد» (external, client-bound) → `InvitationLinkModal` shows the one-time link → recipient opens `/accept-invitation` → Login.
- **Key actions:** invite, copy link, accept (set 12-char password), then A-13 grant role + set scope (both SENSITIVE, reason required).
- **Output:** `user_account(status invited→active)` + `user_role`/`data_scope` rows.
- **Approvals / SoD:** a user may not widen their own reach — `SelfGrant` 409 when `userAccountId === actor.userAccountId` (`users.admin.service.ts:641,726`); the UI also locks the self row («مقفل — حسابك», `A13Users.tsx:428,441`). `iam.users.grant_role`/`iam.users.set_scope`/`iam.role.set_field_visibility` are SENSITIVE, held by `super_admin` only (`matrix.ts:507-509,1369-1388`).
- **Downstream consumers:** `/auth/me` returns `roles`, `permissions`, `scopes`, `field_visibility` that drive Sidebar/ScreenGate and the API's `project()` masking.
- **Exceptional branches:** resend mints a fresh token invalidating the old (`phase1.ts:182-190`); deactivate/reactivate requires a reason; an offboarded account cannot be reactivated (`users.admin.service.ts:585-588`).
- **Verify success:** A-13 account status «نشط»; the invitee can log in; the sidebar shows the granted screens.

### 4.4 External representative lifecycle (invite → reverify → offboard)
- **Trigger:** a client needs delegated access.
- **Prerequisites:** a session with `iam.external.invite` and a client.
- **Screens in order:** A-18 «دعوة ممثل جديد» → accept → periodic «إعادة التحقق» → «إنهاء الخدمة».
- **Key actions:** invite (role hard-wired `external_client_rep`, scope `client`), reverify (no reason), offboard (reason required, SENSITIVE).
- **Output:** `user_account` external realm; `external_user_link`; re-verify clock `reverify_due_at`.
- **Approvals / SoD:** re-verify refuses self (`external.service.ts:700-708`); offboard is terminal; offboarding closes all delegations either direction and all `data_scope` (`:828-851`).
- **Downstream consumers:** C-1/C-2 client approval; N-1 notifications.
- **Exceptional branches:** "silence deactivates" — a lapsed re-verify suspends with reason «انتهاء مدة إعادة التحقق» (`external.service.ts:59`); reverifying a contract-expiry-suspended rep revives only if a live contract exists (`:729-759`).
- **Verify success:** A-18 re-verify countdown buckets; status «نشط»/«موقوف»/«أُنهي».

### 4.5 Delegation (cover for an approver's absence)
- **Trigger:** an approver is absent.
- **Prerequisites:** a recipient, a scope within the delegator's own scopes, dates.
- **Screens:** A-18 التفويضات «تفويض جديد» → «إنهاء مبكر».
- **Key actions:** create (reason required), early-end (reason required).
- **Output:** dated `delegation` row.
- **Approvals / SoD:** `delegation_not_to_self` (`0105:108`); a delegation never crosses the staff/external realm (`0603:35-52`); a live delegation from the holder **taints** the approval even when the actor holds the station independently (`approval.service.ts:333-346`); the actor's own right is preferred over a delegation (`:361-367`).
- **Downstream:** the approval engine's `assertStationAuthorization` (`approval.service.ts:353-392`).
- **Exceptional branches:** delegation validity is inclusive `[from, to]` (`Delegations.tsx:249-256`); expired delegations are indistinguishable from none (`approval.service.ts:349-351`).
- **Verify success:** delegation row status active/upcoming/ended/revoked.

### 4.6 Approval chains & queue SLAs (workflow engine)
- **Trigger:** configure who approves attendance sheets / payroll close / invoices.
- **Prerequisites:** roles exist; a chain per (entity, scope) can be created via the API (no A-14 UI).
- **Screens:** A-14 (stations, client-approval toggle → fork), A-19 (turnaround + escalation, queue-kind SLAs read-only via rules).
- **Key actions:** station edit (SENSITIVE, `workflow.approval_chain.update`), «اعتماد العميل مفعّل» toggle (forks a dated successor), «تحرير الإعدادات»/«حفظ الإعدادات».
- **Output:** dated `approval_chain` + `approval_station`; `queue_sla` rules.
- **Approvals / SoD:** the approval engine's dual station requires **two DISTINCT** approvers — `sameApproverTwice` 409, keyed on `coalesce(acting_for_user_id, actor_id)` (`approval.service.ts:560-571`); batch approval is **not supported** at a dual station (`batch.service.ts:69-77`); every rejection carries a reason (`0601:199-201`).
- **Downstream:** attendance workflow (`attendance_record.status in_chain/approved`), payroll close, invoice issue, client approvals (C-1/C-2).
- **Exceptional branches:** toggling client approval forks rather than edits so in-flight subjects keep their chain (`0601:66-68`); resolution picks the most specific chain valid on the entry date (`0601:59-65`).
- **Verify success:** A-14 shows the new chain; A-19 shows turnaround.

### 4.7 Overtime authorisation (INV-21)
- **Trigger:** overtime is expected for a scope/period.
- **Prerequisites:** a reason code (A-21), a staff requester account, sites/departments, a PDF/image document.
- **Screens:** A-17 «تفويض جديد» (or T-7's retroactive link) → «إلغاء التفويض».
- **Key actions:** authorise (scope/period/ceiling + mandatory document), revoke (reason).
- **Output:** `overtime_authorization` `authorised`.
- **Approvals / SoD:** the creating session is `authorised_by`; `requested_by` must be a live staff account and **must differ** from the authoriser — 409 `SegregationOfDuties` (`overtime-authorization.controller.ts:95-104`; DB `CHECK requested_by <> authorised_by`, `0303:80`).
- **Downstream:** attendance classification/payroll OT consumption (`consumed_seconds`); T-7's `unauthorised_overtime` queue; A-12 policy report.
- **Exceptional branches:** authorisation in a closed month refused (`authorisation-support.ts:361-382`); revoke of a non-authorised row 409; the outstanding list is a deliberate phase-3 empty zero.
- **Verify success:** A-17 status «نشط»; consumed/ceiling; T-7 count drops.

### 4.8 Leave-type configuration → leave request/balance
- **Trigger:** define entitlements.
- **Prerequisites:** none.
- **Screens:** A-7 «نوع إجازة جديد» + tier ladder → P-5 (leave requests) / S-1 (employee files a request).
- **Key actions:** create type (accrual, cap, carry, documentation, rest-week, direct grant); file/decide requests (payroll lane).
- **Output:** `leave_type` + `leave_tier` + `leave_accrual_window`; `leave_balance`/`leave_request`.
- **Approvals / SoD:** none at type level; request decisions are `payroll.leave.decide` (hr, project_manager).
- **Downstream:** payslip `leave_pay` lines; E-9 opening balances.
- **Exceptional branches:** non-contiguous tier days per condition → 422 with `details.errors[]`.
- **Verify success:** A-7 shows the type with its ladder; S-1 shows the balance.

### 4.9 Holiday calendar → pattern/classification/recognition
- **Trigger:** a public holiday.
- **Prerequisites:** a holiday calendar for the year.
- **Screens:** A-8 «تقويم سنة جديدة» → «عطلة جديدة» → «تأكيد العطلة» → recognition matrix → «أرشفة».
- **Key actions:** create calendar/holiday (block), confirm/unconfirm, set per-contract recognition + `billing_treatment`, archive/unarchive.
- **Output:** `holiday` rows; `pattern_day.day_kind` flips work↔public_holiday; `client_holiday_recognition`.
- **Approvals / SoD:** none; archive/unarchive/unconfirm are **impact-gated** and refuse a settled-payroll month (`HolidayInPaidPayroll`, `holiday.service.ts:555-633,716-721`).
- **Downstream:** R-7 المطلوب, R-10 variance, B-5 billing face, P-2 payroll, classification (`holiday.service.ts:189-200,258-303`).
- **Exceptional branches:** missing recognition rows are reported, not written — DD-8 default `resolved_recognised: true` (`holiday.service.ts:442-447`).
- **Verify success:** calendar badge «مؤكد/مؤكد جزئياً/غير مؤكد»; impact tiers in the modal.

### 4.10 Device enrolment → badge mapping → retirement
- **Trigger:** a new fingerprint reader at a site.
- **Prerequisites:** a site.
- **Screens:** A-15 «إضافة جهاز» (serial↔site) → cards dialog; unknown badges routed to E-4; A-15 «إيقاف الجهاز» (reason) → T-12 health / T-5 import.
- **Key actions:** enrol (serial, model, site, location, card-attribution source, poll minutes), retire (reason).
- **Output:** `device` rows; punches resolve their site via `device.site_id`.
- **Approvals / SoD:** none; retirement not deletion (INV-10).
- **Downstream:** T-5 import batches, T-12 device health, E-4 unresolved-badge mapping, T-7 queue items.
- **Exceptional branches:** an unknown serial fails the batch at the database (`0304:88-91`).
- **Verify success:** device appears with its site; cards dialog lists the serial's badges.

### 4.11 Travel-time matrix → geographic implausibility
- **Trigger:** need to detect impossible punch sequences between sites.
- **Prerequisites:** sites with coordinates.
- **Screens:** A-20 edit cells → «حفظ التعديلات»; results surface in T-7.
- **Key actions:** set min minutes per site pair (preview then commit).
- **Output:** `travel_time_matrix` rows.
- **Approvals / SoD:** none; `0` is a legal «لا حدّ» distinct from empty «not evaluated».
- **Downstream:** server geographic check (`0304:198-217`); T-7 `geographic_implausibility`.
- **Verify success:** coverage KPIs (`pairs_not_evaluated` → 0, `sites_without_geo` → 0).

### 4.12 Notification flow (generate → deliver → read)
- **Trigger:** any producer event (assignment, escalation, rejection, close-state change, device-silent, invitation, reverification, delegation, client-approval-pending, batch-completed, close-target, contract-expired, classification-missing).
- **Prerequisites:** a recipient account.
- **Screens:** N-1; badge in StatusBar/TopBar.
- **Key actions:** filter by kind/read, mark one/all read.
- **Output:** `notification` rows + dedupe side rows + post-commit SSE push.
- **Approvals / SoD:** none; recipient is always the session's own account.
- **Verify success:** the N-1 list and unread count; the SSE badge rises.

### 4.13 Payroll close two-step (cross-domain; close policy configured in this lane)
- **Trigger:** end of month.
- **Prerequisites:** `close_policy` (proposer role ≠ approver role, `0605:30`).
- **Screens:** configured via A-9/A-10 and A-19 (queue SLAs), executed in P-11 (payroll lane).
- **Approvals / SoD:** the row-level `accounting_period_segregation` CHECK (`0502:53`) plus `approveClose` requires a **DIFFERENT actor** than the proposer (`periods.service.ts:69,182-186`), and segregation survives delegation (`:182-186`); `payroll.period.propose_close` vs `.approve_close` are matrix-split (`CLOSE_PROPOSAL_PERMISSIONS`/`CLOSE_APPROVAL_PERMISSIONS`, `matrix.ts:2633-2639`).
- **Output:** `accounting_period.status open→proposed→closed`.

### 4.14 Credit-note second approval (cross-domain)
- `credit_note_second_approver CHECK (approved_by IS NULL OR approved_by <> prepared_by)` (`0704:239`); `billing.credit_note.manage` vs `billing.credit_note.approve` are matrix-split and the CHECK still forbids one ACTOR doing both (`0704:258`; `matrix.ts:582`).

### 4.15 Override ledger (propose → approve → apply) and hold/release
- `audit.override.propose` vs `audit.override.approve|reject` are role-split (`matrix.ts:2623-2630`): `payroll_accountant`/`site_manager` propose, `super_admin`/`project_manager`/`department_head`/`hr` approve; propose and apply are themselves split for `super_admin`.
- Disbursement hold: `payment_instruction_hold_release_segregated CHECK (held_by IS NULL OR released_by IS NULL OR held_by <> released_by)` (INV-14, `0510:151`).

---

## 5. Screen relationships

### 5.1 Navigation edges (actual code)
- **Every route is generated from `SCREENS`:** `<Route path={s.path} element={<ScreenGate screen={s} />} />` (`App.tsx:12-14`), gated on `permission`/`alsoPermission` (`ScreenGate.tsx:24-31`).
- **Home is the universal navigator:** Home renders every screen and calls `nav(s.path)` (`Home.tsx:22-27,94-97`); TopBar «دليل الشاشات» → `/` (`TopBar.tsx:32`); catch-all `*` → `/` (`App.tsx:15`).
- **Sidebar** filters `navTree()` by `me.permissions` (`Sidebar.tsx:34-50,56`).
- **A-19 --navigates to--> A-9/A-10** `Link to="/admin/rule-sets"` (A-19 Queue SLAs) (`A19QueueSlas.tsx:224-226`).
- **T-7 --navigates to--> A-17** `Link to="/admin/ot-authorisations"` «منح تفويض بأثر رجعي — A-17» (`app/src/pages/attendance/queue-payloads/UnauthorisedOvertime.tsx:157-164`).
- **A-17 --navigates to--> A-21** `Link to="/admin/reason-codes"` when the reason catalogue is empty (`A17OtAuthorisations.tsx:738-740`).
- **A-12 --navigates to--> A-10** server-built `fix_link` rendered as `<a>` «افتح المحرّر» (`A12Completeness.tsx:109-120,258`; `messages.ts:15-21`).
- **B-5 --navigates to--> A-10** billing classification source link (`B05BillingSheet.tsx:84`).
- **AcceptInvitation --navigates to--> Home/Login** `navigate('/', { replace: true })` (`AcceptInvitation.tsx:62`).
- **TopBar bell --navigates to--> N-1** `nav('/portal/notifications')` (`TopBar.tsx:102-104`).
- **No other `navigate()`/`Link` targets any A-1…A-11, A-13…A-16, A-18, A-20, S-1/N-1 path** (repo-wide grep finds only registry rows and the edges above).

### 5.2 Data-flow edges (creates data consumed by)
- `A-1 client/contract --creates data consumed by--> A-2, A-3, A-4, A-8, A-14, E-3, B-*` (FKs §3.2-3.4, recognition §3.22).
- `A-2 site/department --creates data consumed by--> R-3/R-5, T-1/T-2, A-15 (device site), A-20 (travel pair), E-*` (`0101_org.sql:138,160-165`; `0304:37`).
- `A-4 price_list_item --creates data consumed by--> B-1 billing_line` (`0703:103,161`).
- `A-3 work_package --creates data consumed by--> B-1 billing_line` (`0703:70`).
- `A-5 title/grade --creates data consumed by--> A-4 price-list cells, E-3 contracts, E-8 mobilization` (`0102:185-186`; `E08Mobilization.tsx:62`).
- `A-6 lookups --creates data consumed by--> E-2 (nationality/bank/exchange-house), P-7 (settlement categories), P-8 (ss reasons), P-6 (advance reasons), A-3/A-4 (non-labor kinds)` (`E02EmployeeFile.tsx:704,860,932`).
- `A-7 leave_type --creates data consumed by--> P-5 leave requests/balances, P-4 payslip, E-9` (`0506:95,126`).
- `A-8 holidays --creates data consumed by--> R-7 المطلوب, R-10 variance, B-5 billing face, P-2 payroll, classification` (`holiday.service.ts:189-200,258-303`).
- `A-9 rule_set active --creates data consumed by--> attendance classification, payroll, A-19 queue kinds` (`activation.service.ts:584-606`).
- `A-10 rules --creates data consumed by--> A-9 dry-run/activation`.
- `A-11 site_profile --creates data consumed by--> A-2 site.profile_id and a new draft rule_set` (`site-profile.apply.ts:239-246`).
- `A-12 completeness_report --consumed by--> A-9 activation gate` (`activation.service.ts:377-401`).
- `A-13 user/role/scope --creates data consumed by--> the whole authz surface, Sidebar/ScreenGate, `project()` masking` (`0005_iam.sql:117-168`).
- `A-14 approval_chain/station --creates data consumed by--> the approval engine, P-1/P-11 close, C-1/C-2 client station` (`0601`).
- `A-15 device --creates data consumed by--> T-5 imports, T-12 health, E-4 badge mapping, T-7 queue` (`0304:76-86`).
- `A-16 tag --creates data consumed by--> A-10 targeting` (`A10RuleEditor.tsx:136-138`).
- `A-17 OT authorisation --creates data consumed by--> attendance classification, payroll OT, T-7, A-12` (`0303`; `overtime-authorization.service.ts:146-155`).
- `A-18 external user/delegation --creates data consumed by--> C-1/C-2, the approval engine's station authorization` (`external.service.ts`; `approval.service.ts:353-392`).
- `A-20 travel matrix --creates data consumed by--> T-7 geographic implausibility` (`0304:198-217`).
- `A-21 reason codes --creates data consumed by--> A-17 OT reasons, T-* adjustments, P-* payroll, E-5 merge, P-11 reopen, B-6 credit notes` (`A21ReasonCodes.tsx:56-67`).
- `S-1 leave/advance request --creates data consumed by--> P-5/P-6 queues and N-1 notifications to hr/payroll` (`employee-portal.service.ts:122-153`).

### 5.3 Alternative / exception / review edges
- `A-2 --alternative of--> A-11` for site configuration: a site can be created blank or have a profile applied.
- `A-6 --alternative of--> A-21` for reason data: `ss`/`advance` reasons live in A-6, all other domains in A-21 (PD-571).
- `A-9 --reviews output of--> A-9` itself (diff against the previous version) and `A-12 --reviews output of--> A-10` (completeness findings).
- `ScreenGate LockedScreen --alternative of--> any screen` for a user lacking the permission (URL access shows the locked card, `ScreenGate.tsx:28-31`).
- `E-4 --exception handling for--> A-15` unresolved badges: A-15 shows the queue but defers the mapping to E-4 (`A15Devices.tsx:376-380`).
- `T-7 --exception handling for--> A-17/A-20/core ops`: unauthorised overtime, geographic implausibility, midnight/PH choice.

---
## 6. Navigation gaps / dead ends (document only — no fixes)

1. **Almost every admin screen has no in-app inbound link except the sidebar and Home.** Repo-wide grep for `/admin/clients`, `/admin/sites`, `/admin/work-packages`, `/admin/price-lists`, `/admin/job-titles`, `/admin/lookups`, `/admin/leave-types`, `/admin/holidays`, `/admin/site-profiles`, `/admin/completeness`, `/admin/tags`, `/admin/devices`, `/admin/travel-matrix`, `/admin/approval-chains`, `/admin/external-users`, `/admin/queue-slas`, `/admin/users` finds only the registry row (and none in-page). The workspace relationships documented above are conveyed only by prose callouts, not links.
2. **A-1/A-2/A-4 cross-references are text, not navigation.** A-1 points to price lists (`A01Clients.tsx:237`), A-8 (`:841`) and B-2 (`:255`); A-2 points to A-4 (`:604`) and A-11 (`:733`); A-4's activation modal points back to A-1/A-2 (`:801-803`). All are labels.
3. **A-12 is a sidebar-only dead end reachable by no link**, despite its own code comment describing an A-9 `?set=` hand-off (`A12Completeness.tsx:124-127`) that does not exist in A-9; conversely A-9 does not link to A-12 even though activation depends on A-12's report.
4. **A-11's clone/apply success callouts point to A-10/A-9 by name only** (`A11SiteProfiles.tsx:215-224`) — the user must leave and find the screen manually.
5. **A-9, A-11, A-16 have no outbound navigation at all** (no `Link`/`useNavigate`; they end at modals).
6. **A-15's unresolved-badge «إسناد» does not open E-4**; it flashes «يُستكمل إسناد البطاقة من شاشة E-4 «البطاقات المجهولة»» (`A15Devices.tsx:376-380`). The related entity (the card) is not openable directly.
7. **A-17's retroactive path is one-way from T-7** (`UnauthorisedOvertime.tsx:157-164`); A-17 has no link back to the queue.
8. **A-19's queue-kind table is locked and defers to A-9/A-10 by link**, but the station table edits in-place (`A19QueueSlas.tsx:224-228,250`) — two different configuration models for two tables on one screen.
9. **A-3's «تحديث الحالة» is not permission-gated**, so read-only holders see an enabled action that 403s (same pattern on A-4's create/activate/clone, A-11's clone/apply, A-16's create/membership, A-18's delegation create).
10. **Sidebar grouping hides relationships:** A-15/A-17/A-20 sit under «الأجهزة والدوام» but A-17's counterpart queue is T-7 under the attendance module; A-8 sits under «المرجعيات» though it gates R-7/P-2; A-21 sits under «المرجعيات» but is the OT-reason editor A-17 depends on.
11. **Home lists all 85 screens to every signed-in user regardless of permission** (`Home.tsx:22-27`), so the catalogue exposes screens the sidebar hides; clicking yields the locked card.
12. **A-13/A-18 tabs are separate operational surfaces under one sidebar entry** (grants editor, delegations) with no URL state, so a tab cannot be linked.
13. **Stale count chrome:** Home «81/81», TopBar «81 شاشة», StatusBar demo banner (`Home.tsx:36,79`; `TopBar.tsx:32`; `StatusBar.tsx:69-71`).
14. **N-1's TopBar bell badge is a hardcoded «7»** (`TopBar.tsx:104`) while StatusBar shows the live count — two different truths on the same chrome.

---

## 7. Doc-vs-code conflicts

| # | Topic | Doc citation | Code citation | Resolution |
|---|---|---|---|---|
| 1 | Screen count | `docs/screens.md:5,18`=82; `Home.tsx:36,79`/`TopBar.tsx:32`=81; `app/AGENTS.md:3`=82 | registry = 85 `component: p(` rows; `docs/screens.md` lacks A-21, B-7, T-15 | code wins: 85 |
| 2 | A-1 invoice template | `docs/PRD.md:306,2090`; `docs/screens.md:41` list it as content | `A01Clients.tsx:204-207,253-259` renders `ReadOnly` «— غير مسند · قوالب الفواتير تُبنى في مرحلة الفوترة»; no entity | doc describes planned, code read-only |
| 3 | A-1 holiday recognition | `docs/PRD.md:307,2090`; `docs/screens.md:41` | `A01Clients.tsx:829-843`; `0101_org.sql:96-98` | read-only pending phase 2 |
| 4 | A-1 writes 0701 params | `0701:9-14` | `A01Clients.tsx:855-910` read-only; PUT omits columns (`commercial-contract.service.ts:123-143`) | code: only defaults/successor carry them |
| 5 | A-2 title | `docs/screens.md:42` \"Sites & departments\"; `docs/screens-ar.md:42` «...المؤرَّخة» | `screens.ts:69` «المواقع والأقسام» | code title |
| 6 | A-2 price override | `docs/screens.md:42`; `docs/PRD.md:312` \"price override\" | `A02Sites.tsx:939-960` price-LIST pointer, FR-BIL-9 (`:303-306`) | code: pointer, not typed rate |
| 7 | A-3 key content | `docs/screens.md:43`; `docs/PRD.md:2092` (no status/budget) | `A03WorkPackages.tsx:303-317,621-628`; `0101_org.sql:180-182` | code adds status+budget |
| 8 | A-4 price-list name | `docs/PRD.md:316` sketch has no name | `0715:2-14` NOT NULL `name_ar`; `A04PriceLists.tsx:752-754` | code requires the name |
| 9 | A-6 scope | `docs/screens.md:46` lists departments + reason codes among tabs | `A06Lookups.tsx:50-59` removed both, added exchange-houses + 2 reason vocabularies; JSDoc says «Seven tables» vs 9 tabs | code |
| 10 | A-7 permission gate | `screens.ts:12-15` says a read screen gates on the read code | `screens.ts:74` gates on write code `payroll.leave.manage_types` | code contradicts its own rule |
| 11 | A-7 `GET /leave-types/{id}` | `app/src/api/leave.ts:42-48` says not landed | `payroll-leave.controller.ts:85-90` serves it | stale comment |
| 12 | A-8 content | `docs/screens.md:48`/`screens.ts:75` omit block confirmation; say «لكل عميل» | `0610` adds confirmation; key is `commercial_contract_id` (`A08Holidays.tsx:44-47`) | code |
| 13 | A-9 → A-12 hand-off | `A12Completeness.tsx:124-127` claims `?set=` from A-9 | no link in A-9 | stale comment |
| 14 | A-11 \"four profiles\" | `screens.md:51`/`screens.ts:78` | paginated data-driven; \"four\" only KPI text (`A11SiteProfiles.tsx:228,248-289`) | code |
| 15 | `rules.site_profile.update` | matrix `matrix.ts:752-757` (permission exists) | no route (`site-profile.controller.ts:20-22`) | permission declared, unwired |
| 16 | `tags.tag.update` | matrix `matrix.ts:783-788` | no route/UI (`tag.controller.ts`) | permission declared, unwired |
| 17 | A-12 \"blocks close\" | `screens.ts:79` «حاجب للإقفال» | `A12Completeness.tsx:325` «بنود حاجبة للتفعيل»; gate in activation (`activation.service.ts:377-401`) | code: blocks activation |
| 18 | A-16 \"current membership\" | `screens.ts:83` «العضوية الحالية» | `A16Tags.tsx:196-197,242-244` dated/as-of | code |
| 19 | A-13/A-18 `GET /roles` \"unregistered\" | `app/src/api/users.ts:45-61`; `A18ExternalUsers.tsx:91-103` | `users-admin.controller.ts:268-304` «P1-FIX-18»; `user.controller.ts:10-36` «P1-FIX-19» | stale comments |
| 20 | Invitation token table | `0107:36-37` + PD-37 promise a phase-6 `invitation_token` table | `0604:2-4`; only 0107 exists; invitations on `user_account` | code follows 0604 |
| 21 | `external_user_link` invitation comments | `external.service.ts:126`; `phase1.ts:126` | `0107:54-67` moved columns to `user_account` | stale comments |
| 22 | A-15 content | `docs/screens.md:55` registry+serial+attribution | code adds retirement + unresolved queue (`A15Devices.tsx`) | code richer |
| 23 | A-17 \"authoriser\" | `docs/screens.md:57`/`screens.ts:84` list «المفوِّض» as authored | `A17OtAuthorisations.tsx:55-59,713-728` authoriser = session, form picks «مقدِّم الطلب» | code |
| 24 | `requested_by` meaning | `packages/contracts/src/attendance/authorisation.ts:150` «the man the hours are FOR» | `A17OtAuthorisations.tsx:116-123` R2-006 staff-requester semantics | stale comment |
| 25 | A-19 queue-sla projection | `app/src/api/workflow.ts:59-65` says schema lacks `role_id`/`allows_dual`/`rotating`, falls back to `useChains()` | `packages/contracts/src/workflow/chain.ts:214-225` has them; `A19QueueSlas.tsx:16-21,86-96` imports neither | stale comment |
| 26 | A-6 JSDoc | `A06Lookups.tsx:27` «Seven tables, seven URL segments» | `DOMAINS` 9 tabs; `LOOKUP_KINDS` 9 segments (`packages/contracts/src/lookups.ts:310-320`) | stale comment |
| 27 | S-1 title | `docs/screens-ar.md:159` «بوابة الموظف الذاتية» | `screens.ts:167` «بوابة الموظف» | code |
| 28 | Demo chrome | — | `Home.tsx:36,80`, `StatusBar.tsx:69-71`, `TopBar.tsx:94,99,104` still say demo/static | code != product state |
| 29 | A-10 grade source | `app/AGENTS.md` says a wired screen deletes its fake-data fallback | `ConditionBuilder.tsx:7,64` still reads `GRADES` from `@tajwal/seed-data` (justified in-file) | code exception |

---

## 8. Open questions (things the code does not settle)

1. **A-2 `org.site.update` has a route but no screen action, and `archived_at` has no writer.** Is site editing/archiving intentionally deferred, or an unwired gap?
2. **`iam.session.revoke` is in the permission surface and matrix but has no route or hook.** Session revocation only happens as a side effect of deactivate (`users.admin.service.ts:548`) and offboard (`external.service.ts:828`). Where does the standalone control live?
3. **`rules.site_profile.update` and `tags.tag.update` exist in the matrix with no routes** (`site-profile.controller.ts:20-22`; `tag.controller.ts`). Deliberate placeholders or missing endpoints?
4. **A-12's report is not re-fetched on mount and the A-9 `?set=` trigger has no UI** (`A12Completeness.tsx:124-127,152-160`) — can a previously-run report be revisited at all?
5. **A-14's client-approval toggle and station edits collect no reason**, though `workflow.approval_chain.update` is SENSITIVE (`matrix.ts:570`). Is the SENSITIVE reason rule enforced only server-side without a form field?
6. **A-18 delegation create is not permission-gated and `super_admin` always takes the self-service branch** because the form hard-codes `from_user_id = me` (`Delegations.tsx:184`; `delegation.service.ts:326-333`). Is an admin-on-behalf path intended?
7. **A-13's role picker offers external roles and the DB does not constrain role realm vs account realm** (service `users.admin.service.ts:633-719`); only `can()` neutralises it (`index.ts:244-247,551`). Intended?
8. **Screen entry against a write code.** A-7, A-10, A-12, A-15, A-17, A-20, A-21 use write/manage/run codes as their sidebar gate, contradicting the registry's own read-code rule (`screens.ts:12-15`). Which is the intended convention?
9. **Fan-out 403s inside an openable screen.** Several read codes do not imply the fan-out read codes (A-1/A-2 price lists for `hr`/site roles; A-3 clients for site roles; A-5 rates for site roles; A-15 health; A-17 staff list). Should screens degrade or lock?
10. **A-6 `usage_count` is structurally 0 for allowance-types/settlement-categories/non-labor-kinds** in this phase (`lookup-catalogue.service.ts:121-127`) — is the archive warning meaningful yet?
11. **A-8 archive filter is a client-side projection while paging is server-side** (`A08Holidays.tsx:288-296`) — the resulting `filteredTotalRowCount` mixes the two.
12. **A-20 always loads the full matrix** ignoring its server `site` filter (`A20TravelMatrix.tsx:68` vs `devices.ts:261-274`) — scalability for many sites?
13. **`invitation` notifications have no `link` and fire only for external invites with a sponsor** (`external.service.ts:591-605`) — an accepted invitation has no deep reference in N-1.
14. **A-10 silently drops `not` groups** (`targeting.ts:44-51`) — is negation unsupported by design?
15. **The multi-contract employee's S-1 leave request silently uses `contracts[0]`** (`employee-portal.service.ts:190-195`) — no contract chooser.
16. **`api/src/api/portal.ts` vs `employee.ts` naming collision** (client portal vs employee `/portal/me/*`) is documented in-file (`employee.ts:27-34`) but the shared `portal` prefix can mislead.
17. **Phase-3 A-17 outstanding list is a deliberate empty zero** (`overtime-authorization.service.ts:412-422`) with the detector deferred to phase 4 — the screen shows the zero as a server fact.
18. **A-21's OT domain seeds no codes**, so A-17 was unusable until an operator adds one (R2-008) — a bootstrapping dependency from a reference screen to an operational screen.

---
## 9. Personas (derived from actual roles and permission grants)

### 9.1 Method and source
- **Roles and grants:** the 12 seeded roles of `api/test/authz/matrix.ts:63-76` and the `GRID` allow/deny cells (`matrix.ts:621-2570`). The grid is exhaustive (every role × every permission), and the runtime seed imports it directly (`api/db/seed/access-control.ts:1-19,71-83`), so the extracted allow-set **is** the seeded `role_permission` set.
- **Arabic role names:** `api/db/seed/access-control.ts:26-42`.
- **Accounts:** `api/db/seed/accounts.ts:22-31` maps the customer's prototype `USERS` (`packages/seed-data/src/core.ts:208-216`) onto roles.
- **Screens a role can open:** computed by intersecting the allow-set with each registry row's `permission`/`alsoPermission` (`app/src/nav/screens.ts`). Counts below are for all 85 screens (E-2 is `hideFromNav` but still openable; S-1/N-1 included).
- Write actions = allowed codes whose action segment is not `read`/`view`.

### 9.2 Role ↔ permission inventory (grouped by module)

> Format: `role` — Arabic name — realm — total allowed / write codes — screens openable.
> Module groups list **allowed** codes only. Lifecycle phases named are the product phases P0–P8 (`docs/screens.md:175-190`) the role's opens/writes fall in.

#### super_admin — «مدير النظام» — staff — 206 allowed, 132 write
- **Modules:** rules {read, activate, completeness_check.run, completeness_report.acknowledge, dry_run.run, dry_run_report.read, rule_template.read, rule_template.create, site_profile.read, trace.read}; tags {tag.read, tag.create, tag.update, tag_membership.read, tag_membership.create}; audit {audit_event.read, reason_code.read, reason_code.create, override.read, override.approve, override.reject, override.apply, override.void}; iam {user_account.read, session.revoke, users.read, users.invite, users.deactivate, users.grant_role, users.set_scope, role.set_field_visibility, external.read, external.invite, external.reverify, external.offboard, delegation.read, delegation.create, delegation.revoke}; org {client.*, commercial_contract.*, site.*, department.*, work_package.*, price_list.*}; lookups {lookup.*, job_title.*, job_title_rate.read/create}; identity {person.read, identifier.read, contract.read, allowance.read, merge.read, resolve.run, unresolved_badge.read, onboarding.read/create/submit, mobilization.read, document.read/upload, disbursement.read}; rostering {shift_type.*, cycle.*, pattern.*, assignment.*, flip.*, projection.read, transition_day.read, special_period.*, holiday.*, declaration.*, variance.read}; attendance {attendance_record.read/manage, adjustment.create, punch.manage, import.run, import_template.read/manage, queue.manage, ot_authorisation.manage, device.manage, device_health.read, travel_matrix.manage, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; classification {run.execute, midnight_ph.decide}; payroll {run.compute/override_classification/read/freeze, payslip.read, period.read/approve_close/reopen/override_blocker, override.*, settlement.*, transfer.*, advance.*, leave.*, ss.*, tax.manage, eos.*, cycle.*, settings.*}; disbursement {instruction.*, channel_data.write, file.*}; workflow {approval_chain.read/update, approval.read, notification.read/update, close_policy.read/update, queue_sla.read}; billing {billing_line.*, billing_sheet.read, correction.read/choose, quotation.view/manage/accept, profitability.read/compute, coverage.read, reconciliation.classify, run.start, invoice.*, credit_note.manage/approve, non_labor_item.manage, invoice_template.manage}.
- **Screens (77):** A-1…A-9, A-11…A-21, E-1…E-8, E-10, R-1…R-11, T-1…T-15, P-1…P-13, B-1…B-7, N-1, RP-4. **Not openable:** A-10 (needs `rules.rule.update`, denied), C-1/C-2, S-1, RP-1/2/3.
- **Lifecycle:** every phase; owns activation, close approval, invoice issue, IAM, override approve/apply.

#### project_manager — «مدير المشروع» — staff — 163 allowed, 92 write
- **Modules:** rules {read, activate, completeness_check.run, acknowledge, dry_run.*, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read}; audit {audit_event.read, reason_code.read, override.read/approve/reject/void}; iam {user_account.read, users.read, external.*, delegation.read/create/revoke/create_own}; org {client.*, commercial_contract.*, site.*, department.*, work_package.*, price_list.*}; lookups {read, job_title.read, job_title_rate.read/create}; identity {person.read, identifier.read, contract.read/create/amend/close, allowance.read/manage, unresolved_badge.read, onboarding.read, mobilization.read}; rostering {nearly all read + writes: shift_type.*, cycle.*, pattern.*, assignment.*, flip.*, projection, transition_day, special_period.*, holiday.*, declaration.*, variance}; attendance {read/manage, adjustment.create, punch.manage, import.run, import_template.read/manage, queue.manage, ot_authorisation.manage, device.manage, device_health.read, travel_matrix.manage, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; classification {run.execute, midnight_ph.decide}; payroll {run.compute/override_classification/read, payslip.read, period.read/approve_close/reopen/override_blocker, override.read/approve, settlement.read, advance.read/approve/write_off, leave.read/decide, ss.read, eos.read, cycle.read/manage, settings.read}; disbursement {instruction.read/release, file.recall}; workflow {approval_chain.read/update, approval.read/act/reject, notification.*, close_policy.read/update, queue_sla.read}; billing {billing_line.read/set_billable/override_title, billing_sheet.read, correction.read/choose, quotation.view/manage/accept, profitability.read/compute, coverage.read, reconciliation.classify, run.start, invoice.manage/issue/issue_without_client_approval/supersede, credit_note.manage/approve, non_labor_item.manage, invoice_template.manage}.
- **Screens (73):** same as super_admin minus A-21? no — plus A-10? **project_manager does NOT hold `rules.rule.update`** so A-10 is excluded; excludes A-13? no, it opens A-13. It opens A-10? Matrix denies `rules.rule.update` (`matrix.ts:681-686`), so no A-10. Openable list from computation includes A-1…A-9, A-11…A-21 except A-10, plus most operational screens. Excludes S-1, C-1/C-2, RP-1/2/3.
- **Lifecycle:** commercial setup (P1), authoring-adjacent, activation, attendance/roster, payroll close approval, billing (all), override approval.

#### site_manager — «مدير الموقع» — staff — 87 allowed, 36 write
- **Modules:** rules {read, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read/create}; audit {reason_code.read, override.read/propose}; org {client.read, commercial_contract.read, site.read/update, department.read/create/update/close, work_package.read}; lookups {read, job_title.read}; identity {person.read, identifier.read, contract.read, allowance.read, unresolved_badge.read, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; iam {delegation.read/create_own}; rostering {shift_type.read/write, cycle.read/write/generate, pattern.read/write/mark_duplicate, assignment.read/write/close, flip.read/preview, projection.read, transition_day.read, special_period.read/write, holiday.read, declaration.read/import/set_mapping, variance.read}; attendance {read/manage, adjustment.create, punch.manage, import.run, import_template.read/manage, queue.manage, ot_authorisation.manage, device.manage, device_health.read, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; payroll {period.read, advance.request, leave.read/request, cycle.read}; workflow {approval_chain.read, approval.read/act/reject/batch, notification.*, queue_sla.read}; billing {billing_line.read, billing_sheet.read}.
- **Screens (54):** A-1…A-3, A-5, A-6, A-8, A-9, A-11, A-14, A-15, A-16, A-17, A-19, A-21, E-1…E-4, E-6…E-8, R-1…R-11, T-1…T-15, P-1, P-5, P-9, P-11, B-1, B-5, N-1. **Cannot open** A-4/A-7/A-10/A-12/A-13/A-18/A-20, C-*, S-1.
- **Lifecycle:** site/department setup (P1), rostering (P2), attendance/OT/devices (P3), approvals (P6), advance/leave requests.

#### site_supervisor — «مشرف الموقع» — staff — 54 allowed, 16 write
- **Modules:** rules {trace.read}; tags {read, membership.read}; audit {reason_code.read, override.read/propose}; org {site.read, department.read, work_package.read}; lookups {read, job_title.read}; identity {person.read, identifier.read, contract.read, allowance.read, unresolved_badge.read, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read/write/close, flip.read/preview, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read}; attendance {read/manage, punch.manage, queue.manage, device_health.read, roster_mismatch.read, signed_sheet.read, sync_status.read}; payroll {leave.read}; workflow {approval.read/act/reject/batch, notification.*}; iam {delegation.create_own}; billing {billing_line.read, billing_sheet.read}.
- **Screens (40):** A-2, A-3, A-5, A-6, A-8, A-16, A-21, E-1…E-4, E-6…E-8, R-1…R-9, R-11, T-1…T-4, T-6, T-7, T-9, T-10, T-11, T-12, T-13, T-14, P-5, B-1, B-5, N-1. Note **no** A-17 (denied `ot_authorisation.manage` explicitly).
- **Lifecycle:** field identity capture (P1), roster assignment (P2), attendance capture/queues (P3), approvals (P6).

#### department_head — «رئيس القسم» — staff — 56 allowed, 18 write
- **Modules:** rules {trace.read}; tags {read, membership.read}; audit {reason_code.read, override.read/approve/reject}; org {site.read, department.read, work_package.read}; lookups {read, job_title.read}; identity {person.read, identifier.read, contract.read, allowance.read, unresolved_badge.read, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read/preview, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read, variance.read}; attendance {read/manage, adjustment.create, queue.manage, ot_authorisation.manage, roster_mismatch.read, signed_sheet.read}; payroll {period.read, advance.request, leave.read/request}; workflow {approval.read/act/reject/batch, notification.*}; iam {delegation.create_own}; billing {billing_line.read, billing_sheet.read}.
- **Screens (42):** A-2, A-3, A-5, A-6, A-8, A-16, A-17, A-21, E-1…E-4, E-6…E-8, R-1…R-11, T-1…T-4, T-7, T-8, T-9, T-10, T-13, T-14, P-1, P-5, P-11, B-1, B-5, N-1.
- **Lifecycle:** attendance adjustments/OT authorisation (P3), override **approval** (P0/ADR), approvals (P6), leave/advance requests.

#### hr — «الموارد البشرية» — staff — 125 allowed, 69 write
- **Modules:** rules {read, site_profile.apply, rule_set.fork/retire/rebase, rule.create/update/archive, completeness_check.run, dry_run.run, dry_run_report.read, rule_template.read, trace.read}; tags {read/create/update, membership.read/create}; audit {reason_code.read}; iam {user_account.read, session.revoke, users.read/invite/deactivate, external.read, delegation.read/create_own}; org {client.read, commercial_contract.read, site.read, department.read}; lookups {read/create/update/archive, job_title.read/create/update, job_title_rate.read/create}; identity {person.read/create/update/archive, identifier.read/create/update, contract.read/create/amend/close/set_primary, allowance.read/manage, merge.read/preview/execute/dismiss, resolve.run, unresolved_badge.read/map, onboarding.read/create/submit/approve/reject, mobilization.read/create/commit, document.read/upload/verify, disbursement.read/update}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read, projection.read, transition_day.read, special_period.read, holiday.read/write}; attendance {read, roster_mismatch.read, signed_sheet.read}; classification {midnight_ph.decide}; payroll {run.read, payslip.read, period.read/approve_close, override.read/approve, settlement.read/component.write, transfer.write, advance.read/request/approve/recovery, leave.manage_types/read/request/decide/opening_balance, ss.read/override/acknowledge_warning, eos.read/terminate, cycle.read}; disbursement {instruction.read/hold/release, channel_data.write}; workflow {approval_chain.read, approval.read/act/reject/batch, notification.*, close_policy.read, queue_sla.read}.
- **Screens (49):** A-1, A-2, A-5…A-10, A-12, A-13, A-14, A-16, A-18, A-19, A-21, E-1…E-8, E-10, R-1…R-5, R-7, R-8, R-11, T-4, T-9, T-13, T-14, P-1, P-3, P-4, P-5, P-6, P-7, P-8, P-9, P-10, P-11, P-12, P-13, N-1.
- **Lifecycle:** identity/onboarding (P1), rule **authoring** (P0), holiday write (P2), advance/leave/SS/EOS (P5), payroll close **approval**, external-user read.

#### payroll_accountant — «محاسب رواتب» — staff — 110 allowed, 50 write
- **Modules:** rules {read, site_profile.apply/clone/update, rule_set.fork/retire/rebase, rule.create/update/archive, completeness_check.run, dry_run.run, dry_run_report.read, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read}; audit {audit_event.read, reason_code.read, override.read/propose/apply/void}; org {client.read, commercial_contract.read, site.read, department.read, work_package.read, price_list.read}; lookups {read, job_title.read, job_title_rate.read}; identity {person.read, identifier.read, contract.read, allowance.read, disbursement.read/update}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read, variance.read}; attendance {read, roster_mismatch.read, signed_sheet.read}; classification {run.execute, midnight_ph.decide}; payroll {run.compute/read/freeze, payslip.read, period.read/propose_close, override.read/propose/apply, settlement.read/assemble/settle/component.write, transfer.write/apply, advance.read/request/review/voucher/disburse/recovery, leave.read, ss.read/override/acknowledge_warning, eos.read, cycle.read/manage, settings.read}; disbursement {instruction.read/hold/release, channel_data.write, file.generate/transmit/recall}; workflow {approval.read/act/reject/batch, notification.*, close_policy.read, queue_sla.read}; iam {delegation.create_own}; billing {billing_line.read, billing_sheet.read, correction.read, quotation.view, profitability.read, coverage.read, reconciliation.classify, run.start, invoice.manage, profitability.compute}.
- **Screens (53):** A-1…A-6, A-8…A-12, A-16, A-19, A-21, E-1…E-3, E-6, E-10, R-1…R-5, R-7…R-11, T-4, T-9, T-13, T-14, P-1…P-13 (minus none? yes most P), B-1, B-2, B-4, B-5, B-7, N-1, RP-4.
- **Lifecycle:** rule **authoring** (P0), payroll run/settle/disburse (P5), payroll close **propose**, override propose/apply, billing run.

#### external_client_rep — «ممثل العميل» — external — 4 allowed / 2 write
- **Modules:** portals {person.read, client.view, client.act, client.batch}.
- **Screens (3):** C-1, C-2, N-1.
- **Lifecycle:** client sheet approve/reject (P6) — the client station.
- **Realm law:** holds no staff code; the external realm is checked before role (`matrix.ts:88-101`).

#### internal_auditor — «مدقّق داخلي» — staff — 77 allowed, 3 write
- **Modules:** rules {read, dry_run_report.read, rule_template.read, site_profile.read, trace.read}; tags {read, membership.read}; audit {audit_event.read, reason_code.read, override.read}; iam {user_account.read, users.read, external.read, delegation.read}; org {client.read, commercial_contract.read, site.read, department.read, work_package.read, price_list.read}; lookups {read, job_title.read, job_title_rate.read}; identity {person.read, identifier.read, contract.read, allowance.read, merge.read, unresolved_badge.read, onboarding.read, mobilization.read, document.read, disbursement.read}; rostering {shift_type.read, cycle.read, pattern.read, assignment.read, flip.read/preview, projection.read, transition_day.read, special_period.read, holiday.read, declaration.read, variance.read}; attendance {read, import_template.read, device_health.read, roster_mismatch.read, signed_sheet.read, sync_status.read, metrics.read}; payroll {run.read, payslip.read, period.read, override.read, settlement.read, advance.read, leave.read, ss.read, eos.read, cycle.read, settings.read}; disbursement {instruction.read}; workflow {approval_chain.read, approval.read, notification.read/update, close_policy.read, queue_sla.read}; billing {billing_line.read, billing_sheet.read, correction.read, quotation.view, profitability.read, coverage.read, reconciliation.classify}.
- **Screens (58):** A-1…A-6, A-8, A-9, A-11, A-13, A-14, A-16, A-18, A-19, A-21, E-1…E-8, E-10, R-1…R-11, T-4, T-9, T-11…T-15, P-1, P-3…P-6, P-8…P-12, B-1, B-4, B-5, B-7, N-1, RP-4. **No** A-7/A-10/A-12/A-15/A-17/A-20 (write-coded gates).
- **Lifecycle:** read/audit across all phases; the only writes are `rostering.flip.preview`, `workflow.notification.update`, `billing.reconciliation.classify` (a classify write inside a read role).
- Matrix comment: «reads everything, writes nothing … the only way the answer is worth anything» (`matrix.ts:49-53`).

#### data_entry — «مدخل بيانات» — staff — 24 allowed, 10 write
- **Modules:** org {site.read, department.read, work_package.read}; lookups {read, job_title.read}; identity {person.read/create/update, identifier.read/create/update, contract.read, allowance.read, unresolved_badge.read/map, onboarding.read/create/submit, mobilization.read/create, document.read/upload}; workflow {notification.read/update}.
- **Screens (12):** A-2, A-3, A-5, A-6, E-1…E-4, E-6, E-7, E-8, N-1.
- **Lifecycle:** identity capture (P1 field onboarding/mobilization) — **decides nothing, notably not allowed to merge** (`matrix.ts:54-56`).

#### external_client_admin — «مدير حسابات العميل» — external — 5 allowed, 3 write
- **Modules:** portals {person.read, client.view, external_admin.invite, external_admin.reverify, external_admin.offboard}.
- **Screens (3):** C-1, C-2, N-1 (via `portals.client.view`).
- **Lifecycle:** administers its own client's reps (invite/reverify/offboard, P6/PD-454) — does **not** approve sheets (`matrix.ts:56-61`).

#### employee_self_service — «الخدمة الذاتية للموظف» — staff (scope `person_id = me`) — 4 allowed, 2 write
- **Modules:** workflow {notification.read, notification.update, employee.view, employee.request}.
- **Screens (2):** S-1, N-1.
- **Lifecycle:** own data + leave/advance requests (P6, spec §2.10).

### 9.3 Operational personas (named from behaviour)
1. **Platform Governor** (`super_admin`, U-152 login but see §9.4). Holds 206 codes and 132 writes — the only role that can activate a rule set **and** issue an invoice **and** reopen a closed month **and** grant roles/scopes. Deliberately denied rule **authoring** (`matrix.ts:607-615`) and `payroll.period.propose_close` (holds approve, not propose) so the top permission cannot both write and switch on.
2. **Commercial Owner / Revenue Owner** (`project_manager`). The write-holder for clients, contracts, sites, work packages, price lists and the full billing surface (`matrix.ts:907-942,996-1034,2270-2314`). Named "project manager" but behaves as the commercial/billing director; seed comment: «commercial/billing side (matrix.ts: PM owns the cost side)» (`accounts.ts:27`).
3. **Site Operations Manager** (`site_manager`). Runs departments, roster writes, attendance, devices, OT authorisation and approvals; **cannot see margins** (no `org.price_list.read`) and cannot approve a payroll close. The "manager" whose financial world is deliberately narrow.
4. **Field Supervisor / Shift Supervisor** (`site_supervisor`). Day-of capture and approval: onboarding capture, attendance manage, queues, approvals; **explicitly denied OT authorisation** (`matrix.ts:1755-1760` — site_supervisor D) yet can propose overrides.
5. **Department Approver** (`department_head`). The role that **approves overrides** (`audit.override.approve/reject`) and authorises OT; proposes advances/leave. Behaviour: the peer-level second signature.
6. **HR Administrator / Identity Owner** (`hr`). Authors rules, owns person/contract/identity, onboarding approval, merge execution, leave types, holiday write, invites staff; **cannot activate a rule set** (authoring only) and cannot grant roles/scopes. Also holds `payroll.period.approve_close` — an HR close approval.
7. **Payroll Engine Operator** (`payroll_accountant`). Computes/freezes runs, assembles/settles, disbursement, SS, **proposes** the close (never approves), authors rules; proposes/applies overrides; cannot approve them.
8. **Client Representative** (`external_client_rep`). Only approve/reject the client's attendance sheets (`portals.client.act/.batch`) and read their own person/sheet; the external realm cannot hold staff codes (`matrix.ts:82-86`).
9. **Internal Auditor / Read-Only Observer** (`internal_auditor`). Reads ~everything, writes almost nothing; the answer to "who changed this and why" without the power to change it (`matrix.ts:49-53`).
10. **Data Entry Clerk** (`data_entry`). Captures identity/mobilization; decides nothing, deliberately not allowed to merge (`matrix.ts:54-56`).
11. **Client Account Administrator** (`external_client_admin`). Administers its own client's rep accounts (invite/reverify/offboard) and nothing else — cannot approve sheets (`matrix.ts:56-61`).
12. **Self-Service Employee** (`employee_self_service`). Sees only its own person/contract via `person_id = me`, files leave/advance requests, reads its own notifications (`matrix.ts:61-66`; `employee-portal.service.ts:38-70`).

### 9.4 Roles whose names mislead (seed and semantics)
- **Seeded account `U-152` «عبدالله الطراونة — مدقّق داخلي» is mapped to `super_admin`, not `internal_auditor`** (`accounts.ts:28`: `'U-152': 'super_admin'`, comment «broadest read access of the eight; no dedicated auditor role in P0»). The person named *internal auditor* holds the largest write surface in the system.
- **Seeded account `U-140` «فادي النسور — محاسب فوترة» (billing accountant) is mapped to `project_manager`** (`accounts.ts:27`) — a billing job title with commercial-contract write authority.
- **Seeded account `U-160` «هبة القضاة — مدخلة بيانات» (data entry) is mapped to `site_manager`** (`accounts.ts:29`) — a data-entry job title with OT-authorisation, device and roster write authority; also the only **suspended** seeded account (`packages/seed-data/src/core.ts:215`).
- **Seeded account `U-112` «مهندس قسم» maps to `department_head`** (`accounts.ts:24`), `U-121` «مشرف موقع» → `site_supervisor` (`:25`), `U-133` «مدير الموارد البشرية» → `hr` (`:26`), `U-104` «محاسب رواتب» → `payroll_accountant` (`:23`), `U-171` «ممثل العميل» → `external_client_rep` (`:30`).
- **Role-code semantics vs the name:** `project_manager` is the commercial/billing owner, not a generic PM; `site_manager` manages operations but not commercial visibility; `department_head` is an override approver; `internal_auditor` (the role) has a near-empty write surface yet the seeded *person* named auditor is a `super_admin`.
- **`hr` holds `payroll.period.approve_close`** (`matrix.ts:1909-1924`) though the role name suggests no payroll authority.
- **`data_entry` cannot merge** (`matrix.ts:54-56`) and **`site_supervisor` cannot authorise OT** (`matrix.ts:1755-1760`) — both are deliberate denials that contradict an intuitive reading of the role names.
- **Realm, not role, is the hard boundary:** `external_client_rep`/`external_client_admin` are `external`; both are labelled with client-* roles but are the two smallest permission sets (4 and 5 codes).

### 9.5 Segregation-of-duties checks found in the API / schema
Enforced as schema CHECKs (the strongest), as service-level 409s, and as role-level matrix splits. Each is cited.

| # | Rule | Kind | Evidence |
|---|---|---|---|
| 1 | A man may not approve his own overtime | DB CHECK + API 409 | `CONSTRAINT overtime_authorization_segregation CHECK (requested_by <> authorised_by)` `0303_overtime_authorization.sql:80`; 409 `SegregationOfDuties` «لا يجوز أن يكون طالب الساعات الإضافية هو نفسه من يعتمدها» `overtime-authorization.controller.ts:95-104`; authoriser bound from session `:116` |
| 2 | The proposer of a close is never its approver | DB CHECK + service | `accounting_period_segregation CHECK (proposed_by IS NULL OR approved_by IS NULL OR proposed_by <> approved_by)` `0502_accounting_period.sql:53` (comment `:69-73`); `approveClose` requires a DIFFERENT actor `api/src/money/payroll/close/periods.service.ts:69,182-186`; segregation survives delegation `:182-186` |
| 3 | A credit note's approver ≠ its preparer | DB CHECK | `credit_note_second_approver CHECK (approved_by IS NULL OR approved_by <> prepared_by)` `0704:239`; comment «the segregation of duties as a schema fact» `:258-259` |
| 4 | Close policy proposer role ≠ approver role | DB CHECK + matrix split | `close_policy_proposer_ne_approver CHECK (proposer_role_id <> approver_role_id)` `0605:30`; `CLOSE_PROPOSAL_PERMISSIONS` vs `CLOSE_APPROVAL_PERMISSIONS` `matrix.ts:2633-2639` |
| 5 | A held payment instruction is released by a different actor | DB CHECK | `payment_instruction_hold_release_segregated CHECK (held_by IS NULL OR released_by IS NULL OR held_by <> released_by)` INV-14/§7.3 `0510:151` |
| 6 | A delegation cannot name the delegator as the delegatee | DB CHECK | `delegation_not_to_self CHECK (from_user_id <> to_user_id)` `0105_iam_completion.sql:108` |
| 7 | A delegation never crosses the staff/external realm | DB trigger + service pre-check | trigger `delegation_check_same_realm` `RAISE EXCEPTION 'delegation crosses realms'` `0603:35-52`; `delegation.service.ts:338-356` |
| 8 | You may not widen your own reach (roles/scopes) | API 409 | `if (userAccountId === actor.userAccountId) throw new SelfGrant('roles')` `users.admin.service.ts:641`; same for scopes `:726`; UI self-row lock `A13Users.tsx:428,441` |
| 9 | You may not re-verify your own external account | API 409 | `external.service.ts:700-708` |
| 10 | A dual station needs two DISTINCT approvers | service 409 | `sameApproverTwice` on `SELECT DISTINCT coalesce(acting_for_user_id, actor_id)` `approval.service.ts:560-571,660-667`; a delegate who also holds the station collapses with their delegator `:333-346` |
| 11 | Batch approval is refused at a dual station | service 409 | `dualStationBatchNotSupported` `batch.service.ts:69-77,268` |
| 12 | Rule authoring ≠ activation | role split + 409 | disjoint `RULE_AUTHORING_PERMISSIONS`/`RULE_ACTIVATION_PERMISSIONS` `matrix.ts:2606-2621`; `hr`/`payroll_accountant` author, `super_admin`/`project_manager` activate `matrix.ts:646-658`; runtime `AuthorActivatorSame` 409 checked LAST `activation.service.ts:436-453` |
| 13 | Override proposal ≠ approval | role split | `OVERRIDE_PROPOSAL_PERMISSIONS` vs `OVERRIDE_APPROVAL_PERMISSIONS` `matrix.ts:2623-2630`; `payroll_accountant` proposes but not approves, `super_admin`/`pm`/`department_head`/`hr` approve |
| 14 | Completeness-check runner ≠ acknowledger | role split | run = `hr`/`payroll_accountant`/`super_admin`/`pm`; acknowledge = `super_admin`/`pm` only `matrix.ts:693-709` |
| 15 | A payroll run may not waive its own incomplete classification | role split | `payroll.run.override_classification`: `super_admin`/`pm` allow, `payroll_accountant` deny (owns the gap) `matrix.ts:530-532` |
| 16 | Credit-note manage ≠ approve | role split + CHECK | both held by `super_admin`/`pm` at role level but the CHECK still forbids one ACTOR doing both `matrix.ts:582`; `0704:239` |
| 17 | Session revocation is not a free-standing act | — | `iam.session.revoke` declared but only reached as a side effect of deactivate/offboard (`users.admin.service.ts:548`; `external.service.ts:828`) — see §8.2 |

### 9.6 Screen-opening matrix (permission intersection)
Computed from the registry `permission`/`alsoPermission` × the allow-set. `—` = the screen is not openable by that role.

| Screen | super | PM | siteM | siteS | deptH | hr | payAcc | extRep | intAud | dataEntry | extAdmin | ESS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A-1 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | – | – | – |
| A-2 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ | – | – |
| A-3 | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | ✓ | ✓ | – | – |
| A-4 | ✓ | ✓ | – | – | – | – | ✓ | – | ✓ | – | – | – |
| A-5 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ | – | – |
| A-6 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | ✓ | – | – |
| A-7 | ✓ | – | – | – | – | ✓ | – | – | – | – | – | – |
| A-8 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | – | – |
| A-9 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | – | – | – |
| A-10 | – | – | – | – | – | ✓ | ✓ | – | – | – | – | – |
| A-11 | ✓ | ✓ | ✓ | – | – | – | ✓ | – | ✓ | – | – | – |
| A-12 | ✓ | ✓ | – | – | – | ✓ | ✓ | – | – | – | – | – |
| A-13 | ✓ | ✓ | – | – | – | ✓ | – | – | ✓ | – | – | – |
| A-14 | ✓ | ✓ | ✓ | – | – | ✓ | – | – | ✓ | – | – | – |
| A-15 | ✓ | ✓ | ✓ | – | – | – | – | – | – | – | – | – |
| A-16 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | – | – |
| A-17 | ✓ | ✓ | ✓ | – | ✓ | – | – | – | – | – | – | – |
| A-18 | ✓ | ✓ | – | – | – | ✓ | – | – | ✓ | – | – | – |
| A-19 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | – | – | – |
| A-20 | ✓ | ✓ | – | – | – | – | – | – | – | – | – | – |
| A-21 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – | ✓ | – | – | – |
| S-1 | – | – | – | – | – | – | – | – | – | – | – | ✓ |
| N-1 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| C-1/C-2 | – | – | – | – | – | – | – | ✓ | – | – | ✓ | – |
| Home | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (no gate) |
| Login/AcceptInvitation | public | public | public | public | public | public | public | public | public | public | public | public |

**Reading this table:** the admin lane's screens are split into write-coded gates (A-7, A-10, A-12, A-15, A-17, A-20) that only the roles who can act on them may open, and read-coded gates (A-1…A-6, A-8, A-9, A-11, A-13, A-14, A-16, A-18, A-19, A-21) that open far more widely. Several cross-cutting write actions sit on read-coded screens (e.g. A-4's create/activate, A-11's clone/apply, A-16's create/membership), so a role can often *open* a screen whose write buttons will 403 at the API — the API, not the screen, is the boundary (`ScreenGate.tsx:10-18`).

