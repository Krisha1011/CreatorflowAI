import { Tag } from '@/components/ui'
import type { ContentItem } from '@/lib/types'

/** Errors block approval; warnings and the voice score are for the reviewer's eye. */
export function ValidationSummary({ item }: { item: ContentItem }) {
  const { errors, warnings, voice_score } = item.validation
  return (
    <div className="flex flex-wrap gap-1">
      {errors.length > 0 && (
        <Tag tone="red" title={errors.map((e) => e.message).join('\n')}>
          {errors.length} error{errors.length > 1 ? 's' : ''}
        </Tag>
      )}
      {warnings.length > 0 && (
        <Tag tone="orange" title={warnings.map((w) => w.message).join('\n')}>
          {warnings.length} warning{warnings.length > 1 ? 's' : ''}
        </Tag>
      )}
      {!errors.length && !warnings.length && <Tag tone="green">Checks passed</Tag>}
      {voice_score !== null && <Tag tone="gray">voice {voice_score}/5</Tag>}
    </div>
  )
}
