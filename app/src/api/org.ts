import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ClientRow,
  ClientStatus,
  ClonePriceListInput,
  CloseDepartmentInput,
  CommercialContractRow,
  CommercialContractSuccessorInput,
  CreateClientInput,
  CreateCommercialContractInput,
  CreateDepartmentInput,
  CreatePriceListInput,
  CreateSiteInput,
  DepartmentListTotals,
  CreateWorkPackageInput,
  DepartmentRow,
  GradeRow,
  JobTitleRow,
  PriceListItemDiffRow,
  PriceListItemInput,
  PriceListItemRow,
  PriceListItemListTotals,
  PriceListRow,
  SiteRow,
  UpdateClientInput,
  UpdateCommercialContractInput,
  UpdateDepartmentInput,
  UpdatePriceListInput,
  UpdateWorkPackageInput,
  WorkPackageRow,
  WorkPackageListTotals,
  WorkPackageStatus,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, combineRowsById, qs, truncatedOf, useAmbientClient, useFanOut, keepPreviousWithin } from './query-plumbing'
import type { ListResponse, PageParams } from './query-plumbing'

/**
 * Hooks over `kernel/org` — clients, commercial contracts, sites, dated departments,
 * work packages and price lists (spec §4 and §5; A-1 · A-2 · A-3 · A-4).
 *
 * Same shape as `./rules.ts`, the reference module. Four things this module exists to
 * hold down, repeated once here rather than at every call site:
 *
 *   **Money and coordinates stay STRINGS.** `budget` and `unit_rate` are NUMERIC(18,4)
 *   and `geo_lat`/`geo_lng` are NUMERIC(9,6); the API sends "185000.0000", never a JS
 *   number, and nothing in this file or a caller runs `Number()` / `parseFloat()` over
 *   one (INV-5, CONVENTIONS §6). The two decimal helpers at the bottom exist so a screen
 *   that has to ADD or COMPARE those figures — A-3's budget KPI, A-4's premium-inversion
 *   check — can do it without ever parsing one into a float.
 *
 *   **A commercial contract that has started is amended by a SUCCESSOR ROW.** An in-place
 *   `PUT` is legal only while `valid_from` is still in the future; after that the server
 *   answers 409 `DatedRowStarted` and `useCreateContractSuccessor` is the only way through
 *   (migration 0101, A-1's version timeline).
 *
 *   **A department is closed, never deleted** (INV-10). `useCloseDepartment` posts
 *   `{closed_on, reason}` — the reason is REQUIRED on the input type because §5.8 makes
 *   the close sensitive, and a hook that defaulted it to an empty string would be the
 *   untraceable adjustment BR-16 exists to stop.
 *
 *   **No bulk price change without a preview** (CONVENTIONS §4). `useReplacePriceListItems`
 *   takes the mode as an argument and puts it on the QUERY STRING, exactly as
 *   `PriceListController.replaceItems` reads it — the body is the bare matrix in both
 *   modes, so the same payload is posted twice and the two calls differ in nothing but
 *   the flag.
 *
 * Every hook survives being called with NO `<QueryClientProvider>` above it:
 * `app/test/render.test.tsx` mounts all 81 screens bare, and TanStack Query v5 throws at
 * render without a client. See `./query-plumbing.ts`.
 */

// ── shapes (CONVENTIONS §4 envelope; rows are the contracts' own row types) ───

export type { ListResponse }

export type {
  ClientRow,
  CommercialContractRow,
  DepartmentRow,
  GradeRow,
  JobTitleRow,
  PriceListItemDiffRow,
  PriceListItemRow,
  PriceListRow,
  SiteRow,
  WorkPackageRow,
}

/**
 * `POST /commercial-contracts/{id}/successor` answers with the PAIR the repository
 * writes in one transaction: the predecessor closed at `effective_from` and the
 * successor opened on it. The pair is the point — a response carrying only the new row
 * would leave the caller asserting the absence of an overlap rather than the presence
 * of a chain.
 */
export type ContractSuccession = {
  predecessor: CommercialContractRow
  successor: CommercialContractRow
}

/**
 * The wire shape of `PUT /price-lists/{id}/items` in BOTH modes
 * (`PriceListItemsDiffResponse`, `price-list.controller.ts`). The three named arrays sit
 * beside the flat `rows` deliberately: those counts are the sentence A-4's modal leads
 * with, and `totals.unchanged` is stated rather than left to be inferred from a
 * subtraction the client would have to compute itself.
 */
