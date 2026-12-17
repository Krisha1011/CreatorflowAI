import { BadgeCheck, Info } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import {
  AIHighlight,
  Button,
  Card,
  CardTitle,
  Field,
  FormGrid,
  Input,
  Select,
  StickyActions,
  Textarea,
} from '@/components/ui'
import { VOICE_OPTIONS } from '@/features/brand/helpers'
import { ChoiceChips, TagInput } from '@/features/brand/Pickers'
import { PLATFORM_LABEL } from '@/lib/format'
import { PLATFORMS, type DraftProfile, type Onboarding, type ProductPick } from '@/lib/types'
import { PhotoPicker, toPicks } from './FollowUpStep'

const EMOJI = [
  { value: 'none' as const, label: 'No emoji' },
  { value: 'light' as const, label: 'A few' },
  { value: 'expressive' as const, label: 'Lots' },
]

const FIELD_NAME: Record<string, string> = {
  name: 'Name',
  description: 'What you sell',
  industry: 'Industry',
  voice_tone: 'Brand voice',
  voice_traits: 'Voice traits',
  audience: "Who it's for",
  pain_points: 'What your customers struggle with',
  words_to_use: 'Words to use',
  words_to_avoid: 'Words to avoid',
  claims_to_avoid: 'Claims to avoid',
  cta_style: 'Call to action',
  hashtag_policy: 'Hashtags',
  notes: 'Anything else',
}

/**
 * Where a drafted field came from, in the owner's words: the agent records sources like
 * "answer: creator or brand" or "follow-up: voice", which read like log lines.
 */
function sourceLabel(evidence: string): string {
  const e = evidence.trim()
  if (/^answer:/i.test(e)) return 'Based on your answers'
  if (/^follow-?up:/i.test(e)) return 'Based on what you told us'
  return `From ${e}`
}

/** "We found your brand": the agent's draft, every field editable. Nothing is saved
 * until the owner confirms. */
