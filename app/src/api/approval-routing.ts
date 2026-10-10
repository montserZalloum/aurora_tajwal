import { keepPreviousData, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import {
  actResponseSchema,
  actSchema,
  approvalDayPathQuerySchema,
  approvalDayPathResponseSchema,
  approvalChainPreviewResponseSchema,
  approvalChainPreviewSchema,
  attendanceCorrectionReasonsResponseSchema,
  approvalChainWithStationsSchema,
  approvalChainEditorOptionsSchema,
  approvalChainsResponseSchema,
  approvalInboxFilterOptionsSchema,
  approvalInboxQuerySchema,
  approvalInboxResponseSchema,
  batchResponseSchema,
  batchSchema,
  approvalChainTreeQuerySchema,
  approvalChainTreeResponseSchema,
  chainCoverageQuerySchema,
  chainCoverageResponseSchema,
  clientDepartmentsQuerySchema,
  clientDepartmentsResponseSchema,
  clientSheetDailyQuerySchema,
  clientSheetMonthlyQuerySchema,
  clientSheetResponseSchema,
  chainsQuerySchema,
  createApprovalChainSchema,
  dailySheetApprovalResponseSchema,
  endApprovalChainSchema,
  dailySheetRowSchema,
  dailySheetReadinessQuerySchema,
  dailySheetReadinessResponseSchema,
  historyQuerySchema,
  historyResponseSchema,
  rejectResponseSchema,
  rejectSchema,
  unsignedSheetDaysQuerySchema,
  unsignedSheetDaysResponseSchema,
  listDailySheetsQuerySchema,
  listDailySheetsResponseSchema,
  signSheetSchema,
  updateApprovalChainSchema,
  workflowReasonCodesResponseSchema,
  type ActInput,
  type ActResponse,
  type ApprovalDayPathResponse,
  type ApprovalChainPreviewInput,
  type ApprovalChainPreviewResponse,
  type AttendanceCorrectionReasonsResponse,
  type ApprovalChainEditorOptions,
  type ApprovalChainWithStations,
  type ApprovalChainsResponse,
  type ApprovalInboxFilterOptions,
  type ApprovalInboxQuery,
  type ApprovalInboxResponse,
  type BatchInput,
  type BatchResponse,
  type ApprovalChainTreeResponse,
  type ChainCoverageResponse,
  type CreateApprovalChainInput,
  type DailySheetApprovalResponse,
  type DailySheetReadinessResponse,
  type DailySheetRow,
  type EndApprovalChainInput,
  type HistoryResponse,
  type ListDailySheetsResponse,
  type RejectInput,
  type RejectResponse,
  type SignSheetInput,
  type UnsignedSheetDaysResponse,
  type UpdateApprovalChainInput,
  type WorkflowReasonCodesResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { useAmbientClient } from './query-plumbing'

const keys = {
  all: ['approval-routing'] as const,
  inbox: (query: ApprovalInboxQuery) => ['approval-routing', 'inbox', query] as const,
  inboxOptions: ['approval-routing', 'inbox-options'] as const,
  sheet: (id: string | undefined) => ['approval-routing', 'sheet', id ?? null] as const,
  history: (id: string | undefined, page: number, limit: number) => ['approval-routing', 'history', id ?? null, page, limit] as const,
  chains: (clientId: string | undefined, page: number, limit: number) => ['approval-routing', 'chains', clientId ?? null, page, limit] as const,
  editorOptions: ['approval-routing', 'editor-options'] as const,
  coverage: ['approval-routing', 'coverage'] as const,
  tree: (clientId: string | undefined, date: string | undefined) => ['approval-routing', 'chain-tree', clientId ?? null, date ?? null] as const,
  reasons: ['approval-routing', 'reasons'] as const,
  unsignedDays: (departmentId: string | undefined, throughDate: string | undefined) => ['approval-routing', 'unsigned-days', departmentId ?? null, throughDate ?? null] as const,
  readiness: (departmentId: string | undefined, date: string) => ['approval-routing', 'daily-sheet-readiness', departmentId ?? null, date] as const,
  correctionReasons: ['approval-routing', 'correction-reasons'] as const,
}

function searchParams(value: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, entry] of Object.entries(value)) if (entry !== undefined) params.set(key, String(entry))
  return params.toString()
}

