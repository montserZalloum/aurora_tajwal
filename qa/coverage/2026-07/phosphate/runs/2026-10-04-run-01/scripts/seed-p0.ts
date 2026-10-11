import { seedThrough } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/api/db/seed/index.ts'
import { closeOwnerPool } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/api/db/seed/owner-pool.ts'
import { closePool } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/api/src/platform/db/pool.ts'

await seedThrough('p0')
await closePool()
await closeOwnerPool()
process.stdout.write('Seeded through p0 only: roles, accounts, permissions, catalogues and rule defaults; no client or Phosphate rows.\n')
