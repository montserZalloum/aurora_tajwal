import type {
  Buckets,
  ClassificationSourceKey,
  ClassificationSourceParameters,
  DayInput,
} from '@tajwal/contracts'
import { calendarSource } from './calendar.js'
import { checkoutThresholdSource } from './checkout-threshold.js'
import { rosterComparisonSource } from './roster-comparison.js'

/**
 * The CLOSED source registry (spec §2.2, §3): the runner resolves the winning
 * `classification_source` parameter's `source` to an implementation here, and the row
 * stores the key. Adding a source is adding an entry to the map, never widening a fallback.
 *
 * AN UNREGISTERED KEY IS A HALT, NEVER A FALLBACK (spec §2.2, §3 completeness). Returning a
 * different registered source would classify a day by an identity nobody asked for and write
 * the WRONG key on the row; returning an empty shape would be a control that is present, green
 * and dead. So `forKey` throws a named error and the runner records the subject as halted.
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

const CLASSIFICATION_SOURCES: ReadonlyMap<ClassificationSourceKey, ClassificationSourceShape> = new Map<
  ClassificationSourceKey,
  ClassificationSourceShape
>([
  ['roster_comparison', rosterComparisonSource],
  ['checkout_threshold', checkoutThresholdSource],
  ['calendar', calendarSource],
])

/** Thrown by the registry when a resolved source has no implementation in this phase. */
export class UnregisteredClassificationSourceError extends Error {
  constructor(sourceKey: ClassificationSourceKey) {
    super(
      `classification source '${sourceKey}' is not registered in the current source map ` +
        `(spec §2.2, §3). An unregistered source is a halt, never a fallback.`,
    )
    this.name = 'UnregisteredClassificationSourceError'
  }
}

/** Builds the registry the barrel's `createClassificationSourceRegistry` hands out. */
export function buildClassificationSourceRegistry(): ClassificationSourceRegistryShape {
  return {
    forKey(key: ClassificationSourceKey): ClassificationSourceShape {
      const source = CLASSIFICATION_SOURCES.get(key)
      if (source === undefined) throw new UnregisteredClassificationSourceError(key)
      return source
    },
  }
}
