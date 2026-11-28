import { CircleCheck } from "lucide-react"
import { Link } from "react-router"

import { BrandLogo } from "@/components/BrandLogo"
import { BankingCardVisual } from "@/components/landing/BankingCardVisual"
import { cn } from "@/lib/utils"

export type AuthVisualVariant = "signIn" | "recovery" | "access"

const COPY: Record<AuthVisualVariant, { heading: string; description: string }> = {
  signIn: {
    heading: "Welcome Back.",
    description:
      "Access your Nkrankwanta Community Bank management portal and stay connected to your banking operations.",
  },
  recovery: {
    heading: "Regain access, step by step.",
    description:
      "Confirm a verification code and choose a new password for your management portal account.",
  },
  access: {
    heading: "One platform, four portals.",
    description:
      "Administrators, bank officers, collectors and customers each have a dedicated portal suited to their responsibilities.",
  },
}

/** Intended platform capabilities — not verified production security features. */
const CAPABILITIES = [
  "Role-based access",
  "Transaction accountability",
  "Digital field collections",
  "Operational visibility",
] as const

/** Desktop showcase panel shared by every authentication page. */
export function AuthVisual({
  variant,
  className,
}: {
  variant: AuthVisualVariant
  className?: string
}) {
  const copy = COPY[variant]

  return (
    <aside
      aria-label="About the management portal"
      className={cn(
        "relative isolate flex-col overflow-hidden border-r border-border bg-surface",
        className
      )}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-48 -left-40 size-[36rem] rounded-full bg-[radial-gradient(circle,rgba(255,128,80,0.18),transparent_65%)]" />
        <div className="absolute -right-48 bottom-[-12rem] size-[40rem] rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.2),transparent_65%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.025)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.025)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black_25%,transparent_75%)]" />
      </div>

      <Link
        to="/"
        className="w-fit rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label="Nkrankwanta Community Bank — homepage"
      >
        <BrandLogo showDescriptor />
      </Link>

      <div className="flex min-h-0 flex-1 items-center justify-center py-6">
        <BankingCardVisual className="w-[min(100%,46svh)] max-w-[440px]" />
      </div>

      <div className="max-w-lg">
        <p className="font-heading text-4xl leading-[1.08] font-extrabold tracking-tight text-balance xl:text-5xl">
          {copy.heading}
        </p>
        <p className="mt-4 text-base leading-relaxed text-subtle-foreground">
          {copy.description}
        </p>
        <ul
          aria-label="Intended platform capabilities"
          className="mt-7 grid grid-cols-2 gap-x-6 gap-y-3"
        >
          {CAPABILITIES.map((capability) => (
            <li key={capability} className="flex items-center gap-2.5 text-sm text-foreground">
              <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
              {capability}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
