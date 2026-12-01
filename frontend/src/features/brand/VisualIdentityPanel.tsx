import { useRef, useState } from 'react'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  Field,
  Input,
  Note,
  Select,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import {
  useBrandAssets,
  useDeleteBrandAsset,
  useRenameBrandAsset,
  useUpdateBrand,
  useUploadBrandAsset,
} from '@/lib/queries'
import type { Brand, BrandAsset, BrandVisual } from '@/lib/types'

const ACCEPT = 'image/png,image/jpeg,image/webp'
const POSITIONS: { value: BrandVisual['logo_position']; label: string }[] = [
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'top-left', label: 'Top left' },
]
const HEX = /^#[0-9a-f]{6}$/i

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/** A checkerboard behind images so a transparent logo is visible. */
const checker =
  'bg-[length:16px_16px] bg-[linear-gradient(45deg,#eee_25%,transparent_25%),linear-gradient(-45deg,#eee_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#eee_75%),linear-gradient(-45deg,transparent_75%,#eee_75%)] bg-[position:0_0,0_8px,8px_-8px,-8px_0]'

function LogoCard({ brandId, logo }: { brandId: string; logo: BrandAsset | undefined }) {
  const upload = useUploadBrandAsset(brandId)
  const input = useRef<HTMLInputElement>(null)

  async function onFile(file: File | undefined) {
    if (!file) return
    try {
      await upload.mutateAsync({ file, kind: 'logo' })
      toast.success(logo ? 'Logo replaced' : 'Logo uploaded')
    } catch (e) {
      toast.error(errorText(e, 'Could not upload the logo'))
    }
    if (input.current) input.current.value = ''
  }

  return (
    <Card>
      <CardTitle title="Logo" />
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={`grid size-[120px] shrink-0 place-items-center overflow-hidden rounded-md border border-line ${checker}`}
        >
          {logo ? (
            <img src={logo.thumb_url} alt="Brand logo" className="max-h-[110px] max-w-[110px]" />
          ) : (
            <span className="text-[11px] text-muted">No logo yet</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="mt-0 text-[12px]">
            The app places your real logo on every image (the AI never draws it), and uses it as the
            profile picture in post previews.
          </p>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label="Logo file"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          <Button onClick={() => input.current?.click()} loading={upload.isPending}>
            {logo ? 'Replace logo' : 'Upload logo'}
          </Button>
        </div>
      </div>
      <Note>A PNG with a transparent background looks best. JPEG, PNG or WebP, up to 10 MB.</Note>
    </Card>
  )
}

function ProductRow({ brandId, asset }: { brandId: string; asset: BrandAsset }) {
  const rename = useRenameBrandAsset(brandId)
  const remove = useDeleteBrandAsset(brandId)
  const [name, setName] = useState(asset.name)

  async function save() {
    const next = name.trim()
    if (!next || next === asset.name) return setName(asset.name)
    try {
      await rename.mutateAsync({ id: asset.id, name: next })
      toast.success('Product renamed')
    } catch (e) {
      toast.error(errorText(e, 'Could not rename the product'))
    }
  }

  return (
    <li className="flex items-center gap-3 border-b border-line py-2.5 last:border-0">
      <img
        src={asset.thumb_url}
        alt={asset.name}
        className="size-14 shrink-0 rounded-md border border-line object-cover"
      />
      <Input
        aria-label={`Product name for ${asset.name}`}
        value={name}
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void save()}
        className="min-w-0 flex-1"
      />
      <Button
        size="sm"
        variant="ghost"
        loading={remove.isPending}
        aria-label={`Delete ${asset.name}`}
        onClick={async () => {
          try {
            await remove.mutateAsync(asset.id)
            toast.success(`Deleted “${asset.name}”`)
          } catch (e) {
            toast.error(errorText(e, 'Could not delete the photo'))
          }
        }}
      >
        Delete
      </Button>
    </li>
  )
}

function ProductsCard({ brandId, products }: { brandId: string; products: BrandAsset[] }) {
  const upload = useUploadBrandAsset(brandId)
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)

  async function add() {
    if (!file || !name.trim()) return
    try {
      await upload.mutateAsync({ file, kind: 'product', name: name.trim() })
      toast.success(`Added “${name.trim()}”`)
      setName('')
      setFile(null)
      if (input.current) input.current.value = ''
    } catch (e) {
      toast.error(errorText(e, 'Could not upload the photo'))
    }
  }

  return (
    <Card>
      <CardTitle
        title="Product photos"
        action={<span className="text-[10px] text-muted">{products.length} of 30</span>}
      />
      <p className="mt-0 text-[12px]">
        Real photos of what you sell, each named after the product. When a post is about a product
        (picked in the Studio or named in the brief), the AI builds the scene around this photo, so
        it stays your real product.
      </p>
      {products.length ? (
        <ul aria-label="Product photos" className="m-0 list-none p-0">
          {products.map((p) => (
            <ProductRow key={p.id} brandId={brandId} asset={p} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon="📦"
          title="No product photos yet"
          description="Without them the AI invents a scene from the brief alone."
        />
      )}
      <div className="mt-3 grid gap-2 rounded-md bg-bg p-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <Field label="Product name" className="my-0">
          <Input
            value={name}
            maxLength={120}
            placeholder="e.g. Blooming Hoop kit"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label="Product photo file"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <Button variant="light" onClick={() => input.current?.click()}>
            {file ? file.name.slice(0, 18) : 'Choose photo'}
          </Button>
        </div>
        <Button
          onClick={() => void add()}
          loading={upload.isPending}
          disabled={!file || !name.trim()}
        >
          Add product
        </Button>
      </div>
    </Card>
  )
}

function LookCard({ brand }: { brand: Brand }) {
  const update = useUpdateBrand(brand.id)
  const v = brand.visual
  const [colors, setColors] = useState<string[]>(v.colors.length ? v.colors : ['#7657e8'])
  const [position, setPosition] = useState(v.logo_position)
  const [size, setSize] = useState(v.logo_size)
  const [handle, setHandle] = useState(v.handle)
  const valid = colors.every((c) => HEX.test(c))

  async function save() {
    try {
      await update.mutateAsync({
        visual: {
          colors,
          font: v.font,
          logo_position: position,
          logo_size: size,
          handle: handle.trim(),
        },
      })
      toast.success('Brand look saved')
    } catch (e) {
      toast.error(errorText(e, 'Could not save the brand look'))
    }
  }

  return (
    <Card>
      <CardTitle title="Brand look" action={<Tag tone="gray">Font: {v.font}</Tag>} />
      <Field
        label="Brand colours"
        hint="Used for carousel text accents and to guide the image style (up to 4)."
      >
        <div className="flex flex-wrap items-center gap-2">
          {colors.map((c, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1 rounded-sm border border-line px-1.5 py-1"
            >
              <input
                type="color"
                aria-label={`Brand colour ${i + 1}`}
                value={HEX.test(c) ? c : '#000000'}
                onChange={(e) => setColors(colors.map((x, j) => (j === i ? e.target.value : x)))}
                className="size-6 cursor-pointer border-0 bg-transparent p-0"
              />
              <code className="text-[11px]">{c}</code>
              {colors.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove colour ${i + 1}`}
                  className="text-[12px] text-muted"
                  onClick={() => setColors(colors.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              )}
            </span>
          ))}
          {colors.length < 4 && (
            <Button size="sm" variant="ghost" onClick={() => setColors([...colors, '#e96b9c'])}>
              ＋ Colour
            </Button>
          )}
        </div>
      </Field>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Logo position on images">
          <Select
            value={position}
            onChange={(e) => setPosition(e.target.value as BrandVisual['logo_position'])}
          >
            {POSITIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`Logo size: ${size}% of the image width`}>
          <input
            type="range"
            min={6}
            max={30}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            className="w-full accent-violet"
          />
        </Field>
      </div>
      <Field label="Social handle" hint="Shown in post previews, e.g. @crafty_k">
        <Input value={handle} maxLength={60} onChange={(e) => setHandle(e.target.value)} />
      </Field>
      <Button onClick={() => void save()} loading={update.isPending} disabled={!valid}>
        Save brand look
      </Button>
      <Note>
        On carousel slides the logo moves to the top-left so it never covers the slide text.
      </Note>
    </Card>
  )
}

/** Owner: the logo, real product photos and brand look the image step uses. */
export function VisualIdentityPanel({ brand }: { brand: Brand }) {
  const assets = useBrandAssets(brand.id)
  const items = assets.data ?? []
  return (
    <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-2">
      <div className="grid gap-4">
        <LogoCard brandId={brand.id} logo={items.find((a) => a.kind === 'logo')} />
        <LookCard key={brand.updated_at} brand={brand} />
      </div>
      <ProductsCard brandId={brand.id} products={items.filter((a) => a.kind === 'product')} />
    </div>
  )
}
