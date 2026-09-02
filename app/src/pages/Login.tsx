import { useId } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { loginSchema, REALMS, type LoginInput } from '@tajwal/contracts'
import { Loader2, Lock, LogIn as LogInIcon } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Field, Input, Select } from '../ui/Field'
import { ApiError } from '../api/client'
import { useLogin, REALM_LABEL_AR } from '../api/auth'

/**
 * The login screen (spec §5). Rendered by `AuthBoundary` in place of the whole
 * shell when the session is not established — it replaces the app, it is not a
 * route inside it, so there is no sidebar, no `<Page>` frame here.
 *
 * Desktop density (DS-10), RTL (DS-50), Arabic micro-labels without
 * `uppercase`/`tracking-widest` (PRD §6.0(4)). The form carries an accessible
 * name — `aria-labelledby` on the heading — because the boundary's test finds
 * it by `getByRole('form', { name: /تسجيل الدخول/ })`.
 *
 * Validated with `loginSchema` from `@tajwal/contracts` — the SAME schema
 * `POST /auth/login` validates the body with (CONVENTIONS §6). The error
 * *text* shown here is still ours and stays Arabic; only the validation
 * *rules* (required, max length, which realms exist) come from the schema.
 */
export default function Login() {
  const headingId = useId()
  const login = useLogin()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { realm: 'staff', login: '', password: '' },
  })

  const onSubmit = handleSubmit((values) => {
    login.mutate(values)
  })

  const pending = login.isPending || isSubmitting

  return (
    <div className="h-screen w-screen flex items-center justify-center bg-slate-100 p-4">
      <Card className="w-full max-w-sm">
        <form aria-labelledby={headingId} onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <div className="text-center">
            <div className="mx-auto mb-2 w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h1 id={headingId} className="text-sm font-bold text-slate-800">تسجيل الدخول</h1>
            <p className="text-[11px] text-slate-500 mt-0.5">نظام تجوال — الدوام والرواتب والفوترة</p>
          </div>

          <Field label="النطاق">
            <Select {...register('realm')}>
              {REALMS.map((r) => (
                <option key={r} value={r}>{REALM_LABEL_AR[r]}</option>
              ))}
            </Select>
          </Field>

          <Field label="اسم المستخدم" required error={errors.login && 'اسم المستخدم مطلوب'}>
            <Input {...register('login')} autoComplete="username" autoFocus />
          </Field>

          <Field label="كلمة المرور" required error={errors.password && 'كلمة المرور مطلوبة'}>
            <Input type="password" {...register('password')} autoComplete="current-password" />
          </Field>

          {login.isError && (
            <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2">
              {loginErrorMessage(login.error)}
            </div>
          )}

          <Button type="submit" variant="primary" disabled={pending} className="justify-center mt-1">
            {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogInIcon className="w-3.5 h-3.5" />}
            دخول
          </Button>
        </form>
      </Card>
    </div>
  )
}

function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.messageAr || error.messageEn || 'تعذّر تسجيل الدخول'
  }
  return 'تعذّر تسجيل الدخول'
}
