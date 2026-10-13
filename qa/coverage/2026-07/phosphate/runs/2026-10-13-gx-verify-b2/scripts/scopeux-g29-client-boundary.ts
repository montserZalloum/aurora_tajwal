import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { a1, a2, c1 } from '../../../../../../../tools/e2e/actions/index.js'

const CLIENT_AR = 'عميل QA مشتق GX-B2 خارج العميل'
const SITE_AR = 'موقع QA مشتق GX-B2'
const DEPARTMENT_AR = 'قسم QA مشتق GX-B2 خارج العميل'
const PRIMARY_DEPARTMENT = 'قسم QA مشتق GX-B2'
const CLIENT_REP = 'QA-B2-CLIENT'

function checkedId(value: string | null, description: string): string {
  if (!value || !/^[A-Za-z0-9_-]{20,32}$/.test(value)) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not identify the derived ${description} in the owning A-1/A-2 screen.`)
  return value
}

async function readRowKey(page: Awaited<ReturnType<typeof loginAs>>, testId: string, name: string): Promise<string | null> {
  const rows = page.getByTestId(testId).filter({ hasText: name })
  const count = await rows.count()
  if (count > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `More than one product row matches the unique DERIVED ${testId} fixture.`)
  return count === 1 ? rows.first().getAttribute('data-row-key') : null
}

export async function runScopeuxG29ClientBoundary(): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The C-1 client boundary case requires tajwal_qa_gx_b2.')
  const browser = await launchBrowser(config)
  const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
  const openAs = async (user: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config, userId: user })
    contexts.push({ user, context })
    return loginAs(context, user, config, realm)
  }

  try {
    const projectPage = await openAs('U-140')

    await a1.readClients(projectPage, { config })
    const clientId = checkedId(await readRowKey(projectPage, 'a1-row', CLIENT_AR), 'existing client')

    await a2.readSites(projectPage, { config })
    const siteId = checkedId(await readRowKey(projectPage, 'a2-row', SITE_AR), 'existing site')

    await a2.readDepartments(projectPage, { site: SITE_AR }, { config })
    const scopedDepartmentId = checkedId(await readRowKey(projectPage, 'a2-row', DEPARTMENT_AR), 'existing department')

    const clientPage = await openAs(CLIENT_REP, 'external')
    const auth = await clientPage.evaluate(async (expectedLogin) => {
      const response = await fetch('/api/auth/me', { credentials: 'include' })
      const body = await response.json().catch(() => ({})) as {
        user?: { login?: unknown }; realm?: unknown; roles?: unknown
      }
      const roles = Array.isArray(body.roles) ? body.roles.filter((role): role is string => typeof role === 'string') : []
      return {
        httpStatus: response.status,
        loginMatchesExpected: body.user?.login === expectedLogin,
        externalClientRepRolePresent: roles.includes('external_client_rep'),
        realmMatchesExpected: body.realm === 'external',
      }
    }, CLIENT_REP)
    if (auth.httpStatus !== 200 || !auth.loginMatchesExpected || !auth.externalClientRepRolePresent || !auth.realmMatchesExpected) {
      throw new HarnessError('CONFIGURATION', 'The client-boundary session is not the seeded external client representative.')
    }

    const inside = await c1.readClientSheets(clientPage, { date: '2026-07-02', department: PRIMARY_DEPARTMENT }, { config })
    const insideRow = inside.rows.find(row => row.text.includes('02/07/2026'))
    const outside = await c1.probeCrossClientReadScope(clientPage, { date: '2026-07-07', foreignDepartmentId: scopedDepartmentId }, { config })

    const result = {
      case: 'G-29 C-1 same-entity cross-client read boundary',
      database: config.expectedDb,
      productFixture: {
        previouslyCreatedThroughA1A2: { client: true, site: true, department: true },
        readOnlyPreflight: { clientPresent: true, sitePresentUnderClient: true, departmentPresentUnderSite: true },
        createdByThisReplay: false,
        setupEvidence: 'scopeux-g29-client-boundary-invited-representative-superseded.json',
        labelledDerived: true,
      },
      persona: {
        login: CLIENT_REP,
        realm: 'external',
        seededPasswordUsed: true,
        authMe: {
          httpStatus: auth.httpStatus,
          loginMatchesExpected: auth.loginMatchesExpected,
          externalClientRepRolePresent: auth.externalClientRepRolePresent,
          realmMatchesExpected: auth.realmMatchesExpected,
        },
      },
      inside: { readCompleted: true, visibleRowCount: inside.count, selectedDateVisible: Boolean(insideRow), completedVisible: Boolean(insideRow?.text.includes('مكتمل')) },
      outside: { httpStatus: outside.httpStatus, disposition: outside.disposition, rowCount: outside.rowCount, sheetCount: outside.sheetCount, totalRowCount: outside.totalRowCount },
      expectedOutside: 'refused or empty; never another client’s rows',
      verdict: insideRow && (outside.disposition === 'refused' || outside.disposition === 'empty') ? 'PASS' : outside.disposition === 'exposed' ? 'FAIL' : 'BLOCKED',
      nonPassClass: outside.disposition === 'exposed' ? 'product' : undefined,
    }
    const output = path.join(config.runDir, 'data/scopeux-g29-client-boundary.json')
    mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${result.verdict} G-29 C-1 cross-client boundary: inside=${result.inside.visibleRowCount} visible rows outside=${result.outside.httpStatus}/${result.outside.disposition}; raw fixture IDs and portal rows omitted.\n`)
  } finally {
    for (const item of contexts.reverse()) {
      await closeContext(item.context).catch(() => undefined)
      try { unlinkSync(authStatePath(item.user, config)) } catch { /* no auth state was written */ }
    }
    await browser.close()
  }
}

await runScopeuxG29ClientBoundary()
