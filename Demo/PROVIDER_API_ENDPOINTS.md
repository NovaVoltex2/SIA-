# Provider API endpoints

The 19 backend endpoints behind the provider staff screens, and where to test each one. Paths are under `/api/v1`. Access, lists and errors work as described in [`STUDENT_API_ENDPOINTS.md`](STUDENT_API_ENDPOINTS.md). `?` marks an optional field. The backend's Swagger page (`/docs`) is the full reference.

They are for accounts with the `provider` or `rights_officer` role that are linked to a provider (`providerId`). Anyone else gets a 403. An admin creates or invites them under Accounts.

The API calls a case a "referral". A provider sees one only after the student agreed to share it; before that, and for another provider's cases, the answer is 404.

## Cases

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /portal/referrals` | `?status`, `?limit`, `?cursor` | List of cases: reference, category and urgency, no title | Cases |
| `GET /portal/referrals/:id` | | The case. `student` only if they shared their contact. Without `consent`, the provider no longer has it and gets only the reference | Open a case |
| `POST /portal/referrals/:id/accept` | | The case, now in progress | Accept |
| `POST /portal/referrals/:id/request-info` | `message` | The case. The question is a message, and the student's reply puts it back to `sent` | Ask for information |
| `POST /portal/referrals/:id/redirect` | `providerId`, `note` | The case, no longer yours. The student is asked to agree again | Pass on |
| `POST /portal/referrals/:id/decline` | `note` | The case, no longer yours. It goes back to SIA staff | Decline |
| `PATCH /portal/requests/:ref/status` | `status` (`resolved`, `in_progress`), `note?` | The case. The student sees the note | Mark as resolved, Reopen, Carry on |
| `GET /portal/referrals/:id/messages` | | Messages, oldest first | Messages with the student |
| `POST /portal/referrals/:id/messages` | `body` | 201 message. 409 once the case has ended | Send message |
| `GET /portal/requests/:ref/notes` | | Your provider's notes | Case notes |
| `POST /portal/requests/:ref/notes` | `type?` (`note`, `intervention`, `contact_attempt`), `body` | 201 note. 409 before the case is accepted | Add a note |
| `GET /portal/requests/:ref/attachments` | | Files. 404 if the student didn't share them | Files |
| `GET /portal/requests/:ref/attachments/:id/download-url` | | `{ url, method, expiresAt }` | Files, Download |
| `GET /portal/requests/:ref/follow-ups` | | Reminders about the case | Follow-ups |

## Listing

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /portal/provider` | | Your provider | Your listing |
| `PATCH /portal/provider` | `description?`, `locations?`, `contact?`, `acceptingReferrals?` | Your provider. Name, type and categories stay with admins | Edit, Stop new cases |
| `POST /portal/provider/services` | `name`, `description?`, `categories?`, `eligibility?`, `hours?`, `howToAccess?`, `active?` | 201 service | Add a service |
| `PATCH /portal/provider/services/:serviceId` | Any of those | The service | Edit or Hide a service |
| `DELETE /portal/provider/services/:serviceId` | | 204 | Remove a service |

## Try the whole journey

Sign-in is kept per browser tab, so use one tab per person.

1. **Admin**: run `pnpm run seed:network -- --samples` for sample providers, then create an account under Accounts with the role Provider, linked to one of them.
2. **Student**: create a request.
3. **Admin**: open it and choose Propose a provider.
4. **Student**: open the request and agree to share it.
5. **Provider**: the case is under Cases. Accept it, write to the student, mark it as resolved.
6. **Student**: close the request.
