import { writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04E pricing context refuses a non-R04E database.')
const sql = `SELECT json_build_object(
  'database', current_database(),
  'priceList', (
    SELECT json_build_object('id',pl.id,'code',pl.code,'status',pl.status,
      'validFrom',pl.valid_from,'validTo',pl.valid_to,'legalEntityId',pl.legal_entity_id,
      'ownerCommercialContractId',pl.commercial_contract_id,'ownerContractCode',owner_cc.code,
      'ownerContractFrom',owner_cc.valid_from)
    FROM price_list pl LEFT JOIN commercial_contract owner_cc ON owner_cc.id=pl.commercial_contract_id
    WHERE pl.code='QA-PHX-R04E-PL-01' ORDER BY pl.created_at DESC LIMIT 1
  ),
  'targetContract', (
    SELECT json_build_object('id',cc.id,'code',cc.code,'validFrom',cc.valid_from,
      'priceListId',cc.price_list_id,'priceListCode',pl.code,'priceListOwnerContractId',pl.commercial_contract_id,
      'workPackageId',wp.id,'workPackageContractId',wp.commercial_contract_id)
    FROM commercial_contract cc JOIN price_list pl ON pl.id=cc.price_list_id
    LEFT JOIN work_package wp ON wp.commercial_contract_id=cc.id AND wp.name='QA Phosphate July Work Package R04E'
    WHERE cc.code='CNT-2025-204' AND cc.valid_from=DATE '2026-07-01' LIMIT 1
  ),
  'allGradesCells', (
    SELECT COALESCE(json_agg(json_build_object('id',pli.id,'titleCode',jt.code,'gradeId',pli.grade_id,
      'hourClass',pli.hour_class,'personId',pli.person_id,'uom',pli.uom,'rate',pli.unit_rate::text,
      'listId',pli.price_list_id,'listOwnerCommercialContractId',pl.commercial_contract_id,
      'validFrom',pl.valid_from,'validTo',pl.valid_to) ORDER BY pli.hour_class),'[]'::json)
    FROM price_list_item pli JOIN price_list pl ON pl.id=pli.price_list_id
    JOIN job_title jt ON jt.id=pli.billing_title_id
    WHERE pl.code='QA-PHX-R04E-PL-01' AND jt.code='QA-PHX-R03-T1'
      AND pli.grade_id IS NULL AND pli.person_id IS NULL AND pli.uom='hour' AND pli.archived_at IS NULL
  ),
  'firstLineContexts', (
    SELECT COALESCE(json_agg(json_build_object(
      'lineId',bl.id,'recordId',ar.id,'date',ar.entry_date,'hourClass',bl.hour_class,'lineUom',bl.uom,
      'lineStatus',bl.status,'holdReason',bl.hold_reason,'lineTitleId',bl.billing_title_id,
      'lineGradeId',bl.grade_id,'linePriceListItemId',bl.price_list_item_id,
      'employmentContractId',ec.id,'employmentContractFrom',ec.effective_from,'contractTitleId',ec.billing_title_id,
      'jobTitleId',ec.job_title_id,'jobTitleCode',jt.code,'jobTitleIsBillingTitle',jt.is_billing_title,
      'contractGradeId',ec.grade_id,'effectiveWorkPackageId',COALESCE(ar.work_package_id,ec.work_package_id),
      'commercialContractId',cc.id,'inputPriceListId',cc.price_list_id,
      'matchingResolverCell',(
        SELECT json_build_object('id',pli.id,'rate',pli.unit_rate::text,'gradeId',pli.grade_id,'uom',pli.uom)
        FROM price_list pl JOIN price_list_item pli ON pli.price_list_id=pl.id
        WHERE pl.id=cc.price_list_id AND pl.legal_entity_id=cc.legal_entity_id
          AND pl.commercial_contract_id=cc.id AND pl.status <> 'draft'
          AND pl.valid_from <= ar.entry_date AND (pl.valid_to IS NULL OR ar.entry_date < pl.valid_to)
          AND pli.billing_title_id=CASE WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
            WHEN jt.is_billing_title THEN ec.job_title_id ELSE NULL END
          AND pli.grade_id IS NOT DISTINCT FROM ec.grade_id
          AND pli.hour_class=bl.hour_class AND pli.person_id IS NULL AND pli.uom=bl.uom AND pli.archived_at IS NULL
        ORDER BY pli.id LIMIT 1
      )
    ) ORDER BY bl.id),'[]'::json)
    FROM (SELECT * FROM billing_line
          WHERE run_id='01M4443W9TB19HBZH3ACTN6DXM' AND source_kind='attendance'
          ORDER BY id LIMIT 4) bl
    JOIN attendance_record ar ON ar.id=bl.attendance_record_id
    JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    JOIN job_title jt ON jt.id=ec.job_title_id
    LEFT JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id,ec.work_package_id)
    JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
  ),
  'resolverCandidateCounts', (
    SELECT json_build_object('attendanceLines',count(*)::int,
      'candidateCells',count(*) FILTER (WHERE matched.id IS NOT NULL)::int,
      'candidateCellIds',COALESCE(json_agg(DISTINCT matched.id) FILTER (WHERE matched.id IS NOT NULL),'[]'::json))
    FROM billing_line bl JOIN attendance_record ar ON ar.id=bl.attendance_record_id
    JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    JOIN job_title jt ON jt.id=ec.job_title_id
    LEFT JOIN work_package wp ON wp.id=COALESCE(ar.work_package_id,ec.work_package_id)
    JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id
    LEFT JOIN LATERAL (
      SELECT pli.id FROM price_list pl JOIN price_list_item pli ON pli.price_list_id=pl.id
      WHERE pl.id=cc.price_list_id AND pl.legal_entity_id=cc.legal_entity_id
        AND pl.commercial_contract_id=cc.id AND pl.status <> 'draft'
        AND pl.valid_from <= ar.entry_date AND (pl.valid_to IS NULL OR ar.entry_date < pl.valid_to)
        AND pli.billing_title_id=CASE WHEN ec.billing_title_id IS NOT NULL THEN ec.billing_title_id
          WHEN jt.is_billing_title THEN ec.job_title_id ELSE NULL END
        AND pli.grade_id IS NOT DISTINCT FROM ec.grade_id
        AND pli.hour_class=bl.hour_class AND pli.person_id IS NULL AND pli.uom=bl.uom AND pli.archived_at IS NULL
      ORDER BY pli.id LIMIT 1
    ) matched ON true
    WHERE bl.run_id='01M4443W9TB19HBZH3ACTN6DXM' AND bl.source_kind='attendance'
  )
)::text`
const raw = readonlyQuery(sql, { name: 'r04e-billing-pricing-context-readback', config }).result.trim()
if (!raw) throw new Error('R04E pricing context SQL returned no data.')
const result = JSON.parse(raw) as Record<string, unknown>
if (result.database !== config.expectedDb) throw new Error('Pricing context database mismatch.')
const path = config.runDir + '/data/r04e-billing-pricing-context.json'
await writeFile(path, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: result.database, output: path, result }) + '\n')
