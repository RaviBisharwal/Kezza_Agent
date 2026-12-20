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

Set `EXPO_PUBLIC_API_URL` in the project root `.env` to the API base URL, including `/api/v1`. When starting Expo separately with `npm run start`, set `EXPO_PUBLIC_DEV_API_PORT` to the port the backend listens on. For a local HTTP URL on a private IPv4 network, Expo Go uses the Expo server's LAN address with that port. Leave the development port empty to use a separate API host. An Expo tunnel by itself does not expose the API.

If login reports a network error, open `http://<computer-wifi-ip>:<api-port>/health/db` in the phone's browser. Check that the phone and computer share a network and the API port is reachable. After changing networks, restart `npm run start:all` and scan the new Expo QR code.

Partner QR codes and referral links open the address in `APP_PUBLIC_URL`. `npm run start:all` sets it from the `EXPO_PUBLIC_API_URL` host and the Expo port. When you start the API on its own, set it in `backend/.env`, for example `http://192.168.1.20:8081`, and list the same address in `WEB_ALLOWED_ORIGINS`.

The app and API share the same contract described in [the integration notes](../docs/backend-integration.md). Local OTP requests return a development code. Real SMS delivery is configured on the server; see [SMS verification codes](#sms-verification-codes).

## SMS verification codes

The API generates, stores, expires, rate-limits and verifies every code itself. MSG91 is used only to deliver the text, so a provider outage or a template change cannot weaken verification. Do not switch to MSG91's own "Verify OTP" endpoint.

| `SMS_PROVIDER` | Behaviour |
| --- | --- |
| `msg91` | A random 6-digit code is texted through MSG91. The code is never returned to the app. Requires `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`. |
| `dev` | Every code is the fixed `DEV_OTP_CODE`, shown to the app as `dev_code`. Allowed only when `APP_ENV` is `development` or `test`; the server refuses to start with it anywhere else. This is the default in development. |
| unset | In production, code requests return `503` until a provider is configured. The server logs an error at startup. |

The API checks these settings at startup and will not start with an unknown provider, an incomplete MSG91 configuration, or `dev` outside development. Tests always use `dev`, whatever your local `.env` says, so running them never sends a text.

To set up MSG91:

1. In MSG91, register your sender ID and a template under India's DLT rules (Indian operators block unregistered senders and templates). The template body must contain `##OTP##`, and its wording must agree with the app. Codes last 10 minutes, so write "expires in 10 minutes" if the text mentions expiry.
2. Create an authkey in the MSG91 dashboard and copy the template ID.
3. In `backend/.env`, set `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`, then restart the API. See `backend/.env.example`.

How failures behave:

- If MSG91 cannot be reached or does not report `type: success` (it can answer HTTP 200 with `type: error`), the person gets `503` with a generic message. The unsent code is deleted, so a failed send does not count toward the five-per-15-minutes limit and does not start the 60-second cooldown. Look for `MSG91` warnings in the API logs; they hold MSG91's reason, with phone numbers and codes masked.
- The authkey travels in a request header. The code and number are in the request's query string, as MSG91's API requires, so the API keeps its HTTP client's logging above debug level to keep them out of logs. Do not turn on debug logging for `urllib3` in production.
- Administrator numbers are never texted. Administrators sign in with email and password.
- The limits are per phone number. Nothing yet limits requests per IP address, so a caller could make the API text many different numbers. Add per-IP limits (for example at your proxy) and MSG91 spending alerts before launch.

## Google Sheets lead export

The API saves the referral in PostgreSQL first. When export is enabled, the background worker sends every lead in the `referrals` table, oldest first: those added in the app, patients who signed up with a referral code, and rows added with a database tool. Failed deliveries retry automatically using the same referral ID to prevent duplicate rows. Changing or deleting a lead later does not change its row in the sheet.

1. Enable the Google Sheets API for the service account's Google Cloud project. Keep the spreadsheet sharing restricted and grant Editor access to the service account email and the authorized clinic staff who need the data.
2. From the project root, install the optional auth dependency with `backend/.venv/bin/python -m pip install -r backend/requirements-sheets.txt`. Apply the backend migrations before enabling export.
3. In `backend/.env`, set `GOOGLE_SHEETS_EXPORT_ENABLED=true` and `GOOGLE_SHEETS_SPREADSHEET_ID` to the ID in the spreadsheet URL. Configure Google Application Default Credentials for the backend. If using a local service account key, keep it outside the repository and set `GOOGLE_APPLICATION_CREDENTIALS` to its absolute file path. Restart the API.
4. Leave `GOOGLE_SHEETS_TAB_ID` blank to let the worker create the `Kezza Referrals` tab and table, as the first tab, when the backend starts. To use an existing table, name it `Kezza Referrals`, place its headers in `A1:G1`, and set `GOOGLE_SHEETS_TAB_ID` to that tab's numeric `gid`.

The table columns are **S.No.**, **Referral agent name**, **Patient name**, **Mobile no.**, **Treatment required**, **Visit date**, and **Date added**. The number follows the row position. Mobile numbers retain their `+91` prefix. Both date columns are sortable, and Date added uses the referral's creation date in India Standard Time. Referrals without a visit date have a blank cell. Previously delivered rows remain where they were exported.

To add a lead with a tool such as DBeaver, fill in `patient_name`, `patient_phone_e164` (starting with `+91`) and `referring_agent_id` in `referrals`, then commit. The database fills in the ID, date and status. Prefer the app's form: only it checks for duplicate numbers and credits the partner's coins.

If no rows appear, look for `Google Sheets lead export` in the API logs. `DefaultCredentialsError` means the backend could not load Google credentials. An HTTP 403 means the API or spreadsheet access should be checked. The referral is still saved in PostgreSQL when Sheets is unavailable.

## Provision an administrator

Admin email sign-in only works for an active account provisioned in the database configured by `backend/.env`. From the project root, run:

```bash
npm run admin -- provision --email admin@example.com --name "Admin Name"
```

The CLI prompts for the password twice without echoing it or placing it in shell history. New administrator passwords need at least 15 characters and are checked against common and repeated patterns; existing passwords keep working and are re-hashed at the stronger setting on the next sign-in. Re-running this command for an existing admin email resets its password; an existing non-admin account requires the explicit `--promote-existing` flag.

`npm run admin -- reset-password --email <address>` sets a new password and signs the account out everywhere. `npm run admin -- enroll-mfa --email <address>` adds an authenticator app (add `--replace` for a verified recovery). Production requires the authenticator code at every administrator sign-in; development asks for it only once an administrator has enrolled. Five wrong attempts within 15 minutes lock an administrator account for 15 minutes.

Crediting points to patients or agents is limited to super admins. Add `--super-admin` to make an administrator one; re-running without it never removes the role:

```bash
npm run admin -- provision --email admin@example.com --name "Admin Name" --super-admin
```

`npm run admin -- approve --all` shows how many commissions it will approve and their total, then asks you to type `approve` (or pass `--yes` for scripts). The API never approves unseen commissions: the admin screen approves only the ones it listed.

## Security operations

Sessions are stored in the database, so logging out or resetting a password ends them at once. Administrator sessions last 1 hour and agent and patient sessions 12 hours. The API deletes expired sessions and code requests older than a day every hour.

**Backups.** Write an encrypted backup (the dump is encrypted as it streams out of `pg_dump`, so no plain copy touches the disk), then prove it restores:

```bash
.venv/bin/python -m app.backup_cli create --dir ~/kezza-backups --keep-days 30
.venv/bin/python -m app.backup_cli verify ~/kezza-backups/<file>.kezzabackup --restore-check
```

`--restore-check` restores into a temporary database, compares row counts with the live database and drops it; it connects as a PostgreSQL role that can create databases (the local superuser by default, or `--admin-host/--admin-port/--admin-user`). `restore <file> --into <new_database>` recovers into a new database without touching the current one. Keep the passphrase in a password manager, separately from the backups, and keep at least one copy off this machine. Schedule `create` (for example daily with cron or launchd) and run a restore check after any schema change.

**Least-privilege database access.** `scripts/least_privilege.sql` creates a `kezza_app` login that can read and write rows but cannot change or drop tables, use `TRUNCATE`, rewrite the audit log, edit the migration record or manage roles. Run it after migrations, as shown at the top of the script, then set `DB_USER`/`DB_PASSWORD` to the new role and `MIGRATION_DATABASE_URL` to the owner so Alembic can still change the schema.

**Alerting.** Set `SENTRY_DSN` to forward security warnings (account lockouts, code-request limits, refused browser origins, rate limiting) and server errors to Sentry. Request bodies, cookies, headers, query strings, user details and stack variables are never sent.

**Dependency checks.** Run `npm audit --omit=dev` from the project root and `pip-audit -r requirements.txt` here before each release. See [the release checklist](../docs/security-release.md) for the full pre-deployment list.