export function useApprovalInbox(query: ApprovalInboxQuery, enabled: boolean): UseQueryResult<ApprovalInboxResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const parsed = approvalInboxQuerySchema.parse(query)
  return useQuery({
    queryKey: keys.inbox(parsed),
    queryFn: async () => approvalInboxResponseSchema.parse(await api.get<unknown>(`/approvals/inbox?${searchParams(parsed)}`)),
    enabled: hasProvider && enabled,
    placeholderData: keepPreviousData,
  }, client)
}

export function useApprovalInboxFilterOptions(enabled: boolean): UseQueryResult<ApprovalInboxFilterOptions, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery({
    queryKey: keys.inboxOptions,
    queryFn: async () => approvalInboxFilterOptionsSchema.parse(await api.get<unknown>('/approvals/inbox/filter-options')),
    enabled: hasProvider && enabled,
    staleTime: 60_000,
  }, client)
}

export function useDailySheetApproval(id: string | undefined, enabled = true): UseQueryResult<DailySheetApprovalResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery({
    queryKey: keys.sheet(id),
    queryFn: async () => dailySheetApprovalResponseSchema.parse(await api.get<unknown>(`/daily-sheets/${id}/approval`)),
    enabled: hasProvider && enabled && !!id,
  }, client)
}

export function useApprovalDayPath(departmentId: string | undefined, date: string | undefined, enabled: boolean): UseQueryResult<ApprovalDayPathResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = departmentId && date ? approvalDayPathQuerySchema.parse({ department_id: departmentId, date }) : null
  return useQuery({
    queryKey: ['approval-routing', 'day-path', query?.department_id ?? null, query?.date ?? null],
    queryFn: async () => approvalDayPathResponseSchema.parse(await api.get<unknown>(`/approvals/day-path?department_id=${encodeURIComponent(query!.department_id)}&date=${encodeURIComponent(query!.date)}`)),
    enabled: hasProvider && enabled && query !== null,
  }, client)
}

export function useApprovalDailySheets(
  departmentId: string | undefined,
  siteId: string | undefined,
  date: string,
): UseQueryResult<ListDailySheetsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = departmentId
    ? listDailySheetsQuerySchema.parse({ department: departmentId, site: siteId, date, page: 1, limit: 50 })
    : null
  return useQuery({
    queryKey: ['approval-routing', 'daily-sheets', departmentId ?? null, siteId ?? null, date],
    queryFn: async () => listDailySheetsResponseSchema.parse(await api.get<unknown>(`/daily-sheets?${searchParams(query ?? {})}`)),
    enabled: hasProvider && query !== null,
  }, client)
}

export function useDailySheetReadiness(
  departmentId: string | undefined,
  date: string,
  enabled: boolean,
): UseQueryResult<DailySheetReadinessResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = departmentId ? dailySheetReadinessQuerySchema.parse({ department_id: departmentId, date }) : null
  return useQuery({
    queryKey: keys.readiness(departmentId, date),
    queryFn: async () => dailySheetReadinessResponseSchema.parse(
      await api.get<unknown>(`/daily-sheets/readiness?${searchParams(query!)}`),
    ),
    enabled: hasProvider && enabled && query !== null,
    staleTime: 0,
    refetchOnWindowFocus: true,
  }, client)
}

export function useApprovalHistory(id: string | undefined, page = 1, limit = 100, enabled = true): UseQueryResult<HistoryResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = historyQuerySchema.parse({ page, limit })
  return useQuery({
    queryKey: keys.history(id, query.page, query.limit),
    queryFn: async () => historyResponseSchema.parse(await api.get<unknown>(`/approvals/daily_sheet/${id}/history?${searchParams(query)}`)),
    enabled: hasProvider && enabled && !!id,
  }, client)
}

