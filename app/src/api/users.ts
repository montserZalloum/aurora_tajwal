import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ClientRow,
  DataScopeGrant,
  DelegationRow,
  ExternalRepRow,
  FieldVisibilityRow,
  ExternalUserListTotals,
  DelegationListTotals,
  RoleGrant,
  RoleRow,
  UserRow,
  UserListTotals,
  UserStatus,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type PageParams, keepPreviousWithin } from './query-plumbing'
import type { ListResponse } from './query-plumbing'

/**
 * Hooks over `kernel/iam`'s user administration — A-13 (`users`, `roles`,
 * `roles/{id}/field-visibility`) and A-18's reps and delegations tabs
 * (`users/external`, `delegations`). Spec §4 and §5; `packages/contracts/src/users.ts`
 * is the shape of every payload below and the reason for most of the rules.
 *
 * Copied from `./rules.ts`, the reference module, including the two conventions worth
 * repeating once at the top rather than at each call site:
 *
 *   Every hook survives being called with NO `<QueryClientProvider>` above it.
 *   `app/test/render.test.tsx` mounts all 81 screens bare — no provider, no session —
 *   so a wired screen must not crash it. `useAmbientClient` now lives in `./query-plumbing.ts`.
 *
 *   Nothing here parses a value the server sent. There is no money on these rows, but
 *   `days_to_due` is the same kind of promise: it is whole days to `reverify_due_at`
 *   counted SERVER-side in Asia/Amman, and a browser that recomputes it in its own
 *   timezone disagrees with the job that will actually suspend the account. It is read,
 *   never derived (`externalRepRowSchema`).
 *
 * ## Two endpoints this module calls that phase 1 has not registered yet
 *
 *   `GET /roles` — `roleRowSchema` is landed and spec §5 names `useRoles()`, but no
 *   controller serves it (`RoleFieldVisibilityController` serves `{id}/field-visibility`
 *   and nothing else). A-13's matrix and fields tabs cannot exist without the role
 *   catalogue, and A-18 cannot resolve `external_client_rep` to the role ID that
 *   `POST /users/invite` wants, so this module calls the route the endpoint is
 *   documented to land at. Until it lands this 404s against a real server.
 *
 *   `GET /users` is still phase 0's `UserController`, whose SELECT carries no `roles`,
 *   no `scopes` and no `is_self` — all three are on `userRowSchema`, and dated grants
 *   plus the read-only own row are unimplementable without them. Typed here as the
 *   contract describes it, which is what `UserAdminService.list(query, viewerId)`
 *   produces.
 *
 * Both are flagged in the task report; neither is fixable from `app/`.
 */

// ── shapes (CONVENTIONS §4 envelope) ────────────────────────────────────────

export type { ListResponse }

/**
 * `POST /users/invite` → `InvitationIssued` (`kernel/iam/phase1.ts`): the created
 * account, the one-time token — returned ONCE, only its hash is stored — and the 72 h
 * the invitation lives.
 */
export type InvitationIssued = { user: UserRow; token: string; expiresAt: string }

/** `GET /users?realm=&status=` — `usersQuerySchema` is a strict object: no other key. */
export type UsersQueryParams = {
  page?: number
  limit?: number
  realm?: 'staff' | 'external'
  status?: UserStatus
  q?: string
}
export type ExternalUsersQueryParams = {
  page?: number
  limit?: number
  client?: string
  status?: UserStatus
  q?: string
}

// ── query keys ──────────────────────────────────────────────────────────────

const KEYS = {
  /** Everything under the users tree, so one grant invalidates the directory it came from. */
  users: ['users'] as const,
  usersList: (params?: UsersQueryParams) => ['users', 'list', params ?? {}] as const,
  externalAll: ['users', 'external'] as const,
  external: (params: ExternalUsersQueryParams) => ['users', 'external', params] as const,
  roles: (params: PageParams) => ['roles', 'list', params] as const,
  fieldVisibility: (roleId: string | undefined, params?: PageParams) =>
    ['roles', roleId, 'field-visibility', params ?? {}] as const,
  delegations: (params: { scope?: string; page: number; limit: number }) => ['delegations', 'list', params] as const,
  clients: () => ['clients', 'list'] as const,
}

