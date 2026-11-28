Nkrankwanta Community Bank Management System

1. Mission and source of truth
   Build a secure, responsive, maintainable academic web prototype for Nkrankwanta Community Bank, based on the Catholic University of Ghana final-year proposal dated 27 November 2026 (especially slides 10, 13–18) and the owner's four-role feature list. The objective is to digitize field and branch operations, improve accountability and auditability, and provide timely management information. This is not a licensed core-banking replacement or a production-certified system. Use fictional demonstration records until institutional approval and appropriate safeguards exist. Never imply actual bank endorsement, live balances or regulatory certification.

Priority: current explicit owner instructions > this specification > existing project conventions > reasonable defaults. Report conflicts before changing scope. The owner has explicitly replaced the proposal's MySQL suggestion with PostgreSQL/Neon/Drizzle and selected the stack below. Do not reinterpret the project as a consumer banking/payment app. 2. Working rules — mandatory

- Implement only the phase explicitly authorized. Stop at the acceptance gate and wait for the owner to authorize the next phase. Frontend first, backend second, integration third. No premature backend code, DB migrations or authentication in Phase 1.
- Inspect the repository, package manifests, lockfiles, existing source and git status before editing. The supplied screenshot is a baseline, not a complete filesystem inventory. Preserve existing changes, dependencies, configuration, scripts and conventions. Never overwrite unrelated work, reinitialize the repo, scaffold a replacement app, run destructive commands, commit, push or deploy without approval.
- Use the existing backend/ and frontend/ roots. No new top-level application folders, duplicate configs, parallel implementations, random utilities, one-off markdown reports, scratch files or unnecessary dependencies. Create a file only when it has a clear responsibility and is needed by the current phase. Reuse existing equivalent files/directories first. For necessary additions inside frontend/src, follow the approved logical layout below. Do not create empty placeholders or future-phase files. Explain any deviation and obtain approval for structural changes beyond this layout.
- Keep components focused, strongly typed on the frontend, accessible and reusable where meaningful. Prefer composition to duplication; no giant components, unnecessary abstractions, any escape hatches, dead code or fake integrations. Backend is pure JavaScript, following the existing ESM/CommonJS convention.
- Keep credentials server-side, never read out or print .env secrets, never commit secrets. Treat user inputs as untrusted; avoid logging PII. Use only approved local demo data.
- Inspect installed versions before selecting commands; use version-compatible official docs when necessary. Keep existing package manager and lockfiles; update them only as needed. Use shadcn/ui components and official blocks as much as practical; do not rebuild equivalents unnecessarily.
- At phase end run actual available checks, report exact outcomes and blockers, list created/modified files with purpose, note dependencies and decisions, and give run/manual verification steps. Never invent test results, claim unperformed browser testing or conceal errors. No unsolicited report files; summarize in chat.

3. Technology stack
   Frontend: React + Vite, TypeScript, Tailwind CSS, shadcn/ui (official dashboard blocks adapted to four roles), Zustand for genuinely shared client state, React Router for routing, Lucide React icons. Use component-local state where adequate; do not put secrets, passwords or authoritative banking state in Zustand or browser persistence. Use CSS design tokens and installed shadcn chart/table/form components when appropriate. Backend: Node.js + Express.js, pure JavaScript, PostgreSQL hosted by Neon, Drizzle ORM (JS schema and migrations); parameterized DB operations. API: versioned REST JSON, consistent errors, Postman. Git/GitHub; VS Code. No Next.js, MySQL, MongoDB, Firebase or alternative UI framework unless explicitly approved. Auth provider, validation library, data fetching library, offline storage strategy, notification provider and hosting remain decisions to confirm in their relevant phases.
