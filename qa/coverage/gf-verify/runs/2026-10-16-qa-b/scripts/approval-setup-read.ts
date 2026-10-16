import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (!['tajwal_qa_gfvb_rules', 'tajwal_qa_gfvb_cemo05'].includes(config.expectedDb ?? '')) {
  throw new Error('Approval setup read requires a guarded lane B rules or CEMO05 clone.')
}
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `approval-setup-${name}`, config }).result.trim()
const users = read(`SELECT coalesce(json_agg(json_build_object('login',ua.login,'realm',ua.realm,'status',ua.status,'roles',coalesce((SELECT json_agg(r.code ORDER BY r.code) FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=ua.id AND ur.valid_from<=DATE '2026-10-16' AND (ur.valid_to IS NULL OR ur.valid_to>DATE '2026-10-16')),'[]'::json),'externalClientId',eul.client_id,'externalOffboardedAt',eul.offboarded_at::text) ORDER BY ua.login),'[]'::json)::text FROM user_account ua LEFT JOIN external_user_link eul ON eul.user_account_id=ua.id WHERE ua.login LIKE 'QA-CEMO05-%' OR ua.login LIKE 'QA-GFVB-RULES-%'`, 'users-and-roles')
const chainCount = Number(read(`SELECT count(*)::text FROM approval_chain`, 'chain-count'))
const may08Records = JSON.parse(read(`SELECT coalesce(json_agg(json_build_object('personId',ar.person_id,'contractId',ar.employment_contract_id,'siteId',ar.site_id,'departmentId',ar.department_id,'entryDate',ar.entry_date::text,'seconds',ar.payable_seconds,'voided',ar.voided_by_reattribution,'status',ar.status) ORDER BY ar.created_at),'[]'::json)::text FROM attendance_record ar JOIN site s ON s.id=ar.site_id WHERE s.name_ar='سمنترا — الراجحي' AND ar.entry_date=DATE '2026-05-08'`, 'may08-attendance')) as unknown
const output = { database: config.expectedDb, users: JSON.parse(users || '[]') as unknown, approvalChainCount: chainCount, may08Records }
writeFileSync(path.join(config.runDir, 'data/approval-setup.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`Approval setup ${JSON.stringify({ database: output.database, users: (output.users as unknown[]).length, chains: output.approvalChainCount, may08RecordCount: (output.may08Records as unknown[]).length })}\n`)
