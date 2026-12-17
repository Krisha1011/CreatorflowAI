import * as RD from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Button } from './Button'

interface BaseProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  className?: string
}

const overlay = 'cf-overlay fixed inset-0 z-40 bg-bg-deep/55 backdrop-blur-[6px]'

function CloseX() {
  return (
    <RD.Close
      aria-label="Close"
      className="-mt-1 -mr-2 grid size-9 shrink-0 place-items-center rounded-[11px] pointer-coarse:size-11 text-muted transition-colors hover:bg-ink/[0.06] hover:text-ink"
    >
      <X aria-hidden className="size-[18px]" />
    </RD.Close>
  )
}

/** Centered modal dialog. */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: BaseProps) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className={overlay} />
        <RD.Content
          className={cn(
            'cf-modal fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-line bg-paper p-6 shadow-pop',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <RD.Title className="m-0 text-[19px] font-semibold">{title}</RD.Title>
              {description ? (
                <RD.Description className="mt-1 text-[12.5px] text-muted">
                  {description}
                </RD.Description>
              ) : (
                <RD.Description className="sr-only">{title}</RD.Description>
              )}
            </div>
            <CloseX />
          </div>
          <div className="mt-2">{children}</div>
          {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  )
}

/** Right-side panel (full width on phones). */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: BaseProps) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className={overlay} />
        <RD.Content
          className={cn(
            'cf-drawer fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l border-line bg-paper shadow-pop sm:inset-y-2.5 sm:right-2.5 sm:w-[calc(100%-20px)] sm:overflow-hidden sm:rounded-xl sm:border',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
            <div className="min-w-0">
              <RD.Title className="m-0 truncate text-[17px] font-semibold">{title}</RD.Title>
              {description ? (
                <RD.Description className="mt-1 text-[12.5px] text-muted">
                  {description}
                </RD.Description>
              ) : (
                <RD.Description className="sr-only">{title}</RD.Description>
              )}
            </div>
            <CloseX />
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-subtle/60 px-6 py-3.5">
              {footer}
            </div>
          )}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  )
}

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  destructive?: boolean
  /** e.g. until a required comment is typed. */
  confirmDisabled?: boolean
  onConfirm: () => void | Promise<void>
  /** Optional extra content, e.g. a comment field. */
  children?: ReactNode
}

/** Confirmation for irreversible actions; the confirm button awaits onConfirm. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive,
  confirmDisabled,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            loading={busy}
            disabled={confirmDisabled}
            onClick={async () => {
              setBusy(true)
              try {
                await onConfirm()
                onOpenChange(false)
              } finally {
                setBusy(false)
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  )
}
