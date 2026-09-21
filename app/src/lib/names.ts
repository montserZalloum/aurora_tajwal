import type { EmploymentContractRow } from '@tajwal/contracts'
import { fmtDate } from './format'

export type ContractLabelNames = {
  jobTitles: ReadonlyMap<string, string>
  sites: ReadonlyMap<string, string>
}

export function contractLabel(
  contract: Pick<EmploymentContractRow, 'job_title_id' | 'site_id' | 'effective_from'>,
  names: ContractLabelNames,
): string {
  const jobTitle = names.jobTitles.get(contract.job_title_id) ?? 'غير معروف'
  const site = names.sites.get(contract.site_id) ?? 'غير معروف'
  return `${jobTitle} · ${site} · منذ ${fmtDate(contract.effective_from)}`
}
