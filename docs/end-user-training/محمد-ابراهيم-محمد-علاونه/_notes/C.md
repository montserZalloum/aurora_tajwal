# Lane C notes — lessons 21–28

## 21 — DONE-WITH-GAP

- Changed the account to «مدير النظام»: T-1 classification totals/details require `classification.run.execute`, and the grid itself requires attendance-record management. The former «مشرف الموقع» lesson account could not supply both access and data scope.
- Replaced the expected rest-day label with «خارج الروستر». Added six one-date-at-a-time acceptance actions in T-2 before any signing. The exact success toast is «تم قبول دوام خارج الروستر — أصبح قابلاً للاحتساب.»; hours are 0 before acceptance and 67.25 after.
- Added C-RESTDAY for the lost «راحة» identity in T-1/T-2 and the withholding/signing lock.
- Open uncertainty: 12 July has two IN punches and one OUT. The classifier may pair 14:34–18:47 or drop the one-minute pair as noise and leave no pair. The screen result controls the final basic-hour total.

## 22 — DONE-WITH-GAP

- Reframed A-17 from a missing RQM option to an unsavable form for every site. Its department option value is the rendered label, passed as `department_id`; server validation returns «القسم غير موجود». No successful-save toast or «نشط» result remains.
- Used «مدير النظام» for the screen because the role has the permission; the lesson does not use the out-of-scope U-121 account. Replaced the queue names with «عمل إضافي غير مفوَّض», «بصمات غير مقترنة» and «بصمة يتيمة».
- Added C-OTAUTH (blocker). The safe path skips authorization, reads T-7, and records that unauthorised OT is valued at zero and blocks close. Kept C-04: A-17's separate list is fixed to August and always empty.
- Open uncertainty: the exact count and total hours presented to the trainee depend on the classification result; the lesson directs them to copy the screen.

## 23 — DONE-WITH-GAP

- Kept «مشرف الموقع» for T-2/T-9 (the company-wide U-112 account). Moved the 06/07/2026 example after Lesson 21 acceptance and corrected T-9 status-strip wording to «تجوال»/«موقَّع» and «العميل»/«بانتظار».
- Linked A-CHAIN: signing can skip the missing department approval chain silently. Continued the valid signing flow and described that outcome without claiming a client signature.
- Open uncertainty: whether a client portal user can see data remains contingent on the newly invited representative's account scope; Lesson 24 records the actual response.

## 24 — DONE-WITH-GAP

- Removed false C-02 email-required and duplicate C-03 chain gaps. Used `rqm.rep@example.com`, the derived login `rqm.rep`, exact button «دعوة ممثل جديد», and login labels «النطاق» / «اسم المستخدم». The link is copied from the dialog; no email is sent.
- Added C-01 for the misleading email hint, and linked the shared A-CHAIN gap. The portal outcome is «بلا صلاحية على هذا القسم» with «لا توجد سلسلة موافقات تغطي هذا الموظف بهذا التاريخ». Clarified that client approval gates billing only, not payroll.
- Open uncertainty: the invitation link is shown once. Account activation and portal visibility depend on completing the invite in the running environment.

## 25 — DONE-WITH-GAPS

- Changed the run to «الصرف», explicitly select ورشة الحدادة · `2026-07`, noted that July is selectable only through 30/09/2026, and added the classification-readiness path instead of suggesting an unauthorized override. The «الصرف» run precedes close.
- Replaced Excel-derived estimates with code-derived scenario B: 200.75 basic h, 32.5 unauthorized OT h, and 67.25 rest h after acceptance; money values use four decimal places. Added conditional «وعاء ضمان مفقود» behavior.
- Linked B-SHIFTRATE and B-SSWAGE. July's frozen rule set is used, and 928.000 remains the training input despite the hourly label/monthly payroll contradiction.
- Open uncertainties: the 12 July pairing can put basic hours in the 196.5–200.75 range. The run can also halt Yazan's slip if SS enrollment exists without a registered wage. Trainee must copy the actual result.

## 26 — DONE-WITH-GAPS

- Changed the period to `2026-07` explicitly (the remembered default may be September), corrected status/labels, and used server-rendered four-decimal values. Added the P-8 warning «الوعاء أدنى من الأجر الفعلي» when the 928.000 pot is below gross.
- Linked B-SSWAGE and B-SHIFTRATE. If the missing SS pot halts the slip, the lesson records «وعاء الضمان مفقود» and does not substitute a net amount.
- Open uncertainties: predicted money assumes 200.75 basic hours, accepted rest hours, 928.000 SS pot, and the July rules. Actual slip values depend on classification and enrollment state.

## 27 — BLOCKED (intentionally before proposal)

- Corrected close order and role split: completed «الصرف», clear blocking queues, propose with «محاسب رواتب», then approve with «الموارد البشرية». Because C-OTAUTH leaves unauthorized OT open, lesson instructs «توقف هنا» before «اقتراح الإقفال»; proposal has no withdrawal path and would lock July.
- Added C-02 for the P-11 fallback period-id issue when no run exists and the frozen-run card's month-only lookup. Linked C-OTAUTH as the actual close blocker.
- Expected current status is «مفتوح». No attempt is made to propose or approve.
- Open uncertainty: the P-11 card can display another department's run when multiple departments share a month; verify its department/month against the run from Lesson 25.

## 28 — DONE-WITH-GAPS

- Updated the comparison to code-derived scenario B, including 200.75 / 32.5 / 67.25 hours, a 3.25-hour basic shortfall, unauthorised OT at zero, and four-decimal payroll values. Rest hours are explicitly zero before acceptance.
- Reclassified differences as configuration, source-data, and product gaps. Removed the false client-email and expected-behavior row; linked C-OTAUTH, B-SHIFTRATE, B-SSWAGE and A-CHAIN. Clarified the approval-chain gap does not affect payroll money.
- Read `reference.html`; the reviewer found no needed corrections, so it remains unchanged.
- Open uncertainties: same 12 July pairing range as Lesson 21/25; all projected values are conditional on the standard pairing and accepted rest days. The trainee records the values shown by the actual app.

## Gap manifest

- `C-01` — Lesson 24: misleading email hint; link only, no email-required gap.
- `C-02` — Lesson 27: period fallback and frozen-run department mismatch.
- `C-04` — Lesson 22: August-only, always-empty A-17 unauthorised list.
- `C-OTAUTH` — Lesson 22: no A-17 authorization can be saved; zero-priced OT blocks close.
- `C-RESTDAY` — Lesson 21: rest-day identity is lost and worked rest days require per-date acceptance before signing.
- Retired the false `C-02` invitation gap and duplicate `C-03` approval-chain gap; `C-02` is reused here for the separate P-11 picker defect. A-CHAIN, B-SHIFTRATE, and B-SSWAGE remain owned by their respective lanes and are linked only.

## Verification notes

- Rechecked relevant current TSX/API paths, queue names, server validation, payroll rule derivation, close flow, and exact user-facing strings. No browser was used.
- GitNexus `impact` returned `UNKNOWN` because its LadybugDB file is version 42 while the installed reader expects 41. CLI impact resolved the T-2 file but also returned UNKNOWN/no callers. Text search and direct source inspection were used; no application source was edited.
- The lessons retain the progress rail, footer navigation, and updated `<!-- src: -->` comments. Only lessons 21–28, `_gaps/C.json`, and `_notes/C.md` were written.
