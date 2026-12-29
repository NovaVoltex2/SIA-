# SIA user stories

What each person, and each automatic part of the system, can do. Written from the code on 2026-12-28.

- **Built** (sections 1 to 8): the backend does this and has tests. There is no web app yet, so people can only use these through the API, or through WhatsApp once a number is connected.
- **Not built** (section 9): gaps and planned work.
- Password stories ANY-04 and ANY-05, and the retry in SYS-06, are on the branch `feature/password-reset`, not merged yet.
- Paths start with `/api/v1`. "Not found" is the deliberate answer when a record exists but isn't yours.

| Who | IDs | In short |
|---|---|---|
| Visitor | VIS | Not signed in: browses services, signs up |
| Any signed-in person | ANY | Account, password, notifications |
| Student | STU | Asks for help and owns the case |
| Provider staff | PRO | Handle cases referred to their organisation |
| Rights officer | OFF | Triage requests and watch over cases |
| Admin | ADM | Runs accounts, providers, documents and WhatsApp |
| Super admin | SUP | Manages admins, reads the audit trail and picks the AI model |
| Automatic actors | AST, SYS | The assistant and the background worker |

Admins and super admins can also do everything in section 5 except OFF-09. Super admins can do everything in section 6. A rights officer who is linked to a provider can also do everything in section 4.

## 1. Visitor

**VIS-01. Browse support services.** As a visitor, I want to search the directory of support services, so that I know what help exists before I sign up.
- Only verified, active providers appear.
- Routes: `GET /categories`, `GET /providers`, `GET /providers/:id`

**VIS-02. Create a student account.** As a student without an account, I want to register, so that I can ask for help.
- Registering always creates a student account, never a staff one.
- Routes: `POST /auth/register`

**VIS-03. Accept a staff invite.** As an invited staff member, I want to set my name and password from the emailed link, so that I can start work without someone else choosing my password.
- The link works once and expires after 72 hours.
- A used, revoked or unknown link is refused, and an expired one says that it has expired.
- Routes: `POST /invites/accept`

## 2. Any signed-in person

**ANY-01. Sign in and out.** As a user, I want to sign in, stay signed in and sign out, so that my information is only open to me.
- Repeated attempts are slowed down.
- A disabled account can't sign in.
- Routes: `POST /auth/sign-in`, `POST /auth/refresh`, `POST /auth/sign-out`

**ANY-02. See my account.** As a user, I want to see my account details and roles, so that I know which account I'm using.
- Routes: `GET /auth/me`

**ANY-03. Protect a staff account with a second step.** As a staff member, I want sign-in to need a code from my phone, so that a stolen password isn't enough to read cases.
- In production, rights officers, admins and super admins must set this up before they can do anything else. For provider staff it is optional.
- Turning it on gives recovery codes for a lost phone and signs out every device.
- Routes: `GET /auth/mfa`, `POST /auth/mfa/enroll`, `POST /auth/mfa/confirm`, `POST /auth/mfa/replace`, `POST /auth/mfa/recovery-codes`, `POST /auth/mfa/disable`

**ANY-04. Reset a forgotten password.** As a user who forgot my password, I want an emailed link to choose a new one, so that I'm not locked out.
- The answer is the same whether or not the address has an account.
- The link works once, for one hour. Using it signs out every device.
- Routes: `POST /auth/password/forgot`, `POST /auth/password/reset`

**ANY-05. Change my password.** As a user, I want to change my password, so that I can react if someone may know it.
- The current password is required.
- Every device is signed out, and I get an email about it.
- Routes: `POST /auth/password/change`

**ANY-06. Read my notifications.** As a user, I want to be told when something needs me, so that I don't have to keep checking.
- New ones appear live while the app is open.
- A notification gives the case reference and never says what the case is about.
- I only see my own.
- Routes: `GET /notifications`, `GET /notifications/unread-count`, `GET /notifications/stream`, `POST /notifications/:id/read`, `POST /notifications/read-all`

**ANY-07. Choose how I'm contacted.** As a user, I want to choose my channels, language and quiet hours, so that messages reach me safely and at a good time.
- Channels are in-app (always on), email, SMS and WhatsApp. Languages are English and French.
- Email and SMS wait until quiet hours end, except for critical alerts.
- Routes: `GET /notifications/preferences`, `PUT /notifications/preferences`

