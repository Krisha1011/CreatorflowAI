/** Team: invitations (owner), invite preview/accept (invitee), member role changes. */
import { http, HttpResponse } from 'msw'
import type { InvitationIssued, InviteRole, Role, WorkspaceSummary } from '@/lib/types'
import { db, membersOf, type MockInvite } from '../db'
import { API, apiError, guarded, newId, type Ctx } from '../utils'

const DAY = 86_400_000

function status(inv: MockInvite): MockInvite['status'] {
  if (inv.status === 'accepted' || inv.status === 'revoked') return inv.status
  return Date.parse(inv.expires_at) <= Date.now() ? 'expired' : 'pending'
}

function view(inv: MockInvite) {
  const { workspace_id: _w, token: _t, ...rest } = inv
  return { ...rest, status: status(inv) }
}

function ownerOnly(ctx: Ctx) {
  return ctx.role === 'owner'
    ? null
    : apiError(403, 'forbidden', 'Only workspace owners can manage the team')
}

function issue(inv: MockInvite): InvitationIssued {
  inv.token = `invite-${newId('t')}-${Math.random().toString(36).slice(2, 10)}`
  inv.expires_at = new Date(Date.now() + 7 * DAY).toISOString()
  inv.email_sent_at = new Date().toISOString()
  inv.status = 'pending'
  return {
    invitation: view(inv),
    invite_url: `${location.origin}/invite/${inv.token}`,
    email_sent: true,
    email_provider: 'mailpit',
  }
}

const byToken = (token: string) => db.invitations.find((i) => i.token === token)

/** Shared with signup: join the workspace if the invite is valid for this email. */
export function joinWithInvite(token: string, userId: string, email: string) {
  const inv = byToken(token)
  if (!inv) return apiError(404, 'invitation_not_found', "This invitation link isn't valid")
  const st = status(inv)
  if (st !== 'pending') return apiError(410, `invitation_${st}`, `This invitation is ${st}`)
  if (inv.email.toLowerCase() !== email.toLowerCase()) {
    return apiError(
      403,
      'invitation_email_mismatch',
      `This invitation is for ${inv.email}. Sign in with that email to accept it.`,
    )
  }
  const ws = db.workspaces.find((w) => w.id === inv.workspace_id)!
  if (!ws.members.some((m) => m.user_id === userId)) {
    ws.members.push({ user_id: userId, role: inv.role, joined_at: new Date().toISOString() })
  }
  inv.status = 'accepted'
  return ws
}