4. Repository layout
   Preserve the existing structure observed in the owner's screenshot:
   nkrankwanta-banking-system/
   backend/
   .agents/ .aider-desk/ .claude/ node_modules/
   src/
   config/
   controllers/
   libs/
   middleware/
   models/
   routes/
   services/
   .env
   server.js
   .gitignore package-lock.json package.json skills-lock.json
   frontend/
   public/
   src/
   assets/
   App.css
   App.tsx
   index.css
   main.tsx
   .gitignore eslint.config.js index.html package.json
   README.md tsconfig.app.json tsconfig.json tsconfig.node.json vite.config.ts
   The screenshot shows server.js and .env within backend/src; verify actual paths and do not move them. Never modify agent-tool folders or node_modules manually. Keep .env ignored (verify without disclosing values).

Approved logical additions (only as needed, reuse equivalents already present):
frontend/src/
components/ # shared UI; shadcn primitives in components/ui/ if no existing convention
landing/ # landing-specific sections, if separation improves clarity
pages/ # route-level pages; role subfolders only when needed
layouts/ # shared public and dashboard shells when needed
lib/ # shadcn utilities, small shared helpers
hooks/ # reusable React hooks
stores/ # Zustand shared client state
services/ # frontend API client and feature services, later
types/ # shared domain types, when needed
assets/ # approved local images, icons, illustrations
Use existing App.tsx, main.tsx, index.css, App.css appropriately; do not introduce duplicate global styles or routers. Existing public/ is for static public assets if needed. Use existing backend folders: config for DB/env setup, models for Drizzle schema/data access, routes for REST mappings, controllers for request/response, services for domain logic and transaction boundaries, middleware for auth/permission/validation/error handling, libs for shared helpers. Add Drizzle migration/config artifacts only in the backend phase and only as required by tooling, with owner approval if outside the existing layout. Never create a duplicate root server or schema. Project owner may place this AGENTS.md at repo root; a small root CLAUDE.md importing AGENTS.md is an optional explicit owner-approved exception for Claude Code discovery. 5. Role and permission requirements
Exactly four initial role-specific dashboards; management, supervisor and audit capabilities are permissions within those roles initially, not extra dashboards unless approved. Enforce role and object scope on the server later; hiding navigation is not authorization. Provision staff/customer access through authorized workflows; no public self-assigned staff roles.
Administrator

- Overview: collections, pending approvals, arrears, staff activity, unresolved exceptions and trends, scoped as authorized.
- Manage users, roles/permissions, account status and session revocation; manage bank officers, collectors and customer records.
- Customer profiles, KYC checklist/document references, accounts and account status; oversight of loans, transactions, field assignments and collectors.
- View transactions, generate/export reports, review reconciliation, reversals, audit logs, exceptions and backup status subject to permission.
- Manage/assign field work and review staff activity. Administrative access does not bypass maker-checker controls; audit events cannot be edited/deleted through UI.
  Bank Officer
- Dashboard: verification queue, collection summaries, customer accounts, arrears, collector activity and exceptions.
- Review and verify transactions, approve/reject/escalate with reasons only if separately authorized and not the original maker; view approval history.
- View assigned/authorized customer accounts, KYC records, and loan applications, appraisal, approval, disbursement records and repayment schedules according to permissions.
- Monitor collectors/visits, reconcile collections, review reversals and generate transaction reports according to permissions.
  Collector
- Mobile-friendly login and dashboard; assigned customers/visits, daily collections, pending/synced/rejected items and history.
- Search authorized customer records, view minimal account info, record visit outcomes and enter deposit or loan repayment collections with validations and notes/evidence.
- Generate unique transaction reference on server submission; offline records use temporary client IDs until synchronized. Present pending acknowledgement distinctly from verified receipt.
- View own collection history, details and approval/sync status. Offline queue with retry, idempotency and conflict handling in later phases; GPS/time evidence only where permitted, with consent/permission and purpose limitation. No independent approval, editing approved amounts, cross-collector access or unrestricted customer export.
  Customer
