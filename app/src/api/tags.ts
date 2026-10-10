import {
  keepPreviousData,
  useMutation,
  useQuery,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { TagListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin, useFanOut } from './query-plumbing'
import type { ListResponse, PageParams } from './query-plumbing'

/**
 * Hooks over `kernel/rules/tag.controller.ts` (spec §4, §1.2, third meeting §5.4).
 * Same shape as `./rules.ts`, the reference module — including the one subtlety
 * that keeps the 81-screen render smoke test alive: every hook here survives being
 * called with NO `<QueryClientProvider>` above it (`useAmbientClient` from
 * `./query-plumbing.ts`), because
 * `app/test/render.test.tsx` mounts every screen bare and TanStack Query v5 throws
 * at render without a client.
 *
 * `tag_membership` is DATED (spec §1.2): "who has this tag" is only answerable as
 * of a date, so `useTagMembers` always takes one, never defaults to "current" on
 * the server's behalf.
 */

// ── shapes (CONVENTIONS §4 envelope; snake_case straight off `tag.controller.ts`) ─

export type { ListResponse }

/** `applies_to` is a closed set of four (migration 0006, third meeting §5.4):
 *  `contract` is first-class — a person with two concurrent contracts can be
 *  tagged differently on each. Attendance type is never a tag (never a member here). */
export type TagAppliesTo = 'person' | 'contract' | 'record' | 'department'

/** `GET /tags` row. */
export type TagRow = {
  id: string
  name_ar: string
  description: string | null
  applies_to: TagAppliesTo[]
  created_at: string
  retired_at: string | null
  system_kind: 'ready_medical' | 'ready_safety' | 'ready_equipment' | null
}

/** `tag_membership` row (migration 0006) — DATED: `valid_to: null` means open-ended,
 *  never a hard delete (INV-10). `subject_ref` is whatever `subject_kind` the tag's
 *  `applies_to` names — a contract id when the tag applies to contracts. */
export type TagMembershipRow = {
  id: string
  tag_id: string
  subject_kind: string
  subject_ref: string
  valid_from: string
  valid_to: string | null
  granted_by: string
  /** Nullable in `tag_membership`; ending a membership overwrites it with the end reason. */
  reason: string | null
}

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  tags: (params?: PageParams) => ['tags', 'list', params ?? {}] as const,
  members: (tagId: string | undefined, asOf: string | undefined, params: PageParams, subjectRef?: string) =>
    ['tags', 'members', tagId, asOf, params, subjectRef ?? null] as const,
  membersAll: (tagId: string | undefined) => ['tags', 'members', tagId] as const,
}

// ── reads ─────────────────────────────────────────────────────────────────

export function useTags(
  params: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<TagRow, TagListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = useQuery<ListResponse<TagRow, TagListTotals>, ApiError>(
    {
      queryKey: KEYS.tags(params),
      queryFn: () => api.get<ListResponse<TagRow, TagListTotals>>(`/tags${qs({}, params)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

/**
 * `GET /tags/{id}/members?as_of=` — spec §1.2: membership has no answer without a
 * date, so `asOf` is required (never defaulted server-side) and the query stays
 * disabled until both a tag and a date are known. `subjectRef` narrows to one subject —
 * E-2 finds the membership behind a contract's tag this way, to end it.
 */
export function useTagMembers(
  tagId: string | undefined,
  asOf: string | undefined,
  params: PageParams = OPTION_PAGE,
  subjectRef?: string,
): UseQueryResult<ListResponse<TagMembershipRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<TagMembershipRow>, ApiError>(
    {
      queryKey: KEYS.members(tagId, asOf, params, subjectRef),
      queryFn: () =>
        api.get<ListResponse<TagMembershipRow>>(`/tags/${tagId}/members${qs({ as_of: asOf, subject_ref: subjectRef }, params)}`),
      enabled: hasProvider && !!tagId && !!asOf,
      ...keepPreviousWithin(tagId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── mutations ─────────────────────────────────────────────────────────────

/** Person memberships use the same per-tag cache as the assignment mutations. */
export function usePersonTagMemberships(tagIds: string[], personId: string, asOf: string) {
  return useFanOut<TagMembershipRow, {
    rows: TagMembershipRow[]; isPending: boolean; error: unknown
  }>(tagIds, {
    key: (tagId) => KEYS.members(tagId, asOf, OPTION_PAGE, personId),
    fetch: (tagId, page) => api.get<ListResponse<TagMembershipRow>>(
      `/tags/${tagId}/members${qs({ as_of: asOf, subject_ref: personId }, page)}`,
    ),
    combine: (results) => ({
      rows: results.flatMap((result) => result.data?.rows ?? []).filter(
        (row) => row.subject_kind === 'person' && row.subject_ref === personId,
      ),
      isPending: results.some((result) => result.isPending),
      error: results.find((result) => result.error)?.error,
    }),
  })
}

/** `POST /tags` — the catalogue is re-read on success
 *  (CONVENTIONS §6) rather than spliced in locally, so a rename or a dedup the
 *  server applied is what the next render shows. */
export function useCreateTag(): UseMutationResult<
  TagRow,
  ApiError,
  { name_ar: string; applies_to: TagAppliesTo[]; description?: string; system_kind?: TagRow['system_kind'] }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: { name_ar: string; applies_to: TagAppliesTo[]; description?: string; system_kind?: TagRow['system_kind'] }) =>
        api.post<TagRow>('/tags', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['tags', 'list'] })
      },
    },
    client,
  )
}

export function useSetTagSystemKind(tagId: string | undefined): UseMutationResult<
  Pick<TagRow, 'id' | 'system_kind'>,
  ApiError,
  TagRow['system_kind']
> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: (systemKind) => api.patch(`/tags/${tagId}/system-kind`, { system_kind: systemKind }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['tags', 'list'] }),
  }, client)
}

/** A membership moves the tag's member list AND every person read that joins tags in
 *  (E-2's contracts, E-1's tag filter) — `['persons', …]` in `./identity`. */
function invalidateMembership(client: QueryClient, tagId: string | undefined) {
  if (tagId) void client.invalidateQueries({ queryKey: KEYS.membersAll(tagId) })
  void client.invalidateQueries({ queryKey: ['persons'] })
}

/**
 * `POST /tags/{id}/members` — spec §2.7: a membership with no reason is the
 * untraceable adjustment BR-16 exists to stop, so `reason` is a required field on
 * the input type, not an optional one a caller can omit.
 */
export function useAddTagMembership(
  tagId: string | undefined,
): UseMutationResult<TagMembershipRow, ApiError, { subject_kind: string; subject_ref: string; valid_from: string; reason: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: { subject_kind: string; subject_ref: string; valid_from: string; reason: string }) =>
        api.post<TagMembershipRow>(`/tags/${tagId}/members`, body),
      onSuccess: () => {
        invalidateMembership(client, tagId)
      },
    },
    client,
  )
}

/**
 * Ends a membership by closing its interval (`valid_to`), never by deleting the row
 * (INV-10 — the application role has no DELETE grant on business tables). A
 * membership that was true until yesterday is what makes last month recomputable.
 */
export function useEndTagMembership(
  tagId: string | undefined,
): UseMutationResult<TagMembershipRow, ApiError, { memberId: string; valid_to: string; reason: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ memberId, valid_to, reason }: { memberId: string; valid_to: string; reason: string }) =>
        api.patch<TagMembershipRow>(`/tags/${tagId}/members/${memberId}`, { valid_to, reason }),
      onSuccess: () => {
        invalidateMembership(client, tagId)
      },
    },
    client,
  )
}
