import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * The overtime-authorisation gate, per department (FR-ATT-6, third meeting §1.2,
 * phase-3 spec §2.14 and §3).
 *
 * WIDENED IN PHASE 3, and the old shape could not express the customer's own
 * sentence. Phase 0 shipped `{enabled, required: boolean, document_required: boolean}`.
 * A boolean has two values and the meeting named three:
 *
 *   «أي واحد بطلع نص ساعة زيادة بصير بده إضافة، بصير معقّدة»
 *   — everyone who runs half an hour over needing an authorisation is unworkable,
 *     which is `required_above_threshold`, and no boolean can say it.
 *
 * `document_required` is DELETED, and its deletion is the point. PRD-INV-21 makes the
 * supporting document a SCHEMA fact — `overtime_authorization.document_key` is
 * `NOT NULL REFERENCES stored_object(key)` — so an authorisation without its document
 * is not a row this database can hold. A rule parameter that could be switched to
 * `false` said the opposite: that the document is a site-local preference. It was
 * never wired to anything, and a control that is present, configurable and dead is
 * the failure mode this project keeps finding.
 *
 * `not_required` is LEGACY AND REPORTED, not hidden: spec §3's completeness assertion
 * lists every department resolved to it, so «this department does not gate overtime»
 * is a choice somebody can see on a report rather than a silence.
 *
 * The gate's effective DATE is not here. `legal_entity.ot_authorization_gate_from`
 * (PD-13, migration 0303) is a legal-entity configuration: it is the go-live moment,
 * one per company, and a per-department rule parameter would let a department opt out
 * of history.
 */
export const otAuthorizationParameters = z.strictObject({
  enabled: templateEnabled,
  mode: z.enum(['required', 'required_above_threshold', 'not_required']).default('required'),
  /**
   * The threshold, in hours as a decimal STRING (INV-5), that
   * `required_above_threshold` compares a period's overtime against. Meaningless —
   * and ignored — under the other two modes; kept as a plain optional rather than a
   * discriminated union because a rule's parameters are MERGED over the template's
   * defaults as flat JSON (spec §2.2) and a union cannot survive that merge.
   */
  threshold_hours_per_period: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string, e.g. "2.0000"')
    .default('0.0000'),
})
export type OtAuthorizationParameters = z.infer<typeof otAuthorizationParameters>
