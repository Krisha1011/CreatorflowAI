import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/app/auth'
import { Button, Card, CardTitle, Field, Modal, PasswordInput, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'

/** Delete the account, the workspaces it owns and everything in them. Needs the password. */
export function DeleteAccountCard() {
  const { me, deleteAccount } = useAuth()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const owned = me?.workspaces.filter((w) => w.role === 'owner').map((w) => w.name) ?? []

  function change(next: boolean) {
    if (busy) return
    setOpen(next)
    setPassword('')
    setError(undefined)
  }

  return (
    <Card>
      <CardTitle title="Delete account" icon={<TriangleAlert />} tone="rose" />
      <p className="mt-0 mb-4 text-[13px]">
        Deletes your account
        {owned.length > 0 && (
          <>
            {' '}
            and <b>{owned.join(', ')}</b>, with the brand, posts, reels, files and Instagram
            connection
          </>
        )}
        . A workspace with another owner stays with them, and posts already on Instagram stay there.{' '}
        <Link to="/data-deletion" className="font-bold text-primary-ink">
          How deletion works
        </Link>
      </p>
      <Button variant="danger" onClick={() => change(true)}>
        Delete my account
      </Button>
      <Modal
        open={open}
        onOpenChange={change}
        title="Delete your account?"
        description="Your account and the workspaces only you own are deleted for good, for the whole team. This can't be undone."
      >
        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault()
            if (!password) return setError('Enter your password')
            setBusy(true)
            try {
              await deleteAccount(password)
              toast.success('Your account was deleted')
            } catch (err) {
              setError(err instanceof ApiError ? err.message : 'Could not delete the account')
              setBusy(false)
            }
          }}
        >
          <Field label="Your password" error={error}>
            <PasswordInput
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => change(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busy}>
              Delete everything
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  )
}
