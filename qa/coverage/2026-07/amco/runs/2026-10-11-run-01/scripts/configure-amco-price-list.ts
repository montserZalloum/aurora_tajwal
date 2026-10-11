import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { HOUR_CLASSES, HOUR_CLASS_LABEL_AR } from '@tajwal/contracts'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { a4 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new Error('AMCO A-4 setup requires tajwal_qa_amco_202607.')
const contractCode = 'AMCO-2026-07'
const priceListCode = 'AMCO-2026-07-CONVENTION'
const priceListName = 'AMCO July 2026 Convention Hour Rates'
const titleRowsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(to_jsonb(title_row) ORDER BY title_row.code), '[]'::json)::text
  FROM (
    SELECT DISTINCT COALESCE(bt.code, jt.code) AS code, COALESCE(bt.name_ar, jt.name_ar) AS name
    FROM employment_contract ec
    JOIN site s ON s.id=ec.site_id
    JOIN job_title jt ON jt.id=ec.job_title_id
    LEFT JOIN job_title bt ON bt.id=ec.billing_title_id
    WHERE s.code='AMCO-HK-SITE' AND ec.status='active' AND ec.effective_from <= DATE '2026-07-01'
  ) title_row
`, { name: 'amco-billing-title-options', config }).result.trim()
const titles = JSON.parse(titleRowsRaw) as Array<{ code: string; name: string }>
if (!titles.length) throw new Error('No AMCO billing titles were linked to the July employment contracts.')
const listExisting = Number(readonlyQuery(`SELECT count(*) FROM price_list WHERE code='${priceListCode}'`, { name: 'amco-price-list-existing', config }).result.trim())

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  if (!listExisting) {
    const created = await a4.createPriceList(page, {
      client: 'AMCO', contract: contractCode, name: priceListName, code: priceListCode, validFrom: '2026-07-01',
    }, { config, evidence: 'shot', evidenceKey: 'amco-a4-price-list-created' })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-4 price-list create returned HTTP ${created.status}`)
  }
  const rows = titles.map(title => ({
    billingTitle: title.name,
    grade: null,
    rates: Object.fromEntries(HOUR_CLASSES.map(hourClass => [HOUR_CLASS_LABEL_AR[hourClass], '1.0000'])),
  }))
  const status = readonlyQuery(`SELECT status FROM price_list WHERE code='${priceListCode}'`, { name: 'amco-price-list-status-before-rates', config }).result.trim()
  if (status === 'draft') {
    const saved = await a4.setPriceListRates(page, {
      client: 'AMCO', contract: contractCode, priceList: priceListName, rows,
    }, { config, evidence: 'shot', evidenceKey: 'amco-a4-six-class-rates' })
    if (saved.status < 200 || saved.status >= 300) throw new Error(`A-4 price-rate save returned HTTP ${saved.status}`)
    const activated = await a4.activatePriceList(page, {
      client: 'AMCO', contract: contractCode, priceListCode,
    }, { config, evidence: 'shot', evidenceKey: 'amco-a4-price-list-active' })
    if (activated.status < 200 || activated.status >= 300) throw new Error(`A-4 activation returned HTTP ${activated.status}`)
  } else if (status !== 'active') throw new Error(`A-4 price list has unexpected status ${status || '(missing)'}`)

  const readbackRaw = readonlyQuery(`
    SELECT json_build_object(
      'price_list', (SELECT to_jsonb(pl) FROM price_list pl WHERE pl.code='${priceListCode}'),
      'contract', (SELECT json_build_object('id', cc.id, 'code', cc.code, 'price_list_id', cc.price_list_id)
                   FROM commercial_contract cc WHERE cc.code='${contractCode}'),
      'items', (SELECT json_agg(json_build_object('title_code', jt.code, 'hour_class', pli.hour_class, 'unit_rate', pli.unit_rate::text, 'uom', pli.uom)
                                ORDER BY jt.code, pli.hour_class)
               FROM price_list pl JOIN price_list_item pli ON pli.price_list_id=pl.id
               JOIN job_title jt ON jt.id=pli.billing_title_id
               WHERE pl.code='${priceListCode}' AND pli.grade_id IS NULL)
    )::text
  `, { name: 'amco-price-list-final-readback', config }).result.trim()
  const readback = JSON.parse(readbackRaw) as { price_list: { id: string; status: string; commercial_contract_id: string }; contract: { id: string; code: string; price_list_id: string | null }; items: Array<{ title_code: string; hour_class: string; unit_rate: string; uom: string }> }
  const expectedCount = titles.length * HOUR_CLASSES.length
  if (readback.price_list?.status !== 'active' || readback.items?.length !== expectedCount
    || readback.items.some(item => item.unit_rate !== '1.0000' || item.uom !== 'hour')) {
    throw new Error(`A-4 price list failed six-class rate read-back: ${JSON.stringify({ titleCount: titles.length, expectedCount, readback })}`)
  }
  const output = path.join(config.runDir, 'data/amco-price-list.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ actor: 'U-152', decision: 'CONVENTION; sale rate is client_input CI-AMCO-SALE', contractCode, priceListCode, titles, hourClasses: HOUR_CLASSES, readback }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`AMCO A-4 PASS price_list=${priceListCode} titles=${titles.length} classes=${HOUR_CLASSES.length} items=${readback.items.length} contract_price_list_id=${readback.contract.price_list_id ?? 'null'}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
