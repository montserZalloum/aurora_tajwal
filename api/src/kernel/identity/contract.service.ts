import {
  CONTRACT_ALLOWANCE_SCOPE_LABEL_AR,
  DOMAIN_ERROR_CODES,
  DomainError,
  contractShapeIssues,
  type AmendContractAllowanceInput,
  type AmendContractInput,
  type CloseContractInput,
  type ContractAllowanceReadRow,
  type CorrectContractDeviceWorkCodeInput,
  type ContractOverlapRef,
  type CreateContractAllowanceInput,
  type CreateContractInput,
  type EmploymentContractRow,
  type EndContractAllowanceInput,
  type VoidContractAllowanceInput,
  type FieldError,
  type SetPrimaryContractInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import { createAuditWriter } from '../audit/index.js'
import { project, type ScopeContext } from '../iam/index.js'
import type {
  ContractAllowanceAmendResult,
  ContractAmendResult,
  ContractDeviceWorkCodeCorrectionResult,
  ContractDeviceWorkCodeHistoryEntry,
  ContractDeviceWorkCodeReprocessOutcome,
  ContractRateCorrectionResult,
  ContractListQuery,
  ContractService,
  ContractWarning,
  ContractWriteResult,
  ListResult,
} from './index.js'
import { assertNoClosedPeriodOver } from './closed-period-guard.js'
import { contractChangeHooks } from './contract-change-hooks.js'
import { deviceWorkCodeCorrectionHooks, type DeviceWorkCodeCorrectionEvent } from './device-work-code-correction-hooks.js'
import { assertPayKindAllowedForFlaggedPerson } from './fingerprint-exempt-write-guard.js'
import { COHERENT_WORK_PACKAGE_FROM, COHERENT_WORK_PACKAGE_WHERE } from './work-package-coherence.js'
import {
  clearOtherPrimaries,
  closeContractAllowance,
  closeContractRow,
  moveAllowancesAndLeaveToSuccessor,
  moveDaysToSuccessor,
  findOverlappingAllowance,
  findOverlappingContracts,
  findOverlapsForContracts,
  findSamePostOverlap,
  insertContract,
  insertContractAllowance,
  listContractAllowances,
  listContracts,
  listContractsForPerson,
  listContractsForPersonPage,
  mapContractAllowanceRow,
  mapContractRow,
  lockContractRow,
  markPrimary,
  readContractAllowanceOrThrow,
  readContractRowOrThrow,
  readPersonStatus,
  readScopedContractRowOrThrow,
  setPersonPrimaryContract,
  updateContractFromStart,
  updateContractDeviceWorkCode,
  voidContractAllowance,
  type ContractDbRow,
} from './contract.repository.js'

/**
 * `ContractService` — employment contracts (P1-T06, spec §1.2 and §2.2, FR-EMP-2,
 * FR-EMP-6, FR-EMP-8, cases A2, A3, A4, A7, A8, A9).
 *
 * There is deliberately NO general `update()`, and that absence is the refusal (A9). A title,
 * grade or rate change is `amend` — dated, close plus successor, in one transaction — with
 * N-6's narrow, audited first-day correction for an erroneous pay rate while its period is open; and
 * a one-off deviation from the contract's rate is an `override` in kernel/audit with a
 * computed value, an applied value, a reason code and an approver. نورالدين's contract
 * says forty; the hand-written sheet paid twenty; an in-place `PUT` would have made the
 * second number true and the decision unreachable.
 *
 * The three refusals this file owns, and where each of them actually lives:
 *
 *   **A draft person holds no contract** (FR-EMP-8). 0106's trigger is the guarantee — it
 *   covers the seed, bulk mobilization, an import and phase 3's sync replay, none of which
 *   goes near a screen. The check below is what makes the REFUSAL legible to E-3 and E-8
 *   instead of arriving as a raw `restrict_violation`, and it writes nothing and promotes
 *   nobody on its way past: approval is HR's act, and a service that promoted a man in
 *   order to give him a contract would have made FR-EMP-8 unenforceable from inside.
 *
 *   **The same post twice** is refused by `employment_contract_no_same_post_overlap`, a
 *   GiST exclusion, so a write path that forgot to look still cannot insert it. This file
 *   only translates the 23P01 into a 409 that NAMES the overlapping row — «مع أي عقد؟» is
 *   the reviewer's question and "an overlap exists" answers nobody.
 *
 *   **Everything wider than that is legal** and comes back in `warnings[]` (FR-EMP-2). A
 *   warning never blocks a save. The same overlap is ALSO carried on every read of the
 *   person's file, as `overlaps[]` on the row (`withOverlaps`), because a warning that
 *   exists only in the save's response has told nobody who opens the file tomorrow.
 *
 * Money is a decimal STRING from the driver to the wire and back (INV-5). Nothing here
 * adds, rounds or parses a rate; `pay_rate` is carried, never computed.
 */

/** A refusal that has to name a field so E-3 can bind it to a box. */
function validationFailed(fields: readonly FieldError[], messageEn: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة الطلب',
    messageEn,
    details: { fields: [...fields] },
  })
}

function field(path: string, code: string, messageAr: string, messageEn: string): FieldError {
  return { path, code, message_ar: messageAr, message_en: messageEn }
}

