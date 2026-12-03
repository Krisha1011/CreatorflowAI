import type { TagTone } from '@/components/ui'
import type { Role } from './types'

/**
 * What each role can do. The backend enforces the same rules (403s); this only
 * shapes the UI so people see the screens that match their job.
 *
 * - owner: everything, including the brand, its documents, the team and accounts.
 * - editor: creates content (AI drafts, campaigns) and sends drafts for review;
 *   reads the brand rules and documents but doesn't change them.
 * - reviewer: approves or sends back drafts, and may polish their wording.
 */
export type Permission =
  | 'brand.edit'
  | 'content.create'
  | 'content.edit'
  | 'content.submit'
  | 'content.review'
  | 'team.manage'
  | 'integrations.manage'
  | 'calendar.plan'
  | 'content.copy'
  | 'content.post'

const RULES: Record<Permission, readonly Role[]> = {
  'brand.edit': ['owner'],
  'content.create': ['owner', 'editor'],
  'content.edit': ['owner', 'editor', 'reviewer'],
  'content.submit': ['owner', 'editor'],
  'content.review': ['owner', 'reviewer'],
  'team.manage': ['owner'],
  'integrations.manage': ['owner'],
  // Planning the calendar and copying posts out to publish: the people who create.
  'calendar.plan': ['owner', 'editor'],
  'content.copy': ['owner', 'editor'],
  // Sharing to the brand's social accounts from the phone, and the reminders for it.
  'content.post': ['owner'],
}

export function can(role: Role | undefined | null, permission: Permission): boolean {
  return !!role && RULES[permission].includes(role)
}

/** Sidebar sections (and their routes) each role sees. */
export type Area =
  | 'overview'
  | 'brand'
  | 'studio'
  | 'library'
  | 'changes'
  | 'calendar'
  | 'campaigns'
  | 'approvals'
  | 'analytics'
  | 'agents'
  | 'settings'

const HIDDEN: Record<Role, readonly Area[]> = {
  // "Changes requested" is the editor's inbox; owners reopen their own sent-back
  // drafts from Content Library → Drafts.
  owner: ['changes'],
  // Editors don't approve, and the brand (rules + documents) is the owner's: the AI
  // already uses those documents for every draft the editor creates.
  editor: ['approvals', 'brand'],
  // Reviewers review: no creating (Studio, agents, campaigns), no revising, no brand.
  // They still see posts (Approvals, Content Library) and the schedule (Calendar).
  reviewer: ['brand', 'studio', 'campaigns', 'agents', 'changes'],
}

export function canSee(role: Role | undefined | null, area: Area): boolean {
  return !!role && !HIDDEN[role].includes(area)
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  editor: 'Editor',
  reviewer: 'Reviewer',
}

export const ROLE_DESCRIPTION: Record<Role, string> = {
  owner: 'Full access: the brand and its documents, the team and connected accounts.',
  editor: 'Creates posts and campaigns with AI and sends drafts for review.',
  reviewer: 'Reviews drafts: approves or requests changes, and can polish wording while reviewing.',
}

export const ROLE_TONE: Record<Role, TagTone> = {
  owner: 'primary',
  editor: 'teal',
  reviewer: 'amber',
}