export function useApprovalChains(clientId: string | undefined, page = 1, limit = 50): UseQueryResult<ApprovalChainsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  // A client's chains at all three levels (PD-720 §5): the client, its sites and its departments.
  const query = chainsQuerySchema.parse({ page, limit, client_id: clientId })
  return useQuery({
    queryKey: keys.chains(clientId, page, limit),
    queryFn: async () => approvalChainsResponseSchema.parse(await api.get<unknown>(`/approval-chains?${searchParams(query)}`)),
    enabled: hasProvider && !!clientId,
    placeholderData: keepPreviousData,
  }, client)
}

export function useApprovalChainEditorOptions(enabled: boolean): UseQueryResult<ApprovalChainEditorOptions, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery({
    queryKey: keys.editorOptions,
    queryFn: async () => approvalChainEditorOptionsSchema.parse(await api.get<unknown>('/approval-chains/editor-options')),
    enabled: hasProvider && enabled,
    staleTime: 60_000,
  }, client)
}

export function useApprovalChainPreview(
  input: ApprovalChainPreviewInput | null,
  enabled: boolean,
): UseQueryResult<ApprovalChainPreviewResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const parsed = input ? approvalChainPreviewSchema.parse(input) : null
  return useQuery({
    queryKey: ['approval-routing', 'chain-preview', parsed],
    queryFn: async () => approvalChainPreviewResponseSchema.parse(await api.post<unknown>('/approval-chains/preview', parsed)),
    enabled: hasProvider && enabled && parsed !== null,
  }, client)
}

export function useChainCoverage(enabled: boolean): UseQueryResult<ChainCoverageResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = chainCoverageQuerySchema.parse({ ending_within_days: 365 })
  return useQuery({
    queryKey: keys.coverage,
    queryFn: async () => chainCoverageResponseSchema.parse(await api.get<unknown>(`/approval-chains/coverage?${searchParams(query)}`)),
    enabled: hasProvider && enabled,
  }, client)
}

/** One client's inheritance tree on a day (PD-720 §5). The day defaults to today on the server. */
export function useApprovalChainTree(clientId: string | undefined, date: string | undefined): UseQueryResult<ApprovalChainTreeResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = clientId === undefined ? null : approvalChainTreeQuerySchema.parse({ client_id: clientId, date })
  return useQuery({
    queryKey: keys.tree(clientId, date),
    queryFn: async () => approvalChainTreeResponseSchema.parse(await api.get<unknown>(`/approval-chains/tree?${searchParams(query ?? {})}`)),
    enabled: hasProvider && query !== null,
  }, client)
}

export function useWorkflowReasonCodes(kind: 'internal' | 'client', enabled: boolean): UseQueryResult<WorkflowReasonCodesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery({
    queryKey: [...keys.reasons, kind],
    queryFn: async () => workflowReasonCodesResponseSchema.parse(await api.get<unknown>(kind === 'client' ? '/portal/client/workflow-reasons' : '/approvals/workflow-reasons')),
    enabled: hasProvider && enabled,
    staleTime: 60_000,
  }, client)
}

export function useAttendanceCorrectionReasons(enabled: boolean): UseQueryResult<AttendanceCorrectionReasonsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery({
    queryKey: keys.correctionReasons,
    queryFn: async () => attendanceCorrectionReasonsResponseSchema.parse(await api.get<unknown>('/attendance/correction-reasons')),
    enabled: hasProvider && enabled,
    staleTime: 60_000,
  }, client)
}

export function useClientApprovalDepartments(enabled: boolean) {
  const { client, hasProvider } = useAmbientClient()
  const query = clientDepartmentsQuerySchema.parse({ page: 1, limit: 500 })
  return useQuery({
    queryKey: ['approval-routing', 'client-departments', query.page, query.limit],
    queryFn: async () => clientDepartmentsResponseSchema.parse(await api.get<unknown>(`/portal/client/departments?${searchParams(query)}`)),
    enabled: hasProvider && enabled,
    staleTime: 60_000,
  }, client)
}

