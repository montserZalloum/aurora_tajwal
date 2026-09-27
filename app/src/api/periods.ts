import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ApproveClosePeriodInput,
  AuditAction,
  ClosePeriodResponse,
  PayrollSettings,
  ProposeClosePeriodInput,
  ReopenPeriodInput,
  WithdrawClosePeriodInput,
  UpdatePayrollSettingsInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { PageParams } from './query-plumbing'
import { BlockingItems as BlockingItemsError } from '@tajwal/contracts'

/**
 * P-11 «إقفال الفترة» — the accounting-period surface (phase-5 spec §4, §5 «P-11»,
 * §6.5: *"propose/approve with the blocking list by kind and owner; snapshot;
 * reopen with reason; the timeline from the audit endpoint."*) against the landed
 * `api/src/money/payroll/payroll-period.controller.ts`.
 *
 * The matrix read is T19's `usePayrollPeriods` (`./payroll.ts`) — re-exported here
 * so P-11 imports one module and the screen never grew a second period read. The
 * three close actions take `{reason_code_id?, note?}` / `{reason_code_id, note?}`
 * (`periods.ts:53-71`) and answer 409 `BlockingItems` (`details.items[]`, the
 * contract — NOT the prose's `details.blocking[]`) or 409 `SameActor`; a 404 is
 * «does not exist», never a permission message (PD-191). Money stays the string the
 * API sent (INV-5) and every list answer declares `total_row_count` (PD-94).
 *
 * Same shape as `./payroll.ts` / `./disbursement.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 */

// ── the matrix read, shared with T19's P-1 ───────────────────────────────────

export { usePayrollPeriods } from './payroll'

export type {
  PayrollPeriodBlocking,
  PayrollPeriodRow,
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
} from './payroll'

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  ApproveClosePeriodInput,
  ClosePeriodResponse,
  PayrollSettings,
  ProposeClosePeriodInput,
  ReopenPeriodInput,
  UpdatePayrollSettingsInput,
} from '@tajwal/contracts'

/**
 * The 409 `BlockingItems` detail's `items[]`. The contracts expose BOTH a
 * `BlockingItems` error CLASS and a `BlockingItems` zod-inferred TYPE from the same
 * root barrel, so the name resolves to the class; the shape is taken from the class's
 * own constructor rather than redeclared here (`errors.ts:477-487`).
 */
export type PayrollBlockingItems = ConstructorParameters<typeof BlockingItemsError>[0]['items']

// ── the audit timeline (phase-0 `GET /audit`; no contract exists for the row) ─
//
// `api/src/kernel/audit/audit.controller.ts:14-31` returns the `AuditWriter`'s
// `AuditEvent` rows (camelCase: `actorId`, `entityType`, `reasonCodeId`), while the
// RED spec `app/test/pages/p11.spec.tsx:104-107` serves the same timeline in the
// DDL's snake_case (`actor_id`, `entity_type`, `reason_code_id`). The audit surface
// is the one read in this module with NO contract in `@tajwal/contracts`, so the
// hook normalises BOTH spellings to one display row rather than the page guessing.

export type AccountingPeriodAuditRow = {
  id: string
  at: string
  action: AuditAction
  actorId: string | null
  actorDisplayName: string | null
  entityType: string
  entityId: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reasonCodeId: string | null
}

export type AccountingPeriodAuditResponse = {
  rows: AccountingPeriodAuditRow[]
  total_row_count: number
  totals: Record<string, never>
}

type RawAuditRow = Record<string, unknown>

function firstString(row: RawAuditRow, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string') return value
  }
  return undefined
}

function nullableString(row: RawAuditRow, ...keys: string[]): string | null {
  return firstString(row, ...keys) ?? null
}

function objectOrNull(row: RawAuditRow, ...keys: string[]): Record<string, unknown> | null {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  }
  return null
}

function normalizeAuditRow(raw: unknown): AccountingPeriodAuditRow {
  const row: RawAuditRow = typeof raw === 'object' && raw !== null ? (raw as RawAuditRow) : {}
  return {
    id: firstString(row, 'id') ?? '',
    at: firstString(row, 'at') ?? '',
    action: (firstString(row, 'action') ?? 'update') as AuditAction,
    actorId: nullableString(row, 'actor_id', 'actorId'),
    actorDisplayName: nullableString(row, 'actor_display_name', 'actorDisplayName'),
    entityType: firstString(row, 'entity_type', 'entityType') ?? '',
    entityId: nullableString(row, 'entity_id', 'entityId'),
    before: objectOrNull(row, 'before'),
    after: objectOrNull(row, 'after'),
    reasonCodeId: nullableString(row, 'reason_code_id', 'reasonCodeId'),
  }
}

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  settings: () => ['payroll', 'settings'] as const,
  periodAudit: (entityId: string | null | undefined, page: PageParams) =>
    ['payroll', 'period-audit', 'accounting_period', entityId ?? null, page.page, page.limit] as const,
  /** The prefix every close read shares — a write invalidates them together. */
  all: () => ['payroll'] as const,
}

