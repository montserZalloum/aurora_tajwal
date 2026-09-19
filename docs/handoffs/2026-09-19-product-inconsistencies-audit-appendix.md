# Read-only decision report

Repository audited: the `refactor/ai-readability` worktree at `8768a2f` (now merged into `main` as `b4968fa`); line numbers refer to that tree.

No files were modified, created, moved, or deleted. No tests were run and no state-changing Git commands were used.

`file:line` references below refer to the checked-out worktree. GitNexus was used only for navigation; the behavioral findings were verified against this worktree.

---

# Topic 1 — Status vocabulary

## 1. Current behaviour

### Contract vocabularies

| Contract type | Source | Members |
|---|---|---|
| `UserStatus` | `packages/contracts/src/users.ts:80-81` | `invited`, `active`, `suspended`, `deactivated` |
| `PayslipStatus` | `packages/contracts/src/payroll/enums.ts:67-68` | `computed`, `halted`, `approved`, `settled`, `held` |
| `AccountingPeriodStatus` | `packages/contracts/src/payroll/enums.ts:125-126` | `open`, `proposed`, `closed`, `reopened` |
| `LeaveRequestStatus` | `packages/contracts/src/payroll/enums.ts:149-150` | `requested`, `approved`, `rejected`, `cancelled` |
| `AdvanceStatus` | `packages/contracts/src/payroll/enums.ts:167-176` | `requested`, `under_review`, `approved`, `disbursed`, `completed`, `rejected`, `cancelled` |
| `AttendanceType` | `packages/contracts/src/common.ts:112-113` | `شهري`, `شفتات`, `يوميات`, `مقطوع` |
| `TransitionDayRule` | `packages/contracts/src/rostering/cycle.ts:29-30` | `double_shift`, `enforced_rest`, `split_at_handover` |

### `UserStatus`

| Key | A13 `STATUS_LABEL` / tone<br>`app/src/pages/admin/A13Users.tsx:64-72` | A18 `REP_STATUS_LABEL` / tone<br>`app/src/pages/admin/A18ExternalUsers.tsx:64-72` |
|---|---|---|
| `invited` | `مدعو` / `blue` | `مدعو` / `blue` |
| `active` | `نشط` / `emerald` | `نشط` / `emerald` |
| `suspended` | `موقوف` / `amber` | `موقوف` / `red` |
| `deactivated` | `معطّل` / `slate` | `أُنهي` / `slate` |

Observed overlap: three labels and three tones are identical.

Observed differences:

- `deactivated`: `معطّل` versus `أُنهي`.
- `suspended`: `amber` versus `red`.

The A18 comments describe the external-representative lifecycle as:

- suspension when reverification lapses;
- deactivation/offboarding when the relationship ends;
- `أُنهي` is therefore being used as an offboarding-oriented display word.

The contract documentation separates ordinary account deactivation from external-user offboarding:

- `docs/phases/phase-1-org-identity-access/spec.md:283-285` describes reverification expiry moving an active account to `suspended`, while silence/offboarding moves the account to `deactivated`.
- `packages/contracts/src/users.ts:241-255` separately documents `deactivateUserSchema` and `offboardUserSchema`.

Classification:

- The underlying contract state is the same.
- The wording difference is plausibly intentional audience/context copy.
- The tone difference is less clearly intentional because both are still the same enum state.

### `AdvanceStatus`

`app/src/api/identity.ts:992-1000` defines the identity/API label map:

| Key | `ADVANCE_STATUS_AR` |
|---|---|
| `requested` | `مطلوبة` |
| `under_review` | `قيد المراجعة` |
| `approved` | `معتمدة` |
| `disbursed` | `مصروفة` |
| `completed` | `مكتملة` |
| `rejected` | `مرفوضة` |
| `cancelled` | `ملغاة` |

`E06FinancialAccount.tsx` consumes the identity labels and uses fixed display tones rather than a complete per-status tone map (`app/src/pages/employee/E06FinancialAccount.tsx:~89,~224`).

| Key | P06 payroll<br>`app/src/pages/payroll/P06Advances.tsx:46-63` | S01 employee portal<br>`app/src/pages/portal/S01EmployeePortal.tsx:148-161` |
|---|---|---|
| `requested` | `طلب` / `slate` | `قيد المراجعة` / `amber` |
| `under_review` | `قيد المراجعة` / `amber` | `قيد الدراسة` / `amber` |
| `approved` | `معتمدة` / `blue` | `معتمدة` / `blue` |
| `disbursed` | `مصروفة` / `cyan` | `مصروفة` / `emerald` |
| `completed` | `مكتملة` / `emerald` | `مكتملة` / `slate` |
| `rejected` | `مرفوضة` / `red` | `مرفوضة` / `red` |
| `cancelled` | `ملغاة` / `slate` | `ملغاة` / `slate` |

Verified source result: the P06/S01 tones differ on three of seven keys (`requested`, `disbursed`, `completed`), not four.

The more important semantic difference is that S01 presents:

- `requested` as `قيد المراجعة`;
- `under_review` as `قيد الدراسة`.

That makes two distinct backend states sound like two variants of the same employee-facing process.

Classification:

- The backend states are intentionally distinct.
- Audience-specific wording is plausible.
- Collapsing `requested` toward “under review” is a semantic ambiguity, not merely typography.

### `LeaveRequestStatus`

| Key | Payroll P05<br>`app/src/pages/payroll/P05Leave.tsx:34-45` | Employee portal S01<br>`app/src/pages/portal/S01EmployeePortal.tsx:137-146` |
|---|---|---|
| `requested` | `بانتظار الموافقة` / `amber` | `قيد المراجعة` / `amber` |
| `approved` | `معتمدة` / `emerald` | `معتمدة` / `emerald` |
| `rejected` | `مرفوضة` / `red` | `مرفوضة` / `red` |
| `cancelled` | `ملغاة` / `slate` | `ملغاة` / `slate` |

Only the requested-state label differs. The tones are identical.

`docs/phases/phase-5-payroll/spec.md:192-199` defines the status vocabulary but does not prescribe either Arabic phrase. S01 is explicitly employee-facing in `docs/phases/phase-6-workflow-portals/spec.md:245-247`, so the copy difference is plausible audience adaptation.

### `PayslipStatus`

| Key | P02 payroll run<br>`app/src/pages/payroll/P02PayrollRun.tsx:68-75` | P04 payslip vocabulary<br>`app/src/pages/payroll/P04/vocab.ts:14-20` |
|---|---|---|
| `computed` | `محتسَبة` / normally `emerald` | `محسوبة` / `slate` |
| `halted` | `محجوبة` / `red` | `محجوبة` / `red` |
| `approved` | `معتمدة` / `emerald` | `معتمدة` / `slate` |
| `settled` | `مُسدَّدة` / `emerald` | `مُسوّاة` / `slate` |
| `held` | `موقفة` / `amber` | `موقوفة للصرف` / `slate` |

P02 status tone is rendered inline at `app/src/pages/payroll/P02PayrollRun.tsx:271`:

- `halted` → red;
- `held` → amber;
- everything else → emerald.

P04 renders `halted` red and the other statuses slate at `app/src/pages/payroll/P04Payslip.tsx:355-356`.

Differences:

- labels differ for `computed`, `settled`, and `held`;
- the status tone model differs materially;
- P04 adds a separate `مقفل` badge for `settled`.

`docs/phases/phase-5-payroll/spec.md` fixes the English status members but does not fix the Arabic wording or tone. This is therefore the strongest example of duplicate terminology in the same operator domain.

### `AttendanceType` tone maps

| Key | T01 monthly grid<br>`app/src/pages/attendance/T01MonthlyGrid.tsx:182` | T04 employee month<br>`app/src/pages/attendance/T04EmployeeMonth.tsx:63` | E01 employee list<br>`app/src/pages/employee/E01EmployeeList.tsx:47` | E03 contract linking<br>`app/src/pages/employee/E03ContractLinking.tsx:55` |
|---|---|---|---|---|
| `شهري` | `blue` | `blue` | `blue` | `blue` |
| `شفتات` | `emerald` | `emerald` | `purple` | `purple` |
| `يوميات` | `amber` | `amber` | `amber` | `amber` |
| `مقطوع` | `purple` | `purple` | `emerald` | `emerald` |

The employee module swaps the tones for `شفتات` and `مقطوع`.

Classification: accidental duplicate presentation mapping. These are the same contract values, not different business states.

### `TransitionDayRule`

