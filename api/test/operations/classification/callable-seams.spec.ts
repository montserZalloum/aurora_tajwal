import { describe, expect, it } from 'vitest'
import type {
  AuthorisationPolicyNote,
  MidnightPhChoicePayload,
  MidnightPhEntryCover,
  MidnightPhSplitResult,
  PersonDayClassificationInput,
} from '../../../src/operations/classification/index.js'
import {
  createAuthorisationSplitService,
  createClassificationTraceBuilder,
  createMidnightPhSecondPass,
  createMultiplierResolver,
  createPersonDayClassificationService,
} from '../../../src/operations/classification/index.js'

/**
 * P4-FIX-02's focused proof that every seam P4-T03's red suite reaches through the
 * classification barrel is CALLABLE, type-safe and throws `owedBy` naming its EXACT
 * owner — the red ORCHESTRATION §2.5 A asks for («an `owedBy()` throw»), never a
 * `404`, a fixture error or an uncollectable suite.
 *
 * This is deliberately NOT the P4-T03 suite: it exercises the seam contract only,
 * not the behaviour each owner will implement. It exists because a TypeScript
 * annotation cannot assert a throw message.
 */
const SEAMS: ReadonlyArray<[service: string, factory: () => unknown, task: string]> = [
  ['MidnightPhSecondPass', createMidnightPhSecondPass, 'P4-T05'],
  ['AuthorisationSplitService', createAuthorisationSplitService, 'P4-T06'],
  ['MultiplierResolver', createMultiplierResolver, 'P4-T07'],
  ['ClassificationTraceBuilder', createClassificationTraceBuilder, 'P4-T07'],
  ['PersonDayClassificationService', createPersonDayClassificationService, 'P4-T08'],
]

describe('P4-FIX-02 · classification seams throw owedBy naming their owner', () => {
  for (const [service, factory, task] of SEAMS) {
    it(`${service} names ${task}`, () => {
      expect(() => factory(), service).toThrow(
        `${service} is not implemented yet — ${task} owes it`,
      )
    })
  }
})

/**
 * P4-FIX-02 review fixes, asserted by the compiler (the api `tsconfig.json` includes
 * `test/`, so `pnpm typecheck` is the judge; the runtime below is inert): the split
 * result is self-contained enough for `buildChoicePayload` to be pure, the entry
 * cover cannot be a rest day, the person-day input cannot smuggle pre-loaded rows
 * past the service's own load, and a typo-shaped policy note is not in the sourced
 * vocabulary.
 */
const pureChoicePayload = (result: MidnightPhSplitResult): MidnightPhChoicePayload => ({
  firstPass: result.firstPass,
  computedOvertimeFirst: result.overtimeFirst,
  computedBasicFirst: result.basicFirst,
  weightedHoursDelta: result.weightedHoursDelta,
  defaultSource: result.defaultSource,
})

describe('P4-FIX-02 · the fixed seam contracts are implementable and narrowed', () => {
  it('holds at compile time', () => {
    // @ts-expect-error `rest` is not a MidnightPhEntryCover kind
    const restCover: MidnightPhEntryCover = { kind: 'rest', seconds: 0 }

    const preloadedRows: PersonDayClassificationInput = {
      personId: 'p',
      entryDate: '2026-07-01',
      statutoryDaySeconds: 28800,
      // @ts-expect-error dayClassifications is not part of the service input
      dayClassifications: [],
    }

    // @ts-expect-error not an OtCoverageReason and not the pre-gate note
    const typoNote: AuthorisationPolicyNote = 'gate_off_before_date'

    expect([pureChoicePayload, restCover, preloadedRows, typoNote]).toBeDefined()
  })
})
