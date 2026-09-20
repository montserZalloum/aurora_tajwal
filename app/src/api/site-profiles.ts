import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { SiteProfileListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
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
  params: PageParams = { page: 1, limit: 50 },
): UseQueryResult<ListResponse<SiteProfileRow, SiteProfileListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const request = params === undefined ? OPTION_PAGE : params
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
