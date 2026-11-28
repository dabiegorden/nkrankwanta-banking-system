import { ArrowRight, Compass, Home } from "lucide-react"
import { Link } from "react-router"

import { AuthHeading } from "@/components/auth/AuthHeading"
import { buttonVariants } from "@/components/ui/button"
import { ROLE_CONFIG } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { AuthLayout } from "@/src/layouts/AuthLayout"
import { useAuthStore } from "@/src/stores/authStore"

export function NotFoundPage() {
  const role = useAuthStore((state) => (state.status === "authenticated" ? state.user?.role : null))

  return (
    <AuthLayout title="Page Not Found" variant="access">
      <AuthHeading
        icon={Compass}
        title="Page Not Found"
        description="The page you are looking for does not exist or may have moved."
      />

      <div className="mt-8 flex flex-col gap-3">
        <Link to="/" className={cn(buttonVariants({ size: "xl" }), "w-full")}>
          <Home data-icon="inline-start" aria-hidden="true" />
          Return to Homepage
        </Link>
        <Link
          to={role ? ROLE_CONFIG[role].homePath : "/login"}
          className={cn(buttonVariants({ variant: "secondary", size: "xl" }), "w-full")}
        >
          {role ? "Go to My Portal" : "Sign In"}
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Link>
      </div>
    </AuthLayout>
  )
}
