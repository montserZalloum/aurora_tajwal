import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createPersonSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createTestApp, type TestApp } from '../support/app.js'

type Operation = Record<string, unknown> & { requestBody?: { content?: { 'application/json'?: { schema?: Record<string, unknown> } } } }
type Document = { info: { version: string }; paths: Record<string, Record<string, Operation>> }

describe('published OpenAPI document', () => {
  let app: TestApp
  let document: Document

  beforeAll(async () => {
    app = await createTestApp()
    const response = await app.anonymous().get('/api/openapi.json')
    expect(response.status, response.text).toBe(200)
    document = response.body as Document
  })

  afterAll(async () => app?.close())

  it('describes every registered Express route and uses the package version', () => {
    const instance = app.nest.getHttpAdapter().getInstance() as Record<string, unknown>
    const router = (instance['router'] ?? instance['_router']) as { stack: Array<Record<string, unknown>> }
    const missing: string[] = []
    for (const layer of router.stack) {
      const route = layer['route'] as { path: string; methods: Record<string, boolean> } | undefined
      if (!route) continue
      const path = route.path.replace(/:([A-Za-z_][\w]*)/g, '{$1}')
      for (const [method, enabled] of Object.entries(route.methods)) {
        if (enabled && !document.paths[path]?.[method]) missing.push(`${method.toUpperCase()} ${path}`)
      }
    }
    expect(missing).toEqual([])
    const pkgPath = fileURLToPath(new URL('../../package.json', import.meta.url))
    expect(document.info.version).toBe((JSON.parse(readFileSync(pkgPath, 'utf8')) as { version: string }).version)
  })

  it('uses the actual POST /persons contract for its request body', () => {
    const schema = document.paths['/api/persons']?.['post']?.requestBody?.content?.['application/json']?.schema
    const contract = z.toJSONSchema(createPersonSchema, { target: 'openapi-3.0' })
    expect(schema).toMatchObject({
      type: contract.type,
      required: contract.required,
      properties: contract.properties,
    })
  })

  it('describes session protection and the shared error envelope', () => {
    expect(document.paths['/api/auth/login']?.['post']?.['security']).toEqual([])
    expect(document.paths['/api/persons']?.['post']?.['security']).toEqual([{ sessionCookie: [] }])
    const components = (document as unknown as { components: { schemas: Record<string, unknown> } }).components
    expect(components.schemas['ErrorEnvelope']).toMatchObject({
      required: ['code', 'message_ar', 'message_en', 'details', 'trace_id'],
    })
  })
})