| Key | R02 cycles<br>`app/src/pages/roster/R02Cycles.tsx:37-41` | R06 flip<br>`app/src/pages/roster/R06Flip.tsx:42-46` | R11 transition days<br>`app/src/pages/roster/R11TransitionDays.tsx:33-42` |
|---|---|---|---|
| `double_shift` | `شفت مزدوج` / no per-key tone | `شفت مزدوج` / common purple badge | `وردية مضاعفة` / `purple` |
| `enforced_rest` | `راحة إجبارية` / no per-key tone | `راحة إجبارية` / common purple badge | `راحة إجبارية` / `slate` |
| `split_at_handover` | `تقسيم عند التسليم` / no per-key tone | `تقسيم عند لحظة التسليم` / common purple badge | `تقسيم 6/6 على حد الدورة` / `red` |

The semantic documentation is more precise than the labels:

- `docs/phases/phase-2-rostering/spec.md:229-232` describes the three rules;
- `docs/phases/DECISIONS.md:150` records PD-69, PD-70, and PD-99 for split and double-shift behavior.

`تقسيم 6/6 على حد الدورة` is more specific than the contract value and may be correct for one configured cycle, but it is not a safe general translation of `split_at_handover`.

Classification:

- label differences are duplicate terminology for one state;
- R11’s tones are partly a local visual-priority scheme, not a contract semantic;
- the R11 phrase risks encoding a particular implementation example as the universal rule.

### `AccountingPeriodStatus`

| Key | P01 cycle dashboard<br>`app/src/pages/payroll/P01CycleDashboard.tsx:74-84` | P11 close<br>`app/src/pages/payroll/P11Close.tsx:66-78` |
|---|---|---|
| `open` | `مفتوح` / `red` | `مفتوح` / `red` |
| `proposed` | `مقترح للإقفال` / `amber` | `مقترح للإقفال` / `amber` |
| `closed` | `مقفل` / `emerald` | `مقفل` / `slate` |
| `reopened` | `معاد فتحه` / `purple` | `معاد فتحه` / `purple` |

The status labels are identical. Only the `closed` tone differs.

`docs/phases/phase-5-payroll/spec.md:33-43` establishes the calendar-month close rule and the status members. It does not prescribe the tone. The emerald P01 treatment communicates a positive completed state; the slate P11 treatment communicates a neutral locked state. The product intent is not documented.

## 2. Inconsistencies

| Vocabulary | Exact difference | Classification |
|---|---|---|
| `UserStatus` | External `deactivated` says `أُنهي`; generic admin says `معطّل` | Plausibly intentional audience/lifecycle copy |
| `UserStatus` | `suspended` amber versus red | Probably accidental or undocumented severity choice |
| `AdvanceStatus` | `requested` and `under_review` are semantically blurred in S01 | Audience simplification, but potentially misleading |
| `AdvanceStatus` | P06/S01 tones differ on three keys | Presentation inconsistency |
| `LeaveRequestStatus` | Requested label differs only | Plausible audience copy |
| `PayslipStatus` | Three labels and the tone model differ | Duplicate operator terminology |
| `AttendanceType` | `شفتات` and `مقطوع` tones are swapped | Accidental |
| `TransitionDayRule` | Three phrasings for `split_at_handover`; two for double shift | Duplicate terminology |
| `AccountingPeriodStatus` | `closed` emerald versus slate | Undocumented presentation choice |

The handoff itself confirms that these differences were surfaced as product decisions rather than mechanically unified:

- `docs/handoffs/2026-09-19-ai-readability-refactor.md:15`
- `docs/handoffs/2026-09-19-ai-readability-refactor.md:33`
- `docs/handoffs/2026-09-19-ai-readability-refactor.md:61`

Those documents do not settle the Arabic terms; they identify the inconsistency.

## 3. Risk level

Overall risk: **medium**.

Concrete failures:

- An employee may interpret `requested` and `under_review` as the same advance state even though the backend distinguishes them.
- An operator may read `موقفة` as a generic stopped payslip, while P04’s `موقوفة للصرف` explicitly indicates a disbursement hold.
- The swapped attendance colors can make a `مقطوع` employee look like a shift worker and vice versa.
- A red `suspended` badge in A18 can imply a stronger block than the amber badge used for the same contract state in A13.
- R11’s `6/6` wording can overstate a particular split shape.

No calculation or authorization branch appears to depend on these labels. The primary risk is operational interpretation and inconsistent support/training language.

## 4. Recommended canonical rule and alternatives

### Recommended rule

Use one semantic registry per contract type with:

1. one canonical key-preserving label set;
2. one semantic tone set;
3. explicit audience aliases only where the business meaning is genuinely different.

Recommended default operator vocabulary:

- `UserStatus.deactivated` → `معطّل`;
- external-representative pages may show `أُنهي` only as an explicitly documented offboarding presentation alias;
- `AdvanceStatus.requested` and `under_review` must remain visibly distinct;
- use `requested=مطلوبة`, `under_review=قيد المراجعة` as the neutral canonical pair;
- use P05’s `بانتظار الموافقة` for operator leave screens, with `قيد المراجعة` permitted as an employee-facing alias;
- use P04’s more descriptive payslip wording: `محسوبة`, `محجوبة`, `معتمدة`, `مُسوّاة`, `موقوفة للصرف`;
- use R02’s general transition wording: `تقسيم عند التسليم`;
- use one attendance-type palette everywhere;
- choose one documented meaning for closed-period tone. Emerald is appropriate for completed/closed; slate is appropriate if the intended meaning is “locked”. Either is defensible, but the rule must be explicit.

Tones should be semantic (`positive`, `pending`, `blocked`, `neutral`) and mapped to visual colors centrally. Page-level color swaps should not define business meaning.

### Alternative 1 — audience-specific labels, shared semantics

Retain employee-friendly wording in S01 and external-representative wording in A18, but require:

- an explicit audience alias table;
- an invariant mapping from every label to the same backend key;
- one shared tone mapping.

Trade-off: preserves natural Arabic UX, but requires copy governance and translation review.

### Alternative 2 — split the contract state

If `deactivated` and “offboarded/terminated” are truly different product states, represent them as separate business states rather than aliases.

Trade-off: more truthful domain modeling, but affects contracts, workflows, database status checks, reporting, and all status filters.

## 5. Files affected if normalised

Contract and shared vocabulary sources:

- `packages/contracts/src/users.ts` — `USER_STATUSES`, `UserStatus`.
- `packages/contracts/src/payroll/enums.ts` — `PAYSLIP_STATUSES`, `ACCOUNTING_PERIOD_STATUSES`, `LEAVE_REQUEST_STATUSES`, `ADVANCE_STATUSES`.
- `packages/contracts/src/common.ts` — `ATTENDANCE_TYPES`.
- `packages/contracts/src/rostering/cycle.ts` — `TRANSITION_DAY_RULES`.
- `app/src/api/identity.ts` — `AdvanceStatus`, `ADVANCE_STATUS_AR`.
- `app/src/lib` if a shared semantic tone/label registry is introduced.

Page maps and consumers:

- `app/src/pages/admin/A13Users.tsx` — `STATUS_LABEL`, `STATUS_TONE`.
- `app/src/pages/admin/A18ExternalUsers.tsx` — `REP_STATUS_LABEL`, `REP_STATUS_TONE`.
- `app/src/pages/employee/E06FinancialAccount.tsx` — advance label/tone rendering.
- `app/src/pages/payroll/P06Advances.tsx` — `STATUS_LABEL`, `STATUS_TONE`.
- `app/src/pages/portal/S01EmployeePortal.tsx` — `LEAVE_STATUS_LABEL`, `LEAVE_STATUS_TONE`, `ADVANCE_STATUS_LABEL`, `ADVANCE_STATUS_TONE`.
- `app/src/pages/payroll/P05Leave.tsx` — leave status labels and tones.
- `app/src/pages/payroll/P02PayrollRun.tsx` — `SLIP_STATUS_LABEL`, inline status tone.
- `app/src/pages/payroll/P04/vocab.ts` — `PAYSLIP_STATUS_AR`.
- `app/src/pages/payroll/P04Payslip.tsx` — payslip status tone rendering.
- `app/src/pages/attendance/T01MonthlyGrid.tsx` — `ATT_TYPE_TONE`.
- `app/src/pages/attendance/T04EmployeeMonth.tsx` — `ATT_TYPE_TONE`.
- `app/src/pages/employee/E01EmployeeList.tsx` — attendance type tones.
- `app/src/pages/employee/E03ContractLinking.tsx` — attendance type tones.
- `app/src/pages/roster/R02Cycles.tsx` — `RULE_LABEL_AR`.
- `app/src/pages/roster/R06Flip.tsx` — `RULE_LABEL_AR`.
- `app/src/pages/roster/R11TransitionDays.tsx` — `RULE_LABEL_AR` and rule tones.
- `app/src/pages/payroll/P01CycleDashboard.tsx` — accounting-period labels/tones.
- `app/src/pages/payroll/P11Close.tsx` — accounting-period labels/tones.

Policy/spec sources that would need recording if a decision is made:

