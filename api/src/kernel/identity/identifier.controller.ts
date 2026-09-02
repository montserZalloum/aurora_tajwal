import { Body, Controller, NotFoundException, Param, Put, Req } from '@nestjs/common'
import {
  updateIdentifierValiditySchema,
  type PersonIdentifierRow,
  type UpdateIdentifierValidityInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createIdentifierService } from './index.js'

/**
 * `PUT /api/identifiers/{id}` — VALIDITY ONLY (spec §4). A badge's kind, value or
 * scope are never edited in place: reassigning one is closing this row and opening
 * a new one, which is what lets the previous holder's history keep resolving.
 */
@Controller('identifiers')
export class IdentifierController {
  @RequirePermission('identity.identifier.update')
  @Put(':id')
  async updateValidity(
    @Param('id') id: string,
    @Body(zodBody(updateIdentifierValiditySchema)) body: UpdateIdentifierValidityInput,
    @Req() request: HttpRequest,
  ): Promise<PersonIdentifierRow> {
    try {
      return await createIdentifierService().updateValidity(id, body, requestScope(request))
    } catch (error) {
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
  }
}
