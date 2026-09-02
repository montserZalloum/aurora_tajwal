import { Controller, Get } from '@nestjs/common'
import { Public } from './session.guard.js'

/**
 * `GET /api/openapi.json` (spec §4). A minimal, valid OpenAPI 3.0 document —
 * generating the full surface from the Zod contracts (`nestjs-zod`, per
 * CONVENTIONS §2) is later work; this endpoint exists now so the route is real
 * and public before that generation lands, rather than 404ing until it does.
 */
@Controller('openapi.json')
export class OpenApiController {
  @Public()
  @Get()
  document(): Record<string, unknown> {
    return {
      openapi: '3.0.3',
      info: { title: 'Tajwal API', version: '0.0.0' },
      paths: {},
    }
  }
}
