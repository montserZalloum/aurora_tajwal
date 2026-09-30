import type { ReclassifyResponse, RunClassificationResponse } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { ClassificationRunnerPort, RunSelection } from './runner.js'

/**
 * P4-T09 — the typed trigger dispatcher (spec §2.9, P4-FIX-04).
 *
 * THE SUBSCRIPTION BOUNDARY, NOT AN EVENT BUS. Each member of the closed
 * `ClassificationTrigger` union is one subscribed writer's event, mapped here to the
 * EXACT records it affects and the runner call it means: a single record is synchronous
 * (`reclassify`, one `reclassified` item) while a roster / holiday / authorisation RANGE
 * selects only the trigger's own contract-date slice, one run per affected scope ×
 * period (spec §2.9). Every response is returned in the strict `{runs, reclassified}`
 * wrapper.
 *
 * NO SILENT BROADENING. A roster edit reclassifies the touched contract-dates, not the
 * month; a holiday change reclassifies the named date / calendar dates / commercial
 * contract's dates, not the entity-month; an authorisation change reclassifies its own
 * scope and `fromDate`–`toDate`, and a `work_package` range is filtered on the package
 * rather than degraded to the whole entity.
 *
 * EXHAUSTIVE OVER THE CLOSED UNION. The `switch`'s `default` arm is `never`, so adding a
 * trigger member without saying what it dispatches is a compile error.
 *
 * NOT THE BARREL — runtime OR type-only — so the barrel → triggers → barrel graph stays
 * acyclic. The local structural shapes below mirror the barrel's public
 * `ClassificationTrigger` / `ClassificationTriggerDispatcher`.
 */

type OtScopeKindShape =
  | 'person_day'
  | 'person_period'
  | 'contract_period'
  | 'department_period'
  | 'work_package'

type HolidayChangeScopeShape =
  | { scope: 'recognition'; commercialContractId: string; date: string }
  | { scope: 'calendar'; holidayCalendarId: string; fromDate: string; toDate: string }
  | { scope: 'date'; dates: readonly string[] }

type ClassificationTriggerShape =
  | { kind: 'attendance_change'; attendanceRecordId: string }
  | { kind: 'roster_change'; employmentContractId: string; fromDate: string; toDate: string }
  | { kind: 'contract_change'; employmentContractId: string; fromDate: string; toDate: string }
  | ({ kind: 'holiday_change' } & HolidayChangeScopeShape)
  | {
      kind: 'authorisation_change'
      authorisationId: string
      scope: { kind: OtScopeKindShape; ref: string }
      fromDate: string
      toDate: string
    }
  | { kind: 'midnight_decision'; attendanceRecordId: string }

type DispatchResultShape = {
  runs: readonly RunClassificationResponse[]
  reclassified: readonly ReclassifyResponse[]
}

/** Structurally identical to the barrel's public `ClassificationTriggerDispatcher`. */
export type ClassificationTriggerDispatcherShape = {
  dispatch(trigger: ClassificationTriggerShape, ctx: WriteContext): Promise<DispatchResultShape>
}

export function buildClassificationTriggerDispatcher(
  runner: ClassificationRunnerPort,
): ClassificationTriggerDispatcherShape {
  return {
    async dispatch(trigger: ClassificationTriggerShape, ctx: WriteContext): Promise<DispatchResultShape> {
      switch (trigger.kind) {
        case 'attendance_change': {
          const reclassified = await runner.reclassifyWithTrigger(
            'attendance_change',
            trigger.attendanceRecordId,
            ctx,
          )
          return { runs: [], reclassified: [reclassified] }
        }

        case 'midnight_decision': {
          const reclassified = await runner.reclassifyWithTrigger(
            'midnight_decision',
            trigger.attendanceRecordId,
            ctx,
          )
          return { runs: [], reclassified: [reclassified] }
        }

        case 'roster_change': {
          const runs: RunClassificationResponse[] = []
          for (const period of periodsSpanned(trigger.fromDate, trigger.toDate)) {
            runs.push(
              await runner.runWithTrigger(
                'roster_change',
                {
                  scopeKind: 'contract',
                  scopeRef: trigger.employmentContractId,
                  period,
                  fromDate: trigger.fromDate,
                  toDate: trigger.toDate,
                },
                ctx,
              ),
            )
          }
          return { runs, reclassified: [] }
        }

        case 'contract_change': {
          const runs: RunClassificationResponse[] = []
          for (const period of periodsSpanned(trigger.fromDate, trigger.toDate)) {
            runs.push(
              await runner.runWithTrigger(
                'contract_change',
                {
                  scopeKind: 'contract',
                  scopeRef: trigger.employmentContractId,
                  period,
                  fromDate: trigger.fromDate,
                  toDate: trigger.toDate,
                },
                ctx,
              ),
            )
          }
          return { runs, reclassified: [] }
        }

        case 'holiday_change': {
          const runs: RunClassificationResponse[] = []
          for (const selection of holidaySelections(trigger)) {
            runs.push(await runner.runWithTrigger('holiday_change', selection, ctx))
          }
          return { runs, reclassified: [] }
        }

        case 'authorisation_change': {
          const runs: RunClassificationResponse[] = []
          for (const period of periodsSpanned(trigger.fromDate, trigger.toDate)) {
            runs.push(
              await runner.runWithTrigger(
                'authorisation_change',
                authorisationSelection(trigger, period),
                ctx,
              ),
            )
          }
          return { runs, reclassified: [] }
        }

        default: {
          const exhaustive: never = trigger
          return exhaustive
        }
      }
    },
  }
}