async function assertDeviceWorkCodeAvailable(
  tx: Tx,
  input: {
    contractId: string | null
    legalEntityId: string
    personId: string
    effectiveFrom: string
    effectiveTo: string | null
    deviceWorkCode: string
  },
): Promise<void> {
  const lockKey = `device-work-code:person:${input.legalEntityId}:${input.personId}:${input.deviceWorkCode}`
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey])

  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM employment_contract
      WHERE legal_entity_id = $1
        AND id IS DISTINCT FROM $2
        AND device_work_code = $3
        AND person_id = $4
        AND effective_from < COALESCE($6::date, 'infinity'::date)
        AND (effective_to IS NULL OR effective_to > $5::date)
      ORDER BY id
      LIMIT 1`,
    [
      input.legalEntityId,
      input.contractId,
      input.deviceWorkCode,
      input.personId,
      input.effectiveFrom,
      input.effectiveTo,
    ],
  )
  if (rows[0]) {
    throw validationFailed(
      [field(
        'device_work_code',
        'device_work_code_conflict',
        'رمز العمل على الجهاز مستخدم في عقد آخر ساري لنفس الشخص',
        `device work code ${input.deviceWorkCode} conflicts with another overlapping contract for this person`,
      )],
      'device work code conflicts with another active contract',
    )
  }
}

/** The work package, site and effective day must describe one billable scope. */
async function assertWorkPackageCoherent(
  tx: Tx,
  workPackageId: string | null | undefined,
  siteId: string,
  effectiveFrom: string,
  legalEntityId: string,
): Promise<void> {
  if (workPackageId === null || workPackageId === undefined || workPackageId === '') return
  const { rows } = await tx.query<{ id: string }>(
    `SELECT wp.id
       ${COHERENT_WORK_PACKAGE_FROM}
      WHERE ${COHERENT_WORK_PACKAGE_WHERE}
      LIMIT 1`,
    [workPackageId, siteId, effectiveFrom, legalEntityId],
  )
  if (!rows[0]) {
    throw validationFailed(
      [field('work_package_id', 'not_coherent', 'حزمة العمل لا تتوافق مع الموقع أو تاريخ السريان أو العقد التجاري',
        'the work package must belong to the site client and be valid with its commercial contract on effective_from')],
      'work package is not coherent with the contract site and effective date',
    )
  }
}

/** A contract grade is scoped to its own job title, including on a merged successor. */
async function assertGradeBelongsToJobTitle(
  tx: Tx,
  gradeId: string | null,
  jobTitleId: string,
): Promise<void> {
  if (gradeId === null) return
  const { rows } = await tx.query<{ id: string }>(
    'SELECT id FROM grade WHERE id = $1 AND job_title_id = $2 LIMIT 1',
    [gradeId, jobTitleId],
  )
  if (!rows[0]) {
    throw validationFailed(
      [field('grade_id', 'not_for_job_title', 'الدرجة لا تتبع المسمى الوظيفي المختار', 'grade must belong to the selected job title')],
      'grade must belong to the selected job title',
    )
  }
}

/**
 * FR-EMP-8, service-side. The code is `ValidationFailed` because no member of the closed
 * `DOMAIN_ERROR_CODES` union names this refusal and PD-40 forbids inventing one locally —
 * a module-local string constant is exactly how one refusal comes to be spelled two ways.
 * The message names the man and the rule, which is what the operator reading a failed
 * mobilization of several hundred rows actually needs. Reported to the orchestrator as a
 * candidate for the union.
 */
function draftPersonRefusal(personId: string): DomainError {
  return validationFailed(
    [
      field(
        'person_id',
        'draft_person',
        'الشخص مسودة ولا يمكن أن يحمل عقد عمل — يجب اعتماده أولاً',
        `person ${personId} is a draft and cannot hold an employment contract`,
      ),
    ],
    `person ${personId} is a draft and cannot hold an employment contract (FR-EMP-8); ` +
      'approve the onboarding draft first',
  )
}

/**
 * The client's two cross-field rules (call of 21 Sep), refused HERE and not only at the
 * validation pipe. `createContractSchema` catches the HTTP callers; E-8's bulk
 * mobilization builds a `CreateContractInput` in process and hands it straight to
 * `create()`, so a rule that lived only in the pipe would hold for the one contract HR
 * types and not for the four hundred a mobilization sheet writes.
 *
 * `contractShapeIssues` is the rule; this function is only the refusal it becomes.
 */
function assertContractShape(shape: {
  attendance_type: Parameters<typeof contractShapeIssues>[0]['attendance_type']
  pay_rate_kind: Parameters<typeof contractShapeIssues>[0]['pay_rate_kind']
  overtime_eligible: boolean
}): void {
  const issues = contractShapeIssues(shape)
  if (issues.length === 0) return
  throw validationFailed(
    issues,
    issues.map((issue) => issue.message_en).join('; '),
  )
}

/** SQLSTATE 23P01 — an exclusion violation. 0103's constraint, not a service check. */
const EXCLUSION_VIOLATION = '23P01'

function isExclusionViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === EXCLUSION_VIOLATION
  )
}

/**
 * The 409 the same-post overlap becomes. `DatedRowStarted` is the closest member of the
 * closed union — it is the code for a dated row whose validity conflicts with the write —
 * and `details.overlapping_contract_id` is the answer to «مع أي عقد؟».
 */
function samePostOverlap(overlappingId: string | undefined): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr: 'يوجد عقد آخر لنفس الشخص على نفس الموقع والقسم والمسمى في نفس الفترة',
    messageEn:
      'a contract for the same person, site, department and job title already covers ' +
      'part of this period',
    details: overlappingId ? { overlapping_contract_id: overlappingId } : {},
  })
}

// ------------------------------------------------------- contract allowances (E-3)

/** The §2.8 scope in the operator's own words; an unknown scope falls back to its code. */
function allowanceScopeLabelAr(scope: string): string {
  return (CONTRACT_ALLOWANCE_SCOPE_LABEL_AR as Record<string, string | undefined>)[scope] ?? scope
}

/**
 * E2E-R02-003 / 0736: two windows of the SAME scope on one contract overlap. The database
 * refuses it (`contract_allowance_scope_no_overlap`); this is the refusal E-3 can read, and
 * it names the other window because «أي بدل؟» is the reviewer's question.
 */
function allowanceOverlap(
  scope: string,
  other: { valid_from: string; valid_to: string | null },
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr:
      `يوجد بدل «${allowanceScopeLabelAr(scope)}» على هذا العقد يغطي جزءاً من هذه الفترة — ` +
      'عدّل فترته أو أنهِه أولاً',
    messageEn: `a ${scope} allowance already covers part of this period on this contract`,
    details: {
      overlapping_allowance_from: other.valid_from,
      overlapping_allowance_to: other.valid_to,
    },
  })
}

/**
 * The allowance must sit inside its contract: not before it starts, not after it ends.
 * The field paths are the ones the asking verb's form binds (`valid_from`/`valid_to` on a
 * create, `effective_from` on an amendment), so the refusal lands on the box that is wrong.
 */
function assertAllowanceWithinContract(
  contract: ContractDbRow,
  from: string,
  to: string | null,
  fromField: string,
  toField: string,
): void {
  const issues: FieldError[] = []
  if (from < contract.effective_from) {
    issues.push(
      field(
        fromField,
        'before_contract_start',
        'تاريخ سريان البدل يسبق بداية العقد',
        `the allowance may not start before the contract's own effective_from ` +
          `(${contract.effective_from})`,
      ),
    )
  }
  if (to !== null && contract.effective_to !== null && to > contract.effective_to) {
    issues.push(
      field(
        toField,
        'after_contract_end',
        'نهاية البدل تتجاوز نهاية العقد',
        `the allowance may not end after the contract ends (${contract.effective_to})`,
      ),
    )
  }
  if (issues.length > 0) {
    throw validationFailed(issues, issues.map((issue) => issue.message_en).join('; '))
  }
}

/** A change of what a man is paid, refused for want of a reason, is `ReasonRequired` (§7). */
function allowanceReasonRequired(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ReasonRequired,
    status: 422,
    messageAr: 'سبب تعديل البدل مطلوب',
    messageEn: 'an allowance change is a sensitive operation and requires a reason',
    details: { permission: 'identity.allowance.manage' },
  })
}

function allowanceVoidLocked(allowanceId: string, reason: 'settled' | 'closed_month'): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن إلغاء هذا البدل بعد احتسابه أو إقفال شهر يشمله؛ استخدم إجراء الإنهاء من تاريخ لاحق يسمح به النظام.',
    messageEn:
      'this allowance cannot be voided after payroll settlement or a closed month; end it from a later date instead',
    details: { allowance_id: allowanceId, refusal_reason: reason, suggested_action: 'end_from_later_date' },
  })
}

/** An allowance id that does not belong to the contract in the path is no row at all. */
function allowanceNotOnContract(allowanceId: string): DomainError {
  return validationFailed(
    [
      field(
        'allowance_id',
        'not_on_contract',
        'البدل لا يتبع هذا العقد',
        `allowance ${allowanceId} does not belong to this contract`,
      ),
    ],
    'the allowance does not belong to the contract in the path',
  )
}

/**
 * E-3's amber `Callout`, computed over the rows the write actually produced. `code`
 * distinguishes A2's shape (two posts at ONE site) from A3's and A4's (two sites) because
 * the reviewer's next question differs: the first is «هل المسميان مختلفان؟» and the second
 * is «من أي موقع يُدفع له؟».
 */
async function warningsFor(
  queryable: { query: Tx['query'] },
  row: ContractDbRow,
): Promise<ContractWarning[]> {
  const others = await findOverlappingContracts(queryable, {
    personId: row.person_id,
    excludeId: row.id,
    from: row.effective_from,
    to: row.effective_to,
  })
  return others.map((other) => ({
    code: other.site_id === row.site_id ? 'overlap_same_site' : 'overlap_other_site',
    contract_id: other.id,
    site_id: other.site_id,
    message_ar:
      other.site_id === row.site_id
        ? 'يوجد عقد آخر ساري لنفس الشخص على نفس الموقع في نفس الفترة'
        : 'يوجد عقد آخر ساري لنفس الشخص على موقع آخر في نفس الفترة',
  }))
}

