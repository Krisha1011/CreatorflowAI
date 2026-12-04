import { http, HttpResponse } from 'msw'
import type {
  AutofillInput,
  Brand,
  BrandAsset,
  BrandSuggestion,
  BrandGuidelines,
  KnowledgeDocument,
  RetrievedChunk,
} from '@/lib/types'
import { db, DEFAULT_VISUAL, SAMPLE_IMAGE } from '../db'
import { API, MOCK_MODE, apiError, guarded, newId, notFound, sleep } from '../utils'

type IdParams = { id: string }

function findBrand(id: string, brandIds: Set<string>) {
  // Tenancy: a brand outside the caller's workspace is a 404, never a 403.
  if (!brandIds.has(id)) return undefined
  // Partial mode: real brand ids (UUIDs) map onto the demo brand's sample data.
  return db.brands.find((b) => b.id === id) ?? (MOCK_MODE === 'partial' ? db.brands[0] : undefined)
}

function latestGuidelines(brandId: string) {
  return db.guidelines
    .filter((g) => g.brand_id === brandId)
    .sort((a, b) => b.version - a.version)[0]
}

/** Walk an uploaded document through the ingestion states (simulated). */
async function simulateIngestion(doc: KnowledgeDocument) {
  for (const status of ['extracting', 'chunking', 'embedding', 'ready'] as const) {
    await sleep(1200)
    doc.status = status
  }
  doc.chunk_count = Math.max(3, Math.round(doc.size_bytes / 4000))
}