- `docs/phases/phase-1-org-identity-access/spec.md`.
- `docs/phases/phase-2-rostering/spec.md`.
- `docs/phases/DECISIONS.md`.
- `docs/phases/phase-5-payroll/spec.md`.
- `docs/phases/phase-6-workflow-portals/spec.md`.
- `docs/handoffs/2026-09-19-ai-readability-refactor.md`.

### Open questions

1. Is A18’s `أُنهي` merely audience copy for `deactivated`, or does the product owner want a separately reportable offboarded state?
2. Should employee advances visibly distinguish “submitted” from “under review”, or is collapsing them an intentional employee UX choice?
3. Which payslip wording is authoritative: P02’s shorter payroll-run terms or P04’s more descriptive payslip terms?
4. Is `closed` intended to mean “successfully completed” or “locked against editing”? That determines emerald versus slate.
5. Is R11’s `6/6` phrase a universal business rule or only a specific transition configuration?

---

# Topic 2 — Reject/reason-code modal requiredness

## 1. Current behaviour

### Shared database and audit rails

The reason-code table is defined in `api/db/migrations/0004_audit.sql:22-33`:

```sql
reason_code (
  id,
  legal_entity_id NOT NULL,
  domain NOT NULL,
  code NOT NULL,
  name_ar NOT NULL,
  name_en,
  requires_note BOOLEAN NOT NULL DEFAULT false,
  requires_approval BOOLEAN NOT NULL DEFAULT false,
  retired_at,
  UNIQUE(domain, code)
)
```

The audit table at `api/db/migrations/0004_audit.sql:44-64` stores:

```sql
reason TEXT,
reason_code_id TEXT REFERENCES reason_code(id),
legal_entity_id TEXT NOT NULL
```

The generic override table at `api/db/migrations/0004_audit.sql:75-107` stores:

```sql
reason_code_id TEXT NOT NULL,
note TEXT
```

The exception ledger at `api/db/migrations/0004_audit.sql:130-148` also stores a non-null `reason_code_id` and nullable `note`.

The shared audit writer at `api/src/kernel/audit/index.ts:245-332` rejects sensitive writes without a nonblank free-text reason:

```text
السبب مطلوب لإجراء حساس: ${entityType}.${action}
```

The generic override transition at `api/src/kernel/audit/index.ts:396-451` requires a nonblank decision reason and returns:

```text
سبب القرار مطلوب
```

Important observed fact: `reason_code.requires_note` is not a universal server-side rule. It is directly enforced in workflow rejection and read by T08’s UI, but several other services do not look it up.

### Core flow matrix — UI and contracts

| Screen/action | UI requiredness, gate, and refusal | Request body and contract |
|---|---|---|
| C01/C02 client-station reject | `useReasonCodes('workflow')`; empty placeholder; reject button disabled until `reason_code_id`; note optional in UI; no page-local Arabic refusal string because the button is disabled. | `{station_id, reason_code_id, note: trim || null}`. `packages/contracts/src/workflow/action.ts:132-140`: `reason_code_id: id`, `note: z.string().max(1000).nullable().default(null)`. |
| C01/C02 batch workflow action | Free-text `reasonGiven`; at least three characters; no reason code. | `packages/contracts/src/workflow/batch.ts:42-61`: `reason: reasonText`; `packages/contracts/src/common.ts:104-109`: `z.string().min(3).max(1000)`. |
| A17 OT authorisation revoke | `useReasonCodes('overtime_authorization')`; empty placeholder; button disabled until code; note optional. | `{reason_code_id, note: trim || null}`. `packages/contracts/src/attendance/authorisation.ts:269-274`: `reason_code_id: id`, `note: reasonText.nullable().default(null)`. Supplied notes therefore have a three-character minimum. |
| P11 reopen period | Code is required and button is disabled until state contains a code. The select has no empty `<option>`; React state starts empty, so the first catalogue row is visually presented but not necessarily deliberately selected. | `{reason_code_id, note}`. `packages/contracts/src/payroll/periods.ts:53-69`: `reason_code_id: id`, `note: z.string().max(1000).nullable().default(null)`. |
| P11 override close blocker | Select allows `— بلا سبب —`; button is gated only by pending state, so code and note can both be absent in the UI. No local Arabic refusal. | `{queue_item_id, reason_code_id: code || null, note: trim || null}`. Local controller schema `api/src/money/payroll/payroll-period.controller.ts:57-71` requires code OR note. |
| P04 propose override | Reason-code select is required; `useReasonCodes()` has no domain argument; note optional. | `packages/contracts/src/payroll/overrides.ts:42-47`: `reason_code_id: id`, `note: z.string().max(1000).nullable().default(null)`. |
| P04 void override | `VoidOverrideModal`; payroll reason-code list; placeholder; button disabled until code; note optional. | `packages/contracts/src/payroll/overrides.ts:109-123`: `reason_code_id: id`, `note: z.string().max(1000).nullable().optional()`. |
| P04 apply override | Free-text reason is required by button gate: `applyReason.trim() !== ''`. | `{reason}`. Contract allows `reason: z.string().max(1000).optional()`, but the generic backend requires nonblank text. |
| P04 approve override | No reason modal; hook sends `{}`. | Approve contract permits optional reason. Backend supplies a default reason. |
| E05 duplicate merge | Code, nonblank note, and acknowledgement checkbox are all required before the button enables. No local refusal string; the control remains disabled. | `{a,b,survivor,reason_code_id,note,preview_hash}`. `packages/contracts/src/identity.ts:521-533`: `reason_code_id: id`, `note: reasonText.nullable().default(null)`, where `reasonText` is `.min(3).max(1000)`. |
| P10 hold disbursement | Code select has placeholder; hold button disabled until explicit local state contains a code. Code-only. | `{reason_code_id}`. `packages/contracts/src/payroll/payments.ts:40-45`: strict object with `reason_code_id: id`. |
| P10 recall payment file | Recall button is not disabled for missing reason. `reasonId()` silently falls back to `reasonCodes[0]?.id || ''`; therefore the first code can be submitted without deliberate selection, or an empty string can be submitted when the catalogue is empty. | `{reason_code_id}`; same strict schema as hold. |
| T07 defer review item | Date is required; first reason code is selected by default; `deferReady` requires catalogue loaded, effective reason nonempty, date nonempty, and not pending. Note field exists but is not sent. | `{until: untilDate.toISOString(), reason_code_id}`. `packages/contracts/src/attendance/queue.ts:544-564`: both fields required; no note field. |
| Midnight PH choice | No empty option; `effectiveReason` falls back to the first reason code. The action can therefore be enabled with the first catalogue row without explicit selection. Note is always `null`. | `{chosen_source, reason_code_id, note: null}`. `packages/contracts/src/classification/api.ts:384-393`: code required, note `z.string().max(1000).nullable().default(null)`. |
| T08 attendance adjustment | Code required. Note required when `kind === 'discretion'` or selected reason row has `requires_note=true`. Exact local refusal: `هذا التعديل يتطلب ملاحظة موثّقة قبل الحفظ.` | `{kind,to_seconds/in_at/out_at,reason_code_id,note,override_id,expected_version}`. `packages/contracts/src/attendance/record.ts:422-520`: `reason_code_id: id`, `note: reasonText.nullable().default(null)`; refinement requires note for discretion. |
| P08 social-security warning acknowledgement | Code required; note optional; button disabled until code. | `{reason_code_id, note}`. `packages/contracts/src/payroll/ss.ts:26-40`: code required, nullable max-1000 note. |
| P08 social-security override | Code required; note optional; button disabled until code. | `{pot, coverage_basis, reason_code_id, note}`; same code/note shape in `packages/contracts/src/payroll/ss.ts:26-40`. |
| P06 advance write-off | Reason code and second approver both required; note is always sent as `null`; button disabled until both are selected. | `{reason_code_id, second_approver_id, note: null}`. `packages/contracts/src/payroll/advance.ts:137-143`: code and second approver IDs required; note nullable max 1000. |

### Core flow matrix — server validation and persistence