## 3. Student

### Talking to the assistant

**STU-01. Ask a question.** As a student, I want to ask about rules or procedures in my own words, so that I get an answer at any hour.
- Answers come only from documents the institution has published, with the source shown.
- If the documents don't cover it, the assistant says so.
- Follow-up questions work without repeating myself.
- Routes: `POST /conversations`, `GET /conversations`, `GET /conversations/:id/messages`, `POST /conversations/:id/messages`

**STU-02. Get help by describing a problem.** As a student, I want the assistant to turn my description into a request, so that I don't need to know which office handles it.
- I see the summary and the suggested service first. Nothing is filed until I agree.
- For sensitive problems, a staff member also approves the summary before the service sees it.
- Routes: `POST /conversations/:id/consent`

**STU-03. Reach a person in a crisis.** As a student in danger, I want the assistant to recognise it and bring in a person, so that I'm not left talking to a machine.
- The assistant stops its normal steps, shows crisis guidance and alerts rights officers.

**STU-04. Use WhatsApp.** As a student, I want to link my WhatsApp number, so that I can get help without opening the app.
- I link by sending a 6-digit code that expires after 10 minutes and works once.
- I can unlink at any time.
- Routes: `POST /me/whatsapp/link-code`, `GET /me/whatsapp`, `DELETE /me/whatsapp`

### My requests

**STU-05. File a request myself.** As a student, I want to file a request without the assistant, so that I stay in control of the wording.
- I choose a category and describe the problem. I can also pick a provider.
- I get a reference such as `SIA-2026-000123`.
- Routes: `POST /requests`

**STU-06. Track my requests.** As a student, I want to see the status and history of my requests, so that I know what is happening.
- Another student's request is "not found".
- Routes: `GET /requests`, `GET /requests/:ref`

**STU-07. Add evidence.** As a student, I want to attach files to my request, so that the service can see proof.
- Up to 10 files of 10 MB each: PDF, Word (.docx) or photos.
- A file whose content doesn't match its type is refused.
- I can download or remove my files.
- Routes: `POST /requests/:ref/attachments/upload-url`, `POST /requests/:ref/attachments/:id/confirm`, `GET /requests/:ref/attachments`, `GET /requests/:ref/attachments/:id/download-url`, `DELETE /requests/:ref/attachments/:id`

**STU-08. Decide what is shared, and with whom.** As a student, I want to approve each referral, so that no service sees my case without my permission.
- The provider sees nothing until I agree.
- Sharing the summary, my contact details and my documents are separate choices.
- A different provider always needs a new decision.
- Routes: `POST /requests/:ref/referrals/:referralId/consent`, `POST /requests/:ref/referrals/:referralId/decline-consent`

**STU-09. Take my permission back.** As a student, I want to withdraw consent, so that a provider stops having access to my case.
- The provider loses access at once and the referral ends. My request stays open.
- Routes: `POST /requests/:ref/consents/:consentId/revoke`

**STU-10. Talk to the provider.** As a student, I want to exchange messages with the service handling my case, so that I can answer questions in one place.
- Answering a question puts the referral back in the provider's queue.
- Routes: `GET /requests/:ref/referrals/:referralId/messages`, `POST /requests/:ref/referrals/:referralId/messages`

**STU-11. Withdraw or close a request.** As a student, I want to end my request, so that nobody keeps working on something I no longer need.
- I can withdraw while the case is open. I can close it once it's marked resolved.
- Routes: `POST /requests/:ref/withdraw`, `POST /requests/:ref/close`

## 4. Provider staff

**PRO-01. See cases referred to us.** As provider staff, I want a list of referrals to my organisation, so that I know who is waiting.
- Only referrals the student agreed to appear. Another provider's are "not found".
- Name and email appear only if the student shared them.
- Routes: `GET /portal/referrals`, `GET /portal/referrals/:id`

**PRO-02. Accept or decline.** As provider staff, I want to accept or decline a referral, so that the student knows where they stand.
- Declining needs a reason. The student is notified either way.
- Routes: `POST /portal/referrals/:id/accept`, `POST /portal/referrals/:id/decline`

**PRO-03. Ask for more information.** As provider staff, I want to ask the student a question, so that I can decide with the full picture.
- Routes: `POST /portal/referrals/:id/request-info`