export type PriceListItemsDiff = {
  price_list_id: string
  mode: 'preview' | 'apply'
  rows: PriceListItemDiffRow[]
  added: PriceListItemDiffRow[]
  changed: PriceListItemDiffRow[]
  removed: PriceListItemDiffRow[]
  total_row_count: number
  totals: { added: number; changed: number; removed: number; unchanged: number }
}

export type ClientListParams = { page?: number; limit?: number; status?: ClientStatus | ''; q?: string; includeArchived?: boolean }
export type WorkPackageListParams = {
  page?: number
  limit?: number
  client?: string
  contract?: string
  status?: WorkPackageStatus | ''
  q?: string
}
export type DepartmentListParams = {
  page?: number
  limit?: number
  asOf?: string
  includeClosed?: boolean
}
export type SiteListParams = { page?: number; limit?: number; client?: string }
export type PriceListListParams = { page?: number; limit?: number }
export type PriceListItemListParams = { page?: number; limit?: number }

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  clients: (params?: ClientListParams) => ['org', 'clients', 'list', params ?? {}] as const,
  clientsAll: () => ['org', 'clients'] as const,
  contracts: (clientId: string | undefined, asOf?: string, params?: { page?: number; limit?: number }) =>
    ['org', 'clients', clientId, 'commercial-contracts', asOf ?? null, params ?? {}] as const,
  contractsOf: (clientId: string | undefined) => ['org', 'clients', clientId, 'commercial-contracts'] as const,
  allContracts: () => ['org', 'commercial-contracts'] as const,
  allContractsList: (params: { client?: string; as_of?: string } & PageParams) =>
    ['org', 'commercial-contracts', 'list', params] as const,
  sites: (params: SiteListParams) => ['org', 'sites', 'list', params] as const,
  sitesAll: () => ['org', 'sites'] as const,
  departments: (siteId: string | undefined, params: DepartmentListParams) =>
    ['org', 'sites', siteId, 'departments', params] as const,
  departmentsOf: (siteId: string | undefined) => ['org', 'sites', siteId, 'departments'] as const,
  allDepartments: (params: DepartmentListParams) => ['org', 'departments', 'list', params] as const,
  workPackages: (params?: WorkPackageListParams) => ['org', 'work-packages', 'list', params ?? {}] as const,
  workPackagesAll: () => ['org', 'work-packages'] as const,
  priceLists: (contractId: string | undefined, params?: PriceListListParams) =>
    ['org', 'price-lists', 'list', contractId, params ?? {}] as const,
  priceListsAll: () => ['org', 'price-lists'] as const,
  priceListItems: (listId: string | undefined, params?: PriceListItemListParams) =>
    ['org', 'price-lists', listId, 'items', params ?? {}] as const,
  grades: (titleId: string | undefined, includeArchived = false) => ['org', 'job-titles', titleId, 'grades', includeArchived] as const,
}

/**
 * The prefix every sites query shares (`KEYS.sitesAll()`). Exported so a write in
 * another module that moves `site.profile_id` — applying a profile
 * (`POST /site-profiles/{id}/apply`) — can invalidate the sites list without
 * re-spelling a key that has one owner.
 */
export const SITES_QUERY_KEY = KEYS.sitesAll()

// ── clients (A-1) ────────────────────────────────────────────────────────────

/**
 * `GET /clients?status=&q=&include_archived=` — the server owns the filter. `q` matches
 * the code and both names and `status` is the API enum, never the Arabic label: a screen
 * that puts «قيد التجديد» on the query string asks for a status no CHECK constraint
 * allows, and the empty answer looks like a fact about the business rather than a
 * mistranslation. Archived clients are EXCLUDED unless `includeArchived` is set — the
 * default list is what a picker may still offer; A-1's «إظهار المؤرشفة» is the opt-in.
 */
