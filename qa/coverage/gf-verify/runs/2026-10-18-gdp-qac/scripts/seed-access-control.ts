import { loadEnv } from '../../../../../../api/src/platform/env.js'
import { closePool } from '../../../../../../api/src/platform/db/pool.js'
import {
  seedFieldVisibility,
  seedPermissions,
  seedRolePermissions,
  seedRoles,
} from '../../../../../../api/db/seed/access-control.js'

loadEnv()
try {
  await seedRoles()
  await seedPermissions()
  await seedRolePermissions()
  await seedFieldVisibility()
  process.stdout.write('GDP-QAC access-control seed loaded.\n')
} finally {
  await closePool()
}
