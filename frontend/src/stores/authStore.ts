/**
 * Authentication state.
 *
 * LIVE MODE: the HttpOnly Better Auth session cookie is the only credential
 * and GET /api/v1/me is the authority for identity, role and readiness. This
 * store keeps a non-persisted copy of the public profile and the current
 * authentication stage; nothing is written to browser storage.
 *
 * DEMO MODE: the fictional profile and expiry may be saved to localStorage
 * when "remember" is chosen. That copy is editable by anyone using the
 * browser and is NOT trusted authorization.
 *
 * Never stores passwords, codes, TOTP secrets, backup codes or tokens.
 */
import { create } from "zustand"
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware"

import { isUserRole } from "@/lib/roles"
import { onSessionFailure } from "@/src/services/api-client"
import { IS_DEMO, IS_LIVE } from "@/src/services/app-mode"
import { authService } from "@/src/services/auth.service"
import type { AuthResult, AuthStage, AuthUser, LoginCredentials, LoginOutcome, SessionInfo } from "@/src/types/auth.types"

export const DEMO_SESSION_DURATION_MS = 30 * 60 * 1000
const DEMO_STORAGE_KEY = "nkrankwanta-demo-session"

export type AuthStatus = AuthStage

type AuthState = {
  user: AuthUser | null
  status: AuthStatus
  /** Live: email awaiting verification (memory only). */
  pendingEmail: string | null
  /** Epoch milliseconds at which the session expires (demo) or null. */
  expiresAt: number | null
  /** Live: when the current server session was created (sign-in time). */
  sessionCreatedAt: number | null
  remember: boolean
  isLoading: boolean
  /** One-off message for the sign-in page (memory only). */
  notice: AuthNotice | null
}

export type AuthNotice = "sign_out_unconfirmed" | "email_verified" | "challenge_cancelled"

type AuthActions = {
  /** Restores the session on start-up: from the server (live) or browser copy (demo). */
  initialize: () => Promise<void>
  signIn: (credentials: LoginCredentials, options: { remember: boolean }) => Promise<AuthResult<LoginOutcome>>
  /** Re-reads the server session; used after 2FA steps and to revalidate. */
  refreshSession: () => Promise<AuthResult<SessionInfo | null>>
  /** Signs out. `serverConfirmed` is false when the server could not confirm revocation. */
  signOut: () => Promise<{ serverConfirmed: boolean }>
  /** Demo: expires the browser session once its time is up. */
  restoreSession: () => void
  expireSession: () => void
  restrictAccount: () => void
  clearSession: () => void
  reset: () => void
  setNotice: (notice: AuthNotice | null) => void
}

type PersistedSession = Partial<Pick<AuthState, "user" | "expiresAt">>

const initialState: AuthState = {
  user: null,
  status: IS_LIVE ? "loading" : "anonymous",
  pendingEmail: null,
  expiresAt: null,
  sessionCreatedAt: null,
  remember: false,
  isLoading: false,
  notice: null,
}

/*
 * Incremented whenever the identity is cleared, so responses that arrive for
 * a previous identity (slow sign-in, session refresh) are ignored.
 */
let epoch = 0

const noStorage: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }

function stageFor(session: SessionInfo): AuthStage {
  if (session.user.status !== "active") return "restricted"
  if (session.fullAccess) return "authenticated"
  return session.nextStep === "verify_email" ? "verify_email" : "enroll_two_factor"
}

const timeOf = (value: string | null) => (value ? new Date(value).getTime() : null)

