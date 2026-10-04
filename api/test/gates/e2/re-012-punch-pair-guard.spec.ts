import { describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

describe('RE-012/PD-565 · attributed punch_pair closed-period guard', () => {
  it('allows an unchanged re-pair update and refuses frozen-pair relabelling fields', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 981 })
    const contract = await seedContractFixture({
      n: 981, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
    })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: `${P5_PERIOD_MAY}-12`,
      deviceSeconds: 8 * 3600,
      payableSeconds: 0,
    })
    const { rows: pairRows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_pair WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date',
      [person.id, contract.id, `${P5_PERIOD_MAY}-12`],
    )
    const pairId = pairRows[0]!.id
    const { rows: approver } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account ORDER BY id LIMIT 1',
    )
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, approved_by, closed_at)
       VALUES ('re012-pair-noop-close', $1, $2, 'closed', $3, now())`,
      [contract.departmentId, P5_PERIOD_MAY, approver[0]!.id],
    )

    // Same SET-list as machine pairing's ON CONFLICT refresh. Those values were re-written
    // even when identical; a closed batch must be retryable after an unchanged re-pair.
    await expect(ownerPool().query(
      `UPDATE punch_pair
          SET out_at = out_at, duration_seconds = duration_seconds, entry_date = entry_date,
              pairing_method = pairing_method, origin = origin
        WHERE id = $1`, [pairId],
    )).resolves.toBeDefined()

    const { rows: acceptor } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account ORDER BY id LIMIT 1',
    )
    await expect(ownerPool().query(
      `UPDATE punch_pair SET origin = 'device_repaired' WHERE id = $1`, [pairId],
    )).rejects.toMatchObject({ code: '23001' })
    await expect(ownerPool().query(
      `UPDATE punch_pair SET accepted_by = $2, accepted_at = now() WHERE id = $1`, [pairId, acceptor[0]!.id],
    )).rejects.toMatchObject({ code: '23001' })
    await expect(ownerPool().query(
      `UPDATE punch_pair SET pairing_method = 'roster_window' WHERE id = $1`, [pairId],
    )).rejects.toMatchObject({ code: '23001' })
    expect(record.id).toBeTruthy()
  })
})
