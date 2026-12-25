import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useActiveWorkspace } from '@/app/auth'
import { ConfirmDialog, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { can } from '@/lib/permissions'
import { useDeleteContent } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'

/** Asks first, then deletes a post for good. */
export function DeletePostDialog({
  item,
  open,
  onOpenChange,
  onDeleted,
}: {
  item: ContentItem
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const del = useDeleteContent()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete this post?"
      description={
        item.status === 'scheduled'
          ? "It is taken off the calendar and won't go out. This can't be undone."
          : "The post, its images and its versions are deleted. This can't be undone."
      }
      confirmLabel="Delete post"
      destructive
      onConfirm={async () => {
        try {
          await del.mutateAsync(item.id)
          toast.success('Post deleted')
          onDeleted?.()
        } catch (e) {
          toast.error(e instanceof ApiError ? e.message : 'Could not delete the post')
        }
      }}
    >
      <b className="text-[13.5px]">{item.title}</b>
    </ConfirmDialog>
  )
}

/** Anything not out yet can go; a published post stays as the record of what went out. */
export function useCanDeletePost() {
  const role = useActiveWorkspace()?.role
  return (item: ContentItem) => can(role, 'content.create') && item.status !== 'published'
}

/** The bin on a post's card or row. Nothing shows for posts that can't be deleted. */
export function DeletePostButton({
  item,
  small,
  className,
}: {
  item: ContentItem
  small?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  if (!useCanDeletePost()(item)) return null
  return (
    <>
      <button
        type="button"
        aria-label={`Delete ${item.title}`}
        title="Delete post"
        onClick={() => setOpen(true)}
        className={cn(
          'grid shrink-0 place-items-center rounded-[10px] bg-transparent text-muted transition-colors hover:bg-red-soft hover:text-red-ink',
          small ? 'size-6' : 'size-9',
          className,
        )}
      >
        <Trash2 aria-hidden className={small ? 'size-3.5' : 'size-4'} strokeWidth={1.8} />
      </button>
      <DeletePostDialog item={item} open={open} onOpenChange={setOpen} />
    </>
  )
}
