/**
 * The invitation link's shape — the one thing three places must agree on:
 * `InvitationLinkModal` builds it, `AuthBoundary` recognises the path before there is
 * any session to route on, and `AcceptInvitation` reads the two params back.
 *
 * The token rides in the URL rather than in a path segment because `AcceptInvitation`
 * is reached OUTSIDE `<Routes>` (`AuthBoundary` renders it directly, unauthenticated —
 * there is no matched `<Route>` to parse a `:param` from), and `useSearchParams` reads
 * `location.search` regardless of whether anything matched.
 */
export const ACCEPT_INVITATION_PATH = '/accept-invitation'

export function buildInvitationLink(userId: string, token: string): string {
  const params = new URLSearchParams({ u: userId, t: token })
  return `${window.location.origin}${window.location.pathname}#${ACCEPT_INVITATION_PATH}?${params.toString()}`
}
