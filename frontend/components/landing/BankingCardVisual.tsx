import { BadgeCheck, Nfc } from "lucide-react"

import { BrandMark } from "@/components/BrandLogo"
import { Sparkle } from "@/components/landing/Sparkle"
import { cn } from "@/lib/utils"

type CardVariant = "orange" | "silver" | "graphite"

const CARD_SURFACES: Record<CardVariant, string> = {
  orange:
    "bg-[linear-gradient(135deg,#ffb48f_0%,#ff8050_28%,#e65a24_62%,#7a2a10_100%)] text-white ring-1 ring-white/25 shadow-[0_30px_60px_-20px_rgba(255,128,80,0.55)]",
  silver:
    "bg-[linear-gradient(135deg,rgba(255,255,255,0.82)_0%,rgba(226,230,236,0.62)_45%,rgba(160,168,178,0.38)_100%)] text-[#1b1f24] ring-1 ring-white/60 shadow-[0_30px_60px_-24px_rgba(0,0,0,0.7)] md:backdrop-blur-md",
  graphite:
    "bg-[linear-gradient(140deg,#30363a_0%,#171b1d_55%,#0b0d0e_100%)] text-white/90 ring-1 ring-white/10 shadow-[0_30px_70px_-20px_rgba(0,0,0,0.85),inset_0_-2px_0_rgba(255,128,80,0.55),inset_2px_0_0_rgba(128,100,255,0.35)]",
}

const CHIP =
  "bg-[linear-gradient(135deg,#f6dcb6,#c9a36a_45%,#f2d7ad_70%,#a98552)]"

type BankCardProps = {
  variant: CardVariant
  digits: string
  holder: string
  expiry: string
}

/** A single decorative, fictional demo card. Sizes scale with the container. */
function BankCard({ variant, digits, holder, expiry }: BankCardProps) {
  const muted = variant === "silver" ? "text-[#1b1f24]/70" : "text-white/70"

  return (
    <div
      className={cn(
        "relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[3.2cqw] p-[4.6cqw]",
        CARD_SURFACES[variant]
      )}
    >
      <div className="bg-noise pointer-events-none absolute inset-0 opacity-25 mix-blend-overlay" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_35%,rgba(255,255,255,0.28)_48%,transparent_62%)]" />

      <div className="relative flex items-start justify-between">
        <div className="flex items-center gap-[1.6cqw]">
          <BrandMark className="size-[6.4cqw] rounded-[1.4cqw]" />
          <span className="text-[2.2cqw] font-bold tracking-[0.18em] uppercase">
            Nkrankwanta
          </span>
        </div>
        <Nfc className="size-[5.4cqw] opacity-80" strokeWidth={1.75} />
      </div>

      <div className="relative">
        <div className={cn("mb-[3cqw] h-[7cqw] w-[9.6cqw] rounded-[1.4cqw] shadow-inner", CHIP)}>
          <div className="mx-auto h-full w-1/3 border-x border-black/15" />
        </div>
        <p className="font-heading text-[4.1cqw] font-semibold tracking-[0.14em] tabular-nums">
          {digits}
        </p>
      </div>

      <div className="relative flex items-end justify-between">
        <div className="flex flex-col gap-[0.6cqw]">
          <span className={cn("text-[1.7cqw] tracking-[0.2em] uppercase", muted)}>
            Card holder
          </span>
          <span className="text-[2.3cqw] font-semibold tracking-[0.12em] uppercase">
            {holder}
          </span>
        </div>
        <div className="flex flex-col items-end gap-[0.6cqw]">
          <span className={cn("text-[1.7cqw] tracking-[0.2em] uppercase", muted)}>
            Valid
          </span>
          <span className="text-[2.3cqw] font-semibold tabular-nums">{expiry}</span>
        </div>
      </div>
    </div>
  )
}

const TILT = "perspective(1400px) rotateX(46deg) rotateY(-8deg) rotateZ(-16deg)"

type LayerConfig = BankCardProps & {
  position: string
  depth: string
  animation: string
  delay: string
  tilt: string
}

