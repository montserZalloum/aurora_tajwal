import {
  PAY_MODEL_CODES,
  TEMPLATE_PARAMETER_SCHEMAS,
  templateSchemaFor,
  type PayModelCode,
  type RuleKind,
} from '@tajwal/contracts'

/**
 * `api/test/corpus/profiles.ts` — spec §6.4/§6.5's site profile, as the ENGINE's rule
 * parameters (PD-401 item 2; PD-403 ruling 1 and ruling 3).
 *
 * The fixture's `profile.templates` are DESCRIPTIVE: they carry the analysis's own
 * vocabulary (`divisor_hours`, `premium_denominator`, `ph_days`, `manual_slot_values`,
 * `code: 'attendance_days_threshold'`), which the engine neither knows nor validates.
 * This table is the hand-written translation of each unit's §6.5 row into the engine's
 * template CODES and parameter SCHEMAS.
 *
 * ONE ENTRY PER UNIT, keyed by the registry slug. Each entry is a
 * {@link CorpusSiteProfile}:
 *
 *   · `floor`   — the per-kind parameters merged into the v2 system set's FLOOR rules
 *                 (`seedPayrollRuleLayer`'s `parameters`); a `pay_model` here is the
 *                 generic `monthly` rule every monthly contract inherits (PD-384).
 *   · `cohorts` — the non-monthly attendance-type cohorts (PD-403 ruling 3): one
 *                 `pay_model` rule (and an optional `ot_rule`) per cohort, targeted at
 *                 `legal_entity = TAJWAL AND attendance_type = <type>` at priority 2,
 *                 built by {@link configureProfile} into `seedPayrollRuleLayer`'s
 *                 `extraRules`. Without these, a shifts/daily_wage/flat_cycle/
 *                 all_or_prorate contract resolved the system's priority-1 schema
 *                 DEFAULTS, which is why the first twelve reports priced them as nothing.
 *
 * VALIDATED AT LOAD, NEVER SILENTLY DEFAULTED. `CORPUS_PROFILES` is the result of
 * `parseCorpusProfiles()`: every kind's parameters are parsed through the contracts'
 * zod schema (strict — an unknown key is a failure). `configureProfile` then hands the
 * parsed values to `seedPayrollRuleLayer({parameters, extraRules})`. A parameter the
 * schema refuses is a typecheck/test failure here, not a run that quietly prices
 * something else.
 *
 * WHAT IS NOT CONFIGURED. GAS's inverted premium denominator (INV-16, row 10) is never
 * configured: its `shifts` cohort carries only `premium_denominator_source = basic`,
 * the CORRECT denominator the engine must use, never the file's ÷248 inversion.
 * `07/amco-housekeeping` (an hours-only sheet) and `07/transaction-fingerprint` (punch
 * presence) run no payslip, so their cohorts are empty.
 */

export type UnitRef =
  | '05/maint'
  | '05/gas'
  | '05/golden'
  | '05/cementra-main'
  | '05/cementra-other'
  | '05/shutdown'
  | '07/cementra'
  | '07/jpmc-shadeeh'
  | '07/phosphate'
  | '07/tadamon'
  | '07/amco-housekeeping'
  | '07/transaction-fingerprint'

