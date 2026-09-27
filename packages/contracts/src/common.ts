/**
 * Primitives shared by the phase-1 resource schemas (org, lookups, identity,
 * onboarding, users).
 *
 * Phase 0 wrote its one date field as a literal regex inline, because it had exactly
 * one. Phase 1 has around forty — every dated table in CONVENTIONS §3 surfaces as a
 * `valid_from` / `valid_to` pair on some form — and forty copies of a regex is forty
 * chances for one of them to be written `\d{2}-\d{2}-\d{4}` by somebody working fast.
 * Case A10 is the corpus's own version of that mistake: Tadamon's hire dates lived
 * INSIDE the name string, and nobody could compute end of service from them.
 *
 * The naming follows `rules/templates/common.ts`, which is the existing precedent for
 * a shared-primitives module in this package.
 */

import { z } from 'zod'

/** `yyyy-MM-dd`, the only date shape that crosses the wire. Business dates are Asia/Amman. */
export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as yyyy-MM-dd')
  .refine(
    (value) => {
      // The regex alone admits regex-valid, calendar-impossible strings (`2026-13-45`,
      // `2026-02-30`), which then reach date arithmetic as an «Invalid time value» 500 —
      // `sync.service.ts`'s `addBusinessDays` is one path, the landed
      // `POST /attendance/suggest?date=` is another. Refused here, at the edge, as a 422.
      const at = new Date(`${value}T00:00:00Z`)
      return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
    },
    { message: 'a real calendar date as yyyy-MM-dd' },
  )

/**
 * An accounting period, `yyyy-MM`. The unit almost every number in this system is
 * reported in — a payroll run, a projection row, a client's declared roster, an invoice.
 * The rules engine already uses the same shape as its narrowest targeting scope
 * (`rules/scope.ts`), and phase 2 is the first place it crosses the wire as a field.
 */
export const periodString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'a period as yyyy-MM')

/**
 * A wall-clock moment, `HH:mm`, in the site's own day — a shift window's start or end, or
 * the handover moment that splits a boundary day (FR-ROS-3a). No seconds: no shift in the
 * corpus turns over at 12:00:30, and a field that accepts one invites a handover that
 * cannot be typed back in.
 */
export const timeString = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time as HH:mm')

/**
 * A duration on the wire. Durations are INTEGER SECONDS everywhere (CONVENTIONS §3,
 * PRD-INV-5) and cross the wire as `{ seconds }` rather than as decimal hours, so no
 * client can re-derive them wrongly — `Hours.toJSON()` produces exactly this shape.
 */
export const secondsObject = z.object({ seconds: z.int() })
export type SecondsObject = z.infer<typeof secondsObject>

/**
 * A validity range, half-open `[from, to)`, `to: null` = open-ended — the same
 * convention as `daterange(valid_from, valid_to, '[)')` in every dated table and as
 * PD-23 fixed it for targeting. A closed upper bound is how two "current" rows both
 * match on the same day.
 */
export const validitySchema = z.object({
  valid_from: dateString,
  valid_to: dateString.nullable().default(null),
})
export type Validity = z.infer<typeof validitySchema>

/**
 * A money amount on the wire is a decimal STRING, never a JS number (INV-5). Four
 * decimal places matches NUMERIC(18,4); the client formats it, and `Money.of()` is the
 * only thing that parses it.
 */
export const moneyString = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/, 'a decimal string with up to 4 places, e.g. "40.0000"')

/** A non-negative money amount — rates, budgets and wages, none of which are ever negative. */
export const positiveMoneyString = z
  .string()
  .regex(/^\d+(\.\d{1,4})?$/, 'a non-negative decimal string with up to 4 places')

/**
 * A PATCH shape: every field optional and NO field defaulted.
 *
 * Zod 4's `.partial()` keeps each field's `.default()` (org.ts's PUTs say so too), so
 * `create.partial()` parses `{ site_id }` into a body that ALSO writes every defaulted
 * field — `national_id: null`, `ss_enrolled: false`… — over the row. A patch must name
 * only what the caller sent, which is what the repositories' `undefined`-skipping writes
 * already assume (E2E-007).
 */
export type PatchShape<S extends z.ZodRawShape> = {
  [K in keyof S]: z.ZodOptional<S[K] extends z.ZodDefault<infer Inner> ? Inner : S[K]>
}

export function patchOf<S extends z.ZodRawShape>(schema: z.ZodObject<S>): z.ZodObject<PatchShape<S>> {
  return z.object(
    Object.fromEntries(
      Object.entries(schema.shape).map(([key, field]) => [
        key,
        ((field instanceof z.ZodDefault ? field.unwrap() : field) as z.ZodType).optional(),
      ]),
    ) as unknown as PatchShape<S>,
  )
}

/** An entity id. Plain strings throughout this package — there are no branded id types. */
export const id = z.string().min(1).max(64)

/** Arabic display name. Required wherever the UI has to show something. */
export const nameAr = z.string().min(1).max(200)

/** Latin display name, optional everywhere: much of the corpus has no English name at all. */
export const nameEn = z.string().max(200).nullable().default(null)

/**
 * A short stable code a human types and greps for (`CL-01`, `JT-03`, `ATR-DEV-01`).
 * Constrained to the ASCII set the customer's own sheets use, because a code with an
 * Arabic character in it cannot be typed on the devices the site engineers carry.
 */
export const code = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'letters, digits, dot, dash and underscore')