**PRO-04. Pass a case to a better service.** As provider staff, I want to redirect a case to another provider, so that the student gets the right help.
- A reason is required. The new provider sees nothing until the student agrees again.
- Routes: `POST /portal/referrals/:id/redirect`

**PRO-05. Message the student.** As provider staff, I want to message the student within the case, so that the conversation stays private and on record.
- Routes: `GET /portal/referrals/:id/messages`, `POST /portal/referrals/:id/messages`

**PRO-06. Keep private case notes.** As provider staff, I want to write notes on a case, so that my colleagues can continue my work.
- My organisation and rights officers can read them. Students and admins can't.
- Routes: `GET /portal/requests/:ref/notes`, `POST /portal/requests/:ref/notes`

**PRO-07. View the student's documents.** As provider staff, I want to open the files on a case, so that I can check the evidence.
- Only if the student agreed to share documents.
- Routes: `GET /portal/requests/:ref/attachments`, `GET /portal/requests/:ref/attachments/:id/download-url`

**PRO-08. Mark a case resolved or reopen it.** As provider staff, I want to update the status of a case, so that the student and officers see real progress.
- Routes: `PATCH /portal/requests/:ref/status`

**PRO-09. See upcoming follow-ups.** As provider staff, I want to see the follow-ups planned on a case, so that I act before a reminder is needed.
- Routes: `GET /portal/requests/:ref/follow-ups`

**PRO-10. Keep our listing up to date.** As provider staff, I want to edit our description, locations, contact details and services, so that students find correct information.
- We can say whether we are accepting referrals. Only an admin can change our name, type or categories.
- Routes: `GET /portal/provider`, `PATCH /portal/provider`, `POST /portal/provider/services`, `PATCH /portal/provider/services/:serviceId`, `DELETE /portal/provider/services/:serviceId`

## 5. Rights officer

**OFF-01. Work the triage queue.** As a rights officer, I want to see requests filtered by status, category and urgency, so that the most serious ones come first.
- Routes: `GET /triage/requests`, `GET /triage/requests/:ref`

**OFF-02. Triage a request.** As a rights officer, I want to correct the category and urgency, so that the case goes to the right place.
- Every change is kept in the case history.
- Routes: `POST /triage/requests/:ref/triage`

**OFF-03. Propose a provider.** As a rights officer, I want to refer a request to a provider, so that the student gets specialist help.
- The student must agree before the provider sees it. A case has one active referral at a time.
- Routes: `POST /triage/requests/:ref/referrals`

**OFF-04. Declare an emergency.** As a rights officer, I want to escalate a case, so that every officer knows it can't wait.
- Urgency becomes critical, and every active rights officer is alerted even during quiet hours.
- Routes: `POST /triage/requests/:ref/escalate`

**OFF-05. Check what the assistant wrote.** As a rights officer, I want to approve or reject the assistant's summary of a sensitive case, so that a machine never sends one out alone.
- I can correct the summary while approving. Rejecting cancels the referral.
- Routes: `GET /triage/assistant-approvals`, `POST /triage/requests/:ref/assistant-approval`

**OFF-06. View evidence.** As a rights officer, I want to open the files on a request, so that I can judge it properly.
- Routes: `GET /triage/requests/:ref/attachments`, `GET /triage/requests/:ref/attachments/:id/download-url`

**OFF-07. Plan a check-in.** As a rights officer, I want to schedule or cancel a follow-up with the student or provider, so that no case is forgotten.
- Up to 90 days ahead, with an optional note.
- Routes: `GET /triage/requests/:ref/follow-ups`, `POST /triage/requests/:ref/follow-ups`, `DELETE /triage/requests/:ref/follow-ups/:id`

**OFF-08. Close a case.** As a rights officer, I want to close a case with a reason, so that the queue shows only real work.
- Routes: `POST /triage/requests/:ref/close`

**OFF-09. Read case notes.** As a rights officer, I want to read every provider's notes on a case, so that I can see how the student was treated.
- Rights officers only. Admins and super admins are refused.
- Routes: `GET /triage/requests/:ref/notes`

