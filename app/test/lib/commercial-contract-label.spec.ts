import { describe, expect, it } from 'vitest'
import { commercialContractLabel } from '../../src/lib/commercial-contract-label'

const CLIENT_ID = 'CLIENT-LABEL-MATRIX'
const CLIENT_NAME = 'عميل اختبار'

const cases = [
  {
    name: 'same number on overlapping contracts',
    contracts: [
      { id: 'same-overlap-a', client_id: CLIENT_ID, contract_number: 'CNT-MATRIX-1', valid_from: '2026-01-01', valid_to: null },
      { id: 'same-overlap-b', client_id: CLIENT_ID, contract_number: 'CNT-MATRIX-1', valid_from: '2026-01-01', valid_to: null },
    ],
    hasPeriod: [true, true],
  },
  {
    name: 'numberless overlapping contracts with different starts',
    contracts: [
      { id: 'numberless-overlap-a', client_id: CLIENT_ID, contract_number: null, valid_from: '2026-01-01', valid_to: null },
      { id: 'numberless-overlap-b', client_id: CLIENT_ID, contract_number: null, valid_from: '2026-02-01', valid_to: null },
    ],
    hasPeriod: [false, false],
  },
  {
    name: 'same number on non-overlapping contracts',
    contracts: [
      { id: 'same-sequential-a', client_id: CLIENT_ID, contract_number: 'CNT-MATRIX-2', valid_from: '2026-01-01', valid_to: '2026-02-01' },
      { id: 'same-sequential-b', client_id: CLIENT_ID, contract_number: 'CNT-MATRIX-2', valid_from: '2026-02-01', valid_to: null },
    ],
    hasPeriod: [false, false],
  },
] as const

describe('commercial contract labels use the rendered base and validity overlap', () => {
  it.each(cases)('$name', ({ contracts, hasPeriod }) => {
    expect(contracts).toHaveLength(2)
    const labels = contracts.map((contract) => commercialContractLabel(contract, CLIENT_NAME, contracts))
    expect(labels).toHaveLength(2)
    for (const [index, label] of labels.entries()) {
      expect(label.includes(' (')).toBe(hasPeriod[index])
    }
    if (contracts[0]?.contract_number === null) {
      expect(labels[0]).not.toBe(labels[1])
      expect(labels[0]).toContain('من 01/01/2026')
      expect(labels[1]).toContain('من 01/02/2026')
    }
  })
})
