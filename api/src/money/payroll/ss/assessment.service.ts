import { ulid } from "ulid";
import {
  DOMAIN_ERROR_CODES,
  Dec,
  DomainError,
  ssPolicyParameters,
  type AcknowledgeSsWarningInput,
  type DecimalValue,
  type OverrideSsAssessmentInput,
  type ResolutionTraceStep,
  type SsAssessmentRow,
  type SsAssessmentListTotals,
  type SsAssessmentsQuery,
  type SsAssessmentsResponse,
  type SsCoverageBasis,
  type SsPotWarning,
} from "@tajwal/contracts";
import {
  createAuditWriter,
  createOverrideService,
} from "../../../kernel/audit/index.js";
import { scoped, type ScopeContext } from "../../../kernel/iam/index.js";
import { createTraceStore } from "../../../kernel/rules/index.js";
import { createLookupService } from "../../../kernel/lookups/index.js";
import { appPool } from "../../../platform/db/pool.js";
import { pageOf, pagedList } from "../../../platform/http/pagination.js";
import { currentTx, inTransaction } from "../../../platform/db/tx.js";
import type { WriteContext } from "../../../platform/db/repository.js";
import type {
  EvaluatedLine,
  PersonLevelPassInput,
  SsAssessmentOutcome,
  SsAssessmentService,
} from "../index.js";
import { createSsAllocationResolver } from "./allocation.js";
import { attendanceDayFacts } from "../../../operations/attendance/index.js";
import { fixedPayExemptVerdicts } from "../../../operations/attendance/facts/fixed-pay-exempt.js";
import { effectiveSegmentPredicateForDay } from "../../../operations/attendance/segments/effective-segments.js";
import { loadSsWageBound } from "./wage-bounds.service.js";

/**
 * P5-T10 — the social-security assessment (spec §1.6, §2.9, §3, §4; BR-9a…BR-9e,
 * DD-7, INV-20; tasks.md T10).
 *
 * THE ALGORITHM, in §2.9's order:
 *
 *   1. DAYS. `COUNT(DISTINCT entry_date)` over the person's `attendance_record` rows in
 *      the calendar month across EVERY site, statement and cycle — BEFORE any
 *      threshold (BR-9b, never configurable off). The count spans contracts, sites and
 *      a free-date cycle's halves because the record's own `entry_date` decides
 *      (BR-19(3)). INV-7's G4 rule: a typed zero-hour day counts only when its
 *      classification says the roster day is WORK (a typed zero on a rest cover is not a
 *      day); a person with no records has days 0, so مجدي صبح's −59.62 cannot recur.
 *   2. TYPES. The attendance types of every contract of the person live in the month.
 *   3. COVERAGE. `by_employment_type` (the statutory default): شهري/شفتات/مقطوع are
 *      covered unless it is the first month of employment and the days are below
 *      `first_month_threshold`; يوميات is covered per `threshold_operator` /
 *      `day_threshold`. `distinct_days_only` applies the day rule to every type. An
 *      enrolment/coverage override (`enrolled_override`) beats the formula.
 *   4. POT. `person.ss_registered_wage` (or the primary contract's pay_rate for
 *      `full_salary`), validated against `ss_wage_bound` as of the month's first day.
 *      A pot above the ceiling is cut to the ceiling (`pot_above_ceiling`); a pot that
 *      diverges from the run's actual gross in either direction RECORDS a warning
 *      (`pot_below_actual` / `pot_above_actual`). The warning requires a reason to be
 *      ACKNOWLEDGED (§5.5.6, P-8) — never to be written.
 *   5. SHARES. `employee = base × employee_rate`, `employer = base × employer_rate`,
 *      `base = min(pot, ceiling)`; the employer share is the display-only
 *      `ss_employer_display` line the run's gross/deductions/net EXCLUDE.
 *   6. ONE SUBSCRIPTION. The assessment row is UPSERTed on `(person_id, year_month)`
 *      (BR-9c), so a second run in the month re-assesses and re-owns its own columns.
 *   7. ALLOCATION. `ss_allocation` picks the ONE contract whose slip carries the
 *      subscription; when that slip is in THIS run the `person_month_deduction` row is
 *      this run's and the lines post — the RUN turns `reserved` into `posted` with the
 *      line id it mints (PD-388). Otherwise the row is a VISIBLE reservation (INV-20);
 *      a reservation another run already posted is read, never duplicated.
 *   8. WRITE. The `ss_assessment` row with its trace.
 *
 * `exactAmount` is the full-precision Dec string; the line builder (INV-6) truncates it.
 * This file never truncates, never rounds and never touches a JS number for money.
 *
 * THE NULL POT. `person.ss_registered_wage = NULL` for a covered person is a data
 * defect (spec §3's completeness assertion, BR-9d): this service THROWS `SsPotMissing`
 * and the run halts that person (`ss_pot_missing`, 0516) — a zero share would be a
 * deduction silently not applied (BR-9e). A missing `ss_wage_bound` row for the month is
 * the same shape (`SsWageBoundMissing`): the pot cannot be validated, so nothing posts.
 * PD-395: the p5 month fixture seeds an enrolled person with a registered wage and the
 * bounds, so a case that wants «not enrolled» or «no pot» says so.
 */

/** `ss_assessment` (0508) has no surrogate id: the PK is `(person_id, year_month)` (BR-9c). */