/** One non-monthly attendance-type cohort and the rules it needs. */
export type CorpusCohort = {
  attendance_type: string
  pay_model: { code: PayModelCode; parameters: Record<string, unknown> }
  /** An optional `ot_rule` for this cohort, targeted at the same attendance type. */
  ot_rule?: Record<string, unknown>
  /**
   * PD-414 ruling 2: every OTHER kind the cohort needs, at priority 2 on the same
   * targeting (legal_entity TAJWAL AND attendance_type). GAS's يوميات disables the two
   * premium multipliers (`enabled: false`) so `PD-407`'s fold prices its worked
   * Fridays/Eid as basic — the file's AM/AV count every worked hour at `14/8`.
   * Parsed through the kind's template schema at load like every floor rule.
   */
  rules?: Partial<Record<RuleKind, Record<string, unknown>>>
  /**
   * PD-416 ruling 7: a cohort whose file carries NO public-holiday concept must not be
   * handed the site's PH calendar. GAS's يوميات branch prices every worked hour off the
   * `الدوام` sheet's shift/OT split (`AM × 14/8` + `AN × 1`), never off an Eid premium
   * (`AO`/`AP` are 0 for every يوميات row); seeding the May 25–30 PH block for it makes
   * phase 4 mark the 12 h Eid days `holiday_work`, and `PD-407`'s fold then moves all 60 h
   * into basic (system 68 vs the file's 48). The shifts cohort keeps the calendar.
   * Default `true` (every cohort the file marks holidays for).
   */
  public_holidays?: boolean
}

/** A unit's site profile: the per-kind floor plus its attendance-type cohorts. */
export type CorpusSiteProfile = {
  floor: Partial<Record<RuleKind, Record<string, unknown>>>
  cohorts: CorpusCohort[]
}

/** The raw table before parsing: `floor` values and `ot_rule`s are unparsed; `pay_model` carries its code. */
type RawProfile = {
  floor: Partial<Record<RuleKind, Record<string, unknown>>>
  cohorts: Array<{
    attendance_type: string
    pay_model: { code: string; parameters: Record<string, unknown> }
    ot_rule?: Record<string, unknown>
    rules?: Partial<Record<RuleKind, Record<string, unknown>>>
    public_holidays?: boolean
  }>
}

