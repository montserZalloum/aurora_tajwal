import type {
  CoverageSubject,
  OvertimeCoverage,
  OvertimeCoverageReader,
} from '@tajwal/contracts'
import { describe, expect, it, vi } from 'vitest'
import { createAuthorisationSplitService } from '../../../src/operations/classification/index.js'

const HOUR = 3_600

function subject(entryDate: string, overtimeSeconds: number): CoverageSubject {
  return {
    attendance_record_id: `record-${entryDate}`,
    person_id: 'person-1',
    employment_contract_id: 'contract-1',
    department_id: 'department-1',
    work_package_id: null,
    entry_date: entryDate,
    overtime_eligible: true,
    overtime: { seconds: overtimeSeconds },
  }
}

function readerWithCover(
  cover: OvertimeCoverageReader['cover'],
): OvertimeCoverageReader {
  return {
    cover,
    resolvePolicy: async () => {
      throw new Error('the third pass must consume cover(), not resolve policy itself')
    },
  }
}

describe('third-pass authorisation · per-run state', () => {
  it('spends a period threshold before a finite authorisation, including cumulative crossings', async () => {
    const thresholdSeconds = 8 * HOUR
    const remainingSeconds = 5 * HOUR
    const cover = vi.fn<OvertimeCoverageReader['cover']>(async (record) => {
      const overtimeSeconds = record.overtime.seconds
      if (overtimeSeconds <= thresholdSeconds) {
        return {
          policy: 'required_above_threshold',
          reason: 'below_threshold',
          rule_id: 'rule-threshold',
          threshold: { seconds: thresholdSeconds },
          outcome: 'covered',
          authorization_id: null,
          remaining: null,
          covered: { seconds: overtimeSeconds },
          uncovered: { seconds: 0 },
        }
      }

      const coveredSeconds = Math.min(overtimeSeconds, remainingSeconds)
      return {
        policy: 'required_above_threshold',
        reason: coveredSeconds === overtimeSeconds ? 'authorised' : 'ceiling_exhausted',
        rule_id: 'rule-threshold',
        threshold: { seconds: thresholdSeconds },
        outcome: coveredSeconds === overtimeSeconds ? 'covered' : 'unauthorised',
        authorization_id: 'authorization-1',
        remaining: { seconds: remainingSeconds },
        covered: { seconds: coveredSeconds },
        uncovered: { seconds: overtimeSeconds - coveredSeconds },
      } satisfies OvertimeCoverage
    })
    const reader = readerWithCover(cover)
    const service = createAuthorisationSplitService()

    const first = await service.split(subject('2026-07-10', 6 * HOUR), '2026-07-10', reader)
    const second = await service.split(subject('2026-07-11', 6 * HOUR), '2026-07-11', reader)
    const third = await service.split(subject('2026-07-12', 6 * HOUR), '2026-07-12', reader)

    expect(first).toMatchObject({
      authorisedSeconds: 6 * HOUR,
      unauthorisedSeconds: 0,
      policyNote: 'below_threshold',
      authorisationId: null,
    })
    expect(second).toMatchObject({
      authorisedSeconds: 6 * HOUR,
      unauthorisedSeconds: 0,
      policyNote: null,
      authorisationId: 'authorization-1',
    })
    expect(third).toMatchObject({
      authorisedSeconds: 1 * HOUR,
      unauthorisedSeconds: 5 * HOUR,
      policyNote: 'ceiling_exhausted',
      authorisationId: 'authorization-1',
    })
    expect(cover).toHaveBeenCalledTimes(5)
    expect(cover.mock.calls.map(([record]) => record.overtime.seconds)).toEqual([
      6 * HOUR,
      6 * HOUR,
      12 * HOUR,
      6 * HOUR,
      14 * HOUR,
    ])
  })

  it('rejects overlapping calls so two readers cannot spend the same ceiling', async () => {
    let release!: (coverage: OvertimeCoverage) => void
    const pending = new Promise<OvertimeCoverage>((resolve) => {
      release = resolve
    })
    const reader = readerWithCover(async () => pending)
    const service = createAuthorisationSplitService()
    const firstSubject = subject('2026-07-10', HOUR)
    const first = service.split(firstSubject, firstSubject.entry_date, reader)

    await expect(
      service.split(subject('2026-07-11', HOUR), '2026-07-11', reader),
    ).rejects.toThrow('a split() call is already in flight')

    release({
      policy: 'required',
      reason: 'authorised',
      rule_id: 'rule-required',
      threshold: null,
      outcome: 'covered',
      authorization_id: 'authorization-1',
      remaining: { seconds: HOUR },
      covered: { seconds: HOUR },
      uncovered: { seconds: 0 },
    })
    await expect(first).resolves.toMatchObject({
      authorisedSeconds: HOUR,
      unauthorisedSeconds: 0,
    })
  })

  it('rejects out-of-order entry dates before consuming another reader result', async () => {
    const cover = vi.fn<OvertimeCoverageReader['cover']>(async (record) => ({
      policy: 'required',
      reason: 'no_authorisation',
      rule_id: 'rule-required',
      threshold: null,
      outcome: 'unauthorised',
      authorization_id: null,
      remaining: null,
      covered: { seconds: 0 },
      uncovered: record.overtime,
    }))
    const reader = readerWithCover(cover)
    const service = createAuthorisationSplitService()

    await service.split(subject('2026-07-11', HOUR), '2026-07-11', reader)
    await expect(
      service.split(subject('2026-07-10', HOUR), '2026-07-10', reader),
    ).rejects.toThrow('consumed in entry-date order')
    expect(cover).toHaveBeenCalledTimes(1)
  })
})
