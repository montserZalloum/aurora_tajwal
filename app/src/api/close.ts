import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CloseBlockersResponse,
  ClosePolicyRow,
  ClosePoliciesResponse,
  UpdateClosePolicyInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type PageParams } from './query-plumbing'
import { PAYROLL_QUERY_ROOT } from './payroll'
import { ME_QUERY_KEY, type MeResponse } from './auth'

/**
 * P6-T15 — P-1 and P-11's phase-6 pieces (spec §5's P-1/P-11 row, §1.3, §2.6, §2.7):
 * `GET /close-policies?department_id=` · `PUT /close-policies/{id}` (governance,
 * `close-policy.controller.ts`) and `GET /payroll/periods/{id}/close-blockers` ·
 * `POST /payroll/periods/{id}/override-blocker` (the period's own surface, extended
 * per PD-450/PD-460, `payroll-period.controller.ts`).
 *
 * `useApprovalStats` is NOT redefined here — P6-T12 already landed it on
 * `./workflow.ts` (A-14/A-19's `GET /approvals/stats` read). It is re-exported from
 * this module, unchanged, so P-1 — this task's other screen — imports one module
 * (`./close.ts`) for both its phase-6 pieces rather than reaching into `./workflow.ts`
 * directly; the implementation stays the one in `./workflow.ts`.
 *
 * Same shape as `./periods.ts` / `./workflow.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * `CloseBlockersResponse` is `blockingItemsSchema` under this module's own name
 * (`close-policy.ts`'s own header, PD-458) — one shape, reused, not a new one.
 * `POST …/override-blocker`'s body/response are NOT in `@tajwal/contracts`
 * (`payroll-period.controller.ts`'s own comment: the schema is local to the
 * controller, packages/** being out of P6-T11's scope) — declared locally here from
 * the controller's own `overrideBlockerSchema` / `close/periods.service.ts`'s
 * `OverrideBlockerInput`/`OverrideBlockerResponse`, mirrored rather than imported
 * (api/** is out of this task's scope too).
 *
 * `useSessionMe` is its OWN bare-mount-safe read of `GET /auth/me`, not a re-export
 * of `./auth.ts`'s `useMe()`: that hook calls a bare `useQuery()` with no ambient-
 * client fallback (every prior caller — `AuthBoundary`, the status bar, the sidebar —
 * lives inside the shell's real `QueryClientProvider`). P-11 needs the session's
 * `roles`/`permissions` from inside a LEAF PAGE, which `app/test/render.test.tsx`
 * mounts with NO provider at all — calling `auth.ts`'s `useMe()` there throws ("No
 * QueryClient set"). `auth.ts` is out of this task's scope (another lane's file), so
 * this is a safe copy of the same read, sharing `auth.ts`'s own `ME_QUERY_KEY` so the
 * two hooks share ONE cache entry in the real app (already resolved by the time
 * `AuthBoundary` lets a page render) rather than firing a second `/auth/me` request.
 * `app/src/api/employee.ts` (P6-T14) already establishes this exact pattern for
 * `GET /portal/me` — same reasoning, a different endpoint.
 */

export { useApprovalStats } from './workflow'
export type { ApprovalStatsQuery, ApprovalStatsResponse } from './workflow'
export type { MeResponse } from './auth'

export type { CloseBlockersResponse, ClosePoliciesQuery, ClosePolicyRow, UpdateClosePolicyInput } from '@tajwal/contracts'

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  policies: (departmentId: string | undefined) => ['close', 'policies', departmentId ?? null] as const,
  blockers: (periodId: string | null | undefined) => ['close', 'blockers', periodId ?? null] as const,
  /** The prefix every close-policy/close-blocker read shares — a write invalidates
   *  them together. */
  all: () => ['close'] as const,
}

// ── the session (bare-mount-safe `GET /auth/me`, see the header) ─────────────

/**
 * `GET /auth/me` (spec §4) → `MeResponse` — the session's own `roles`/`permissions`,
 * the role CODES `useClosePolicies`/P-11 resolve against `close_policy`'s
 * `proposer_role_id`/`approver_role_id` (via `GET /roles`, `./users.ts`'s `useRoles`)
 * and the `permissions` array the override control's DS-59 gate reads directly. See
 * this module's header for why this is not `./auth.ts`'s own `useMe()`.
 */
export function useSessionMe(): UseQueryResult<MeResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: ME_QUERY_KEY,
      queryFn: () => api.get<MeResponse>('/auth/me'),
      enabled: hasProvider,
    },
    client,
  )
}

