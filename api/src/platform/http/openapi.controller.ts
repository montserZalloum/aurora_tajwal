import { existsSync, readFileSync } from 'node:fs'
import { Controller, Get, RequestMethod } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js'
import { HttpAdapterHost, ModulesContainer } from '@nestjs/core'
import { z, type ZodType } from 'zod'
import { IS_PUBLIC_KEY, Public } from './session.guard.js'
import { ZOD_BODY_SCHEMA } from './validation.pipe.js'

type Operation = Record<string, unknown>
type Document = {
  openapi: string
  info: { title: string; version: string }
  components: Record<string, unknown>
  paths: Record<string, Record<string, Operation>>
}

// Source and compiled output sit one directory apart; both must read the API package.
const packageFile = [
  new URL('../../../package.json', import.meta.url),
  new URL('../../../../package.json', import.meta.url),
].find(existsSync)
if (!packageFile) throw new Error('API package.json is missing')
const version = (JSON.parse(readFileSync(packageFile, 'utf8')) as { version: string }).version

function routePaths(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  return ['']
}

type RouteContract = { body?: ZodType; query?: ZodType; isPublic: boolean; status?: number }

function routeContracts(modules: ModulesContainer): Map<string, RouteContract> {
  const contracts = new Map<string, RouteContract>()
  for (const module of modules.values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.instance as object | undefined
      if (!controller) continue
      const type = controller.constructor
      const prototype = Object.getPrototypeOf(controller) as Record<string, unknown>
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name]
        if (typeof handler !== 'function') continue
        const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined
        if (requestMethod === undefined) continue
        const method = RequestMethod[requestMethod]?.toLowerCase()
        if (!method) continue
        const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, type, name) as
          | Record<string, { pipes?: unknown[] }>
          | undefined
        const schemaFor = (kind: string): ZodType | undefined =>
          Object.entries(args ?? {}).find(([key]) => key.startsWith(`${kind}:`))?.[1]
            .pipes?.map((pipe) => (pipe as Record<symbol, unknown>)[ZOD_BODY_SCHEMA])
            .find((candidate): candidate is ZodType => candidate instanceof z.ZodType)
        const contract: RouteContract = {
          body: schemaFor('3'),
          query: schemaFor('4'),
          isPublic: Boolean(Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, type)),
          status: Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined,
        }
        for (const classPath of routePaths(Reflect.getMetadata(PATH_METADATA, type))) {
          for (const methodPath of routePaths(Reflect.getMetadata(PATH_METADATA, handler))) {
            const path = `/api/${[classPath, methodPath].filter(Boolean).join('/')}`
              .replaceAll(/\/+/g, '/').replace(/\/$/, '')
              .replace(/:([A-Za-z_][\w]*)/g, '{$1}')
            contracts.set(`${method} ${path}`, contract)
          }
        }
      }
    }
  }
  return contracts
}

/** The Express table is the authority: a new registered route appears automatically. */
function documentFor(adapter: HttpAdapterHost, modules: ModulesContainer): Document {
  const instance = adapter.httpAdapter.getInstance() as Record<string, unknown>
  const router = (instance['router'] ?? instance['_router']) as { stack?: unknown[] } | undefined
  const contracts = routeContracts(modules)
  const paths: Document['paths'] = {}
  for (const layer of (router?.stack ?? []) as Array<Record<string, unknown>>) {
    const route = layer['route'] as { path?: unknown; methods?: Record<string, boolean> } | undefined
    if (typeof route?.path !== 'string') continue
    const path = route.path.replace(/:([A-Za-z_][\w]*)/g, '{$1}')
    for (const [method, enabled] of Object.entries(route.methods ?? {})) {
      if (!enabled) continue
      const parameters = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => ({
        name: match[1], in: 'path', required: true, schema: { type: 'string' },
      }))
      const contract = contracts.get(`${method} ${path}`)
      const querySchema = contract?.query && z.toJSONSchema(contract.query, { target: 'openapi-3.0', unrepresentable: 'any' })
      const queryProperties = querySchema?.properties ?? {}
      const queryParameters = Object.entries(queryProperties).map(([name, schema]) => ({
        name, in: 'query', required: querySchema?.required?.includes(name) ?? false, schema,
      }))
      const operation: Operation = {
        operationId: `${method}_${path.replace(/[^A-Za-z0-9]+/g, '_')}`,
        parameters: [...parameters, ...queryParameters],
        responses: {
          [String(contract?.status ?? (method === 'post' ? 201 : 200))]: { description: 'Success' },
          '400': { description: 'Invalid request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '401': { description: 'Session required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '422': { description: 'Validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        },
        security: contract?.isPublic ? [] : [{ sessionCookie: [] }],
      }
      if (contract?.body) {
        operation['requestBody'] = {
          required: true,
          content: { 'application/json': { schema: z.toJSONSchema(contract.body, { target: 'openapi-3.0', unrepresentable: 'any' }) } },
        }
      }
      ;(paths[path] ??= {})[method] = operation
    }
  }
  return {
    openapi: '3.0.3',
    info: { title: 'Tajwal API', version },
    components: {
      securitySchemes: { sessionCookie: { type: 'apiKey', in: 'cookie', name: 'tajwal_session' } },
      schemas: { ErrorEnvelope: { type: 'object',
        required: ['code', 'message_ar', 'message_en', 'details', 'trace_id'],
        properties: {
          code: { type: 'string' }, message_ar: { type: 'string' }, message_en: { type: 'string' },
          details: { type: 'object', additionalProperties: true }, trace_id: { type: 'string' },
        },
      } },
    },
    paths,
  }
}

/** Public API document built from registered routes and their Zod validation pipes. */
@Controller('openapi.json')
export class OpenApiController {
  private cached?: Document

  constructor(
    private readonly adapter: HttpAdapterHost,
    private readonly modules: ModulesContainer,
  ) {}

  @Public()
  @Get()
  document(): Document {
    return this.cached ??= documentFor(this.adapter, this.modules)
  }
}