const RAW_PROFILES: Record<UnitRef, RawProfile> = {
  /* ────────────────────────────────────────────────────────────── May 2026 */

  // §6.5: daily_wage personal_hourly, OT same_rate; no rest (daily); ÷3 identity ⇒
  // full day; manual SS list 290 × 7.5 % once/person.
  '05/cementra-other': {
    floor: {
      rest_proration: { weighting: 'none' },
      holiday_allowance: { source: 'none' },
      allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days', rounding_dp: 2 },
      ss_policy: {
        mode: 'distinct_days_only',
        day_threshold: 16,
        threshold_operator: 'gte',
        employee_rate: '0.0750',
        employer_rate: '0.1425',
        pot_source: 'registered_wage',
      },
    },
    cohorts: [
      {
        attendance_type: 'يوميات',
        pay_model: { code: 'daily_wage', parameters: { day_divisor: 8, rate_source: 'personal_hourly' } },
        ot_rule: { variant: 'same_rate' },
        // PD-414 ruling 2: the daily file's `AV` is the all-hours flat rate; it has no
        // premium column, so the multipliers are switched off and PD-407 folds the worked
        // rest/holiday seconds into basic at the personal hourly rate.
        rules: {
          rest_day_multiplier: { enabled: false },
          ph_multiplier: { enabled: false },
        },
      },
    ],
  },

  // §6.5: monthly; daily_wage ratio 18/16, OT same_rate; weekly, min_qualifying_days 3;
  // holiday roster_hours_of_day, denial_cutoff 3; allowance roster_hours_of_day; SS ≥16.
  '05/cementra-main': {
    floor: {
      pay_model: { denominator_hours_per_day: 8 },
      rest_proration: { weighting: 'weekly', min_qualifying_days: 3 },
      holiday_allowance: { source: 'roster_hours_of_day', denial_cutoff: 3, requires_continuity: true },
      allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days', rounding_dp: 2 },
      ss_policy: {
        mode: 'by_employment_type',
        day_threshold: 16,
        threshold_operator: 'gte',
        pot_source: 'registered_wage',
      },
      // §6.5 / the file's `BG = BF ÷ (8×31) × C ÷ 3`: the site's sick pay is the ÷3
      // identity (verification-scripts/05/cementra-main §[4]: «28.06 ديناراً بقاعدة ÷3»).
      // The schema caps a percentage at 4 dp, so the file's exact 1/3 is approximated; the
      // residual is below the cell's 4-dp INV-6 scale and buckets (c).
      leave_policy: {
        sick_tiers: [
          {
            sequence: 1,
            from_day: 1,
            to_day: null,
            pay_percentage: '33.3333',
            condition_kind: 'none',
            evidence_required: false,
          },
        ],
      },
    },
    cohorts: [
      {
        attendance_type: 'يوميات',
        pay_model: {
          code: 'daily_wage',
          parameters: {
            day_divisor: 8,
            rate_source: 'ratio',
            ratio_numerator: '18.0000',
            ratio_denominator: '16.0000',
          },
        },
        ot_rule: { variant: 'same_rate' },
      },
    ],
  },

  // §6.5: shifts (premium_denominator = basic, row 10); daily_wage fixed_site_rate
  // 14/8, OT flat_per_hour 1.00; no rest/holiday; SS >8 on full salary.
  '05/gas': {
    floor: {
      rest_proration: { weighting: 'none' },
      holiday_allowance: { source: 'none' },
      ss_policy: {
        mode: 'by_employment_type',
        day_threshold: 8,
        threshold_operator: 'gt',
        pot_source: 'full_salary',
      },
    },
    cohorts: [
      {
        attendance_type: 'شفتات',
        // INV-16: only the CORRECT denominator source is configured; the file's ÷248
        // inversion stays unconfigured (row 10 is the expected delta).
        pay_model: { code: 'shifts', parameters: { premium_denominator_source: 'basic' } },
        // PD-428: a shifts rest day is priced 1.25 (requirements.md:180, PRD.md:1052 «1.5
        // monthly · 1.25 shifts · 1.0 daily-wage — per attendance type in each site
        // profile»). The file prices it at 1.25; the seed default is 1.5.
        rules: { rest_day_multiplier: { multiplier: '1.2500' } },
      },
      {
        attendance_type: 'يوميات',
        pay_model: {
          code: 'daily_wage',
          parameters: { day_divisor: 8, rate_source: 'fixed_site_rate', fixed_site_rate: '14.0000' },
        },
        ot_rule: {
          variant: 'flat_per_hour',
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          premium_flat_hourly: '1.0000',
        },
        // PD-414 ruling 2: the daily file carries no premium column — every worked hour
        // (Friday/Eid included) is paid at the site's 14/8 basic rate. The multipliers are
        // switched off so PD-407's fold moves the rest/holiday seconds into basic.
        rules: {
          rest_day_multiplier: { enabled: false },
          ph_multiplier: { enabled: false },
        },
        // PD-416 ruling 7: the يوميات branch has no PH concept — its `AM` (48 h for
        // الحسين) is the `الدوام` shift split at the 8 h divisor plus `AN` for the excess,
        // while the 12 h Eid grid rows are the file's OT (22.82 h), not a folded basic.
        public_holidays: false,
      },
    ],
  },

  // §6.5: monthly; shifts (256/240); daily_wage salary_div_days 27/12, OT on 290
  // (`ot_rule.base_override`); weekly rest; holiday allowance 48 h via
  // roster_hours_of_day; SS per row. The file applies the 290 base to EVERY cohort's OT
  // (its daily AW = hours × 290/248 × 1.25), so the override stays on the FLOOR, as the
  // first twelve reports had it; the engine reads it as an hourly rate for `daily_wage`
  // (`premiums.ts:75-77`) and overpays — an ENGINE defect this report exposes, not a
  // configuration choice.
  '05/golden': {
    floor: {
      pay_model: { denominator_hours_per_day: 8 },
      rest_proration: { weighting: 'weekly' },
      holiday_allowance: { source: 'roster_hours_of_day' },
      // Ruling 1/§6.5: `base_override 290` is the DAILY branch's rate (the file's
      // `AW = AN × 290/248 × 1.25` for يوميات); the monthly branch prices OT on the
      // person's OWN salary (`AW = AN × C/248 × 1.25`), so the override lives on the
      // يوميات cohort, never on the floor (the floor made every monthly OT cell read 290).
      ot_rule: { variant: 'multiplier', multiplier: '1.2500' },
      ss_policy: { day_threshold: 16, threshold_operator: 'gte', pot_source: 'registered_wage' },
    },
    cohorts: [
      {
        attendance_type: 'شفتات',
        pay_model: { code: 'shifts', parameters: { premium_denominator_source: 'basic' } },
      },
      {
        attendance_type: 'يوميات',
        pay_model: {
          code: 'daily_wage',
          parameters: { day_divisor: 12, rate_source: 'salary_div_days', days_param: 27 },
        },
        ot_rule: { variant: 'multiplier', multiplier: '1.2500', base_override: '290.0000' },
      },
    ],
  },

  // §6.5: monthly; monthly proration (slots = rest days); PH 25–30; SS >15 full salary.
  // PD-408 ruling 2: the Sick ledger's four rows are ÷3-identity requests; the site's
  // `leave_policy` carries the one-third tier so `pay.calculator.ts` prices them ÷3.
  '05/maint': {
    floor: {
      pay_model: { denominator_hours_per_day: 8 },
      rest_proration: { weighting: 'monthly' },
      holiday_allowance: { source: 'roster_hours_of_day' },
      allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days' },
      leave_policy: {
        sick_tiers: [
          {
            sequence: 1,
            from_day: 1,
            to_day: null,
            // The template schema caps a percentage at 4 dp, so the file's exact ÷3
            // (33.3333…%) is approximated; the residual is reported, never hidden.
            pay_percentage: '33.3333',
            condition_kind: 'none',
            evidence_required: false,
          },
        ],
      },
      ss_policy: {
        mode: 'distinct_days_only',
        day_threshold: 15,
        threshold_operator: 'gt',
        pot_source: 'full_salary',
      },
    },
    cohorts: [],
  },

  // §6.5: flat_cycle 12 h, personal rates; no rest; no leave; SS none observed (row 7).
  '05/shutdown': {
    floor: {
      rest_proration: { weighting: 'none' },
      holiday_allowance: { source: 'none' },
      allowance_proration: { denominator: 'pattern_days', numerator: 'worked_days' },
      ss_policy: { enabled: false },
    },
    cohorts: [
      {
        attendance_type: 'يوميات',
        pay_model: { code: 'flat_cycle', parameters: { standard_day_hours: 12 } },
      },
    ],
  },

  /* ───────────────────────────────────────────────────────────── July 2026 */

  // §6.5: daily_wage personal_hourly; no rest; ÷3; manual 21.75 once/person.
  '07/cementra': {
    floor: {
      rest_proration: { weighting: 'none' },
      holiday_allowance: { source: 'none' },
      // The file's all-hours flat rate pays a worked rest day at the SAME rate as a
      // basic hour (its AV column), not the statutory 1.5×; the seed's default rule
      // resolves 1.5, so the site overrides it to 1.
      rest_day_multiplier: { multiplier: '1.0000' },
      ss_policy: {
        mode: 'distinct_days_only',
        day_threshold: 16,
        threshold_operator: 'gte',
        employee_rate: '0.0750',
        employer_rate: '0.1425',
      },
    },
    cohorts: [
      {
        attendance_type: 'يوميات',
        pay_model: { code: 'daily_wage', parameters: { day_divisor: 8, rate_source: 'personal_hourly' } },
        ot_rule: { variant: 'same_rate' },
      },
    ],
  },

  // §6.5: monthly OT multiplier 1.25 (row 1); daily_wage fixed_site_rate 14/8, OT
  // flat_per_hour 1.00; manual slots as overrides; ÷3; SS >16.
  '07/jpmc-shadeeh': {
    floor: {
      pay_model: { denominator_hours_per_day: 8 },
      ot_rule: { variant: 'multiplier', multiplier: '1.2500' },
      rest_proration: { weighting: 'none' },
      holiday_allowance: { source: 'none' },
      ss_policy: { day_threshold: 16, threshold_operator: 'gt', pot_source: 'full_salary' },
    },
    cohorts: [
      {
        attendance_type: 'يوميات',
        pay_model: {
          code: 'daily_wage',
          parameters: { day_divisor: 8, rate_source: 'fixed_site_rate', fixed_site_rate: '14.0000' },
        },
        ot_rule: {
          variant: 'flat_per_hour',
          basic_denominator: '1.0000',
          premium_denominator: '1.0000',
          premium_flat_hourly: '1.0000',
        },
      },
    ],
  },

  // §6.5: shifts 168–204; daily ≡ shifts; one monthly; leave full rate ÷240 (row 6);
  // SS ≥8 on full salary.
  '07/phosphate': {
    floor: {
      pay_model: { denominator_hours_per_day: 8 },
      rest_proration: { weighting: 'weekly' },
      holiday_allowance: { source: 'roster_hours_of_day' },
      ss_policy: { day_threshold: 8, threshold_operator: 'gte', pot_source: 'full_salary' },
    },
    cohorts: [
      {
        attendance_type: 'شفتات',
        pay_model: { code: 'shifts', parameters: { premium_denominator_source: 'basic' } },
        // PD-428: shifts rest-day work is priced 1.25 (requirements.md:180, PRD.md:1052);
        // the file prices it at 1.25, the seed default is 1.5.
        rules: { rest_day_multiplier: { multiplier: '1.2500' } },
      },
      {
        // §6.5: the file's يوميات branch is textually identical to shifts (dead branch).
        attendance_type: 'يوميات',
        pay_model: { code: 'shifts', parameters: { premium_denominator_source: 'basic' } },
      },
    ],
  },

  // §6.5: all_or_prorate T 260 / TT 310; no rest; sick 50 % tier 1; annual dropped
  // (row 5); SS ≥14 / ≥8 manual pot. The AU column is empty, so every subject is
  // شهري and the cohort rule targets that attendance type.
  // PD-408 ruling 2: the site's sick tier 1 is 50 % (spec §6.5, spec.md:805).
  '07/tadamon': {
    floor: {
      // §6.5 «no rest». `weighting: 'none'` still computes a roster gap and raises
      // `roster_exceeds_nominal` (the pattern's 10 h day × 31 = 310 h > the 248 h
      // nominal), which HALTS every slip; `enabled: false` is the site's actual «no
      // rest» and lets the all_or_prorate model, SS and advances price (PD-408 note).
      rest_proration: { enabled: false },
      holiday_allowance: { source: 'none' },
      leave_policy: {
        sick_tiers: [
          {
            sequence: 1,
            from_day: 1,
            to_day: null,
            pay_percentage: '50.00',
            condition_kind: 'medical_committee',
            evidence_required: false,
          },
        ],
      },
      ss_policy: { day_threshold: 14, threshold_operator: 'gte', pot_source: 'registered_wage' },
    },
    cohorts: [
      {
        attendance_type: 'شهري',
        // PD-432: the file's threshold is each PATTERN's own المطلوب (T 260 / TT 310 /
        // A 300 / BB 210), not one stored number — `threshold_source: 'pattern'`
        // reads the contract's pattern denominator instead (P5-FIX-20).
        pay_model: { code: 'all_or_prorate', parameters: { threshold_source: 'pattern' } },
      },
    ],
  },

  // §6.5: hours-only sheet whose payroll lines are empty by construction — phase 7's
  // money witness; the profile configures nothing the run can price.
  '07/amco-housekeeping': {
    floor: {
      rest_proration: { weighting: 'none' },
      holiday_allowance: { source: 'none' },
    },
    cohorts: [],
  },

  // §6.5: input-truth labels only; no rule-dressed money.
  '07/transaction-fingerprint': {
    floor: {},
    cohorts: [],
  },
}

