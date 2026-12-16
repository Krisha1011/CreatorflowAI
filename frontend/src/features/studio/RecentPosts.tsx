import { History } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle, StatusBadge, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { PostThumb } from '@/features/content/PostImages'
import { FORMAT_LABEL, formatRelative } from '@/lib/format'
import { useContentList } from '@/lib/queries'

const SHOWN = 4

/** AI create, beside the form: the last posts made, to pick one up where it was left. */
export function RecentPosts() {
  const { data } = useContentList()
  const recent = [...(data ?? [])]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, SHOWN)
  if (!recent.length) return null
  return (
    <Card>
      <CardTitle
        title="Recent posts"
        icon={<History />}
        tone="sage"
        action={
          <Link to="/content" className={buttonClass('ghost', 'sm')}>
            All <Arrow />
          </Link>
        }
      />
      <ul className="m-0 grid list-none gap-1 p-0">
        {recent.map((item) => (
          <li key={item.id}>
            <Link
              to={`/content?open=${item.id}`}
              className="flex items-center gap-2.5 rounded-[10px] px-1 py-1.5 no-underline transition-colors hover:bg-subtle/60"
            >
              <PostThumb item={item} size={32} />
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[13px] font-medium text-ink">{item.title}</b>
                <span className="block truncate text-[11.5px] text-muted">
                  {FORMAT_LABEL[item.format]} · {formatRelative(item.updated_at)}
                </span>
              </span>
              <StatusBadge status={item.status} />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
