import { useId } from "react"

/** Greeting banner with an original, decorative banking illustration. */
export function WelcomeBanner({ name, subtitle, illustration = "bank" }: { name: string; subtitle: string; illustration?: "bank" | "shield" }) {
  return (
    <section
      aria-labelledby="welcome-heading"
      className="relative isolate overflow-hidden rounded-2xl border border-border bg-[linear-gradient(115deg,#1c1310_0%,#171418_45%,#1a1530_100%)] px-5 py-6 sm:px-8 sm:py-8"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-24 -left-16 size-80 rounded-full bg-[radial-gradient(circle,rgba(255,128,80,0.28),transparent_65%)]" />
        <div className="absolute -right-10 -bottom-32 size-96 rounded-full bg-[radial-gradient(circle,rgba(128,100,255,0.3),transparent_65%)]" />
        <div className="bg-noise absolute inset-0 opacity-[0.06] mix-blend-overlay" />
      </div>
      <div className="relative z-10 max-w-xl md:max-w-[55%]">
        <p className="text-xs font-bold tracking-[0.18em] text-primary uppercase">Welcome back</p>
        <h2 id="welcome-heading" className="mt-2 text-[1.75rem] leading-tight font-extrabold tracking-tight sm:text-4xl">
          {name}
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-subtle-foreground sm:text-base">{subtitle}</p>
      </div>
      {illustration === "bank" ? (
        <BankIllustration className="pointer-events-none absolute right-2 bottom-0 hidden h-[115%] w-auto md:block lg:right-8" />
      ) : (
        <ShieldIllustration className="pointer-events-none absolute top-1/2 right-4 hidden h-[118%] w-auto -translate-y-1/2 md:block lg:right-10" />
      )}
    </section>
  )
}

/** Stylised branch building with floating coins. Original artwork, not an official bank image. */
function BankIllustration({ className }: { className?: string }) {
  const id = useId()
  const glow = `${id}-glow`
  const stone = `${id}-stone`
  const roof = `${id}-roof`
  const coin = `${id}-coin`
  return (
    <svg viewBox="0 0 360 220" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <radialGradient id={glow} cx="50%" cy="70%" r="60%">
          <stop offset="0" stopColor="#FF8050" stopOpacity="0.45" />
          <stop offset="1" stopColor="#FF8050" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={stone} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2B2F36" />
          <stop offset="1" stopColor="#15181C" />
        </linearGradient>
        <linearGradient id={roof} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFA580" />
          <stop offset="0.6" stopColor="#FF8050" />
          <stop offset="1" stopColor="#C24E22" />
        </linearGradient>
        <linearGradient id={coin} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFD2B8" />
          <stop offset="1" stopColor="#FF8050" />
        </linearGradient>
      </defs>
      <ellipse cx="190" cy="205" rx="160" ry="40" fill={`url(#${glow})`} />
      {/* steps */}
      <rect x="78" y="196" width="224" height="10" rx="2" fill="#24282E" />
      <rect x="88" y="188" width="204" height="10" rx="2" fill="#2C3138" />
      {/* body */}
      <rect x="100" y="98" width="180" height="92" fill={`url(#${stone})`} stroke="#3A4048" />
      {/* columns */}
      {[112, 146, 180, 214, 248].map((x) => (
        <g key={x}>
          <rect x={x} y="104" width="20" height="82" rx="2" fill="#323840" />
          <rect x={x + 3} y="104" width="4" height="82" fill="#FFFFFF" opacity="0.06" />
          <rect x={x - 2} y="100" width="24" height="6" rx="1" fill="#3C434C" />
        </g>
      ))}
      {/* lit windows */}
      {[134, 168, 202, 236].map((x) => (
        <rect key={x} x={x} y="126" width="10" height="44" rx="2" fill="#FF8050" opacity="0.55" />
      ))}
      {/* pediment */}
      <path d="M90 100 L190 52 L290 100 Z" fill={`url(#${roof})`} />
      <path d="M108 96 L190 58 L272 96 Z" fill="#1A1D22" opacity="0.55" />
      {/* brand mark on the pediment */}
      <rect x="176" y="70" width="28" height="22" rx="5" fill="#FF8050" />
      <path d="M183 87 V75 L197 87 V75" fill="none" stroke="#0D1110" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="206" cy="68" r="3" fill="#8064FF" />
      {/* floating coins */}
      <g className="motion-safe:animate-float">
        <ellipse cx="318" cy="70" rx="17" ry="17" fill={`url(#${coin})`} />
        <text x="318" y="76" textAnchor="middle" fontSize="16" fontWeight="800" fill="#7A2A10">
          ₵
        </text>
      </g>
      <g className="motion-safe:animate-float-slow">
        <ellipse cx="52" cy="128" rx="12" ry="12" fill="#8064FF" opacity="0.9" />
        <ellipse cx="52" cy="128" rx="6" ry="6" fill="none" stroke="#C7BBFF" strokeWidth="2" />
      </g>
      <circle cx="300" cy="140" r="3" fill="#FFB48F" opacity="0.8" />
      <circle cx="70" cy="70" r="2" fill="#A796FF" opacity="0.8" />
    </svg>
  )
}

