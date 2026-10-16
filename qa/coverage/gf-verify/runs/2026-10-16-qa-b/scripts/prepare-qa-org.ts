import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const seedTargets: Record<string, { suffix: string; prefix: string; departmentHead: boolean }> = {
  tajwal_qa_gfvb_rules: { suffix: 'rules', prefix: 'QA-GFVB-RULES', departmentHead: true },
  tajwal_qa_gfvb_cemo05: { suffix: 'cemo05', prefix: 'QA-GFVB-CEMO05', departmentHead: true },
  tajwal_qa_gfvb_shutdown: { suffix: 'shutdown', prefix: 'QA-GFVB-SHUTDOWN', departmentHead: true },
  tajwal_qa_gfvb_g61: { suffix: 'g61', prefix: 'QA-GFVB-G61', departmentHead: false },
  tajwal_qa_gfvb_g74: { suffix: 'g74', prefix: 'QA-GFVB-G74', departmentHead: false },
  tajwal_qa_gfvb_g74closed: { suffix: 'g74closed', prefix: 'QA-GFVB-G74', departmentHead: false },
}
const target = seedTargets[config.expectedDb ?? '']
if (!target) throw new Error('QA seed manifest requires an allowlisted GF lane B clone.')
const raw = readonlyQuery(
  `SELECT json_build_object('legalEntityId',s.legal_entity_id,'clientId',c.id,'siteId',s.id,'departmentId',d.id)::text
     FROM site s JOIN client c ON c.id=s.client_id AND c.legal_entity_id=s.legal_entity_id
     JOIN department d ON d.site_id=s.id AND d.legal_entity_id=s.legal_entity_id
    WHERE s.archived_at IS NULL AND d.closed_on IS NULL
    ORDER BY c.name_ar,s.name_ar,d.name_ar,c.id,s.id,d.id LIMIT 1`,
  { name: 'g74-seed-qa-org-readback', config },
)
const organization = JSON.parse(raw.result.trim()) as { legalEntityId?: string; clientId?: string; siteId?: string; departmentId?: string }
if (!organization.legalEntityId || !organization.clientId || !organization.siteId || !organization.departmentId) {
  throw new Error('G-74 clone has no active persisted client/site/department hierarchy for its QA seed manifest.')
}
const manifest = { ...organization, prefix: target.prefix, ...(target.departmentHead ? { compositePersonas: ['department_head'] } : {}) }
writeFileSync(path.join(config.runDir, 'qa-org.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(config.runDir, `data/seed-qa-org-${target.suffix}.json`), `${JSON.stringify({ database: config.expectedDb, manifest, sqlEvidence: raw.path }, null, 2)}\n`, { mode: 0o600 })
if (target.suffix === 'g74') {
  const suffix = config.expectedDb === 'tajwal_qa_gfvb_g74closed' ? 'closed' : 'baseline'
  writeFileSync(path.join(config.runDir, `data/g74-seed-qa-org-${suffix}.json`), `${JSON.stringify({ database: config.expectedDb, manifest, sqlEvidence: raw.path }, null, 2)}\n`, { mode: 0o600 })
}
process.stdout.write(`Prepared QA seed manifest for ${config.expectedDb}; hierarchy IDs came from a read-only database read.\n`)