export function useClients(
  params?: ClientListParams,
): UseQueryResult<ListResponse<ClientRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = {
    page: paged ? params?.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params?.limit ?? 50 : OPTION_PAGE.limit,
    status: params?.status,
    q: params?.q,
    includeArchived: params?.includeArchived,
  }
  const query = qs({ status: request.status, q: request.q, include_archived: request.includeArchived }, request)
  const result = useQuery(
    {
      queryKey: KEYS.clients(request),
      queryFn: () => api.get<ListResponse<ClientRow>>(`/clients${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<ClientRow>,
    ApiError
  > & { truncated: boolean }
}

/**
 * `GET /clients/{id}/commercial-contracts` — the WHOLE chain of every contract series the client
 * has, ordered by series and date. `asOf` is deliberately optional and left unset by
 * A-1: a timeline built from an as-of query is a timeline with one entry in it.
 */
export function useCommercialContracts(
  clientId: string | undefined,
  asOf?: string,
  params?: { page?: number; limit?: number },
): UseQueryResult<ListResponse<CommercialContractRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = paged
    ? { page: params?.page ?? 1, limit: params?.limit ?? 50 }
    : OPTION_PAGE
  const query = qs({ as_of: asOf }, request)
  const result = useQuery(
    {
      queryKey: KEYS.contracts(clientId, asOf, request),
      queryFn: () =>
        api.get<ListResponse<CommercialContractRow>>(`/clients/${clientId}/commercial-contracts${query}`),
      enabled: hasProvider && !!clientId,
      ...keepPreviousWithin(clientId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<CommercialContractRow>,
    ApiError
  > & { truncated: boolean }
}

/** `GET /commercial-contracts` — the cross-client picker read (R-31). */
export function useAllCommercialContracts(
  params: { client?: string; as_of?: string } & PageParams,
): UseQueryResult<ListResponse<CommercialContractRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ client: params.client, as_of: params.as_of }, params)
  const result = useQuery(
    {
      queryKey: KEYS.allContractsList(params),
      queryFn: () => api.get<ListResponse<CommercialContractRow>>(`/commercial-contracts${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<CommercialContractRow>,
    ApiError
  > & { truncated: boolean }
}

/**
 * The same read for SEVERAL clients at once (A-3): a work package row carries
 * `commercial_contract_id` and nothing else about the contract, and the optional label a
 * billing clerk matches against the client's paperwork lives on the contract. The root
 * `GET /commercial-contracts` serves cross-client billing pickers; this A-3 fan-out keeps
 * each work-package row's chain scoped to its client and makes one request per client.
 */
export function useCommercialContractsOfClients(clientIds: string[]): {
  byId: Map<string, CommercialContractRow>
  isPending: boolean
  truncated: boolean
} {
  return useFanOut(clientIds, {
    key: (clientId) => KEYS.contracts(clientId),
    fetch: (clientId, page) =>
      api.get<ListResponse<CommercialContractRow>>(`/clients/${clientId}/commercial-contracts${qs({}, page)}`),
    combine: combineRowsById,
  })
}

/**
 * `GET /sites/{id}/departments` for EVERY site in `siteIds`, merged by id — the P-1
 * matrix with the site filter on «all» hangs rows of every site off the catalogue, and
 * a single-site read named only the first site's departments (P5-FIX-11). One request
 * per site, the same `KEYS.departments` cache the single-site hook fills.
 */
export function useDepartmentsOfSites(siteIds: string[]): {
  byId: Map<string, DepartmentRow>
  isPending: boolean
  truncated: boolean
} {
  return useFanOut(siteIds, {
    key: (siteId) => KEYS.departments(siteId, {}),
    fetch: (siteId, page) => api.get<ListResponse<DepartmentRow>>(`/sites/${siteId}/departments${qs({}, page)}`),
    combine: combineRowsById,
  })
}

/** `POST /clients` — the list is the source of truth, so it is re-read, never spliced. */
export function useCreateClient(): UseMutationResult<ClientRow, ApiError, CreateClientInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateClientInput) => api.post<ClientRow>('/clients', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.clientsAll() })
      },
    },
    client,
  )
}

/** `PUT /clients/{id}` — a FULL replacement (`updateClientSchema` IS the create shape). */
export function useUpdateClient(): UseMutationResult<
  ClientRow,
  ApiError,
  { id: string; body: UpdateClientInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateClientInput }) =>
        api.put<ClientRow>(`/clients/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.clientsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /clients/{id}/archive` and `/unarchive` — INV-10 cuts both ways: nothing in this
 * system is deleted. `archived_at` is set and the row stays, because every contract,
 * site, invoice and audit event that ever pointed at this client must keep resolving;
 * and a kept row can be brought back. No mandatory reason: §5.8 does not list client
 * archival, and `ClientController.archive` says so in a comment.
 */
function useClientLifecycle(
  post: (clientId: string) => Promise<ClientRow>,
): UseMutationResult<ClientRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: post,
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.clientsAll() })
      },
    },
    client,
  )
}

