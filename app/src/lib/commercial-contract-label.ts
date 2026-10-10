import { fmtDate } from './format'

type ContractLabelInput = {
  id: string
  client_id?: string
  contract_number: string | null
  valid_from: string
  valid_to: string | null
}

/** Human label for contract pickers and timelines; ids and series stay internal. */
export function commercialContractLabel<T extends ContractLabelInput>(
  contract: T,
  clientName: string,
  siblings: readonly T[] = [],
): string {
  const number = contract.contract_number?.trim()
  const base = number || `${clientName} — من ${fmtDate(contract.valid_from)}`
  const duplicate = siblings.some((candidate) => {
    if (candidate.id === contract.id) return false
    if (candidate.client_id && contract.client_id && candidate.client_id !== contract.client_id) return false
    if (candidate.valid_from >= (contract.valid_to ?? '9999-12-31')) return false
    if (contract.valid_from >= (candidate.valid_to ?? '9999-12-31')) return false
    const candidateNumber = candidate.contract_number?.trim()
    const candidateBase = candidateNumber || `${clientName} — من ${fmtDate(candidate.valid_from)}`
    return candidateBase === base
  })
  if (!duplicate) return base
  const period = `${fmtDate(contract.valid_from)} – ${contract.valid_to ? fmtDate(contract.valid_to) : 'مستمر'}`
  return `${base} (${period})`
}