- Login; see only own authorized account information, transaction/collection and repayment history, status and details.
- Verify own transactions/references through authenticated records; allow discrepancy reporting as a proposed interpretation of verification (not financial approval).
- View/download/print own receipts and references, clearly label pending vs approved. No fund transfers, self-created official deposits, approval power, or access to other customers.

6. Core modules and data

- Authentication & authorization: secure login, password policy, recovery, session lifecycle, account status, least privilege, scoped access and rate limiting. No production authentication claims until implemented and tested.
- Customers/accounts: customer profile, KYC checklist, document references, account identifiers, statuses, scoped search; avoid unnecessary sensitive data. Account and balance records are prototype operational records, not bank system of record.
- Loans: application, appraisal, approval, disbursement recording, repayment schedule, arrears; exact interest/repayment rules require owner/stakeholder confirmation, no live lending.
- Field operations: assignments, visits, outcomes, collections, notes, permitted evidence, synchronization and supervisor review.
- Transactions/cash control: typed entries, unique references, validation, duplicate detection, daily summaries, reconciliation, approvals, rejection, corrections and linked reversals. Money uses PostgreSQL numeric precision or integer minor units and exact arithmetic, never binary floating-point for authoritative amounts. GHS display via appropriate formatting.
- Audit/exceptions: actor, timestamp, action, resource reference, relevant safe before/after change data, reason, correlation ID and outcome. Append-only at application level, protect storage permissions and document tamper-resistance limits; never store secrets. Searchable review, rejection/correction/escalation and resolution history.
- Dashboards/reporting: collections, arrears, staff activities, pending approvals, overdue items, exceptions, reconciliation, date/filter controls and freshness indicators; permission-filtered CSV/printable reports (other exports only if approved). Escape spreadsheet formula injection and avoid PII leaks.
- Notifications: in-app status feedback; SMS/email adapters optional and only when provider, consent, cost and integration are approved. No fabricated deliveries. Backups/restoration, encryption in transit/at rest where supported, retention and recovery testing later. Core-banking links only with explicit approval; ATM/POS, national identity verification, actual payments and regulatory certification are out of scope.

7. Workflow and invariants
   Proposal slide 15: assign → visit/record collection → validate → independent review/approve → refresh authorized dashboards/reports → audit. Exception branch: reject, correct or escalate for review. Every significant step must preserve attributable history.

- Proposed state model: local draft / queued offline (client only) → pending review → approved OR rejected / escalated; correction creates linked resubmission; reversal is a separate linked, authorized operation. Final state names and allowed transitions must be centralized and approved before backend implementation.
- Maker and checker must be different authenticated users; no self-approval, including administrators. Authorization and valid state transitions are checked server-side. Approval, posting, audit entry and relevant state changes must be atomic where applicable. Prevent duplicate posting through uniqueness, transactions and idempotency; handle concurrent requests.
- No approved financial records silently edited/deleted. Preserve original amount, reference, reasons and review history. Only approved postings affect confirmed financial totals; distinguish pending/failed and offline status. Reporting uses authoritative data with explicit freshness, not hardcoded totals in production.
- Later API design: validate request bodies/params, consistent HTTP codes, safe errors, pagination/filter limits, access checks, secure cookie/session or approved token approach, CSRF where applicable, CORS allowlist, TLS, appropriate rate limits and security headers. Test IDOR, privilege escalation, self-approval, duplicate posting, invalid state transitions and data leaks.

