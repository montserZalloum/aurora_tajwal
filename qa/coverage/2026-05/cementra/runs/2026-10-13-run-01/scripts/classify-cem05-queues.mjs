import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const runDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => JSON.parse(readFileSync(path.join(runDir, 'data', name), 'utf8'))
const initial = read('stage2-cem05-queue-details.json')
const post = read('stage2-cem05-postdecision-queues.json')
const ot = read('stage2-cem05-ot-authorizations.json')
const longDetails = read('stage2-cem05-long-span-details.json')
const t6 = read('stage2-cem05-long-span-source.json')
const t6Retry = read('stage2-cem05-t6-timeout-diagnosis.json')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8'))
const aliasByPerson = new Map(world.persons.map((person) => [person.personId, person.alias]))
const initialById = new Map(initial.items.map((item) => [item.id, item]))
const otByAliasDate = new Map(ot.authorizationReadback.map((row) => [`${row.alias}:${row.date}`, row]))
const t6ByAliasDate = new Map(t6.readbacks.map((row) => [`${row.alias}:${row.date}`, row]))
for (const outcome of t6Retry.outcomes ?? []) {
  if (outcome.result !== 'PASS') continue
  const date = outcome.date
  t6ByAliasDate.set(`${outcome.alias}:${date}`, {
    alias: outcome.alias,
    date,
    durationHours: Number(outcome.totals?.device_time?.seconds ?? 0) / 3600,
    readError: null,
    source: 'stage2-cem05-t6-timeout-diagnosis.json',
  })
}
const detailsById = new Map(longDetails.details.map((row) => [row.item.id, row]))
const rows = []
const csvEscape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
const push = (entry) => rows.push({
  item_id: entry.id,
  kind: entry.kind,
  alias: entry.alias,
  date: entry.date,
  initial_status: entry.initialStatus,
  post_status: entry.postStatus,
  resolution_kind: entry.resolutionKind,
  class: entry.classification,
  evidence_ref: entry.evidenceRef,
  reason: entry.reason,
})

for (const item of post.siteItems) {
  const before = initialById.get(item.id)
  const alias = aliasByPerson.get(String(item.personId ?? '')) ?? before?.alias ?? ''
  const date = String(item.evidence?.entry_date ?? item.subjectRef?.entry_date ?? item.subjectRef?.period ?? item.period ?? '')
  const detail = detailsById.get(item.id)
  const t6Row = t6ByAliasDate.get(`${alias}:${date}`)
  let classification
  let reason
  let evidenceRef = ''
  if (item.kind === 'unauthorised_overtime') {
    const auth = otByAliasDate.get(`${alias}:${date}`)
    const hours = Number(item.evidence?.unauthorised_seconds ?? 0) / 3600
    if (!auth || Number(auth.hours) !== hours || auth.status !== 'authorised') {
      classification = 'product / input mismatch — OT-AUTH readback does not match this queue item'
      reason = `A-17 exact-hour authorization is missing or differs; queue evidence says ${hours}h.`
    } else {
      classification = 'input (OT-AUTH exact workbook hours authorized)'
      reason = `A-17 person-day authorization posted ${hours}h, U-121 requester / U-112 authorizer; no bulk acknowledgement. ${item.kind} resolved.`
    }
    evidenceRef = 'data/stage2-cem05-ot-authorizations.json'
  } else if (item.kind === 'roster_mismatch' && item.status === 'resolved' && item.resolutionKind === 'condition_cleared') {
    const noteShowsActual = /الفعلي\s+\d+\s*س/.test(String(item.resolutionNote ?? ''))
    const staleEvidence = Number(item.evidence?.actual_seconds ?? -1) === 0 && noteShowsActual
    classification = staleEvidence ? 'product (G-23; stale roster evidence after condition clear)' : 'input (system condition cleared inside tolerance)'
    reason = `Automatic condition_cleared. Stored actual_seconds=${item.evidence?.actual_seconds ?? '—'}; resolution note=${item.resolutionNote ?? '—'}. ${staleEvidence ? 'The item evidence did not refresh to the actual hours reported in the note.' : 'No person manually acknowledged this row.'}`
    evidenceRef = 'data/stage2-cem05-postdecision-queues.json'
  } else if (item.kind === 'roster_mismatch' && String(item.period) === '2026-09') {
    classification = 'input (open-ended placeholder contract; no invented end date)'
    reason = 'September roster_mismatch is expected for the open-ended placeholder contract; owner rule says never invent an end date (see scope-and-environment.md).'
    evidenceRef = 'data/stage2-cem05-postdecision-queues.json'
  } else if (item.kind === 'roster_mismatch') {
    classification = 'input (attendance fact; no leave invented)'
    reason = `May aggregate compares actual_seconds=${item.evidence?.actual_seconds ?? '—'} with roster_seconds=${item.evidence?.roster_seconds ?? '—'}; use the workbook's attendance/start/last-day facts, no leave entry was created.${before ? '' : ' This row was emitted as an automatic condition-clear history item.'}`
    evidenceRef = 'data/stage2-cem05-queue-details.json'
  } else if (item.kind === 'over_20h_span') {
    classification = 'uncertain (synthetic times)'
    const duration = Number(item.evidence?.duration_seconds ?? 0) / 3600
    reason = `T-7 detail directs correction through T-6, where a segment edit changes times rather than the workbook hours. Read-back duration=${duration}h; ${duration === 24 ? 'the 24-hour span is a synthetic continuous pair from an aggregate-hours cell; per ruling it remains uncertain.' : 'the long synthetic span is retained because the workbook has no clock-time evidence.'} ${t6Row?.source === 'stage2-cem05-t6-timeout-diagnosis.json' ? 'The timeout retry returned HTTP 200 with one pair.' : t6Row?.readError ? `T-6 read had ${t6Row.readError}.` : 'T-6 returned the pair without a segment conflict.'}`
    evidenceRef = `data/stage2-cem05-long-span-details.json; data/stage2-cem05-long-span-source.json${t6Row?.source ? '; data/stage2-cem05-t6-timeout-diagnosis.json' : ''}`
  } else {
    classification = 'uncertain'
    reason = `No lane-specific rule was identified for this queue kind; evidence=${JSON.stringify(item.evidence ?? {})}.`
  }
  push({ id: item.id, kind: item.kind, alias, date, initialStatus: before?.status ?? 'not in initial full-site read', postStatus: item.status,
    resolutionKind: item.resolutionKind, classification, evidenceRef, reason })
}

