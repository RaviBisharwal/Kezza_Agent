# Kezza Agent: backend integration

The FastAPI service is included in this project under `backend/`. It runs separately from Expo and uses PostgreSQL. For local installation and startup, see [backend/README.md](../backend/README.md).

## Current API contract used by the app

| Agent workflow | Request | Purpose |
| --- | --- | --- |
| Request OTP | `POST /api/v1/auth/otp/request` | Start phone verification. With an SMS provider configured the code is texted and never returned; `dev_code` exists only in development with no provider. If the text cannot be sent, or production has no provider configured, the API returns `503` and the request is not counted against the limits below. A number can request a new code after 60 seconds, or at once if its last code was used or locked out by wrong guesses, and at most five codes per 15 minutes. Beyond that the API returns `429` with `Retry-After`. Administrator numbers get the same reply but no code is created or sent; administrators sign in with email and password only. |
| Verify OTP | `POST /api/v1/auth/otp/verify` | Sign in an existing agent, or answer `needs_registration` with a `registration_token` for the number that was just verified. A code accepts five wrong guesses; after that every code for it, including the correct one, returns `429` until a new code is requested. A code never signs in an administrator. |
| Register agent | `POST /api/v1/auth/register` | Create an agent account. The body must include the `registration_token` returned by verify; it is bound to that number and its latest verified code, so knowing a number is not enough to register it. The app keeps the token in memory only. A missing token returns `422`; a wrong, expired or superseded one returns `401`. |
| Load agent profile | Included in the auth response | Confirms the signed-in role and agent ID. |
| Delete my account | `DELETE /api/v1/auth/me` | A patient or partner permanently deletes their own account and is signed out on every device. Returns `204`, or `403` for an administrator. See [Account deletion](#account-deletion). |
| Referral code and counts | `GET /api/v1/referrals/my-code` | Display the agent's code and `referral_link`, which opens this app's `/join` screen with the code as `?code=`. The link starts with `APP_PUBLIC_URL`, or with `kezza-agent://` when that is unset. `sponsor_code` is the code the agent signed up with, or `null`; the sponsor's name and phone are never included. |
| Partner network | `GET /api/v1/referrals/network` | List the partners who signed up with the authenticated agent's code, with their status and patient counts but no contact details. |
| Referral history | `GET /api/v1/referrals` | Read the authenticated agent's patient referrals and current statuses. |
| Create patient lead | `POST /api/v1/referrals/lead` | Store a pre-signup lead for the authenticated active agent. Production requires `follow_up_consent: true`. |
| Commission wallet | `GET /api/v1/wallet/agent` | Read commission tier, earnings totals, and commission ledger. |
| Pending commissions | `GET /api/v1/admin/commissions/pending` | Admin: review all commissions awaiting approval. |
| Approve commission | `POST /api/v1/admin/commissions/{id}/approve` | Admin: approve a specific pending commission. |
| Approve a batch | `POST /api/v1/admin/commissions/approve-batch` | Admin: approve the commissions the admin reviewed, sent as `commissions: [{commission_id, expected_amount_minor_units}]` (1 to 100, each once). Only those are approved, and only at the amount shown; one that was re-priced or already handled is skipped and listed in `failed_commission_ids`. There is no approve-everything endpoint. |
| Platform overview | `GET /api/v1/admin/overview` | Admin: registered/active patient and agent counts, referral/branch totals, INR points totals, verified payments, pending and approved commissions. |
| Referral tracking | `GET /api/v1/admin/referrals` | Admin: latest 200 referrals with the agent-entered patient details, visit date, branch, and treatment receipt. |
| Edit a referral | `PATCH /api/v1/admin/referrals/{id}` | Admin: correct the patient name, service interest, visit date or branch. |
| Branch reports | `GET /api/v1/admin/reports/branches` | Admin: referral activity, verified revenue and wallet credits by branch, including unassigned activity. |
| Branch setup | `POST /api/v1/admin/branches`, `PATCH /api/v1/admin/referrals/{id}/branch` | Admin: create a branch and assign a referral to it. |
| Branch options | `GET /api/v1/referrals/branches` | Active branches for the agent and admin forms. |
| Record referral treatment | `POST /api/v1/admin/referrals/{id}/treatment` | Admin: record the amount collected using a stable request ID. The verified payment triggers agent commission review. |
| Correct a treatment payment | `PATCH /api/v1/admin/referrals/{id}/treatment/{payment_id}` | Admin: correct a verified manual payment before its commission is paid. A reason and the amount being replaced are required. The commission uses the saved rate and returns to pending approval. |
| Patient wallets | `GET /api/v1/admin/patients/search?query=...` | Admin: show recent treated patients by default or search by name or phone. Includes verified INR paid and existing wallet balances. |
| Patient treatment history | `GET /api/v1/admin/patients/treatments` | Admin: pass one `patient_id` or `referral_id` for recent payment and coin activity, including refunds. |
| Audited points credit | `POST /api/v1/admin/patients/{patient_id}/points` | Super admin only (`403` otherwise): append a positive patient points adjustment with reason and acting admin recorded in the ledger. The body needs a `request_id` UUID; repeating it for the same patient and grant returns the original receipt, and reusing it for a different grant returns `409`. |
| Coin redemptions | `GET /api/v1/admin/patients/{patient_id}/redemptions` | Admin: the wallet's latest 50 bill redemptions (used or reversed), its balance, the coins usable now and the redemption rules. |
| Use coins on a bill | `POST /api/v1/admin/patients/{patient_id}/redemptions` | Admin: take `points`, `bill_amount_rupees`, an optional `bill_reference` and a `request_id` UUID. Repeating the request returns the first receipt; reusing its id for a different redemption returns `409`. A rule break returns `422`; a balance that no longer covers the coins returns `409`. |
| Reverse a redemption | `POST /api/v1/admin/patients/{patient_id}/redemptions/{redemption_id}/reverse` | Admin: return the coins with a `reason` (at least 3 characters). Repeating the same reversal returns its receipt; a second, different reversal returns `409`. |
| Verify collected payment | `POST /api/v1/payments/verify-collected` | Integration: record a verified payment and referral conversion. Patient coin credits require an admin action. |

Native authenticated requests use a server-issued bearer token stored with SecureStore. Web requests use the API session cookie. Both connect to the same FastAPI service and PostgreSQL database.

The partner app asks for the patient list, the partner network and the wallet again every 5 seconds while a screen that shows them is in front. Requests stop when the person moves to another screen or leaves the app, and start again as soon as they return.

## Current admin dashboard coverage

The admin screen uses the existing FastAPI/JWT stack. Its workflow is: sign in as a provisioned admin, review live overview totals, inspect recent referrals and branch revenue, search a patient and optionally issue a reasoned points credit, then review and approve pending commissions. Manual point credits are append-only ledger entries tied to the acting admin and reason, and only a super admin can make them. Commission approval and points credit refresh the relevant overview data.

Administrator reporting covers all clinic branches. Agents can retrieve their own referral and reward data and see the active branch directory for referral entry. The schema has no branch membership for administrators or agents. Patient attribution, payment history, and wallet routes require the authenticated patient's profile.

`domain_audit_events` records account deletions, committed agent referral and claim actions, administrator branch, referral, payment, commission and reward changes, trusted payment verification and refund events, and operator payment and reconciliation commands. Events carry the actor category and authenticated user ID when available, object ID, and timestamp. They are written in the transaction that changes the data. The API does not expose the events. The overview reports actual ledger totals. Point balances use the current INR policy version.

## Existing financial workflows

After a referred treatment payment is verified, the API multiplies the collected amount by the referring agent’s configured commission rate and rounds to the nearest paise. Both the admin referral payment form and the trusted payment integration create one pending commission per eligible payment. Adding a referral earns the existing 100 referral coins. A commission needs a verified payment and approval before it becomes payable. Refunds reverse the commission and remove it from the approval queue.

Use `npm run admin -- reconcile-commissions` to preview missing requests on previously verified INR payments with a recorded referral. Add `-- --apply` to queue the requests at the rates configured at reconciliation. The command leaves previously issued commissions and existing treatment coin reviews in their original workflows.

## Agent referral and treatment points

A successful agent lead grants 100 referral coins in the agent's reward ledger, readable at `GET /api/v1/wallet/agent/rewards`. Retries open the existing referral and preserve its original credit.

From the agent’s eligible referral payments, each ₹1 of verified treatment value counts as one treatment point after commission approval. Pending treatment points are shown separately. These points track the agent’s treatment activity. The commission is calculated in rupees, and existing claimable coins from the previous reward program are tracked separately. Refunded payments are excluded from earned treatment points. The agent’s lifetime earned total includes treatment points and reward credits that have not been reversed.

Recording a referral treatment does not add coins to the patient wallet. Historical wallet credits remain in the ledger. The separate audited patient wallet adjustment continues to be available to admins.

### Agent point cycles

The agent Home and Wallet show progress toward the 1,00,000-point cycle. Points from referral coins, approved treatments (`₹1 = 1` point), and super-admin grants accumulate past 1,00,000 and remain filled until an administrator manually resets the cycle. The lifetime earned total, referral coins, claim eligibility and commission entries are tracked alongside the cycle. A qualifying refund reduces net cycle earnings and can increase the points required for the next cycle while preserving completed-cycle history.

In the admin sidebar, open **Agent points**, find an agent, and either add reward points (super admin only, up to 10,00,000 per grant with a reason, via `POST /api/v1/admin/rewards/agents/{id}/points`) or enter a reason, review the current points and confirm a cycle reset. A reset at or above 1,00,000 points increments completed cycles and clears the current cycle back to zero; the reset receipt records the administrator, reason and before/after points. The API checks the reviewed balance at confirmation and accepts repeated submissions of the same request only once. `GET /api/v1/admin/rewards/agents/point-cycles` lists agents (with `query`, `offset` and `limit`) and each agent's current cycle. `GET /api/v1/admin/rewards/agents/{id}/point-cycle` returns the current cycle and recent resets. `POST /api/v1/admin/rewards/agents/{id}/point-cycle/reset` accepts `request_id`, `reason`, `expected_current_hundredths` and `expected_version`.

### Patient coin redemptions

Patients use Kezza Coins at the clinic counter. In **Patient wallets**, an admin finds the patient, enters the bill amount, the coins to use and an optional bill or receipt number, reviews the discount and confirms. The rules are in `app/services/patient_redemption_service.py`, so changing them needs no migration:

- 25 coins are ₹1 off the bill (`POINTS_PER_RUPEE_OF_TREATMENT_CREDIT`).
- At least 5,000 coins (₹200), in steps of 25, so every discount is in whole rupees.
- Coins pay at most 50% of one bill.
- Any active admin can record or reverse a redemption. A reversal needs a reason.

A redemption appends a `redemption` entry to `points_ledger` and a row to `patient_redemptions`; a reversal appends a `redemption_reversal` entry that points at it, so no entry is edited or deleted. Both write a domain audit event. The patient dashboard and the admin overview count only redemptions that still stand, and returned coins are not counted as issued. A refund of a treatment still removes its coins even if some were already used, so a balance can go below zero until new coins arrive.

## Consent boundary

The mobile form sends `follow_up_consent: true` after the agent confirms the patient's agreement. Production rejects an omitted or false confirmation, and the server records when it accepted the confirmation. Release the updated client before enabling this backend in production so agent forms can submit the confirmation. `sheet_export_consent` records when the patient agreed to the clinic's Google Sheet; the form's single consent covers both. The export sends every lead, so `sheet_export_state` in the response is `queued`, or `awaiting_configuration` until a sheet is set up. `visit_date` stores the planned visit. `referral_date` records the date the referral was added and defaults to the current date in India when omitted. Both use `YYYY-MM-DD`.

Existing accounts and leads owned by another agent return the same generic unavailable message. The API only returns an existing referral ID to its referring agent. A lead for an unregistered patient stays available for attribution when the patient verifies their phone and signs up.

## Account deletion

**Delete my account**, at the end of the partner and patient profiles, cannot be undone. In one transaction it:

- replaces the account's name with "Deleted account" and its number with a placeholder that starts with `Deleted `, and removes its email
- does the same to the lead that referred this person, which stays in the partner's and the admin's lists
- ends every session, cancels upcoming appointments, and removes clinic staff access
- makes a partner inactive, so their code and QR stop working for new sign-ups

Payments, coins, commissions, the audit log and the leads a partner added stay for the clinic's accounts. Nothing is paid out: the dialog tells partners to collect unpaid commission first. The number can sign up again, with a new and empty account, and can be referred again as a new lead.

Rows already exported to the clinic's Google Sheet and older database backups are not changed. Remove a person's sheet row by hand if they ask. A lead that was not exported before the deletion is never sent.

## Network setup

`EXPO_PUBLIC_API_URL` must include `/api/v1`, for example `http://192.168.1.25:8000/api/v1`. For local HTTP development, `npm run start:all` supplies `EXPO_PUBLIC_DEV_API_PORT` so Expo Go can use the Expo server's private LAN IPv4 address with the selected API port. The backend must listen on an interface reachable from the phone. The variables are bundled into the client and must contain no secret credentials.