| Flow | Server validation and exact refusal | Persistence and audit |
|---|---|---|
| C01/C02 reject | `api/src/surfaces/workflow/approval.service.ts:120-165` resolves the code by ID, caller legal entity, and `retired_at IS NULL`. Missing code → 422 `سبب الرفض غير موجود` / `مرجع غير صالح في طلب الرفض`. If the selected row has `requires_note=true` and note is null or trimmed below three characters → 422 `يلزم بيان مع هذا السبب`, field message `هذا السبب يتطلب بياناً`. | `approval_action` stores reject decision, `reason_code_id`, and note; `client_approval` moves to rejected and stores last reason code. `api/db/migrations/0601_approval_chains.sql` requires a reason code for reject actions. |
| Batch workflow action | Contract validation rejects a reason shorter than three characters. No separate page-local Arabic refusal was found. | `batch.service.ts:341-356` stores free-text batch reason. Individual actions created by the batch do not necessarily carry a reason code. |
| A17 revoke | `api/src/operations/attendance/authorisation/overtime-authorization.service.ts:200-279` checks the code in the caller’s legal entity. Missing code → 422 `سبب الإلغاء غير موجود`, wrapped as `مرجع غير صالح في طلب إلغاء التفويض`. It does not check `retired_at` or `requires_note`. Wrong source state → 409, e.g. authorisation is not approved. | `0303_overtime_authorization.sql:63-67` has non-null revoke code and nullable revoke note. Service updates `revoke_reason_code_id`, `revoke_note`, actor/time, and writes an audit event. |
| P11 reopen | `periods.service.ts:229-285` requires closed status and defensively rejects missing code with 422 `رمز سبب إعادة الفتح مطلوب`. | Accounting period stores `reopen_reason_code_id`. `writePeriodAudit()` receives the code but not `input.note`; the note accepted by the contract/UI is not persisted in the period or audit event. This is a concrete data-loss inconsistency. |
| P11 blocker override | Controller schema rejects both-null with English Zod message `a reason_code_id or a note is required (BR-16)`. Service repeats the rule with Arabic `سبب تجاوز البند الحاجب للإقفال مطلوب (رمز سبب أو ملاحظة)`. Note-only requests are converted to reserved `RC-P07`, marked `requires_note=true` and `requires_approval=true`. | Creates an override, runs approve/apply, and the override ledger trigger creates an exception ledger entry. |
| P04 propose | Generic override service requires a code at proposal; the UI requires it. The unscoped catalogue means the UI may offer codes outside the intended domain. | Override row stores code/note. |
| P04 void | Generic void path updates `void_reason_code_id`. It does not emit a separate generic audit event; the override/ledger trigger writes the reversal ledger entry using the void code and original note. | Database requires override `reason_code_id` and stores nullable note; ledger reversal is append-only. |
| P04 apply | Generic transition returns 422 `سبب القرار مطلوب` when the reason is blank. | Applies override and writes audit event with the free-text decision reason and reason code where available. |
| P04 approve | `api/src/money/payroll/overrides/service.ts:689-705` defaults missing reason to `اعتماد تجاوز الرواتب`, so the server never sees a missing decision reason. | Audit contains the canned reason. This may be intentional but is invisible to the operator. |
| E05 merge | Merge service requires a nonempty code and returns `سبب الدمج مطلوب — الدمج إجراء حساس`. The shared sensitive audit writer additionally requires a nonblank note and returns `السبب مطلوب لإجراء حساس: person.merge`. | `person_merge` stores non-null code and nullable note (`0103_identity.sql:222-231`). Audit event stores note as `reason` and code as `reason_code_id`. The acknowledgement checkbox is UI-only. |
| P10 hold | Contract requires code. Service creates suspense balance, changes instruction to held, and writes held code. No note or `requires_note` check is performed. | `0510_settlement_and_payment.sql:123-159` checks that a held instruction has holder/time/reason code. Audit helper writes an event, but passes `reasonCodeId: null`; the business row retains the code. |
| P10 recall | Contract/DB require a code, but the UI can send the first fallback or `''`. No page-local Arabic refusal was found for the empty case; invalid input reaches standard 422/DB validation. | `payment_file.recall_reason_code_id` is required when file status is recalled (`0510...:210-234`). File and instructions are updated and audited; audit event again may have a null `reason_code_id` while the file row stores the code. |
| T07 defer | Backend explicitly does not check `reason_code.requires_note`; `queue.service.ts:203-228` states that the schema has no note and migration 0302 has nowhere to store one. | Queue item stores `deferred_until` and `defer_reason_code_id`; no note. Audit event carries action reason text but not the defer code as `reason_code_id`. |
| Midnight decision | `midnight-decision.service.ts:202-217,525-543` resolves the code within the legal entity. Missing code → 422 `رمز السبب غير موجود في الكيان القانوني نفسه`. It does not check `retired_at` or `requires_note`. | `midnight_ph_decision.reason_code_id` is non-null, note nullable (`0402_midnight_ph_decision_and_runs.sql:61-63`). Queue resolution and audit are also updated. |
| T08 adjustment | Contract refinement requires a note for `discretion`; database CHECK at `0301_attendance_record.sql:195-197` requires both code and note for discretion. The backend does not independently query the selected reason’s `requires_note`; the catalog-dependent rule is UI-only. | `attendance_adjustment` stores code/note and audit stores the note as reason. |
| P08 acknowledgement | Missing code returns 422 `إقرار تحذير الوعاء يتطلب سبباً`. | Warning row stores code and acknowledgement time/by. Note is not stored in the social-security assessment row; it is passed to the audit event. |
| P08 override | Generic override path stores code/note and uses generic override/ledger rules. No `requires_note` enforcement was found. | Override table and exception ledger. |
| P06 write-off | Recovery service enforces second approver and distinct actor rules. It does not explicitly resolve the code against legal entity/retirement/`requires_note` before update; database FK provides the basic existence check. | Recovery row stores write-off code and second approver; recovery event stores nullable note; generic override path creates ledger effects. |
  
## Adjacent reason-bearing actions found

These are outside the narrow reject/revoke/void/hold/reopen/override/defer list, but they collect the same reason data and affect the policy decision.

| Screen/action | UI and contract | Backend/persistence |
|---|---|---|
| R06 roster flip / reopen affected days | `app/src/pages/roster/R06Flip.tsx:142,249`; `reasonGiven()` requires at least three characters. Preview body uses `reasonText`; confirm body uses `z.string().max(1000)` in `packages/contracts/src/rostering/flip.ts:31-59`. | `flip/confirm.ts:244-313` trims and places the reason into flip event, assignment history, and audit. Preview has a three-character floor; confirm schema alone does not, so direct confirm callers can be less constrained. |
| T01 paste/apply attendance override | `PasteConfirmModal.tsx:75-101,178`; code is effectively mandatory, with exact local refusal `اختر رمز السبب قبل التطبيق — إلزامي (§2.8)`. Code select defaults visually to first row. Note is only conditionally required by hint; apply button is not disabled for missing note. | `applyPasteSchema` at `packages/contracts/src/attendance/grid.ts:573-584` requires code, nullable `.min(3).max(1000)` note, and expected change count. `paste.service.ts:545-650` returns 422 `بعض الخلايا تتجاوز ما سجّله الجهاز وتحتاج تعليلًا ضمن سقف BR-16` when discretion cells have no note. It writes adjustments/manual entries and audit rows. |
| T03 weekly attendance edit | Existing-record adjustment requires code; handler refusal is `اختر رمز السبب`; note optional for correction. First code is used as fallback. | Uses `adjustRecordSchema` and `manualEntrySchema`; adjustment persistence is `attendance_adjustment`, with audit. Discretion still requires note through the shared contract/database rule. |
| T06 punch inspector manual pairing | Code is required; first code is fallback; note optional. Missing code produces `اختر رمز السبب`. | `manualPairSchema` at `packages/contracts/src/attendance/punch.ts:876-896` requires code and nullable note. `punches.service.ts:276-326` stores code/note on `punch_pair`, writes `cleaning_action`, and closes the related queue item. |
| E03 contract close | Reason-code select is marked required, but the submit button is gated only by pending state; no local missing-code refusal. | `closeContractSchema` at `packages/contracts/src/identity.ts:399-404` requires code and nullable note. Contract service stores `closed_reason_code_id` and audits the note. |
| E07 onboarding reject | UI guard requires three characters and displays exactly: `السبب مطلوب — ثلاثة أحرف على الأقل، فالمهندس في الموقع يحتاج أن يعرف ماذا يصوّر من جديد.` | `packages/contracts/src/onboarding.ts:293-300` uses `reasonText`; backend `onboarding.errors.ts:26-37` returns `السبب مطلوب لهذا الإجراء: onboarding.reject`; migration `0104_person_adjacent.sql:84-99` requires rejection reason when status is rejected. |
| A18 delegation revoke | `reasonGiven()` required; button disabled until three-character reason; free text only. | `packages/contracts/src/users.ts:430-438` uses `reasonText`; `delegation.service.ts:380-401` calls `requireReason()` and persists `revoked_reason`; migration `0105_iam_completion.sql:102-111` checks revoked rows have a reason. |
| A13 user deactivate | Free-text reason, three-character floor, disabled button. | `deactivateUserSchema` uses `reasonText` (`packages/contracts/src/users.ts:241-247`); `user_account.deactivation_reason` is required when status is deactivated (`0005_iam.sql:41-53`); sessions are revoked and audit is written. |
| A18 external-user offboard | Free-text reason, three-character floor, disabled button. | `offboardUserSchema` uses `reasonText` (`packages/contracts/src/users.ts:252-275`); `external_user_link.offboarded_reason` is required when offboarded (`0105_iam_completion.sql:67-70`); service writes offboarding/audit state. |
| P13 internal-transfer void | Modal marks reason required but submit is not locally disabled for short/empty text; body sends `{reason: voidReason.trim()}`. | `packages/contracts/src/payroll/transfer.ts:79-81` requires `reasonText`; transfer service persists void reason and audit. Database requires a reason for voided transfer. This is a UI/server gate mismatch. |
| A13 grants editor | Free-text reason is required for role/scope changes; button uses `reasonGiven()`. | `packages/contracts/src/users.ts:289-324` uses `reasonText`; backend sensitive grant path audits the reason. |
| E10 end-of-service termination | The screen starts with a predefined free-text reason and sends `{termination_date, reason_code_id:null, note:reason}`. It has no reason-code lookup. | `terminatePreviewSchema` at `packages/contracts/src/payroll/eos.ts:43-48` permits nullable code and nullable note with no `.min()`. The service at `api/src/money/payroll/eos/service.ts:372-401` returns a settlement preview and does not require, persist, or audit the reason. This is a separate sensitivity gap, although the action is termination rather than one of the handoff verbs. |

