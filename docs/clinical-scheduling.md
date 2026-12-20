# Clinical scheduling

Doctor profiles and consultation slots belong to a clinic branch. Patients can browse the active directory, request a time, view their own appointments, and cancel or reschedule before the appointment begins. Staff can confirm, reschedule or cancel appointments within their assigned scope. Only the assigned doctor, a branch administrator or a super admin can mark an appointment complete after it starts.

## API

| Method and route | Access and use |
| --- | --- |
| `GET /api/v1/doctors?branch_id=…` | Signed-in patients, agents who also hold a patient wallet, and clinic accounts can see the active directory. |
| `GET /api/v1/doctors/{doctor_id}/slots` | List available future slots, optionally limited by an ISO 8601 `before` timestamp. |
| `GET /api/v1/appointments?upcoming=true` | See the signed-in patient's upcoming appointments in chronological order. |
| `POST /api/v1/appointments` | Request a slot with `{"slot_id":"…"}`. |
| `PATCH /api/v1/appointments/{id}` | Cancel with `{"status":"cancelled"}` or reschedule with `{"status":"rescheduled","slot_id":"…"}` to another slot with the same doctor. |
| `GET /api/v1/admin/clinical/scope` | Read the signed-in staff member's roles and active branches. |
| `GET /api/v1/admin/appointments` | Read appointments within staff scope. The optional `branch_id` and `status` filters narrow results. |
| `PATCH /api/v1/admin/appointments/{id}` | Update status for an appointment within staff scope. |
| `POST /api/v1/admin/doctors` | Branch administrators and super admins can add a doctor with `branch_id`, `name` and `specialization`. |
| `GET /api/v1/admin/doctors` | See active and inactive doctor profiles within clinical scope. |
| `PATCH /api/v1/admin/doctors/{id}` | A branch administrator or super admin can edit the profile and activate or deactivate the doctor. Resolve upcoming booked appointments before deactivation. |
| `POST /api/v1/admin/doctors/{id}/slots` | The assigned doctor, branch administrators and super admins can add a slot with timezone-aware `starts_at` and `ends_at`. |
| `DELETE /api/v1/admin/doctors/{id}/slots/{slot_id}` | An authorized staff member can withdraw an unbooked slot. The stored slot and its history are retained. |
| `GET /api/v1/admin/clinical/staff` | Super admins can list current grants. |
| `PUT /api/v1/admin/clinical/staff` | A super admin grants clinical access using `user_id`, `branch_id`, `role` and, for doctors, `doctor_id`. |
| `DELETE /api/v1/admin/clinical/staff/{user_id}/{branch_id}` | A super admin revokes access for a branch. |

For staff who need branch-only access, create or identify a verified account with the base patient role, then grant `receptionist`, `branch_admin` or `doctor` for the appropriate branch. Doctors see appointments tied to their own doctor profile. Receptionists and branch administrators see appointments at their authorized branches. Existing administrator accounts retain the privileges of their base role on the existing finance and administration APIs. Super admins can access all clinical branches. Agents have no access to clinic appointment data. An agent who also holds a patient wallet uses the patient routes for their own appointments only, like any patient.

The module uses the existing PostgreSQL database and authentication system. Migration `42d8f54cf916` adds `doctors`, `consultation_slots`, `appointments` and `clinic_staff`. Locking and a database unique index serialize competing bookings. Appointment transitions and changes to staff grants enter the existing domain audit log. Doctor and appointment responses contain scheduling data and the minimum identity information for the caller's role. There is no clinical notes or medical record store in this module.
