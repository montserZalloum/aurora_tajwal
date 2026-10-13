import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { loadEnv } from '../../../src/platform/env.js'
import { closePool } from '../../../src/platform/db/pool.js'
import { seedQaUsers } from './users.js'

const orgSchema = z.object({
  legalEntityId: z.string().trim().min(1),
  clientId: z.string().trim().min(1),
  siteId: z.string().trim().min(1),
  departmentId: z.string().trim().min(1),
  prefix: z.string().regex(/^QA(?:-[A-Z0-9]+)*$/).optional(),
}).strict()

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  loadEnv()
  const manifest = process.argv[2]
  if (!manifest) throw new Error('Usage: pnpm -C api db:seed:qa /absolute/path/to/qa-org.json')
  if (!process.env.DATABASE_URL || !process.env.QA_EXPECTED_DB || !/^tajwal_qa_[a-z0-9_]+$/.test(process.env.QA_EXPECTED_DB)) {
    throw new Error('DATABASE_URL and QA_EXPECTED_DB naming an isolated tajwal_qa_* database are required')
  }
  seedQaUsers(orgSchema.parse(JSON.parse(await readFile(manifest, 'utf8'))))
    .then((accounts) => console.log(JSON.stringify(accounts, null, 2)))
    .catch((error: unknown) => { console.error(error); process.exitCode = 1 })
    .finally(closePool)
}
