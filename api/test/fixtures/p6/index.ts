/**
 * Phase-6 fixtures — the barrel. `chains.ts` (approval chains/stations, the
 * `seedSubjectAtStation` placement helper), `actors.ts` (station/client-rep/
 * employee accounts and sessions), `subjects.ts` (`seedChainWorld`, the one
 * call every M spec starts from). One import site for the whole phase, the
 * same convention `fixtures/p3/index.ts` uses for its own three files.
 */
export * from './chains.js'
export * from './actors.js'
export * from './subjects.js'
export * from './external-users.js'
export * from './delegations.js'
export * from './shutdown-batch.js'
export * from './notifications.js'