/** The month has no `ss_wage_bound` row: the pot cannot be validated (spec §3's assertion). */
export class SsWageBoundMissing extends Error {
  readonly personId: string;
  readonly yearMonth: string;
  constructor(personId: string, yearMonth: string) {
    super(
      `ss assessment: no ss_wage_bound row governs ${yearMonth} (person ${personId})`,
    );
    this.name = "SsWageBoundMissing";
    this.personId = personId;
    this.yearMonth = yearMonth;
  }
}

export class SsPotMissing extends Error {
  readonly personId: string;
  readonly yearMonth: string;
  constructor(personId: string, yearMonth: string) {
    super(
      `ss assessment: person ${personId} is covered in ${yearMonth} but has no registered pot`,
    );
    this.name = "SsPotMissing";
    this.personId = personId;
    this.yearMonth = yearMonth;
  }
}

function monthBounds(yearMonth: string): { start: string; end: string } {
  const [year, month] = yearMonth.split("-").map(Number);
  const start = `${yearMonth}-01`;
  const end = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
  return { start, end };
}

function queryable() {
  return currentTx() ?? appPool();
}

async function defaultEntityId(): Promise<string | null> {
  const { rows } = await queryable().query<{ id: string }>(
    "SELECT default_legal_entity_id() AS id",
  );
  return rows[0]?.id ?? null;
}

type PersonSs = {
  ss_enrolled: boolean;
  registered_wage: string | null;
  hire_date: string | null;
  primary_contract_id: string | null;
};

async function readPerson(personId: string): Promise<PersonSs> {
  const { rows } = await queryable().query<{
    ss_enrolled: boolean;
    registered_wage: string | null;
    hire_date: string | null;
    primary_contract_id: string | null;
  }>(
    `SELECT ss_enrolled, ss_registered_wage::text AS registered_wage,
            to_char(hire_date, 'YYYY-MM-DD') AS hire_date, primary_contract_id
       FROM person WHERE id = $1`,
    [personId],
  );
  const row = rows[0];
  if (!row) throw new Error(`ss assessment: person ${personId} does not exist`);
  return row;
}

type LiveContract = {
  id: string;
  attendance_type: string;
  pay_rate: string;
  effective_from: string;
};

async function readLiveContracts(
  personId: string,
  start: string,
  end: string,
): Promise<LiveContract[]> {
  const { rows } = await queryable().query<LiveContract>(
    `SELECT id, attendance_type, pay_rate::text AS pay_rate,
            to_char(effective_from, 'YYYY-MM-DD') AS effective_from
       FROM employment_contract
      WHERE person_id = $1 AND effective_from <= $3::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from, id`,
    [personId, start, end],
  );
  return rows;
}

type DayCount = { days: number; contractIds: string[]; statementIds: string[] };

/**
 * PD-673 §12.3 — `ssDayCount(person, month)`: the distinct dates that count as SS days.
 *
 * It replaces the bare `COUNT(DISTINCT ar.entry_date)` and is the union of two halves:
 *
 *  - **(a) attendance-based contract** — today's record rule, UNCHANGED: a date with an
 *    `attendance_record` where `payable_seconds > 0 OR dc.roster_day_kind = 'work'`. This
 *    preserves INV-7's G4 meaning (a day attended but reduced to zero still counts on a work
 *    day), and because no cut-over date is set yet, pre-cut-over rows keep counting exactly
 *    as they do today — the plan's witness is «no SS outcome changes for pre-cut-over data».
 *    `counted_entitled_states` (a NEW `ss_policy` parameter, default `[]`) can additionally
 *    count approved PAID leave and public holidays; the empty default changes no outcome.
 *  - **(b) fixed-pay exempt contract** — every EMPLOYED day, rest days and public holidays
 *    included, EXCEPT unpaid leave, read from `day-facts` through the one dated, per-contract
 *    predicate (§12.0). This is what fixes today's first-month gap: an exempt hire with no
 *    records counts 0 days and is not covered. Not governed by `counted_entitled_states` —
 *    the exempt person's attendance is documentary, not measured.
 *
 * `statement_ids` are REBASED ON PAIRS BY KEY (§12.3's `[R]`): `ar.punch_pair_id` is null
 * for every device day, so the join produced an empty list for exactly the days that matter.
 * Joining `punch_pair` on the record's own `(person_id, employment_contract_id, entry_date)`
 * gives every device day its statement ids.
 */
