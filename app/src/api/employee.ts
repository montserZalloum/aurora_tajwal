import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AdvanceRow,
  AssembledPayslipResponse,
  LeaveRequestRow,
  MeResponse,
  MyAdvancesResponse,
  MyAttendanceResponse,
  MyLeaveBalancesResponse,
  SubmitAdvanceRequestInput,
  SubmitLeaveRequestInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * P6-T14 — the employee-portal half of the phase-6 workflow surface (spec §2.10,
 * §5; S-1; PD-463; `employee-portal.controller.ts`).
 *
 * Named `employee.ts`, not spec §5's own `portal.ts`: `./portal.ts` (C-1/C-2's
 * client-sheet reads) and `./delegations.ts` land concurrently from P6-T13 — one
 * module boundary, split across two files so the two lanes never write the same
 * one (P6-T14 brief, "Change" / "Leave untouched").
 *
 * Every route here is `/portal/me/*`, scoped server-side to the session's own
 * `person_id` (PD-463: `employee_self_service` reads its own record only) — no
 * id parameter travels on any of these calls, by construction.
 *
 * Same shape as `./workflow.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * `useMyPayslip` answers phase 5's ASSEMBLED السلب (`AssembledPayslipResponse`,
 * `payroll.ts`'s own shape) — `person_level_lines` carries both SS shares
 * (`ss_employee`, `ss_employer_display`); the per-line resolution trace is
 * `usePayslipTrace(id)` in `./payroll.ts` (`GET /payslips/{id}/trace`), reused
 * unchanged rather than duplicated here, exactly as P-4 (`P04Payslip.tsx`) reads it.
 */

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  AdvanceRow,
  AssembledPayslipResponse,
  LeaveBalanceRow,
  LeaveRequestRow,
  MeResponse,
  MyAdvancesResponse,
  MyAttendanceResponse,
  MyLeaveBalancesResponse,
  SubmitAdvanceRequestInput,
  SubmitLeaveRequestInput,
} from '@tajwal/contracts'

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  me: () => ['employee', 'me'] as const,
  attendance: (period: string | null | undefined) => ['employee', 'attendance', period ?? null] as const,
  payslip: (period: string | null | undefined) => ['employee', 'payslip', period ?? null] as const,
  advances: (page: PageParams) => ['employee', 'advances', page.page, page.limit] as const,
  leaveBalances: (page: PageParams) => ['employee', 'leave-balances', page.page, page.limit] as const,
  /** The prefix every read in this module shares — a write invalidates them together. */
  all: () => ['employee'] as const,
}

// ── the reads ────────────────────────────────────────────────────────────

/** `GET /portal/me` → the session's own identity summary (spec §2.10, §4). */
export function useMe(): UseQueryResult<MeResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.me(),
      queryFn: () => api.get<MeResponse>('/portal/me'),
      enabled: hasProvider,
    },
    client,
  )
}

/** `GET /portal/me/attendance?period=` — the caller's own T-1 rows, read-only. */
export function useMyAttendance(
  period: string | null | undefined,
): UseQueryResult<MyAttendanceResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (period) search.set('period', period)
  return useQuery(
    {
      queryKey: KEYS.attendance(period),
      queryFn: () => api.get<MyAttendanceResponse>(`/portal/me/attendance?${search.toString()}`),
      enabled: hasProvider && !!period,
    },
    client,
  )
}

/** `GET /portal/me/payslip?period=` — phase 5's ASSEMBLED السلب: both SS shares
 *  (`ss_employee`, `ss_employer_display`) inside `person_level_lines` (spec §2.10). */
export function useMyPayslip(
  period: string | null | undefined,
): UseQueryResult<AssembledPayslipResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (period) search.set('period', period)
  return useQuery(
    {
      queryKey: KEYS.payslip(period),
      queryFn: () => api.get<AssembledPayslipResponse>(`/portal/me/payslip?${search.toString()}`),
      enabled: hasProvider && !!period,
    },
    client,
  )
}

/** `GET /portal/me/advances` — the caller's own advance rows (`advanceRowSchema`, unchanged). */
export function useMyAdvances(page: PageParams = OPTION_PAGE): UseQueryResult<MyAdvancesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<MyAdvancesResponse, ApiError>(
    {
      queryKey: KEYS.advances(page),
      queryFn: () => api.get<MyAdvancesResponse>(`/portal/me/advances${qs({}, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /portal/me/leave-balances` — the caller's own balance rows
 *  (`leaveBalanceRowSchema`, unchanged; one row per `leave_type_id`). */
export function useMyLeaveBalances(page: PageParams = OPTION_PAGE): UseQueryResult<MyLeaveBalancesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<MyLeaveBalancesResponse, ApiError>(
    {
      queryKey: KEYS.leaveBalances(page),
      queryFn: () => api.get<MyLeaveBalancesResponse>(`/portal/me/leave-balances${qs({}, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the writes ───────────────────────────────────────────────────────────

/**
 * `POST /portal/me/leave-requests` (`submitLeaveRequestSchema` — `createLeaveRequestSchema`
 * MINUS `person_id`; the server sets it from the session) → the created
 * `LeaveRequestRow`, `status: 'requested'` (the pending state S-1 shows after a 201).
 */
export function useSubmitLeaveRequest(): UseMutationResult<
  LeaveRequestRow,
  ApiError,
  SubmitLeaveRequestInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: SubmitLeaveRequestInput) =>
        api.post<LeaveRequestRow>('/portal/me/leave-requests', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /portal/me/advance-requests` (`submitAdvanceRequestSchema` —
 * `createAdvanceSchema` MINUS `person_id`) → the created `AdvanceRow`,
 * `status: 'requested'`.
 */
export function useSubmitAdvanceRequest(): UseMutationResult<
  AdvanceRow,
  ApiError,
  SubmitAdvanceRequestInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: SubmitAdvanceRequestInput) =>
        api.post<AdvanceRow>('/portal/me/advance-requests', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
