import { useEffect } from "react"
import { ArrowRight, Home, TimerOff } from "lucide-react"
import { Link } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { useAuthStore } from "@/src/stores/authStore"

export function SessionExpiredPage() {
  const status = useAuthStore((state) => state.status)
  const clearSession = useAuthStore((state) => state.clearSession)

  // Discard the expired demo session so signing in again starts cleanly.
  useEffect(() => {
    if (status === "expired") clearSession()
  }, [status, clearSession])

  return (
    <AuthLayout title="Session Expired" variant="access">
      <AuthHeading
        icon={TimerOff}
        title="Your Session Has Expired"
        description="Please sign in again to continue accessing your management portal."
      />

      <div className="mt-8 flex flex-col gap-3">
        <Link to="/login" className={cn(buttonVariants({ size: "xl" }), "w-full")}>
          Sign In Again
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Link>
        <Link to="/" className={cn(buttonVariants({ variant: "secondary", size: "xl" }), "w-full")}>
          <Home data-icon="inline-start" aria-hidden="true" />
          Return to Homepage
        </Link>
      </div>
    </AuthLayout>
  )
}