**OFF-10. See trends.** As a rights officer, I want reports on volume, response times, outcomes and provider load, so that I can spot problems early.
- Reports contain numbers only. Counts under 3 are hidden so nobody can be recognised.
- I can export them as CSV.
- Routes: `GET /admin/insights/overview`, `GET /admin/insights/requests-by-category`, `GET /admin/insights/response-times`, `GET /admin/insights/referral-outcomes`, `GET /admin/insights/providers/load`, `GET /admin/insights/export.csv`

## 6. Admin

**ADM-01. Invite staff.** As an admin, I want to invite provider staff and rights officers by email, so that they choose their own password.
- I can list, resend and revoke invites. Resending makes the old link stop working.
- Routes: `POST /admin/invites`, `GET /admin/invites`, `DELETE /admin/invites/:id`, `POST /admin/invites/:id/resend`

**ADM-02. Manage accounts.** As an admin, I want to create, find, change and disable accounts, so that only the right people have access.
- I can't change my own account here, or any admin's.
- Provider staff must be linked to an existing provider.
- Routes: `POST /admin/users`, `GET /admin/users`, `GET /admin/users/:id`, `PATCH /admin/users/:id`

**ADM-03. Help someone who lost their phone.** As an admin, I want to remove a staff member's second step, so that they can sign in and set it up again.
- Routes: `DELETE /admin/users/:id/mfa`

**ADM-04. Manage categories.** As an admin, I want to manage the kinds of help offered and how sensitive each one is, so that cases are treated with the right care.
- Routes: `GET /admin/categories`, `POST /admin/categories`, `PATCH /admin/categories/:slug`

**ADM-05. Verify providers.** As an admin, I want to add, check and approve or reject providers, so that students are only sent to genuine services.
- A new provider is hidden until verified.
- Removing one archives it, so old cases still show who handled them.
- Routes: `POST /admin/providers`, `GET /admin/providers`, `GET /admin/providers/:id`, `PATCH /admin/providers/:id`, `DELETE /admin/providers/:id`, `POST /admin/providers/:id/verify`, `POST /admin/providers/:id/reject`

**ADM-06. Manage a provider's services.** As an admin, I want to edit the services a provider lists, so that I can correct them on its behalf.
- Routes: `POST /admin/providers/:id/services`, `PATCH /admin/providers/:id/services/:serviceId`, `DELETE /admin/providers/:id/services/:serviceId`

**ADM-07. Add official documents.** As an admin, I want to upload rules and guides, so that the assistant answers from our own material.
- PDF, Word (.docx), text or Markdown, up to 20 MB.
- I can replace a file with a new version, process it again, or delete it.
- Routes: `POST /admin/knowledge/upload-url`, `POST /admin/knowledge/:id/confirm`, `POST /admin/knowledge/:id/upload-url`, `GET /admin/knowledge`, `GET /admin/knowledge/:id`, `PATCH /admin/knowledge/:id`, `POST /admin/knowledge/:id/reingest`, `DELETE /admin/knowledge/:id`

**ADM-08. Control what the assistant may use.** As an admin, I want to publish or unpublish a document, so that students never get answers from drafts or old rules.
- Routes: `POST /admin/knowledge/:id/publish`, `POST /admin/knowledge/:id/unpublish`

**ADM-09. Test the answers.** As an admin, I want to try searches and questions myself, so that I can check the answers students would get.
- Routes: `POST /admin/knowledge/search`, `POST /admin/knowledge/answer`

**ADM-10. Run the WhatsApp number.** As an admin, I want to connect, check and disconnect SIA's WhatsApp number, so that students can reach us there.
- I connect it by scanning a QR code. All admins are alerted if the connection drops.
- Routes: `GET /admin/whatsapp/status`, `POST /admin/whatsapp/connect`, `GET /admin/whatsapp/qr`, `POST /admin/whatsapp/logout`

## 7. Super admin

**SUP-01. Manage admins.** As a super admin, I want to be the only one who can create or change admins, so that nobody can promote themselves.
- Uses the routes in ADM-01 to ADM-03.
- The first super admin, and a lost phone for the last one, are handled by a command on the server.

**SUP-02. Read the audit trail.** As a super admin, I want to see who viewed or changed what, so that misuse can be found and proved.
- I can filter by person, action, case, result and date.
- Entries never contain case content, and the system has no way to edit or delete them.
- Routes: `GET /admin/audit-logs`

**SUP-03. See exact small numbers.** As a super admin, I want the reports without hidden counts, so that I can check the figures.