// Each path is written out in full (no `${verb}` segment) so `wired-routes-exist.spec.ts`
// can read the two routes off this file and check the router serves both.
export function useArchiveClient(): UseMutationResult<ClientRow, ApiError, string> {
  return useClientLifecycle((clientId) => api.post<ClientRow>(`/clients/${clientId}/archive`))
}

export function useUnarchiveClient(): UseMutationResult<ClientRow, ApiError, string> {
  return useClientLifecycle((clientId) => api.post<ClientRow>(`/clients/${clientId}/unarchive`))
}

// ── commercial contracts (A-1) ───────────────────────────────────────────────

export function useCreateCommercialContract(): UseMutationResult<
  CommercialContractRow,
  ApiError,
  CreateCommercialContractInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateCommercialContractInput) =>
        api.post<CommercialContractRow>('/commercial-contracts', body),
      onSuccess: (row) => {
        void client.invalidateQueries({ queryKey: KEYS.contractsOf(row.client_id) })
        void client.invalidateQueries({ queryKey: KEYS.allContracts() })
      },
    },
    client,
  )
}

/**
 * `PUT /commercial-contracts/{id}` — legal ONLY while `valid_from` is in the future. The
 * body is the whole row (`updateCommercialContractSchema` IS the create schema): every
 * field carries a `.default()`, so a body that simply does not mention `status` writes
 * `active` over a contract that is `renewing`. A started row comes back 409
 * `DatedRowStarted`; the caller renders that inline on the dates.
 */
export function useUpdateCommercialContract(): UseMutationResult<
  CommercialContractRow,
  ApiError,
  { id: string; clientId: string; body: UpdateCommercialContractInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; clientId: string; body: UpdateCommercialContractInput }) =>
        api.put<CommercialContractRow>(`/commercial-contracts/${id}`, body),
      onSuccess: (_row, { clientId }) => {
        void client.invalidateQueries({ queryKey: KEYS.contractsOf(clientId) })
        void client.invalidateQueries({ queryKey: KEYS.allContracts() })
      },
    },
    client,
  )
}

/**
 * `POST /commercial-contracts/{id}/successor` — the changed fields plus `effective_from`,
 * which closes the predecessor and opens the successor in one transaction. `client_id`
 * is absent from the payload by design: a successor inherits its contract series, while
 * the optional contract number remains an editable label.
 */
export function useCreateContractSuccessor(): UseMutationResult<
  ContractSuccession,
  ApiError,
  { id: string; clientId: string; body: CommercialContractSuccessorInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; clientId: string; body: CommercialContractSuccessorInput }) =>
        api.post<ContractSuccession>(`/commercial-contracts/${id}/successor`, body),
      onSuccess: (_pair, { clientId }) => {
        void client.invalidateQueries({ queryKey: KEYS.contractsOf(clientId) })
        void client.invalidateQueries({ queryKey: KEYS.allContracts() })
      },
    },
    client,
  )
}

// ── sites and departments (A-2) ──────────────────────────────────────────────