export function DraftStep({
  data,
  busy,
  onConfirm,
}: {
  data: Onboarding
  busy: boolean
  onConfirm: (draft: DraftProfile, products: ProductPick[]) => void
}) {
  // The draft step is only shown when the run paused with a draft.
  const [d, setD] = useState<DraftProfile>(() => data.draft as DraftProfile)
  const [picks, setPicks] = useState<Record<number, string | null>>(() =>
    // Photos the owner marked are ticked; the agent's guesses start unticked.
    Object.fromEntries(data.products.map((p) => [p.n, p.suggested ? null : p.label])),
  )
  const guessed = data.products.some((p) => p.suggested)
  const set = <K extends keyof DraftProfile>(k: K, v: DraftProfile[K]) => setD({ ...d, [k]: v })
  const from = (k: string): ReactNode =>
    data.evidence[k] ? (
      <span className="inline-flex items-start gap-1">
        <Info aria-hidden className="mt-px size-3.5 shrink-0" />
        <span>{sourceLabel(data.evidence[k])}</span>
      </span>
    ) : undefined
  const voices = VOICE_OPTIONS.includes(d.voice_tone)
    ? VOICE_OPTIONS
    : [d.voice_tone, ...VOICE_OPTIONS]

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onConfirm({ ...d, name: d.name.trim() || 'My brand' }, toPicks(picks))
      }}
    >
      <Card className="mb-4">
        <CardTitle
          icon={<BadgeCheck />}
          tone="sage"
          title="We found your brand"
          subtitle="Check it and change anything that's off. Nothing is saved until you confirm."
        />
        {data.dropped.length > 0 && (
          <AIHighlight title="Left out on purpose.">
            We removed {data.dropped.length === 1 ? 'one thing' : `${data.dropped.length} things`}{' '}
            your posts, bio or site don't back up:
            <ul className="m-0 mt-1 pl-4">
              {data.dropped.map((x, i) => (
                <li key={i}>
                  {FIELD_NAME[x.field] ?? x.field}: {x.reason}
                </li>
              ))}
            </ul>
          </AIHighlight>
        )}
        <div className="flex items-center gap-4">
          {d.logo_url && (
            <img
              src={d.logo_url}
              alt="Your profile picture, used as the logo"
              className="size-16 shrink-0 rounded-full border border-line object-cover"
            />
          )}
          <FormGrid className="flex-1">
            <Field label="Brand name" hint={from('name')}>
              <Input
                value={d.name}
                placeholder="Your brand or business name"
                maxLength={120}
                disabled={busy}
                onChange={(e) => set('name', e.target.value)}
              />
            </Field>
            <Field label="Industry" hint={from('industry')}>
              <Input
                value={d.industry ?? ''}
                maxLength={120}
                disabled={busy}
                onChange={(e) => set('industry', e.target.value || null)}
              />
            </Field>
          </FormGrid>
        </div>
        <Field label="What you sell or post about" hint={from('description')}>
          <Textarea
            rows={3}
            maxLength={2000}
            value={d.description}
            disabled={busy}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <FormGrid>
          <Field label="Website">
            <Input
              type="url"
              value={d.website ?? ''}
              disabled={busy}
              onChange={(e) => set('website', e.target.value || null)}
            />
          </Field>
          <Field label="Main platform">
            <Select
              value={d.primary_platform}
              disabled={busy}
              onChange={(e) =>
                set('primary_platform', e.target.value as DraftProfile['primary_platform'])
              }
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
        </FormGrid>
        {d.colors.length > 0 && (
          <div className="my-3">
            <span className="mb-1.5 block text-[13px] font-medium text-ink-soft">
              Colours from your photos
            </span>
            <div className="flex flex-wrap gap-2">
              {d.colors.map((c) => (
                <span key={c} className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                  <span
                    aria-hidden
                    className="size-6 rounded-full border border-line"
                    style={{ background: c }}
                  />
                  {c}
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      <Card className="mb-4">
        <CardTitle title="How you sound" />
        <FormGrid>
          <Field label="Brand voice" hint={from('voice_tone')}>
            <Select
              value={d.voice_tone}
              disabled={busy}
              onChange={(e) => set('voice_tone', e.target.value)}
            >
              {voices.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Voice traits" hint={from('voice_traits')}>
            <TagInput
              value={d.voice_traits}
              disabled={busy}
              onChange={(v) => set('voice_traits', v)}
            />
          </Field>
        </FormGrid>
        <ChoiceChips
          label="Emoji"
          options={EMOJI}
          value={d.emoji_policy}
          disabled={busy}
          onChange={(v) => set('emoji_policy', v)}
        />
        <FormGrid>
          <Field label="Words to use" hint={from('words_to_use')}>
            <TagInput
              value={d.words_to_use}
              disabled={busy}
              onChange={(v) => set('words_to_use', v)}
            />
          </Field>
          <Field label="Words to avoid" hint={from('words_to_avoid')}>
            <TagInput
              value={d.words_to_avoid}
              disabled={busy}
              onChange={(v) => set('words_to_avoid', v)}
            />
          </Field>
          <Field label="Call to action" hint={from('cta_style')}>
            <Input
              value={d.cta_style}
              maxLength={300}
              disabled={busy}
              onChange={(e) => set('cta_style', e.target.value)}
            />
          </Field>
          <Field label="Hashtags" hint={from('hashtag_policy')}>
            <Input
              value={d.hashtag_policy}
              maxLength={300}
              disabled={busy}
              onChange={(e) => set('hashtag_policy', e.target.value)}
            />
          </Field>
        </FormGrid>
      </Card>

      <Card className="mb-4">
        <CardTitle title="Who it's for" />
        <FormGrid>
          <Field label="Audience" hint={from('audience')}>
            <TagInput value={d.audience} disabled={busy} onChange={(v) => set('audience', v)} />
          </Field>
          <Field label="What they struggle with" hint={from('pain_points')}>
            <TagInput
              value={d.pain_points}
              disabled={busy}
              onChange={(v) => set('pain_points', v)}
            />
          </Field>
        </FormGrid>
        <Field label="Claims to avoid" hint="Things the AI must never promise.">
          <TagInput
            value={d.claims_to_avoid}
            disabled={busy}
            onChange={(v) => set('claims_to_avoid', v)}
          />
        </Field>
        <Field label="Anything else the AI should know" hint={from('notes')}>
          <Textarea
            rows={3}
            maxLength={10000}
            value={d.notes}
            disabled={busy}
            onChange={(e) => set('notes', e.target.value)}
          />
        </Field>
      </Card>

      {data.products.length > 0 && (
        <Card className="mb-4">
          <CardTitle
            title={guessed ? 'Do you sell any of these?' : 'Product photos'}
            subtitle={
              guessed
                ? 'These look like products in your posts. Tick and name the ones you sell; they are saved to your brand’s photos.'
                : "These are saved to your brand's photos. Untick any you don't want."
            }
          />
          <PhotoPicker photos={data.products} picks={picks} onChange={setPicks} disabled={busy} />
        </Card>
      )}

      <StickyActions>
        <span className="mr-auto text-[12.5px] text-muted">
          Nothing is saved until you press this.
        </span>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Looks right, save it'}
        </Button>
      </StickyActions>
    </form>
  )
}
