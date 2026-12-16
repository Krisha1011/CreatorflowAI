import { Check, Sparkles, X } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button, Card, CardTitle, Field, FormGrid, Input, Textarea, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import {
  useBrandAutofill,
  useInstagramAccount,
  useLogoFromUrl,
  useSaveGuidelines,
  useUpdateBrand,
  type GuidelinesInput,
} from '@/lib/queries'
import type { Brand, BrandGuidelines, BrandSuggestion } from '@/lib/types'

type Key =
  | 'name'
  | 'logo'
  | 'colors'
  | 'description'
  | 'audience'
  | 'voice'
  | 'emoji'
  | 'words_to_use'
  | 'words_to_avoid'
  | 'hashtags'
  | 'cta'
  | 'website'

const EMOJI_LABEL = { none: 'No emoji', light: 'A few emoji', expressive: 'Lots of emoji' }

function union(a: string[], b: string[]): string[] {
  const out = [...a]
  for (const x of b) if (!out.some((y) => y.toLowerCase() === x.toLowerCase())) out.push(x)
  return out
}

/** What was found, as rows the owner can drop before saving. */
function rows(s: BrandSuggestion): { key: Key; label: string; value: ReactNode }[] {
  const out: { key: Key; label: string; value: ReactNode }[] = []
  if (s.name) out.push({ key: 'name', label: 'Name', value: s.name })
  if (s.logo_preview)
    out.push({
      key: 'logo',
      label: 'Logo',
      value: <img src={s.logo_preview} alt="" className="size-10 rounded-md object-contain" />,
    })
  if (s.colors.length)
    out.push({
      key: 'colors',
      label: `${s.colors.length} colour${s.colors.length > 1 ? 's' : ''}`,
      value: (
        <span className="flex gap-1">
          {s.colors.map((c) => (
            <span
              key={c}
              title={c}
              className="size-5 rounded-full border border-line"
              style={{ background: c }}
            />
          ))}
        </span>
      ),
    })
  if (s.description) out.push({ key: 'description', label: 'What you sell', value: s.description })
  if (s.audience.length) out.push({ key: 'audience', label: 'For', value: s.audience.join(', ') })
  out.push({ key: 'voice', label: 'Voice', value: s.voice })
  out.push({ key: 'emoji', label: 'Emoji', value: EMOJI_LABEL[s.emoji_policy] })
  if (s.words_to_use.length)
    out.push({ key: 'words_to_use', label: 'Words to use', value: s.words_to_use.join(', ') })
  if (s.words_to_avoid.length)
    out.push({ key: 'words_to_avoid', label: 'Words to avoid', value: s.words_to_avoid.join(', ') })
  if (s.hashtag_policy) out.push({ key: 'hashtags', label: 'Hashtags', value: s.hashtag_policy })
  if (s.cta_style) out.push({ key: 'cta', label: 'Call to action', value: s.cta_style })
  if (s.website) out.push({ key: 'website', label: 'Website', value: s.website })
  return out
}

/**
 * "Fill in automatically": read the brand's website, its connected Instagram or a
 * sentence, and show what was found ("We found your brand") before anything is saved.
 */