export const useAuthStore = create<AuthState & AuthActions>()(
  persist(
    (set, get) => {
      function applySession(session: SessionInfo | null) {
        if (!session) {
          // A session that disappeared while signed in has expired or been revoked.
          const wasSignedIn = get().status === "authenticated"
          set({ user: null, status: wasSignedIn ? "expired" : "anonymous", expiresAt: null, sessionCreatedAt: null })
          return
        }
        set({
          user: session.user,
          status: stageFor(session),
          expiresAt: timeOf(session.expiresAt),
          sessionCreatedAt: timeOf(session.createdAt),
        })
      }

      return {
        ...initialState,

        async initialize() {
          if (!IS_LIVE) return get().restoreSession()
          try {
            localStorage.removeItem(DEMO_STORAGE_KEY)
          } catch {
            // Storage may be unavailable; nothing is stored in live mode anyway.
          }
          await get().refreshSession()
        },

        async refreshSession() {
          const started = epoch
          const result = await authService.getSession()
          if (started !== epoch) return result
          if (result.ok) applySession(result.data)
          else if (result.error.code === "account_inactive") get().restrictAccount()
          else if (get().status === "loading") set({ status: "anonymous" })
          return result
        },

        async signIn(credentials, { remember }) {
          const started = epoch
          set({ isLoading: true })
          const result = await authService.login({ ...credentials, remember })
          if (started !== epoch) return result
          if (!result.ok) {
            set({ isLoading: false })
            return result
          }
          const outcome = result.data
          switch (outcome.next) {
            case "authenticated":
              set({
                user: outcome.user,
                status: "authenticated",
                expiresAt: IS_DEMO ? Date.now() + DEMO_SESSION_DURATION_MS : null,
                remember: IS_DEMO && remember,
                isLoading: false,
              })
              if (IS_LIVE) await get().refreshSession()
              break
            case "enroll_two_factor":
              set({ user: outcome.user, status: "enroll_two_factor", isLoading: false })
              break
            case "two_factor_challenge":
              set({ user: null, status: "two_factor_challenge", isLoading: false })
              break
            case "verify_email":
              set({ user: null, status: "verify_email", pendingEmail: outcome.email, isLoading: false })
              break
          }
          return result
        },

        async signOut() {
          set({ isLoading: true })
          const result = await authService.logout()
          get().reset()
          // Never claim the server revoked the session when it could not confirm it.
          if (!result.ok) set({ notice: "sign_out_unconfirmed" })
          return { serverConfirmed: result.ok }
        },

        restoreSession() {
          const { status, expiresAt } = get()
          if (IS_DEMO && status === "authenticated" && (expiresAt === null || expiresAt <= Date.now())) {
            get().expireSession()
          }
        },

        expireSession() {
          epoch += 1
          set({ user: null, status: "expired", expiresAt: null, sessionCreatedAt: null, remember: false, pendingEmail: null })
        },

        restrictAccount() {
          epoch += 1
          set({ user: null, status: "restricted", expiresAt: null, sessionCreatedAt: null, remember: false, pendingEmail: null })
        },

        clearSession() {
          epoch += 1
          set({ user: null, status: "anonymous", expiresAt: null, sessionCreatedAt: null, remember: false, pendingEmail: null })
        },

        setNotice(notice) {
          set({ notice })
        },

        reset() {
          epoch += 1
          authService.clearRecovery()
          set({ ...initialState, status: "anonymous" })
        },
      }
    },
    {
      name: DEMO_STORAGE_KEY,
      version: 1,
      // Live mode never persists anything to browser storage.
      storage: createJSONStorage<PersistedSession>(() => (IS_DEMO ? localStorage : noStorage)),
      // Demo: persist the minimum fictional metadata, and only when "remember" is on.
      partialize: (state): PersistedSession =>
        IS_DEMO && state.remember && state.status === "authenticated" ? { user: state.user, expiresAt: state.expiresAt } : {},
      merge: (persisted, current) => {
        const saved = persisted as PersistedSession | undefined
        if (!IS_DEMO || !saved?.user || !isUserRole(saved.user.role) || typeof saved.expiresAt !== "number") {
          return current
        }
        if (saved.expiresAt <= Date.now()) return { ...current, status: "expired" }
        return { ...current, user: saved.user, expiresAt: saved.expiresAt, remember: true, status: "authenticated" }
      },
    }
  )
)

// Session-level API failures (401 / account restriction / enrollment) update the stage.
onSessionFailure((failure) => {
  const { status, expireSession, restrictAccount } = useAuthStore.getState()
  if (failure === "ACCOUNT_INACTIVE") restrictAccount()
  else if (failure === "TWO_FACTOR_ENROLLMENT_REQUIRED") useAuthStore.setState({ status: "enroll_two_factor" })
  else if (status === "authenticated" || status === "enroll_two_factor") expireSession()
})