async function ssDayCount(
  personId: string,
  start: string,
  end: string,
  countedEntitledStates: readonly string[],
): Promise<DayCount> {
  // The person's live contracts and their legal entity — day-facts is scoped, and SS is not.
  const { rows: contractRows } = await queryable().query<{
    id: string;
    legal_entity_id: string;
  }>(
    `SELECT id, legal_entity_id
       FROM employment_contract
      WHERE person_id = $1 AND effective_from <= $3::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from, id`,
    [personId, start, end],
  );
  const contractIds = contractRows.map((row) => row.id);
  const legalEntityId = contractRows[0]?.legal_entity_id ?? null;

  // (a) the record rule. PD-673 R10 — after the cut-over a day STATE carries no record, so
  // «the record rule» is re-based ON AN EFFECTIVE SEGMENT (R3, the same predicate as
  // `segments/effective-segments.ts`) rather than on the mere existence of an
  // `attendance_record` row:
  //
  //   · The `(payable > 0 OR roster_day_kind = 'work')` half is KEPT, because R10 is explicit
  //     that a record whose segments exist but whose payable an adjustment reduces to 0 is a
  //     REDUCED DAY, not a state, and still counts wherever it counts today. Only the DAY
  //     STATES (absent / leave / rest / holiday / exempt) lost their row, and they were never
  //     counted by this arm's record half to begin with — they arrive through `exemptDates`
  //     and `entitledDates` below, which read day-facts and are therefore unaffected.
  //   · `voided_by_reattribution` shells are EXCLUDED (PD-619): the shell is a record whose
  //     totals were re-attributed to another record on the same person-day, so counting it
  //     would double-count the day AND report seconds that belong to the survivor.
  //
  // The cut-over is READ, not assumed, because the shipped state is NULL: while
  // `segments_required_from IS NULL` the hours-only model is legal and a record may have no
  // segment at all, so requiring one would under-count every legacy day. When F1 sets the
  // date, this predicate and the segment requirement below become the same question.
  //
  // A MISSING ROW IS ALSO PRE-CUT-OVER, and that is not a detail: the single-row cut-over table
  // is a business table, so a test's `truncateAll()` empties it, and a reader that read
  // «no row» as «cut over» would demand segments from a world that has none and report every
  // SS day as zero. `?? null` is what keeps «not configured» and «configured to nothing» the
  // same answer, which is what the migration's own DORMANT triggers assume.
  const { rows: cutoverRows } = await queryable().query<{ segments_required_from: string | null }>(
    `SELECT segments_required_from::text AS segments_required_from
       FROM attendance_segment_cutover WHERE id`,
  )
  const segmentBacked = (cutoverRows[0]?.segments_required_from ?? null) !== null
  const { rows } = await queryable().query<{
    dates: string[] | null;
    contract_ids: string[] | null;
    statement_ids: string[] | null;
  }>(
    `SELECT array_agg(DISTINCT ar.entry_date::text) AS dates,
            array_agg(DISTINCT ar.employment_contract_id)
              FILTER (WHERE ar.employment_contract_id IS NOT NULL) AS contract_ids,
            array_agg(DISTINCT pp.import_batch_id)
              FILTER (WHERE pp.import_batch_id IS NOT NULL) AS statement_ids
       FROM attendance_record ar
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
       LEFT JOIN LATERAL (
         SELECT MIN(p.import_batch_id::text) AS import_batch_id
           FROM punch_pair p
          WHERE p.person_id = ar.person_id
            AND p.employment_contract_id = ar.employment_contract_id
            AND p.entry_date = ar.entry_date
            AND p.superseded_by_pair_id IS NULL
       ) pp ON TRUE
      WHERE ar.person_id = $1 AND ar.entry_date BETWEEN $2::date AND $3::date
        AND NOT ar.voided_by_reattribution
        AND (ar.payable_seconds > 0 OR dc.roster_day_kind = 'work')
        ${
          segmentBacked
            ? `AND EXISTS (
              SELECT 1 FROM punch_pair ep
               WHERE ep.person_id = ar.person_id
                 AND ep.employment_contract_id = ar.employment_contract_id
                 AND ep.entry_date = ar.entry_date
                 AND ${effectiveSegmentPredicateForDay('ep')}
             )`
            : ''
        }`,
    [personId, start, end],
  );
  const recordRow = rows[0];
  const statements = new Set<string>();
  for (const id of recordRow?.statement_ids ?? []) if (id) statements.add(id);

  // (b) the exempt half, from day-facts + the one predicate.
  const exemptDates = new Set<string>();
  if (contractIds.length > 0 && legalEntityId !== null) {
    const verdicts = await fixedPayExemptVerdicts(contractIds, start, end);
    const exemptContractIds = contractIds.filter((id) =>
      eachDate(start, end).some((date) => verdicts.get(`${id}|${date}`)?.exempt === true),
    );
    if (exemptContractIds.length > 0) {
      const facts = await attendanceDayFacts(
        {
          principal: {
            userAccountId: "ss-day-count",
            realm: "staff",
            roles: [],
            permissions: [],
            legalEntityId,
          },
          scopes: [{ kind: "legal_entity", ref: legalEntityId }],
          asOf: end,
        } as ScopeContext,
        { employmentContractIds: exemptContractIds, from: start, to: end },
      );
      for (const fact of facts) {
        // §12.3b — every employed day, rest and public holiday included, EXCEPT unpaid leave —
        // and only on a date where THIS contract passes the dated predicate (a policy change
        // mid-month leaves the other dates attendance-based, counted by (a)).
        if (verdicts.get(`${fact.employment_contract_id}|${fact.date}`)?.exempt !== true) continue;
        if (fact.status === "not_employed") continue;
        if (fact.status === "leave" && fact.leave_paid === false) continue;
        exemptDates.add(fact.date);
      }
    }
  }

  // (a)'s entitled states, when the policy names them.
  const entitledDates = new Set<string>();
  if (countedEntitledStates.length > 0 && contractIds.length > 0 && legalEntityId !== null) {
    const facts = await attendanceDayFacts(
      {
        principal: {
          userAccountId: "ss-day-count",
          realm: "staff",
          roles: [],
          permissions: [],
          legalEntityId,
        },
        scopes: [{ kind: "legal_entity", ref: legalEntityId }],
        asOf: end,
      } as ScopeContext,
      { employmentContractIds: contractIds, from: start, to: end },
    );
    for (const fact of facts) {
      if (fact.status === "not_employed") continue;
      if (fact.status === "leave" && fact.leave_paid !== true) continue;
      if (fact.status === "public_holiday" && !countedEntitledStates.includes("public_holiday")) {
        continue;
      }
      if (fact.status === "leave" && !countedEntitledStates.includes("paid_leave")) continue;
      if (fact.status !== "leave" && fact.status !== "public_holiday") continue;
      entitledDates.add(fact.date);
    }
  }

  // ONE set of distinct dates: a date counted by the record rule AND by the exempt or entitled
  // half is one SS day, never two (the sum overflowed aggregated_days' 0..31 CHECK).
  const all = new Set<string>([...(recordRow?.dates ?? []), ...exemptDates, ...entitledDates]);
  return {
    days: all.size,
    contractIds: recordRow?.contract_ids ?? [],
    statementIds: [...statements].toSorted(),
  };
}

