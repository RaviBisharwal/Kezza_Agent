# Kezza patient workspace

Patients sign in with the shared mobile OTP flow. A verified phone can create a patient account, and the signed-in role opens the corresponding workspace. Home shows the patient’s wallet summary and next appointment. Wallet shows existing treatment credit activity and payment history, and how many coins the patient can use on their next clinic bill (from 5,000 coins, up to half of a bill; staff record it at billing). Visits uses the live doctor directory and consultation slots. Profile shows the signed-in account and offers clinical scheduling to authorized clinic staff.

| Patient API | Purpose |
| --- | --- |
| `GET /api/v1/patients/me/dashboard` | Read the authenticated patient’s current-policy wallet totals, preferred branch and latest five coin entries. |
| `GET /api/v1/wallet/patient` | Read the patient’s wallet and existing ledger, with `redeemable_points` and `redemption_rules` for clinic bill redemptions. |
| `GET /api/v1/payments/history` | Read the patient’s payment history. |
| `GET /api/v1/referrals/patient-attribution` | Read the agent attribution attached to the patient’s own account. |
| `GET /api/v1/patients/me/invitation` | Read the patient’s invitation code and verified signup count. |
| `POST /api/v1/patients/me/invitation` | Create the patient’s stable share code or return the previously created code. |

The referral screen shares or copies a link to `/patient-invite`. New account registration accepts the optional `patient_invitation_code` after OTP verification. Each newly registered patient can be counted once. The inviter sees an aggregate count and can keep sharing the link. Existing account attribution, agent referral credit and patient treatment credit follow their existing rules.

Migration `dc12bf6a58f2` adds `patient_invitations` and `patient_invitation_signups` to the existing PostgreSQL schema. Apply the new Alembic head before enabling the new patient workspace. The Android app’s existing Expo scheme provides the installation’s deep link. Use an Android build to verify opening the link from a second device with the app installed. Web links require the usual Expo Router host rewrite to the exported entry point.

See [clinical scheduling](clinical-scheduling.md) for the appointment endpoints and staff permissions.
