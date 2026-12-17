import { zodResolver } from '@hookform/resolvers/zod'
import { Building2, KeyRound } from 'lucide-react'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import { Button, Card, CardTitle, Field, Input, PasswordInput, toast } from '@/components/ui'
import { passwordError, newPassword } from '@/features/auth/password'
import { PasswordChecklist } from '@/features/auth/PasswordChecklist'
import { api } from '@/lib/api'
import { applyApiError } from '@/lib/formErrors'

const passwordSchema = z.object({
  current_password: z.string().min(1, 'Enter your current password'),
  new_password: newPassword,
})
type PasswordValues = z.infer<typeof passwordSchema>

/** Change the password while signed in (the reset email is for when it's forgotten). */
export function PasswordCard() {
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PasswordValues>({ resolver: zodResolver(passwordSchema) })
  const typed = useWatch({ control, name: 'new_password' }) ?? ''

  const onSubmit = handleSubmit(async (v) => {
    try {
      await api.post('/me/password', v)
      reset({ current_password: '', new_password: '' })
      toast.success('Password changed')
    } catch (e) {
      const rest = applyApiError(
        e,
        ['current_password', 'new_password'] as const,
        setError,
        'Could not change the password.',
      )
      if (rest) toast.error(rest)
    }
  })

  return (
    <Card>
      <CardTitle title="Password" icon={<KeyRound />} />
      <form onSubmit={onSubmit} noValidate>
        <Field label="Current password" error={errors.current_password?.message}>
          <PasswordInput autoComplete="current-password" {...register('current_password')} />
        </Field>
        <Field label="New password" error={passwordError(errors.new_password?.message)}>
          <PasswordInput autoComplete="new-password" {...register('new_password')} />
        </Field>
        <PasswordChecklist value={typed} invalid={!!errors.new_password} />
        <Button type="submit" loading={isSubmitting}>
          Change password
        </Button>
      </form>
    </Card>
  )
}

const workspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter your brand or business name')
    .max(80, 'Use 80 characters or fewer'),
})

/** Owner: rename the workspace (shown in the sidebar, invites and emails). */
export function WorkspaceCard() {
  const ws = useActiveWorkspace()
  const { reloadMe } = useAuth()
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<{ name: string }>({
    resolver: zodResolver(workspaceSchema),
    values: { name: ws?.name ?? '' },
  })

  const onSubmit = handleSubmit(async ({ name }) => {
    try {
      await api.patch('/workspace', { name: name.trim() })
      await reloadMe()
      reset({ name: name.trim() })
      toast.success('Workspace renamed')
    } catch (e) {
      const rest = applyApiError(e, ['name'] as const, setError, 'Could not rename it.')
      if (rest) toast.error(rest)
    }
  })

  return (
    <Card>
      <CardTitle title="Workspace" icon={<Building2 />} tone="sage" />
      <form onSubmit={onSubmit} noValidate>
        <Field
          label="Brand or business name"
          hint="Shown to your team and in invitations."
          error={errors.name?.message}
        >
          <Input autoComplete="organization" {...register('name')} />
        </Field>
        <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
          Save name
        </Button>
      </form>
    </Card>
  )
}