function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    out.push(new Date(at).toISOString().slice(0, 10));
  }
  return out;
}

type SsOverride = {
  id: string;
  pot: string | null;
  coverageBasis: SsCoverageBasis;
};

async function findOverride(
  personId: string,
  yearMonth: string,
): Promise<SsOverride | null> {
  const { rows } = await queryable().query<{
    id: string;
    pot: string | null;
    coverage_basis: string | null;
  }>(
    `SELECT id, applied_value->>'pot' AS pot, applied_value->>'coverage_basis' AS coverage_basis
       FROM "override"
      WHERE subject_ref->'ss_assessment'->>'person_id' = $1
        AND subject_ref->'ss_assessment'->>'year_month' = $2
        AND status IN ('approved', 'applied')
      ORDER BY proposed_at DESC
      LIMIT 1`,
    [personId, yearMonth],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    pot: row.pot,
    coverageBasis:
      (row.coverage_basis as SsCoverageBasis | null) ?? "enrolled_override",
  };
}

async function actualGross(
  slips: PersonLevelPassInput["slips"],
): Promise<DecimalValue> {
  if (slips.length === 0) return new Dec(0);
  const { rows } = await queryable().query<{ total: string }>(
    `SELECT COALESCE(SUM(gross), 0)::text AS total FROM payslip WHERE id = ANY($1::text[])`,
    [slips.map((slip) => slip.payslipId)],
  );
  return new Dec(rows[0]?.total ?? "0");
}

type LedgerOutcome = {
  reserved: boolean;
  postingPayslipId: string | null;
};

/**
 * PD-388: when the target slip is in THIS run the row is this run's — INSERTed or
 * RE-OWNED (`ON CONFLICT … DO UPDATE`) so a later version of the primary's period
 * re-prices and re-posts. The RUN turns `reserved` into `posted` with the line id it
 * mints (`appendLines`); this service never writes `posted`.
 */
async function reownLedger(
  personId: string,
  yearMonth: string,
  runId: string,
  entityId: string | null,
): Promise<void> {
  await queryable().query(
    `INSERT INTO person_month_deduction
       (id, legal_entity_id, person_id, year_month, line_type, payroll_run_id, status, reserved_at)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, 'ss_employee', $5, 'reserved', now())
     ON CONFLICT ON CONSTRAINT person_month_deduction_one_per_person_month_type DO UPDATE
       SET payroll_run_id = EXCLUDED.payroll_run_id,
           status = 'reserved', reserved_at = now(),
           payslip_line_id = NULL, posted_at = NULL`,
    [ulid(), entityId, personId, yearMonth, runId],
  );
}

/**
 * The reservation (INV-20). The UNIQUE makes a second reservation impossible: the
 * `DO NOTHING` insert is followed by a read of whatever row is there. A row another run
 * already `posted` is returned with its posting slip (nothing posts here); a `reserved`
 * row stays reserved.
 */
async function reserveLedger(
  personId: string,
  yearMonth: string,
  runId: string,
  entityId: string | null,
): Promise<LedgerOutcome> {
  await queryable().query(
    `INSERT INTO person_month_deduction
       (id, legal_entity_id, person_id, year_month, line_type, payroll_run_id, status, reserved_at)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, 'ss_employee', $5, 'reserved', now())
     ON CONFLICT ON CONSTRAINT person_month_deduction_one_per_person_month_type DO NOTHING`,
    [ulid(), entityId, personId, yearMonth, runId],
  );
  const { rows } = await queryable().query<{
    status: string;
    payslip_id: string | null;
  }>(
    `SELECT d.status, l.payslip_id
       FROM person_month_deduction d
       LEFT JOIN payslip_line l ON l.id = d.payslip_line_id
      WHERE d.person_id = $1 AND d.year_month = $2 AND d.line_type = 'ss_employee'`,
    [personId, yearMonth],
  );
  const row = rows[0];
  if (row?.status === "posted" && row.payslip_id) {
    return { reserved: false, postingPayslipId: row.payslip_id };
  }
  return { reserved: true, postingPayslipId: null };
}