/**
 * PD-403 ruling 1: a column is measured in `money` (the default) or in `hours`.
 *
 * The template family's `AM..AQ` are the HALF-DAY GRID's hours — الأساسي / الإضافي /
 * العيد / بدل العيد / الجمعة — while `AV..AY` carry the JOD for the same lines. The
 * engine's `payslip_line` for those line types is money with `quantity_seconds`
 * alongside, so a column in this table is collected as `Σ quantity_seconds ÷ 3600`
 * instead of `Σ exact_amount`.
 */
export const COLUMN_MEASURES: Record<UnitRef, Record<string, 'hours'>> = {
  // `BF`/`BH` are the file's SICK HOURS and ANNUAL HOURS (the pay columns BG/BI are
  // money): the engine's `leave_pay` line carries `quantity_seconds` beside its amount,
  // so the hour columns read the quantity — the harness's own leave-pay analogue of the
  // half-day grid. `BI` maps to `gross` on golden/phosphate/tadamon (the extractor folded
  // the annual pay there), so only BF/BH are hours on those.
  '05/maint': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '05/gas': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '05/golden': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '05/cementra-main': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '05/cementra-other': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '07/cementra': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '07/jpmc-shadeeh': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '07/phosphate': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  '07/tadamon': { AM: 'hours', AN: 'hours', AO: 'hours', AP: 'hours', AQ: 'hours', BF: 'hours', BH: 'hours' },
  // The three units with no half-day grid: every column they carry is money (or, for
  // the two classification units, not a payslip_line at all).
  '05/shutdown': {},
  '07/amco-housekeeping': {},
  '07/transaction-fingerprint': {},
}

