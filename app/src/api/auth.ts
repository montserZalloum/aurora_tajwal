import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { LoginInput, Realm } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { useAmbientClient } from './query-plumbing'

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
  role_names_ar?: string[]
  permissions: string[]
  scopes: Array<{ kind: ScopeKind; ref: string }>
  field_visibility: Record<string, Record<string, FieldVisibility>>
}

export const ME_QUERY_KEY = ['auth', 'me'] as const

/**
 * PD-446: the last confirmed principal on THIS device — written on every successful
 * `GET /auth/me`, read by `AuthBoundary` when a cold OFFLINE start cannot confirm a session
 * (`ApiError.status === 0`) so a tablet that was restarted out of coverage does not land on a
 * login form it cannot submit (PRD §7.2 «degrade, never refuse»; tablet-provisioning.md §7 —
 * the outbox is «the only copy of the day's attendance»). This is a RENDERING decision, not
 * the security boundary; see `AuthBoundary.tsx`'s header.
 *
 * Every read/write is wrapped in try/catch and tolerant of a missing `localStorage` — private
 * browsing and a bare Node environment both either throw on access or never define it at all.
 */
export const CACHED_ME_STORAGE_KEY = 'tajwal:me'

export function readCachedMe(): MeResponse | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(CACHED_ME_STORAGE_KEY)
    if (!raw) return null
    return JSON.parse(raw) as MeResponse
  } catch {
    return null
  }
}

function writeCachedMe(data: MeResponse): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(CACHED_ME_STORAGE_KEY, JSON.stringify(data))
  } catch {
    // Quota / private-mode write refusal. Losing the remembered principal is acceptable;
    // failing the bootstrap because of it is not.
  }
}

export function clearCachedMe(): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(CACHED_ME_STORAGE_KEY)
  } catch {
    // as above
  }
}

async function fetchMe(): Promise<MeResponse> {
  const data = await api.get<MeResponse>('/auth/me')
  writeCachedMe(data)
  return data
}

/**
 * The shell's bootstrap call. `retry: false` is deliberate and independent of
 * whatever the app's QueryClient defaults are: a 401 here means "show the login
 * screen", and retrying it three times with backoff would just delay that.
 *
 * Routed through `useAmbientClient()` (`./query-plumbing`) like every other read
 * hook, not just `useQuery` directly: A-2 (P1-T12) is the first SCREEN to call this
 * hook itself, rather than only the shell (`AuthBoundary`/`Sidebar`/`ScreenGate`),
 * and `app/test/render.test.tsx` mounts every screen with no `<QueryClientProvider>`
 * above it — the provider-less-render contract this file's siblings already keep.
 */
export function useMe(): UseQueryResult<MeResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: ME_QUERY_KEY,
      queryFn: fetchMe,
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 60_000,
      enabled: hasProvider,
    },
    client,
  )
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
