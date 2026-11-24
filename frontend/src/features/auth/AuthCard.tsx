import type { ReactNode } from 'react'

/** Shared frame for /login and /signup, using the prototype's hero gradient. */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: ReactNode
}) {
  return (
    <div className="grid min-h-screen place-items-center bg-linear-[112deg] from-[#29213f] via-[#6349bb] via-58% to-[#d66c9a] px-4 py-10">
      <div className="w-full max-w-md rounded-xl bg-paper p-7 shadow-card">
        <div className="mb-5 flex items-center gap-2.5">
          <div
            aria-hidden
            className="grid size-[37px] place-items-center rounded-md bg-linear-135 from-[#9c7bff] to-[#f17da8] text-xl text-white"
          >
            ✳
          </div>
          <div className="text-[15px] font-extrabold tracking-tight">CreatorFlow AI</div>
        </div>
        <h1 className="m-0 text-[22px] font-extrabold tracking-tight">{title}</h1>
        <p className="mt-1 mb-2 text-muted">{subtitle}</p>
        {children}
      </div>
    </div>
  )
}