export const brandHandlers = [
  http.get(
    `${API}/brands`,
    guarded(({ ctx }) =>
      HttpResponse.json({
        items: db.brands.filter((b) => ctx.brandIds.has(b.id)),
        next_cursor: null,
      }),
    ),
  ),

  http.post(
    `${API}/brands`,
    guarded(async ({ request, ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
      }
      const body = (await request.json()) as Partial<Brand>
      if (!body.name?.trim()) return apiError(422, 'validation_error', 'Name is required')
      const now = new Date().toISOString()
      const brand: Brand = {
        id: newId('b'),
        workspace_id: ctx.workspace.id,
        name: body.name,
        description: body.description ?? '',
        industry: body.industry ?? null,
        website: body.website ?? null,
        primary_platform: body.primary_platform ?? 'instagram',
        visual: { ...DEFAULT_VISUAL },
        created_at: now,
        updated_at: now,
      }
      db.brands.push(brand)
      return HttpResponse.json(brand, { status: 201 })
    }),
  ),

  http.get(
    `${API}/brands/:id`,
    guarded<IdParams>(({ params, ctx }) => {
      const brand = findBrand(params.id, ctx.brandIds)
      return brand ? HttpResponse.json(brand) : notFound('Brand')
    }),
  ),

  http.put(
    `${API}/brands/:id`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
      }
      const brand = findBrand(params.id, ctx.brandIds)
      if (!brand) return notFound('Brand')
      const body = (await request.json()) as Partial<Brand>
      if (body.name !== undefined && !body.name.trim()) {
        return apiError(422, 'validation_error', 'Name is required', [{ loc: ['name'] }])
      }
      Object.assign(brand, body, { id: brand.id, workspace_id: brand.workspace_id })
      brand.updated_at = new Date().toISOString()
      return HttpResponse.json(brand)
    }),
  ),

  http.get(
    `${API}/brands/:id/guidelines`,
    guarded<IdParams>(({ params, ctx }) => {
      if (!findBrand(params.id, ctx.brandIds)) return notFound('Brand')
      const g = latestGuidelines(params.id)
      return g ? HttpResponse.json(g) : notFound('Guidelines')
    }),
  ),

  /** Saving guidelines creates a new version (never edits in place). */
  http.put(
    `${API}/brands/:id/guidelines`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
      }
      if (!findBrand(params.id, ctx.brandIds)) return notFound('Brand')
      const body = (await request.json()) as Omit<
        BrandGuidelines,
        'id' | 'brand_id' | 'version' | 'created_at'
      >
      const prev = latestGuidelines(params.id)
      const next: BrandGuidelines = {
        ...body,
        id: newId('g'),
        brand_id: params.id,
        version: (prev?.version ?? 0) + 1,
        created_at: new Date().toISOString(),
      }
      db.guidelines.push(next)
      return HttpResponse.json(next)
    }),
  ),

  http.get(
    `${API}/brands/:id/knowledge`,
    guarded<IdParams>(({ params, ctx }) => {
      if (!findBrand(params.id, ctx.brandIds)) return notFound('Brand')
      return HttpResponse.json({
        items: db.knowledge.filter((d) => d.brand_id === params.id),
        next_cursor: null,
      })
    }),
  ),

  http.post(
    `${API}/brands/:id/knowledge`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
      }
      if (!findBrand(params.id, ctx.brandIds)) return notFound('Brand')
      const form = await request.formData()
      const file = form.get('file')
      if (!(file instanceof File)) return apiError(422, 'validation_error', 'A file is required')
      const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
      if (!['pdf', 'docx', 'txt', 'md'].includes(ext)) {
        return apiError(415, 'unsupported_type', 'Upload a PDF, DOCX, TXT or MD file')
      }
      if (file.size > 10 * 1024 * 1024) {
        return apiError(413, 'file_too_large', 'Files must be 10 MB or smaller')
      }
      const doc: KnowledgeDocument = {
        id: newId('kd'),
        brand_id: params.id,
        filename: file.name,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
        doc_type: (form.get('doc_type') as KnowledgeDocument['doc_type']) ?? 'guideline',
        status: 'uploaded',
        chunk_count: 0,
        error: null,
        flagged_injection: false,
        created_at: new Date().toISOString(),
      }
      db.knowledge.unshift(doc)
      void simulateIngestion(doc)
      return HttpResponse.json(doc, { status: 202 })
    }),
  ),

  http.delete(
    `${API}/knowledge/:id`,
    guarded<IdParams>(({ params, ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
      }
      const idx = db.knowledge.findIndex((d) => d.id === params.id && ctx.brandIds.has(d.brand_id))
      if (idx < 0) return notFound('Document')
      db.knowledge.splice(idx, 1)
      return new HttpResponse(null, { status: 204 })
    }),
  ),

  http.post(
    `${API}/brands/:id/knowledge/search`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      if (!findBrand(params.id, ctx.brandIds)) return notFound('Brand')
      const { query } = (await request.json()) as { query: string }
      const g = latestGuidelines(params.id)
      const ready = db.knowledge.filter((d) => d.brand_id === params.id && d.status === 'ready')
      const snippets = [
        `Claims to avoid: ${g?.claims_to_avoid.join(', ')}. Words to avoid: ${g?.words_to_avoid.join(', ')}.`,
        `Voice: ${g?.voice.tone}. ${g?.notes}`,
        `Audience: ${g?.audience.segments.join(', ')}; pain points: ${g?.audience.pain_points.join(', ')}.`,
      ]
      const items: RetrievedChunk[] = ready.flatMap((d, i) =>
        snippets.slice(0, 2).map((text, j) => ({
          chunk_id: `${d.id}_ch${j}`,
          document_id: d.id,
          filename: d.filename,
          doc_type: d.doc_type,
          section: j === 0 ? 'Guardrails' : 'Voice',
          page: j + 2,
          score: Math.round((0.91 - i * 0.07 - j * 0.04) * 100) / 100,
          text: query.toLowerCase().includes('claim') ? snippets[0]! : text,
        })),
      )
      return HttpResponse.json({ items: items.slice(0, 5) })
    }),
  ),
  /** Mock of the grounded answer endpoint (real one: retrieve + Gemini). */
  http.post(
    `${API}/brands/:id/knowledge/ask`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      if (!findBrand(params.id, ctx.brandIds)) return notFound('Brand')
      const { question } = (await request.json()) as { question: string }
      const g = latestGuidelines(params.id)
      const ready = db.knowledge.filter((d) => d.brand_id === params.id && d.status === 'ready')
      if (!ready.length) {
        return HttpResponse.json({
          answer: 'This brand has no ready documents yet. Upload files in the Knowledge tab first.',
          found: false,
          model: null,
          prompt_version: 'knowledge_answer/v1',
          sources: [],
        })
      }
      const found = /claim|avoid|word/i.test(question)
      const sources = ready.slice(0, 2).map((d, i) => ({
        n: i + 1,
        cited: found && i === 0,
        chunk_id: `${d.id}_ch0`,
        document_id: d.id,
        filename: d.filename,
        doc_type: d.doc_type,
        section: 'Guardrails',
        page: null,
        score: Math.round((0.82 - i * 0.06) * 100) / 100,
        text: `Claims to avoid: ${g?.claims_to_avoid.join(', ')}. Words to avoid: ${g?.words_to_avoid.join(', ')}.`,
      }))
      return HttpResponse.json({
        answer: found
          ? `Avoid claims like ${g?.claims_to_avoid.join(' and ')} [S1].`
          : "I couldn't find that in this brand's documents.",
        found,
        model: 'mock',
        prompt_version: 'knowledge_answer/v1',
        sources,
      })
    }),
  ),

  // ---------- brand images (Phase 7) ----------
  http.get(
    `${API}/brands/:id/assets`,
    guarded<{ id: string }>(({ params, ctx }) => {
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      return HttpResponse.json({ items: db.brandAssets.filter((a) => a.brand_id === params.id) })
    }),
  ),

  /** Brand auto-fill: a fixed suggestion (like the AI reading a crochet shop's website). */
  http.post(
    `${API}/brands/:id/autofill`,
    guarded<{ id: string }>(async ({ request, params, ctx }) => {
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
      }
      const body = (await request.json()) as AutofillInput
      db.lastAutofill = body
      if (!body.website && !body.use_instagram && !body.about) {
        return apiError(
          422,
          'bad_source',
          'Add a website, connect Instagram or describe the brand first',
        )
      }
      const found: BrandSuggestion = {
        name: 'Loopy Knots',
        description: 'Handmade crochet scarves and plushies, hooked by hand in Pune.',
        industry: 'Handmade crochet',
        website: body.website ? 'https://loopyknots.example' : null,
        audience: ['Gift shoppers', 'Cosy home lovers'],
        voice: 'Playful and energetic',
        emoji_policy: 'light',
        words_to_use: ['handmade', 'cosy'],
        words_to_avoid: ['cheap'],
        hashtag_policy: '3-5 hashtags, such as #crochet #handmade',
        cta_style: 'Warm invitation to DM to order',
        colors: ['#7a2fb5', '#f5a623'],
        logo_url: body.website ? 'https://loopyknots.example/logo.png' : null,
        logo_preview: body.website ? SAMPLE_IMAGE : null,
        sources: [
          body.website && 'website',
          body.use_instagram && 'instagram',
          body.about && 'description',
        ].filter(Boolean) as string[],
      }
      return HttpResponse.json(found)
    }),
  ),

  http.post(
    `${API}/brands/:id/autofill/logo`,
    guarded<{ id: string }>(({ params, ctx }) => {
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      db.brandAssets = db.brandAssets.filter(
        (a) => !(a.brand_id === params.id && a.kind === 'logo'),
      )
      const asset: BrandAsset = {
        id: newId('ba'),
        brand_id: params.id,
        kind: 'logo',
        name: 'Logo',
        mime_type: 'image/png',
        width: 600,
        height: 600,
        size_bytes: 12_000,
        created_at: new Date().toISOString(),
        url: SAMPLE_IMAGE,
        thumb_url: SAMPLE_IMAGE,
      }
      db.brandAssets.push(asset)
      return HttpResponse.json(asset, { status: 201 })
    }),
  ),

  http.post(
    `${API}/brands/:id/assets`,
    guarded<{ id: string }>(async ({ request, params, ctx }) => {
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change brand images')
      }
      const form = await request.formData()
      const kind = String(form.get('kind')) as BrandAsset['kind']
      const name = String(form.get('name') ?? '').trim()
      if (kind === 'product' && !name) {
        return apiError(422, 'validation_error', 'Name the product this photo shows')
      }
      if (kind === 'logo') {
        db.brandAssets = db.brandAssets.filter(
          (a) => !(a.brand_id === params.id && a.kind === 'logo'),
        )
      }
      const asset: BrandAsset = {
        id: newId('ba'),
        brand_id: params.id,
        kind,
        name: kind === 'logo' ? 'Logo' : name,
        mime_type: 'image/png',
        width: 600,
        height: 600,
        size_bytes: 12_000,
        created_at: new Date().toISOString(),
        url: SAMPLE_IMAGE,
        thumb_url: SAMPLE_IMAGE,
      }
      db.brandAssets.push(asset)
      return HttpResponse.json(asset, { status: 201 })
    }),
  ),

  http.patch(
    `${API}/brand-assets/:id`,
    guarded<{ id: string }>(async ({ request, params, ctx }) => {
      const a = db.brandAssets.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      if (!a) return notFound('Image')
      if (ctx.role !== 'owner') return apiError(403, 'forbidden', 'Only the owner can do this')
      a.name = ((await request.json()) as { name: string }).name
      return HttpResponse.json(a)
    }),
  ),

  http.delete(
    `${API}/brand-assets/:id`,
    guarded<{ id: string }>(({ params, ctx }) => {
      const a = db.brandAssets.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      if (!a) return notFound('Image')
      if (ctx.role !== 'owner') return apiError(403, 'forbidden', 'Only the owner can do this')
      db.brandAssets = db.brandAssets.filter((x) => x.id !== a.id)
      return new HttpResponse(null, { status: 204 })
    }),
  ),
]
