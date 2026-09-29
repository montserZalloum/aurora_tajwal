import { expect, it } from 'vitest'
import { reportScheduleRecipientsResponseSchema, reportScheduleRequestSchema } from '@tajwal/contracts'
import { ROOT_READ_PERMISSION } from '../../../src/surfaces/reporting/index.js'
import { seedReportingFixedTemplate, seedReportingWorld, setReportingSiteScope } from '../../fixtures/p8/reporting-world.js'
import { createTestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

const rootPermission = ROOT_READ_PERMISSION['fixed:profitability']

it('lists exactly the active, in-scope users accepted by schedule save for this template', async () => {
  const app = await createTestApp()
  const world = await seedReportingWorld()
  try {
    const templateId = await seedReportingFixedTemplate('profitability')
    const creator = await app.asStaffWith(['reporting.report_schedule.manage', 'reporting.report.run', rootPermission])
    const eligible = await app.asStaffWith(['reporting.report.run', rootPermission])
    const missingRoot = await app.asStaffWith(['reporting.report.run'])
    const outOfScope = await app.asStaffWith(['reporting.report.run', rootPermission])
    const inactive = await app.asStaffWith(['reporting.report.run', rootPermission])

    await setReportingSiteScope(creator.userAccountId, world.org.siteId)
    await setReportingSiteScope(eligible.userAccountId, world.org.siteId)
    await setReportingSiteScope(missingRoot.userAccountId, world.org.siteId)
    await setReportingSiteScope(outOfScope.userAccountId, world.secondOrg.siteId)
    await setReportingSiteScope(inactive.userAccountId, world.org.siteId)
    await ownerPool().query("UPDATE user_account SET display_name = 'مستلم مؤهل' WHERE id = $1", [eligible.userAccountId])
    await ownerPool().query("UPDATE user_account SET status = 'suspended' WHERE id = $1", [inactive.userAccountId])

    const response = await creator.agent.get(`/api/report-schedules/${templateId}/recipients`).expect(200)
    const recipients = reportScheduleRecipientsResponseSchema.parse(response.body).items
    const returnedIds = recipients.map((recipient) => recipient.user_account_id).toSorted()
    const eligibleIds = [creator.userAccountId, eligible.userAccountId].toSorted()
    expect(returnedIds).toEqual(eligibleIds)
    expect(recipients.find((recipient) => recipient.user_account_id === eligible.userAccountId)?.display_name_ar).toBe('مستلم مؤهل')

    const scheduleRequest = (userAccountId: string) => reportScheduleRequestSchema.parse({
      template_id: templateId,
      cadence: 'daily',
      anchor_time: '09:00',
      params: {},
      recipients: [userAccountId],
    })
    for (const userAccountId of eligibleIds) {
      const body = scheduleRequest(userAccountId)
      await creator.agent.post('/api/report-schedules').send(body).expect(201)
    }
    for (const userAccountId of [missingRoot.userAccountId, outOfScope.userAccountId, inactive.userAccountId]) {
      const body = scheduleRequest(userAccountId)
      const rejected = await creator.agent.post('/api/report-schedules').send(body).expect(422)
      expect(rejected.body.code).toBe('ValidationFailed')
    }
  } finally {
    await app.close()
    await world.cleanup()
  }
})
