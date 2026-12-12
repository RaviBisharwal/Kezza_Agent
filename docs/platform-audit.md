# Kezza Healthcare platform audit

## Repository and environment

The audited workspace now uses Expo SDK 58, React Native 0.88, Expo Router, TypeScript, Axios, Zustand, TanStack Query and SecureStore. Shared screen, form, status and button components are under `src/components`. Android and the existing responsive web admin share this client. The current local Python is 3.11, while the specification targets 3.12. The API uses FastAPI, SQLAlchemy, psycopg, PostgreSQL and Alembic. `prisma/schema.prisma` is a reference file and is outside the active migration path.

This checkout has no Git metadata. A separate Git bundle captures the source checkpoint before the platform work. Local environment files, dependency installs and generated caches were excluded. A read-only metadata query confirmed the configured PostgreSQL connection and observed migration `a5f73d1984bc` before the expansion. Deployment uses the configured PostgreSQL and the existing client API base URL.

## Existing and requested features

| Area | Existing at audit | Scope for expansion |
| --- | --- | --- |
| Identity and access | Patient/agent OTP API, administrator password and MFA, session revocation, role/ownership checks | Patient navigation and screens, branch-scoped clinical staff, controlled role administration |
| Patient | Registration, referral attribution, wallet and payment APIs | Patient home, wallet, appointment booking and profile in Android UI |
| Referral partners | Agent dashboard, lead entry, patient links, referrals, commission and reward wallets, sponsor attribution | Partner network and invitations, additional dashboard statistics and referral sharing |
| Finance | Verified INR payment, commission approval, manual patient credit, treatment adjustment, refund and linked reversals | Invoice states, partial payments/refunds, and approval queues compatible with current rules |
| Clinic operations | Branch model, branch assignment and reporting | Doctor directory, consultation slots, appointments and branch-scoped staff |
| Admin workspace | Live KPIs, referrals, reports, patient wallet search and commission approval | Reference layout, visual analytics and connected clinic workflows |
| Release | Backend regression suite, dependency audits and Android/Web bundle export | Device and viewport QA and production deployment checks |

Kezza confirmed that the current earnings rules should remain in place. Patient points still come from audited clinic credits at 25 points per rupee of treatment credit. Existing referral coins, tier- or agent-specific INR commissions, and historical wallet entries retain their current behavior. The proposed automatic 10% patient credit, ₹1 coin conversion and 2% sponsor payout are outside this implementation decision.

## Implementation order

Extend the shared visual tokens and existing onboarding components. Connect role routing to the existing session and patient APIs. Add patient, partner and clinic features on the same API and Alembic chain. Add operations and financial UI after its endpoints have scope checks and verified data. Run the regression suite and export Android and the admin web build after each integrated phase. Record device and staging verification separately from automated checks.

## Welcome screen illustration

The local image is `src/assets/welcome-clinician.jpg`. It was generated with built-in ImageGen and optimized for bundling. The prompt requested a wide 3:1 mobile banner with an Indian woman clinician in a white coat and navy scrubs on the left, a pale mint studio backdrop and restrained aqua waves, inspired by the supplied Kezza welcome-screen reference. The image depicts a fictional clinician and contains no text or logos.
