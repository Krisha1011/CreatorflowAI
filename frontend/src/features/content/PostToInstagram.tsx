import { CircleAlert, Send } from 'lucide-react'
import { Button, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { usePostToInstagram } from '@/lib/queries'
import type { ContentDetail, SocialAccount } from '@/lib/types'

/** With Instagram connected: post it straight to the account, no phone needed. */
export function PostToInstagram({
  item,
  account,
  dirty = false,
}: {
  item: ContentDetail
  account: SocialAccount
  dirty?: boolean
}) {
  const post = usePostToInstagram()
  const images = item.images?.length ?? 0

  async function go() {
    try {
      const done = await post.mutateAsync(item.id)
      toast.success(`Posted to @${account.username}`, {
        action: done.published_url
          ? { label: 'View', onClick: () => window.open(done.published_url!, '_blank') }
          : undefined,
      })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Posting failed, try again')
    }
  }

  return (
    <section
      aria-label="Post to Instagram"
      className="mb-3 rounded-md border border-line bg-subtle px-3 py-3"
    >
      <div className="mb-2.5 flex items-center gap-2.5">
        {account.picture_url ? (
          <img src={account.picture_url} alt="" className="size-8 rounded-full object-cover" />
        ) : (
          <span className="grid size-8 place-items-center rounded-full bg-primary-soft text-[13px] font-bold text-primary-ink">
            {account.username.slice(0, 1).toUpperCase()}
          </span>
        )}
        <p className="m-0 text-[13px]">
          Posts the caption and {images > 1 ? `${images} images` : 'the image'} to{' '}
          <b>@{account.username}</b> now.
        </p>
      </div>
      {item.status === 'failed' && item.publish_error && (
        <p role="alert" className="mt-0 mb-2.5 flex gap-1.5 text-[12.5px] text-red-ink">
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          {item.publish_error}
        </p>
      )}
      <Button
        onClick={() => void go()}
        loading={post.isPending}
        disabled={dirty || images === 0}
        title={dirty ? 'Save your edits first' : images === 0 ? 'Make an image first' : undefined}
      >
        <Send aria-hidden />
        {item.status === 'failed' ? 'Try again' : 'Post now'}
      </Button>
    </section>
  )
}
