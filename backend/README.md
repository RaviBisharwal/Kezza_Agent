# Kezza Agent API

This FastAPI service is included alongside the Kezza Agent Expo app. It exposes the authentication, referral, and commission endpoints consumed by the mobile client. The API runs as a separate process and stores data in PostgreSQL; it is not embedded in the mobile binary.

## Local setup

Use Python 3.10 or newer and a PostgreSQL database. From the project root:

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
cp backend/.env.example backend/.env
```

Edit `backend/.env` with the local database credentials. Keep real secrets in this ignored file; never put backend credentials in the Expo `EXPO_PUBLIC_*` environment.
To use a private environment file stored elsewhere, set `KEZZA_BACKEND_ENV` to its path before starting the API.

Apply the database migrations from the backend directory:

```bash
cd backend
.venv/bin/alembic upgrade head
cd ..
```

Start the API in one terminal:

```bash
npm run start:backend
```

The API listens on port 8000 by default. Check `http://localhost:8000/health` for service status and `http://localhost:8000/health/db` for database connectivity.

## Run backend tests

From the `backend` directory, install the test dependencies and run pytest. The suite uses a disposable SQLite database.

```bash
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

## Connect the mobile app

Set `EXPO_PUBLIC_API_URL` in the project root `.env` to the API base URL, including `/api/v1`. Use `http://localhost:8000/api/v1` for a simulator on the same machine, or the machine's current LAN IP for a physical phone. Start Expo in a second terminal with `npm run start`.

The app and API share the same contract described in [the integration notes](../docs/backend-integration.md). Local OTP requests return a development code; production SMS delivery still requires provider configuration on the server.

## Google Sheets lead export

The API saves referrals in PostgreSQL first. When export is enabled, the background worker sends leads that opted into Google Sheets. Failed deliveries retry automatically, and the referral ID identifies the same delivery across attempts.

1. Enable the Google Sheets API for the service account’s Google Cloud project. Grant that account editor access to the private spreadsheet used for Kezza leads.
2. Create a lead tab with these columns in order: Referral ID, Referral date, Patient name, Mobile number, Service interest, Agent code.
3. From the project root, install the optional auth dependency with `backend/.venv/bin/python -m pip install -r backend/requirements-sheets.txt`. Apply the backend migrations before enabling export.
4. Set `GOOGLE_SHEETS_EXPORT_ENABLED=true`, `GOOGLE_SHEETS_SPREADSHEET_ID` from the spreadsheet URL, in `backend/.env`. Optionally set `GOOGLE_SHEETS_TAB_ID` to a numeric `gid`. When omitted, export uses the first grid tab. Provide Google Application Default Credentials on the backend. For a local service-account key, set `GOOGLE_APPLICATION_CREDENTIALS` to its private file path outside the repository. Restart the API.

The app records the Sheets opt-in separately from the lead date and skips records without that opt-in. Look for `Google Sheets lead export` messages in the API logs when checking a connection or delivery failure.

## Provision an administrator

Admin email sign-in only works for an active account provisioned in the database configured by `backend/.env`. From the project root, run:

```bash
npm run admin -- provision --email admin@example.com --name "Admin Name"
```

The CLI prompts for the password twice without echoing it or placing it in shell history. Use at least 12 characters. Re-running this command for an existing admin email resets its password; an existing non-admin account requires the explicit `--promote-existing` flag.
