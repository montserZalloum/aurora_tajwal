import { clickAndWaitForApi } from '../act.js'
import type { MobilizationCommitResult, MobilizationPreview } from '@tajwal/contracts'
import { ProductError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type CreateAndCommitMobilizationInput = {
  site: string
  workPackage?: string
  department?: string
  attendanceType: string
  sheetDate: string
  name: string
  nationalId: string
  idOrPassport: string
  jobTitle: string
  deviceWorkCode: string
  dailyRate: string
  startDate: string
}

/** Enter one E-8 row through the visible sheet, preview it, and commit the exact preview. */
export async function createAndCommitMobilizationBatch(
  page: ActionPage,
  input: CreateAndCommitMobilizationInput,
  opts: ActionOptions = {},
) {
  return onScreen(page, 'E-8', 'createAndCommitMobilizationBatch', opts, async () => {
    const site = page.getByTestId('e8-site')
    await site.waitFor({ state: 'visible' })
    await site.selectOption({ label: input.site })

    const workPackage = page.getByTestId('e8-work-package')
    await workPackage.waitFor({ state: 'visible' })
    if (input.workPackage) await workPackage.selectOption({ label: input.workPackage })
    if (input.department) {
      const department = page.getByTestId('e8-department')
      await department.waitFor({ state: 'visible' })
      await department.selectOption({ label: input.department })
    }
    await page.getByTestId('e8-attendance-type').selectOption({ label: input.attendanceType })
    await page.getByTestId('e8-sheet-date').fill(input.sheetDate)
    await page.getByTestId('e8-add-row').click()

    const row = page.getByTestId('e8-row').first()
    await row.waitFor({ state: 'visible' })
    const rowKey = await row.getAttribute('data-row-key')
    const rowNoMatch = rowKey?.match(/^row-(\d+)$/)
    const rowNo = rowNoMatch ? Number(rowNoMatch[1]) : Number.NaN
    if (!Number.isInteger(rowNo) || rowNo < 1) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-8 row did not expose its stable row number.')
    }
    const field = (testId: string) => row.getByTestId(testId)
    await field('e8-name').fill(input.name)
    await field('e8-national-id').fill(input.nationalId)
    await field('e8-id-or-passport').fill(input.idOrPassport)
    await field('e8-job-title').selectOption({ label: input.jobTitle })
    await field('e8-device-work-code').fill(input.deviceWorkCode)
    await field('e8-daily-rate').fill(input.dailyRate)
    await field('e8-start-date').fill(input.startDate)

    const previewResponse = await clickAndWaitForApi<MobilizationPreview>(
      page.getByTestId('e8-preview'),
      { page, method: 'POST', urlPattern: '/api/mobilization/batches' },
    )
    const preview = previewResponse.json
    if (!preview.batch_id || !preview.preview_hash || preview.rows.length !== 1 || preview.rows[0]?.row_no !== rowNo) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-8 preview did not return the expected single-row batch and preview hash.')
    }
    const dialog = page.getByTestId('e8-preview-dialog')
    await dialog.waitFor({ state: 'visible' })

    const commitResponse = await clickAndWaitForApi<MobilizationCommitResult>(
      page.getByTestId('e8-commit'),
      { page, method: 'POST', urlPattern: `/api/mobilization/batches/${preview.batch_id}/commit` },
    )
    const committed = commitResponse.json.rows.find((candidate) => candidate.row_no === rowNo)
    if (!committed) throw new ProductError('UI_FEEDBACK_MISMATCH', `E-8 commit response omitted row ${rowNo}.`)
    await row.getByText(committed.outcome === 'new_person' ? 'أُنشئ' : 'مطابق', { exact: true })
      .waitFor({ state: 'visible' })

    return {
      site: input.site,
      workPackage: input.workPackage ?? null,
      attendanceType: preview.attendance_type,
      deviceWorkCode: input.deviceWorkCode,
      preview: {
        status: previewResponse.status,
        batchId: preview.batch_id,
        totalRows: preview.total_row_count,
        counts: preview.counts,
        row: { rowNo, outcome: preview.rows[0]?.outcome },
      },
      commit: {
        status: commitResponse.status,
        batchId: commitResponse.json.batch_id,
        counts: commitResponse.json.counts,
        row: {
          rowNo: committed.row_no,
          outcome: committed.outcome,
          committed: committed.committed,
          personId: committed.person_id,
          contractId: committed.contract_id,
        },
      },
    }
  })
}
