import type {
  Buckets,
  ClassificationSourceKey,
  ClassificationSourceParameters,
  DayInput,
} from '@tajwal/contracts'
import { rosterComparisonSource } from './roster-comparison.js'

/**
 * The CLOSED source registry (spec §2.2, §3): the runner resolves the winning
 * `classification_source` parameter's `source` to an implementation here, and the row
 * stores the key. Only `roster_comparison` is registered in this phase; `checkout_threshold`
 * and `calendar` register alongside their evaluators in phase 7 WITHOUT a new branch —
 * adding a source is adding an entry to the map, never widening a fallback.
 *
 * AN UNREGISTERED KEY IS A HALT, NEVER A FALLBACK (spec §2.2, §3 completeness: «error when
 * source ≠ roster_comparison before phase 7 registers it»). Returning the roster source for
 * `calendar` would classify a day by an identity nobody asked for and write the WRONG key on
 * the row; returning an empty shape would be a control that is present, green and dead. So
 * `forKey` throws a named error and the runner records the subject as halted.
 *
 * NO IMPORT OF THE BARREL, even type-only — the classification/index -> sources/index ->
 * classification/index graph cycle. The local structural shapes below mirror the barrel's
 * public `ClassificationSource` / `ClassificationSourceRegistry`; the barrel's unchanged
 * factory return type is the compatibility check.
 */
type ClassificationSourceShape = {
  readonly key: ClassificationSourceKey
  firstPass(input: DayInput, params: ClassificationSourceParameters): Buckets
}

type ClassificationSourceRegistryShape = {
  forKey(key: ClassificationSourceKey): ClassificationSourceShape
}

const PHASE_4_SOURCES: ReadonlyMap<ClassificationSourceKey, ClassificationSourceShape> = new Map<
  ClassificationSourceKey,
  ClassificationSourceShape
>([['roster_comparison', rosterComparisonSource]])

/** Thrown by the registry when a resolved source has no implementation in this phase. */
export class UnregisteredClassificationSourceError extends Error {
  constructor(sourceKey: ClassificationSourceKey) {
    super(
      `classification source '${sourceKey}' is not registered in phase 4 — only ` +
        `'roster_comparison' is implemented, and the other two register with their ` +
        `evaluators in phase 7 (spec §2.2, §3). An unregistered source is a halt, never a ` +
        `fallback.`,
    )
    this.name = 'UnregisteredClassificationSourceError'
  }
}

/** Builds the registry the barrel's `createClassificationSourceRegistry` hands out. */
export function buildClassificationSourceRegistry(): ClassificationSourceRegistryShape {
  return {
    forKey(key: ClassificationSourceKey): ClassificationSourceShape {
      const source = PHASE_4_SOURCES.get(key)
      if (source === undefined) throw new UnregisteredClassificationSourceError(key)
      return source
    },
  }
}