/**
 * PD-416 ruling 2: the file's four leave columns are a per-unit WINDOW, not one shape.
 * Golden, Phosphate and Tadamon carry the `AQ` «ساعات الاجازة الرسمية» column, so their
 * four leave cells shift one column LEFT of the GAS/maint family:
 *
 *   GAS / maint / cementra-* / 07-cementra / 07-jpmc :  BF sick h · BG sick pay · BH annual h · BI annual pay
 *   Golden / Phosphate / Tadamon                     :  BE sick h · BF sick pay · BG annual h · BH annual pay
 *
 * The harness's old `leaveColumnKind` assumed the GAS window for every unit and read
 * Golden's annual HOURS (`BG` = 8) as money and its annual PAY (`BH` = 16.129) as hours —
 * four (d) cells per leave row. Read as the file lays them out, the engine's one
 * `leave_pay` line (8 h = 16.1290 for صابرين) lands on `BG`/`BH` and the unseeded sick
 * columns (`BE`/`BF`) read 0, exactly the file's identity.
 */
export type CorpusLeaveColumns = {
  sick_hours: string
  sick_pay: string
  annual_hours: string
  annual_pay: string
}

/** The GAS/maint window, the default for a unit whose four leave cells are BF..BI. */
const DEFAULT_LEAVE_COLUMNS: CorpusLeaveColumns = {
  sick_hours: 'BF',
  sick_pay: 'BG',
  annual_hours: 'BH',
  annual_pay: 'BI',
}

