/**
 * Workflow and portals (phase-6 spec §1, §2 and §4): approval chains and stations, the
 * one-subject act/reject path, bulk approval, the parallel client track, notifications,
 * close policy, and the client/employee portal shapes.
 *
 * ONE BARREL, re-exported wholesale from the package root — the same convention
 * `attendance/index.ts`, `payroll/index.ts` and `rostering/index.ts` already use, for
 * the same reason: the surface is one module in the PRD's own terms, and eight named
 * exports here would only make the next phase's addition harder to see.
 *
 * `enums.ts` first, unconditionally: every closed vocabulary this module uses — chain
 * scope kinds, station kinds and gates, the five subject flags the view computes plus
 * the sixth the service ANDs in (PD-457), the fourteen notification kinds — lives there
 * once, read before any schema that uses it.
 *
 * Note what is NOT here. No routes, no services — this package describes the wire
 * shapes the phase-6 API reads and writes, exactly as `classification/index.ts` and
 * `payroll/index.ts` describe theirs before their evaluators existed. No money: nothing
 * in this module prices anything; `subject_hours_snapshot` and `payable_seconds` are
 * integer seconds (INV-5), and the advance/leave amounts this module surfaces are
 * phase 5's `moneyString`/`daysString` rows, reused unchanged.
 */

export * from './enums.js'
export * from './attendance-approval.js'
export * from './chain.js'
export * from './action.js'
export * from './batch.js'
export * from './notification.js'
export * from './close-policy.js'
export * from './portal.js'
