import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dailySheetReadinessBlockerKind } from '@tajwal/contracts'

const facts = vi.hoisted(() => ({
  presence: [] as Array<{ id: string; person_id: string; date: string; kind: string }>,
  gaps: [] as Array<{
    employment_contract_id: string
    person_name_ar: string | null
    job_no: string | null
    date: string
    state: 'pending' | 'not_assessed'
    hasHold: boolean
  }>,
}))

vi.mock('../../../src/operations/attendance/facts/day-facts.js', () => ({
  readPresenceHoldingItems: async () => facts.presence,
}))
vi.mock('../../../src/operations/attendance/facts/unassessed-day-gaps.js', () => ({
  legalEntityGateScope: () => ({}),
  readUnassessedDayGaps: async () => facts.gaps,
}))

import {
  classificationReadinessKind,
  computeDailySheetReadiness,
  DAILY_SHEET_READINESS_QUEUE_KINDS,
} from '../../../src/operations/attendance/daily-sheet-readiness.js'

const DATE = '2026-09-01'
const PERSON_ID = 'PRSN0000000000000000000001'
const CONTRACT_ID = 'EMPC0000000000000000000001'
const DEPARTMENT_ID = 'DEPT0000000000000000000001'
const SITE_ID = 'SITE0000000000000000000001'
const ENTITY_ID = 'ENTY0000000000000000000001'

type QueryRow = Record<string, unknown> & { kind?: string; status?: string }

function fakeTx(input: {
  outOfRoster?: QueryRow[]
  queues?: QueryRow[]
  runningRequests?: QueryRow[]
  classifications?: QueryRow[]
}) {
  return {
    async query<T>(text: string, values: readonly unknown[] = []) {
      if (text.includes('FROM employment_contract ec')) {
        return { rows: [{ id: CONTRACT_ID, person_id: PERSON_ID, display_name: 'عامل الاختبار', employee_number: '90001' }] as T[] }
      }
      if (text.includes('out_of_roster_accepted_at IS NULL')) {
        return { rows: (input.outOfRoster ?? []) as T[] }
      }
      if (text.includes('FROM review_queue_item q')) {
        expect(text).toContain("q.status <> 'resolved'")
        const allowed = values[1] as string[]
        return {
          rows: (input.queues ?? [])
            .filter((row) => allowed.includes(String(row.kind)) && row.status !== 'resolved') as T[],
        }
      }
      if (text.includes('FROM classification_request cr') && text.includes("cr.status = 'running'")) {
        return { rows: (input.runningRequests ?? []) as T[] }
      }
      if (text.includes('classification_coverage_gaps')) {
        return { rows: (input.classifications ?? []) as T[] }
      }
      throw new Error(`unexpected readiness query: ${text.slice(0, 80)}`)
    },
  }
}

function sheet() {
  return { departmentId: DEPARTMENT_ID, siteId: SITE_ID, date: DATE, legalEntityId: ENTITY_ID }
}

describe('daily-sheet readiness semantics', () => {
  beforeEach(() => {
    facts.presence = []
    facts.gaps = []
  })

  it('returns one structured blocker for every attendance decision kind', async () => {
    facts.presence = [
      'unpaired_punch', 'orphan_out', 'punch_state_breach', 'attribution_ambiguous',
    ].map((kind, index) => ({ id: `RQ-PRES-${index}`, person_id: PERSON_ID, date: DATE, kind }))
    facts.gaps = [{ employment_contract_id: CONTRACT_ID, person_name_ar: 'عامل الاختبار', job_no: '90001', date: DATE, state: 'not_assessed', hasHold: false }]

    const queueRows = DAILY_SHEET_READINESS_QUEUE_KINDS.map((kind, index) => ({
      id: `RQ-DECISION-${index}`,
      kind,
      person_id: PERSON_ID,
      employment_contract_id: CONTRACT_ID,
      display_name: 'عامل الاختبار',
      employee_number: '90001',
      status: 'open',
    }))
    const result = await computeDailySheetReadiness(fakeTx({
      outOfRoster: [{ employment_contract_id: CONTRACT_ID, person_id: PERSON_ID, display_name: 'عامل الاختبار', employee_number: '90001' }],
      queues: queueRows,
      runningRequests: [{ employment_contract_id: CONTRACT_ID }],
      classifications: [
        { employment_contract_id: CONTRACT_ID, gap: 'missing', halt: null },
        { employment_contract_id: CONTRACT_ID, gap: 'stale', halt: null },
        { employment_contract_id: CONTRACT_ID, gap: 'missing', halt: { code: 'NoActiveRuleSet' } },
        { employment_contract_id: CONTRACT_ID, gap: 'stale', halt: null, latest_run_status: 'failed' },
      ],
    }) as never, sheet())

    const actualKinds = new Set(result.blockers.map((blocker) => blocker.kind))
    expect(actualKinds).toEqual(new Set([
      ...dailySheetReadinessBlockerKind.options,
      'classification_in_progress',
    ]))
    expect(result.ready).toBe(false)
    expect(result.blockers.every((blocker) => blocker.employee.display_name === 'عامل الاختبار')).toBe(true)
    expect(result.blockers.every((blocker) => blocker.day === DATE && blocker.description.length > 0)).toBe(true)
    expect(result.blockers.some((blocker) => blocker.resolution?.href.includes(PERSON_ID))).toBe(true)
    expect(result.blockers.every((blocker) => !blocker.description.includes(PERSON_ID) && !blocker.description.includes(CONTRACT_ID))).toBe(true)
  })

  it('ignores informational T-7 items and resolved attendance decisions', async () => {
    const result = await computeDailySheetReadiness(fakeTx({
      queues: [
        { id: 'RQ-UNKNOWN-BADGE', kind: 'unknown_badge', person_id: null, status: 'open' },
        { id: 'RQ-AMBIGUOUS-BADGE', kind: 'ambiguous_badge', person_id: null, status: 'open' },
        { id: 'RQ-OVER-16H', kind: 'over_16h_person_day', person_id: PERSON_ID, status: 'open' },
        { id: 'RQ-ROSTER-MISMATCH', kind: 'roster_mismatch', person_id: PERSON_ID, status: 'open' },
        { id: 'RQ-RESOLVED-PUNCH', kind: 'unpaired_punch', person_id: PERSON_ID, status: 'resolved' },
      ],
    }) as never, sheet())

    expect(result).toMatchObject({ ready: true, blockers: [] })
  })

  it('blocks a relevant running request even when the coverage snapshot has no gap', async () => {
    const result = await computeDailySheetReadiness(fakeTx({
      runningRequests: [{ employment_contract_id: CONTRACT_ID }],
    }) as never, sheet())

    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({
      kind: 'classification_in_progress',
      description: expect.stringMatching(/[\u0600-\u06FF]/),
    }))
  })

  it('maps a running request or run to the in-progress blocker', () => {
    expect(classificationReadinessKind({
      gap: 'stale', halt: null, latest_request_status: 'running',
    })).toBe('classification_in_progress')
    expect(classificationReadinessKind({
      gap: 'missing', halt: null, latest_run_status: 'running',
    })).toBe('classification_in_progress')
  })

  it.each([
    ['missing', null, null, 'classification_missing'],
    ['stale', null, null, 'classification_stale'],
    ['missing', { code: 'NoActiveRuleSet' }, null, 'classification_failed'],
    ['stale', null, 'failed', 'classification_failed'],
  ] as const)('maps classification coverage %s / halt %s / run %s to %s', (gap, halt, latest_run_status, expected) => {
    expect(classificationReadinessKind({ gap, halt, latest_run_status })).toBe(expected)
  })
})
