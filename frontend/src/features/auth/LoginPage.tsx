import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { useAuth } from '@/app/auth'
import { Button, Field, Input } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { DEMO_EMAIL, DEMO_PASSWORD } from '@/mocks/db'
import { AuthCard } from './AuthCard'

const schema = z.object({
  email: z.email('Enter a valid email'),
  password: z.string().min(1, 'Enter your password'),
})
type Values = z.infer<typeof schema>

export function LoginPage() {
  const { login } = useAuth()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) })

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setFormError(null)
    try {
      await login(email, password)
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Could not sign in. Try again.')
    }
  })

  return (
    <AuthCard title="Welcome back" subtitle="Sign in to your content command center.">
      <form onSubmit={onSubmit} noValidate>
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...register('password')} />
        </Field>
        {formError && (
          <p
            role="alert"
            className="mb-3 rounded-sm bg-red-soft px-3 py-2 text-[11px] text-red-ink"
          >
            {formError}
          </p>
        )}
        <Button type="submit" className="mt-1 w-full" loading={isSubmitting}>
          Sign in
        </Button>
      </form>
      {(import.meta.env.DEV || import.meta.env.VITE_USE_MOCKS !== 'false') && (
        <Button
          variant="light"
          className="mt-2 w-full"
          onClick={() => {
            setValue('email', DEMO_EMAIL)
            setValue('password', DEMO_PASSWORD)
            void onSubmit()
          }}
        >
          Try the demo workspace
        </Button>
      )}
      <p className="mt-4 text-center text-[12px] text-muted">
        New here?{' '}
        <Link to="/signup" className="font-bold text-violet-ink">
          Create an account
        </Link>
      </p>
    </AuthCard>
  )
}
