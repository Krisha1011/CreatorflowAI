/** A post idea's picture as it could look on Compare: the words in a font style, the
 * brand's colours and stickers drawn on top of the picture (the image itself has no words).
 * The looks themselves are in looks.ts. */
import { Image as ImageIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import { cn } from '@/lib/cn'
import type { ExtraId, Look } from './looks'

/** A 12-point starburst, for the "New" badge. */
const BURST = Array.from({ length: 24 }, (_, i) => {
  const r = i % 2 ? 39 : 50
  const a = (i * Math.PI) / 12
  return `${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`
}).join(' ')

/** A four-point sparkle centred on x, y. */
function sparkle(x: number, y: number, s: number) {
  return `M${x} ${y - s} Q${x + s * 0.18} ${y - s * 0.18} ${x + s} ${y} Q${x + s * 0.18} ${y + s * 0.18} ${x} ${y + s} Q${x - s * 0.18} ${y + s * 0.18} ${x - s} ${y} Q${x - s * 0.18} ${y - s * 0.18} ${x} ${y - s}Z`
}

/** White lines with a soft shadow stay visible on light and dark pictures alike. */
const INK: CSSProperties = { filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.55))' }

/** The post's picture with the AI's look drawn on it: the words in the look's font and its
 * stickers. Without a picture yet, the brand's colour stands in. Sized to fill Instagram's
 * 4:5 frame; a carousel shows its slide dots. */
export function IdeaPicture({
  look,
  has,
  words,
  picture,
  accent,
  handle,
  product,
  slides = 1,
}: {
  look: Look
  has: (id: ExtraId) => boolean
  words: string
  picture: string | null
  accent: string
  handle: string
  product: string
  slides?: number
}) {
  const text = words.trim()
  return (
    <div className="@container relative aspect-[4/5] overflow-hidden bg-ink">
      {picture ? (
        <img src={picture} alt="" className="absolute inset-0 size-full object-cover" />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0 grid place-items-center"
          style={{ background: `linear-gradient(150deg, ${accent}, #1e1b24)` }}
        >
          <ImageIcon className="size-1/4 text-white/30" />
        </div>
      )}

      {look.id === 'bold' && (
        <>
          <span
            aria-hidden
            className="absolute inset-0 bg-linear-to-t from-black/45 via-transparent to-transparent"
          />
          {has('speed') && (
            <svg
              aria-hidden
              viewBox="0 0 100 125"
              className="absolute inset-0 size-full"
              style={INK}
            >
              {[
                [6, 58, 30, 52],
                [4, 66, 34, 60],
                [8, 74, 28, 69],
              ].map(([x1, y1, x2, y2], i) => (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#fff"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
              ))}
            </svg>
          )}
          {has('badge') && (
            <svg
              aria-hidden
              viewBox="0 0 100 100"
              className="absolute top-[5%] right-[5%] w-[27%] rotate-12"
              style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.35))' }}
            >
              <polygon points={BURST} style={{ fill: accent }} />
              <text
                x="50"
                y="59"
                textAnchor="middle"
                fontSize="25"
                fill="#fff"
                style={{ fontFamily: look.stack, letterSpacing: '0.04em' }}
              >
                NEW
              </text>
            </svg>
          )}
          {text && (
            <p
              className="absolute inset-x-[6%] bottom-[7%] m-0 leading-[1.08] text-white uppercase"
              style={{
                fontFamily: look.stack,
                fontSize: '11.5cqw',
                transform: 'skewX(-8deg)',
                overflowWrap: 'anywhere',
              }}
            >
              <span
                style={
                  has('block')
                    ? {
                        background: accent,
                        padding: '0.02em 0.2em',
                        boxDecorationBreak: 'clone',
                        WebkitBoxDecorationBreak: 'clone',
                      }
                    : { textShadow: '0 2px 10px rgba(0,0,0,0.6)' }
                }
              >
                {text}
              </span>
            </p>
          )}
        </>
      )}

      {look.id === 'doodle' && (
        <>
          {(has('arrow') || has('circle') || has('sparkles')) && (
            <svg
              aria-hidden
              viewBox="0 0 100 125"
              fill="none"
              stroke="#fff"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute inset-0 size-full"
              style={INK}
            >
              {has('circle') && (
                <path d="M30 80 C24 64 60 54 76 66 C90 77 64 96 42 92 C26 89 22 76 36 69" />
              )}
              {has('arrow') && (
                <>
                  <path d="M22 36 C14 50 22 62 38 66" />
                  <path d="M31 61 L38 66 L30 70" />
                </>
              )}
              {has('sparkles') && (
                <g fill="#fff" stroke="none">
                  <path d={sparkle(82, 42, 6)} />
                  <path d={sparkle(90, 52, 3.5)} />
                  <path d={sparkle(14, 104, 4.5)} />
                </g>
              )}
            </svg>
          )}
          {text && (
            <div
              className="absolute inset-x-[7%] top-[6%] text-white"
              style={{ transform: 'rotate(-4deg)', transformOrigin: 'left top' }}
            >
              <p
                className="m-0 leading-[1.15]"
                style={{
                  fontFamily: look.stack,
                  fontSize: '8.5cqw',
                  fontWeight: 700,
                  textShadow: '0 2px 6px rgba(0,0,0,0.6)',
                  overflowWrap: 'anywhere',
                }}
              >
                {text}
              </p>
              <svg
                aria-hidden
                viewBox="0 0 100 8"
                className="mt-0.5 block h-[2.4cqw] w-[62%]"
                style={INK}
              >
                <path
                  d="M2 5 Q8 1 14 5 T26 5 T38 5 T50 5 T62 5 T74 5 T86 5 T98 5"
                  fill="none"
                  stroke="#fff"
                  strokeWidth={2.4}
                  strokeLinecap="round"
                />
              </svg>
            </div>
          )}
        </>
      )}

      {look.id === 'clean' && (
        <>
          <span
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-black/60 to-transparent"
          />
          {has('frame') && (
            <span
              aria-hidden
              className="absolute inset-[4.5%] rounded-[4px] border-[1.5px] border-white/85"
            />
          )}
          {has('tag') && (
            <span
              className="absolute top-[8.5%] left-[8.5%] max-w-[52%] truncate rounded-full bg-white/90 text-[#1e1b24] uppercase"
              style={{ fontSize: '3.3cqw', padding: '0.5cqw 2.4cqw', letterSpacing: '0.12em' }}
            >
              {product}
            </span>
          )}
          {has('handle') && (
            <span
              className="absolute top-[8.5%] right-[8.5%] max-w-[36%] truncate text-white"
              style={{ fontSize: '3.4cqw', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}
            >
              {handle}
            </span>
          )}
          {text && (
            <p
              className="absolute inset-x-[10%] bottom-[10%] m-0 text-center leading-[1.15] text-white"
              style={{
                fontFamily: look.stack,
                fontSize: '8cqw',
                letterSpacing: '0.01em',
                overflowWrap: 'anywhere',
              }}
            >
              <span aria-hidden className="mx-auto mb-[2.5cqw] block h-px w-[14%] bg-white/80" />
              {text}
            </p>
          )}
        </>
      )}
      {slides > 1 && (
        <div aria-hidden className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1">
          {Array.from({ length: slides }, (_, i) => (
            <span
              key={i}
              className={cn('size-1.5 rounded-full', i === 0 ? 'bg-[#3897f0]' : 'bg-white/70')}
            />
          ))}
        </div>
      )}
    </div>
  )
}