const LAYERS: readonly LayerConfig[] = [
  {
    variant: "graphite",
    digits: "4417 •••• •••• 2290",
    holder: "Demo Member",
    expiry: "11/29",
    position: "left-[13%] top-[47%]",
    depth: "z-10",
    animation: "motion-safe:animate-float-slow",
    delay: "-3s",
    tilt: TILT,
  },
  {
    variant: "silver",
    digits: "5120 •••• •••• 0427",
    holder: "Demo Member",
    expiry: "08/28",
    position: "left-[6%] top-[27%]",
    depth: "z-20",
    animation: "motion-safe:animate-float",
    delay: "-1.5s",
    tilt: TILT,
  },
  {
    variant: "orange",
    digits: "6034 •••• •••• 1958",
    holder: "Demo Member",
    expiry: "05/30",
    position: "left-[19%] top-[6%]",
    depth: "z-30",
    animation: "motion-safe:animate-float",
    delay: "0s",
    tilt: TILT,
  },
]

/**
 * Hero illustration: three layered fictional cards. Purely decorative — the
 * system does not issue cards or process card payments.
 */
export function BankingCardVisual({ className }: { className?: string }) {
  return (
    <div
      role="img"
      aria-label="Illustration of three layered Nkrankwanta demo cards in orange, frosted silver and graphite, floating at different angles."
      className={cn(
        "@container relative mx-auto aspect-[1/0.95] w-full max-w-[580px] select-none",
        className
      )}
    >
      {/* Ambient lighting */}
      <div className="pointer-events-none absolute inset-[2%] bg-[radial-gradient(closest-side,rgba(128,100,255,0.4),transparent)]" />
      <div className="pointer-events-none absolute inset-x-[15%] top-[2%] bottom-[38%] bg-[radial-gradient(closest-side,rgba(255,128,80,0.3),transparent)]" />

      {/* Cards */}
      {LAYERS.map(({ position, depth, animation, delay, tilt, ...card }) => (
        <div
          key={card.variant}
          className={cn("absolute w-[70%]", position, depth, animation)}
          style={{ animationDelay: delay }}
        >
          <div style={{ transform: tilt }} className="origin-center">
            <BankCard {...card} />
          </div>
        </div>
      ))}

      {/* Sparkle badge */}
      <div className="absolute top-[4%] left-[2%] z-40 flex size-[15cqw] items-center justify-center rounded-full bg-elevated ring-1 ring-border motion-safe:animate-float-slow">
        <Sparkle className="size-[7cqw] text-primary" />
      </div>

      {/* Orange arc */}
      <svg
        viewBox="0 0 80 120"
        className="absolute top-[14%] right-[0%] z-0 w-[13cqw]"
        fill="none"
      >
        <path
          d="M14 10C48 14 66 38 66 62C66 86 48 106 18 110"
          stroke="url(#arc-gradient)"
          strokeWidth="18"
          strokeLinecap="butt"
        />
        <defs>
          <linearGradient
            id="arc-gradient"
            x1="0"
            y1="0"
            x2="0"
            y2="120"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor="#ff8050" />
            <stop offset="1" stopColor="#7a2a10" />
          </linearGradient>
        </defs>
      </svg>

      {/* Verified chip */}
      <div className="absolute right-[4%] bottom-[6%] z-40 flex items-center gap-[1.4cqw] rounded-full border-2 border-primary/70 bg-elevated/90 px-[3cqw] py-[1.4cqw] text-[2.6cqw] font-semibold text-foreground shadow-lg motion-safe:animate-float-slow">
        <BadgeCheck className="size-[3.4cqw] text-primary" />
        Verified
      </div>

      {/* Small accents */}
      <span className="absolute bottom-[22%] left-[3%] z-0 size-[2.4cqw] rounded-full bg-violet" />
      <span className="absolute top-[10%] right-[22%] z-0 size-[1.6cqw] rounded-full bg-primary/80" />
    </div>
  )
}
