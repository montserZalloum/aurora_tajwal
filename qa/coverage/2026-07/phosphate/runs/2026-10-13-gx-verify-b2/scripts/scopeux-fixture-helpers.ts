import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { e3, e7, r5, t1 } from '../../../../../../../tools/e2e/actions/index.js'
import type { ActionOptions, ActionPage } from '../../../../../../../tools/e2e/actions/types.js'

export type SourceContractTerms = {
  site: string
  department: string
  jobTitle: string
  jobTitleCode: string
  attendanceType: string
  payRate: string
  grade: string | null
  workPackage?: string
  rosterPattern: string
  rosterPatternId?: string
}

/** Creates only a synthetic employee/contract through E-7/E-3, then assigns the source-backed roster pattern in R-5.
 * The returned business identifiers are for immediate in-memory follow-up only; callers must never serialize them. */
export async function createDerivedWorkerContract(
  hrPage: ActionPage,
  projectPage: ActionPage,
  input: { alias: string; hireDate: string; validFrom: string; terms: SourceContractTerms },
  opts: ActionOptions,
): Promise<{ personId: string; jobNumber: string; contractId: string; onboardingStatus: number; contractStatus: number; rosterStatus: number }> {
  const draft = await e7.createDraft(hrPage, { alias: input.alias, site: input.terms.site, hireDate: input.hireDate }, opts) as { id?: string }
  if (!draft.id) throw new HarnessError('AUTOMATION', `E-7 did not create a draft for ${input.alias}.`)
  await e7.submit(hrPage, { draftId: draft.id, alias: input.alias }, opts)
  const approval = await e7.approve(hrPage, { draftId: draft.id, alias: input.alias }, opts) as { status?: number; json?: { personId?: string; masterJobNumber?: string } }
  const personId = approval.json?.personId
  const jobNumber = approval.json?.masterJobNumber
  if (!personId || !jobNumber) throw new HarnessError('AUTOMATION', `E-7 approval did not return in-memory business keys for ${input.alias}.`)
  const contract = await e3.createContract(hrPage, {
    person: jobNumber,
    personId,
    site: input.terms.site,
    department: input.terms.department,
    jobTitle: input.terms.jobTitle,
    jobTitleCode: input.terms.jobTitleCode,
    attendanceType: input.terms.attendanceType,
    payRate: input.terms.payRate,
    grade: input.terms.grade,
    ...(input.terms.workPackage ? { workPackage: input.terms.workPackage } : {}),
    effectiveFrom: input.validFrom,
    isPrimary: true,
  }, opts) as { status?: number; json?: { contract?: { id?: string } } }
  const contractId = contract.json?.contract?.id
  if (!contractId) throw new HarnessError('AUTOMATION', `E-3 did not return an in-memory contract key for ${input.alias}.`)
  const roster = await r5.assign(projectPage, {
    person: jobNumber,
    validFrom: input.validFrom,
    contract: contractId,
    pattern: input.terms.rosterPattern,
    ...(input.terms.rosterPatternId ? { patternId: input.terms.rosterPatternId } : {}),
  }, opts) as { status?: number }
  return {
    personId,
    jobNumber,
    contractId,
    onboardingStatus: approval.status ?? 0,
    contractStatus: contract.status ?? 0,
    rosterStatus: roster.status ?? 0,
  }
}

/** Adds one QA-only typed attendance record through T-1; clocks must come from the caller's source-backed pair. */
export async function createTypedDerivedAttendance(
  supervisorPage: ActionPage,
  input: { alias: string; contractId: string; date: string; siteName: string; departmentName: string; clockIn: string; clockOut: string },
  opts: ActionOptions,
): Promise<{ status: number; cellText: string }> {
  const result = await t1.createManualEntry(supervisorPage, {
    ...input,
    // The T-1 control is a synthetic worker with no device punch; this is an
    // active product reason label and does not require a note.
    reasonCode: 'لم تُسجَّل بصمة',
    note: 'DERIVED QA control: supervisor-typed entry using the source-backed July pair.',
  }, opts)
  return { status: result.status, cellText: result.cellText }
}
