import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  AUTHORIZATION_DOCUMENT_PART,
  type CreateAuthorizationInput,
  type OtAuthorizationStatus,
  type OtScopeKind,
  type OvertimeAuthorizationListResponse,
  type OvertimeAuthorizationRow,
  type RevokeAuthorizationInput,
  type UnauthorisedOvertimeListResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `operations/attendance`'s overtime-authorisation endpoints — A-17
 * «تفويضات العمل الإضافي» (P3-T18), the mouse half of INV-21 (FR-ATT-6, spec
 * §2.14, §4). Same shape as `./attendance.ts`, THE REFERENCE MODULE, including
 * the provider-less escape hatch so `app/test/render.test.tsx`'s bare mount
 * survives.
 *
 * Two contract facts drive this module:
 *
 *   THE CREATE IS MULTIPART. `createAuthorizationSchema`
 *   (`authorisation.ts:159-209`) validates the FIELD half; the «مستند مساند» is
 *   the file part of the same request under `AUTHORIZATION_DOCUMENT_PART`
 *   (`'document'`), and a form without it must refuse BEFORE anything is sent —
 *   PRD-INV-21 is `document_key NOT NULL`, so a documentless create can never
 *   succeed. Every field crosses as a STRING: a multipart part has no type, and
 *   `hours_ceiling` in particular never passes through a JS number (INV-5).
 *   Optional fields are OMITTED when empty, never sent as the word «null» —
 *   `api.postMultipart` sets no content-type so the browser writes the boundary.
 *
 *   REVOKE IS A STATUS CHANGE, never a delete (INV-10).
 *   `revokeAuthorizationSchema` requires a `reason_code_id`; the row stays on
 *   screen afterwards, re-read from the server with its `revoked` state.
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./attendance.ts)

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so pages import one module ────

export type {
  CreateAuthorizationInput,
  OtAuthorizationStatus,
  OtScopeKind,
  OvertimeAuthorizationListResponse,
  OvertimeAuthorizationRow,
  RevokeAuthorizationInput,
  UnauthorisedOvertimeListResponse,
  UnauthorisedOvertimeRow,
} from '@tajwal/contracts'
export { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'

// ── query keys (stable primitives only) ──────────────────────────────────────

const KEYS = {
  list: (site: string | undefined, scopeKind: OtScopeKind | undefined, status: OtAuthorizationStatus | undefined) =>
    ['overtime-authorizations', 'list', site ?? null, scopeKind ?? null, status ?? null] as const,
  listAll: () => ['overtime-authorizations'] as const,
  unauthorised: (period: string) => ['overtime', 'unauthorised', period] as const,
}

// ── the authorisation register ───────────────────────────────────────────────

/**
 * `GET /overtime-authorizations[?site=&scope_kind=&status=]` —
 * `listAuthorizationsQuerySchema` (a strictObject: `scope_kind`/`scope_ref`,
 * never spec §4's prose `scope`, PD-159). The toolbar filters ride the URL so
 * the response's `total_row_count`/`totals` keep meaning what INV-9 says they
 * mean over the filtered set.
 */
export function useOvertimeAuthorizations(
  site?: string,
  scopeKind?: OtScopeKind,
  status?: OtAuthorizationStatus,
): UseQueryResult<OvertimeAuthorizationListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (site) search.set('site', site)
  if (scopeKind) search.set('scope_kind', scopeKind)
  if (status) search.set('status', status)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(site, scopeKind, status),
      queryFn: () =>
        api.get<OvertimeAuthorizationListResponse>(`/overtime-authorizations${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

// ── the outstanding list (phase 3 legitimately answers zero) ─────────────────

/**
 * `GET /overtime/unauthorised?period=` — `period` is REQUIRED
 * (`unauthorisedOvertimeQuerySchema`: "an outstanding list with no month is a
 * number nobody can act on"). Phase 3 ships this endpoint EMPTY for every
 * department — the `unauthorised_overtime` detector is phase 4's
 * (`authorisation.ts:413-415`) — so a zero-row answer with a real
 * `total_row_count` of 0 is the correct render, not a missing feature.
 */
export function useUnauthorisedOvertime(
  period: string,
): UseQueryResult<UnauthorisedOvertimeListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  search.set('period', period)
  return useQuery(
    {
      queryKey: KEYS.unauthorised(period),
      queryFn: () => api.get<UnauthorisedOvertimeListResponse>(`/overtime/unauthorised?${search.toString()}`),
      enabled: hasProvider && !!period,
    },
    client,
  )
}

// ── the writes ───────────────────────────────────────────────────────────────

export type CreateAuthorizationVars = {
  /** The field half of `createAuthorizationSchema` — every value a string. */
  fields: CreateAuthorizationInput
  /** The «مستند مساند» — required; the hook's caller refuses without it. */
  file: File
}

/**
 * `POST /overtime-authorizations` as multipart/form-data. The fields go out
 * under their snake_case schema names as strings; the bytes go under
 * `AUTHORIZATION_DOCUMENT_PART` so the controller's file interceptor and this
 * append can never disagree about the part name (`authorisation.ts:118-122`).
 * No content-type is set by hand — only the browser knows the boundary it
 * generated for this exact FormData.
 */
export function useCreateAuthorization(): UseMutationResult<
  OvertimeAuthorizationRow,
  ApiError,
  CreateAuthorizationVars
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ fields, file }: CreateAuthorizationVars) => {
        const form = new FormData()
        for (const [key, value] of Object.entries(fields)) {
          // Optional fields are OMITTED when empty — a multipart form has no null.
          if (value === undefined || value === null || value === '') continue
          form.append(key, String(value))
        }
        form.append(AUTHORIZATION_DOCUMENT_PART, file)
        return api.postMultipart<OvertimeAuthorizationRow>('/overtime-authorizations', form)
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.listAll() })
      },
    },
    client,
  )
}

/**
 * `POST /overtime-authorizations/{id}/revoke` — a status change with a reason
 * code (0303's `revoked_is_complete` CHECK), never a DELETE. The list
 * invalidates on success: the row stays visible, re-read from the server with
 * its revoked state rather than spliced out locally.
 */
export function useRevokeAuthorization(): UseMutationResult<
  OvertimeAuthorizationRow,
  ApiError,
  { id: string; body: RevokeAuthorizationInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: RevokeAuthorizationInput }) =>
        api.post<OvertimeAuthorizationRow>(`/overtime-authorizations/${id}/revoke`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.listAll() })
      },
    },
    client,
  )
}