export const LEAVE_COLUMNS: Partial<Record<UnitRef, CorpusLeaveColumns>> = {
  '05/golden': { sick_hours: 'BE', sick_pay: 'BF', annual_hours: 'BG', annual_pay: 'BH' },
  '07/phosphate': { sick_hours: 'BE', sick_pay: 'BF', annual_hours: 'BG', annual_pay: 'BH' },
  '07/tadamon': { sick_hours: 'BE', sick_pay: 'BF', annual_hours: 'BG', annual_pay: 'BH' },
}

export type LeaveColumnRole = 'sick_hours' | 'sick_pay' | 'annual_hours' | 'annual_pay'

/** The role a column plays in its unit's leave window, or `null` when it is not a leave column. */
export function leaveColumnRole(ref: string, column: string): LeaveColumnRole | null {
  const layout =
    (LEAVE_COLUMNS as Record<string, CorpusLeaveColumns>)[ref] ?? DEFAULT_LEAVE_COLUMNS
  for (const [role, code] of Object.entries(layout) as Array<[LeaveColumnRole, string]>) {
    if (code === column) return role
  }
  return null
}

/** PD-408 ruling 2: a leave column's type — SICK (hours/pay) or ANNUAL (hours/pay). */
export function leaveColumnKindOf(ref: string, column: string): 'sick' | 'annual' | null {
  const role = leaveColumnRole(ref, column)
  if (role === 'sick_hours' || role === 'sick_pay') return 'sick'
  if (role === 'annual_hours' || role === 'annual_pay') return 'annual'
  return null
}

