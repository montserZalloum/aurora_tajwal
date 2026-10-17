import { describe, expect, it } from 'vitest'
import { attributeTotals, type CellDifference } from './harness.js'

describe('corpus total attribution precision', () => {
  it('keeps a 2-dp net within both the settlement cut and represented 4-dp line cut', () => {
    const differences: CellDifference[] = [
      {
        person_key: 'synthetic-person-1',
        column_code: 'AW',
        line_type: 'overtime',
        measure: 'money',
        file: '0',
        system: '374.99999999999999999999',
        delta: '374.99999999999999999999',
        bucket: 'c',
        reason: 'deleted formula',
      },
      {
        person_key: 'synthetic-person-1',
        column_code: 'BF',
        line_type: 'leave_pay',
        measure: 'money',
        file: '61.935483870967744',
        system: '61.93550000000000000000',
        delta: '0.000016129032256',
        bucket: 'c',
        precision_scale: '0.0001',
      },
      {
        person_key: 'synthetic-person-1',
        column_code: 'BO',
        line_type: 'net_payable',
        measure: 'money',
        file: '888',
        system: '1262.99',
        delta: '374.99',
        bucket: 'd',
        line_count: 7,
      },
    ]

    attributeTotals(differences)

    expect(differences[2]).toMatchObject({
      bucket: 'b',
      explained_by: ['AW', 'BF'],
      residual: '-0.01001612903225599999',
    })
  })
})