function ssSteps(input: {
  days: number;
  statements: string[];
  basis: SsCoverageBasis;
  pot: string | null;
  ceiling: string | null;
  warning: SsPotWarning;
  base: string;
  employeeRate: string;
  employerRate: string;
  employeeShare: string;
  employerShare: string;
  ruleId: string | null;
}): ResolutionTraceStep[] {
  const steps: ResolutionTraceStep[] = [
    {
      kind: "input",
      label: "distinct_days",
      value: String(input.days),
      from: `COUNT(DISTINCT entry_date) across ${input.statements.length} statement(s) (BR-9b)`,
      unit: "days",
    },
    {
      kind: "parameter",
      label: "coverage_basis",
      value: input.basis,
      from: "ss_policy.mode = by_employment_type (spec §2.9)",
    },
  ];
  if (input.pot !== null) {
    steps.push({
      kind: "parameter",
      label: "pot",
      value: input.pot,
      from: "person.ss_registered_wage / contract pay_rate (BR-9d)",
      unit: "money",
    });
  }
  if (input.ceiling !== null) {
    steps.push({
      kind: "parameter",
      label: "ceiling",
      value: input.ceiling,
      from: "ss_wage_bound as of the month (BR-9d)",
      unit: "money",
    });
  }
  steps.push({
    kind: "formula",
    label: "base",
    expr:
      input.ceiling === null
        ? `pot = ${input.base}`
        : `min(pot, ceiling) = ${input.base}`,
    value: input.base,
    from: "spec §2.9 (the registered pot is the base)",
    unit: "money",
  });
  steps.push({
    kind: "formula",
    label: "employee_share",
    expr: `${input.base} × ${input.employeeRate}`,
    value: input.employeeShare,
    from: input.ruleId
      ? `ss_policy rule ${input.ruleId}`
      : "ss_policy template defaults",
    unit: "money",
    ...(input.ruleId ? { ruleId: input.ruleId } : {}),
  });
  steps.push({
    kind: "formula",
    label: "employer_share",
    expr: `${input.base} × ${input.employerRate}`,
    value: input.employerShare,
    from: "display-only ss_employer_display (spec §2.9)",
    unit: "money",
  });
  if (input.warning !== "none") {
    steps.push({
      kind: "parameter",
      label: "pot_warning",
      value: input.warning,
      from: "§5.5.6 — a warning requires a reason to be acknowledged",
    });
  }
  steps.push({
    kind: "rounding",
    label: "line_amount",
    value: input.employeeShare,
    from: "INV-6: the line truncates to NUMERIC(18,4) — toward zero, never rounding",
    unit: "money",
  });
  return steps;
}