/** The measure of a column: `'hours'` when the unit's grid names it, else `'money'`. */
export function columnMeasure(ref: string, column: string): 'money' | 'hours' {
  const leaveRole = leaveColumnRole(ref, column)
  if (leaveRole !== null) return leaveRole.endsWith('_hours') ? 'hours' : 'money'
  return (COLUMN_MEASURES as Record<string, Record<string, 'hours'>>)[ref]?.[column] === 'hours'
    ? 'hours'
    : 'money'
}

/**
 * PD-408 ruling 3: a column may carry SEVERAL line types. `collectRunLines` consults this
 * table BEFORE the unit's `column_map`: a listed column is the Σ of its line types'
 * amounts (or `quantity_seconds ÷ 3600` when `COLUMN_MEASURES` names it hours). An EMPTY
 * list means the column is not a payslip line at all (a deleted/scratch column the unit's
 * `column_map` still points at a line type).
 *
 *  · `07/cementra` `AV` — the file's all-hours flat-rate column: it pays basic AND
 *    overtime AND rest-day hours at one rate. The cohort's `ot_rule` is `same_rate`
 *    (like `05/cementra-other`), so a worked rest day is its own `rest_day_work` line
 *    (PD-407's fold only fires where NO multiplier resolves), and the column is
 *    `basic + overtime + rest_day_work`.
 *  · `05/cementra-other` `AV`/`AZ` — the same all-hours flat rate (the «بدل إضافي» column
 *    is deleted, its file cells zero); `AZ` is therefore not a line.
 */
export const COLUMN_LINES: Partial<Record<UnitRef, Record<string, readonly string[]>>> = {
  '05/cementra-other': { AV: ['basic', 'overtime', 'rest_day_work'], AZ: [] },
  '07/cementra': { AV: ['basic', 'overtime', 'rest_day_work'] },
  // PD-414 ruling 4: `05/cementra-main`'s file columns are sums, not single lines.
  //   · `AZ` = the file's «مجموع الإضافي» = AW + AX + AY (its own check line reads
  //     `ot_sum = ot_pay + rest_pay + ph_pay`, `Cementra Salary_5_2026.py:427`), so it is
  //     the three premium line types together, never `overtime` alone.
  //   · `AP` = the file's «نسبة الجمعة» = the weekly Friday ratio PLUS the manual Eid lump
  //     (`fri_calc = fr_weeks_sum + fr_eid`, `.py:404`) — the engine's `rest_entitlement`
  //     hours plus its `holiday_allowance` hours, both folded into the basic money.
  '05/cementra-main': {
    AZ: ['overtime', 'rest_day_work', 'holiday_work'],
    AP: ['rest_entitlement', 'holiday_allowance'],
    // Ruling 2 (T27-C4): `BD` is the file's «مجموع البدلات» = BA (the prorated general
    // allowance, `allowance_general`) + BB (the flat personal allowance,
    // `allowance_personal`). The four BD rows the harness left (d) are exactly the BB
    // grants; the personal line is seeded from `pay_allowance_personal`.
    BD: ['allowance_general', 'allowance_personal'],
  },
}