// ── reads ───────────────────────────────────────────────────────────────────

/**
 * `GET /users` — the staff directory A-13 lists. `usersQuerySchema` is a
 * `z.strictObject({realm, status})`: an unknown parameter is a 422 naming a field the
 * operator never filled in, so nothing else may be appended to be helpful.
 */
export function useUsers(
  params?: UsersQueryParams,
): UseQueryResult<ListResponse<UserRow, UserListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = {
    page: paged ? params?.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params?.limit ?? 50 : OPTION_PAGE.limit,
    realm: params?.realm,
    status: params?.status,
    q: params?.q,
  }
  // `q` is a page-local search field. `usersQuerySchema` accepts only realm/status;
  // keeping it in the query key lets A-13 invalidate its local projection without
  // turning it into a strict-schema 422.
  const query = qs({ realm: request.realm, status: request.status }, request)
  const result = useQuery<ListResponse<UserRow, UserListTotals>, ApiError>(
    {
      queryKey: KEYS.usersList(request),
      queryFn: () => api.get<ListResponse<UserRow, UserListTotals>>(`/users${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /roles` — the role catalogue (`roleRowSchema`). `user_count` is on the row
 * precisely so a role nobody holds is visible as one, and `is_system` marks the ten
 * seeded from the authorisation matrix: they are not editable at runtime, because the
 * next `pnpm db:seed` would revert anything that was.
 */
export function useRoles(
  params: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<RoleRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery(
    {
      queryKey: KEYS.roles(params),
      queryFn: () => api.get<ListResponse<RoleRow>>(`/roles${qs({}, params)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<RoleRow>,
    ApiError
  > & { truncated: boolean }
}

/**
 * `GET /roles/{id}/field-visibility` — one role's whole matrix, `(entity, field)` keyed
 * on the serialiser's own column names. `project()` fails OPEN (PD-25), so a column with
 * no row here is a column everybody can read.
 */
export function useFieldVisibility(
  roleId: string | undefined,
  params: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<FieldVisibilityRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<FieldVisibilityRow>, ApiError>(
    {
      queryKey: KEYS.fieldVisibility(roleId, params),
      queryFn: () =>
        api.get<ListResponse<FieldVisibilityRow>>(`/roles/${roleId}/field-visibility${qs({}, params)}`),
      enabled: hasProvider && !!roleId,
      ...keepPreviousWithin(roleId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /users/external?client=` — A-18's reps tab (`UsersAdminController.listExternal`).
 * Not in spec §4's endpoint table, which lists the `/users` verbs only; the tab it feeds
 * is in §5 and the controller ships it. `days_to_due` arrives computed.
 */
export function useExternalUsers(
  clientIdOrParams?: string | ExternalUsersQueryParams,
): UseQueryResult<ListResponse<ExternalRepRow, ExternalUserListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const params: ExternalUsersQueryParams =
    typeof clientIdOrParams === 'string' ? { client: clientIdOrParams } : clientIdOrParams ?? {}
  const paged = params.page !== undefined || params.limit !== undefined
  const request = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
    client: params.client,
    status: params.status,
    q: params.q,
  }
  const result = useQuery<ListResponse<ExternalRepRow, ExternalUserListTotals>, ApiError>(
    {
      queryKey: KEYS.external(request),
      queryFn: () =>
        api.get<ListResponse<ExternalRepRow, ExternalUserListTotals>>(
          // `/users/external` is strict on `client` only; status/q stay local to A-18.
          `/users/external${qs({ client: request.client }, request)}`,
        ),
      enabled: hasProvider,
      ...keepPreviousWithin(request.client),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /delegations?scope=` — read-only in phase 1. `enabled` is a caller's switch
 * because A-18 only reads them when its second tab is open: nothing in this phase
 * consults a delegation, so fetching the list on every visit to the reps tab would be a
 * request nobody asked for.
 */
export function useDelegations(opts?: {
  scope?: string
  enabled?: boolean
  page?: number
  limit?: number
}): UseQueryResult<ListResponse<DelegationRow, DelegationListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = opts?.page !== undefined || opts?.limit !== undefined
  const request = {
    scope: opts?.scope,
    page: paged ? opts?.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? opts?.limit ?? 50 : OPTION_PAGE.limit,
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
 * `GET /clients` — the catalogue A-18's invitation picks from. The reps rows carry only
 * the clients that already HAVE a rep, and the first invitation for a client is exactly
 * the case that matters, so the picker reads the catalogue rather than the list it is
 * about to add to. (`ClientController.list`, spec §4's A-1 row.)
 */
export function useClientCatalogue():
  UseQueryResult<ListResponse<ClientRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery(
    {
      queryKey: KEYS.clients(),
      queryFn: () => api.get<ListResponse<ClientRow>>(`/clients${qs({}, OPTION_PAGE)}`),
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

// ── mutations ───────────────────────────────────────────────────────────────

/**
 * `POST /users/invite` — the realm law (`inviteUserSchema`'s superRefine) is the whole
 * point of the payload: `external` REQUIRES a `client_id`, `staff` REFUSES one. This
 * hook sends what the caller passes through unchanged; it never fills a `client_id` in
 * or strips one out to make a request validate.
 */
export function useInviteUser(): UseMutationResult<
  InvitationIssued,
  ApiError,
  {
    realm: 'staff' | 'external'
    client_id: string | null
    login: string
    display_name: string
    contact_email: string
    /**
     * `user_account.person_id`, required by the API when the invite carries
     * `employee_self_service`. Sent through unchanged: the server, not the hook,
     * decides whether the chosen role demands it.
     */
    person_id?: string | null
    roles: string[]
    scopes: Array<{ scope_kind: string; scope_ref: string }>
  }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body) => api.post<InvitationIssued>('/users/invite', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/**
 * `POST /users/{id}/link-person` — bind or rebind an EXISTING ESS account to a person.
 * The link IS the scope S-1 reads, so the API demands a `reason` (422 `ReasonRequired`
 * without one) and records it with the before/after `person_id` in the audit event.
 * The directory is re-read rather than patched: the server is what knows the person's
 * name and job number for the row.
 */
export function useLinkEssPerson(): UseMutationResult<
  UserRow,
  ApiError,
  { userId: string; person_id: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, person_id, reason }: { userId: string; person_id: string; reason: string }) =>
        api.post<UserRow>(`/users/${userId}/link-person`, { person_id, reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/**
 * `POST /users/{id}/resend-invitation` — only while `status = 'invited'`. The token
 * `useInviteUser` got back is gone the moment its dialog closes (never stored in the
 * clear); this is how an admin gets a link back, and it mints a NEW one, so the old
 * link stops working the moment this call lands.
 */
export function useResendInvitation(): UseMutationResult<InvitationIssued, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (userId) => api.post<InvitationIssued>(`/users/${userId}/resend-invitation`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/**
 * `POST /users/{id}/accept-invitation` — PUBLIC, called from the unauthenticated
 * `AcceptInvitation` page (`AuthBoundary` special-cases that route). The token IS the
 * authentication: the account has no password until this call sets one. Returns the
 * plain `UserRow`, not a session — the invited user still logs in afterward through
 * the ordinary login form.
 */
export function useAcceptInvitation(): UseMutationResult<
  UserRow,
  ApiError,
  { userId: string; token: string; password: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, token, password }) =>
        api.post<UserRow>(`/users/${userId}/accept-invitation`, { token, password }),
    },
    client,
  )
}

/**
 * `POST /users/{id}/deactivate {reason}` — archival, never deletion (INV-10): the row
 * stays and the status changes. `user_account_deactivation_is_reasoned` says the same
 * thing in the database that `deactivateUserSchema` says on the wire, and this hook
 * sends the reason it was given rather than defaulting a blank one to satisfy the shape.
 */
export function useDeactivateUser(): UseMutationResult<UserRow, ApiError, { userId: string; reason: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
        api.post<UserRow>(`/users/${userId}/deactivate`, { reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/**
 * `POST /users/{id}/reactivate {reason}` — the way back from `deactivate`, as reasoned
 * as the deactivation was (PD-44). The server decides the restored status (`active`, or
 * `invited` for an account that never set a password) and refuses an offboarded client
 * rep; the list is re-read rather than flipped locally, for both reasons.
 */
export function useReactivateUser(): UseMutationResult<UserRow, ApiError, { userId: string; reason: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
        api.post<UserRow>(`/users/${userId}/reactivate`, { reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/**
 * `PUT /users/{id}/roles` — the COMPLETE dated grant set, not a delta: a PUT of the
 * whole set is what makes the before/after of the audit event mean something. 409
 * `SelfGrant` when the account is the caller's own, and the list is re-read rather than
 * patched locally because `user_role_no_overlap` may have refused a period the browser
 * thought it was writing.
 */
export function useSetUserRoles(): UseMutationResult<
  UserRow,
  ApiError,
  { userId: string; grants: RoleGrant[]; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, grants, reason }: { userId: string; grants: RoleGrant[]; reason: string }) =>
        api.put<UserRow>(`/users/${userId}/roles`, { grants, reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/** `PUT /users/{id}/scopes` — the complete dated scope set, same semantics as the roles PUT. */
export function useSetUserScopes(): UseMutationResult<
  UserRow,
  ApiError,
  { userId: string; scopes: DataScopeGrant[]; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, scopes, reason }: { userId: string; scopes: DataScopeGrant[]; reason: string }) =>
        api.put<UserRow>(`/users/${userId}/scopes`, { scopes, reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.users })
      },
    },
    client,
  )
}

/**
 * `PUT /roles/{id}/field-visibility` — the role's WHOLE matrix in one payload
 * (`setFieldVisibilitySchema`), because the audit event's before/after is what somebody
 * reads a year later and because the fields tab is a grid the user edits as a grid.
 * Sensitive: unmasking a column is the change nobody should make silently.
 */
export function useSetFieldVisibility(): UseMutationResult<
  ListResponse<FieldVisibilityRow>,
  ApiError,
  { roleId: string; rows: FieldVisibilityRow[]; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ roleId, rows, reason }: { roleId: string; rows: FieldVisibilityRow[]; reason: string }) =>
        api.put<ListResponse<FieldVisibilityRow>>(`/roles/${roleId}/field-visibility`, { rows, reason }),
      onSuccess: (_result, { roleId }) => {
        void client.invalidateQueries({ queryKey: KEYS.fieldVisibility(roleId) })
      },
    },
    client,
  )
}

/**
 * `POST /users/{id}/reverify` — the sponsor said the person still works there. No
 * `reason`, deliberately (`reverifyUserSchema`): re-verification is the routine act that
 * keeps an account alive, and demanding prose for the routine act is how a control
 * becomes a formality. `sponsor_contact` refreshes the person who vouches when that has
 * changed; the server advances `reverify_due_at` from NOW by the interval, never from
 * the old due date, and the new row is what the screen renders.
 */
export function useReverifyExternalUser(): UseMutationResult<
  ExternalRepRow,
  ApiError,
  { userId: string; sponsor_contact: string | null }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ userId, sponsor_contact }: { userId: string; sponsor_contact: string | null }) =>
        api.post<ExternalRepRow>(`/users/${userId}/reverify`, { sponsor_contact }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.externalAll })
      },
    },
    client,
  )
}

/**
 * `POST /users/{id}/offboard {reason}` — the external counterpart of deactivation, and
 * sensitive for the same reason: months later somebody asks why this person stopped
 * being able to approve our timesheets, and `offboarded_reason` is the answer.
 */
export function useOffboardExternalUser(): UseMutationResult<
  ExternalRepRow,
  ApiError,
  { userId: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      // A-18 is Tajwal's own admin screen (the client's own admin has no UI here yet),
      // so `side` is always `'tajwal'` — the server would otherwise default a missing
      // `side` the same way, but naming it here is one line and reads better than a
      // silent server default (`offboardUserSchema`'s own doc comment, packages/
      // contracts/src/users.ts).
      mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
        api.post<ExternalRepRow>(`/users/${userId}/offboard`, { reason, side: 'tajwal' }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.externalAll })
      },
    },
    client,
  )
}