export function useSites(
  clientIdOrParams?: string | SiteListParams | PageParams,
  legacyParams?: SiteListParams | PageParams,
): UseQueryResult<ListResponse<SiteRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const rawParams = typeof clientIdOrParams === 'string'
    ? legacyParams
    : clientIdOrParams ?? legacyParams
  const params = (rawParams ?? {}) as SiteListParams
  const clientId = typeof clientIdOrParams === 'string' ? clientIdOrParams : params.client
  const hasPageWindow = params.page !== undefined || params.limit !== undefined
  const request = {
    page: hasPageWindow ? params.page ?? 1 : OPTION_PAGE.page,
    limit: hasPageWindow ? params.limit ?? 50 : OPTION_PAGE.limit,
    client: clientId,
  }
  const query = qs({ client: request.client }, request)
  const result = useQuery<ListResponse<SiteRow>, ApiError>(
    {
      queryKey: KEYS.sites(request),
      queryFn: () => api.get<ListResponse<SiteRow>>(`/sites${query}`),
      enabled: hasProvider,
      ...keepPreviousWithin(clientId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /sites/{id}/departments?as_of=&include_closed=` — spec §5's
 * `useDepartments(siteId, asOf)`.
 *
 * A department is a DATED entity: without `include_closed` the answer is the as-of list
 * (`opened_on <= as_of AND (closed_on IS NULL OR as_of < closed_on)`), so a code that
 * closed and came back is ONE of its two rows and never both. `includeClosed` asks for
 * the whole history instead — the only way to see the pair, and the only way to keep a
 * department in front of the reader after they have just closed it.
 */
export function useDepartments(
  siteId: string | undefined,
  params: DepartmentListParams = {},
  page?: PageParams,
): UseQueryResult<ListResponse<DepartmentRow, DepartmentListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const requestPage: PageParams = page ?? (
    params.page !== undefined || params.limit !== undefined
      ? { page: params.page ?? 1, limit: params.limit ?? 50 }
      : OPTION_PAGE
  )
  const request = {
    page: requestPage.page,
    limit: requestPage.limit,
    asOf: params.asOf,
    includeClosed: params.includeClosed,
  }
  const query = qs(
    {
      as_of: request.asOf,
      include_closed: request.includeClosed ? 'true' : undefined,
    },
    requestPage,
  )
  const result = useQuery<ListResponse<DepartmentRow, DepartmentListTotals>, ApiError>(
    {
      queryKey: KEYS.departments(siteId, request),
      queryFn: () => api.get<ListResponse<DepartmentRow, DepartmentListTotals>>(`/sites/${siteId}/departments${query}`),
      enabled: hasProvider && !!siteId,
      ...keepPreviousWithin(siteId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /departments?as_of=&include_closed=` — the flat, cross-site list. A department
 * has no meaning outside the site it belongs to (`DepartmentController`'s own note),
 * but a data-scope picker (A13Users, §2.8) resolves one by id with no site chosen
 * first, so it cannot go through `useDepartments(siteId, …)`.
 */
export function useAllDepartments(
  params: DepartmentListParams = {},
): UseQueryResult<ListResponse<DepartmentRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const request = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
    asOf: params.asOf,
    includeClosed: params.includeClosed,
  }
  const query = qs(
    {
      as_of: request.asOf,
      include_closed: request.includeClosed ? 'true' : undefined,
    },
    request,
  )
  const result = useQuery(
    {
      queryKey: KEYS.allDepartments(request),
      queryFn: () => api.get<ListResponse<DepartmentRow>>(`/departments${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<DepartmentRow>,
    ApiError
  > & { truncated: boolean }
}

/** `POST /sites` — the list is the source of truth, so it is re-read, never spliced. */
export function useCreateSite(): UseMutationResult<SiteRow, ApiError, CreateSiteInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateSiteInput) => api.post<SiteRow>('/sites', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.sitesAll() })
      },
    },
    client,
  )
}

export function useCreateDepartment(): UseMutationResult<DepartmentRow, ApiError, CreateDepartmentInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateDepartmentInput) => api.post<DepartmentRow>('/departments', body),
      onSuccess: (row) => {
        void client.invalidateQueries({ queryKey: KEYS.departmentsOf(row.site_id) })
      },
    },
    client,
  )
}

/**
 * `PUT /departments/{id}` — a full replacement, and deliberately unable to carry
 * `closed_on`: a department is opened by this payload and CLOSED by
 * `closeDepartmentSchema`, which is sensitive and carries a reason. An edit form that
 * could set a closing date would be a way to close a department with no reason attached
 * and no audit event that says who.
 */
export function useUpdateDepartment(): UseMutationResult<
  DepartmentRow,
  ApiError,
  { id: string; siteId: string; body: UpdateDepartmentInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; siteId: string; body: UpdateDepartmentInput }) =>
        api.put<DepartmentRow>(`/departments/${id}`, body),
      onSuccess: (_row, { siteId }) => {
        void client.invalidateQueries({ queryKey: KEYS.departmentsOf(siteId) })
      },
    },
    client,
  )
}

/**
 * `POST /departments/{id}/close` — sensitive (§5.8). `reason` is a required field on the
 * input type rather than an optional one: `reasonText` is `min(3)` because "mandatory"
 * has to mean something more than a non-empty string, and the answer to "why did Cementra
 * stop having a production department in May?" is written at the moment somebody knows
 * it or it is never written.
 */
export function useCloseDepartment(): UseMutationResult<
  DepartmentRow,
  ApiError,
  { id: string; siteId: string; body: CloseDepartmentInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; siteId: string; body: CloseDepartmentInput }) =>
        api.post<DepartmentRow>(`/departments/${id}/close`, body),
      onSuccess: (_row, { siteId }) => {
        void client.invalidateQueries({ queryKey: KEYS.departmentsOf(siteId) })
      },
    },
    client,
  )
}

// ── work packages (A-3) ──────────────────────────────────────────────────────

/** `GET /work-packages?page=&limit=&client=&contract=&status=&q=` — the endpoint's own filters (FR-BIL-9). */
export function useWorkPackages(
  params?: WorkPackageListParams,
): UseQueryResult<ListResponse<WorkPackageRow, WorkPackageListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = {
    page: paged ? params?.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params?.limit ?? 50 : OPTION_PAGE.limit,
    client: params?.client,
    contract: params?.contract,
    status: params?.status,
    q: params?.q,
  }
  const query = qs(
    { client: request.client, contract: request.contract, status: request.status, q: request.q },
    { page: request.page, limit: request.limit },
  )
  const result = useQuery<ListResponse<WorkPackageRow, WorkPackageListTotals>, ApiError>(
    {
      queryKey: KEYS.workPackages(request),
      queryFn: () => api.get<ListResponse<WorkPackageRow, WorkPackageListTotals>>(`/work-packages${query}`),
      enabled: hasProvider,
      ...keepPreviousWithin(request.client, request.contract),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `POST /work-packages` — the list is the source of truth, so it is re-read, never
 * spliced. The server does NOT check that `commercial_contract_id` belongs to
 * `client_id` (0101 carries a bare FK and `PgWorkPackageService.create` inserts what it
 * is given), so the caller offers only the chosen client's contracts and refuses to
 * post a contract id from any other list.
 */
export function useCreateWorkPackage(): UseMutationResult<WorkPackageRow, ApiError, CreateWorkPackageInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateWorkPackageInput) => api.post<WorkPackageRow>('/work-packages', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.workPackagesAll() })
      },
    },
    client,
  )
}

/**
 * `PUT /work-packages/{id}` — a full-body replacement. `WorkPackageRepository.update`
 * writes every column unconditionally, so a body carrying `{status}` alone does not patch
 * the status: it blanks the PO number, the name, the budget and both dates.
 */
export function useUpdateWorkPackage(): UseMutationResult<
  WorkPackageRow,
  ApiError,
  { id: string; body: UpdateWorkPackageInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateWorkPackageInput }) =>
        api.put<WorkPackageRow>(`/work-packages/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.workPackagesAll() })
      },
    },
    client,
  )
}

