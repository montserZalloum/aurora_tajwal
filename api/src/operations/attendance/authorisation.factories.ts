import type { OvertimeAuthorizationService } from './index.js'
import type { OvertimeCoverageReader } from '@tajwal/contracts'
import type { ExplainableResolver } from '../../kernel/rules/index.js'
import { buildOvertimeAuthorizationService } from './authorisation/overtime-authorization.service.js'
import {
  buildOvertimeCoverageReader,
  type CoverageSubjectLookup,
} from './authorisation/overtime-coverage-reader.js'
import { createLocalVolumeObjectStore } from '../../platform/object-store/index.js'

/**
 * P3-T10 owns this file: overtime authorisation, the coverage reader and the gate-from date.
 *
 * ZERO-ARGUMENT SIGNATURES, KEPT (house rule): `inv-21.spec.ts`'s write-order case and both
 * gate specs call these bare. The object store is resolved HERE, per call, never once at
 * construction (`unresolved-badge.controller.ts`'s own precedent) — `createTestApp()` compiles
 * the whole `AppModule` for every HTTP spec in the repository, so a factory resolved earlier
 * would take all of them down at bootstrap, not just this lane's.
 */

export function createOvertimeAuthorizationService(): OvertimeAuthorizationService {
  return buildOvertimeAuthorizationService({ objects: createLocalVolumeObjectStore() })
}

/**
 * P4-FIX-15: the optional resolver lets a classification run hand the reader its run-scoped
 * cached resolver, so the `ot_authorization` candidate list is loaded once for the month
 * instead of once per date. Bare callers keep phase 3's `createResolver()`. The optional
 * `subjectOf` hands it the run's batch-loaded targeting subjects, so the reader never issues a
 * per-record subject read inside a run (P4-FIX-15's statement budget).
 */
export function createOvertimeCoverageReader(
  resolver?: ExplainableResolver,
  subjectOf?: CoverageSubjectLookup,
): OvertimeCoverageReader {
  return buildOvertimeCoverageReader(resolver, subjectOf)
}