## 2. Inconsistencies

### Actual policy families

| Policy | Flows |
|---|---|
| Code required; note optional unless a code-specific rule applies | C01/C02 reject, A17 revoke, P04 void, P08 acknowledgement/override, E03 close |
| Code only | P10 hold/recall, T07 defer, Midnight PH choice, P06 write-off |
| Free-text reason, minimum three characters | C01/C02 batch action, R06 flip, A13 deactivation/grant changes, A18 offboard/delegation revoke, E07 reject, P13 void |
| Code OR note | P11 close-blocker override |
| Code + note + acknowledgement | E05 merge |
| Code + conditional note | T08 adjustment, T01 paste/apply, shared discretion path |
| System-generated reason | P04 approve |
| Reason accepted but not persisted | P11 reopen note |
| Reason UI displayed but discarded | T07 defer note |
| First catalogue option silently used | P10 recall, Midnight choice, several attendance editors |
| Catalogue `requires_note` enforced only in UI | T08, and partly attendance paste; not consistently enforced server-side |

### Accidental differences

These are not merely different business policies; they allow the UI and server to disagree:

1. **Workflow reject note mismatch**  
   C01/C02 allow the note to be empty even when the selected reason code has `requires_note=true`; the server then returns 422.

2. **P11 blocker override mismatch**  
   The UI allows both code and note to be empty, while both controller and service reject it.

3. **P10 recall mismatch**  
   The server contract requires a reason code, but the recall button is not disabled for an empty selection and the body silently falls back to the first code.

4. **T08 `requires_note` mismatch**  
   The UI reads the catalogue flag, but the server does not. A direct caller can submit a selected code whose catalogue row requires a note without one, unless the adjustment is `discretion`.

5. **E05 contract drift**  
   UI and the sensitive audit writer require a note; the shared contract declares it nullable.

6. **P11 reopen note loss**  
   The UI and contract accept a note, but the service passes only the code to period persistence/audit.

7. **P13 void mismatch**  
   The contract/server require `reasonText`, but the UI sends trimmed text without a local minimum-length gate.

8. **E03 close mismatch**  
   The code field is visually required, but the submit control does not enforce it locally.

9. **R06 confirm mismatch**  
   Preview uses the three-character `reasonText` floor; confirm’s schema is only `.max(1000)`, leaving a shorter direct confirm request possible.

10. **Unscoped P04 reason catalogue**  
    The top override modal calls `useReasonCodes()` without a domain, while other flows scope codes by domain.

11. **Audit code omission in disbursement/defer paths**  
    Business rows store reason codes, but the audit writer is often called with `reasonCodeId: null`.

### Plausibly intentional differences

These are supported by domain structure or storage design:

- P10 hold/recall are code-only because their database state checks require a code and have no note column.
- T07 defer is code-only because the contract and migration intentionally have no defer-note field.
- Midnight choice is code-only because the decision row makes the code mandatory and note nullable.
- P06 write-off requires a second approver because it is a recovery/override operation, not an ordinary note-taking action.
- E05 acknowledgement is a deliberate additional human-confirmation control, although the server does not enforce it.
- P04 approve’s canned audit reason may be intentional if approval is treated as an actor/action event rather than an operator explanation.

## 3. Risk level

Overall risk: **high**.

Concrete failures:

- A user can submit from the UI and receive a server 422 because a selected reason code requires a note.
- A recall can be recorded under the first reason code without deliberate selection.
- A period reopen note can be entered and then silently disappear from the audit trail.
- A direct caller can bypass catalog-level `requires_note` behavior on T08.
- A transfer-void modal can submit whitespace or a one-character reason that the contract rejects.
- Audit reports may show a reason code in the business row but no `reason_code_id` in the corresponding `audit_event`.
- E05’s contract communicates a weaker rule than the UI and sensitive audit layer actually enforce.

This topic affects auditability, user trust, and the ability to explain or reverse sensitive payroll and attendance operations.

## 4. Recommended canonical rule and alternatives

### Recommended rule

Treat reason policy as two independent decisions per action:

1. Is a reason code required?
2. Is a note required:
   - always;
   - when the selected code’s `requires_note` is true;
   - for a specific action such as discretion;
   - never because the domain has no note persistence?

The server should be the policy authority. The UI should reflect that policy, but the product should retain domain-specific workflows rather than forcing every action into one generic modal.

Recommended policy decisions:

- Workflow station reject: code required; note required when the selected code requires it.
- Batch workflow action: free-text reason, minimum three characters; no reason code unless reporting needs it.
- Payroll period reopen: code required; if the UI accepts a note, the note must be retained in audit. Otherwise, remove the note from the product rule.
- Close-blocker override: code OR note, with the reserved code behavior documented.
- P04 void: code required; note optional.
- P04 approve: canned reason is acceptable only if product explicitly accepts system-generated explanations.
- P10 hold/recall: code required; no silent first-code fallback.
- T07 defer and Midnight decision: code required; note omitted unless the domain gains a persisted note field.
- T08 and paste/discretion: code and note required for discretion; decide whether `requires_note` is a universal server rule or only a UI hint.
- E05 merge: code, note, and acknowledgement are all required; the contract should express the same rule as the UI if the product considers it authoritative.
- A17 revoke, P08 acknowledgement/override, E03 close: code required; note optional unless a documented domain rule says otherwise.
- Free-text sensitive actions: use one shared minimum of three trimmed characters.

The canonical audit rule should also decide whether every event carries both:

```text
reason_code_id
reason/free-text note
```

or whether code-only actions intentionally leave `audit_event.reason_code_id` null.

### Alternative 1 — universal catalogue policy

Make every sensitive action require:

- a legal-entity-valid, active reason code;
- a note only when `requires_note=true`;
- shared server validation.

Trade-off: consistent reporting and easier UI generation, but it would change intentionally code-only domains such as defer, recall, and Midnight choice.

### Alternative 2 — action-specific policy registry

Keep the domain differences but define a server-readable policy table:

```text
action
reason_code_required
note_policy = never | optional | code_conditional | always
minimum_note_length
persist_note
audit_code_required
```

Trade-off: most expressive and safest for the current system, but adds policy-management overhead.

### Alternative 3 — free-text-only sensitive audit

Use a minimum three-character free-text reason for every sensitive action and make reason codes optional metadata.

Trade-off: simpler UI and fewer catalogue mismatches, but weaker reporting, weaker legal-entity scoping, and less stable analytics.

## 5. Files affected if normalised

### Front-end flow files

- `app/src/pages/portal/C01ClientDaily.tsx` — station reject and batch reason gates.
- `app/src/pages/portal/C02ClientMonthly.tsx` — station reject and batch reason gates.
- `app/src/pages/admin/A17OtAuthorisations.tsx` — revoke modal.
- `app/src/pages/payroll/P11Close.tsx` — reopen and blocker override.
- `app/src/pages/payroll/P04/Overrides.tsx` — propose, void, apply, approve.
- `app/src/pages/employee/E05DuplicateMerge.tsx` — merge note and acknowledgement.
- `app/src/pages/payroll/P10Disbursement.tsx` — hold and recall selection/fallback.
- `app/src/pages/attendance/T07ReviewQueues.tsx` — defer code/date/note handling.
- `app/src/pages/attendance/queue-payloads/MidnightPhChoice.tsx` — first-code fallback and note.
- `app/src/pages/attendance/T08Adjustments.tsx` — `noteMandatory`, `canSubmit`, refusal copy.
- `app/src/pages/payroll/P08SocialSecurity.tsx` — acknowledgement and override.
- `app/src/pages/payroll/P06Advances.tsx` — write-off code/approver.
- `app/src/pages/payroll/P13Transfers.tsx` — void reason gate.
- `app/src/pages/employee/E03ContractLinking.tsx` — contract close reason gate.
- `app/src/pages/employee/E07FieldOnboarding.tsx` — onboarding rejection.
- `app/src/pages/roster/R06Flip.tsx` — free-text reason and preview/confirm floor.
- `app/src/pages/attendance/T01/PasteConfirmModal.tsx` — paste reason/note gate.
- `app/src/pages/attendance/T03WeeklySheet.tsx` — adjustment modal.
- `app/src/pages/attendance/T06PunchInspector.tsx` — manual pairing.
- `app/src/pages/admin/A13Users.tsx` — deactivation and grants.
- `app/src/pages/admin/A18ExternalUsers.tsx` — offboarding.
- `app/src/pages/admin/A18/Delegations.tsx` — delegation revoke.
- `app/src/pages/admin/A13/GrantsEditor.tsx` — role/scope reason.
- `app/src/pages/employee/E10EndOfService.tsx` — termination reason behavior.
- `app/src/lib/reason-text.ts` — shared free-text minimum helper.
- The corresponding API hook files under `app/src/api/` for workflow, authorisations, payroll periods, overrides, disbursement, queues, classification, attendance, social security, advances, transfers, identity, onboarding, and EOS.

