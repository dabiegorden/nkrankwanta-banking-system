import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Section, SectionHeading } from "@/components/landing/Section"

const FAQS: readonly { question: string; answer: string }[] = [
  {
    question: "What is the Nkrankwanta Community Bank Management System?",
    answer:
      "A web-based management platform, developed as a Catholic University of Ghana final-year project, that digitizes field collections, transaction verification, customer records, reporting and audit for a community bank. It is an academic prototype that uses fictional demonstration data.",
  },
  {
    question: "Who can access the platform?",
    answer:
      "Four roles are planned: administrators, bank officers, collectors and customers, each with a dedicated portal. Accounts will be issued by authorized administrators — nobody can register themselves into a staff role. Sign-in is not available in the current phase; only this public page has been implemented so far.",
  },
  {
    question: "How are field collections recorded?",
    answer:
      "In the planned Collector portal, collectors will see their assigned visits, record the outcome and enter deposits or loan repayments with validation and notes. The server will issue a unique transaction reference on submission, and entries made offline will keep a temporary ID until they are synchronized.",
  },
  {
    question: "How are transactions verified?",
    answer:
      "Every submitted transaction is designed to stay pending until an authorized officer who did not create it approves, rejects or escalates it with a reason. Only approved records will update confirmed totals and reports, and each decision is recorded in the audit trail.",
  },
  {
    question: "Can customers view their transaction history?",
    answer:
      "Yes — that is planned for the Customer portal. Customers will see only their own accounts, collections, repayments and receipts, with pending and approved items clearly labelled, and will be able to report a discrepancy. They will not be able to move funds or approve anything.",
  },
  {
    question: "Is this system a replacement for the bank's core-banking platform?",
    answer:
      "No. It is not a licensed core-banking system and makes no regulatory certification claims. It focuses on field operations, verification, accountability and reporting. Balances shown in the prototype are demonstration records, not the bank's system of record.",
  },
]

export function FAQSection() {
  return (
    <Section aria-labelledby="faq-heading" className="bg-surface">
      <div className="grid gap-12 lg:grid-cols-[0.8fr_1.4fr] lg:gap-16">
        <SectionHeading
          id="faq-heading"
          eyebrow="FAQ"
          title={
            <>
              Frequently Asked <span className="text-primary">Questions.</span>
            </>
          }
          description="What the platform does, who it is for, and what is implemented today versus planned for later phases."
          className="lg:sticky lg:top-32 lg:self-start"
        />

        <Accordion className="gap-3">
          {FAQS.map((faq) => (
            <AccordionItem
              key={faq.question}
              value={faq.question}
              className="rounded-xl border border-border bg-card px-5 transition-colors not-last:border-b data-open:border-input sm:px-6"
            >
              <AccordionTrigger className="gap-4 py-5 text-base font-semibold hover:no-underline sm:text-[1.05rem] **:data-[slot=accordion-trigger-icon]:size-5 **:data-[slot=accordion-trigger-icon]:text-primary">
                {faq.question}
              </AccordionTrigger>
              <AccordionContent className="pb-5 text-[0.95rem] leading-relaxed text-subtle-foreground">
                {faq.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </Section>
  )
}