for (const item of post.globalOver16Rows) {
  const detail = detailsById.get(item.id)
  const alias = detail?.item.alias ?? aliasByPerson.get(String(item.personId ?? '')) ?? ''
  const date = String(detail?.item.date ?? item.evidence?.entry_date ?? '')
  const t6Row = t6ByAliasDate.get(`${alias}:${date}`)
  const detailHours = Number(detail?.item?.expectedHours ?? item.evidence?.total_payable_seconds ?? 0)
  const expectedHours = detailHours > 1000 ? detailHours / 3600 : detailHours
  const classText = expectedHours === 24 ? 'uncertain (synthetic times)' : 'input (workbook long day; one continuous pair, OT authorized)'
  push({ id: item.id, kind: 'over_16h_person_day', alias, date,
    initialStatus: 'open', postStatus: item.status, resolutionKind: item.resolutionKind,
    classification: classText,
    evidenceRef: `data/stage2-cem05-long-span-details.json; data/stage2-cem05-long-span-source.json${t6Row?.source ? '; data/stage2-cem05-t6-timeout-diagnosis.json' : ''}`,
    reason: `T-7 detail opens the T-6 path. Workbook hour=${expectedHours}; the source provides only a daily total and the pair is one continuous shift, with no evidence for a second contract. ${expectedHours === 24 ? 'The 24-hour clock span is synthetic and remains uncertain.' : 'The 16/20-hour source total is input; OT was authorized from the workbook total.'} T-6 ${t6Row?.readError ? `read failed: ${t6Row.readError}` : `read returned ${t6Row?.durationHours ?? '—'}h`}; no time segment was changed.` })
}

if (rows.length !== post.siteItems.length + post.globalOver16Rows.length) throw new Error(`Expected one classification for every postdecision site/global row; got ${rows.length}.`)
const columns = ['item_id','kind','alias','date','initial_status','post_status','resolution_kind','class','evidence_ref','reason']
const csv = [columns.join(','), ...rows.map((row) => columns.map((column) => csvEscape(row[column])).join(','))].join('\n') + '\n'
const output = path.join(runDir, 'data/stage2-cem05-queue-classifications.csv')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, csv, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ rows: rows.length, siteRows: post.siteItems.length, globalOver16Rows: post.globalOver16Rows.length,
  classes: Object.fromEntries([...new Set(rows.map((row) => row.class))].map((key) => [key, rows.filter((row) => row.class === key).length])), output })}\n`)