### Contract files

- `packages/contracts/src/common.ts` — `reasonText`.
- `packages/contracts/src/workflow/action.ts`.
- `packages/contracts/src/workflow/batch.ts`.
- `packages/contracts/src/attendance/authorisation.ts`.
- `packages/contracts/src/payroll/periods.ts`.
- `packages/contracts/src/payroll/overrides.ts`.
- `packages/contracts/src/identity.ts`.
- `packages/contracts/src/payroll/payments.ts`.
- `packages/contracts/src/attendance/queue.ts`.
- `packages/contracts/src/classification/api.ts`.
- `packages/contracts/src/attendance/record.ts`.
- `packages/contracts/src/payroll/ss.ts`.
- `packages/contracts/src/payroll/advance.ts`.
- `packages/contracts/src/payroll/transfer.ts`.
- `packages/contracts/src/rostering/flip.ts`.
- `packages/contracts/src/attendance/grid.ts`.
- `packages/contracts/src/attendance/punch.ts`.
- `packages/contracts/src/onboarding.ts`.
- `packages/contracts/src/users.ts`.
- `packages/contracts/src/payroll/eos.ts`.

### Back-end files

- `api/src/kernel/audit/index.ts` — audit writer and generic override service.
- `api/src/kernel/audit/reason-code.controller.ts`.
- `api/src/surfaces/workflow/approval.service.ts`.
- `api/src/surfaces/workflow/batch.service.ts`.
- `api/src/operations/attendance/authorisation/overtime-authorization.service.ts`.
- `api/src/money/payroll/payroll-period.controller.ts`.
- `api/src/money/payroll/close/periods.service.ts`.
- `api/src/money/payroll/close/support.ts`.
- `api/src/money/payroll/overrides/service.ts`.
- `api/src/kernel/identity/merge/merge.service.ts`.
- `api/src/money/disbursement/instruction.service.ts`.
- `api/src/money/disbursement/file.service.ts`.
- `api/src/operations/attendance/queues/queue.service.ts`.
- `api/src/operations/classification/midnight-decision.service.ts`.
- `api/src/operations/attendance/grid/manual-entry.service.ts`.
- `api/src/operations/attendance/grid/paste.service.ts`.
- `api/src/operations/attendance/ingestion/punches.service.ts`.
- `api/src/money/payroll/ss/assessment.service.ts`.
- `api/src/money/payroll/advances/recovery.service.ts`.
- `api/src/money/payroll/transfers/service.ts`.
- `api/src/operations/rostering/flip/confirm.ts`.
- `api/src/kernel/iam/delegation.service.ts`.
- `api/src/kernel/iam/external.service.ts`.
- `api/src/kernel/identity/onboarding/onboarding.errors.ts`.
- `api/src/kernel/identity/onboarding/onboarding.service.ts`.
- `api/src/kernel/identity/onboarding/onboarding.repository.ts`.
- `api/src/kernel/identity/contract.service.ts`.
- `api/src/money/payroll/eos/service.ts`.

### Migration files

- `api/db/migrations/0004_audit.sql`.
- `api/db/migrations/0005_iam.sql`.
- `api/db/migrations/0009_override_ledger_trigger.sql`.
- `api/db/migrations/0103_identity.sql`.
- `api/db/migrations/0104_person_adjacent.sql`.
- `api/db/migrations/0105_iam_completion.sql`.
- `api/db/migrations/0301_attendance_record.sql`.
- `api/db/migrations/0302_review_queue.sql`.
- `api/db/migrations/0303_overtime_authorization.sql`.
- `api/db/migrations/0402_midnight_ph_decision_and_runs.sql`.
- `api/db/migrations/0507_advances.sql`.
- `api/db/migrations/0508_social_security.sql`.
- `api/db/migrations/0510_settlement_and_payment.sql`.
- `api/db/migrations/0511_internal_transfer.sql`.
- `api/db/migrations/0601_approval_chains.sql`.

### Open questions

1. Is `reason_code.requires_note` intended to be a universal server rule?
2. Should P11 reopen’s note be retained, or should reopen be explicitly code-only?
3. Is the first catalogue option an intentional default or an accidental substitute for explicit selection?
4. Should the E05 acknowledgement be server-enforced, or is it deliberately a UI-only confirmation?
5. Is a canned approval reason in P04 acceptable for audit and user accountability?
6. Should defer and Midnight remain permanently code-only?
7. Is E10 termination intended to be a preview-only action with no persisted reason, or should it become a reasoned sensitive write?

---

# Topic 3 — “Current month” semantics

## 1. Current behaviour

### Front-end definitions

| Usage | Implementation | Local/UTC | Boundary behavior | User-visible dependency |
|---|---|---|---|---|
| Shared `todayIso()` | `app/src/lib/iso-date.ts:1-12` uses `getFullYear()`, `getMonth()`, `getDate()` | Browser local timezone | Local calendar date | Used by E02, E03, P05, R06, A13, and other “as of/today” controls |
| R10 variance | `app/src/pages/roster/R10Variance.tsx:50-58` | Local | Produces local `YYYY-MM`; no local start/end | Default variance period and KPI/filter |
| P07 settlements | `app/src/pages/payroll/P07Settlements.tsx:40-42,82,118` | Local | Current local month used in default and options | Settlement filter and current-period choices |
| P08 social security | `app/src/pages/payroll/P08SocialSecurity.tsx:40-42,64` | Local | Current local `YYYY-MM` | Assessment filter/KPI and warning actions |
| S01 employee portal | `app/src/pages/portal/S01EmployeePortal.tsx:51-55` | UTC | `getUTCFullYear/getUTCMonth` | Default portal month |
| S01 `MonthStepper` | `S01EmployeePortal.tsx:58-81` | UTC date arithmetic | Normalizes to day 1 with `Date.UTC` | Previous/next month for attendance and payslips |
| C02 client monthly | `app/src/pages/portal/C02ClientMonthly.tsx:54-58` | UTC | Default month from UTC instant | Default client monthly view |
| C02 period range | `C02ClientMonthly.tsx:64-71` | Date-only | `date_from=YYYY-MM-01`; `date_to` is last calendar day | Monthly sheet and batch-approval scope |
| C02 `addMonth` | `C02ClientMonthly.tsx:402-405` | UTC | `Date.UTC(..., 1)` avoids day-31 rollover | Previous/next month controls |
| P01 cycle dashboard | `app/src/pages/payroll/P01CycleDashboard.tsx:52-66` | UTC | Integer arithmetic over year/month; current plus previous two months | Payroll matrix window |
| P02 payroll run | `app/src/pages/payroll/P02PayrollRun.tsx:49-56` | UTC | UTC three-month picker window, first-day normalized | Payroll period picker |
| P11 close | `app/src/api/payroll.ts:134-139`, consumed by P11 | UTC | Same three-month window as P02 | Reopen/close period picker |
| P12 settlement assembly | `app/src/pages/payroll/P12SettlementAssembly.tsx:33-34,118` | UTC | `new Date().toISOString().slice(0,7)` | Default settlement-assembly period |
| A18 delegation status | `app/src/pages/admin/A18/Delegations.tsx:150,201` | UTC | `toISOString().slice(0,10)` | Active/upcoming/ended delegation status |
| S01 day comparison | `app/src/pages/portal/S01EmployeePortal.tsx:575` | UTC | UTC date string | Employee portal “today”/day comparison |
| C01 day stepper | `app/src/pages/portal/C01ClientDaily.tsx:432-435` | Local Date | Parses `YYYY-MM-DDT00:00:00`, then `setDate()` | Previous/next day; DST/local-zone dependent |
| T07 defer default | `app/src/pages/attendance/T07/logic.ts:27-30` | Local Date | Local date/time string | Default defer-until timestamp |

