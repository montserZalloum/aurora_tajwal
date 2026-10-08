import { useId } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { loginSchema, REALMS, type LoginInput } from '@tajwal/contracts'
import { Briefcase, HardHat, Loader2, Lock, LogIn as LogInIcon, Receipt, ShieldCheck, UserCheck } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Field, Input, Select } from '../ui/Field'
import { ApiError } from '../api/client'
import { useLogin, REALM_LABEL_AR } from '../api/auth'
import { TESTIDS } from '../testids'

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
 *
 * The seeded-account quick-login buttons below are dev-only: gated on
 * `import.meta.env.DEV` so `vite build` tree-shakes both the buttons and the
 * `VITE_DEV_*` credentials they read out of the production bundle. Two accounts,
 * because E-7 needs both: super_admin captures and submits the draft, and only
 * `hr` may approve it (`identity.onboarding.approve`).
 */

type DevAccount = { label: string; icon: typeof ShieldCheck; testId: string; login?: string; password?: string }

const DEV_ACCOUNTS: readonly DevAccount[] = [
  {
    label: 'دخول كمشرف عام (تجريبي)',
    icon: ShieldCheck,
    testId: TESTIDS.login.devSuperAdmin,
    login: import.meta.env.VITE_DEV_SUPERADMIN_LOGIN as string | undefined,
    password: import.meta.env.VITE_DEV_SUPERADMIN_PASSWORD as string | undefined,
  },
  {
    label: 'دخول كموارد بشرية (تجريبي)',
    icon: UserCheck,
    testId: TESTIDS.login.devHr,
    login: import.meta.env.VITE_DEV_HR_LOGIN as string | undefined,
    password: import.meta.env.VITE_DEV_HR_PASSWORD as string | undefined,
  },
  {
    label: 'دخول كرئيس قسم — م. خلدون المجالي (تجريبي)',
    icon: Briefcase,
    testId: TESTIDS.login.devDeptHead,
    login: import.meta.env.VITE_DEV_DEPT_HEAD_LOGIN as string | undefined,
    password: import.meta.env.VITE_DEV_DEPT_HEAD_PASSWORD as string | undefined,
  },
  {
    label: 'دخول كمشرف موقع — سامي العبادي (تجريبي)',
    icon: HardHat,
    testId: TESTIDS.login.devSiteSupervisor,
    login: import.meta.env.VITE_DEV_SITE_SUPERVISOR_LOGIN as string | undefined,
    password: import.meta.env.VITE_DEV_SITE_SUPERVISOR_PASSWORD as string | undefined,
  },
  {
    label: 'دخول كمحاسب فوترة — فادي النسور (تجريبي)',
    icon: Receipt,
    testId: TESTIDS.login.devBilling,
    login: import.meta.env.VITE_DEV_BILLING_LOGIN as string | undefined,
    password: import.meta.env.VITE_DEV_BILLING_PASSWORD as string | undefined,
  },
]
export default function Login() {
  const headingId = useId()
  const login = useLogin()
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { realm: 'staff', login: '', password: '' },
  })

  const onSubmit = handleSubmit((values) => {
    login.mutate(values)
  })

  const pending = login.isPending || isSubmitting

  const devAccounts = import.meta.env.DEV
    ? DEV_ACCOUNTS.filter((a): a is DevAccount & { login: string; password: string } => !!a.login && !!a.password)
    : []

  const loginAs = (account: { login: string; password: string }) => {
    const values: LoginInput = { realm: 'staff', login: account.login, password: account.password }
    setValue('realm', values.realm)
    setValue('login', values.login)
    setValue('password', values.password)
    login.mutate(values)
  }

  return (
    <div data-testid={TESTIDS.login.screen} className="h-screen w-screen flex items-center justify-center bg-slate-100 p-4">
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
            <Select data-testid={TESTIDS.login.realm} {...register('realm')}>
              {REALMS.map((r) => (
                <option key={r} value={r}>{REALM_LABEL_AR[r]}</option>
              ))}
            </Select>
          </Field>

          <Field label="اسم المستخدم" required error={errors.login && 'اسم المستخدم مطلوب'}>
            <Input data-testid={TESTIDS.login.username} {...register('login')} autoComplete="username" autoFocus />
          </Field>

          <Field label="كلمة المرور" required error={errors.password && 'كلمة المرور مطلوبة'}>
            <Input data-testid={TESTIDS.login.password} type="password" {...register('password')} autoComplete="current-password" />
          </Field>

          {login.isError && (
            <div data-testid={TESTIDS.login.error} className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2">
              {loginErrorMessage(login.error)}
            </div>
          )}

          <Button data-testid={TESTIDS.login.submit} type="submit" variant="primary" disabled={pending} className="justify-center mt-1">
            {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogInIcon className="w-3.5 h-3.5" />}
            دخول
          </Button>

          {devAccounts.length > 0 && (
            <>
              <div className="flex items-center gap-2 text-[10px] text-slate-400">
                <div className="h-px flex-1 bg-slate-200" />
                للتطوير فقط
                <div className="h-px flex-1 bg-slate-200" />
              </div>
              {devAccounts.map((account) => (
                <Button
                  data-testid={account.testId}
                  key={account.login}
                  type="button"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => loginAs(account)}
                  className="justify-center"
                >
                  <account.icon className="w-3.5 h-3.5" />
                  {account.label}
                </Button>
              ))}
            </>
          )}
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