export function createSsAssessmentService(): SsAssessmentService {
  return {
    async assess(
      input: PersonLevelPassInput,
      ctx: WriteContext,
    ): Promise<SsAssessmentOutcome> {
      const entityId =
        (ctx as { legalEntityId?: string }).legalEntityId ??
        (await defaultEntityId());
      const { start, end } = monthBounds(input.yearMonth);
      const policy = ssPolicyParameters.parse(input.resolved.ss_policy ?? {});
      const person = await readPerson(input.personId);
      const contracts = await readLiveContracts(input.personId, start, end);
      const types = [
        ...new Set(contracts.map((contract) => contract.attendance_type)),
      ].toSorted();
      const dayCount = await ssDayCount(
        input.personId,
        start,
        end,
        policy.counted_entitled_states,
      );
      const override = await findOverride(input.personId, input.yearMonth);

      let covered: boolean;
      let coverageBasis: SsCoverageBasis;
      let overrideId: string | null = null;
      if (override) {
        covered = true;
        coverageBasis = "enrolled_override";
        overrideId = override.id;
      } else if (person.ss_enrolled === false) {
        // BR-9a / spec §2.9: `ss_enrolled = false` and no override ⇒ not enrolled. The
        // registered wage plays no part in WHETHER a person is enrolled.
        covered = false;
        coverageBasis = "not_enrolled";
      } else {
        const monthlyLike = types.some(
          (type) => type === "شهري" || type === "شفتات" || type === "مقطوع",
        );
        const thresholdApplies =
          policy.mode === "distinct_days_only" || !monthlyLike;
        if (!thresholdApplies) {
          const firstMonth =
            person.hire_date !== null &&
            person.hire_date.slice(0, 7) === input.yearMonth;
          if (firstMonth && dayCount.days < policy.first_month_threshold) {
            covered = false;
            coverageBasis = "first_month_below_16";
          } else {
            covered = true;
            coverageBasis = "monthly_salaried";
          }
        } else {
          const met =
            policy.threshold_operator === "gt"
              ? dayCount.days > policy.day_threshold
              : dayCount.days >= policy.day_threshold;
          covered = met;
          coverageBasis = met ? "daily_threshold_met" : "below_threshold";
        }
      }

      // §2.9's pot: the registered wage (or the primary contract's salary), validated
      // against the effective-dated bound.
      let pot: string | null = override?.pot ?? null;
      if (pot === null) {
        if (policy.pot_source === "full_salary") {
          const primary =
            contracts.find(
              (contract) => contract.id === person.primary_contract_id,
            ) ??
            contracts[0] ??
            null;
          pot = primary?.pay_rate ?? null;
        } else {
          pot = person.registered_wage;
        }
      }

      const bound = await loadSsWageBound(entityId, start);
      // A covered person with no pot, or a month with no bound, is a data defect: the
      // ASSESSMENT (days, coverage) is still written — P-8 shows it — and the deduction
      // is refused by throwing AFTER the row lands (BR-9d/9e; the run halts the person).
      const defect: Error | null = !covered
        ? null
        : !bound
          ? new SsWageBoundMissing(input.personId, input.yearMonth)
          : pot === null
            ? new SsPotMissing(input.personId, input.yearMonth)
            : null;
      const ceiling = bound?.ceiling ?? null;
      let ceilingApplied: string | null = null;
      let potWarning: SsPotWarning = "none";
      let base = "0";
      let employeeShare = "0.0000";
      let employerShare = "0.0000";

      if (covered && defect === null && pot !== null) {
        if (ceiling !== null && new Dec(pot).greaterThan(new Dec(ceiling))) {
          ceilingApplied = ceiling;
          potWarning = "pot_above_ceiling";
          base = ceiling;
        } else {
          base = pot;
        }
        const actual = await actualGross(input.slips);
        if (potWarning !== "pot_above_ceiling") {
          if (new Dec(pot).lessThan(actual)) potWarning = "pot_below_actual";
          else if (new Dec(pot).greaterThan(actual))
            potWarning = "pot_above_actual";
        }
        employeeShare = new Dec(base)
          .mul(new Dec(policy.employee_rate))
          .toString();
        employerShare = new Dec(base)
          .mul(new Dec(policy.employer_rate))
          .toString();
      }

      const liveIds = contracts.map((contract) => contract.id);
      let reserved = false;
      let postingPayslipId: string | null = null;
      const lines: EvaluatedLine[] = [];
      const steps = ssSteps({
        days: dayCount.days,
        statements: dayCount.statementIds,
        basis: coverageBasis,
        pot,
        ceiling,
        warning: potWarning,
        base,
        employeeRate: policy.employee_rate,
        employerRate: policy.employer_rate,
        employeeShare,
        employerShare,
        ruleId: input.resolvedRuleIds.ss_policy ?? null,
      });

      if (covered && defect === null && liveIds.length > 0) {
        const target = await createSsAllocationResolver().resolve(
          {
            personId: input.personId,
            yearMonth: input.yearMonth,
            employmentContractIds: liveIds,
          },
          ctx,
        );
        const targetSlip =
          input.slips.find((slip) => slip.employmentContractId === target) ??
          null;
        if (targetSlip) {
          await reownLedger(
            input.personId,
            input.yearMonth,
            input.payrollRunId,
            entityId,
          );
          postingPayslipId = targetSlip.payslipId;
          reserved = false;
          if (new Dec(employeeShare).isPositive()) {
            lines.push({
              lineType: "ss_employee",
              hourClass: null,
              quantitySeconds: null,
              quantity: null,
              unitRate: null,
              exactAmount: employeeShare,
              ruleId: input.resolvedRuleIds.ss_policy ?? null,
              sequence: 1,
              trace: steps,
            });
            lines.push({
              lineType: "ss_employer_display",
              hourClass: null,
              quantitySeconds: null,
              quantity: null,
              unitRate: null,
              exactAmount: employerShare,
              ruleId: input.resolvedRuleIds.ss_policy ?? null,
              sequence: 2,
              trace: [
                {
                  kind: "formula",
                  label: "employer_share",
                  expr: `${base} × ${policy.employer_rate}`,
                  value: employerShare,
                  from: "display-only — never in gross, deductions or net (spec §2.9)",
                  unit: "money",
                },
              ],
            });
          }
        } else {
          const ledger = await reserveLedger(
            input.personId,
            input.yearMonth,
            input.payrollRunId,
            entityId,
          );
          reserved = ledger.reserved;
          postingPayslipId = ledger.postingPayslipId;
        }
      }

      const traceId = await recordAssessmentTrace(input, steps, {
        days: dayCount.days,
        statements: dayCount.statementIds,
        basis: coverageBasis,
        pot,
        warning: potWarning,
        employeeShare,
      });

      await queryable().query(
        `INSERT INTO ss_assessment
           (person_id, year_month, legal_entity_id, employment_types, aggregated_days,
            contributing_contract_ids, contributing_statement_ids, covered, coverage_basis,
            pot, employee_share, employer_share, posting_payslip_id, override_id, trace_id,
            pot_warning, ceiling_applied, payroll_run_id)
         VALUES ($1, $2, COALESCE($3, default_legal_entity_id()), $4::text[], $5, $6::text[],
                 $7::text[], $8, $9, $10::numeric, $11::numeric, $12::numeric, $13, $14, $15,
                 $16, $17::numeric, $18)
         ON CONFLICT ON CONSTRAINT ss_assessment_person_month DO UPDATE
           SET employment_types = EXCLUDED.employment_types,
               aggregated_days = EXCLUDED.aggregated_days,
               contributing_contract_ids = EXCLUDED.contributing_contract_ids,
               contributing_statement_ids = EXCLUDED.contributing_statement_ids,
               covered = EXCLUDED.covered,
               coverage_basis = EXCLUDED.coverage_basis,
               pot = EXCLUDED.pot,
               employee_share = EXCLUDED.employee_share,
               employer_share = EXCLUDED.employer_share,
               posting_payslip_id = EXCLUDED.posting_payslip_id,
               override_id = EXCLUDED.override_id,
               trace_id = EXCLUDED.trace_id,
               pot_warning = CASE WHEN ss_assessment.warning_acknowledged_at IS NULL
                                  THEN EXCLUDED.pot_warning ELSE ss_assessment.pot_warning END,
               ceiling_applied = EXCLUDED.ceiling_applied,
               payroll_run_id = EXCLUDED.payroll_run_id`,
        [
          input.personId,
          input.yearMonth,
          entityId,
          types,
          dayCount.days,
          dayCount.contractIds,
          dayCount.statementIds,
          covered,
          coverageBasis,
          pot,
          employeeShare,
          employerShare,
          postingPayslipId,
          overrideId,
          traceId,
          potWarning,
          ceilingApplied,
          input.payrollRunId,
        ],
      );

      if (defect) throw defect;

      return {
        covered,
        coverageBasis,
        aggregatedDays: dayCount.days,
        pot,
        employeeShare,
        employerShare,
        potWarning,
        ceilingApplied,
        reserved,
        postingPayslipId,
        lines,
        traceDetail: {
          distinct_days: dayCount.days,
          statements: dayCount.statementIds,
          types,
          basis: coverageBasis,
          pot,
          bounds: bound,
          warning: potWarning,
          target: postingPayslipId,
        },
      };
    },

    async list(
      ctx: ScopeContext,
      query: SsAssessmentsQuery,
    ): Promise<SsAssessmentsResponse> {
      const filters: string[] = ["a.year_month = $1"];
      const values: unknown[] = [query.period];
      if (query.warning !== undefined) {
        values.push(query.warning);
        filters.push(`a.pot_warning = $${values.length}`);
      }
      if (query.site !== undefined) {
        values.push(query.site);
        filters.push(
          `EXISTS (SELECT 1 FROM employment_contract ec
                    WHERE ec.person_id = a.person_id AND ec.site_id = $${values.length}
                      AND ec.effective_from <= (a.year_month || '-01')::date + INTERVAL '1 month - 1 day'
                      AND (ec.effective_to IS NULL
                           OR ec.effective_to > (a.year_month || '-01')::date))`,
        );
      }
      const scopedQuery = scoped(
        {
          text: `SELECT a.person_id, a.year_month, a.legal_entity_id,
                        p.name_ar AS person_name_ar, p.master_job_number,
                       a.employment_types, a.aggregated_days,
                       a.contributing_contract_ids, a.contributing_statement_ids,
                        cardinality(a.contributing_statement_ids) AS contributing_statement_count,
                       a.covered, a.coverage_basis,
                       a.pot::text AS pot, a.employee_share::text AS employee_share,
                       a.employer_share::text AS employer_share,
                        COALESCE(
                          (SELECT array_agg(COALESCE(NULLIF(ib.source_file_name, ''), so.original_name)
                                      ORDER BY ib.id)
                             FROM import_batch ib
                             LEFT JOIN stored_object so ON so.key = ib.source_file_key
                            WHERE ib.id = ANY(a.contributing_statement_ids)
                              AND COALESCE(NULLIF(ib.source_file_name, ''), so.original_name) IS NOT NULL),
                          '{}'
                        ) AS contributing_statement_labels,
                        a.posting_payslip_id, post_person.name_ar AS posting_payslip_person_name_ar,
                        post_person.master_job_number AS posting_payslip_master_job_number,
                        trim(post_payslip.period_ref) AS posting_payslip_period_ref,
                        a.override_id, a.trace_id, a.pot_warning,
                        a.warning_reason_code_id, a.warning_acknowledged_by,
                        to_char(a.warning_acknowledged_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                          AS warning_acknowledged_at,
                        a.ceiling_applied::text AS ceiling_applied, a.payroll_run_id
                  FROM ss_assessment a
                  JOIN person p ON p.id = a.person_id
                   LEFT JOIN payslip post_payslip ON post_payslip.id = a.posting_payslip_id
                   LEFT JOIN person post_person ON post_person.id = post_payslip.person_id
                  WHERE ${filters.join(" AND ")}`,
          values,
        },
        ctx,
        { legal_entity: "a.legal_entity_id" },
      );
      const result = await pagedList<SsAssessmentRow, SsAssessmentListTotals>(appPool(), {
        select: 'assessments.*',
        from: '(' + scopedQuery.text + ') AS assessments',
        values: scopedQuery.values,
        orderBy: ['person_id ASC', 'year_month ASC'],
        aggregates: {
          assessed_count: 'count(*)::int',
          warning_count: "count(*) FILTER (WHERE pot_warning <> 'none')::int",
          covered_count: 'count(*) FILTER (WHERE covered)::int',
          unenrolled_count: "count(*) FILTER (WHERE coverage_basis = 'not_enrolled')::int",
          overridden_count: 'count(*) FILTER (WHERE override_id IS NOT NULL)::int',
        },
        mapRow: (raw) => raw as unknown as SsAssessmentRow,
        mapTotals: (raw) => ({
          assessed_count: Number(raw.assessed_count ?? 0),
          warning_count: Number(raw.warning_count ?? 0),
          covered_count: Number(raw.covered_count ?? 0),
          unenrolled_count: Number(raw.unenrolled_count ?? 0),
          overridden_count: Number(raw.overridden_count ?? 0),
        }),
        page: pageOf(query),
      });
      return result;
    },

    /**
     * G3's نديم: a person-scope enrolment/coverage override for a month, PROPOSED through
     * the phase-0 `OverrideService` (kernel/audit) with the subject
     * `{ss_assessment: {person_id, year_month}}`. The run honours it once APPROVED by a
     * different actor (BR-16, PD-396): a proposal alone changes no one's coverage.
     */
    async override(
      personId: string,
      yearMonth: string,
      input: OverrideSsAssessmentInput,
      ctx: WriteContext,
    ): Promise<{ override_id: string; status: string }> {
      await requirePerson(personId, ctx);
      // PD-571: P-8 offers the same «أسباب الضمان الاجتماعي» list here as for a warning.
      await createLookupService().assertReferenceable("ss-reasons", [input.reason_code_id]);
      const override = await createOverrideService().propose({
        subjectRef: {
          ss_assessment: { person_id: personId, year_month: yearMonth },
        },
        computedValue: { covered: false, coverage_basis: "not_enrolled" },
        appliedValue: {
          covered: true,
          coverage_basis: input.coverage_basis ?? "enrolled_override",
          pot: input.pot,
        },
        moneyEffect: input.pot,
        reasonCodeId: input.reason_code_id,
        note: input.note ?? undefined,
        proposedBy: ctx.actorId,
      });
      return { override_id: override.id, status: override.status };
    },

    /**
     * `POST /ss-assessments/{person}/{month}/acknowledge-warning` — the reason is
     * MANDATORY (the route's Zod makes its absence a 422; 0508's acknowledgement triple
     * makes a stored acknowledgement always reasoned). The acknowledgement columns move
     * together and only on a real warning.
     */
    async acknowledgeWarning(
      personId: string,
      yearMonth: string,
      input: AcknowledgeSsWarningInput,
      ctx: WriteContext,
    ): Promise<{ acknowledged: true }> {
      if (!input.reason_code_id) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: "إقرار تحذير الوعاء يتطلب سبباً",
          messageEn:
            "acknowledging a pot warning requires a reason_code_id (P-8)",
          details: { field: "reason_code_id" },
        });
      }
      const entityId = await requirePerson(personId, ctx);
      // PD-571: the reason comes from A-6's «أسباب الضمان الاجتماعي» — a live `ss`
      // reason, never another domain's code (the FK alone accepts any) nor a retired one.
      // After the tenancy check, so a foreign person is still a 404 first.
      await createLookupService().assertReferenceable("ss-reasons", [input.reason_code_id]);

      return await inTransaction(async (tx) => {
        const { rows } = await tx.query<{ pot_warning: string }>(
          `SELECT pot_warning FROM ss_assessment
            WHERE person_id = $1 AND year_month = $2 AND legal_entity_id = $3`,
          [personId, yearMonth, entityId],
        );
        if (!rows[0] || rows[0].pot_warning === "none") {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: "لا يوجد تحذير وعاء لهذا الشخص في هذا الشهر",
            messageEn: `no pot warning to acknowledge for ${personId} in ${yearMonth}`,
            details: {
              person_id: personId,
              year_month: yearMonth,
              pot_warning: rows[0]?.pot_warning ?? null,
            },
          });
        }
        await tx.query(
          `UPDATE ss_assessment
              SET warning_acknowledged_by = $4, warning_acknowledged_at = now(),
                  warning_reason_code_id = $5
            WHERE person_id = $1 AND year_month = $2 AND legal_entity_id = $3`,
          [personId, yearMonth, entityId, ctx.actorId, input.reason_code_id],
        );
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: entityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: "ss_assessment",
          entityId: `${personId}:${yearMonth}`,
          action: "update",
          before: { pot_warning: rows[0].pot_warning },
          after: {
            warning_reason_code_id: input.reason_code_id,
            note: input.note ?? null,
          },
          reason: input.note ?? ctx.reason ?? null,
          reasonCodeId: input.reason_code_id,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        });
        return { acknowledged: true };
      });
    },
  };
}

