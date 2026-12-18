import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaceStore } from '@/app/workspace'
import { api, qs, uploadWithProgress } from '@/lib/api'
import { keys, useInvalidateContent } from '@/lib/queries'
import type { AIReelCreate, AIReelSettings, Reel, ReelPatch, ScriptPatch } from './types'

export const reelKeys = {
  all: (ws: string | null) => ['ws', ws, 'reels'] as const,
  list: (ws: string | null, brand: string) => ['ws', ws, 'reels', 'list', brand] as const,
  aiList: (ws: string | null, brand: string) => ['ws', ws, 'reels', 'list', 'ai', brand] as const,
  aiSettings: (ws: string | null) => ['ws', ws, 'reels', 'ai-settings'] as const,
  one: (ws: string | null, id: string) => ['ws', ws, 'reels', 'one', id] as const,
}

/** Something is happening on the server that the page should follow. */
export function isBusy(r: Reel | undefined): boolean {
  if (!r) return false
  return (
    r.status === 'preparing' ||
    r.status === 'building' ||
    r.plan?.script_status === 'writing' ||
    r.ai_status === 'waiting' ||
    r.ai_status === 'running' ||
    r.subs_status === 'running' ||
    // Clips added while editing, getting ready.
    (r.status === 'ready' && r.clips.some((c) => !c.ready)) ||
    r.render_status === 'queued' ||
    r.render_status === 'rendering'
  )
}

export function useReels(brandId: string | undefined) {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  return useQuery({
    queryKey: reelKeys.list(ws, brandId ?? ''),
    queryFn: () =>
      api.get<{ items: Reel[] }>(`/reels${qs({ brand_id: brandId })}`).then((r) => r.items),
    enabled: !!ws && !!brandId,
  })
}

export function useReel(id: string | undefined) {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  return useQuery({
    queryKey: reelKeys.one(ws, id ?? ''),
    queryFn: () => api.get<Reel>(`/reels/${id}`),
    enabled: !!ws && !!id,
    // Previews, AI suggestions and the render happen in the background: follow them.
    refetchInterval: (q) => (isBusy(q.state.data) ? 2000 : false),
  })
}

/** Put the server's answer in the cache, and refresh lists that show reels. */
function useStore() {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  const qc = useQueryClient()
  return (r: Reel) => {
    qc.setQueryData(reelKeys.one(ws, r.id), r)
    void qc.invalidateQueries({ queryKey: ['ws', ws, 'reels', 'list'] })
  }
}

export function useCreateReel() {
  const store = useStore()
  return useMutation({
    mutationFn: (body: { brand_id: string; title?: string; use_documents?: boolean }) =>
      api.post<Reel>('/reels', body),
    onSuccess: store,
  })
}

export function uploadClip(
  reelId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
) {
  const form = new FormData()
  form.append('file', file)
  return uploadWithProgress<Reel>(`/reels/${reelId}/clips`, form, onProgress, signal)
}

/** Upload the reel's background song (replacing the one before). */
export function uploadMusic(reelId: string, file: File, onProgress: (fraction: number) => void) {
  const form = new FormData()
  form.append('file', file)
  return uploadWithProgress<Reel>(`/reels/${reelId}/music`, form, onProgress)
}

/** Put a reel the server answered with in the cache (after an upload made outside a mutation). */
export function useStoreReel() {
  return useStore()
}

/** Upload a recorded voiceover (the new one is the last in Reel.voices). */
export function uploadVoice(reelId: string, file: File, onProgress: (fraction: number) => void) {
  const form = new FormData()
  form.append('file', file)
  return uploadWithProgress<Reel>(`/reels/${reelId}/voices`, form, onProgress)
}

export function useRemoveVoice(reelId: string) {
  const store = useStore()
  return useMutation({
    mutationFn: (voiceId: string) => api.delete<Reel>(`/reels/${reelId}/voices/${voiceId}`),
    onSuccess: store,
  })
}

export function useRemoveMusic() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.delete<Reel>(`/reels/${id}/music`),
    onSuccess: store,
  })
}

export function useStartEditing() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.post<Reel>(`/reels/${id}/start`),
    onSuccess: store,
  })
}

export function useSaveReel(id: string) {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: ReelPatch) => api.patch<Reel>(`/reels/${id}`, body),
    // Only the server's view of status fields is taken; the editor keeps its own edits.
    onSuccess: (r) => qc.setQueryData(reelKeys.one(ws, r.id), r),
  })
}

export function useRetryAi() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.post<Reel>(`/reels/${id}/ai`),
    onSuccess: store,
  })
}

/** Have the AI write subtitles for what is said (they replace any made before). */
export function useMakeSubtitles() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.post<Reel>(`/reels/${id}/subtitles`),
    onSuccess: store,
  })
}

export function useRenderReel() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.post<Reel>(`/reels/${id}/render`),
    onSuccess: store,
  })
}

export function useDeleteReel() {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/reels/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reelKeys.all(ws) }),
  })
}

/** When a render finishes, the post (and usage) changed too. */
export function useRefreshAfterRender() {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  const qc = useQueryClient()
  const invalidate = useInvalidateContent()
  return () => {
    invalidate()
    void qc.invalidateQueries({ queryKey: keys.usage(ws) })
  }
}

// ---------------- AI reels ----------------
export function useAIReelSettings() {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  return useQuery({
    queryKey: reelKeys.aiSettings(ws),
    queryFn: () => api.get<AIReelSettings>('/ai-reels/settings'),
    enabled: !!ws,
  })
}

export function useAIReels(brandId: string | undefined) {
  const ws = useWorkspaceStore((s) => s.workspaceId)
  return useQuery({
    queryKey: reelKeys.aiList(ws, brandId ?? ''),
    queryFn: () =>
      api.get<{ items: Reel[] }>(`/ai-reels${qs({ brand_id: brandId })}`).then((r) => r.items),
    enabled: !!ws && !!brandId,
  })
}

export function useCreateAIReel() {
  const store = useStore()
  const ws = useWorkspaceStore((s) => s.workspaceId)
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ body, photos }: { body: AIReelCreate; photos: File[] }) => {
      // The request as JSON, with the product photos next to it.
      const form = new FormData()
      form.append('data', JSON.stringify(body))
      photos.forEach((p) => form.append('photos', p, p.name))
      return api.post<Reel>('/ai-reels', form)
    },
    onSuccess: (r) => {
      store(r)
      void qc.invalidateQueries({ queryKey: reelKeys.aiSettings(ws) })
    },
  })
}

/** A new script for the same request. */
export function useRewriteScript() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.post<Reel>(`/ai-reels/${id}/script`),
    onSuccess: store,
  })
}

export function useEditScript(id: string) {
  const store = useStore()
  return useMutation({
    mutationFn: (body: ScriptPatch) => api.patch<Reel>(`/ai-reels/${id}/script`, body),
    onSuccess: store,
  })
}

/** Make (or make again) the reel from its script. */
export function useBuildAIReel() {
  const store = useStore()
  return useMutation({
    mutationFn: (id: string) => api.post<Reel>(`/ai-reels/${id}/build`),
    onSuccess: store,
  })
}

export function useSwapPicture(id: string) {
  const store = useStore()
  return useMutation({
    mutationFn: (sceneId: string) => api.post<Reel>(`/ai-reels/${id}/scenes/${sceneId}/swap`),
    onSuccess: store,
  })
}
