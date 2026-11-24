import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** Small client-only UI state: which workspace and brand are active. */
interface WorkspaceState {
  workspaceId: string | null
  brandId: string | null
  setWorkspace: (id: string) => void
  setBrand: (id: string | null) => void
  clear: () => void
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      workspaceId: null,
      brandId: null,
      setWorkspace: (id) => set({ workspaceId: id, brandId: null }),
      setBrand: (id) => set({ brandId: id }),
      clear: () => set({ workspaceId: null, brandId: null }),
    }),
    { name: 'cf-workspace' },
  ),
)
