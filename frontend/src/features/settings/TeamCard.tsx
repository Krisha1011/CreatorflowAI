import { Mail, Users } from 'lucide-react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useAuth } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Note,
  Select,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { formatDate, initials } from '@/lib/format'
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLE_TONE } from '@/lib/permissions'
import { copyText } from '@/lib/postText'
import {
  useChangeRole,
  useInvitations,
  useInvite,
  useMembers,
  useRemoveMember,
  useResendInvite,
  useRevokeInvite,
} from '@/lib/queries'
import type { Invitation, InvitationIssued, Member, Role } from '@/lib/types'

const inviteSchema = z.object({
  email: z.email('Enter a valid email'),
  role: z.enum(['editor', 'reviewer']),
})
type InviteValues = z.infer<typeof inviteSchema>

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/** After an invite is created or resent: did the email go out, plus the link to copy. */
function IssuedLink({ issued, onDone }: { issued: InvitationIssued; onDone: () => void }) {
  const mailpit = issued.email_provider === 'mailpit'
  return (
    <div
      role="status"
      className="mb-3 rounded-md border border-line bg-bg p-3 text-[12.5px]"
      aria-label="Invite link"
    >
      <p className="mt-0 mb-2">
        {issued.email_sent ? (
          mailpit ? (
            <>
              Invite email for <b>{issued.invitation.email}</b> was caught by the local test inbox (
              <a href="http://localhost:8025" target="_blank" rel="noreferrer">
                Mailpit
              </a>
              ). Add a Gmail App Password in <code>.env</code> to send real emails.
            </>
          ) : (
            <>
              Invite emailed to <b>{issued.invitation.email}</b>.
            </>
          )
        ) : (
          <span className="text-amber-ink">
            The email couldn&apos;t be sent. Copy the link below and share it yourself.
          </span>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          readOnly
          value={issued.invite_url}
          aria-label="Invite URL"
          className="min-w-0 flex-1"
        />
        <Button
          size="sm"
          variant="light"
          onClick={async () => {
            if (await copyText(issued.invite_url)) toast.success('Invite link copied')
            else toast.error('Your browser blocked copying. Select the link and copy it.')
          }}
        >
          Copy link
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Done
        </Button>
      </div>
      <p className="mt-2 mb-0 text-muted">
        Works once, for that email only, and expires {formatDate(issued.invitation.expires_at)}.
      </p>
    </div>
  )
}

function InviteForm({ onIssued }: { onIssued: (i: InvitationIssued) => void }) {
  const invite = useInvite()
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'editor' },
  })
  const role = watch('role')

  const onSubmit = handleSubmit(async (values) => {
    try {
      const issued = await invite.mutateAsync(values)
      onIssued(issued)
      reset({ email: '', role: values.role })
      toast.success(issued.email_sent ? 'Invitation sent' : 'Invitation created — copy the link')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'already_member') {
        setError('email', { message: e.message })
      } else toast.error(errorText(e, 'Could not send the invitation'))
    }
  })

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Invite a teammate" className="mb-3">
      <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-[1fr_150px_auto] sm:items-end">
        <Field label="Email" error={errors.email?.message} className="my-1">
          <Input type="email" placeholder="e.g. teammate@example.com" {...register('email')} />
        </Field>
        <Field label="Role" className="my-1">
          <Select {...register('role')}>
            <option value="editor">Editor</option>
            <option value="reviewer">Reviewer</option>
          </Select>
        </Field>
        <Button type="submit" loading={isSubmitting} className="my-1">
          Send invite
        </Button>
      </div>
      <p className="mt-1 mb-0 text-[11.5px] text-muted">{ROLE_DESCRIPTION[role]}</p>
    </form>
  )
}

