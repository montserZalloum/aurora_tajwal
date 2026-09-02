import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { LoginInput, Realm } from '@tajwal/contracts'
import { api } from './client'

/**
 * Auth hooks over `GET /auth/me`, `POST /auth/login`, `POST /auth/logout`
 * (spec §4, §5). No permission code gates these three routes: a request that
 * has not authenticated yet has no principal to check against
 * (`api/test/authz/matrix.ts` header comment), and logging yourself out is
 * self-service.
 *
 * `Realm`/`LoginInput` come from `@tajwal/contracts` rather than being
 * re-declared here — one schema for the login form and the endpoint that
 * validates it (CONVENTIONS §6); a second local copy is exactly the kind of
 * drift that turns into a form that submits and then fails silently.
 */

export type { Realm, LoginInput }

/** Arabic label for a realm — shared by the login form and every identity
 * display (status bar, sidebar) so the two words never drift apart. */
export const REALM_LABEL_AR: Record<Realm, string> = {
  staff: 'طاقم تجوال',
  external: 'ممثل عميل',
}

export type ScopeKind = 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'
export type FieldVisibility = 'visible' | 'masked' | 'hidden'

/** Mirrors `api/src/kernel/iam/index.ts`'s `MeResponse` — the shell's bootstrap. */
export type MeResponse = {
  user: { id: string; login: string; display_name: string }
  realm: Realm
  roles: string[]
  permissions: string[]
  scopes: Array<{ kind: ScopeKind; ref: string }>
  field_visibility: Record<string, Record<string, FieldVisibility>>
}

export const ME_QUERY_KEY = ['auth', 'me'] as const

/**
 * The shell's bootstrap call. `retry: false` is deliberate and independent of
 * whatever the app's QueryClient defaults are: a 401 here means "show the login
 * screen", and retrying it three times with backoff would just delay that.
 */
export function useMe(): UseQueryResult<MeResponse> {
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: () => api.get<MeResponse>('/auth/me'),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  })
}

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: LoginInput) => api.post<{ user: MeResponse['user'] }>('/auth/login', input),
    onSuccess: async () => {
      // The login response only carries `{ user, … }` (spec §4); the session
      // cookie is what changed, so re-bootstrap through /auth/me rather than
      // reconstructing roles/permissions/scopes from a narrower response.
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY })
    },
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSuccess: async () => {
      queryClient.setQueryData(ME_QUERY_KEY, undefined)
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY })
    },
  })
}