### Seed-based “current period”

`packages/seed-data/src/core.ts:226` defines:

```ts
export const CURRENT_PERIOD = { year: 2026, month: 8, label: 'آب 2026' }
```

This is not clock-current. It is a fixed seed/demo period.

Observed consumers:

| Consumer | Source | Effect |
|---|---|---|
| T01 monthly grid | `app/src/pages/attendance/T01MonthlyGrid.tsx:388-392` | Defaults year/month to August 2026 |
| T04 employee month | `app/src/pages/attendance/T04EmployeeMonth.tsx:99-102` | Defaults month to August 2026 |
| T13 roster mismatch | `app/src/pages/attendance/T13RosterMismatch.tsx:49-60` | Defaults filter to `2026-08` |
| T14 roster vs actual | `app/src/pages/attendance/T14RosterVsActual.tsx:153-169` | Defaults filter to `2026-08` |
| A17 OT authorisations | `app/src/pages/admin/A17OtAuthorisations.tsx:18,77-78` | Uses fixed period `2026-08`; dates include `2026-08-26` |
| B03 non-labor billing | `app/src/pages/billing/B03NonLabor.tsx:11,32-33` | Filters seed invoices by `آب 2026` |
| Seed attendance generation | `packages/seed-data/src/attendance.ts:62-63` | Generates seed records for the fixed period |

Other fixed period/date defaults are also present:

- `app/src/pages/payroll/P04Payslip.tsx:54` — `DEFAULT_PERIOD='2026-08'`.
- `app/src/pages/attendance/T08Adjustments.tsx:64-67` — fixed `2026-08`.
- `app/src/pages/attendance/T02DailySheet.tsx:113` — fixed `2026-08-18`.
- T03, T06, and T09 also use fixed August 2026 dates.
- `app/src/pages/roster/R11TransitionDays.tsx:54-55` — fixed floor `2026-06`.

### Month input handlers

The input itself is timezone-neutral; the handler receives a `YYYY-MM` string. The timezone discrepancy comes from the initial value and helper used around it.

| Screen | Source | Initial value | Handler |
|---|---|---|---|
| R03 patterns | `app/src/pages/roster/R03Patterns.tsx:112-118` | Empty | Direct `setPeriod` |
| R09 client declaration | `app/src/pages/roster/R09ClientDeclaration.tsx:243-249` | Empty override | Direct `setPeriodOverride` |
| R10 variance | `R10Variance.tsx:132-138` | Local current month | Direct `setPeriod` |
| R11 transition days | `R11TransitionDays.tsx:124-130` | Fixed `2026-06` floor | Direct update |
| P08 social security | `P08SocialSecurity.tsx:234-236` | Local current month | Direct `setPeriod` |
| P12 settlement assembly | `P12SettlementAssembly.tsx:194-196` | UTC current month | Direct `setPeriod` |
| T13 roster mismatch | `T13RosterMismatch.tsx:139-145` | Seed `2026-08` | Updates only when nonempty |
| T14 roster vs actual | `T14RosterVsActual.tsx:205-211` | Seed `2026-08` | Updates only when nonempty |

### Server authority

The documented business-time authority is explicit:

- `api/src/platform/time.ts:1-40` defines `BUSINESS_TIMEZONE` as `Asia/Amman`, converts instants with `toBusinessDate()`, and derives `today()` from that zone.
- `docs/phases/CONVENTIONS.md:72-75` says all business dates are computed in Asia/Amman, while the database session remains UTC.
- `api/db/migrations/0101_org.sql:115,130-132` uses Asia/Amman as the site/business timezone default.

Server period behavior:

| Server source | Behaviour |
|---|---|
| `api/src/money/payroll/close/support.ts:308-321` | `monthRange()` uses `today().slice(0,7)` when no month is supplied; month range is inclusive by `YYYY-MM` |
| `api/src/money/payroll/close/support.ts:332-350` | Late-day calculations use date-only UTC arithmetic after business-date conversion |
| `api/src/money/payroll/cycles/service.ts:271-286` | `monthOf()` and `monthsBetween()` operate on date-only `YYYY-MM` strings |
| `api/src/operations/attendance/devices/pull.ts:99-101,200-201` | Missing period defaults to `toBusinessDate(now).slice(0,7)` |
| `api/src/operations/attendance/devices/metrics.ts:37-46,395-399` | Current period and bounds use Asia/Amman |
| `api/src/operations/attendance/grid/grid-support.ts:52-67` | Period start is day 1; end is the next month; days-in-month calculated by UTC date-only arithmetic |
| `api/src/operations/attendance/grid/comparison.service.ts:463-469,617-623` | T13/T14 comparison windows use server period bounds |
| `api/src/money/payroll/leave/pay.calculator.ts:66-74` | Month start/end are date-only and end is inclusive |
| `api/src/money/payroll/run/inputs.ts:192-206` | Payroll month end and month arithmetic use date-only UTC arithmetic |
| `api/src/kernel/identity/cohort-source.ts:40-44` | Contract validity uses half-open `[from,to)` intersection |
| `api/db/migrations/0502_accounting_period.sql:1-68` | Accounting periods are calendar months with `year_month`, open/proposed/closed/reopened states |

The server is therefore internally consistent: instant-to-business-date conversion is Amman; calendar-month arithmetic afterward is date-only.

## 2. Concrete disagreements

### Amman boundary

Given:

```text
Local browser time: 2026-09-01 01:30 Asia/Amman
UTC instant:        2026-08-31 22:30Z
```

Results:

| Implementation | Result |
|---|---|
| R10/P07/P08 local `getFullYear/getMonth` | `2026-09` |
| S01/C02/P01/P02/P11/P12 UTC helpers | `2026-08` |
| Server `toBusinessDate(2026-08-31T22:30Z)` in Asia/Amman | `2026-09-01`, therefore `2026-09` |
| `CURRENT_PERIOD` | `2026-08` regardless of clock |

User-visible effect:

- payroll and roster pages using local time open September;
- employee/client portal and P12 open August;
- seed-backed attendance/admin screens remain on August;
- the same user can see different default periods depending on screen.

### Browser west of UTC

Given an America/New_York browser:

```text
Local browser time: 2026-08-31 20:30 EDT
UTC instant:        2026-09-01 00:30Z
```

Results:

| Implementation | Result |
|---|---|
| Local `getFullYear/getMonth` | `2026-08` |
| UTC helpers | `2026-09` |
| Server Asia/Amman business date | `2026-09-01`, therefore `2026-09` |
| `CURRENT_PERIOD` | `2026-08` |

User-visible effect:

- local-time pages open August even though the business date in Amman and server default period are September;
- UTC pages agree with the server;
- `todayIso()` can show August 31 while A18 delegation status uses September 1.

### `todayIso()` versus A18 delegation status

At Amman `2026-09-01 01:30`:

- `todayIso()` returns `2026-09-01`;
- A18’s UTC expression returns `2026-08-31`;
- server business date is `2026-09-01`.

At New York `2026-08-31 20:30`:

- `todayIso()` returns `2026-08-31`;
- A18 UTC expression returns `2026-09-01`;
- server business date is `2026-09-01`.

Delegations can therefore appear active, upcoming, or ended incorrectly around the boundary.

### Month stepping

The listed month steppers are not currently vulnerable to a day-31 skip:

- S01 and C02 normalize to day 1 using `Date.UTC`.
- P01 performs integer year/month arithmetic.
- P02/P11 normalize to day 1 for their picker windows.

The primary month-step risk is not day-31 rollover; it is the disagreement between local time, UTC, Amman business time, and the fixed seed period.

C01’s day stepper is a separate local-date risk because it parses a date-only string into a local `Date` and calls `setDate()`.

### Inclusive/exclusive boundaries

Observed server conventions:

- Date-only month filters commonly use inclusive first/last dates.
- Attendance grid calculations use the calendar last day for date columns.
- Instant windows use `[month start at Amman midnight, next month start)` semantics.
- Contract validity uses half-open `[from,to)` intervals.
- C02 sends `date_from` as day 1 and `date_to` as the last calendar day.

The front-end does not expose a single shared boundary rule; it sends either a month label, an inclusive date range, or an instant depending on the screen.

## 3. Inconsistencies

1. There are at least three dynamic definitions of “current month”:
   - browser-local month;
   - UTC month;
   - server Asia/Amman business month.

2. The fixed seed period `2026-08` is being named and used as `CURRENT_PERIOD`, although it is a demo fixture rather than a current-period authority.

3. P02 and P11 duplicate the UTC three-month calculation in separate locations.

4. `todayIso()` intentionally uses browser-local time, although project conventions say business dates are Asia/Amman.

5. A18 uses raw UTC date slicing for business delegation status.

6. Month inputs are pure strings after user selection, but their initial values derive from incompatible clocks.