**SUP-04. Switch the assistant's AI model.** As a super admin, I want to see and switch the AI model that answers students without restarting SIA, so that I can try a local model or go back to the usual one at once.
- The switch reaches every part of SIA within seconds, and is recorded in the audit trail.
- A model that isn't ready is refused, with the reason. Production only allows Gemini.
- The model used for document search can only be changed in the server's settings.
- On the branch `feature/local-models`, not merged yet.
- Routes: `GET /admin/ai-model`, `PUT /admin/ai-model`, `DELETE /admin/ai-model`

## 8. Automatic actors

These describe behaviour nobody has to ask for. "So that" names who benefits.

### The assistant

**AST-01. Protect personal details.** The assistant removes emails, phone numbers, student numbers and recognisable names before the AI model sees a message, so that students' identities stay private.

**AST-02. Check safety first.** The assistant checks every message for danger before anything else, so that a student in crisis reaches a person. It files one emergency per conversation.

**AST-03. Never act alone.** The assistant files nothing without the student's agreement, and sends no sensitive case to a provider without staff approval, so that people stay in charge.

**AST-04. Check back.** After filing a request, the assistant schedules a check-in with the student 3 days later, so that they aren't left waiting in silence.

### The background worker

**SYS-01. Remind whoever is holding a case up.** The worker sends reminders, so that cases keep moving. It checks first that the reminder is still needed.

| Situation | Who is reminded | After |
|---|---|---|
| Consent not given | Student | 48 hours |
| Referral unanswered | Provider staff | 24 hours |
| Referral still unanswered | Rights officers and admins | 48 hours |
| Question unanswered | Student | 72 hours |
| Case in progress with no change | Provider staff | 7 days |
| Case resolved | Student (check-in) | 7 days |

**SYS-02. Deliver messages reliably.** The worker retries failed emails, SMS and WhatsApp messages, so that a brief outage loses nothing. It gives up after 5 attempts.

**SYS-03. Handle WhatsApp messages.** The worker answers each message once and limits how many it sends, so that students get a reply and the number isn't blocked for spam. The WhatsApp gateway's messages are accepted only with a valid signature. Routes: `POST /webhooks/whatsapp`

**SYS-04. Watch the WhatsApp connection.** The worker checks it every minute, so that admins learn about a dropped connection before students do.

**SYS-05. Clear unfinished uploads.** The worker deletes files that were started but never confirmed within 24 hours, so that private files don't linger.

**SYS-06. Process documents.** The worker splits and indexes uploaded documents, so that the assistant can search them. If it is interrupted, it tries again up to 3 times and then marks the document as failed.

**SYS-07. Report its own health.** The API says whether it is running and ready, so that hosting can restart it when it isn't. Routes: `GET /health`, `GET /ready` (no `/api/v1` prefix)

## 9. Not built

### Gaps found while writing this

**GAP-01. Know when a new request arrives.** As a rights officer, I want to be notified of new requests, so that they don't wait until I next open the queue. Today only emergencies and overdue referrals trigger an alert.

**GAP-02. Know when an approval is waiting.** As a rights officer, I want to be notified when the assistant needs an approval, so that sensitive cases aren't the slowest ones. Today they wait silently in a list.

**GAP-03. Know when a student withdraws.** As provider staff, I want to be told when a student withdraws the case or their consent, so that I stop working on it. Today they lose access to the case details without being told why.

### Planned

**PLAN-01. Use SIA in a browser.** As any user, I want screens for all of the above, so that I don't need the API.

**PLAN-02. Sign in without a password.** As a student, I want to sign in from an emailed link, so that I have one less password to remember.

**PLAN-03. Get or delete my data.** As a student, I want to download or delete my personal data, so that I control it.

**PLAN-04. Remove old data on schedule.** As an admin, I want old cases deleted after an agreed period, so that we don't keep sensitive data for longer than needed. The institution must choose the periods.

**PLAN-05. Scan uploads for viruses.** As provider staff, I want files scanned, so that opening evidence is safe.

**PLAN-06. Read scanned documents.** As an admin, I want scanned PDFs to be readable, so that older paper rules can be used.

**PLAN-07. Use the official WhatsApp service.** As an admin, I want to move to WhatsApp's official business service, so that the number is more dependable.
