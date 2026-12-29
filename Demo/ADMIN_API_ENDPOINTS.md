# Staff and admin API endpoints

The 77 backend endpoints behind the staff and admin screens, and where to test each one. Paths are under `/api/v1`. Access, lists and errors work as described in [`STUDENT_API_ENDPOINTS.md`](STUDENT_API_ENDPOINTS.md). `?` marks an optional field. The backend's Swagger page (`/docs`) is the full reference.

## Who can use what

| Role | Screens |
| --- | --- |
| Rights officer | Requests, Reports, and the case notes of a request |
| Admin | Requests (without case notes), Reports, Students, Accounts, Directory, Knowledge, WhatsApp |
| Super admin | The same as an admin, plus AI and Audit log |
| Provider staff | Only the shared pages. Their own routes (`/portal`) have no screens here |

The portal hides what an account can't use, but the backend is what enforces it (403).

## Two-step login

Account page, for every staff role. Students get 403.

| Endpoint | Send | Answer |
| --- | --- | --- |
| `GET /auth/mfa` | | `{ enabled, required, recoveryCodesLeft }` |
| `POST /auth/mfa/enroll` | `password` | `{ secret, uri }` for the authenticator app |
| `POST /auth/mfa/confirm` | `code` | `{ recoveryCodes }`, shown once. Signs the account out everywhere |
| `POST /auth/mfa/replace` | `password` | `{ secret, uri }`. The old authenticator works until the new one is confirmed |
| `POST /auth/mfa/recovery-codes` | | `{ recoveryCodes }`. The old ones stop working |
| `POST /auth/mfa/disable` | `password` | 204 |

The last three need a sign-in that used a code. A code works once: after signing in with one, wait for the next before confirming a new phone.

## Requests

Rights officers, admins and super admins. Each opened request is written to the audit log.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /triage/requests` | `?status`, `?category`, `?urgency`, `?limit`, `?cursor` | List of requests | Requests |
| `GET /triage/requests/:ref` | | The request, its student, providers and history | Open a request |
| `POST /triage/requests/:ref/triage` | `category?`, `urgency?`, `note?` | The request | Triage, or Reclassify later |
| `POST /triage/requests/:ref/referrals` | `providerId`, `note?` | The request. The student is asked to agree first | Propose a provider |
| `POST /triage/requests/:ref/escalate` | `note` | The request, now critical | Escalate |
| `POST /triage/requests/:ref/close` | `note` | The request | Close request |
| `GET /triage/requests/:ref/notes` | | Case notes. Rights officers only, admins get 403 | Open a request |
| `GET /triage/requests/:ref/attachments` | | Files | Open a request |
| `GET /triage/requests/:ref/attachments/:id/download-url` | | `{ url, method, expiresAt }` | Files, Download |
| `GET /triage/requests/:ref/follow-ups` | | Follow-ups, automatic ones too | Open a request |
| `POST /triage/requests/:ref/follow-ups` | `dueAt`, `audience` (`student`, `provider`), `note?` | The follow-up | Follow-ups, Schedule one |
| `DELETE /triage/requests/:ref/follow-ups/:id` | | Cancels it | Cancel follow-up |
| `GET /triage/assistant-approvals` | | `{ items }`, summaries waiting for staff | Requests, To approve |
| `POST /triage/requests/:ref/assistant-approval` | `decision` (`approve`, `reject`), `summary?`, `note?` | `{ ref, decision, status, notified }` | Review and approve, or Reject |

## Reports

Rights officers, admins and super admins. All take `?from`, `?to` (30 days by default, 366 at most), `?categorySlug` and `?providerId`, except the load, which is about now. A `null` count is a small number hidden to protect students; super admins see every number.

| Endpoint | Answer |
| --- | --- |
| `GET /admin/insights/overview` | Totals, by status and by urgency |
| `GET /admin/insights/requests-by-category` | Per category. `?bucket` (`week`, `month`) splits it |
| `GET /admin/insights/response-times` | Median and 90th percentile, in milliseconds |
| `GET /admin/insights/referral-outcomes` | Per status and per provider |
| `GET /admin/insights/providers/load` | Open cases per provider |
| `GET /admin/insights/export.csv` | Any of these as CSV: `?dataset` |

## Accounts

Admins. Only a super admin can add or change admins, and nobody can change their own account. `GET /admin/users`, `GET /admin/users/:id` and `PATCH /admin/users/:id` are in the student list; here they also take `role`, `roles` and `providerId`.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `POST /admin/users` | `email`, `password`, `displayName`, `roles`, `providerId?` (needed for `provider`) | 201 user | Accounts, Create an account |
| `DELETE /admin/users/:id/mfa` | | 204. Turns two-step login off and signs them out | Open an account |
| `POST /admin/invites` | `email`, `roles`, `providerId?` | 201 invite, and an email. 503 without `WEB_APP_URL` | Invites, Invite someone |
| `GET /admin/invites` | `?limit`, `?cursor` | Invites not accepted yet | Invites |
| `POST /admin/invites/:id/resend` | | The invite, with a new link | Send again |
| `DELETE /admin/invites/:id` | | 204 | Revoke |
| `POST /invites/accept` (public) | `token`, `name`, `password` | 201 `{ user }`. 410 when it expired | The emailed link, `/invite/accept` |

## Directory

Admins. The provider list has page numbers: `{ items, page, limit, total }`.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /admin/providers` | `?q`, `?type`, `?category`, `?city`, `?verification`, `?archived`, `?page`, `?limit` (up to 50) | Providers in any state | Directory |
| `POST /admin/providers` | `name`, `type`, `categories`, `description?`, `locations?`, `contact?`, `acceptingReferrals?` | 201 provider, `pending` | Register a provider |
| `GET /admin/providers/:id` | | The provider | Open a provider |
| `PATCH /admin/providers/:id` | Any of those, and `active?` | The provider | Edit, Hide, Stop new requests |
| `POST /admin/providers/:id/verify` | `note?` | The provider, now public. Needs a way to contact it | Verify |
| `POST /admin/providers/:id/reject` | `note` | The provider | Reject |
| `DELETE /admin/providers/:id` | | 204, archived | Archive |
| `POST /admin/providers/:id/services` | `name`, `description?`, `categories?`, `eligibility?`, `hours?`, `howToAccess?`, `active?` | The provider | Add a service |
| `PATCH /admin/providers/:id/services/:serviceId` | Any of those | The provider | Edit or Hide a service |
| `DELETE /admin/providers/:id/services/:serviceId` | | 204 | Remove a service |
| `GET /admin/categories` | | Every category, switched-off ones too | Directory, Categories |
| `POST /admin/categories` | `slug`, `label`, `description?`, `sensitivity?`, `defaultUrgency?` | 201 category | Add a category |
| `PATCH /admin/categories/:slug` | Any of those but `slug`, and `active?` | The category | Edit, Switch off |