export const teamHandlers = [
  http.get(
    `${API}/workspace/invitations`,
    guarded(({ ctx }) => {
      const denied = ownerOnly(ctx)
      if (denied) return denied
      const items = db.invitations
        .filter((i) => i.workspace_id === ctx.workspace.id)
        .filter((i) => i.status !== 'accepted' && i.status !== 'revoked')
        .map(view)
      return HttpResponse.json({ items })
    }),
  ),

  http.post(
    `${API}/workspace/invitations`,
    guarded(async ({ request, ctx }) => {
      const denied = ownerOnly(ctx)
      if (denied) return denied
      const body = (await request.json()) as { email: string; role: InviteRole }
      const email = body.email.trim().toLowerCase()
      const member = membersOf(ctx.workspace.id).find((m) => m.user.email.toLowerCase() === email)
      if (member) {
        return apiError(409, 'already_member', 'This person is already in the workspace', {
          field: 'email',
        })
      }
      let inv = db.invitations.find(
        (i) => i.workspace_id === ctx.workspace.id && i.email === email && i.status === 'pending',
      )
      if (inv) inv.role = body.role
      else {
        inv = {
          id: newId('inv'),
          workspace_id: ctx.workspace.id,
          email,
          role: body.role,
          status: 'pending',
          invited_by_name: ctx.user.name,
          created_at: new Date().toISOString(),
          expires_at: new Date().toISOString(),
          email_sent_at: null,
          token: '',
        }
        db.invitations.push(inv)
      }
      return HttpResponse.json(issue(inv), { status: 201 })
    }),
  ),

  http.post(
    `${API}/workspace/invitations/:id/resend`,
    guarded<{ id: string }>(({ params, ctx }) => {
      const denied = ownerOnly(ctx)
      if (denied) return denied
      const inv = db.invitations.find(
        (i) => i.id === params.id && i.workspace_id === ctx.workspace.id,
      )
      if (!inv) return apiError(404, 'not_found', 'Invitation not found')
      return HttpResponse.json(issue(inv))
    }),
  ),

  http.delete(
    `${API}/workspace/invitations/:id`,
    guarded<{ id: string }>(({ params, ctx }) => {
      const denied = ownerOnly(ctx)
      if (denied) return denied
      const inv = db.invitations.find(
        (i) => i.id === params.id && i.workspace_id === ctx.workspace.id,
      )
      if (!inv) return apiError(404, 'not_found', 'Invitation not found')
      inv.status = 'revoked'
      return new HttpResponse(null, { status: 204 })
    }),
  ),

  http.patch(
    `${API}/workspace/members/:userId`,
    guarded<{ userId: string }>(async ({ request, params, ctx }) => {
      const denied = ownerOnly(ctx)
      if (denied) return denied
      const { role } = (await request.json()) as { role: Role }
      const m = ctx.workspace.members.find((x) => x.user_id === params.userId)
      if (!m) return apiError(404, 'not_found', 'Member not found')
      const owners = ctx.workspace.members.filter((x) => x.role === 'owner').length
      if (m.role === 'owner' && role !== 'owner' && owners <= 1) {
        return apiError(409, 'last_owner', 'A workspace needs at least one owner')
      }
      m.role = role
      return HttpResponse.json(membersOf(ctx.workspace.id).find((x) => x.user.id === m.user_id))
    }),
  ),

  http.delete(
    `${API}/workspace/members/:userId`,
    guarded<{ userId: string }>(({ params, ctx }) => {
      if (ctx.role !== 'owner' && ctx.user.id !== params.userId) {
        return apiError(403, 'forbidden', 'Only owners can remove members')
      }
      const ws = ctx.workspace
      const m = ws.members.find((x) => x.user_id === params.userId)
      if (!m) return apiError(404, 'not_found', 'Member not found')
      if (m.role === 'owner' && ws.members.filter((x) => x.role === 'owner').length <= 1) {
        return apiError(409, 'last_owner', 'A workspace needs at least one owner')
      }
      ws.members = ws.members.filter((x) => x !== m)
      return new HttpResponse(null, { status: 204 })
    }),
  ),

  // Public preview of an invite link.
  http.get(`${API}/invitations/:token`, ({ params }) => {
    const inv = byToken(String(params.token))
    if (!inv) return apiError(404, 'invitation_not_found', "This invitation link isn't valid")
    const ws = db.workspaces.find((w) => w.id === inv.workspace_id)!
    return HttpResponse.json({
      workspace_name: ws.name,
      role: inv.role,
      email: inv.email,
      invited_by_name: inv.invited_by_name,
      expires_at: inv.expires_at,
      status: status(inv),
      account_exists: db.users.some((u) => u.email.toLowerCase() === inv.email),
    })
  }),

  http.post(
    `${API}/invitations/:token/accept`,
    guarded<{ token: string }>(({ params, ctx }) => {
      const res = joinWithInvite(String(params.token), ctx.user.id, ctx.user.email)
      if (res instanceof Response) return res
      const summary: WorkspaceSummary = {
        id: res.id,
        name: res.name,
        slug: res.slug,
        timezone: res.timezone,
        role: res.members.find((m) => m.user_id === ctx.user.id)!.role,
      }
      return HttpResponse.json(summary)
    }),
  ),
]
