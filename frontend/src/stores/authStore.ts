/**
 * Demo session store.
 *
 * SECURITY NOTE: this state — including the copy optionally saved to
 * localStorage when "remember" is chosen — lives in the browser and can be
 * edited by anyone using it. It is NOT trusted authorization. It holds only a
 * fictional public profile and an expiry time: never passwords, reset codes,
 * tokens or financial data. Real authentication and role permissions will be
 * enforced by the server in the backend phase.
 */
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { isUserRole } from "@/lib/roles"
import { authService } from "@/src/services/auth.service"
import type { AuthResult, AuthUser, LoginCredentials } from "@/src/types/auth.types"

export const DEMO_SESSION_DURATION_MS = 30 * 60 * 1000

export type AuthStatus = "anonymous" | "authenticated" | "expired"

type AuthState = {
  user: AuthUser | null
  status: AuthStatus
  /** Epoch milliseconds at which the demo session expires. */
  expiresAt: number | null
  remember: boolean
  isLoading: boolean
}

type AuthActions = {
  signIn: (
    credentials: LoginCredentials,
    options: { remember: boolean }
  ) => Promise<AuthResult<AuthUser>>
  signOut: () => Promise<void>
  /** Re-checks the current session and expires it once its time is up. */
  restoreSession: () => void
  expireSession: () => void
  clearSession: () => void
  reset: () => void
}

type PersistedSession = Partial<Pick<AuthState, "user" | "expiresAt">>

const initialState: AuthState = {
  user: null,
  status: "anonymous",
  expiresAt: null,
  remember: false,
  isLoading: false,
}

export const useAuthStore = create<AuthState & AuthActions>()(
  persist(
    (set, get) => ({
      ...initialState,

      async signIn(credentials, { remember }) {
        set({ isLoading: true })
        const result = await authService.login(credentials)
        if (result.ok) {
          set({
            user: result.data,
            status: "authenticated",
            expiresAt: Date.now() + DEMO_SESSION_DURATION_MS,
            remember,
            isLoading: false,
          })
        } else {
          set({ isLoading: false })
        }
        return result
      },

      async signOut() {
        set({ isLoading: true })
        await authService.logout()
        get().reset()
      },

      restoreSession() {
        const { status, expiresAt } = get()
        if (status === "authenticated" && (expiresAt === null || expiresAt <= Date.now())) {
          get().expireSession()
        }
      },

      expireSession() {
        set({ user: null, status: "expired", expiresAt: null, remember: false })
      },

      clearSession() {
        set({ user: null, status: "anonymous", expiresAt: null, remember: false })
      },

      reset() {
        set({ ...initialState })
      },
    }),
    {
      name: "nkrankwanta-demo-session",
      version: 1,
      storage: createJSONStorage<PersistedSession>(() => localStorage),
      // Persist the minimum fictional metadata, and only when "remember" is on.
      partialize: (state): PersistedSession =>
        state.remember && state.status === "authenticated"
          ? { user: state.user, expiresAt: state.expiresAt }
          : {},
      merge: (persisted, current) => {
        const saved = persisted as PersistedSession | undefined
        if (!saved?.user || !isUserRole(saved.user.role) || typeof saved.expiresAt !== "number") {
          return current
        }
        if (saved.expiresAt <= Date.now()) {
          return { ...current, status: "expired" }
        }
        return {
          ...current,
          user: saved.user,
          expiresAt: saved.expiresAt,
          remember: true,
          status: "authenticated",
        }
      },
    }
  )
)
