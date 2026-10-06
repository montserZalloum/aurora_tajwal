/**
 * Attendance contracts (phase 3) — ingestion, the record and its two layers, the T-1 grid,
 * the review queue, overtime authorisation, devices and the travel matrix, and the offline
 * sync surface.
 *
 * ONE BARREL, re-exported wholesale from the package root the way `rostering/index.ts` is,
 * because the root barrel is hand-maintained and a file that is not listed in it is
 * invisible to every consumer without a compile error to say so.
 *
 * `enums.ts` comes FIRST and is not optional reading. Every closed vocabulary this phase
 * uses lives there once — twenty queue kinds, four source flags, the five overtime scopes,
 * the three sync commands — because eight modules, twenty services and seventeen screens
 * read the same words and a second copy of `punch_state` is a second chance to write
 * `'checkin'`. It also carries `RESOLUTION_KINDS_BY_QUEUE_KIND` (PD-116), which is the
 * table the queue's 422 is checked against and the reason a phase-4 kind cannot land
 * without its resolutions.
 *
 * WHAT IS NOT HERE. Nothing that prices anything: the classification buckets, the
 * authorised/unauthorised overtime split and the midnight/PH candidates are phase 4's, and
 * this phase's grid row types carry them as NULL until that phase lands — rendered as «—»,
 * never as 0, because «not computed yet» and «zero» are different answers.
 */

export * from './enums.js'
export * from './punch.js'
export * from './segment.js'
export * from './import-templates.js'
export * from './record.js'
export * from './day-facts.js'
export * from './grid.js'
export * from './queue.js'
export * from './authorisation.js'
export * from './device.js'
export * from './sync.js'
export * from './daily-sheet-readiness.js'
export * from './timesheet-import.js'
