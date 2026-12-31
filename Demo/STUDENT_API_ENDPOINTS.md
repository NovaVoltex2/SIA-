# Student API endpoints

The 46 backend endpoints behind the student screens and student records, and where to test each one. Paths are under `/api/v1`, except the two server checks. The backend's Swagger page (`/docs`) is the full reference.

**Access.** "Public" needs no token. Everything else needs `Authorization: Bearer <access token>`, and students see only their own data (anyone else's is a 404).

**Bodies** are JSON. Unknown fields are refused with 400. `?` marks an optional field.

**Lists** return `{ items, nextCursor }`. Pass `nextCursor` back as `cursor` for the next page; `null` means the end. Exceptions are noted.

**Errors** all look like this. `message` is a list for validation errors.

```json
{ "statusCode": 404, "error": "Not Found", "message": "Request not found", "path": "/api/v1/requests/SIA-2026-999999", "requestId": "…", "timestamp": "…" }
```

Common ones: 400 invalid input, 401 not signed in, 403 not allowed, 404 not found or not yours, 409 not possible in the current state, 429 too many calls (see the `Retry-After` header).

## Sign-in and account

Sign-in routes allow 10 calls a minute.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `POST /auth/register` (public) | `email`, `password` (10 to 128), `displayName` (2 to 100), `institution` (2 to 150), `matricule?`, `faculty?` | 201 `{ user, accessToken, expiresIn, refreshToken }`. 409 if the email is taken | Create account. Also Student records, Add a student |
| `POST /auth/sign-in` (public) | `email`, `password`, and for accounts with two-step sign-in `code?` (6 digits) or `recoveryCode?` | 200, same as register. 401 wrong details, or `error: "mfa_required"` when a code is needed | Sign in |
| `POST /auth/refresh` (public) | `refreshToken` | 200, a new pair. The old refresh token stops working; reusing it ends the sign-in | Automatic when a token expires. Account, Get a new access token |
| `POST /auth/sign-out` (public) | `refreshToken` | 204 | Account, Sign out |
| `GET /auth/me` | | 200 user | Account, Reload account. Also on page load |
| `POST /auth/password/forgot` (public) | `email` | 204, whether or not the account exists. 503 if the backend has no `WEB_APP_URL` | Forgot password |
| `POST /auth/password/reset` (public) | `token` (from the email), `password` | 204, signs out everywhere. 400 if the link was used or expired | The emailed link, `/reset-password` |
| `POST /auth/password/change` | `currentPassword`, `newPassword` | 204, signs out everywhere. 403 if the current password is wrong | Account, Change password |

User: `id`, `email`, `displayName`, `roles`, `status` (`active`, `disabled`), `student { institution, matricule, faculty }`, `lastLoginAt`, `createdAt`, `updatedAt`.

## Assistant

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `POST /conversations` | `title?` (up to 120) | 201 conversation | Assistant, first message |
| `GET /conversations` | `?limit` (up to 50), `?cursor` | 200 list, most recently active first | Past conversations |
| `GET /conversations/:id/messages` | `?limit` (up to 100), `?before` | 200 `{ conversation, items, before }`, oldest first. Pass `before` back for earlier messages | Open a conversation |
| `POST /conversations/:id/messages` | `content` (up to 4000) | 200 event stream: `meta`, `token { text }`, then `done { message, conversation }` or `error { message }`. 409 while it still answers | Assistant, Send |
| `POST /conversations/:id/consent` | `decision` (`accept`, `decline`); to accept also `providerId` and `scopes` | `{ messages, conversation }`. Accepting creates a request | Assistant, when it suggests a service |

Conversation: `id`, `channel`, `status`, `title`, `pendingConsent { category, providers }`, `awaitingStaffReview`, `lastMessageAt`, `createdAt`.
Message: `id`, `role`, `kind`, `content`, `citations`, `providers`, `requestRef`, `createdAt`.

## Requests

`:ref` looks like `SIA-2026-000123`. Every change answers with the updated request, except messages.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `POST /requests` | `category` (slug), `title` (up to 150), `description` (up to 5000), `urgency?`, `providerId?`, `consent? { scopes }` (needs `providerId`) | 201 request | New request |
| `GET /requests` | `?status`, `?limit` (up to 100), `?cursor` | 200 list, newest first | Requests. Also Overview |
| `GET /requests/:ref` | | 200 request with `history` and `referrals` | Open a request |
| `POST /requests/:ref/withdraw` | `note?` | 200 request. 409 once resolved or ended | Request, Withdraw request |
| `POST /requests/:ref/close` | `note?` | 200 request. 409 unless `resolved` | Request, Close request (shown once resolved) |
| `POST /requests/:ref/referrals/:referralId/consent` | `scopes` | 200 request, now sent to the service | Request, Services, Share my request |
| `POST /requests/:ref/referrals/:referralId/decline-consent` | | 200 request | Request, Services, Don't share |
| `POST /requests/:ref/consents/:consentId/revoke` | | 200 request; the service loses access | Request, Services, Take back consent |
| `GET /requests/:ref/referrals/:referralId/messages` | | 200 array of `{ id, from, body, createdAt }` | Request, Services, Messages |
| `POST /requests/:ref/referrals/:referralId/messages` | `body` (up to 2000) | 201 message. 409 unless the service has the request | Request, Services, Send message |

- `urgency`: `low`, `medium`, `high`, `critical`. Left out, the category's usual urgency applies.
- `status`: `draft`, `submitted`, `triaged`, `referred`, `in_progress`, `resolved`, `closed`, `withdrawn`, `escalated_emergency`.
- `scopes`: `share_summary` (required), `share_contact`, `share_documents`.

## Files on a request

PDF, JPEG, PNG, WebP, HEIC, plain text or DOCX, up to 10 MB each and 10 per request. Uploading takes three calls: ask for a link, send the file to storage with exactly the method and headers in the answer, then confirm.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `POST /requests/:ref/attachments/upload-url` | `filename`, `contentType`, `size` | 201 `{ attachment, upload { url, method, headers, expiresAt } }` | Request, Files, Add a file |
| `POST /requests/:ref/attachments/:id/confirm` | | The attachment, now `ready`. 409 if nothing was uploaded, 422 if the content doesn't match its type | Request, Files, Add a file |
| `GET /requests/:ref/attachments` | | 200 array of attachments | Request, Files |
| `GET /requests/:ref/attachments/:id/download-url` | | 200 `{ url, method, expiresAt }` | Request, Files, Download |
| `DELETE /requests/:ref/attachments/:id` | | 204 | Request, Files, Delete |

Attachment: `id`, `filename`, `contentType`, `size`, `status` (`pending`, `ready`, `rejected`), `rejectedReason`, `createdAt`, `readyAt`.

## Services

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /categories` (public) | | 200 array of `{ slug, label, description, sensitivity, defaultUrgency }` | Services and New request |
| `GET /providers` (public) | `?q`, `?category`, `?type`, `?city`, `?page`, `?limit` (up to 50) | 200 `{ items, page, limit, total }`, by relevance with `q`, else by name | Services |
| `GET /providers/:id` (public) | | 200 provider with contact, locations and services | Open a service |

## Notifications

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /notifications` | `?unread=true`, `?limit`, `?cursor` | 200 list, newest first | Notifications, Inbox |
| `GET /notifications/unread-count` | | 200 `{ count }` | Badge in the top bar |
| `GET /notifications/stream` | | 200 event stream: `ready`, `notification`, `ping`. Ends with the access token; reconnect | Connected while signed in; new ones pop up |
| `GET /notifications/preferences` | | 200 preferences | Notifications, Preferences |
| `PUT /notifications/preferences` | `language` (`en`, `fr`), `defaultChannels`, `events`, `quietHours` (`start`, `end`, `timeZone`, or null), `phone` (`+237…` or null) | 200 preferences | Notifications, Preferences |
| `POST /notifications/read-all` | | 200 `{ updated }` | Notifications, Mark all as read |
| `POST /notifications/:id/read` | | The notification | Notifications, Mark as read |

Channels: `in_app` (always on), `email`, `sms`, `whatsapp`. `events` sets channels for one kind of notification, such as `{ "message.new": ["in_app", "email"] }`.

## WhatsApp

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /me/whatsapp` | | 200 `{ linked, available }` | Account, WhatsApp |
| `POST /me/whatsapp/link-code` | | 201 `{ code, expiresAt, expiresInSeconds, instructions { en, fr } }`. 5 per 10 minutes | Account, Get a link code |
| `DELETE /me/whatsapp` | | 204 | Account, Unlink |

## Student records (admin)

For `admin` and `super_admin` accounts.

| Endpoint | Send | Answer | Screen |
| --- | --- | --- | --- |
| `GET /admin/users?role=student` | `?status` (`active`, `disabled`), `?limit` (up to 100), `?cursor` | 200 list of users | Student records |
| `GET /admin/users/:id` | | The user | Open a student |
| `PATCH /admin/users/:id` | `displayName?`, `status?` (`roles?` and `providerId?` are for staff) | The user. Disabling signs the student out everywhere | Open a student: Save name, Disable or Enable account |

## Server checks

At the server root, not under `/api/v1`.

| Endpoint | Answer | Screen |
| --- | --- | --- |
| `GET /health` | 200 `{ status: "ok" }` when the app runs | Overview, Backend |
| `GET /ready` | 200 when the database answers too, else 503 | Overview, Backend |

## Left out on purpose

- Staff and admin routes, `/auth/mfa` and `POST /invites/accept` are in [`ADMIN_API_ENDPOINTS.md`](ADMIN_API_ENDPOINTS.md).
- `/portal`, the work of provider staff, is in [`PROVIDER_API_ENDPOINTS.md`](PROVIDER_API_ENDPOINTS.md).
