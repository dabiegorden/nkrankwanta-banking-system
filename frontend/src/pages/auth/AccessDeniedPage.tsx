import { ArrowRight, Home, ShieldAlert } from "lucide-react"
import { Link } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { buttonVariants } from "@/components/ui/button"
import { ROLE_CONFIG } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { useAuthStore } from "@/src/stores/authStore"

export function AccessDeniedPage() {
  const role = useAuthStore((state) => (state.status === "authenticated" ? state.user?.role : null))
  const restricted = useAuthStore((state) => state.status === "restricted")
  const clearSession = useAuthStore((state) => state.clearSession)

  return (
    <AuthLayout title="Access Denied" variant="access">
      <AuthHeading
        icon={ShieldAlert}
        tone="destructive"
        title={restricted ? "Account Restricted" : "Access Denied"}
        description={
          restricted
            ? "This account is not active, so it cannot access the management system. Contact the bank administrator."
            : "You do not have permission to access this section of the management system."
        }
      />

      <div className="mt-8 flex flex-col gap-3">
        {role ? (
          <Link to={ROLE_CONFIG[role].homePath} className={cn(buttonVariants({ size: "xl" }), "w-full")}>
            Return to My Portal
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        ) : (
          <Link to="/login" onClick={() => restricted && clearSession()} className={cn(buttonVariants({ size: "xl" }), "w-full")}>
            Sign In
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        )}
        <Link to="/" className={cn(buttonVariants({ variant: "secondary", size: "xl" }), "w-full")}>
          <Home data-icon="inline-start" aria-hidden="true" />
          Return to Homepage
        </Link>
      </div>
    </AuthLayout>
  )
}