/**
 * The reason a sensitive action was taken. §5.8 makes it mandatory on merge, department
 * close, role and visibility changes, external offboarding and contract amendment — and
 * "mandatory" has to mean something more than a non-empty string, or it becomes «تعديل».
 */
export const reasonText = z.string().min(3).max(1000)

/** The four ways a man's attendance is counted, exactly as the customer writes them. */
export const ATTENDANCE_TYPES = ['شهري', 'شفتات', 'يوميات', 'مقطوع'] as const
export type AttendanceType = (typeof ATTENDANCE_TYPES)[number]

/** How a contract's pay_rate is denominated. */
export const PAY_RATE_KINDS = ['monthly', 'daily', 'hourly'] as const
export type PayRateKind = (typeof PAY_RATE_KINDS)[number]

/**
 * The unit as the operator reads it — «أجر لكل يوم». It lives here and not in the app
 * because a refusal the API writes («يُسعَّر لكل شهر») and a label the screen draws have
 * to use the same word, or the operator is told the rate is wrong in vocabulary the form
 * never showed him.
 */
export const PAY_RATE_KIND_LABEL_AR = {
  monthly: 'شهر',
  daily: 'يوم',
  hourly: 'ساعة',
} as const satisfies Record<PayRateKind, string>

/**
 * How the attendance type denominates the rate — the client's own rule, given in the
 * call of 21 Sep: «ما رح يكون شهري ويكون ريته يومي». A شهري man is priced per month and
 * a يوميات man per day, and the roster he happens to work (4x4, 6x1, 12x2, 7x7) changes
 * neither: «بس ستل الريت واحد».
 *
 * `شفتات` IS MONTHLY (E2E-006, owner ruling 26 Sep). The 21 Sep call was first written
 * down as شفتات ⇒ hourly, but the number a شفتات contract carries is the salary the
 * shifts pay model prorates — `basic × salary ÷ المطلوب` (phase-5 spec §2.3, the GAS and
 * Phosphate files, `pay-model/shifts.ts`) — and leave pay (`salary ÷ 14`) and end of
 * service read it the same way. «Per hour» is how that salary is SPENT, via the hourly
 * rate the pricer derives, not the unit it is ENTERED in. Stored as hourly, a real
 * hourly figure paid ~4 JOD a month and a monthly figure wore the wrong label.
 *
 * `مقطوع` IS DELIBERATELY ABSENT, and the absence is the point. The client confirmed
 * three of the four units and was never asked the fourth, so nothing here decides it —
 * a lump-sum contract may carry any of the three kinds and this map says so by having
 * no key for it. The codebase had already guessed twice and disagreed with itself
 * (E-3's browser map said `monthly`, the seed generator said `ساعة`), which is what a
 * guess written down in two places always becomes. When the client answers, ONE key
 * lands here and every consumer follows.
 */
export const PAY_RATE_KIND_FOR_ATTENDANCE_TYPE = {
  'شهري': 'monthly',
  'يوميات': 'daily',
  'شفتات': 'monthly',
} as const satisfies Partial<Record<AttendanceType, PayRateKind>>

/**
 * The kind an attendance type REQUIRES, or `undefined` where the client has not ruled.
 * `undefined` means "any of the three is legal here", never "default to something".
 */
export function requiredPayRateKind(attendanceType: AttendanceType): PayRateKind | undefined {
  return (PAY_RATE_KIND_FOR_ATTENDANCE_TYPE as Partial<Record<AttendanceType, PayRateKind>>)[
    attendanceType
  ]
}

/**
 * `مقطوع` is never eligible for overtime — «في إشي اسمه مقطوع عندي مش مسموح له عمل
 * إضافي». A lump sum is agreed for the work, not for the hours, so there is no hour to
 * pay extra for. The other three are eligible or not by the operator's choice.
 *
 * Enforced on WRITES only. Rows that predate the ruling are left exactly as they are:
 * `overtime_eligible` is read by phase-3 classification and phase-5 payroll, so a
 * back-fill re-prices closed months and is the client's decision, not a migration's.
 */
export const LUMP_SUM_ATTENDANCE_TYPE = 'مقطوع' satisfies AttendanceType

export function overtimeEligibilityAllowed(attendanceType: AttendanceType): boolean {
  return attendanceType !== LUMP_SUM_ATTENDANCE_TYPE
}

/**
 * Jordan's statutory social-security rates, as EXACT DECIMAL STRINGS (P1-FIX-25).
 *
 * They lived in `packages/seed-data` as JavaScript numbers — `0.0750` — which is fine for
 * a prototype drawing a percentage and is not fine anywhere near a wage: phase 5 computes
 * an employee's contribution from the registered wage, and a rate that reached that
 * calculation as a float would be INV-5's hazard arriving through the one door nobody was
 * watching. Here they are strings `Money`/`Decimal` can parse exactly, and phase-1 spec
 * §5's E-2 bullet already said they belong to «the contracts package constants».
 *
 * The VALUES are statutory and the SPLIT is not a Tajwal decision; phase 5 will make them
 * `ss_policy` rule parameters, at which point these become the shipped default and this
 * comment becomes the note explaining where they came from.
 */
export const SS_EMPLOYEE_RATE = '0.0750'
export const SS_EMPLOYER_RATE = '0.1425'
/** DD-7's threshold: below this many distinct worked days in a month, no subscription. */
export const SS_MIN_DAYS = 15
