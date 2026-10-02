# NAVIGATION-GAPS — dead ends and unclear navigation

Commit `cc909cb0`, 28 Sep 2026. Every dead end / unclear-navigation finding the five lanes recorded, **deduplicated and merged**, numbered `NG-01`… Each entry: **category**, **screens involved**, description, citations. **Document only — no fixes, no recommendations.**

**Categories used:** `manual hop` (a real relationship the operator must re-find by hand) · `no next action` (a control that looks actionable but has no wired effect) · `entity not openable` (the related entity cannot be opened from where it is named) · `sidebar hides relationship` (the grouping contradicts the workflow) · `overlapping screens` (two surfaces present the same/different data with no cross-link) · `unclear role` (a screen/control's permission or audience is ambiguous and a role hits a 403).

Sources: L1 §6 (15 items incl. the 14 plus stale chrome), L2 §6 (9), L3 §6 (10), L4 §6 (12), plus per-screen "open/unclear" notes.

---

## 1. Structural / cross-cutting

**NG-01 — `manual hop` — almost every admin screen.**
No in-app inbound link exists for `/admin/clients`, `/admin/sites`, `/admin/work-packages`, `/admin/price-lists`, `/admin/job-titles`, `/admin/lookups`, `/admin/leave-types`, `/admin/holidays`, `/admin/site-profiles`, `/admin/completeness`, `/admin/tags`, `/admin/devices`, `/admin/travel-matrix`, `/admin/approval-chains`, `/admin/external-users`, `/admin/queue-slas`, `/admin/users` — only the registry row, sidebar and Home. Workspace relationships are prose callouts, not links. (L1 §6.1)

**NG-02 — `manual hop` — A-1, A-2, A-4, A-8, A-11, B-2.**
Cross-references are text, not navigation: A-1 points to price lists (`A01Clients.tsx:237`), A-8 (`:841`) and B-2 (`:255`); A-2 points to A-4 (`:604`) and A-11 (`:733`); A-4's activation modal points back to A-1/A-2 (`:801-803`). All are labels. (L1 §6.2)

**NG-03 — `no next action` — A-12, A-9.**
A-12 is a sidebar-only dead end reachable by no link, despite its own code comment describing an A-9 `?set=` hand-off that does not exist (`A12Completeness.tsx:124-127`); conversely A-9 does not link to A-12 even though activation depends on A-12's report. (L1 §6.3)

**NG-04 — `manual hop` — A-11, A-10, A-9.**
A-11's clone/apply success callouts point to A-10/A-9 by name only (`A11SiteProfiles.tsx:215-224`) — the user must leave and find the screen manually. (L1 §6.4)

**NG-05 — `no next action` — A-9, A-11, A-16.**
These three screens have no outbound navigation at all (no `Link`/`useNavigate`; they end at modals). (L1 §6.5)

**NG-06 — `entity not openable` — A-15, E-4.**
A-15's unresolved-badge «إسناد» does not open E-4; it flashes «يُستكمل إسناد البطاقة من شاشة E-4 «البطاقات المجهولة»» (`A15Devices.tsx:376-380`). The related card entity is not openable from the queue. (L1 §6.6)

**NG-07 — `manual hop` — A-17, T-7.**
A-17's retroactive path is one-way from T-7 (`UnauthorisedOvertime.tsx:157-164`); A-17 has no link back to the queue. (L1 §6.7)

**NG-08 — `overlapping screens` — A-19.**
A-19's queue-kind table is locked and defers to A-9/A-10 by link, but the station table edits in-place (`A19QueueSlas.tsx:224-228,250`) — two different configuration models for two tables on one screen. (L1 §6.8)

**NG-09 — `unclear role` — A-2, A-3, A-4, A-5, A-11, A-15, A-16, A-18.**
Several write controls are **not permission-gated client-side**, so read-only holders see an enabled action that 403s: A-3's «تحديث الحالة» (`A03WorkPackages.tsx:538-544`), A-4's create/activate/clone, A-11's clone/apply, A-16's create/membership, A-18's delegation create; A-2's override picker needs `org.price_list.read` the site roles lack (`:942-943`); A-5's matrix/history need `lookups.job_title_rate.read` site roles lack (`matrix.ts:1065-1091`); A-15 fires `GET /devices/health` needing a code held only by a superset. (L1 §6.9 and per-screen "open/unclear"; L2 E-4; L3 T-12; L4 P-8/B-4.)

**NG-10 — `sidebar hides relationship` — A-15/A-17/A-20 vs T-7; A-8 vs R-7/P-2; A-21 vs A-17.**
A-15/A-17/A-20 sit under «الأجهزة والدوام» but A-17's counterpart queue is T-7 under the attendance module; A-8 sits under «المرجعيات» though it gates R-7/P-2; A-21 sits under «المرجعيات» but is the OT-reason editor A-17 depends on. (L1 §6.10)

**NG-11 — `entity not openable` — Home.**
Home lists **all 85 screens** to every signed-in user regardless of permission (`Home.tsx:22-27` filters only q/device/phase), so the catalogue exposes screens the sidebar hides; clicking lands on `ScreenGate`'s locked card. (L1 §6.11)

**NG-12 — `sidebar hides relationship` — A-13, A-18, E-2, E-7, R-2, R-5.**
A-13/A-18 tabs are separate operational surfaces under one sidebar entry (grants editor, delegations) with no URL state, so a tab cannot be linked; the same applies to E-2's five tabs, E-7's wizard modes, R-2's dialogs and R-5's drawers. (L1 §6.12)

**NG-13 — `unclear role` — Home, TopBar, StatusBar.**
Stale count chrome: Home «81/81» and «81 شاشة» (`Home.tsx:36,79`; `TopBar.tsx:32`) against a 85-screen registry; StatusBar still says «بيانات تجريبية — واجهة عرض فقط» and «قواعد الرواتب النشطة: إصدار 7» though the app is API-wired (`StatusBar.tsx:69-71`). (L1 §6.13; D1)

**NG-14 — `overlapping screens` — N-1, TopBar, StatusBar.**
N-1's TopBar bell badge is a hardcoded «7» (`TopBar.tsx:104`) while StatusBar shows the live count — two different truths on the same chrome. (L1 §6.14)

---

## 2. Workforce & roster

**NG-15 — `entity not openable` — E-2, TopBar.**
E-2 is hidden from the sidebar (`screens.ts:100` `hideFromNav: true`) and is only reachable from E-1 or a deep link; the TopBar «ملف موظف جديد» (Ctrl+N) opens it with **no id**, rendering a blank workspace — the label promises creation, but no creation happens (`TopBar.tsx:13`; `E02:112-116,617`; `VERIFIER-NOTES.md:14`). (L2 §6.1)

**NG-16 — `manual hop` — E-5, E-6.**
E-5 and E-6 have no inbound link anywhere in `app/src` (grep of `employee/duplicates` and `financial-account` finds only `screens.ts`); E-6's own text claims it opens from E-1/E-2, but no such link exists (`E06:151,163-167`). (L2 §6.2)

**NG-17 — `no next action` — E-5.**
E-5's `مستبعَد` status cannot be filtered (absent from `STATUS_FILTERS`, `E05:64-70`); dismissed candidates are only reachable via «الكل». (L2 §6.3)

**NG-18 — `manual hop` — rostering screens.**
Most rostering screens are sidebar-only: **no** in-app `navigate()`/`Link` targets `/roster/shift-types`, `/roster/assignments`, `/roster/flip`, `/roster/matloub`, `/roster/special-months`, `/roster/variance`, `/roster/transition-days`; only R-2↔R-3 are linked. (L2 §6.4)

**NG-19 — `sidebar hides relationship` — R-11, R-8/R-9/R-10, E-9.**
R-11 «أيام الانتقال» sits in «التخطيط والإسناد» while R-8/R-9/R-10 sit in «المطلوب والفروقات», even though R-11 is R-6's audit trail; E-9 «الأرصدة الافتتاحية» is in «الهوية والربط» although it is a phase-8 payroll/migration screen. (L2 §6.5)

**NG-20 — `entity not openable` — R-5, R-7, E-3.**
No direct "open the contract" from R-5/R-7 — those screens name the person/contract but offer no link to E-3. (L2 §6.6)

**NG-21 — `unclear role` — E-4, A-15, T-5.**
E-4's device picker needs `attendance.device.manage` or `attendance.import.run`, which E-4's own write roles (`hr`, `data_entry`) do not hold — a functional dead end patched by a free-text fallback (`devices.ts:83-85`; `matrix.ts:1245-1250`; `E04:857-872`). (L2 §6.7)

**NG-22 — `overlapping screens` — R-7, R-11.**
R-7's `تفصيل الأيام` links to nothing and R-11 also reads transition days, but the two do not link, so the same data is shown in two disconnected places. (L2 §6.8)

**NG-23 — `overlapping screens` — R-7 vs R-10; R-3 vs R-4.**
R-7 (`عرض المطلوب`) and R-10 (`فروقات الروستر`) both present declared-vs-roster comparisons from different angles with no cross-link; R-3/R-4 both present patterns (register vs yearly plan). (L2 §6.9)

---

## 3. Attendance & classification

**NG-24 — `entity not openable` — T-5, T-7.**
Dead deep-link: `T05ImportConsole.tsx:384` emits `href={'/attendance/review-queues?item=' + …}`, but T-7's route is `/attendance/queues` (`screens.ts:131`); `App.tsx:15` routes any unmatched path to `/`, so the operator clicking a quarantined punch's subject is silently redirected to Home. T-13 uses the correct path (`T13RosterMismatch.tsx:125`). (L3 §6.1)

**NG-25 — `unclear role` — T-1, T-2, T-3, T-10.**
These screens are menu-locked to `.manage` while the grid read API is `.read`. Read-only roles (`hr`, `payroll_accountant`, `internal_auditor`) hold `attendance.attendance_record.read` (`matrix.ts:1681-1686`) but `ScreenGate` refuses the route; T-4 is gated on `.read`. There is no read-only month grid for the roles the API admits. (L3 §6.2)

**NG-26 — `no next action` — T-5.**
`useUploadImport` (`POST /imports`) is dead in the app — only `api/imports.ts:193-204` defines it; T-5 uses `/import-previews` (`T05ImportConsole.tsx:248-249`). Two server entry paths exist with different prerequisites. (L3 §6.3)

**NG-27 — `sidebar hides relationship` — T-12, A-15.**
T-12's alert-rule editor and «إعلام الآن» buttons do nothing server-side (`T12DeviceHealth.tsx:139-146,320-321,336,397`), while `PUT /devices/alert-rules` exists (`devices.controller.ts:134-141`). The editable home is A-15, so the workflow relationship is hidden by grouping. (L3 §6.4)

**NG-28 — `entity not openable` — T-6.**
T-6's manual pair does not accept a typed check-out in the UI, although `manualPairSchema` accepts `out_at` (`punch.ts:887-907`) and the contract documents the one-real-event gap (`punch.ts:879-886`). The «one real event» repair is unreachable from the screen. (L3 §6.5)

**NG-29 — `no next action` — T-8.**
T-8 has no `GET /attendance/{id}` — its audit log only shows the last write of the session (`T08Adjustments.tsx:377`; PD-145 note). (L3 §6.6)

**NG-30 — `no next action` — T-1, T-5.**
T-1's «تصدير» is a toast with no server export (`T01MonthlyGrid.tsx:849-855`); T-5's «تنزيل تقرير التنظيف» is a toast (`T05ImportConsole.tsx:489`). (L3 §6.7)

**NG-31 — `manual hop` — T-10, T-11.**
Offline screens reference each other only in prose. T-10 says «راجع حالة المزامنة (T-11)» but has no link (`T10OfflineCapture.tsx:494,597`); T-11 has no link back to T-10. (L3 §6.8)

**NG-32 — `unclear role` — T-15.**
T-15 has no top doc comment and no reader-mode control; `reader_mode` is only a fallback label (`T15ImportTemplates.tsx:205-214`), so the mode that governs parsing for a custom template is set implicitly from `source_kind`. (L3 §6.9)

**NG-33 — `no next action` — T-7.**
T-7's `unassigned` count is a total with no filter (`queue.ts:572-574`; `Totals.unassigned` at `queue.ts:800-803`) — the "nobody owns this" work cannot be isolated. (L3 §6.10)

---

## 4. Payroll, billing, portals, reports

**NG-34 — `unclear role` — P-2.**
P-2 is gated on a write permission: to open «تشغيل الرواتب» the session must hold `payroll.run.compute` (`screens.ts:142`); a role with only `payroll.run.read` (e.g. `internal_auditor`, `hr`) cannot reach the run screen despite the API allowing the reads. P-3 is the read-only diff screen. (L4 §6; L1 A-2 note on write-coded gates)

**NG-35 — `manual hop` — B-1, B-2.**
B-1 → B-2 has no link. The run callout shows counts but no route to the invoice builder (`B01BillingLines.tsx:328-332`); the operator leaves via the sidebar. (L4 §6)

**NG-36 — `manual hop` — P-3, P-5, P-6, P-7, P-8, P-9, P-12, P-13.**
These have no inbound or outbound `navigate()`/`Link` in `app/src` — they are sidebar-only leaves; a reviewer must leave the flow to find them. (L4 §6)

**NG-37 — `sidebar hides relationship` — B-4.**
B-4 is in the sidebar group «التحليل», not «الفوترة» (`screens.ts:159`), hiding its place in the billing flow; TopBar links it directly (`TopBar.tsx:29`). (L4 §6)

**NG-38 — `entity not openable` — RP-1, RP-2, RP-3, TopBar.**
RP-1/RP-2/RP-3 are unreachable for every real role (unbacked codes, `ScreenGate` fails closed) yet TopBar links them unconditionally (`TopBar.tsx:24-30`), which will show a «مقفل» screen. (L4 §6; L5 §2)

**NG-39 — `overlapping screens` — P-11.**
P-11 renders the same blocker data three ways — the matrix by-kind list, a dedicated `close-blockers` list, and a `BlockingItems` 409 panel — with slightly different labels (`P11Close.tsx:669-753`). (L4 §6)

**NG-40 — `no next action` — P-12.**
P-12's settlement state is in-session only; there is no read-back of a persisted settlement, so reloading loses the view even though `GET /settlements/{id}` exists (`app/src/api/disbursement.ts:101-114`; `P12SettlementAssembly.tsx:131-132`). (L4 §6)

**NG-41 — `no next action` — P-10.**
P-10's generated-file row disappears on reload (local state only; no `GET /payments/files/{id}`), and «إيقاف الصرف» holds only the first row (`P10Disbursement.tsx:131,202-213,638`). (L4 §6)

**NG-42 — `no next action` — P-13.**
P-13's period selector is a dead control (`P13Transfers.tsx:263-267`); the list hook ignores person/period even though the API supports them. (L4 §6)

**NG-43 — `no next action` — P-9.**
P-9's participant list resets and shows 0 for existing cycles (no read endpoint, `P09FreeDateCycle.tsx:255-259,381`). (L4 §6)

**NG-44 — `manual hop` — P-4, P-8, P-12, P-10.**
P-4/P-8 have no link to P-12/P-10; a reviewer of a halted/overridden slip must know to go to the settlement/disbursement screens manually. (L4 §6)

**NG-45 — `unclear role` — B-5, A-10.**
B-5's rule deep-link goes to `/admin/rule-editor` (A-10) — a cross-domain jump that requires `rules.rule.update` (`B05BillingSheet.tsx:81-88,151`); a reader without it gets a 403. (L4 §6)

---

## 5. Other entity/route gaps (not navigation but recorded here)

**NG-46 — `entity not openable` — A-2.**
`org.site.update` + `PUT /sites/{id}` exist (`site.controller.ts:72-80`) but there is no UI; `site.archived_at` exists (`0101_org.sql:118`) with no archive route or edit UI. Site editing/archiving is unwired. (L1 A-2 open/unclear; L1 §8.1)

**NG-47 — `entity not openable` — A-13.**
`iam.session.revoke` is in the permission surface and matrix but has no route and no UI; session revocation only happens as a side effect of deactivate (`users.admin.service.ts:548`) and offboard (`external.service.ts:828`). (L1 A-13; L1 §8.2)

**NG-48 — `entity not openable` — A-11, A-16.**
`rules.site_profile.update` and `tags.tag.update` exist in the matrix with no routes (`site-profile.controller.ts:20-22`; `tag.controller.ts`). (L1 §8.3; D15/D16)

**NG-49 — `entity not openable` — E-9.**
E-9's gate code `payroll.opening_balance.manage` is unbacked (`screen-permissions.spec.ts:74-79`); `can()` fails closed, so the screen is effectively hidden from every role. (L2 E-9 open; D52)

**NG-50 — `unclear role` — A-13, A-18.**
A-13's role picker offers external roles and the DB does not constrain role realm vs account realm (service `users.admin.service.ts:633-719`); only `can()` neutralises it (`index.ts:244-247,551`). A-18 delegation create is not permission-gated and `super_admin` always takes the self-service branch because the form hard-codes `from_user_id = me` (`Delegations.tsx:184`; `delegation.service.ts:326-333`). (L1 §8.6-8.7)