// ── price lists (A-4) ────────────────────────────────────────────────────────

/**
 * `GET /price-lists?contract=` — the contract is REQUIRED, not defaulted:
 * `price_list.commercial_contract_id` is NOT NULL, "every price list in the estate" is
 * not a screen A-4 has, and a bare call is answered 422 by `PriceListController.list`
 * rather than silently crossing client boundaries.
 */
export function usePriceLists(
  contractId: string | undefined,
  params?: PriceListListParams,
): UseQueryResult<ListResponse<PriceListRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = paged
    ? { page: params?.page ?? 1, limit: params?.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<ListResponse<PriceListRow>, ApiError>(
    {
      queryKey: KEYS.priceLists(contractId, request),
      queryFn: () =>
        api.get<ListResponse<PriceListRow>>(
          `/price-lists${qs({ contract: contractId }, request)}`,
        ),
      enabled: hasProvider && !!contractId,
      ...keepPreviousWithin(contractId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * The same read for EVERY version of a contract chain, merged (A-1's price-list picker).
 * `price_list.commercial_contract_id` names a version ROW, and A-4 opens a list under
 * whichever version the user had selected, so the lists a contract may point at are
 * spread over its chain — one request per version, the same `KEYS.priceLists` cache A-4
 * fills. `error` is the first refused read, so the picker can say what the server said
 * rather than pretend the estate has no lists.
 */
export function usePriceListsOfContracts(contractIds: string[]): {
  rows: PriceListRow[]
  isPending: boolean
  error: ApiError | null
  truncated: boolean
} {
  return useFanOut(contractIds, {
    key: (contractId) => KEYS.priceLists(contractId),
    fetch: (contractId, page) =>
      api.get<ListResponse<PriceListRow>>(`/price-lists${qs({ contract: contractId }, page)}`),
    combine: (results) => ({
      rows: results.flatMap((result) => result.data?.rows ?? []),
      isPending: results.some((result) => result.isPending),
      // `api.get` throws nothing but `ApiError` (client.ts) — `useQueries` just cannot see that.
      error: (results.find((result) => result.error)?.error as ApiError | undefined) ?? null,
    }),
  })
}

export function usePriceListItems(
  listId: string | undefined,
  params?: PriceListItemListParams,
): UseQueryResult<ListResponse<PriceListItemRow, PriceListItemListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = paged
    ? { page: params?.page ?? 1, limit: params?.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<ListResponse<PriceListItemRow, PriceListItemListTotals>, ApiError>(
    {
      queryKey: KEYS.priceListItems(listId, request),
      queryFn: () =>
        api.get<ListResponse<PriceListItemRow, PriceListItemListTotals>>(
          `/price-lists/${listId}/items${qs({}, request)}`,
        ),
      enabled: hasProvider && !!listId,
      ...keepPreviousWithin(listId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `PUT /price-lists/{id}/items[?preview=true]` — the whole matrix in one payload, and
 * nothing else. The preview flag is a QUERY PARAMETER and not a body field (CONVENTIONS
 * §4): a mode field inside the body has a default, and the default of a forgotten field
 * is a bulk write nobody previewed. `preview` writes nothing; `apply` saves the identical
 * computation and hands the same diff back.
 *
 * The two calls carry DIFFERENT Idempotency-Keys — the client mints a fresh ULID per
 * request and no caller may pin one here. `idempotency_key` is keyed on (key, actor)
 * alone, not on the method or the path, so replaying the preview's key on the apply would
 * return the STORED preview response: the operator sees the same diff, the screen says it
 * saved, and nothing was written.
 */
export function useReplacePriceListItems(): UseMutationResult<
  PriceListItemsDiff,
  ApiError,
  { listId: string; items: PriceListItemInput[]; mode: 'preview' | 'apply' }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ listId, items, mode }: { listId: string; items: PriceListItemInput[]; mode: 'preview' | 'apply' }) =>
        api.put<PriceListItemsDiff>(
          `/price-lists/${listId}/items${mode === 'preview' ? '?preview=true' : ''}`,
          items,
        ),
      onSuccess: (diff, { listId, mode }) => {
        // A preview writes nothing, so nothing it returns may invalidate a read.
        if (mode === 'apply') {
          void client.invalidateQueries({ queryKey: KEYS.priceListItems(listId) })
          void client.invalidateQueries({ queryKey: KEYS.priceListsAll() })
        }
        return diff
      },
    },
    client,
  )
}

/**
 * `POST /price-lists` — a NEW, EMPTY draft on a contract. This is the first list of a
 * contract and nothing else: once a contract has a list, `useClonePriceList` is the way
 * to the next version, because a clone carries every rate across and a bare list carries
 * none — phase 7 reports every unpriced bucket as a billing gap.
 */
export function useCreatePriceList(): UseMutationResult<PriceListRow, ApiError, CreatePriceListInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreatePriceListInput) => api.post<PriceListRow>('/price-lists', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.priceListsAll() })
      },
    },
    client,
  )
}