/**
 * `warningsFor` made PERSISTENT: the same overlap, read off the stored rows every time
 * the person's file is read, so E-3's row badge is still there a month later.
 *
 * The two are deliberately not merged. `warningsFor` answers ONE write about the row it
 * just produced and is the strip that says «حُفظ العقد ومعه هذا»; this answers a READ
 * about a page of rows and is the badge that says «هذا العقد متداخل». They share the
 * predicate (`daterange(…, '[)') &&`, other contract, same person) and the site test that
 * separates A2's shape from A3's — `findOverlapsForContracts` is `findOverlappingContracts`
 * over a whole page — and they must never be allowed to disagree about what an overlap is.
 *
 * `overlaps` is set on a row only when it HAS one. An empty array on every other row would
 * be a promise this field is computed everywhere, and the org-side `list()` and the single
 * `read()` do not compute it.
 */
async function withOverlaps(
  rows: EmploymentContractRow[],
  ctx: ScopeContext,
): Promise<EmploymentContractRow[]> {
  if (rows.length === 0) return rows
  const found = await findOverlapsForContracts(appPool(), rows.map((row) => row.id), ctx)
  if (found.length === 0) return rows
  const bySubject = new Map<string, ContractOverlapRef[]>()
  for (const other of found) {
    const refs = bySubject.get(other.subject_id) ?? []
    refs.push({
      contract_id: other.id,
      // The SAME distinction `warningsFor` draws, and for the same reason: the reviewer's
      // next question after «نفس الموقع» is «هل المسميان مختلفان؟» and after «موقع آخر»
      // it is «من أي موقع يُدفع له؟».
      code: other.same_site ? 'overlap_same_site' : 'overlap_other_site',
      site_id: other.site_id,
      site_name_ar: other.site_name_ar,
      department_name_ar: other.department_name_ar,
      job_title_ar: other.job_title_ar,
      effective_from: other.effective_from,
      effective_to: other.effective_to,
    })
    bySubject.set(other.subject_id, refs)
  }
  return rows.map((row) => {
    const refs = bySubject.get(row.id)
    return refs ? { ...row, overlaps: refs } : row
  })
}

async function auditContractWrite(
  ctx: ScopeContext,
  args: {
    contractId: string
    action: 'create' | 'update'
    before: EmploymentContractRow | null
    after: EmploymentContractRow | null
    reason: string | null
    reasonCodeId?: string | null
  },
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'employment_contract',
    entityId: args.contractId,
    action: args.action,
    before: args.before,
    after: args.after,
    reason: args.reason,
    reasonCodeId: args.reasonCodeId ?? null,
    ip: null,
    station: null,
    requestId: null,
  })
}

/**
 * An allowance write is audited against the CONTRACT it belongs to (§2.2, and E2E-R02-003's
 * "audit + reason"): an auditor reading a contract's history sees its allowances change in
 * the same trail. The row itself is the before/after payload; the reason is the write's own
 * (`identity.allowance.manage` is sensitive, BR-16).
 */
async function auditAllowanceWrite(
  ctx: ScopeContext,
  args: {
    contractId: string
    action: 'create' | 'update'
    before: ContractAllowanceReadRow | null
    after: ContractAllowanceReadRow | null
    reason: string
  },
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'employment_contract',
    entityId: args.contractId,
    action: args.action,
    before: args.before,
    after: args.after,
    reason: args.reason,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })
}

/** Projected through `ctx.fieldVisibility` BEFORE the row leaves the service (PD-26). */
function projected(row: ContractDbRow, ctx: ScopeContext): EmploymentContractRow {
  return project('employment_contract', mapContractRow(row), ctx) as EmploymentContractRow
}

/** The same classification invalidation used after a successor amendment. */
async function refreshContractDays(
  tx: Tx,
  ctx: ScopeContext,
  contractIds: readonly string[],
  fromDate: string,
  reason: string,
): Promise<void> {
  const { rows } = await tx.query<{ employment_contract_id: string; last_date: string }>(
    `SELECT employment_contract_id, MAX(entry_date)::text AS last_date
       FROM attendance_record
      WHERE employment_contract_id = ANY($1::text[])
        AND entry_date >= $2::date
      GROUP BY employment_contract_id
      ORDER BY MAX(entry_date) DESC, employment_contract_id`,
    [contractIds, fromDate],
  )
  if (rows.length === 0) return
  const writeContext: WriteContext = {
    actorId: ctx.principal.userAccountId,
    actorRole: ctx.principal.roles[0] ?? '',
    realm: ctx.principal.realm,
    requestId: ulid(),
    reason,
    legalEntityId: ctx.principal.legalEntityId,
  }
  await contractChangeHooks.run({
    tx,
    ctx: writeContext,
    legalEntityId: ctx.principal.legalEntityId,
    contractIds: rows.map((row) => row.employment_contract_id),
    fromDate,
    toDate: rows[0]!.last_date,
  })
}

/**
 * The successor's own field values: the predecessor's, overridden by exactly the keys the
 * amendment named. `contractChangesSchema` is a `strictObject().partial()`, so an
 * unrecognised key is already a 422 at the pipe and never silently stripped — a stripped
 * key is an amendment the user believes he made and the successor row does not carry.
 */
function successorFieldsFrom(
  predecessor: ContractDbRow,
  changes: AmendContractInput['changes'],
): Omit<Parameters<typeof insertContract>[1], 'id' | 'effectiveFrom' | 'createdBy' | 'legalEntityId'> {
  const pick = <T>(named: T | undefined, current: T): T => (named === undefined ? current : named)
  return {
    personId: predecessor.person_id,
    // Not amendable (`contractChangesSchema` has no `site_id`): a move to another site is
    // a close plus a new contract, because the overlap key is scoped per site.
    siteId: predecessor.site_id,
    departmentId: pick(changes.department_id, predecessor.department_id),
    workPackageId: pick(changes.work_package_id, predecessor.work_package_id),
    jobTitleId: pick(changes.job_title_id, predecessor.job_title_id),
    gradeId: pick(changes.grade_id, predecessor.grade_id),
    contractTypeId: pick(changes.contract_type_id, predecessor.contract_type_id),
    attendanceType: pick(changes.attendance_type, predecessor.attendance_type),
    effectiveTo: predecessor.effective_to,
    payRateKind: pick(changes.pay_rate_kind, predecessor.pay_rate_kind),
    payRate: pick(changes.pay_rate, predecessor.pay_rate),
    billingTitleId: pick(changes.billing_title_id, predecessor.billing_title_id),
    billingRate: pick(changes.billing_rate, predecessor.billing_rate),
    overtimeEligible: pick(changes.overtime_eligible, predecessor.overtime_eligible),
    // The primary flag travels with the post: the predecessor is closed in the same
    // transaction (`status = 'ended'`), which releases the 0106 partial index's slot.
    isPrimary: predecessor.is_primary,
    payModelOverrideId: pick(changes.pay_model_override_id, predecessor.pay_model_override_id),
    deviceWorkCode: pick(changes.device_work_code, predecessor.device_work_code),
    supersedesContractId: predecessor.id,
  }
}

export class PgContractService implements ContractService {
  async forPerson(
    personId: string,
    asOf: string | undefined,
    ctx: ScopeContext,
  ): Promise<EmploymentContractRow[]> {
    const on = asOf ?? today()
    const rows = await listContractsForPerson(appPool(), personId, on, ctx)
    return withOverlaps(rows.map((row) => projected(row, ctx)), ctx)
  }

  async forPersonPage(
    personId: string,
    asOf: string | undefined,
    ctx: ScopeContext,
    page: { page: number; limit: number; offset: number },
  ): Promise<{ rows: EmploymentContractRow[]; total_row_count: number; totals: { active_count: number } }> {
    const on = asOf ?? today()
    const result = await listContractsForPersonPage(appPool(), personId, on, ctx, page)
    return {
      rows: await withOverlaps(result.rows.map((row) => projected(row, ctx)), ctx),
      total_row_count: result.totalRowCount,
      totals: { active_count: result.activeCount },
    }
  }

