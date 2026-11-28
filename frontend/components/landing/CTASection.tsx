import { ArrowUpRight } from "lucide-react"
import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { Sparkle } from "@/components/landing/Sparkle"
import { cn } from "@/lib/utils"

export function CTASection() {
  return (
    <section aria-labelledby="cta-heading" className="relative py-20 sm:py-24">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="relative isolate overflow-hidden rounded-2xl border border-border bg-card px-6 py-16 text-center sm:px-12 sm:py-20 lg:py-24">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
            <div className="absolute -bottom-1/2 left-1/2 h-[120%] w-[90%] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(255,128,80,0.38),transparent_62%)]" />
            <div className="absolute -top-24 -right-24 size-80 rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.3),transparent_65%)]" />
            <div className="bg-noise absolute inset-0 opacity-[0.07]" />
          </div>
          <Sparkle className="absolute top-10 left-8 size-8 text-primary/70 sm:left-14 sm:size-10" />
          <Sparkle className="absolute right-10 bottom-12 size-5 text-violet sm:right-16" />

          <h2
            id="cta-heading"
            className="mx-auto max-w-3xl text-[2rem] leading-[1.1] font-extrabold sm:text-5xl lg:text-[3.5rem]"
          >
            A Better Way to Manage <span className="text-primary">Community Banking.</span>
          </h2>
          <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-subtle-foreground sm:text-lg">
            Connecting people, field operations and financial accountability
            through one unified management platform.
          </p>
          <div className="mt-10 flex justify-center">
            <Link to="/login" className={cn(buttonVariants({ size: "xl" }), "w-full sm:w-auto")}>
              Access the Management Portal
              <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
