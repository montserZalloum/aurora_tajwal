import { beforeEach, describe, expect, it } from 'vitest'
import { MASKED_VALUE, createAuthService, project, type ScopeContext } from '../../src/kernel/iam/index.js'
import { ROLES } from './matrix.js'
import { fieldRowsForShard, permissionRowsForShard, type MatrixShardName } from './matrix-shards.js'
import { SECRET_TEXT, SOURCE_ROWS, signIn } from './matrix-harness.js'

/** Register one module-prefix shard while keeping one seeded sign-in per test. */
export function registerMatrixShard(shard: MatrixShardName): void {
  describe.each([...ROLES])('%s', (role) => {
    let ctx: ScopeContext

    beforeEach(async () => {
      ctx = await signIn(role)
    })

    it.each(permissionRowsForShard(shard).filter((row) => row.role === role))(
      '$permission → $expect',
      ({ permission, expect: outcome }) => {
        expect(createAuthService().can(ctx.principal, permission)).toBe(outcome === 'allow')
      },
    )

    it.each(fieldRowsForShard(shard).filter((row) => row.role === role))(
      '$entity.$field → $expect',
      ({ entity, field, key, expect: want }) => {
        const source = SOURCE_ROWS[entity]
        const projected = project(entity, source.row, ctx)
        const secret = SECRET_TEXT[key]!

        if (want === 'visible') {
          expect(projected[field]).toEqual(source.row[field])
          expect(JSON.stringify(projected)).toContain(secret)
        }

        if (want === 'masked') {
          // The bullet string is what the UI renders. The second assertion is the one
          // that matters: server-side projection means the value never reaches the
          // client, so there is no un-masking path to find — not in a sibling key, not in
          // a metadata envelope, not anywhere in the serialized response.
          expect(projected[field]).toBe(MASKED_VALUE)
          expect(JSON.stringify(projected), 'the masked value leaked into the response').not.toContain(
            secret,
          )
        }

        if (want === 'hidden') {
          expect(Object.hasOwn(projected, field), 'a hidden field must not have a key').toBe(false)
          expect(JSON.stringify(projected)).not.toContain(secret)
        }

        // A projection that returns an empty object satisfies "masked" and "hidden"
        // while breaking every screen, so the ordinary neighbour must survive.
        expect(projected[source.neighbour]).toEqual(source.row[source.neighbour])
      },
    )
  })
}