/**
 * `PUT /price-lists/{id}` — a full-body replacement of a DRAFT list's header, and the
 * only way to set `status = 'active'`. A-4 uses it for exactly that: activation. The
 * server answers 409 `DatedRowStarted` once the list is no longer a draft, so a second
 * click lands on a lock and not on a second activation.
 */
export function useUpdatePriceList(): UseMutationResult<
  PriceListRow,
  ApiError,
  { id: string; body: UpdatePriceListInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdatePriceListInput }) =>
        api.put<PriceListRow>(`/price-lists/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.priceListsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /price-lists/{id}/clone` — the only way to change an ACTIVE list. The clone opens
 * as a `draft` at `valid_from` with every item copied across; `POST /price-lists` opens an
 * EMPTY one, and phase 7 would report every bucket on it as a billing gap. The list is
 * re-read rather than spliced, so the row on screen is the row the server made.
 */
export function useClonePriceList(): UseMutationResult<
  PriceListRow,
  ApiError,
  { id: string; body: ClonePriceListInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ClonePriceListInput }) =>
        api.post<PriceListRow>(`/price-lists/${id}/clone`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.priceListsAll() })
      },
    },
    client,
  )
}

// ── the label source for A-4's matrix axis ───────────────────────────────────
//
// A `price_list_item` row carries `billing_title_id`, `grade_id` and `hour_class` — ids
// and an enum. «المسمى الفوتري» is a NAME, and a ULID in that column is not a billing
// title anybody can check a rate card against. The title list itself is read through
// `useJobTitles` in `app/src/api/lookups.ts`; only the per-title grades read
// (`GET /job-titles/{id}/grades`, §4) remains here with A-4's other org hooks.

