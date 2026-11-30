import type { ReactNode } from "react"
import { ArrowLeft, FlaskConical } from "lucide-react"
import { Link } from "react-router"

import { AuthVisual, type AuthVisualVariant } from "@/components/auth/AuthVisual"
import { BrandLogo } from "@/components/BrandLogo"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { IS_DEMO } from "@/src/services/app-mode"

type AuthLayoutProps = {
  /** Document title for the page, without the site name. */
  title: string
  variant: AuthVisualVariant
  children: ReactNode
}

/**
 * Split-screen shell for sign-in, recovery and access pages. The showcase
 * panel appears from the `lg` breakpoint; smaller screens prioritise the form.
 */
export function AuthLayout({ title, variant, children }: AuthLayoutProps) {
  useDocumentTitle(title)

  return (
    <div className="min-h-svh bg-background lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <a
        href="#auth-main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>

      <AuthVisual
        variant={variant}
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-svh lg:p-10 xl:p-14"
      />

      <div className="relative isolate flex min-h-svh flex-col overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute -top-40 left-1/2 size-[30rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,128,80,0.13),transparent_65%)] lg:left-auto lg:-right-40 lg:translate-x-0" />
          <div className="absolute -bottom-48 -left-32 size-[26rem] rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.1),transparent_65%)]" />
        </div>

        <header className="flex items-center justify-between gap-4 px-4 pt-5 sm:px-8 sm:pt-7">
          <Link
            to="/"
            className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:invisible"
            aria-label="Nkrankwanta Community Bank — homepage"
          >
            <BrandLogo />
          </Link>
          <Link
            to="/"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-subtle-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Back to homepage</span>
            <span className="sm:hidden">Home</span>
          </Link>
        </header>

        <main
          id="auth-main"
          tabIndex={-1}
          className="flex flex-1 items-start justify-center px-4 py-8 outline-none sm:items-center sm:px-8 sm:py-10"
        >
          <div className="w-full max-w-[29rem] rounded-2xl border border-border bg-card/85 p-5 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)] backdrop-blur-sm sm:p-8">
            {children}
          </div>
        </main>

        <footer className="px-4 pb-6 sm:px-8">
          <p className="mx-auto flex max-w-md items-start justify-center gap-2 text-center text-xs leading-relaxed text-muted-foreground">
            <FlaskConical aria-hidden="true" className="mt-px size-3.5 shrink-0 text-violet-soft" />
            <span>
              {IS_DEMO
                ? "Academic prototype · Sign-in, recovery and sessions on these pages are simulated in your browser and are not production security controls."
                : "Academic prototype · Not a licensed core-banking system. Never share your password, verification codes or backup codes."}
            </span>
          </p>
        </footer>
      </div>
    </div>
  )
}
