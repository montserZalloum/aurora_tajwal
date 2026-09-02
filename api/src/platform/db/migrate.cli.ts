import { fileURLToPath } from 'node:url'
import { loadEnv } from '../env.js'
import { dbConfig } from './config.js'
import { migrate } from './migrate.js'

const dir = fileURLToPath(new URL('../../../db/migrations', import.meta.url))
loadEnv()
const config = dbConfig()

const { applied } = await migrate({
  ownerUrl: config.ownerUrl,
  appRole: config.appRole,
  appPassword: config.appPassword,
  dir,
  log: (m) => console.log(m),
})

if (applied.length) console.log(`${applied.length} migration(s) applied`)
