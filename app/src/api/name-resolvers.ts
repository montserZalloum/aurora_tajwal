import type {
  ClientRow,
  DepartmentRow,
  JobTitleRow,
  LeaveTypeRow,
  PatternRow,
  PersonRow,
  RoleRow,
  ShiftTypeRow,
  SiteRow,
  UserRow,
  WorkPackageRow,
} from '@tajwal/contracts'
import { api } from './client'
import { usePersonFiles } from './identity'
import { useLeaveTypes } from './leave'
import {
  useAllDepartments,
  useClients,
  useSites,
  useWorkPackages,
} from './org'
import { useJobTitles } from './lookups'
import { useLookup } from './lookups'
import { useGradesOfTitles } from './org'
import { useTags } from './tags'
import { useFanOut } from './query-plumbing'
import { useShiftTypes } from './rostering'
import { useRoles, useUsers } from './users'
import type { ListResponse } from './query-plumbing'

export type NameLookup = {
  byId: Map<string, string>
  isPending: boolean
}

function requestedIds(ids: readonly string[] | undefined): Set<string> | null {
  return ids === undefined ? null : new Set(ids.filter(Boolean))
}

function mapRowsByName<Row>(
  rows: readonly Row[] | undefined,
  ids: readonly string[] | undefined,
  keysOf: (row: Row) => readonly (string | null | undefined)[],
  nameOf: (row: Row) => string,
): Map<string, string> {
  const wanted = requestedIds(ids)
  const byId = new Map<string, string>()
  for (const row of rows ?? []) {
    const name = nameOf(row)
    if (!name) continue
    const keys = keysOf(row).filter((key): key is string => !!key)
    if (wanted !== null && !keys.some((key) => wanted.has(key))) continue
    for (const key of keys) {
      byId.set(key, name)
    }
  }
  return byId
}

function combinePersonNames(
  results: readonly { data?: PersonRow; isPending: boolean }[],
): NameLookup {
  const byId = new Map<string, string>()
  for (const result of results) {
    if (result.data?.name_ar) byId.set(result.data.id, result.data.name_ar)
  }
  return { byId, isPending: results.some((result) => result.isPending) }
}

/** The directory is the only existing read that carries user_account.display_name. */
export function useUserNames(ids?: readonly string[]): NameLookup {
  const query = useUsers()
  return {
    byId: mapRowsByName<UserRow>(query.data?.rows, ids, (row) => [row.id], (row) => row.display_name),
    isPending: query.isPending,
  }
}

/** PD-620 leaves person detail reads unaudited; reuse the existing name lookup fan-out. */
export function usePersonNames(ids?: readonly string[]): NameLookup {
  const queries = usePersonFiles(ids ?? [])
  return combinePersonNames(queries)
}

/** Pattern detail reads expose both the opaque id and the operator-facing pattern code. */
export function usePatternNames(ids?: readonly string[]): NameLookup {
  const patternIds = ids ?? []
  return useFanOut<PatternRow, NameLookup>(patternIds, {
    key: (id) => ['rostering', 'patterns', 'detail', id],
    fetch: async (id): Promise<ListResponse<PatternRow>> => ({
      rows: [await api.get<PatternRow>(`/patterns/${id}`)],
      total_row_count: 1,
      totals: {},
    }),
    combine: (results) => {
      const rows = results.flatMap((result) => result.data?.rows ?? [])
      return {
        byId: mapRowsByName(rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
        isPending: results.some((result) => result.isPending),
      }
    },
  })
}

/** Roles are referenced by their stable code, while their catalogue owns the Arabic name. */
export function useRoleNames(ids?: readonly string[]): NameLookup {
  const query = useRoles()
  return {
    byId: mapRowsByName<RoleRow>(query.data?.rows, ids, (row) => [row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useSiteNames(ids?: readonly string[]): NameLookup {
  const query = useSites()
  return {
    byId: mapRowsByName<SiteRow>(query.data?.rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useDepartmentNames(ids?: readonly string[]): NameLookup {
  const query = useAllDepartments({ includeClosed: true })
  return {
    byId: mapRowsByName<DepartmentRow>(query.data?.rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useClientNames(ids?: readonly string[]): NameLookup {
  const query = useClients()
  return {
    byId: mapRowsByName<ClientRow>(query.data?.rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useWorkPackageNames(ids?: readonly string[]): NameLookup {
  const query = useWorkPackages()
  return {
    byId: mapRowsByName<WorkPackageRow>(
      query.data?.rows,
      ids,
      (row) => [
        row.id,
        row.po_number,
        (row as WorkPackageRow & { code?: string | null }).code,
      ],
      (row) => row.name,
    ),
    isPending: query.isPending,
  }
}

export function useLeaveTypeNames(ids?: readonly string[]): NameLookup {
  const query = useLeaveTypes()
  return {
    byId: mapRowsByName<LeaveTypeRow>(query.data?.rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useShiftTypeNames(ids?: readonly string[]): NameLookup {
  const query = useShiftTypes({ includeRetired: true })
  return {
    byId: mapRowsByName<ShiftTypeRow>(query.data?.rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useJobTitleNames(ids?: readonly string[]): NameLookup {
  const query = useJobTitles({ includeArchived: true })
  return {
    byId: mapRowsByName<JobTitleRow>(query.data?.rows, ids, (row) => [row.id, row.code], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useContractTypeNames(ids?: readonly string[]): NameLookup {
  const query = useLookup('contract-types')
  return {
    byId: mapRowsByName(query.data?.rows, ids, (row) => [row.id], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useNationalityNames(ids?: readonly string[]): NameLookup {
  const query = useLookup('nationalities')
  return {
    byId: mapRowsByName(query.data?.rows, ids, (row) => [row.id], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useTagNames(ids?: readonly string[]): NameLookup {
  const query = useTags()
  return {
    byId: mapRowsByName(query.data?.rows, ids, (row) => [row.id], (row) => row.name_ar),
    isPending: query.isPending,
  }
}

export function useGradeNames(ids?: readonly string[]): NameLookup {
  const titles = useJobTitles({ includeArchived: true })
  const grades = useGradesOfTitles((titles.data?.rows ?? []).map((row) => row.id))
  const byId = new Map<string, string>()
  for (const grade of grades.byId.values()) {
    if (ids && !ids.includes(grade.id)) continue
    const title = titles.data?.rows.find((row) => row.id === grade.job_title_id)?.name_ar
    byId.set(grade.id, `${title ? `${title} · ` : ''}${grade.name_ar || grade.code}`)
  }
  return { byId, isPending: titles.isPending || grades.isPending }
}
