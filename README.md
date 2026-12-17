# Kezza Agent

Kezza Healthcare's referral and patient platform: one Expo app for phones and the web, and the FastAPI service behind it. The client and the API run as separate processes and share the contract in [the integration notes](docs/backend-integration.md).

## What the app contains

The account that signs in decides which workspace opens.

| Workspace | For | What it does | Screens |
| --- | --- | --- | --- |
| Partner app | Referral agents | Add patients, follow their referrals, share links, see coins and commissions | `src/app/(tabs)` |
| Patient app | Patients | Kezza Coins wallet, payments, appointments, inviting others | `src/app/(patient)` |
| Admin panel | Administrators | Referrals, treatment payments, commissions, patient wallets, agent points, branches | `src/app/admin.tsx` |
| Clinic scheduling | Clinic staff | Doctors, consultation slots and appointments | `src/app/clinical.tsx` |

## Repository layout

```text
src/             Expo app (TypeScript)
  app/           Screens; the folders are the navigation (Expo Router)
  features/      One folder per area: types, API queries and larger components
  components/    Shared interface components
  lib/           API client, formatting, phone numbers and other shared helpers
  store/         Session and theme state
  constants/     Theme and the treatment list
backend/         FastAPI service (Python)
  app/           Endpoints, schemas, services, models and tests
  migrations/    Alembic database migrations
  scripts/       Database role setup
deploy/          Puts the app on a server: setup, releases and backups
docs/            Contracts, workflows and release checks
scripts/         Starts the API and Expo together
prisma/          Partial reference copy of the database schema; backend/app/models is the source of truth
```

## Documentation

- [Backend setup](backend/README.md): database, SMS codes, Google Sheets export, administrators and backups
- [Backend integration](docs/backend-integration.md): API contract, commissions, agent points and coin redemptions
- [Patient workspace](docs/patient-workspace.md)
- [Clinical scheduling](docs/clinical-scheduling.md)
- [Putting the app on the internet](deploy/README.md): server setup, releases and everyday commands
- [Security release checks](docs/security-release.md): complete these before opening public access
- [Platform audit](docs/platform-audit.md): an earlier snapshot of features and gaps

## Agent workflow

1. Sign in with an Indian mobile number and the API's OTP flow.
2. If the number is new, complete agent registration after OTP verification.
3. Add a patient with their name, mobile number, treatment required, planned visit date, and consent. Select a branch when known.
4. Track the lead through registered, contacted, consultation booked, converted, or closed statuses.
5. Show the partner QR code or share the referral link. Both open this app's sign-up with the partner code filled in.
6. Review the 100 referral coins earned per patient in the agent wallet.

## Backend and data ownership

The API stores referrals and wallet credits in PostgreSQL. Admins can assign a branch and record the amount collected for a treatment from the Referrals screen. The referring agent earns treatment points and commission after approval. Branch reports refresh automatically while open. See [backend integration notes](docs/backend-integration.md) for the API contract.

Patients and partners use this one app. A partner's QR code and referral link open its `/join` screen, and the sign-up form then starts with the partner's code. The API builds the link from `APP_PUBLIC_URL`, the app's web address, so any phone can open it in a browser. Without that setting the link uses the `kezza-agent://` scheme and opens only where the app is installed.

## Run on macOS

Install Node.js 20 or newer, Python 3.10 or newer, and PostgreSQL. Configure the API and app environment files as described in [backend setup](backend/README.md). For Expo Go on a physical phone, set `EXPO_PUBLIC_API_URL` to the computer's Wi-Fi/LAN IP address, not `localhost`; allow port 8000 through the firewall if prompted. `npm run start:all` uses the same address for partner QR codes and links, so phones on that network can open them while it is running.

Configure the backend database as described in [backend setup](backend/README.md), then start both services together:

```bash
npm run start:all
```

Expo and FastAPI logs appear in the same terminal. Press Ctrl+C to stop both services. To run them in separate terminals, use `npm run start:backend` and `npm run start`.

The combined launcher checks database connectivity before starting Expo. If default ports are busy, it selects available ports and connects Expo to this checkout’s API for that run. Set `PORT` to choose the API port or pass `npm run start:all -- --port 8082` to choose the Expo port.

Scan the QR code with Expo Go, or press `i` if Xcode's iOS Simulator is installed. The development login screen displays the local OTP when the API returns a `dev_code`. Production OTP delivery must be configured on the backend.

## Checks

Run these before pushing:

```bash
npm run typecheck
npm run lint
cd backend
.venv/bin/python -m pytest          # needs requirements-dev.txt; uses a disposable SQLite database
.venv/bin/python -m alembic check   # confirms the models match the configured database
```

## API and privacy notes

- `EXPO_PUBLIC_API_URL` is bundled into the client and is not a place for secrets.
- The agent confirms the patient agreed to referral follow-up and to the clinic keeping the details in its Google Sheet. The backend records both with a timestamp. The export sends every lead, including patients who sign up with a referral code; the sign-up form tells them.
- The signed-in role opens its own workspace. A partner who also holds a patient wallet can switch between the two apps.
- API permissions remain enforced by JWT checks on the server; client-side route guards only control navigation.

Before making the app public, complete the [security release verification](docs/security-release.md).
