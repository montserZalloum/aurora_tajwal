/**
 * The wired site → department catalogue the attendance screens (T-1, T-2, T-3,
 * T-8) share: the first returned site and department are the initial scope, while
 * an explicit selection still wins. The pages keep their own catalogue-error
 * Callouts; this hook owns only the query state and derived ids.
 */
import { useDeferredValue, useMemo } from 'react'
import type { ApiError } from '../../api/client'
import { useDepartments, useSites } from '../../api/org'

type SiteDepartmentScopeArgs = {
  siteId: string
  departmentId: string
}

export function useSiteDepartmentScope({ siteId, departmentId }: SiteDepartmentScopeArgs) {
  const sitesQuery = useSites()
  const sites = useMemo(() => sitesQuery.data?.rows ?? [], [sitesQuery.data])
  const effectiveSiteId = siteId || sites[0]?.id || ''
  const departmentsQuery = useDepartments(effectiveSiteId || undefined)
  const departments = useMemo(() => departmentsQuery.data?.rows ?? [], [departmentsQuery.data])
  // Only a department OF the effective site: a department id kept from the previous
  // site would scope (and sign) another site's sheet under this site's name.
  const effectiveDepartmentId =
    departments.find((d) => d.id === departmentId)?.id ?? departments[0]?.id ?? ''
  const catalogueError: ApiError | null = sitesQuery.error ?? departmentsQuery.error ?? null

  /**
   * The deferred department is not mirror state: it lets the request leave after
   * the picker has painted its new option. Firing the request inside the same
   * commit that paints that option puts the request and a DOM mutation in the
   * same commit, so a MutationObserver-driven consumer can observe the request
   * against a DOM that still shows the skeleton. The response chain (fetch → body
   * read → render) lands a macrotask later; the deferred commit mutates nothing
   * because the skeleton is already on screen, so the next DOM mutation is the
   * data rendering. It also self-clears on a site change, which a state mirror did
   * not. Screens that intentionally keep a raw department id can use that value.
   */
  const deferredDepartmentId = useDeferredValue(effectiveDepartmentId)

  return {
    sites,
    departments,
    effectiveSiteId,
    effectiveDepartmentId,
    deferredDepartmentId,
    catalogueError,
  }
}