  async list(
    query: ContractListQuery,
    ctx: ScopeContext,
  ): Promise<ListResult<EmploymentContractRow>> {
    const page = await listContracts(
      appPool(),
      {
        personId: query.person_id,
        siteId: query.site_id,
        departmentId: query.department_id,
        workPackageId: query.work_package_id,
        asOf: query.as_of ?? today(),
        limit: query.limit,
        offset: query.offset,
      },
      ctx,
    )
    return {
      rows: page.rows.map((row) => projected(row, ctx)),
      total_row_count: page.totalRowCount,
    }
  }

  async create(
    personId: string,
    input: CreateContractInput,
    ctx: ScopeContext,
  ): Promise<ContractWriteResult> {
    return inTransaction(async (tx) => {
      // BEFORE anything is written. 0106's trigger would refuse the INSERT anyway; what
      // this buys is a refusal E-3 and E-8 can read, and a transaction that never touched
      // `person` at all.
      const status = await readPersonStatus(tx, personId, ctx.principal.legalEntityId)
      if (status === undefined) throw new Error(`person ${personId} does not exist`)
      if (status === 'draft') throw draftPersonRefusal(personId)
      assertContractShape(input)
      // PD-673 R9 / §12.0b E-3: a non-monthly contract for a person flagged exempt is a
      // configuration conflict (§12.0), refused before the INSERT. «Unless the same request
      // also clears the flag» is NOT expressible in this request shape — see the guard.
      await assertPayKindAllowedForFlaggedPerson(
        tx,
        personId,
        input.pay_rate_kind,
        'being_created',
      )

      // A contract may only link org rows in its person's legal entity. Otherwise
      // a B-owned contract can point at A's site and leak it through projections.
      const { rows: sites } = await tx.query<{ id: string }>(
        'SELECT id FROM site WHERE id = $1 AND legal_entity_id = $2',
        [input.site_id, ctx.principal.legalEntityId],
      )
      if (!sites[0]) throw new Error(`site ${input.site_id} does not exist`)
      if (input.department_id) {
        const { rows } = await tx.query<{ id: string }>(
          'SELECT id FROM department WHERE id = $1 AND site_id = $2 AND legal_entity_id = $3',
          [input.department_id, input.site_id, ctx.principal.legalEntityId],
        )
        if (!rows[0]) throw new Error(`department ${input.department_id} does not exist`)
      }
      await assertGradeBelongsToJobTitle(tx, input.grade_id, input.job_title_id)
      await assertWorkPackageCoherent(tx, input.work_package_id, input.site_id, input.effective_from, ctx.principal.legalEntityId)
      if (input.device_work_code !== null) {
        await assertDeviceWorkCodeAvailable(tx, {
          contractId: null,
          legalEntityId: ctx.principal.legalEntityId,
          personId,
          effectiveFrom: input.effective_from,
          effectiveTo: input.effective_to,
          deviceWorkCode: input.device_work_code,
        })
      }

      const id = ulid()
      if (input.is_primary) await clearOtherPrimaries(tx, personId, null)

      try {
        await insertContract(tx, {
          id,
          legalEntityId: ctx.principal.legalEntityId,
          personId,
          siteId: input.site_id,
          departmentId: input.department_id,
          workPackageId: input.work_package_id,
          jobTitleId: input.job_title_id,
          gradeId: input.grade_id,
          contractTypeId: input.contract_type_id,
          attendanceType: input.attendance_type,
          effectiveFrom: input.effective_from,
          effectiveTo: input.effective_to,
          payRateKind: input.pay_rate_kind,
          payRate: input.pay_rate,
          billingTitleId: input.billing_title_id,
          billingRate: input.billing_rate,
          overtimeEligible: input.overtime_eligible,
          isPrimary: input.is_primary,
          payModelOverrideId: input.pay_model_override_id,
          deviceWorkCode: input.device_work_code,
          supersedesContractId: null,
          createdBy: ctx.principal.userAccountId,
        })
      } catch (error) {
        if (!isExclusionViolation(error)) throw error
        // The transaction is already aborted, so the row is read on a fresh connection.
        const overlapping = await findSamePostOverlap(appPool(), {
          personId,
          siteId: input.site_id,
          departmentId: input.department_id,
          jobTitleId: input.job_title_id,
          from: input.effective_from,
          to: input.effective_to,
        })
        throw samePostOverlap(overlapping)
      }

      if (input.is_primary) await setPersonPrimaryContract(tx, personId, id)

      const row = await readContractRowOrThrow(tx, id, input.effective_from)
      const warnings = await warningsFor(tx, row)

      await auditContractWrite(ctx, {
        contractId: id,
        action: 'create',
        before: null,
        after: mapContractRow(row),
        reason: null,
      })

      return { contract: projected(row, ctx), warnings }
    })
  }