function MemberRow({
  m,
  isMe,
  onRemove,
}: {
  m: Member
  isMe: boolean
  onRemove: (m: Member) => void
}) {
  const change = useChangeRole()
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0">
      <span
        aria-hidden
        className="grid size-[34px] shrink-0 place-items-center rounded-full bg-primary-soft text-[12.5px] font-bold text-primary-ink"
      >
        {initials(m.user.name)}
      </span>
      <div className="min-w-0 flex-1">
        <b className="block truncate text-[13px]">
          {m.user.name}
          {isMe && <span className="font-normal text-muted"> (you)</span>}
        </b>
        <span className="block truncate text-[12.5px] text-muted">
          {m.user.email} · joined {formatDate(m.joined_at)}
        </span>
      </div>
      {m.role === 'owner' ? (
        <Tag tone={ROLE_TONE.owner}>{ROLE_LABEL.owner}</Tag>
      ) : (
        <>
          <Select
            aria-label={`Role for ${m.user.name}`}
            value={m.role}
            disabled={change.isPending}
            className="w-[120px] py-1.5"
            onChange={async (e) => {
              const role = e.target.value as Role
              try {
                await change.mutateAsync({ userId: m.user.id, role })
                toast.success(`${m.user.name} is now ${ROLE_LABEL[role].toLowerCase()}`)
              } catch (err) {
                toast.error(errorText(err, 'Could not change the role'))
              }
            }}
          >
            <option value="editor">Editor</option>
            <option value="reviewer">Reviewer</option>
            <option value="owner">Owner</option>
          </Select>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${m.user.name}`}
            onClick={() => onRemove(m)}
          >
            Remove
          </Button>
        </>
      )}
    </li>
  )
}

function InviteRow({
  inv,
  onIssued,
}: {
  inv: Invitation
  onIssued: (i: InvitationIssued) => void
}) {
  const resend = useResendInvite()
  const revoke = useRevokeInvite()
  const expired = inv.status === 'expired'
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-full border border-dashed border-field text-muted"
      >
        <Mail className="size-4" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <b className="block truncate text-[13px]">{inv.email}</b>
        <span className="block truncate text-[12.5px] text-muted">
          {ROLE_LABEL[inv.role]} ·{' '}
          {expired ? 'link expired' : `expires ${formatDate(inv.expires_at)}`}
          {inv.invited_by_name ? ` · invited by ${inv.invited_by_name}` : ''}
        </span>
      </div>
      <Tag tone={expired ? 'red' : 'gray'}>{expired ? 'Expired' : 'Pending'}</Tag>
      <Button
        size="sm"
        variant="light"
        loading={resend.isPending}
        aria-label={`Resend invite to ${inv.email}`}
        onClick={async () => {
          try {
            const issued = await resend.mutateAsync(inv.id)
            onIssued(issued)
            toast.success(issued.email_sent ? 'Invite re-sent' : 'New link ready — copy it')
          } catch (e) {
            toast.error(errorText(e, 'Could not resend'))
          }
        }}
      >
        Resend
      </Button>
      <Button
        size="sm"
        variant="ghost"
        loading={revoke.isPending}
        aria-label={`Cancel invite to ${inv.email}`}
        onClick={async () => {
          try {
            await revoke.mutateAsync(inv.id)
            toast.success('Invitation cancelled')
          } catch (e) {
            toast.error(errorText(e, 'Could not cancel'))
          }
        }}
      >
        Cancel
      </Button>
    </li>
  )
}

/** Owner view: invite teammates, see pending invites, change roles, remove people. */
export function TeamCard() {
  const { me } = useAuth()
  const members = useMembers()
  const invites = useInvitations()
  const remove = useRemoveMember()
  const [issued, setIssued] = useState<InvitationIssued | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)

  return (
    <Card>
      <CardTitle
        title="Team"
        icon={<Users />}
        tone="teal"
        action={
          members.data && (
            <span className="text-[11.5px] text-muted">
              {members.data.length} member{members.data.length === 1 ? '' : 's'}
              {invites.data?.length ? ` · ${invites.data.length} invited` : ''}
            </span>
          )
        }
      />
      <InviteForm onIssued={setIssued} />
      {issued && <IssuedLink issued={issued} onDone={() => setIssued(null)} />}

      {members.isPending && <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />}
      {members.error && <ErrorState error={members.error} onRetry={() => void members.refetch()} />}
      {members.data && !members.data.length && <EmptyState title="No members" />}
      {members.data && members.data.length > 0 && (
        <ul aria-label="Members" className="m-0 list-none p-0">
          {members.data.map((m) => (
            <MemberRow
              key={m.user.id}
              m={m}
              isMe={m.user.id === me?.user.id}
              onRemove={setRemoving}
            />
          ))}
        </ul>
      )}

      {invites.data && invites.data.length > 0 && (
        <>
          <div className="mt-3 mb-1 text-[11.5px] font-bold tracking-[1px] text-muted uppercase">
            Pending invitations
          </div>
          <ul aria-label="Pending invitations" className="m-0 list-none p-0">
            {invites.data.map((inv) => (
              <InviteRow key={inv.id} inv={inv} onIssued={setIssued} />
            ))}
          </ul>
        </>
      )}

      <Note>
        Editors create and send drafts for review. Reviewers approve or send drafts back (and can
        polish wording). Invite links work once and expire after 7 days.
      </Note>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.user.name ?? ''}?`}
        description="They lose access to this workspace right away. Their drafts stay."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!removing) return
          try {
            await remove.mutateAsync(removing.user.id)
            toast.success(`${removing.user.name} was removed`)
          } catch (e) {
            toast.error(errorText(e, 'Could not remove'))
          }
          setRemoving(null)
        }}
      />
    </Card>
  )
}
