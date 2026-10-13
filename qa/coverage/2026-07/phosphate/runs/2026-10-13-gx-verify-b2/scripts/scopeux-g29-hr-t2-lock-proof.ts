import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The HR T-2 permission-model witness requires tajwal_qa_gx_b2.')
const org = JSON.parse(readFileSync(path.join(config.runDir, 'data/scopeux-qa-org.json'), 'utf8')) as { departmentId: string }
const screenshotPath = path.join(config.runDir, 'screenshots/scopeux-g29-hr-t2-locked.png')
const outputPath = path.join(config.runDir, 'data/scopeux-g29-hr-t2-lock-proof.json')
const user = 'QA-B2-HR'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: user })

try {
  const page = await loginAs(context, user, config)
  const auth = await page.evaluate(async () => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown }
    const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
    const permissions = Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : []
    return {
      httpStatus: response.status,
      hrRolePresent: roles.includes('hr'),
      attendanceRead: permissions.includes('attendance.attendance_record.read'),
      attendanceManage: permissions.includes('attendance.attendance_record.manage'),
    }
  })

  await gotoScreen(page, 'T-2', {}, { config })
  const lockedTextVisible = await page.getByText('هذه الشاشة خارج صلاحياتك الحالية', { exact: false }).isVisible().catch(() => false)
  const controls = {
    date: await page.getByTestId('t2-date').count(),
    site: await page.getByTestId('t2-site').count(),
    department: await page.getByTestId('t2-department').count(),
  }
  const grid = await page.evaluate(async (departmentId) => {
    const params = new URLSearchParams({ department: departmentId, period: '2026-07' })
    const response = await fetch(`/api/attendance/grid?${params}`, { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { groups?: Array<{ rows?: Array<{ cells?: Array<{ date?: unknown }> }> }> }
    const groups = Array.isArray(body.groups) ? body.groups : []
    const rows = groups.flatMap((group) => group.rows ?? [])
    return {
      httpStatus: response.status,
      groupCount: groups.length,
      contractRowCount: rows.length,
      july7CellCount: rows.reduce((count, row) => count + (row.cells ?? []).filter((cell) => cell.date === '2026-07-07').length, 0),
    }
  }, org.departmentId)

  mkdirSync(path.dirname(screenshotPath), { recursive: true, mode: 0o700 })
  await page.getByTestId('screen-t2').screenshot({ path: screenshotPath, animations: 'disabled', timeout: 15_000 })
  const result = {
    case: 'G-29 HR inside-entity T-2 read and UI permission gate witness',
    database: config.expectedDb,
    auth,
    ui: {
      screenRootVisible: await page.getByTestId('screen-t2').isVisible().catch(() => false),
      lockedTextVisible,
      controls,
      disposition: lockedTextVisible && controls.date === 0 && controls.site === 0 && controls.department === 0 ? 'locked-by-screen-permission' : 'unexpected-ui-state',
      screenshot: 'screenshots/scopeux-g29-hr-t2-locked.png',
      sourceGate: {
        screenPermission: 'app/src/nav/screens.ts:126 — T-2 requires attendance.attendance_record.manage',
        routeCheck: 'app/src/shell/ScreenGate.tsx — LockedScreen renders when the current permission is absent',
      },
    },
    scopedGridApi: { ...grid, disposition: grid.httpStatus === 200 && grid.groupCount > 0 ? 'inside-read-pass' : 'not-confirmed' },
    interpretation: 'T-2 grid API is readable for this in-scope HR identity; the interactive T-2 screen is role-locked by its existing manage-screen permission. This is a documented permission-model limitation/owner question, not a data-scope refusal or product defect finding.',
    privacy: { personValues: false, personIds: false, scopeIds: false, nationalIds: false },
  }
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`G-29 HR T-2 proof saved: API=${grid.httpStatus}/${grid.groupCount} groups, UI=${result.ui.disposition}; identity and scope IDs omitted.\n`)
} finally {
  await closeContext(context).catch(() => undefined)
  try { const authPath = authStatePath(user, config); if (authPath) { const { unlinkSync } = await import('node:fs'); unlinkSync(authPath) } } catch { /* no auth state was written */ }
  await browser.close()
}
