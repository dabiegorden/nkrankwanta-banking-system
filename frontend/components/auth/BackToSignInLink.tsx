import { ArrowLeft } from "lucide-react"
import { Link } from "react-router"

/** Secondary navigation back to the sign-in page, used across recovery screens. */
export function BackToSignInLink() {
  return (
    <div className="mt-6 flex justify-center">
      <Link
        to="/login"
        className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-subtle-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to Sign In
      </Link>
    </div>
  )
}