/** Grades are per title, never global — the same letter means different things under
 *  different titles — so they are read one title at a time and merged by id here. */
export function useGradesOfTitles(titleIds: string[], includeArchived = false): {
  byId: Map<string, GradeRow>
  isPending: boolean
  truncated: boolean
} {
  return useFanOut(titleIds, {
    key: (titleId) => KEYS.grades(titleId, includeArchived),
    fetch: (titleId, page) => api.get<ListResponse<GradeRow>>(`/job-titles/${titleId}/grades${qs({ include_archived: includeArchived }, page)}`),
    combine: combineRowsById,
  })
}

// ── decimal-string arithmetic (INV-5) ────────────────────────────────────────
//
// The two operations a screen in this module genuinely needs over money it received:
// A-3 totals a column of budgets, A-4 compares an overtime rate against basic. Both are
// done on the STRINGS, by aligning the fractional parts and working in BigInt, because
// the alternative on each is a real defect and not a stylistic one:
//
//   `Number("185000.0000") + Number("42750.5000")` renders "227,750.500" at fmtMoney's
//   three places and "227,751" at the prototype's zero — a JOD the customer never
//   budgeted, on a screen whose whole purpose is reconciling against their PO.
//
//   `"13.0000" < "5.2000"` is TRUE as text. Every supervisor row on a rate card that
//   rises the whole way up would raise a premium-inversion warning (PRD-INV-16 / BR-3),
//   and a false alarm is worse than none: it is the one people learn to dismiss before
//   the real one arrives.

function splitDecimal(value: string): { sign: bigint; whole: string; fraction: string } {
  const trimmed = value.trim()
  const negative = trimmed.startsWith('-')
  const digits = negative ? trimmed.slice(1) : trimmed.startsWith('+') ? trimmed.slice(1) : trimmed
  const dot = digits.indexOf('.')
  return {
    sign: negative ? -1n : 1n,
    whole: (dot === -1 ? digits : digits.slice(0, dot)).replace(/\D/g, '') || '0',
    fraction: (dot === -1 ? '' : digits.slice(dot + 1)).replace(/\D/g, ''),
  }
}

const scaled = (value: string, scale: number): bigint => {
  const { sign, whole, fraction } = splitDecimal(value)
  return sign * BigInt(`${whole}${fraction.padEnd(scale, '0').slice(0, scale)}`)
}

const scaleOf = (value: string): number => splitDecimal(value).fraction.length

/**
 * Adds decimal strings exactly and returns one at the widest scale any input declared —
 * the scale is the server's statement of how exact the figure is, and dropping it is
 * dropping information the customer agreed to.
 */
export function addMoneyStrings(values: readonly string[], fallbackScale = 4): string {
  const present = values.filter((value) => value !== '' && value !== null && value !== undefined)
  const scale = present.reduce((widest, value) => Math.max(widest, scaleOf(value)), 0) || fallbackScale
  const total = present.reduce((sum, value) => sum + scaled(value, scale), 0n)
  const negative = total < 0n
  const digits = (negative ? -total : total).toString().padStart(scale + 1, '0')
  const whole = digits.slice(0, digits.length - scale)
  const fraction = scale === 0 ? '' : digits.slice(digits.length - scale)
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

/** A zero at a declared scale — "0.0000", not "0" — so a consumed column lines up with
 *  the budget beside it. */
export function zeroMoneyString(scale = 4): string {
  return scale === 0 ? '0' : `0.${'0'.repeat(scale)}`
}

/** `-1 | 0 | 1`, comparing two decimal strings by VALUE and never as text. */
export function compareMoneyStrings(a: string, b: string): number {
  const scale = Math.max(scaleOf(a), scaleOf(b))
  const left = scaled(a, scale)
  const right = scaled(b, scale)
  return left === right ? 0 : left < right ? -1 : 1
}