/** The line types a column carries when `COLUMN_LINES` names it; `undefined` otherwise. */
export function columnLineTypes(ref: string, column: string): readonly string[] | undefined {
  return (COLUMN_LINES as Record<string, Record<string, readonly string[]>>)[ref]?.[column]
}


/** The code a cohort's `pay_model` names, validated against the closed set. */
function payModelCodeOf(code: string, unit: UnitRef): PayModelCode {
  if (!(PAY_MODEL_CODES as readonly string[]).includes(code)) {
    throw new Error(
      `corpus/profiles: ${unit} pay_model.code must be one of ${PAY_MODEL_CODES.join(', ')}, got ${JSON.stringify(code)}`,
    )
  }
  return code as PayModelCode
}

/**
 * Parse one kind's parameters through its template schema. `pay_model` picks the
 * schema named by `code`; a `code` key is stripped if present. Throws (naming the unit
 * and kind) on any schema refusal — a strict object rejects an unknown key, so a
 * descriptive parameter leaking in is caught here.
 */
function parseKind(
  unit: UnitRef,
  kind: RuleKind,
  code: string | undefined,
  params: Record<string, unknown>,
): Record<string, unknown> {
  try {
    if (kind === 'pay_model') {
      const resolved = payModelCodeOf(code ?? 'monthly', unit)
      const { code: _code, ...rest } = params
      return templateSchemaFor('pay_model', resolved)!.parse(rest) as Record<string, unknown>
    }
    return TEMPLATE_PARAMETER_SCHEMAS[kind].parse(params) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      `corpus/profiles: ${unit} ${kind} parameters refused by the template schema — ${String(error)}`,
      { cause: error },
    )
  }
}

function parseCorpusProfiles(): Record<UnitRef, CorpusSiteProfile> {
  const parsed = {} as Record<UnitRef, CorpusSiteProfile>
  for (const [unit, entry] of Object.entries(RAW_PROFILES) as Array<[UnitRef, RawProfile]>) {
    const floor: Partial<Record<RuleKind, Record<string, unknown>>> = {}
    for (const [kind, params] of Object.entries(entry.floor) as Array<[RuleKind, Record<string, unknown>]>) {
      // A floor `pay_model` is always the generic monthly rule (PD-384); its code is implicit.
      floor[kind] = parseKind(unit, kind, kind === 'pay_model' ? 'monthly' : undefined, params)
    }
    const cohorts: CorpusCohort[] = entry.cohorts.map((cohort) => {
      const code = payModelCodeOf(cohort.pay_model.code, unit)
      const payModel = {
        code,
        parameters: parseKind(unit, 'pay_model', code, cohort.pay_model.parameters),
      }
      const rules: Partial<Record<RuleKind, Record<string, unknown>>> = {}
      for (const [kind, params] of Object.entries(cohort.rules ?? {}) as Array<
        [RuleKind, Record<string, unknown>]
      >) {
        rules[kind] = parseKind(unit, kind, undefined, params)
      }
      const parsedCohort: CorpusCohort = {
        attendance_type: cohort.attendance_type,
        pay_model: payModel,
      }
      if (cohort.ot_rule !== undefined) {
        parsedCohort.ot_rule = parseKind(unit, 'ot_rule', undefined, cohort.ot_rule)
      }
      if (Object.keys(rules).length > 0) parsedCohort.rules = rules
      if (cohort.public_holidays !== undefined) parsedCohort.public_holidays = cohort.public_holidays
      return parsedCohort
    })
    parsed[unit] = { floor, cohorts }
  }
  return parsed
}

/** Every unit's engine parameters, already parsed against the template schemas. */
export const CORPUS_PROFILES: Record<UnitRef, CorpusSiteProfile> = parseCorpusProfiles()

/** The site profile by registry slug, or `undefined` for `_smoke` (the hand-written control runs on the seed defaults). */
export function corpusProfileFor(ref: string): CorpusSiteProfile | undefined {
  return (CORPUS_PROFILES as Record<string, CorpusSiteProfile>)[ref]
}
