import { keepPreviousData, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type { SiteProfileListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { SITES_QUERY_KEY } from './org'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type PageParams } from './query-plumbing'
import type { ListResponse } from './query-plumbing'

/**
 * `GET /site-profiles` (`site-profile.controller.ts` — snake_case, straight off the
 * SELECT). Shared by A-11 (the catalogue) and A-2 (the «بروفايل الموقع» picker on the
 * new-site form): a profile is applied by reference at creation and re-applied later
 * through A-11's own clone flow, never a second field-by-field copy of this row.
 */
export type SiteProfileRow = {
  id: string
  code: string
  name_ar: string
  description: string | null
  rule_set_id: string
  cloned_from_id: string | null
  created_at: string
}

export const SITE_PROFILES_KEY = ['site-profiles', 'list'] as const

export function useSiteProfiles(
  params: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<SiteProfileRow, SiteProfileListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const request = params
  const result = useQuery(
    {
      queryKey: [...SITE_PROFILES_KEY, request],
      queryFn: () => api.get<ListResponse<SiteProfileRow, SiteProfileListTotals>>(`/site-profiles${qs({}, request)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<SiteProfileRow, SiteProfileListTotals>,
    ApiError
  > & { truncated: boolean }
}

/** `POST /site-profiles/{id}/apply` — what the server did, so the screen can name it. */
export type ApplySiteProfileResult = {
  rule_set_id: string
  site_id: string
  retargeted_rule_count: number
}

/**
 * `POST /site-profiles/{id}/apply` — configure an EXISTING site from a ready-made
 * profile (spec §2.7, guardrail 4). The server copies the profile's rules into a
 * successor DRAFT of the active system rule set, retargeted onto the site (PD-32),
 * points `site.profile_id` at the profile, and stops: activation stays on A-9's own
 * path with PD-572's open-period bound. Both the profiles list (a clone) and the sites
 * list (`profile_id` moved) are re-read from the server, never spliced locally.
 */
export function useApplySiteProfile(): UseMutationResult<
  ApplySiteProfileResult,
  ApiError,
  { profileId: string; siteId: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ profileId, siteId, reason }: { profileId: string; siteId: string; reason: string }) =>
        api.post<ApplySiteProfileResult>(`/site-profiles/${profileId}/apply`, { site_id: siteId, reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: SITE_PROFILES_KEY })
        void client.invalidateQueries({ queryKey: SITES_QUERY_KEY })
      },
    },
    client,
  )
}
