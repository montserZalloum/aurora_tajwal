import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-7 cohort worklist refuses a non-Phosphate QA database.')

const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string; cases_covered: string[] }> }
const aliases = new Set(cohort.employees.map((person) => person.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliasByName = new Map(Object.entries(nameByAlias).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([alias, name]) => [name, alias]))
const kinds = ['unpaired_punch', 'orphan_out', 'over_20h_span', 'over_16h_person_day', 'over_24h_person_day', 'unknown_badge', 'roster_mismatch', 'unauthorised_overtime', 'classification_missing', 'segment_conflict']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const isoDates = (value: unknown): string[] => {
  if (typeof value === 'string') return [...value.matchAll(/2026-07(?:-\d{2})?/g)].map((match) => match[0])
  if (Array.isArray(value)) return value.flatMap(isoDates)
  if (value && typeof value === 'object') return Object.values(value).flatMap(isoDates)
  return []
}
const output: Array<Record<string, unknown>> = []
const queueReadbacks: Array<Record<string, unknown>> = []
const unmappedByKind: Record<string, number> = {}
const unmappedDetails: Array<Record<string, unknown>> = []

try {
  const page = await loginAs(context, 'U-140', config)
  for (const kind of kinds) {
    const filter = ['unpaired_punch', 'orphan_out'].includes(kind) ? {} : { siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }
    const first = await t7.listQueueByKind(page, { kind, ...filter, page: 1 }, { config })
    const all = [...first.rows]
    const selectedSiteFilter = await page.getByTestId('t7-site-filter').inputValue().catch(() => '')
    queueReadbacks.push({ kind, totalRowCount: first.totalRowCount, firstPageRows: first.rows.length, selectedSiteFilter: selectedSiteFilter ? 'PH-001' : '' })
    const totalPages = Math.ceil(first.totalRowCount / Math.max(1, first.rows.length))
    for (let current = 2; current <= totalPages; current += 1) {
      const next = await t7.listQueueByKind(page, { kind, ...filter, page: current }, { config })
      all.push(...next.rows)
    }
    for (const row of all) {
      const alias = aliasByName.get(String(row.person_name_ar ?? ''))
      if (!alias || !aliases.has(alias)) { unmappedByKind[kind] = (unmappedByKind[kind] ?? 0) + 1; const subjectRef = row['subject_ref'] && typeof row['subject_ref'] === 'object' ? row['subject_ref'] as Record<string, unknown> : {}; const rawEvidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}; unmappedDetails.push({ kind, status: String(row.status ?? 'unknown'), dates: [...new Set([...isoDates(subjectRef), ...isoDates(rawEvidence), ...isoDates(row.subject)])].sort(), hasPersonName: typeof row.person_name_ar === 'string' && row.person_name_ar.length > 0, nameMatchesCohortExactly: typeof row.person_name_ar === 'string' && Object.keys(nameByAlias).some(name => name === row.person_name_ar), hasPersonReference: Boolean(subjectRef['person_id']), subjectKeys: Object.keys(subjectRef).sort(), evidenceKeys: Object.keys(rawEvidence).sort() }); continue }
      const subjectRef = row['subject_ref'] && typeof row['subject_ref'] === 'object' ? row['subject_ref'] as Record<string, unknown> : {}
      const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence : {}
      const dates = [...new Set([...isoDates(subjectRef), ...isoDates(evidence), ...isoDates(row.subject)])].sort()
      const evidenceRecord = evidence as Record<string, unknown>
      output.push({
        alias,
        cases: cohort.employees.find((person) => person.alias === alias)?.cases_covered ?? [],
        kind,
        status: String(row.status ?? 'unknown'),
        dates,
        period: typeof subjectRef['period'] === 'string' ? subjectRef['period'] : typeof subjectRef['year_month'] === 'string' ? subjectRef['year_month'] : null,
        subjectKeys: Object.keys(subjectRef).sort(),
        evidenceKeys: Object.keys(evidenceRecord).sort(),
        ...(typeof evidenceRecord['policy'] === 'string' ? { policy: evidenceRecord['policy'] } : {}),
        ...(typeof evidenceRecord['policy_note'] === 'string' ? { policyNote: evidenceRecord['policy_note'] } : {}),
        ...(typeof evidenceRecord['unauthorised_seconds'] === 'number' ? { unauthorisedSeconds: evidenceRecord['unauthorised_seconds'] } : {}),
        ...(typeof evidenceRecord['actual_seconds'] === 'number' ? { actualSeconds: evidenceRecord['actual_seconds'] } : {}),
        ...(typeof evidenceRecord['roster_seconds'] === 'number' ? { rosterSeconds: evidenceRecord['roster_seconds'] } : {}),
        ...(typeof evidenceRecord['deviation_vs_roster'] === 'number' ? { deviationVsRosterSeconds: evidenceRecord['deviation_vs_roster'] } : {}),
        ...(typeof evidenceRecord['tolerance_seconds'] === 'number' ? { toleranceSeconds: evidenceRecord['tolerance_seconds'] } : {}),
      })
    }
  }
  const safe = {
    screen: 'T-7',
    actorRole: 'project_manager',
    ownerBasis: 'api/test/authz/matrix.ts grants attendance queue management to the project manager role; T-7 list/open/resolve reused from shared actions.',
    aliases: [...aliases].sort(),
    queueReadbacks,
    unmappedByKind,
    unmappedDetails,
    rows: output,
    source: 'read-only guarded T-7 list; unpaired/orphan kinds queried without a site filter because those tickets may lack placement; person names and internal row keys used only in memory',
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/t7-cohort-worklist.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  const summary = kinds.map((kind) => {
    const rows = output.filter((row) => row.kind === kind)
    return { kind, count: rows.length, aliases: [...new Set(rows.map((row) => row.alias))].sort() }
  }).filter((row) => row.count > 0)
  process.stdout.write(JSON.stringify({ checkedKinds: kinds.length, cohortRows: output.length, summary, queueReadbacks, unmappedByKind, unmappedDetails }) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
