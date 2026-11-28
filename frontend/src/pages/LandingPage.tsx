import { AboutSection } from "@/components/landing/AboutSection"
import { CapabilitiesSection } from "@/components/landing/CapabilitiesSection"
import { CTASection } from "@/components/landing/CTASection"
import { FAQSection } from "@/components/landing/FAQSection"
import { FeaturesSection } from "@/components/landing/FeaturesSection"
import { Footer } from "@/components/landing/Footer"
import { HeroSection } from "@/components/landing/HeroSection"
import { Navbar } from "@/components/landing/Navbar"
import { SecuritySection } from "@/components/landing/SecuritySection"
import { UserPortalsSection } from "@/components/landing/UserPortalsSection"
import { WorkflowSection } from "@/components/landing/WorkflowSection"

export function LandingPage() {
  return (
    <>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>
      <Navbar />
      <main id="main" tabIndex={-1} className="outline-none">
        <HeroSection />
        <CapabilitiesSection />
        <AboutSection />
        <FeaturesSection />
        <WorkflowSection />
        <UserPortalsSection />
        <SecuritySection />
        <FAQSection />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