export function AutofillCard({
  brand,
  guidelines,
  onDone,
}: {
  brand: Brand
  guidelines: BrandGuidelines
  onDone?: () => void
}) {
  const instagram = useInstagramAccount()
  const find = useBrandAutofill(brand.id)
  const updateBrand = useUpdateBrand(brand.id)
  const saveGuidelines = useSaveGuidelines(brand.id)
  const saveLogo = useLogoFromUrl(brand.id)
  const [website, setWebsite] = useState(brand.website ?? '')
  const [useIg, setUseIg] = useState(true)
  const [about, setAbout] = useState('')
  const [found, setFound] = useState<BrandSuggestion | null>(null)
  const [drop, setDrop] = useState<Set<Key>>(new Set())
  const [saving, setSaving] = useState(false)
  const igOn = !!instagram && useIg
  const canFind = !!website.trim() || igOn || !!about.trim()

  async function onFind(e: FormEvent) {
    e.preventDefault()
    try {
      const s = await find.mutateAsync({
        website: website.trim() || null,
        use_instagram: igOn,
        about: about.trim() || null,
      })
      setDrop(new Set())
      setFound(s)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not read that, try again')
    }
  }

  async function apply(s: BrandSuggestion) {
    const keep = (k: Key) => !drop.has(k)
    const g = guidelines
    setSaving(true)
    try {
      await updateBrand.mutateAsync({
        ...(keep('name') && s.name ? { name: s.name } : {}),
        ...(keep('description') && s.description ? { description: s.description } : {}),
        ...(s.industry ? { industry: s.industry } : {}),
        ...(keep('website') && s.website ? { website: s.website } : {}),
        ...(keep('colors') && s.colors.length
          ? { visual: { ...brand.visual, colors: s.colors.slice(0, 4) } }
          : {}),
      })
      const body: GuidelinesInput = {
        voice: { ...g.voice, tone: keep('voice') ? s.voice : g.voice.tone },
        audience: {
          ...g.audience,
          segments: keep('audience') && s.audience.length ? s.audience : g.audience.segments,
        },
        words_to_use: keep('words_to_use') ? union(g.words_to_use, s.words_to_use) : g.words_to_use,
        words_to_avoid: keep('words_to_avoid')
          ? union(g.words_to_avoid, s.words_to_avoid)
          : g.words_to_avoid,
        claims_to_avoid: g.claims_to_avoid,
        platforms: g.platforms,
        cta_style: keep('cta') && s.cta_style ? s.cta_style : g.cta_style,
        emoji_policy: keep('emoji') ? s.emoji_policy : g.emoji_policy,
        hashtag_policy: keep('hashtags') && s.hashtag_policy ? s.hashtag_policy : g.hashtag_policy,
        notes: g.notes,
      }
      await saveGuidelines.mutateAsync(body)
      if (keep('logo') && s.logo_url) {
        try {
          await saveLogo.mutateAsync(s.logo_url)
        } catch {
          toast.error('The logo couldn’t be saved; upload it under Visual identity')
        }
      }
      toast.success('Brand saved')
      setFound(null)
      onDone?.()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save the brand')
    } finally {
      setSaving(false)
    }
  }

  if (found) {
    const list = rows(found).filter((r) => !drop.has(r.key))
    return (
      <Card className="mb-4">
        <section aria-label="We found your brand">
          <CardTitle title="We found your brand" icon={<Sparkles />} tone="sage" />
          <ul className="m-0 list-none p-0">
            {list.map((r) => (
              <li
                key={r.key}
                className="flex items-start gap-2.5 border-b border-line py-2 last:border-0"
              >
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-sage-ink" />
                <span className="w-28 shrink-0 text-[12.5px] font-semibold text-ink-soft">
                  {r.label}
                </span>
                <span className="min-w-0 flex-1 text-[13px] break-words">{r.value}</span>
                <button
                  type="button"
                  aria-label={`Leave out ${r.label}`}
                  onClick={() => setDrop(new Set(drop).add(r.key))}
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-transparent p-0 text-muted hover:bg-ink/10 hover:text-ink"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => void apply(found)} loading={saving} disabled={!list.length}>
              Looks right
            </Button>
            <Button variant="ghost" onClick={() => setFound(null)} disabled={saving}>
              Start over
            </Button>
          </div>
        </section>
      </Card>
    )
  }

  return (
    <Card className="mb-4">
      <CardTitle title="Fill in your brand automatically" icon={<Sparkles />} />
      <form onSubmit={(e) => void onFind(e)} aria-label="Fill in automatically" noValidate>
        {/* Side by side on wide screens: either one is enough. */}
        <FormGrid className="items-start">
          <div className="min-w-0">
            <Field label="Website" className="mt-0">
              <Input
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="e.g. yourshop.com"
                inputMode="url"
              />
            </Field>
            {instagram && (
              <label className="my-3 flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={useIg}
                  onChange={(e) => setUseIg(e.target.checked)}
                />
                Use my Instagram <b>@{instagram.username}</b>
              </label>
            )}
          </div>
          <Field label="Or describe it in a sentence or two" className="mt-0">
            <Textarea
              rows={2}
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              placeholder="e.g. I crochet scarves and plushies at home and sell them on Instagram"
            />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={find.isPending} disabled={!canFind}>
            {find.isPending ? 'Reading…' : 'Find my brand'}
          </Button>
          {onDone && (
            <Button variant="ghost" onClick={onDone} disabled={find.isPending}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    </Card>
  )
}