8. Frontend design and accessibility
   Brand: Nkrankwanta Community Bank; descriptor Management System or Digital Banking Management Portal. Visual direction (owner-approved, replaces the earlier forest-green/emerald/gold/ivory identity; not an official bank brand): premium dark fintech UI following the owner's dark fintech reference — near-black layered surfaces, vibrant orange primary accent, electric violet secondary accent, bold display typography, floating 3D-style card illustrations, subtle radial glows/gradients, restrained glassmorphism and restrained corner rounding. Do not mix with or revert to the previous green/ivory theme; do not reproduce the reference's company name, logos, pricing or app-store content.
   Tokens (centralized as CSS variables in frontend/src/index.css and mapped to shadcn semantic variables): background #0D1110, secondary surface #111614, card #151918, elevated #1C211F, primary orange #FF8050 (hover #FF986F), secondary violet #8064FF, text #F8F9FA, secondary text #B5BCB9, muted text #929997, border #292F2C, success #34D399, warning #FBBF24, destructive #EF4444, info #60A5FA. Meet WCAG 2.2 AA contrast: text on orange fills uses the dark foreground, not white; violet is for large numerals/accents, with a lighter tint for small text.
   Typography: Plus Jakarta Sans (headings/display) and Inter (body, forms, tables, dashboards), bundled locally via @fontsource-variable; tabular numerals for financial figures; responsive heading sizes. Primary buttons orange with dark text; secondary buttons dark elevated with subtle border; semantic colors for destructive/warning. Cards: dark elevated surface, subtle border, consistent padding, minimal shadow; glass/glow effects used selectively, never on every component.
   Dark-only: no separate light theme unless explicitly requested. Every future page (authentication, all four dashboards, forms, tables, dialogs, status badges, loading/empty/error states, reports) inherits this same design system and shared components; no per-dashboard themes. Use local original/approved assets, no copied logos or external hotlinks. No unsupported marketing promises or fake bank statistics.

- Mobile-first responsive design for public, staff and especially collector views. Keyboard navigation, visible focus, skip link, semantic landmarks/headings, form labels and error descriptions, sufficient contrast, reduced motion and accessible table alternatives. Test at ~390, 768, 1024 and 1440 px. No horizontal overflow.
- Later dashboard phases adapt official shadcn dashboard/sidebar blocks to shared layout, role-specific navigation and mobile drawer. Use shadcn cards, tables, dialogs, selects, sheets, badges, tabs, forms, skeletons, alerts and charts as appropriate. Provide loading, empty, error, pending, success, offline and restricted states where relevant. Frontend mocks must be clearly labeled and replaceable; avoid real credentials and PII.

9. Phase plan and acceptance gates
1. Landing page: public homepage, visual tokens, header, hero, workflow/benefits, four role cards, clear sign-in entry, footer; responsive and accessible. No auth pages/dashboard/backend. Use owner's visual reference.
1. Authentication UI: login/recovery and access states using explicitly labeled demo interactions; no real auth until backend.
1. Administrator dashboard and all approved admin screens.
1. Bank Officer dashboard and approved screens.
1. Collector dashboard and mobile field screens.
1. Customer dashboard and approved screens.
1. Frontend mock flow integration, shared components, responsive and accessibility review; confirm data contracts.
1. Backend foundation: Express, Neon/Drizzle schema/constraints/migrations, secure auth and RBAC, test DB and seed synthetic records; confirm provider and choices before implementation.
1. Backend domain APIs: customers/accounts, loans, assignments, visits, transactions, approvals, reconciliation, receipts, exceptions, audit and reports; security and transaction invariants.
1. Full-stack integration, approved offline sync, notifications if authorized, replace mock data and enforce actual permissions.
1. Evaluation/security: functional tests, RBAC, usability, performance, data accuracy, audit completeness, backups/restore and failure handling. Proposal indicators: report retrieval time, transaction error rate, dashboard freshness, task completion time, user satisfaction, audit completeness. Record actual methods/results, never fabricate.
1. Deployment/documentation: approved hosting, reproducible setup, env example without secrets, API/Postman docs, ERD/use-case/process/sequence diagrams, user guide and demonstration. No production deployment or live data without explicit approval.
   Each phase gate: inspect → plan → implement bounded changes → run applicable checks → report actual results → stop. Owner reviews before next phase. Preserve clean structure, accessibility, and data/security constraints at every gate.