/**
 * The holiday trigger's exact selections, one per period it touches:
 *
 *   - `date`         every named date and its preceding crossing entry date;
 *   - `recognition`  the one commercial contract's recognition date and preceding entry date;
 *   - `calendar`     the calendar's own holiday dates inside the range, via the
 *                    `holiday.calendar_id` filter the runner applies.
 *
 * `scopeKind` is `legal_entity` because `classification_run` (0402) has no holiday or
 * calendar scope; the run's `scope_ref` is the CALLER's entity and the selection is the
 * exact date/contract slice, so nothing outside the trigger is classified.
 */
function holidaySelections(
  trigger: Extract<ClassificationTriggerShape, { kind: 'holiday_change' }>,
): RunSelection[] {
  if (trigger.scope === 'calendar') {
    return periodsSpanned(trigger.fromDate, trigger.toDate).map((period) => ({
      scopeKind: 'legal_entity' as const,
      scopeRef: '',
      period,
      fromDate: trigger.fromDate,
      toDate: trigger.toDate,
      holidayCalendarId: trigger.holidayCalendarId,
    }))
  }

  const holidayDates: ReadonlyArray<{ date: string; commercialContractId?: string }> =
    trigger.scope === 'recognition'
      ? [{ date: trigger.date, commercialContractId: trigger.commercialContractId }]
      : trigger.dates.map((date) => ({ date }))
  // BR-5a / PD-621: a crossing INTO a holiday is attributed to the preceding entry
  // date. Include it even across a month boundary; the runner still checks whether
  // the record actually touches a recognised PH before changing any bucket.
  const byScope = holidayDates.flatMap((item) => [
    item,
    { ...item, date: previousDate(item.date) },
  ])

  const selections: RunSelection[] = []
  for (const period of [...new Set(byScope.map((entry) => monthOf(entry.date)))].toSorted()) {
    const dates = byScope
      .filter((entry) => monthOf(entry.date) === period)
      .map((entry) => entry.date)
      .filter((date, index, all) => all.indexOf(date) === index)
      .toSorted()
    const commercialContractId = byScope.find((entry) => entry.commercialContractId)?.commercialContractId
    selections.push({
      scopeKind: 'legal_entity',
      scopeRef: '',
      period,
      dates,
      ...(commercialContractId === undefined ? {} : { commercialContractId }),
    })
  }
  return selections
}

/**
 * The authorisation trigger's scope mapping. `person_*`/`contract_period`/
 * `department_period` map to their real run scope; `work_package` has no matching
 * `classification_run.scope_kind`, so the run is entity-scoped but the SELECTION carries
 * the `workPackageId` filter — the exact contracts carrying the package, never the whole
 * entity-month.
 */
function authorisationSelection(
  trigger: Extract<ClassificationTriggerShape, { kind: 'authorisation_change' }>,
  period: string,
): RunSelection {
  const fromDate = trigger.fromDate
  const toDate = trigger.toDate
  switch (trigger.scope.kind) {
    case 'person_day':
    case 'person_period':
      return { scopeKind: 'person', scopeRef: trigger.scope.ref, period, fromDate, toDate }
    case 'contract_period':
      return { scopeKind: 'contract', scopeRef: trigger.scope.ref, period, fromDate, toDate }
    case 'department_period':
      return { scopeKind: 'department', scopeRef: trigger.scope.ref, period, fromDate, toDate }
    case 'work_package':
      return {
        scopeKind: 'legal_entity',
        scopeRef: '',
        period,
        fromDate,
        toDate,
        workPackageId: trigger.scope.ref,
      }
  }
}

/** Every `YYYY-MM` from `fromDate`'s month through `toDate`'s, inclusive. */
function periodsSpanned(fromDate: string, toDate: string): string[] {
  const start = monthOf(fromDate)
  const end = monthOf(toDate)
  if (start > end) {
    throw new Error(`classification triggers: the range ${fromDate}..${toDate} ends before it starts`)
  }
  const periods: string[] = []
  let year = Number(start.slice(0, 4))
  let month = Number(start.slice(5, 7))
  const endYear = Number(end.slice(0, 4))
  const endMonth = Number(end.slice(5, 7))
  while (year < endYear || (year === endYear && month <= endMonth)) {
    periods.push(`${year}-${String(month).padStart(2, '0')}`)
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
  return periods
}

function monthOf(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`classification triggers: ${date} is not a yyyy-MM-dd date`)
  }
  return date.slice(0, 7)
}

function previousDate(date: string): string {
  monthOf(date)
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  return day.toISOString().slice(0, 10)
}
