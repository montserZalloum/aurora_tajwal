import { z } from 'zod'

/**
 * The login payload, shared by the form and the endpoint that validates it
 * (CONVENTIONS §6: forms use React Hook Form + the Zod schema from
 * packages/contracts — the SAME schema the API validates with).
 *
 * One schema rather than two is the point. Two drift, and the way they drift is
 * that the client stops sending something the server still requires, or accepts
 * something the server will reject — which the user experiences as a form that
 * submits and then fails for no visible reason.
 */
export const REALMS = ['staff', 'external'] as const
export type Realm = (typeof REALMS)[number]

export const loginSchema = z.object({
  realm: z.enum(REALMS),
  /** The account name within its realm. `user_account` is UNIQUE (realm, login). */
  login: z.string().min(1).max(120),
  password: z.string().min(1).max(512),
})

export type LoginInput = z.infer<typeof loginSchema>

const AUTH_SCOPE_KINDS = ['legal_entity', 'client', 'site', 'department', 'work_package'] as const

/** `GET /auth/me`: the shell receives role codes and their human names together. */
export const authMeResponseSchema = z.strictObject({
  user: z.strictObject({
    id: z.string().min(1),
    login: z.string().min(1),
    display_name: z.string().min(1),
  }),
  realm: z.enum(REALMS),
  roles: z.array(z.string().min(1)),
  /** Added beside role codes so older clients can continue to parse a bootstrap response. */
  role_names_ar: z.array(z.string().min(1)).optional(),
  permissions: z.array(z.string().min(1)),
  scopes: z.array(
    z.strictObject({
      kind: z.enum(AUTH_SCOPE_KINDS),
      ref: z.string().min(1),
    }),
  ),
  field_visibility: z.record(z.string(), z.record(z.string(), z.enum(['visible', 'masked', 'hidden']))),
})
export type AuthMeResponse = z.infer<typeof authMeResponseSchema>
