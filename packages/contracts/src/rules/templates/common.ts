import { z } from 'zod'

/**
 * Shared parameter shapes for the rule templates (spec §1.2, guardrail 1).
 *
 * Every parameter of every template carries a default, so a rule set is never
 * partially specified: a rule may omit a parameter and the default is what stops
 * that omission becoming a hole at resolve time. `parameter_schema` on
 * `rule_template` is JSON Schema generated from these Zod schemas by the seed.
 *
 * Money-like parameters are STRINGS ("600.0000"), never JS numbers — a float that
 * has already lost precision cannot be recovered by validating it later (INV-5).
 * They are not `Money` objects because template parameters cross the wire as JSON
 * and are merged over template defaults as plain values (spec §2.2).
 */

/** A decimal-as-string parameter: optional sign, up to four decimal places. */
export const templateMoney = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/, 'a decimal string with up to 4 places, e.g. "600.0000"')

/** Every template can be switched off without deleting the rule that carries it. */
export const templateEnabled = z.boolean().default(true)