/**
 * PD-191: the person must exist IN THE CALLER's entity; a foreign or unknown id «does not
 * exist» (the controller's 404). Returns the entity the person belongs to.
 */
async function requirePerson(
  personId: string,
  ctx: WriteContext,
): Promise<string> {
  const entityId =
    (ctx as { legalEntityId?: string }).legalEntityId ??
    (await defaultEntityId());
  const { rows } = await queryable().query<{ legal_entity_id: string }>(
    "SELECT legal_entity_id FROM person WHERE id = $1",
    [personId],
  );
  const person = rows[0];
  if (!person || (entityId !== null && person.legal_entity_id !== entityId)) {
    throw new Error(`person ${personId} does not exist`);
  }
  return person.legal_entity_id;
}

async function recordAssessmentTrace(
  input: PersonLevelPassInput,
  steps: ResolutionTraceStep[],
  detail: {
    days: number;
    statements: string[];
    basis: SsCoverageBasis;
    pot: string | null;
    warning: SsPotWarning;
    employeeShare: string;
  },
): Promise<string | null> {
  const { rows } = await queryable().query<{
    rule_snapshot_id: string;
    rule_set_version: number;
  }>(
    `SELECT rule_snapshot_id, rule_set_version FROM payroll_run WHERE id = $1`,
    [input.payrollRunId],
  );
  const run = rows[0];
  if (!run) return null;
  return createTraceStore().record({
    subject: {
      entity: "ss_assessment",
      person_id: input.personId,
      year_month: input.yearMonth,
    },
    producedValue: {
      aggregated_days: detail.days,
      coverage_basis: detail.basis,
      pot: detail.pot,
      pot_warning: detail.warning,
      employee_share: detail.employeeShare,
      statements: detail.statements,
    },
    steps,
    ruleSetId: run.rule_snapshot_id,
    ruleSetVersion: run.rule_set_version,
  });
}