export function useClientApprovalSheet(kind: 'daily' | 'monthly', departmentId: string | undefined, dateOrPeriod: string | undefined) {
  const { client, hasProvider } = useAmbientClient()
  const parsed = departmentId && dateOrPeriod
    ? kind === 'daily'
      ? { path: 'daily' as const, query: clientSheetDailyQuerySchema.parse({ department_id: departmentId, date: dateOrPeriod }) }
      : { path: 'monthly' as const, query: clientSheetMonthlyQuerySchema.parse({ department_id: departmentId, period: dateOrPeriod }) }
    : null
  return useQuery({
    queryKey: ['approval-routing', 'client-sheet', kind, departmentId ?? null, dateOrPeriod ?? null],
    queryFn: async () => clientSheetResponseSchema.parse(await api.get<unknown>(
      `${parsed!.path === 'daily' ? '/portal/client/sheets/daily' : '/portal/client/sheets/monthly'}?${searchParams(parsed!.query)}`,
    )),
    enabled: hasProvider && parsed !== null,
  }, client)
}

export function useUnsignedSheetDays(departmentId: string | undefined, throughDate: string | undefined, enabled: boolean): UseQueryResult<UnsignedSheetDaysResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = departmentId && throughDate
    ? unsignedSheetDaysQuerySchema.parse({ department_id: departmentId, through_date: throughDate })
    : null
  return useQuery({
    queryKey: keys.unsignedDays(departmentId, throughDate),
    queryFn: async () => unsignedSheetDaysResponseSchema.parse(await api.get<unknown>(`/daily-sheets/unsigned-days?${searchParams(query ?? {})}`)),
    enabled: hasProvider && enabled && query !== null,
  }, client)
}

export function useRouteSignSheet(): UseMutationResult<DailySheetRow, ApiError, { id: string; body: SignSheetInput }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ id, body }) => {
      const parsed = signSheetSchema.parse(body)
      return dailySheetRowSchema.parse(await api.post<unknown>(`/daily-sheets/${id}/sign`, parsed))
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}

export function useApprovalAct(): UseMutationResult<ActResponse, ApiError, { stationId: string; body: ActInput }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ stationId, body }) => {
      const parsed = actSchema.parse(body)
      return actResponseSchema.parse(await api.post<unknown>(`/approvals/${stationId}/act`, parsed))
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}

export function useApprovalReject(): UseMutationResult<RejectResponse, ApiError, { sheetId: string; body: RejectInput }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ sheetId, body }) => {
      const parsed = rejectSchema.parse(body)
      return rejectResponseSchema.parse(await api.post<unknown>(`/approvals/daily_sheet/${sheetId}/reject`, parsed))
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}

export function useApprovalBatch(): UseMutationResult<BatchResponse, ApiError, { stationId: string; body: BatchInput }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ stationId, body }) => {
      const parsed = batchSchema.parse(body)
      return batchResponseSchema.parse(await api.post<unknown>(`/approvals/${stationId}/batch`, parsed))
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}

export function useCreateApprovalChain(): UseMutationResult<ApprovalChainWithStations, ApiError, CreateApprovalChainInput> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async (body) => {
      const parsed = createApprovalChainSchema.parse(body)
      return approvalChainWithStationsSchema.parse(await api.post<unknown>('/approval-chains', parsed))
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['approval-routing', 'chains'] }) },
  }, client)
}

export function useForkApprovalChain(): UseMutationResult<ApprovalChainWithStations, ApiError, { id: string; body: UpdateApprovalChainInput }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ id, body }) => {
      const parsed = updateApprovalChainSchema.parse(body)
      return approvalChainWithStationsSchema.parse(await api.put<unknown>(`/approval-chains/${id}`, parsed))
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}

/** Ends a site or department chain from a date (PD-720 §3): the scope falls back from `valid_to`. */
export function useEndApprovalChain(): UseMutationResult<ApprovalChainWithStations, ApiError, { id: string; body: EndApprovalChainInput }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ id, body }) => {
      const parsed = endApprovalChainSchema.parse(body)
      return approvalChainWithStationsSchema.parse(await api.post<unknown>(`/approval-chains/${id}/end`, parsed))
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}

/** Removes a site or department chain no approval has used (PD-720 §3). The server refuses a used one with `chain_in_use`. */
export function useRemoveApprovalChain(): UseMutationResult<void, ApiError, { id: string }> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: async ({ id }) => { await api.delete<unknown>(`/approval-chains/${id}`) },
    onSuccess: () => { void client.invalidateQueries({ queryKey: keys.all }) },
  }, client)
}
