import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** BD-A06: the production topology must have a buildable API context. */
describe('production API image', () => {
  it('provides the Dockerfile named by the Compose API build context', () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url))
    const compose = readFileSync(new URL('../../../../docker-compose.prod.yml', import.meta.url), 'utf8')
    const apiService = compose.split('\n  api:\n')[1]?.split('\n  nginx:\n')[0] ?? ''
    expect(apiService).toMatch(/build:\s*\n\s*context:\s*\./)
    expect(apiService).toMatch(/dockerfile:\s*api\/Dockerfile/)
    expect(existsSync(`${root}/api/Dockerfile`), 'api/Dockerfile is required by Compose').toBe(true)
  })
})