## Knowledge

Admins. The worker must run: it reads the uploaded files.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /admin/knowledge` | `?status`, `?published`, `?institution`, `?language`, `?limit`, `?cursor` | List of documents | Knowledge |
| `POST /admin/knowledge/upload-url` | `title`, `source`, `institution?` (`all` or a code), `language`, `tags?`, `filename`, `contentType`, `size` | `{ document, upload }`. The browser then sends the file to `upload.url` | Add a document |
| `POST /admin/knowledge/:id/confirm` | | The document. 422 when the file isn't what was announced | Add a document |
| `GET /admin/knowledge/:id` | | The document | Open a document |
| `PATCH /admin/knowledge/:id` | `title?`, `source?`, `institution?`, `language?`, `tags?` | The document | Edit |
| `POST /admin/knowledge/:id/upload-url` | `filename`, `contentType`, `size` | `{ document, upload }`, a new version | Replace the file |
| `POST /admin/knowledge/:id/publish`, `/unpublish` | | The document | Publish, Unpublish |
| `POST /admin/knowledge/:id/reingest` | | The document | Read it again |
| `DELETE /admin/knowledge/:id` | | 204 | Delete |
| `POST /admin/knowledge/search` | `query`, `institution?`, `language?`, `k?`, `includeUnpublished?` | `{ threshold, embeddingModel, hits }` | Try it, Show what is found |
| `POST /admin/knowledge/answer` | The same | `{ grounded, answer, citations }` | Try it, Get the answer |

## AI

Super admins only.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /admin/ai` | | `{ allowedProviders, routes, providers }`, never a key | Models, Providers |
| `PUT /admin/ai/routes/:capability` | `provider`, `model`, `parameters?`, `fallbacks?` | The route. Refused when the model can't do the task | Models, Change |
| `DELETE /admin/ai/routes/:capability` | | The default route | Models, Reset |
| `GET /admin/ai-model`, `PUT` (`provider`), `DELETE` | | The chat model in use and the options | Models, Chat |
| `PUT /admin/ai/providers/:name` | `apiKey?`, `baseUrl?`, `label?`, `adapter?`, `enabled?`, `models?`, `requestsPerMinute?` and other limits | The provider | Providers, Set up or Add |
| `POST /admin/ai/providers/:name/test` | | `{ ok, latencyMs, problem?, models }` | Providers, Test |
| `DELETE /admin/ai/providers/:name` | | 204 | Providers, Reset or Remove |
| `GET /admin/ai/embeddings` | | `{ active, chunks, spaces }` | Document search |
| `POST /admin/ai/embeddings/reindex` | `provider`, `model`, `dimensions`, `minScore?` | 202. The worker does it | Prepare another model |
| `POST /admin/ai/embeddings/activate`, `/discard` | `space` | The new state | Switch to it, Discard |
| `GET /admin/ai/usage` | `?days` | Requests, tokens, time and estimated cost per model | Usage |

A provider without models, such as Groq, needs one added under Set up before it can be chosen. A model's prices and a task's temperature or output limit have no field here: use Swagger.

## WhatsApp and audit log

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /admin/whatsapp/status` (admin) | | `{ provider, enabled, reachable, connected, loggedIn }` | WhatsApp |
| `POST /admin/whatsapp/connect` (admin) | | The status | Connect |
| `GET /admin/whatsapp/qr` (admin) | | `{ image }`. 409 when paired or not connected | Pair a phone |
| `POST /admin/whatsapp/logout` (admin) | | The status | Unpair |
| `GET /admin/audit-logs` (super admin) | `?action`, `?caseRef`, `?actorId`, `?resourceType`, `?resourceId`, `?outcome`, `?from`, `?to`, `?limit`, `?cursor` | List of entries | Audit log |

## Left out on purpose

`/portal`: the work of provider staff (accepting, answering and resolving a referral, writing case notes). Use Swagger for it.
