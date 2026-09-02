import type { OcrSuggestion, OcrSuggestionField, OcrSuggestions, PersonDocument } from '@tajwal/contracts'
import type { OcrAssist } from './index.js'

/**
 * The OCR stub (spec §1.3, §2.4). The ONLY implementation phase 1 ships, and a
 * deliberate one: a real provider is a LATER ADAPTER, and nothing in this phase depends
 * on which one it turns out to be.
 *
 * **It fills the form and decides nothing.** Every suggestion carries a confidence and
 * `accepted: false`, because the engineer standing next to the man is who confirms a weak
 * reading before it becomes his national id. Nothing here writes a person field —
 * `OnboardingService.ocr()` stores the result on the draft and on the document, and the
 * corrections come back through `update()` with a human behind them (INV-8: a machine may
 * present evidence and may not reach a verdict).
 *
 * **The Civil Status API is a feature flag with NO implementation** — no method, no
 * adapter, no branch, here or anywhere. A flag with a plausible stub behind it is
 * indistinguishable at the screen from a working integration, and the first person to
 * discover the difference would be an engineer in the field trusting a national id nobody
 * verified.
 *
 * The four readings and their confidences are the E-7 prototype's own
 * (`app/src/pages/employee/E07FieldOnboarding.tsx`), so the wired screen shows what the
 * demo showed. `birth_date` is normalised to `yyyy-MM-dd` — the prototype prints
 * `14/03/1996` for a human, and this value is destined for `dateString` the moment the
 * engineer accepts it.
 */

const STUB_READINGS: ReadonlyArray<{
  field: OcrSuggestionField
  value: string
  confidence: number
}> = [
  { field: 'name_ar', value: 'خالد سعيد الطراونة', confidence: 96 },
  { field: 'national_id', value: '9911234567', confidence: 94 },
  { field: 'birth_date', value: '1996-03-14', confidence: 88 },
  { field: 'nationality', value: 'أردني', confidence: 98 },
]

export function createStubOcr(): OcrAssist {
  return {
    async suggest(document: PersonDocument): Promise<OcrSuggestions> {
      const fields: OcrSuggestion[] = STUB_READINGS.map((reading) => ({
        field: reading.field,
        value: reading.value,
        confidence: reading.confidence,
        // Never true from a provider. `accepted` is what the ENGINEER sets by
        // confirming; a provider that set it would have decided, and the confirmation
        // step would exist only on the screen.
        accepted: false,
      }))
      return {
        // Suggestions belong to a DOCUMENT, not to a draft: two photographs of two
        // documents are two readings, and the draft holds the latest.
        document_id: document.id,
        provider: 'stub',
        fields,
      }
    },
  }
}