  /** N-6/G-43: audited correction of the permitted contract fields from their first day. */
  async correctRateFromStart(
    contractId: string,
    input: AmendContractInput & { correction_from_start: true },
    ctx: ScopeContext,
  ): Promise<ContractRateCorrectionResult> {
    if (!input.effective_from) {
      throw validationFailed(
        [field('effective_from', 'required', 'تاريخ التصحيح مطلوب', 'a first-day correction requires its contract start date')],
        'a first-day correction requires effective_from',
      )
    }
    if (!input.reason || input.reason.trim() === '') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ReasonRequired,
        status: 422,
        messageAr: 'سبب التصحيح مطلوب',
        messageEn: 'a first-day contract correction requires a reason',
        details: { permission: 'identity.contract.amend' },
      })
    }

    return inTransaction(async (tx) => {
      // Check the caller's tenant scope before taking a row lock, then re-read under lock
      // so audit before/after and the correction target use one stable source value.
      await readScopedContractRowOrThrow(tx, contractId, input.effective_from, ctx)
      await lockContractRow(tx, contractId)
      const before = await readScopedContractRowOrThrow(tx, contractId, input.effective_from, ctx)
      if (input.effective_from !== before.effective_from) {
        throw validationFailed(
          [
            field(
              'effective_from',
              'not_contract_start',
              'تاريخ التصحيح يجب أن يطابق بداية العقد الأصلية',
              `a first-day correction must start on ${before.effective_from}`,
            ),
          ],
          'a first-day correction must use the contract row original start date',
        )
      }
      const changedKeys = Object.keys(input.changes).filter(
        (key) => input.changes[key as keyof AmendContractInput['changes']] !== undefined,
      )
      const correctableFromStart = new Set(['pay_rate', 'work_package_id', 'grade_id'])
      if (changedKeys.some((key) => !correctableFromStart.has(key))) {
        throw validationFailed(
          [field('changes', 'first_day_field_not_correctable', 'تصحيح بداية العقد يقتصر على الأجر وحزمة العمل والدرجة', 'a first-day correction may change only pay rate, work package, and grade')],
          'a first-day correction may change only pay rate, work package, and grade',
        )
      }
      if (changedKeys.length === 0) {
        throw validationFailed(
          [field('changes', 'first_day_change_required', 'اختر قيمة واحدة على الأقل لتصحيحها من بداية العقد', 'a first-day correction must change at least one correctable field')],
          'a first-day correction must change at least one correctable field',
        )
      }
      if (input.changes.grade_id !== undefined && input.changes.grade_id !== null) {
        await assertGradeBelongsToJobTitle(tx, input.changes.grade_id, before.job_title_id)
      }
      if (input.changes.work_package_id !== undefined && input.changes.work_package_id !== null) {
        await assertWorkPackageCoherent(
          tx,
          input.changes.work_package_id,
          before.site_id,
          before.effective_from,
          ctx.principal.legalEntityId,
        )
      }

      await assertNoClosedPeriodOver(
        tx,
        [before.department_id],
        before.effective_from,
        before.effective_to,
      )
      const correctionReason = `تصحيح من بداية العقد: ${input.reason.trim()}`
      const changed = await updateContractFromStart(tx, contractId, {
        ...(input.changes.pay_rate === undefined ? {} : { pay_rate: input.changes.pay_rate }),
        ...(input.changes.work_package_id === undefined ? {} : { work_package_id: input.changes.work_package_id }),
        ...(input.changes.grade_id === undefined ? {} : { grade_id: input.changes.grade_id }),
      })
      if (!changed) {
        throw validationFailed(
          [field('changes', 'unchanged_first_day_correction', 'القيم المختارة مطابقة لما هو مسجّل على العقد حالياً', 'the supplied first-day correction values match the contract already stored')],
          'a first-day correction must change a stored contract value',
        )
      }
      const corrected = await readContractRowOrThrow(tx, contractId, before.effective_from)
      await auditContractWrite(ctx, {
        contractId,
        action: 'update',
        before: mapContractRow(before),
        after: mapContractRow(corrected),
        reason: correctionReason,
      })
      await refreshContractDays(tx, ctx, [contractId], before.effective_from, correctionReason)

      return {
        kind: 'correction',
        before: projected(before, ctx),
        corrected: projected(corrected, ctx),
        warnings: await warningsFor(tx, corrected),
      }
    })
  }

  /** A reasoned administrative correction; the contract row and its dates/rates stay intact. */
  async correctDeviceWorkCode(
    contractId: string,
    input: CorrectContractDeviceWorkCodeInput,
    ctx: ScopeContext,
  ): Promise<ContractDeviceWorkCodeCorrectionResult> {
    const deviceWorkCode = input.device_work_code.trim()
    const reason = input.reason.trim()
    if (deviceWorkCode === '') {
      throw validationFailed(
        [field('device_work_code', 'required', 'رمز العمل على الجهاز مطلوب', 'a device work code is required')],
        'a device work code is required',
      )
    }
    if (reason.length < 3) {
      throw validationFailed(
        [field('reason', 'required', 'سبب التصحيح مطلوب', 'a correction reason is required')],
        'a correction reason is required',
      )
    }

    const committed = await inTransaction(async (tx) => {
      await readScopedContractRowOrThrow(tx, contractId, today(), ctx)
      await lockContractRow(tx, contractId)
      const before = await readScopedContractRowOrThrow(tx, contractId, today(), ctx)
      if (before.device_work_code === deviceWorkCode) {
        throw validationFailed(
          [field('device_work_code', 'unchanged_device_work_code', 'رمز العمل الجديد مطابق للرمز المسجل حالياً', 'the supplied device work code is already stored')],
          'the device work code is unchanged',
        )
      }
      await assertDeviceWorkCodeAvailable(tx, {
        contractId,
        legalEntityId: ctx.principal.legalEntityId,
        personId: before.person_id,
        effectiveFrom: before.effective_from,
        effectiveTo: before.effective_to,
        deviceWorkCode,
      })
      const updated = await updateContractDeviceWorkCode(tx, contractId, deviceWorkCode)
      if (!updated) {
        throw validationFailed(
          [field('device_work_code', 'unchanged_device_work_code', 'رمز العمل الجديد مطابق للرمز المسجل حالياً', 'the supplied device work code is already stored')],
          'the device work code is unchanged',
        )
      }
      const corrected = await readContractRowOrThrow(tx, contractId, before.effective_from)
      const correctionReason = `تصحيح رمز العمل على الجهاز: ${reason}`
      await auditContractWrite(ctx, {
        contractId,
        action: 'update',
        before: mapContractRow(before),
        after: mapContractRow(corrected),
        reason: correctionReason,
      })
      const event: DeviceWorkCodeCorrectionEvent = {
        contractId,
        personId: before.person_id,
        legalEntityId: ctx.principal.legalEntityId,
        siteId: before.site_id,
        departmentId: before.department_id,
        effectiveFrom: before.effective_from,
        effectiveTo: before.effective_to,
        previousCode: before.device_work_code,
        newCode: deviceWorkCode,
        actorId: ctx.principal.userAccountId,
      }
      return {
        before: projected(before, ctx),
        corrected: projected(corrected, ctx),
        event,
      }
    })

    let reprocessing: ContractDeviceWorkCodeReprocessOutcome = {
      candidates: 0,
      attributed: 0,
      attributed_by_step: {},
      protected: 0,
      pending: 0,
    }
    try {
      const results = await deviceWorkCodeCorrectionHooks.run(committed.event)
      if (results[0]) reprocessing = results[0]
    } catch (error) {
      reprocessing.pending = 1
      // eslint-disable-next-line no-console
      console.error('device work-code correction reprocessing failed after contract commit', {
        event: 'device_work_code_correction_reprocess_failed',
        contractId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return {
      kind: 'device_work_code_correction',
      before: committed.before,
      corrected: committed.corrected,
      reprocessing,
    }
  }

  async deviceWorkCodeHistory(
    contractId: string,
    ctx: ScopeContext,
  ): Promise<ContractDeviceWorkCodeHistoryEntry[]> {
    await readScopedContractRowOrThrow(appPool(), contractId, today(), ctx)
    const { rows } = await createAuditWriter().query({
      legalEntityId: ctx.principal.legalEntityId,
      entityType: 'employment_contract',
      entityId: contractId,
      limit: 500,
    })
    const prefix = 'تصحيح رمز العمل على الجهاز:'
    return rows
      .filter((event) =>
        event.action === 'update' &&
        event.reason?.startsWith(prefix) &&
        Object.hasOwn(event.before ?? {}, 'device_work_code') &&
        Object.hasOwn(event.after ?? {}, 'device_work_code'),
      )
      .map((event) => ({
        audit_id: event.id,
        previous_code: typeof event.before?.device_work_code === 'string'
          ? event.before.device_work_code
          : null,
        new_code: typeof event.after?.device_work_code === 'string'
          ? event.after.device_work_code
          : null,
        actor_id: event.actorId,
        actor_display_name: event.actorDisplayName ?? null,
        corrected_at: event.at,
        reason: event.reason!.slice(prefix.length).trim(),
      }))
  }

  /**
   * Case A8, both rows, from ONE transaction. `effective_from` is the FIRST DAY AT THE NEW
   * value (DD-9's shipped default pays the memo day at the OLD rate): memo 2026-04-29 ⇒
   * `effective_from = 2026-04-30`, the predecessor closes AT 04-30 and `[from, to)` leaves
   * the two rows zero overlapping days.
   *
   * Nothing in the database enforces that: `employment_contract_no_same_post_overlap` keys
   * on (person, site, department, TITLE), and the whole point of an A8 successor is that
   * its title differs — so an `amend` that left the two rows overlapping by a day would be
   * accepted without complaint. The half-open convention is enforced here or not at all,
   * which is why the close and the insert share ONE date value.
   */
  async amend(
    contractId: string,
    input: Omit<AmendContractInput, 'correction_from_start'>,
    ctx: ScopeContext,
  ): Promise<ContractAmendResult> {
    // A8's undated memo: never a silent split at today's date. The schema refuses it at
    // the pipe with a field path the form can bind; this is the same refusal for a caller
    // that reached the service directly.
    if (!input.effective_from) {
      throw validationFailed(
        [
          field(
            'effective_from',
            'required',
            'تاريخ سريان التعديل مطلوب',
            'an amendment must carry the first day at the new value',
          ),
        ],
        'amend requires effective_from: the first day at the new value',
      )
    }
    // PD-44: a sensitive action refused for want of a reason is `ReasonRequired`, not
    // `ValidationFailed`. §7 lists a contract amendment among the sensitive operations.
    if (!input.reason || input.reason.trim() === '') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ReasonRequired,
        status: 422,
        messageAr: 'سبب التعديل مطلوب',
        messageEn: 'a contract amendment is a sensitive operation and requires a reason',
        details: { permission: 'identity.contract.amend' },
      })
    }

    return inTransaction(async (tx) => {
      await tx.query(`SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`, [ctx.principal.userAccountId])
      const predecessor = await readContractRowOrThrow(tx, contractId, input.effective_from)

      if (input.effective_from === predecessor.effective_from) {
        throw validationFailed(
          [
            field(
              'effective_from',
              'first_day_correction_required',
              'لتصحيح قيمة من اليوم الأول اختر تصحيح من بداية العقد',
              'use the explicit first-day correction option to change an amendable value from this date',
            ),
          ],
          'changing the contract rate from its original first day requires the explicit correction option',
        )
      }
      if (input.effective_from < predecessor.effective_from) {
        throw validationFailed(
          [
            field(
              'effective_from',
              'before_contract_start',
              'تاريخ السريان يسبق بداية العقد',
              `effective_from must be after the contract's own effective_from ` +
                `(${predecessor.effective_from})`,
            ),
          ],
          'an amendment may not start before the row it amends',
        )
      }
      if (predecessor.effective_to !== null && predecessor.effective_to <= input.effective_from) {
        throw validationFailed(
          [
            field(
              'effective_from',
              'after_contract_end',
              'العقد منتهٍ قبل تاريخ السريان المطلوب',
              `the contract already ends on ${predecessor.effective_to}`,
            ),
          ],
          'an amendment may not start after the row it amends has ended',
        )
      }

      // The MERGED successor is what the rule applies to, not the `changes` object:
      // an amendment that names only `attendance_type` inherits the predecessor's
      // `pay_rate_kind`, and «شهري at a daily rate» is exactly the pair that inheritance
      // produces. Computed and checked BEFORE the close, so a refused amendment leaves
      // the predecessor open rather than relying on the rollback to reopen it.
      const fields = successorFieldsFrom(predecessor, input.changes)
      // PD-677: only a NAMED grade is checked against the successor's title. An inherited
      // grade is carried as it always was, exactly like an inherited work package
      // (PD-675) — re-validating it would refuse every routine amendment, an
      // effective-dated title change included, on a contract graded before the check.
      if (input.changes.grade_id !== undefined && input.changes.grade_id !== null) {
        await assertGradeBelongsToJobTitle(tx, fields.gradeId, fields.jobTitleId)
      }
      if (input.changes.work_package_id !== undefined && input.changes.work_package_id !== null) {
        await assertWorkPackageCoherent(tx, fields.workPackageId, fields.siteId, input.effective_from, ctx.principal.legalEntityId)
      }
      assertContractShape({
        attendance_type: fields.attendanceType,
        pay_rate_kind: fields.payRateKind,
        overtime_eligible: fields.overtimeEligible,
      })
      // PD-673 R9 / §12.0b E-3, on the MERGED successor like the shape check above: an
      // amendment that changes only `attendance_type` inherits the predecessor's rate
      // kind, and a flagged person whose successor lands on daily/hourly is a
      // configuration conflict. Checked before the close, so a refusal leaves the
      // predecessor open rather than leaning on the rollback.
      await assertPayKindAllowedForFlaggedPerson(
        tx,
        predecessor.person_id,
        fields.payRateKind,
        'being_amended',
      )
      if (fields.deviceWorkCode !== null) {
        await assertDeviceWorkCodeAvailable(tx, {
          contractId,
          legalEntityId: ctx.principal.legalEntityId,
          personId: fields.personId,
          effectiveFrom: input.effective_from,
          effectiveTo: fields.effectiveTo,
          deviceWorkCode: fields.deviceWorkCode,
        })
      }
      await assertNoClosedPeriodOver(
        tx,
        [predecessor.department_id, fields.departmentId],
        input.effective_from,
        predecessor.effective_to,
      )

      // ONE date on both rows: `effective_to` is the first day NOT covered and
      // `effective_from` is the first day covered, so the same value is «cleanly split».
      // The close runs FIRST — the successor may carry the same title, and the exclusion
      // constraint would refuse it against a still-open predecessor.
      await closeContractRow(tx, contractId, input.effective_from, null)

      const successorId = ulid()
      try {
        await insertContract(tx, {
          legalEntityId: ctx.principal.legalEntityId,
          ...fields,
          id: successorId,
          effectiveFrom: input.effective_from,
          createdBy: ctx.principal.userAccountId,
        })
      } catch (error) {
        if (!isExclusionViolation(error)) throw error
        throw samePostOverlap(
          await findSamePostOverlap(appPool(), {
            personId: fields.personId,
            siteId: fields.siteId,
            departmentId: fields.departmentId,
            jobTitleId: fields.jobTitleId,
            from: input.effective_from,
            to: fields.effectiveTo,
          }),
        )
      }

      // E2E-R02-016: the days from `effective_from` follow the successor (a rate change on
      // the 1st of an open month would otherwise leave it with none and pay it nothing).
      await moveDaysToSuccessor(tx, {
        predecessorId: contractId,
        successorId,
        successorDepartmentId: fields.departmentId,
        from: input.effective_from,
      })

      // E2E-R02-021: the recurring allowances and the dated leave follow the days. The
      // audit trail names every copied window, so «where did the +30 go» has an answer.
      const carried = await moveAllowancesAndLeaveToSuccessor(tx, {
        predecessorId: contractId,
        successorId,
        from: input.effective_from,
      })
      for (const allowanceId of carried.copiedAllowanceIds) {
        await auditAllowanceWrite(ctx, {
          contractId: successorId,
          action: 'create',
          before: null,
          after: mapContractAllowanceRow(await readContractAllowanceOrThrow(tx, allowanceId)),
          reason: input.reason,
        })
      }

      if (fields.isPrimary) await setPersonPrimaryContract(tx, fields.personId, successorId)

      const closed = await readContractRowOrThrow(tx, contractId, input.effective_from)
      const successor = await readContractRowOrThrow(tx, successorId, input.effective_from)
      const warnings = await warningsFor(tx, successor)

      await auditContractWrite(ctx, {
        contractId,
        action: 'update',
        before: mapContractRow(predecessor),
        after: mapContractRow(successor),
        reason: input.reason,
      })

      // Only contracts that still own attendance at or after the amendment boundary are
      // affected. The successor normally owns those rows after moveDaysToSuccessor(); the
      // same helper is used by N-6's in-place correction on the original contract.
      await refreshContractDays(
        tx,
        ctx,
        [contractId, successorId],
        input.effective_from,
        input.reason,
      )

      return {
        closed: projected(closed, ctx),
        successor: projected(successor, ctx),
        warnings,
      }
    })
  }

  async close(
    contractId: string,
    input: CloseContractInput,
    ctx: ScopeContext,
  ): Promise<EmploymentContractRow> {
    return inTransaction(async (tx) => {
      const before = await readContractRowOrThrow(tx, contractId, input.effective_to)
      if (input.effective_to <= before.effective_from) {
        throw validationFailed(
          [
            field(
              'effective_to',
              'before_contract_start',
              'تاريخ الإغلاق يسبق بداية العقد',
              `effective_to must be after the contract's effective_from ` +
                `(${before.effective_from})`,
            ),
          ],
          'a contract may not close before it started',
        )
      }
      // A CLOSE ONLY EVER SHORTENS (P1-FIX-06). Without this the same verb could move
      // `effective_to` FORWARD, and on an A8 row that has already been amended that
      // re-opens the predecessor straight across its own successor: امند leaves
      // [01-01, 04-30) at thirty and [04-30, ∞) at forty with zero shared days, and a
      // later close of the OLD row at 06-01 would put the man on two live contracts at
      // two rates for thirty-two days. Nothing in the database would object —
      // `employment_contract_no_same_post_overlap` keys on the job TITLE and the whole
      // point of an A8 successor is that its title differs, which is the same gap
      // `amend()`'s doc comment names and compensates for. Extending a contract is a
      // new row or an amendment; it is not a close.
      if (before.effective_to !== null && input.effective_to > before.effective_to) {
        throw validationFailed(
          [
            field(
              'effective_to',
              'extends_closed_contract',
              'العقد مغلق بالفعل في تاريخ أبكر — التمديد ليس إغلاقاً',
              `the contract already ends on ${before.effective_to}; a close may only ` +
                'bring that date forward, never push it out',
            ),
          ],
          'a close may only shorten a contract, never extend it',
        )
      }

      // PD-39: `effective_to` is the first day the contract is NOT live. A7's «gone by
      // July» is 2026-07-01 and not 2026-06-30 — the two read the same in English and
      // differ by a day of two men's June pay in a half-open schema.
      // E2E-013's twin: a close stops covering `[effective_to, old end)`, and a closed month
      // inside that span was paid on this contract.
      await assertNoClosedPeriodOver(tx, [before.department_id], input.effective_to, before.effective_to)
      await closeContractRow(tx, contractId, input.effective_to, input.reason_code_id)
      if (before.is_primary) await setPersonPrimaryContract(tx, before.person_id, null)

      const after = await readContractRowOrThrow(tx, contractId, input.effective_to)
      await auditContractWrite(ctx, {
        contractId,
        action: 'update',
        before: mapContractRow(before),
        after: mapContractRow(after),
        reason: input.note,
        reasonCodeId: input.reason_code_id,
      })
      return projected(after, ctx)
    })
  }

  /**
   * Moves `is_primary` and the `person.primary_contract_id` mirror together, under
   * `employment_contract_one_primary`. Audited (§2.2): phase 5's `ss_allocation` falls
   * back on this choice when the primary is inactive in a month, so "who moved it" is a
   * question that gets asked about money later.
   */
  async setPrimary(
    contractId: string,
    input: SetPrimaryContractInput,
    ctx: ScopeContext,
  ): Promise<EmploymentContractRow> {
    return inTransaction(async (tx) => {
      const before = await readContractRowOrThrow(tx, contractId, ctx.asOf)
      await clearOtherPrimaries(tx, before.person_id, contractId)
      await markPrimary(tx, contractId)
      await setPersonPrimaryContract(tx, before.person_id, contractId)

      const after = await readContractRowOrThrow(tx, contractId, ctx.asOf)
      await auditContractWrite(ctx, {
        contractId,
        action: 'update',
        before: mapContractRow(before),
        after: mapContractRow(after),
        reason: input.note,
      })
      return projected(after, ctx)
    })
  }

  /**
   * E2E-R02-003. Every allowance window of the contract, ended ones included, so E-3 can
   * show the allowance timeline. The contract is read through `scoped()` first, so a
   * contract outside the caller's legal entity is no contract at all.
   */
  async listAllowances(
    contractId: string,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow[]> {
    await readScopedContractRowOrThrow(appPool(), contractId, ctx.asOf, ctx)
    const rows = await listContractAllowances(appPool(), contractId)
    return rows.map(mapContractAllowanceRow)
  }

  async createAllowance(
    contractId: string,
    input: CreateContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow> {
    if (!input.reason || input.reason.trim() === '') throw allowanceReasonRequired()
    return inTransaction(async (tx) => {
      await tx.query(`SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`, [ctx.principal.userAccountId])
      const contract = await readContractRowOrThrow(tx, contractId, ctx.asOf)
      assertAllowanceWithinContract(contract, input.valid_from, input.valid_to, 'valid_from', 'valid_to')
      // The same closed-month floor every E-3 write carries (E2E-013/PD-565): a term that
      // changes days a closed month already paid would make the contract stop matching the
      // frozen payslip. After close the path is فروقات, never an edit.
      await assertNoClosedPeriodOver(tx, [contract.department_id], input.valid_from, input.valid_to)

      const overlap = await findOverlappingAllowance(tx, {
        contractId,
        scope: input.scope,
        from: input.valid_from,
        to: input.valid_to,
      })
      if (overlap) throw allowanceOverlap(input.scope, overlap)

      const id = ulid()
      try {
        await insertContractAllowance(tx, {
          id,
          contractId,
          allowanceTypeId: null,
          scope: input.scope,
          amount: input.amount,
          validFrom: input.valid_from,
          validTo: input.valid_to,
          note: input.note,
          createdBy: ctx.principal.userAccountId,
        })
      } catch (error) {
        // `contract_allowance_scope_no_overlap` (0736) is the backstop behind the read
        // above — the same 409, read back on a fresh connection because the transaction
        // that hit the constraint is already aborted.
        if (!isExclusionViolation(error)) throw error
        const other = await findOverlappingAllowance(appPool(), {
          contractId,
          scope: input.scope,
          from: input.valid_from,
          to: input.valid_to,
        })
        throw allowanceOverlap(
          input.scope,
          other ?? { valid_from: input.valid_from, valid_to: input.valid_to },
        )
      }
      const row = mapContractAllowanceRow(await readContractAllowanceOrThrow(tx, id))
      await auditAllowanceWrite(ctx, {
        contractId,
        action: 'create',
        before: null,
        after: row,
        reason: input.reason,
      })
      return row
    })
  }

  /**
   * Close plus successor on ONE transaction, the contract amendment's own shape (A8,
   * DD-9). The predecessor's `valid_to` and the successor's `valid_from` are one value,
   * so a changed amount is a new window and never an in-place edit (AD-2).
   */
  async amendAllowance(
    contractId: string,
    allowanceId: string,
    input: AmendContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceAmendResult> {
    if (!input.effective_from) {
      throw validationFailed(
        [
          field(
            'effective_from',
            'required',
            'تاريخ سريان التعديل مطلوب',
            'an allowance amendment must carry the first day at the new value',
          ),
        ],
        'allowance amendment requires effective_from: the first day at the new value',
      )
    }
    if (!input.reason || input.reason.trim() === '') throw allowanceReasonRequired()

    return inTransaction(async (tx) => {
      await tx.query(`SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`, [ctx.principal.userAccountId])
      const contract = await readContractRowOrThrow(tx, contractId, input.effective_from)
      const predecessor = await readContractAllowanceOrThrow(tx, allowanceId)
      if (predecessor.employment_contract_id !== contractId) throw allowanceNotOnContract(allowanceId)
      if (predecessor.voided_at !== null) {
        throw validationFailed(
          [field('allowance_id', 'already_voided', 'لا يمكن تعديل بدل ملغي', 'a voided allowance cannot be amended')],
          'a voided allowance cannot be amended',
        )
      }

      if (input.effective_from <= predecessor.valid_from) {
        throw validationFailed(
          [
            field(
              'effective_from',
              'before_allowance_start',
              'تاريخ السريان يسبق بداية البدل',
              `effective_from must be after the allowance's own valid_from ` +
                `(${predecessor.valid_from})`,
            ),
          ],
          'an allowance amendment may not start before the window it amends',
        )
      }
      if (predecessor.valid_to !== null && predecessor.valid_to <= input.effective_from) {
        throw validationFailed(
          [
            field(
              'effective_from',
              'after_allowance_end',
              'البدل منتهٍ قبل تاريخ السريان المطلوب',
              `the allowance already ends on ${predecessor.valid_to}`,
            ),
          ],
          'an allowance amendment may not start after the window it amends has ended',
        )
      }

      const scope = input.changes.scope ?? predecessor.scope
      const amount = input.changes.amount ?? predecessor.amount
      const note =
        input.changes.note === undefined ? predecessor.note : input.changes.note

      assertAllowanceWithinContract(
        contract,
        input.effective_from,
        predecessor.valid_to,
        'effective_from',
        'effective_from',
      )
      await assertNoClosedPeriodOver(
        tx,
        [contract.department_id],
        input.effective_from,
        predecessor.valid_to,
      )

      // Checked BEFORE the close, so a refused amendment leaves the predecessor whole
      // rather than relying on the rollback to reopen it.
      const overlap = await findOverlappingAllowance(tx, {
        contractId,
        scope,
        from: input.effective_from,
        to: predecessor.valid_to,
        excludeId: allowanceId,
      })
      if (overlap) throw allowanceOverlap(scope, overlap)

      await closeContractAllowance(tx, allowanceId, input.effective_from)
      const successorId = ulid()
      try {
        await insertContractAllowance(tx, {
          id: successorId,
          contractId,
          allowanceTypeId: predecessor.allowance_type_id,
          scope,
          amount,
          validFrom: input.effective_from,
          validTo: predecessor.valid_to,
          note,
          createdBy: ctx.principal.userAccountId,
        })
      } catch (error) {
        if (!isExclusionViolation(error)) throw error
        const other = await findOverlappingAllowance(appPool(), {
          contractId,
          scope,
          from: input.effective_from,
          to: predecessor.valid_to,
          excludeId: allowanceId,
        })
        throw allowanceOverlap(
          scope,
          other ?? { valid_from: input.effective_from, valid_to: predecessor.valid_to },
        )
      }

      const closed = mapContractAllowanceRow(await readContractAllowanceOrThrow(tx, allowanceId))
      const successor = mapContractAllowanceRow(await readContractAllowanceOrThrow(tx, successorId))
      await auditAllowanceWrite(ctx, {
        contractId,
        action: 'update',
        before: predecessor ? mapContractAllowanceRow(predecessor) : null,
        after: successor,
        reason: input.reason,
      })
      return { closed, successor }
    })
  }

  /**
   * Ends a window at `effective_to` — the first day it is NOT live, `[from, to)` (PD-39).
   * A close may only SHORTEN: pushing `valid_to` out is a new window, not an end.
   */
  async endAllowance(
    contractId: string,
    allowanceId: string,
    input: EndContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow> {
    if (!input.reason || input.reason.trim() === '') throw allowanceReasonRequired()
    return inTransaction(async (tx) => {
      await tx.query(`SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`, [ctx.principal.userAccountId])
      const contract = await readContractRowOrThrow(tx, contractId, input.effective_to)
      const before = await readContractAllowanceOrThrow(tx, allowanceId)
      if (before.employment_contract_id !== contractId) throw allowanceNotOnContract(allowanceId)
      if (before.voided_at !== null) {
        throw validationFailed(
          [field('allowance_id', 'already_voided', 'لا يمكن إنهاء بدل ملغي', 'a voided allowance cannot be ended')],
          'a voided allowance cannot be ended',
        )
      }

      if (input.effective_to <= before.valid_from) {
        throw validationFailed(
          [
            field(
              'effective_to',
              'before_allowance_start',
              'تاريخ الإنهاء يسبق بداية البدل',
              `effective_to must be after the allowance's valid_from (${before.valid_from})`,
            ),
          ],
          'an allowance may not end before it started',
        )
      }
      if (before.valid_to !== null && input.effective_to > before.valid_to) {
        throw validationFailed(
          [
            field(
              'effective_to',
              'extends_ended_allowance',
              'البدل منتهٍ بالفعل في تاريخ أبكر — التمديد ليس إنهاءً',
              `the allowance already ends on ${before.valid_to}; an end may only bring ` +
                'that date forward',
            ),
          ],
          'an end may only shorten an allowance, never extend it',
        )
      }

      assertAllowanceWithinContract(
        contract,
        before.valid_from,
        input.effective_to,
        'effective_to',
        'effective_to',
      )
      // E2E-013's twin: an end stops covering `[effective_to, old valid_to)`, and a closed
      // month inside that span was paid on this allowance.
      await assertNoClosedPeriodOver(
        tx,
        [contract.department_id],
        input.effective_to,
        before.valid_to,
      )
      await closeContractAllowance(tx, allowanceId, input.effective_to)

      const after = mapContractAllowanceRow(await readContractAllowanceOrThrow(tx, allowanceId))
      await auditAllowanceWrite(ctx, {
        contractId,
        action: 'update',
        before: mapContractAllowanceRow(before),
        after,
        reason: input.reason,
      })
      return after
    })
  }

  /** G-82: void a mis-keyed row without changing its dated window or deleting its history. */
  async voidAllowance(
    contractId: string,
    allowanceId: string,
    input: VoidContractAllowanceInput,
    ctx: ScopeContext,
  ): Promise<ContractAllowanceReadRow> {
    if (!input.reason || input.reason.trim() === '') throw allowanceReasonRequired()
    return inTransaction(async (tx) => {
      await tx.query(`SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`, [ctx.principal.userAccountId])
      await tx.query('SELECT id FROM contract_allowance WHERE id = $1 FOR UPDATE', [allowanceId])
      const beforeDb = await readContractAllowanceOrThrow(tx, allowanceId)
      if (beforeDb.employment_contract_id !== contractId) throw allowanceNotOnContract(allowanceId)
      const contract = await readScopedContractRowOrThrow(tx, contractId, beforeDb.valid_from, ctx)
      const before = mapContractAllowanceRow(beforeDb)
      if (before.voided_at !== null) {
        throw validationFailed(
          [field('allowance_id', 'already_voided', 'هذا البدل ملغي بالفعل', 'this contract allowance is already voided')],
          'this contract allowance is already voided',
        )
      }

      try {
        await assertNoClosedPeriodOver(
          tx,
          [contract.department_id],
          before.valid_from,
          before.valid_to,
        )
      } catch (error) {
        if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.PeriodClosed) {
          throw allowanceVoidLocked(allowanceId, 'closed_month')
        }
        throw error
      }

      const allowanceSource = `contract_allowance#${allowanceId}`
      const { rows: settledLines } = await tx.query<{ payslip_id: string }>(
        `SELECT DISTINCT p.id AS payslip_id
           FROM payslip_line pl
           JOIN resolution_trace rt ON rt.id = pl.trace_id
           JOIN payslip p ON p.id = pl.payslip_id
           LEFT JOIN settlement s ON p.id = ANY(s.payslip_ids)
           LEFT JOIN payment_instruction pi ON pi.settlement_id = s.id
          WHERE rt.steps @> jsonb_build_array(jsonb_build_object('from', $1::text))
            AND (p.status = 'settled' OR s.status = 'settled' OR pi.payment_file_id IS NOT NULL)
          LIMIT 1`,
        [allowanceSource],
      )
      if (settledLines.length > 0) throw allowanceVoidLocked(allowanceId, 'settled')

      const reason = input.reason.trim()
      await voidContractAllowance(tx, allowanceId, {
        actorId: ctx.principal.userAccountId,
        reason,
      })
      const after = mapContractAllowanceRow(await readContractAllowanceOrThrow(tx, allowanceId))
      await auditAllowanceWrite(ctx, {
        contractId,
        action: 'update',
        before,
        after,
        reason: `إلغاء بدل العقد: ${reason}`,
      })
      return after
    })
  }
}

/** Scoped single read, for the controller's 404 path. */
export async function readContractForCaller(
  contractId: string,
  ctx: ScopeContext,
): Promise<EmploymentContractRow> {
  const row = await readScopedContractRowOrThrow(appPool(), contractId, ctx.asOf, ctx)
  return projected(row, ctx)
}