7. C02 constructs an inclusive date range while other features send only a period label and rely on server expansion.

## 4. Risk level

Overall risk: **high** at month boundaries and **medium** for fixed seed screens.

Concrete failures:

- A payroll user can open the wrong month at 01:30 in Amman.
- A client monthly approval screen can default to August while payroll and server APIs treat the business period as September.
- Attendance KPIs can be queried for a different period from the screen immediately beside them.
- A settlement assembly action can be initiated for the previous UTC month.
- Delegation status can be wrong for several hours depending on browser timezone.
- Fixed August 2026 screens become stale after the seed period and can look like valid current operational screens.
- A user operating from outside Jordan gets a browser-local “today” that differs from the business date required by payroll and attendance rules.

## 5. Recommended canonical rule and alternatives

### Recommended rule

The canonical operational month should be the server’s Asia/Amman business month.

Recommended semantics:

1. The server supplies the authoritative business date/current period, either in an existing bootstrap/session response or a small read-only context response.
2. Front-end defaults use that server-provided `YYYY-MM`, not browser local time or UTC.
3. Month stepping operates on date-only `YYYY-MM` strings or integer arithmetic; no `Date` object is needed for a month label.
4. `input type="month"` remains a string control.
5. Instant ranges use `[Amman month start, next Amman month start)`.
6. Date-only APIs explicitly document whether `date_to` is inclusive.
7. `CURRENT_PERIOD` is named as seed/demo data and is not treated as “current” outside fixture screens.
8. `todayIso()` should be classified explicitly as either:
   - server business date; or
   - genuinely operator-local date for non-business-local features.

Given the project conventions, payroll, attendance, roster, delegation, and settlement screens should use the business date.

### Alternative 1 — explicit Asia/Amman conversion in the browser

The front end can calculate the current month by converting `Date.now()` into `Asia/Amman` using an explicit timezone-capable date implementation.

Trade-off: avoids an additional API dependency, but duplicates business-time logic in the browser and risks client/server library differences.

### Alternative 2 — UTC everywhere

Use UTC for all current-month defaults.

Trade-off: simple and consistent technically, but incorrect for the documented Asia/Amman business boundary. At 01:30 in Amman on September 1, UTC still says August 31.

### Alternative 3 — preserve local operator time

Keep `todayIso()` and local current-month helpers for all UI defaults.

Trade-off: feels natural for a travelling operator, but it conflicts with the payroll/attendance business authority and produces different results for users in different timezones.

## 6. Files affected if normalised

### Front-end helpers and dynamic defaults

- `app/src/lib/iso-date.ts` — `todayIso`, `toIso`, `addDays`.
- `app/src/pages/roster/R10Variance.tsx` — `currentPeriod`.
- `app/src/pages/payroll/P07Settlements.tsx` — `currentPeriod`, `periodOptions`.
- `app/src/pages/payroll/P08SocialSecurity.tsx` — `currentPeriod`, default period.
- `app/src/pages/portal/S01EmployeePortal.tsx` — `currentMonth`, `shiftMonth`, `MonthStepper`, UTC “today”.
- `app/src/pages/portal/C02ClientMonthly.tsx` — `currentMonth`, `periodRange`, `addMonth`.
- `app/src/pages/payroll/P01CycleDashboard.tsx` — `currentMonth`, `shiftMonth`, `MATRIX_FROM`, `MATRIX_TO`.
- `app/src/pages/payroll/P02PayrollRun.tsx` — `monthsBack`, `PICKER_WINDOW`.
- `app/src/api/payroll.ts` — duplicate `payrollMonthsBack`.
- `app/src/pages/payroll/P11Close.tsx` — period picker consumer.
- `app/src/pages/payroll/P12SettlementAssembly.tsx` — `DEFAULT_PERIOD`.
- `app/src/pages/admin/A18/Delegations.tsx` — UTC `todayIso` and delegation status calculation.
- `app/src/pages/portal/C01ClientDaily.tsx` — local `shiftDay`.
- `app/src/pages/attendance/T07/logic.ts` — local defer-until construction.

### Seed and fixed-period screens

- `packages/seed-data/src/core.ts` — `CURRENT_PERIOD`.
- `packages/seed-data/src/attendance.ts` — default seed generation period.
- `app/src/pages/attendance/T01MonthlyGrid.tsx`.
- `app/src/pages/attendance/T04EmployeeMonth.tsx`.
- `app/src/pages/attendance/T13RosterMismatch.tsx`.
- `app/src/pages/attendance/T14RosterVsActual.tsx`.
- `app/src/pages/admin/A17OtAuthorisations.tsx`.
- `app/src/pages/billing/B03NonLabor.tsx`.
- `app/src/pages/payroll/P04Payslip.tsx`.
- `app/src/pages/attendance/T08Adjustments.tsx`.
- `app/src/pages/attendance/T02DailySheet.tsx`.
- `app/src/pages/attendance/T03WeeklySheet.tsx`.
- `app/src/pages/attendance/T06PunchInspector.tsx`.
- `app/src/pages/attendance/T09Unresolved.tsx`.
- `app/src/pages/roster/R11TransitionDays.tsx`.

### Month-input screens

- `app/src/pages/roster/R03Patterns.tsx`.
- `app/src/pages/roster/R09ClientDeclaration.tsx`.
- `app/src/pages/roster/R10Variance.tsx`.
- `app/src/pages/roster/R11TransitionDays.tsx`.
- `app/src/pages/payroll/P08SocialSecurity.tsx`.
- `app/src/pages/payroll/P12SettlementAssembly.tsx`.
- `app/src/pages/attendance/T13RosterMismatch.tsx`.
- `app/src/pages/attendance/T14RosterVsActual.tsx`.

### Server authority and contracts

These are the authoritative files that would be involved if the server/date contract were changed or exposed to the front end:

- `api/src/platform/time.ts` — `BUSINESS_TIMEZONE`, `toBusinessDate`, `today`.
- `api/src/money/payroll/close/support.ts` — `monthRange`, `daysLate`, date arithmetic.
- `api/src/money/payroll/cycles/service.ts` — `monthOf`, `monthsBetween`.
- `api/src/operations/attendance/devices/pull.ts` — current-period defaults.
- `api/src/operations/attendance/devices/metrics.ts` — period bounds.
- `api/src/operations/attendance/grid/grid-support.ts` — `periodBounds`.
- `api/src/operations/attendance/grid/comparison.service.ts` — T13/T14 KPI windows.
- `api/src/money/payroll/leave/pay.calculator.ts` — inclusive month dates.
- `api/src/money/payroll/run/inputs.ts` — payroll month boundaries.
- `api/src/kernel/identity/cohort-source.ts` — half-open validity intervals.
- `api/db/migrations/0502_accounting_period.sql` — calendar-month period authority.
- A shared contract/bootstrap response under `packages/contracts/src/**` if the server exposes `business_today` or `current_period`.

### Open questions

1. Should the server expose `business_today`/`current_period`, or should the browser calculate Asia/Amman locally?
2. Are T01/T04/T13/T14/A17/B03 intentionally frozen demo screens, or are they expected to behave as live operational screens?
3. Should `todayIso()` remain operator-local for any features, or should all business-facing uses move to the Amman date?
4. Is C02’s `date_to` contract explicitly inclusive for every monthly endpoint?
5. Should P02 and P11 share one period-window authority, or is their different screen behavior intentional?

---

# Executive summary

1. **Status vocabulary:** the contract enums are mostly sound, but page-level Arabic labels and tones diverge. The highest semantic issue is advances: S01 blurs `requested` and `under_review`. Payslip terminology and attendance colors are duplicate operator mappings. A18’s `أُنهي` may be intentional external-offboarding language, but that decision is undocumented.

2. **Reason requiredness:** the four broad policy families are real—code-only, free-text, code-or-note, and code-plus-note—but the UI/server boundary is inconsistent. The highest risks are workflow reject notes, P11 blocker overrides, P10 recall fallback, T08’s UI-only `requires_note`, P11 note loss, and P13’s missing local minimum-length gate.

3. **Current month:** the front end uses browser-local time, UTC, and a fixed August 2026 seed period. The server uses Asia/Amman. At `2026-09-01 01:30` in Amman, local pages show September while UTC pages show August; a west-of-UTC browser produces the reverse disagreement.

4. **Recommended product authority:** use one semantic status registry, an explicit per-action reason policy, and the server’s Asia/Amman business period as the operational current-month authority.

5. **Do not erase intentional domain differences:** employee-facing wording, external-representative wording, code-only defer/recall flows, batch free-text reasons, and merge acknowledgement can remain different if those choices are recorded as explicit product rules.

6. **Owner decisions still required:** external offboarding wording, canonical payslip terms, universal versus domain-specific `requires_note`, whether P11 notes must persist, whether first reason-code defaults are permitted, and whether fixed August screens are demo-only or operational.