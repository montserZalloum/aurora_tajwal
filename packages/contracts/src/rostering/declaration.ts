import { z } from 'zod'
import { code, id, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'

export const listDeclarationsQuerySchema = z.strictObject({
  department: id.optional(),
  period: periodString.optional(),
  contract: id.optional(),
  ...pageQuerySchema.shape,
})
export type ListDeclarationsQuery = z.infer<typeof listDeclarationsQuerySchema>

/**
 * The client's declared roster, and the variance (BR-24, FR-ROS-8; spec §1.4 and §2.7).
 *
 * Maint's client declares 24 of 39 workers on 12×2 while payroll computes all 39 as
 * monthly 8 h + 1.25 OT, and BOTH ARE CORRECT. One is a coverage commitment the client
 * bought; the other is the employment agreement the men are paid under. This is therefore
 * a MAPPING WITH AN INTENTIONAL GAP, not a reconciliation — the gap is the margin, and
 * phase 7 prices it. A screen that presents it as a discrepancy to be closed is a screen
 * that will get somebody to close it.
 *
 * Import obeys CONVENTIONS §4: the first call PARSES and returns the rows and the unmapped
 * codes, and writes nothing. `confirm=true` writes. An importer that only says "ok" is a
 * defect, because the codes it could not map are the whole reason a human is looking.
 */

/** Duty strings as the client writes them: `"12*2"` is twelve hours, two shifts; `"6*1"` six, one. */
export const dutyString = z
  .string()
  .regex(/^\d{1,2}(\.\d)?\*\d{1,2}$/, 'a duty string as <hours>*<shifts>, e.g. "12*2"')

export const importDeclarationSchema = z.object({
  commercial_contract_id: id,
  department_id: id,
  period: periodString,
  /** Parsed from the uploaded file by the API; posted directly by tests and by R-9's editor. */
  rows: z
    .array(
      z.object({
        declared_shift_code: code,
        duty_string: dutyString.nullable().default(null),
        declared_headcount: z.int().min(0).max(100_000),
        raw_source: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .min(1)
    .max(2000)
    // One row per code, because the table allows one (`client_roster_declaration_one_per_code`):
    // a batch naming a code twice would preview both as `added` and then fail on the unique
    // constraint at confirm — refused here, with the second occurrence's path, instead.
    .superRefine((rows, ctx) => {
      const seen = new Set<string>()
      rows.forEach((row, index) => {
        if (seen.has(row.declared_shift_code)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'declared_shift_code'],
            message: `declared_shift_code "${row.declared_shift_code}" appears more than once in this batch`,
          })
        }
        seen.add(row.declared_shift_code)
      })
    }),
  import_batch_ref: z.string().min(1).max(64).nullable().default(null),
})
export type ImportDeclarationInput = z.infer<typeof importDeclarationSchema>

export const putDeclarationMappingSchema = z.object({
  mapped_pattern_id: id.nullable(),
})
export type PutDeclarationMappingInput = z.infer<typeof putDeclarationMappingSchema>

/** What the import answers with BEFORE `confirm=true`. Unmapped codes come first, deliberately. */
export type DeclarationImportPreview = {
  commercial_contract_id: string
  department_id: string
  period: string
  /** Codes with no mapping to an internal pattern. The reason a person is reading this. */
  unmapped_codes: readonly { declared_shift_code: string; duty_string: string | null; declared_headcount: number }[]
  rows: readonly {
    declared_shift_code: string
    duty_string: string | null
    declared_headcount: number
    mapped_pattern_id: string | null
    mapped_pattern_code: string | null
    mapped_pattern_name_ar?: string | null
    change: 'added' | 'changed' | 'unchanged'
  }[]
  declared_headcount_total: number
  written: boolean
}

export type DeclarationRow = {
  id: string
  legal_entity_id: string
  commercial_contract_id: string
  department_id: string
  period: string
  declared_shift_code: string
  duty_string: string | null
  declared_headcount: number
  mapped_pattern_id: string | null
  mapped_pattern_code: string | null
  mapped_pattern_name_ar?: string | null
  import_batch_ref: string | null
  import_batch_label?: string | null
  imported_at: string
  imported_by: string | null
  imported_by_display_name?: string | null
}

export const varianceQuerySchema = z.strictObject({
  /** Narrows BOTH sides to the departments of this client's sites (department → site → client). */
  client: id.optional(),
  /** Narrows BOTH sides to this site's departments. */
  site: id.optional(),
  contract: id.optional(),
  department: id.optional(),
  period: periodString,
  ...pageQuerySchema.shape,
})
export type VarianceQuery = z.infer<typeof varianceQuerySchema>

/**
 * Heads and SECONDS, and nothing else. The priced column is phase 7 (`B-4`, third meeting
 * §4.5) and R-10 shows it disabled with a hint — a `priced` field that arrived empty here
 * would be read as zero margin by the first report that touched it.
 */
export type VarianceRow = {
  department_id: string
  department_name_ar: string
  /** The department's own site — two sites may each hold a department of the same name. */
  site_id: string
  site_name_ar: string
  period: string
  declared_heads: number
  employed_heads: number
  /** heads × duty hours × days in the period, from the declaration. */
  declared_seconds: number
  /** Σ of the projections' `roster_seconds` for the contracts with a segment in the period. */
  roster_seconds: number
  head_gap: number
  seconds_gap: number
  unmapped_codes: readonly string[]
}