// ── close_policy — governance read/write (spec §1.3) ─────────────────────────

/**
 * `GET /close-policies?department_id=` (`closePoliciesQuerySchema`) → `{rows: ClosePolicyRow[], total_row_count}` (INV-9).
 * `department_id` optional — an unfiltered read is the entity's whole set. Mirrors
 * `useApprovalStats`'s own `options.enabled` escape hatch (`./workflow.ts`): a caller
 * that resolves its OWN `departmentId` from another query (P-11 — the selected period's
 * row) passes `{ enabled: !!departmentId }` so this never fires an unfiltered read as
 * its FIRST call while the department is still resolving.
 */
export function useClosePolicies(
  departmentId?: string,
  options?: { enabled?: boolean },
  page: PageParams = OPTION_PAGE,
): UseQueryResult<ClosePoliciesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ department_id: departmentId }, page)
  const result = useQuery<ClosePoliciesResponse, ApiError>(
    {
      queryKey: [...KEYS.policies(departmentId), page.page, page.limit],
      queryFn: () => api.get<ClosePoliciesResponse>(`/close-policies${query}`),
      enabled: hasProvider && (options?.enabled ?? true),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `PUT /close-policies/{id}` (`updateClosePolicySchema`, sensitive) — the proposer/
 * approver roles and the target-day alert window; refused 422 when the two roles match
 * (`close_policy_proposer_ne_approver`, mirrored at the edge).
 */
export function useUpdateClosePolicy(): UseMutationResult<
  ClosePolicyRow,
  ApiError,
  { id: string; body: UpdateClosePolicyInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateClosePolicyInput }) =>
        api.put<ClosePolicyRow>(`/close-policies/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the close-blockers dedicated read (PD-458) ────────────────────────────────

/**
 * `GET /payroll/periods/{id}/close-blockers` (spec §2.6, §4; PD-458) — the SAME list
 * `propose-close`'s own 409 `BlockingItems` carries, read WITHOUT attempting the close
 * first. `payroll.period.read`, not sensitive. Parked (`enabled: false`) while no
 * period is selected.
 */
export function useCloseBlockers(
  periodId: string | null | undefined,
  departmentId?: string,
): UseQueryResult<CloseBlockersResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const periodIsYearMonth = !!periodId && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodId)
  const departmentQuery = periodIsYearMonth && departmentId
    ? `?department_id=${encodeURIComponent(departmentId)}`
    : ''
  return useQuery(
    {
      queryKey: [...KEYS.blockers(periodId), periodIsYearMonth ? departmentId ?? null : null],
      queryFn: () => api.get<CloseBlockersResponse>(`/payroll/periods/${periodId}/close-blockers${departmentQuery}`),
      enabled: hasProvider && !!periodId,
    },
    client,
  )
}

// ── the override-blocker write (PD-460, sensitive) ────────────────────────────

/** `POST /payroll/periods/{id}/override-blocker`'s body — the controller's own local
 *  `overrideBlockerSchema` (`payroll-period.controller.ts:57-71`): `queue_item_id`
 *  required, `reason_code_id` OR `note` required (BR-16), mirrored here rather than
 *  imported (not in `@tajwal/contracts` — api/** is out of this task's scope). */
export type OverrideBlockerInput = {
  queue_item_id: string
  reason_code_id: string | null
  note: string | null
}

/** `close/periods.service.ts`'s own `OverrideBlockerResponse` (`:312-315`), mirrored. */
export type OverrideBlockerResponse = {
  period_id: string
  queue_item_id: string
  override_id: string
}

/**
 * `POST /payroll/periods/{id}/override-blocker` (PD-460, sensitive —
 * `payroll.period.override_blocker`) — waves ONE blocker through with a reason; the
 * matrix and the blockers read both stay served (never computed locally), so a
 * successful override invalidates this module's own cache AND the period matrix
 * (`./payroll.ts`'s `PAYROLL_QUERY_ROOT` — its `blocking[]` count changes too).
 */
export function useOverrideBlocker(
  periodId: string | null | undefined,
): UseMutationResult<OverrideBlockerResponse, ApiError, OverrideBlockerInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: OverrideBlockerInput) =>
        api.post<OverrideBlockerResponse>(`/payroll/periods/${periodId}/override-blocker`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: PAYROLL_QUERY_ROOT })
      },
    },
    client,
  )
}
