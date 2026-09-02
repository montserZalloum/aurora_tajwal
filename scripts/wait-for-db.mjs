// Blocks until the dev and test databases accept connections, so `pnpm db:up`
// is a synchronous precondition for `pnpm db:migrate` and the test harness.
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

const container = 'tajwal-postgres'
const user = process.env.POSTGRES_USER ?? 'tajwal'
const databases = [process.env.POSTGRES_DB ?? 'tajwal_dev', 'tajwal_test']
const deadline = Date.now() + 90_000

function ready(db) {
  try {
    execFileSync('docker', ['exec', container, 'pg_isready', '-U', user, '-d', db], {
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

while (Date.now() < deadline) {
  if (databases.every(ready)) {
    console.log(`postgres ready: ${databases.join(', ')}`)
    process.exit(0)
  }
  await sleep(1000)
}

console.error(`postgres not ready after 90s (container ${container}, databases ${databases.join(', ')})`)
process.exit(1)