// ── the audit timeline read ──────────────────────────────────────────────────

/**
 * `GET /audit?entity_type=accounting_period&entity_id=` (phase-0, `audit.controller.ts`).
 * The `entity_type` goes out on every read; `entity_id` narrows to one period when
 * one is selected. Returns the rows normalised from either wire spelling.
 */
export function useAccountingPeriodAudit(
  entityId: string | null | undefined,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<AccountingPeriodAuditResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<AccountingPeriodAuditResponse, ApiError>(
    {
      queryKey: KEYS.periodAudit(entityId, page),
      queryFn: async () => {
        const reply = await api.get<{ rows?: unknown[]; total_row_count?: number }>(
          `/audit${qs({ entity_type: 'accounting_period', entity_id: entityId ?? undefined }, page)}`,
        )
        const rows = Array.isArray(reply.rows) ? reply.rows.map(normalizeAuditRow) : []
        return {
          rows,
          total_row_count:
            typeof reply.total_row_count === 'number' ? reply.total_row_count : rows.length,
          totals: {},
        }
      },
      enabled: hasProvider,
      ...keepPreviousWithin(entityId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the payroll settings read/write (admin, sensitive; PD-353) ───────────────

/** `GET /payroll/settings` → the entity's payroll setting row + the gate date. */
export function usePayrollSettings(): UseQueryResult<PayrollSettings, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.settings(),
      queryFn: () => api.get<PayrollSettings>('/payroll/settings'),
      enabled: hasProvider,
    },
    client,
  )
}

/** `PUT /payroll/settings` (`updatePayrollSettingsSchema` — a partial update). */
export function useUpdatePayrollSettings(): UseMutationResult<
  PayrollSettings,
  ApiError,
  UpdatePayrollSettingsInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: UpdatePayrollSettingsInput) =>
        api.put<PayrollSettings>('/payroll/settings', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the two-step close (spec §2.17; 409 BlockingItems / SameActor) ───────────

/**
 * `POST /payroll/periods/{id}/propose-close` (`proposeClosePeriodSchema`) →
 * `{period_id, status}`. Refused 409 `BlockingItems` while a resolved-`blocks_close`
 * queue item is open, 409 `PeriodClosed` when the period is already proposed/closed.
 */
export function useProposeClosePeriod(): UseMutationResult<
  ClosePeriodResponse,
  ApiError,
  { id: string; body: ProposeClosePeriodInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ProposeClosePeriodInput }) =>
        api.post<ClosePeriodResponse>(`/payroll/periods/${id}/propose-close`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /payroll/periods/{id}/approve-close` (`approveClosePeriodSchema`) — a
 * DIFFERENT actor; the proposer gets 409 `SameActor` (`sameActorSchema`), and the
 * freeze of the payment run is the server's (`snapshot_run_id`).
 */
export function useApproveClosePeriod(): UseMutationResult<
  ClosePeriodResponse,
  ApiError,
  { id: string; body: ApproveClosePeriodInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ApproveClosePeriodInput }) =>
        api.post<ClosePeriodResponse>(`/payroll/periods/${id}/approve-close`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /payroll/periods/{id}/withdraw-close` (E2E-009, `withdrawClosePeriodSchema` — a
 * `reason_code_id` or a note REQUIRED) → `{period_id, status}`: a `proposed` month goes back
 * to `open` (or `reopened`) so P-2 can run it again.
 */
export function useWithdrawClosePeriod(): UseMutationResult<
  ClosePeriodResponse,
  ApiError,
  { id: string; body: WithdrawClosePeriodInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: WithdrawClosePeriodInput }) =>
        api.post<ClosePeriodResponse>(`/payroll/periods/${id}/withdraw-close`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /payroll/periods/{id}/reopen` (`reopenPeriodSchema` — `reason_code_id`
 * REQUIRED) → `{period_id, status}`; the server supersedes the month's settlements
 * and leaves the next run sequence to T05's `start()`.
 */
export function useReopenPeriod(): UseMutationResult<
  ClosePeriodResponse,
  ApiError,
  { id: string; body: ReopenPeriodInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ReopenPeriodInput }) =>
        api.post<ClosePeriodResponse>(`/payroll/periods/${id}/reopen`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
