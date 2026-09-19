import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, KeyRound, Loader2, UserCheck } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Field, Input } from '../ui/Field'
import { ApiError } from '../api/client'
import { useAcceptInvitation } from '../api/users'

const MIN_PASSWORD_LENGTH = 12

/**
 * The public half of the invitation flow (spec §2.5's `acceptInvitationSchema`) —
 * `AuthBoundary` renders this in place of `<Login/>`, unauthenticated, for anyone who
 * opens an invitation link: the account has no password until this call sets one, and
 * the token IS the authentication (`POST /users/{id}/accept-invitation` is `@Public()`).
 *
 * `u`/`t` ride the URL as query params rather than a route `:param`, because this page
 * is reached OUTSIDE `<Routes>` — there is no matched `<Route>` to parse a path segment
 * from (`buildInvitationLink`, `../lib/invitation-link.ts`, is the one place that shape
 * is decided).
 *
 * Accepting does not start a session (the endpoint returns a `UserRow`, not a cookie):
 * the invited user still logs in afterward through the ordinary form, with the login the
 * admin invited them under and the password set here.
 */
export default function AcceptInvitation() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const userId = params.get('u')
  const token = params.get('t')

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [touched, setTouched] = useState(false)

  const accept = useAcceptInvitation()

  if (!userId || !token) {
    return (
      <Shell>
        <div className="text-center">
          <h1 className="text-sm font-bold text-slate-800">رابط غير صالح</h1>
          <p className="text-[11px] text-slate-500 mt-1">
            هذا الرابط ناقص أو غير صحيح. تأكد من نسخه كاملاً من الرسالة التي وصلتك، أو
            اطلب من المسؤول إعادة إرسال الدعوة.
          </p>
        </div>
      </Shell>
    )
  }

  if (accept.isSuccess) {
    return (
      <Shell>
        <div className="text-center flex flex-col items-center gap-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-600" />
          <h1 className="text-sm font-bold text-slate-800">تم تفعيل الحساب</h1>
          <p className="text-[11px] text-slate-500">
            يمكنك الآن تسجيل الدخول باستخدام اسم المستخدم وكلمة المرور التي حددتها.
          </p>
          <Button variant="primary" className="justify-center mt-1 w-full" onClick={() => navigate('/', { replace: true })}>
            الذهاب لتسجيل الدخول
          </Button>
        </div>
      </Shell>
    )
  }

  const passwordTooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH
  const mismatch = touched && confirm.length > 0 && password !== confirm
  const canSubmit = password.length >= MIN_PASSWORD_LENGTH && password === confirm

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (!canSubmit || !userId || !token) return
    accept.mutate({ userId, token, password })
  }

  return (
    <Shell>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3" aria-labelledby="accept-invitation-heading">
        <div className="text-center">
          <div className="mx-auto mb-2 w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center">
            <UserCheck className="w-5 h-5" />
          </div>
          <h1 id="accept-invitation-heading" className="text-sm font-bold text-slate-800">تفعيل الحساب</h1>
          <p className="text-[11px] text-slate-500 mt-0.5">حدّد كلمة مرور لإكمال قبول الدعوة</p>
        </div>

        <Field
          label="كلمة المرور الجديدة"
          required
          error={passwordTooShort ? `12 حرفاً على الأقل (الحالي: ${password.length})` : undefined}
        >
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
          />
        </Field>

        <Field label="تأكيد كلمة المرور" required error={mismatch ? 'كلمتا المرور غير متطابقتين' : undefined}>
          <Input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            onBlur={() => setTouched(true)}
            autoComplete="new-password"
          />
        </Field>

        {accept.isError && (
          <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2">
            {acceptErrorMessage(accept.error)}
          </div>
        )}

        <Button type="submit" variant="primary" disabled={accept.isPending} className="justify-center mt-1">
          {accept.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
          تفعيل الحساب
        </Button>
      </form>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-screen w-screen flex items-center justify-center bg-slate-100 p-4">
      <Card className="w-full max-w-sm">{children}</Card>
    </div>
  )
}

function acceptErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.messageAr || error.messageEn || 'تعذّر تفعيل الحساب'
  }
  return 'تعذّر تفعيل الحساب'
}
