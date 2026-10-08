import type { MeasuredQueueKind } from '@tajwal/contracts'
import { registerQueueRechecks, type QueueRecheck } from '../auto-close.js'
import { rosterMismatchRecheck } from '../../grid/roster-mismatch-trigger.js'
import { attributionAmbiguousRecheck } from './attribution-ambiguous.js'
import { ambiguousBadgeRecheck, unknownBadgeRecheck } from './badge.js'
import { departmentStringMismatchRecheck } from './department-string-mismatch.js'
import { geographicImplausibilityRecheck } from './geographic-implausibility.js'
import { over20hSpanRecheck } from './over-20h-span.js'
import { orphanOutRecheck, unpairedPunchRecheck } from './punch-pairing.js'

/**
 * The attendance module's re-check per `measured` queue kind it owns (`QUEUE_KIND_LIFECYCLE`).
 * The type is every such kind: a new one does not compile until it has its entry here.
 */
const ATTENDANCE_QUEUE_RECHECKS = {
  unpaired_punch: unpairedPunchRecheck,
  orphan_out: orphanOutRecheck,
  over_20h_span: over20hSpanRecheck,
  attribution_ambiguous: attributionAmbiguousRecheck,
  unknown_badge: unknownBadgeRecheck,
  ambiguous_badge: ambiguousBadgeRecheck,
  department_string_mismatch: departmentStringMismatchRecheck,
  roster_mismatch: rosterMismatchRecheck,
  geographic_implausibility: geographicImplausibilityRecheck,
} as const satisfies { readonly [K in MeasuredQueueKind<'attendance'>]: QueueRecheck }

export function registerAttendanceQueueRechecks(): void {
  registerQueueRechecks('attendance', ATTENDANCE_QUEUE_RECHECKS)
}
