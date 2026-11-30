import { useState } from "react"
import { ArrowRight, CircleCheckBig } from "lucide-react"
import { Navigate, useNavigate } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { Button } from "@/components/ui/button"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { authService, DEMO_AUTH_ENABLED } from "@/src/services/auth.service"

export function ResetSuccessPage() {
  const navigate = useNavigate()
  // Shown only right after a completed reset, never as a standalone page.
  const [completed] = useState(() => authService.getRecoveryStatus().stage === "completed")

  if (!completed) return <Navigate to="/login" replace />

  function handleReturn() {
    authService.clearRecovery()
    navigate("/login", { replace: true })
  }

  return (
    <AuthLayout title="Password Reset Successful" variant="recovery">
      <AuthHeading
        icon={CircleCheckBig}
        tone="success"
        title="Password Reset Successful"
        description={
          DEMO_AUTH_ENABLED
            ? "Your demonstration password has been updated. You can now return to the sign-in page."
            : "Your password has been updated and every existing session has been signed out. Sign in with your new password; your authenticator code is still required."
        }
      />

      {DEMO_AUTH_ENABLED && (
        <p className="mt-5 rounded-lg border border-border bg-surface px-4 py-3 text-center text-sm leading-relaxed text-muted-foreground">
          Sign in with your new password. It remains valid until the application is reloaded.
        </p>
      )}

      <Button size="xl" className="mt-7 w-full" onClick={handleReturn}>
        Return to Sign In
        <ArrowRight data-icon="inline-end" aria-hidden="true" />
      </Button>
    </AuthLayout>
  )
}