/** Verification shield with a check mark and stacked records. Original artwork, not an official bank image. */
function ShieldIllustration({ className }: { className?: string }) {
  const id = useId()
  const glow = `${id}-glow`
  const rim = `${id}-rim`
  const face = `${id}-face`
  return (
    <svg viewBox="0 0 320 220" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <radialGradient id={glow} cx="50%" cy="55%" r="55%">
          <stop offset="0" stopColor="#FF8050" stopOpacity="0.35" />
          <stop offset="1" stopColor="#FF8050" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rim} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFB08F" />
          <stop offset="0.55" stopColor="#FF8050" />
          <stop offset="1" stopColor="#B9461E" />
        </linearGradient>
        <linearGradient id={face} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2A2228" />
          <stop offset="1" stopColor="#16141A" />
        </linearGradient>
      </defs>
      <ellipse cx="170" cy="120" rx="150" ry="100" fill={`url(#${glow})`} />
      {/* stacked records behind the shield */}
      <g opacity="0.9">
        <rect x="52" y="78" width="96" height="62" rx="8" fill="#1E2224" stroke="#3A3F45" transform="rotate(-10 100 109)" />
        <rect x="60" y="92" width="96" height="62" rx="8" fill="#23272A" stroke="#454B52" transform="rotate(-4 108 123)" />
        <rect x="74" y="108" width="54" height="6" rx="3" fill="#8064FF" opacity="0.8" />
        <rect x="74" y="122" width="40" height="5" rx="2.5" fill="#5B6168" />
        <rect x="74" y="134" width="64" height="5" rx="2.5" fill="#5B6168" />
      </g>
      {/* shield */}
      <path d="M190 28 L250 52 V110 C250 150 224 176 190 192 C156 176 130 150 130 110 V52 Z" fill={`url(#${rim})`} />
      <path d="M190 42 L238 61 V110 C238 142 218 163 190 177 C162 163 142 142 142 110 V61 Z" fill={`url(#${face})`} />
      <path d="M166 110 L184 128 L216 94" fill="none" stroke="#FF8050" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M166 110 L184 128 L216 94" fill="none" stroke="#FFD2B8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
      {/* floating accents */}
      <g className="motion-safe:animate-float">
        <circle cx="282" cy="62" r="15" fill="#8064FF" opacity="0.92" />
        <path d="M275 62 L280 67 L289 57" fill="none" stroke="#EDE9FF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <g className="motion-safe:animate-float-slow">
        <ellipse cx="272" cy="160" rx="13" ry="13" fill="#FF8050" opacity="0.9" />
        <text x="272" y="165" textAnchor="middle" fontSize="13" fontWeight="800" fill="#7A2A10">
          ₵
        </text>
      </g>
      <circle cx="120" cy="40" r="3" fill="#A796FF" opacity="0.8" />
      <circle cx="300" cy="118" r="2.5" fill="#FFB48F" opacity="0.8" />
    </svg>
  )
}
