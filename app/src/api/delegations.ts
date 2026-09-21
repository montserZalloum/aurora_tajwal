import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { CreateDelegationInput, DelegationListTotals, DelegationRow, RevokeDelegationInput } from '@tajwal/contracts'
import { ME_QUERY_KEY, type MeResponse } from './auth'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type PageParams } from './query-plumbing'
import type { ListResponse } from './query-plumbing'

/**
 * Hooks over `kernel/iam`'s delegation surface — A-18's delegations tab, phase 6 (spec
 * §2.8, §4, §5). `./users.ts` already ships a read-only `useDelegations` from phase 1
 * (`GET /delegations?scope=`); this module repeats the read rather than importing it
 * because phase 6 is where the tab stops being read-only (`POST /delegations`,
 * `POST /delegations/{id}/revoke`) and A-18 now reads its whole delegations surface —
 * list, create, revoke — from one file, same convention as `./portal.ts` beside it.
 *
 * PIN (`a18-delegations.spec.tsx`'s own header): `delegationsQuerySchema`
 * (`packages/contracts/src/users.ts:449-452`) is `z.strictObject({scope: id.optional()})`
 * — it has no `active` field, so active/upcoming/ended is derived CLIENT-SIDE from
 * `from_date`/`to_date`/`revoked_at`, which every row already carries.
 *
 * `useSessionScope` mirrors `./portal.ts`'s own copy verbatim: it re-reads `GET
 * /auth/me` under `./auth.ts`'s OWN query key so it shares the shell's cache, guarded
 * by the bare-mount escape hatch every hook here needs (`app/test/render.test.tsx`
 * mounts every screen with no `<QueryClientProvider>`) — it is the delegator's own
 * scopes the create form's picker offers (`iam.delegation.create_own`, spec §2.8: "a
 * delegator covering their own absence needs no admin"), never an invented list.
 */

export type { ListResponse }

const KEYS = {
  delegations: (params: { scope?: string; page: number; limit: number }) => ['delegations', 'list', params] as const,
  /** The prefix every read here shares — a write invalidates the whole list. */
  all: () => ['delegations'] as const,
}

export function useSessionScope(): UseQueryResult<MeResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: ME_QUERY_KEY,
      queryFn: () => api.get<MeResponse>('/auth/me'),
      enabled: hasProvider,
      staleTime: 60_000,
    },
    client,
  )
}

/**
 * `GET /delegations?scope=` — the landed read, unchanged from phase 1. `opts.enabled`
 * is a caller's switch: A-18 reads the list only when its delegations tab is open,
 * never on every visit to the reps tab beside it.
 */
export function useDelegations(opts?: {
  scope?: string
  enabled?: boolean
  page?: number
  limit?: number
}): UseQueryResult<ListResponse<DelegationRow, DelegationListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const request: PageParams & { scope?: string } = {
    page: opts?.page !== undefined || opts?.limit !== undefined ? opts?.page ?? 1 : OPTION_PAGE.page,
    limit: opts?.page !== undefined || opts?.limit !== undefined ? opts?.limit ?? 50 : OPTION_PAGE.limit,
    scope: opts?.scope,
  }
  const result = useQuery<ListResponse<DelegationRow, DelegationListTotals>, ApiError>(
    {
      queryKey: KEYS.delegations(request),
      queryFn: () =>
        api.get<ListResponse<DelegationRow, DelegationListTotals>>(
          `/delegations${qs({ scope: request.scope }, request)}`,
        ),
      enabled: hasProvider && opts?.enabled !== false,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `POST /delegations` (spec §2.8, §4) — `createDelegationSchema`'s seven fields exactly.
 * The server validates `scope_ref` against the caller's OWN `data_scope` and a
 * cross-realm pairing with 422 `DelegationCrossesRealm` on the field it names; this hook
 * sends the body it is given unchanged, never filling a field in to make it validate.
 */
export function useCreateDelegation(): UseMutationResult<DelegationRow, ApiError, CreateDelegationInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateDelegationInput) => api.post<DelegationRow>('/delegations', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /delegations/{id}/revoke {reason}` — archival, NEVER a DELETE (spec §2.8): the
 *  row stays and `revoked_at`/`revoked_by`/`revoked_reason` are set. */
export function useRevokeDelegation(): UseMutationResult<
  DelegationRow,
  ApiError,
  { id: string } & RevokeDelegationInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, ...body }: { id: string } & RevokeDelegationInput) =>
        api.post<DelegationRow>(`/delegations/${id}/revoke`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
