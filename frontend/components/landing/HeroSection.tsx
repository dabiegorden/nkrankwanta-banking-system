import { ArrowDown, ArrowUpRight } from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import { BankingCardVisual } from "@/components/landing/BankingCardVisual"
import { PortalAccessDialog } from "@/components/landing/PortalAccessDialog"
import { cn } from "@/lib/utils"

export function HeroSection() {
  return (
    <section
      id="home"
      aria-labelledby="hero-heading"
      className="relative overflow-hidden pt-12 pb-16 sm:pt-16 lg:pt-20 lg:pb-24"
    >
      {/* Background atmosphere */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 -left-40 size-[34rem] rounded-full bg-[radial-gradient(circle,rgba(255,128,80,0.16),transparent_65%)]" />
        <div className="absolute top-10 right-[-10rem] size-[40rem] rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.14),transparent_65%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.025)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.025)_1px,transparent_1px)] bg-[size:72px_72px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
      </div>

      <div className="relative mx-auto grid w-full max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:gap-8 lg:px-8">
        <div className="flex flex-col items-start">
          <p className="inline-flex items-center gap-2.5 rounded-full border border-border bg-card/80 py-1.5 pr-4 pl-2 text-[0.7rem] font-semibold tracking-[0.18em] text-subtle-foreground uppercase sm:text-xs">
            <span className="flex size-5 items-center justify-center rounded-full bg-primary/15">
              <span className="size-1.5 rounded-full bg-primary" />
            </span>
            Community banking, reimagined
          </p>

          <h1
            id="hero-heading"
            className="mt-7 text-[2.6rem] leading-[1.06] font-extrabold tracking-tight sm:text-6xl lg:text-[4.1rem] xl:text-[4.6rem]"
          >
            <span className="relative mr-[0.18em] inline-block text-primary">
              Smarter
              <svg
                aria-hidden="true"
                viewBox="0 0 300 110"
                preserveAspectRatio="none"
                className="pointer-events-none absolute -inset-x-[7%] -inset-y-[20%] h-[140%] w-[114%] text-primary/80"
              >
                <path
                  d="M150 8C70 6 10 28 10 56s58 48 140 46 142-20 140-50C288 26 236 10 186 10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            Banking.
            <br />
            <span className="text-primary">Stronger</span> Communities.
          </h1>

          <p className="mt-7 max-w-xl text-base leading-relaxed text-subtle-foreground sm:text-lg">
            A unified digital management platform that connects community
            banking, field collections, transaction verification and financial
            accountability.
          </p>

          <div className="mt-9 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <PortalAccessDialog size="xl" className="w-full sm:w-auto">
              Access Portal
              <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
            </PortalAccessDialog>
            <a
              href="#features"
              className={cn(
                buttonVariants({ variant: "secondary", size: "xl" }),
                "w-full font-semibold text-primary sm:w-auto"
              )}
            >
              Explore Features
              <ArrowDown data-icon="inline-end" aria-hidden="true" />
            </a>
          </div>

          <p className="mt-8 text-xs text-muted-foreground">
            Academic prototype · All figures and cards shown are fictional
            demonstrations.
          </p>
        </div>

        <BankingCardVisual className="max-w-[440px] sm:max-w-[520px] lg:max-w-[580px]" />
      </div>
    </section>
  )
}
