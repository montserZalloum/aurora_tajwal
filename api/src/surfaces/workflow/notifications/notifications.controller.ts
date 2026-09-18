import { Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  notificationsQuerySchema,
  type NotificationsQuery,
  type NotificationsResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createNotificationService } from '../notifications.factories.js'

/**
 * `/api/notifications` — N-1 (spec §4, §2.11; PD-454). The recipient is ALWAYS the
 * session's own user — every route reads it off `requestScope(request).principal`, and
 * NO route accepts a `user_id`/recipient parameter (PRD §7.3: "an external session sees
 * only its own — the recipient predicate, never a filter the UI applies").
 *
 * Permission codes are OR-ed (PD-454): every staff role reaches these through
 * `workflow.notification.read`/`.update`; the external realm can only ever satisfy a
 * `portals.*` code (PD-34), so `portals.client.view` stands in for it on both the read
 * and the two writes.
 *
 * A FRESH SERVICE PER REQUEST — `operations/classification`'s own precedent
 * (`classification.controller.ts`'s header): `createTestApp()` compiles the whole
 * `AppModule` per spec file, so a factory resolved at construction time would take every
 * spec down at bootstrap while this controller's own lane is unfinished.
 */
@Controller('notifications')
export class NotificationsController {
  @RequirePermission('workflow.notification.read', 'portals.client.view')
  @Get()
  async list(
    @Query(zodBody(notificationsQuerySchema)) query: NotificationsQuery,
    @Req() request: HttpRequest,
  ): Promise<NotificationsResponse> {
    const { principal } = requestScope(request)
    return createNotificationService().list(query, principal.userAccountId)
  }

  @RequirePermission('workflow.notification.update', 'portals.client.view')
  @Post(':id/read')
  @HttpCode(200)
  async markRead(@Param('id') id: string, @Req() request: HttpRequest): Promise<Record<string, never>> {
    const { principal } = requestScope(request)
    try {
      await createNotificationService().markRead(id, principal.userAccountId)
    } catch (error) {
      // The recipient predicate — never a 403, a 404: the row is not this session's
      // (`does not exist for this recipient`, service.ts) reads the same as a missing id.
      if (error instanceof Error && error.message.includes('does not exist')) {
        throw new NotFoundException(error.message)
      }
      throw error
    }
    return {}
  }

  @RequirePermission('workflow.notification.update', 'portals.client.view')
  @Post('read-all')
  @HttpCode(200)
  async markAllRead(@Req() request: HttpRequest): Promise<Record<string, never>> {
    const { principal } = requestScope(request)
    await createNotificationService().markAllRead(principal.userAccountId)
    return {}
  }
}
