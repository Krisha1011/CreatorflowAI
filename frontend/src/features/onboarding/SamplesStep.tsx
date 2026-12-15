import { PenLine, ThumbsUp } from 'lucide-react'
import { useState } from 'react'
import { Button, Card, CardTitle, Field, Note, Tag, Textarea } from '@/components/ui'
import type { SamplePost } from '@/lib/types'

/** Three sample posts written with the saved profile. They are never saved: they're
 * only here so the owner can say whether the voice is right. */
export function SamplesStep({
  samples,
  round,
  busy,
  onFeedback,
  onFinish,
}: {
  samples: SamplePost[]
  round: number
  busy: boolean
  onFeedback: (fits: boolean, comment: string) => void
  onFinish: () => void
}) {
  const [off, setOff] = useState(false)
  const [comment, setComment] = useState('')
  const last = round >= 2

  return (
    <>
      <Card className="mb-4">
        <CardTitle
          icon={<PenLine />}
          title={last ? 'Second try' : 'Does this sound like you?'}
          subtitle={
            last
              ? 'We adjusted your voice from what you said.'
              : 'Your profile is saved. Here are three posts written with it.'
          }
        />
        <ul className="m-0 grid list-none gap-3 p-0 min-[900px]:grid-cols-3">
          {samples.map((s, i) => (
            <li key={i} className="rounded-[12px] border border-line bg-paper p-3.5">
              <Tag tone="gray" className="mb-2">
                Sample, not saved
              </Tag>
              <p className="m-0 text-[14px] font-semibold">{s.hook}</p>
              <p className="m-0 mt-1.5 text-[13px] whitespace-pre-line text-ink-soft">{s.body}</p>
              {s.cta && <p className="m-0 mt-1.5 text-[13px] font-medium">{s.cta}</p>}
              {s.hashtags.length > 0 && (
                <p className="m-0 mt-1.5 text-[12px] text-primary-ink">
                  {s.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')}
                </p>
              )}
            </li>
          ))}
        </ul>
      </Card>

      {off ? (
        <Card>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onFeedback(false, comment.trim())
            }}
          >
            <Field label="What's off?" hint="e.g. Too formal, I never use hashtags, more emoji">
              <Textarea
                rows={3}
                maxLength={500}
                value={comment}
                disabled={busy}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || comment.trim().length < 3}>
                {busy ? 'Rewriting…' : 'Try again'}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setOff(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => onFeedback(true, '')}>
            <ThumbsUp aria-hidden />
            Sounds like me
          </Button>
          {last ? (
            <Button variant="ghost" disabled={busy} onClick={onFinish}>
              Close enough, I'll fine-tune it in Brand
            </Button>
          ) : (
            <Button variant="outline" disabled={busy} onClick={() => setOff(true)}>
              Not quite
            </Button>
          )}
        </div>
      )}
      {last && <Note>You can change your voice and words any time in Brand → Profile.</Note>}
    </>
  )
}
