import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common'
import { loginSchema } from '@tajwal/contracts'
import type { HttpRequest, HttpResponse } from '../../platform/http/http-request.js'
import { Public, SESSION_COOKIE } from '../../platform/http/session.guard.js'
import { createAuthService } from './index.js'
import type { MeResponse } from './index.js'
import { SelfService } from '../../platform/http/permission.guard.js'

/**
 * `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` (spec §4).
 *
 * This controller was missing for most of phase 0, and how it went missing is worth
 * recording. The IAM lane built `login`, `logout` and `me` on AuthService and left
 * the HTTP route to the platform lane, on the grounds that registering a controller
 * means touching the interceptor chain. The platform lane scoped itself to the
 * endpoints its own three gate specs exercised, and those specs test the SERVICE
 * directly. Each lane deferred to the other, both were individually right, 820 tests
 * passed, and nobody could log in.
 *
 * `auth-gate.spec.ts` exists so that cannot recur: it goes over HTTP, because a
 * service that authenticates correctly behind no route authenticates nobody.
 */
@Controller('auth')
export class AuthController {
  /**
   * Public by necessity: this is where a session comes from, so it cannot be behind
   * one. Everything else in the system is.
   */
  @Public()
  @Post('login')
  async login(
    @Body() body: unknown,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<{ user: MeResponse['user']; realm: MeResponse['realm'] }> {
    // The same Zod schema the login form validates with (CONVENTIONS §6). One
    // schema, so the form cannot start accepting what the endpoint rejects.
    const input = loginSchema.parse(body)

    const session = await createAuthService().login(input, {
      ip: request.ip,
      userAgent:
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent']
          : undefined,
    })

    response.cookie(SESSION_COOKIE, session.id, {
      httpOnly: true,
      signed: true,
      sameSite: 'lax',
      // Secure in production only: a dev machine on http:// would otherwise set a
      // cookie the browser refuses to send back, and the failure looks like a login
      // that silently does nothing.
      secure: process.env.NODE_ENV === 'production',
      expires: new Date(session.expiresAt),
      path: '/',
    })

    const me = await createAuthService().me(session.id)
    return { user: me.user, realm: me.realm }
  }

  /**
   * Revokes the session ROW and clears the cookie. The row is the truth (PD-3), so
   * logging out takes effect immediately rather than when a token happens to expire
   * — which matters on the day somebody is offboarded.
   */
  @Public()
  @Post('logout')
  async logout(
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<{ ok: true }> {
    const sessionId = request.signedCookies?.[SESSION_COOKIE]
    if (typeof sessionId === 'string' && sessionId !== '') {
      await createAuthService().logout(sessionId)
    }
    response.clearCookie(SESSION_COOKIE, { path: '/' })
    return { ok: true }
  }

  /**
   * The shell's bootstrap: the sidebar, the status bar and every disabled control
   * are drawn from this one answer. If it over-reports, a user is shown screens they
   * cannot use and files a bug against the wrong thing.
   *
   * Not `@Public()` — a 401 here is the ordinary first second of a working day, and
   * the client's AuthBoundary reads it as "show the login screen".
   */
  @SelfService()
  @Get('me')
  async me(@Req() request: HttpRequest): Promise<MeResponse> {
    const sessionId = request.signedCookies?.[SESSION_COOKIE] as string
    return createAuthService().me(sessionId)
  }
}
