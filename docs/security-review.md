# Setu Security Review for Internal Rollout

Prepared for Security Review | 2 October 2026

Setu is a small internal operations application used across teams for inventory requests, program scheduling, approvals, comments, and reference data. This document summarizes the current security controls and the intentional design choices relevant to rollout approval.

**Review conclusion.** No known Critical or High severity issue remains in the reviewed authentication, authorization, image upload, comment, inventory, or scheduling paths. The application is suitable for a limited internal rollout.

> Automated scanners and reviewers without background on the app may flag items that are deliberate. Section 4 lists those items and explains why each is not a security risk in this context. If you change one of those areas, update this document in the same change.

## 1 Application Overview

| Area            | Implementation                                                |
| --------------- | ------------------------------------------------------------- |
| Frontend        | React application hosted on Vercel                            |
| Authentication  | Google OAuth through Supabase Auth                            |
| Application API | Authenticated Supabase Edge Functions                         |
| Database        | Supabase PostgreSQL with Row Level Security                   |
| File storage    | Supabase Storage with server-authorized uploads               |
| Deployment      | GitHub Actions to the single Supabase project                 |
| Expected scale  | Up to 500 internal users and approximately 5 concurrent users |

## 2 Authentication and Authorization

All business operations require a valid Supabase access token. The backend validates the token with Supabase Auth before processing the requested operation and checks whether the email domain is currently permitted. That email is the one Google verified for the person (read from their Google identity), never the account's own `email` field, which a signed-in user can ask Supabase to change; a caller with no verified Google sign-in is refused.

Authorization is enforced on the backend and in PostgreSQL. Frontend visibility is not used as a security boundary.

| Role     | Authorized access                                                            |
| -------- | ---------------------------------------------------------------------------- |
| Admin    | User roles, domain allowlist, configuration, approvals, and operational data |
| Approver | Request review and approval without admin configuration access               |
| Viewer   | Read-only access to every request, its comments and the roster               |
| User     | Requests owned by, shared with or led by the user; no roster                 |

## 3 Controls in Place

### Identity and data access

- Users cannot change their own role or email through the application or direct Data API access. Their own name, phone and WhatsApp edits keep the application's length limits on both paths.
- Only Admins can manage the allowed email-domain list, the list of addresses copied on comment emails, and user roles.
- Participants added to a request can have any valid email address; see "Participants outside the organisation" below. Every comment and status change is emailed to a request's participants from the organisation's sender.
- The CC list (`email_cc_addresses`) is readable and writable only by Admins through Row Level Security and the API, holds at most 20 valid addresses, and is read by the email dispatcher with the service role. Anyone on it receives every comment and status email, including the request text, so only Admins decide who is added.
- The email sender name (`home_content.email_sender_name`) is changed only by Admins through the API, which strips control characters and address delimiters and caps it at 60 characters; the database enforces the length. The dispatcher also encodes it as a header value.
- Request data is restricted by ownership, participation (including being the request's lead), and operational role.
- Comments are limited to people who can read the request (owners, participants, the request's lead, Admins and Approvers) other than Viewers, and authorship must match the authenticated user.
- A member can post at most 10 comments a minute and 100 a day (`limit_comment_rate`, a trigger on `comments`, 20261205010000), so the API and the Data API are held to the same limit. Every comment queues emails through the organisation's one Gmail sender, so unlimited commenting could delay everyone's notifications and use up its daily quota. Comments are counted in `comment_rate_log` (service role only), not in `comments`, so deleting a draft request does not reset the count. Status and edit events and comments put back by a trash restore are not counted. When Gmail reports that its quota is used up (HTTP 429, or 403 with a rate-limit reason), the email dispatcher stops the batch and puts the emails back for 30 minutes without using up their attempts.
- A request's id is never chosen by a client (20261205000000), and neither is a comment's, whether it arrives through the API or straight through the Data API (`comments_generate_member_id`, 20261205090000): that keeps a member from reusing the id of someone else's request, or of a trashed request's comment, which would otherwise block its restore.
- Editing a request checks that the caller may edit it before anything about the request, its requester, its items or the catalogue is read or reflected in an error. A caller who is not an approver cannot name a different requester, and gets the same answer for an address that has an account and one that has none. A return condition on an item is recorded by an approver on an issued or closed request; whatever anyone else sends is ignored and the stored value is kept, so the "set the return status first" step cannot be satisfied in advance.
- Saving a request's participants checks again, under the request's row lock, that the caller is an approver, the requester, the lead or a participant (never a viewer), so someone removed from a request cannot put themselves back with a save that was already under way.
- A member who is not an Admin can delete at most 30 requests a day (the check is in `trash_request`, 20261205060000, counting the trash itself), so the Trash page's list of the 500 newest entries cannot be buried by one member.
- The request lists' search uses at most 10 distinct words of 100 characters from the first 1000 characters of the text (20261205070000), so a query cannot make one call do unbounded work.
- Comment and status emails name their author by the verified Google email as well as by their profile name, which the member chooses freely and which could otherwise pass for a colleague's. Overdue-return reminders are signed with the sender name an Admin sets in Other settings; they are not comments, and no comment can be written without an author.
- Archiving a user (Users page, Admins only) bans their identity in Supabase Auth so they cannot sign in, and the edge function refuses every call from a profile with `archived_at` set, which also turns away a session that was open when they were archived. Row Level Security turns them away too: `current_role()` returns nothing for an archived profile (20261205030000), so `is_admin()`, `is_approver()` and every rule built on them stop working at once, the request visibility rules and the own-profile edit rule check `archived_at` themselves, and a session they still hold can neither read their requests nor write through the Data API (the CC list, the sign-in domain allowlist, comments). Users cannot set or clear `archived_at` on their own profile: the profile protection trigger rejects it, like role and email. An Admin cannot archive their own account.
- The trash bin (`public.trash`) has Row Level Security on and no policies or grants for `anon` or `authenticated`; only the edge function's service role reads and writes it, and its list and restore operations require an Admin. The trash and restore SQL functions are executable by the service role only.
- The database generates every request and comment id; a client never chooses one (20261205000000). The browser's id for a create is only an idempotency key in its own column, unique per requester (per author for a comment), so a replay can only find the caller's own earlier row. That keeps one user from taking another's request id, which a comment names on its own (an inventory request created under a program's id would have received that program's comments), or from squatting a trashed request's id and blocking its restore. `addComment` still refuses an id held by both kinds of request, which only rows from before that change can be.
- Sign-in is Google only. The Before User Created hook that applies the domain allowlist (`restrict_user_by_email_domain`) also refuses to create an account through any other provider (email and password, phone, and so on), so a provider left switched on in Supabase cannot be used to register under an address the person does not own, and the profile's email, which request parties are matched on, always comes from Google. Members an Admin adds and users restored from the trash are created through the admin API, which does not run the hook. Still switch the other providers off in the dashboard (see docs/getting-started.md); the hook and the identity check are the second layer.

### Image upload controls

- Each signed upload is tied to an existing inventory request or inventory type.
- Adding or replacing a request image requires Admin or Approver access (`canEditRequestImage`); the API refuses it from anyone else, on upload, create and update. Requesters and participants only see it.
- Inventory type images require Admin access.
- Storage enforces a 50 KB limit and permits only AVIF, JPEG, PNG, and WebP.
- Users cannot replace or delete images belonging to another user.
- A member can start at most 30 uploads an hour and 200 a day (`reserve_image_upload`, 20261205020000), counted in `image_upload_log` (service role only), so one account cannot fill the shared storage quota.
- Photos nothing uses are removed. A photo is in use while an inventory type or request holds its path, or while the trash holds a deleted one that a restore would bring back; any other photo older than 3 days is listed by `list_orphan_images`, and each upload removes up to 20 of them through the Storage API. There is no scheduled job: photos only become unused through uploads (a replaced photo, a form never saved), so cleaning up on upload keeps pace.

### Workflow integrity

- Request transitions execute through service-role-only PostgreSQL functions, which apply the role rules themselves, Viewers included, rather than relying on the API alone.
- Request, inventory, and scheduling rows are locked before state and availability checks.
- Concurrent issuance cannot commit more inventory than is available.
- Concurrent approvals cannot commit conflicting use of the same place, and neither can concurrent edits: saving a program request re-checks place availability under the same place lock.
- Creating or editing a request writes the request and its items, sessions and participants in one transaction (`save_inventory_request_tx`, `save_program_request_tx`), so a failure leaves no half-saved request. Requests can be created only this way: the Data API gives signed-in users no insert access to the request tables. An edit is refused if the request changed status after the caller's permission was checked. An edit never carries a status: any `status` sent by a client is ignored, because the status only changes through workflow actions.
- The request list functions (`list_*_requests_page`) are `SECURITY DEFINER` so they can match on a requester's name; each row is still limited to requests the caller may view (`can_view_*_request`), and a page holds at most 100 requests whatever size the caller asks for.
- Status changes and their activity rows commit in one transaction and roll back together on failure.
- Activity rows come in three kinds (`comment`, `status`, `edit`). Row Level Security lets the Data API insert plain comments only (`kind = 'comment'`, no structured data), so a user cannot forge a status or edit entry; only the service-only SQL functions write those. A comment's time is set by the database when a signed-in user posts it, not by the client. Edit entries store just the changed fields, capped in size, and are recorded only after a request leaves draft.

## 4 Intentional Design Decisions

The following choices are part of the approved operating model for the initial internal rollout. They are documented here because automated review tools may identify them without the application context.

### Public delivery of operational images

The bucket contains only non-sensitive inventory and operational images. Upload, replacement, association, and deletion remain authenticated and authorized. Storage enforces file type and size. Personal, confidential, or regulated images are outside the intended use. If that use changes, the bucket will move to private delivery. Comment emails for inventory requests show small item photos by linking to those same public URLs (`<img>` tags; nothing is attached or embedded), so the recipient's mail client fetches the photo from Supabase Storage. The URLs expose nothing the public bucket does not already expose, and a missing or blocked photo leaves the item name and quantity in place.

### Shared approved-program calendar

Organization-wide visibility of approved programs is required for cross-team scheduling. Access still requires authentication. Draft and rejected requests are not included, comments are not returned in the calendar, and detailed request actions remain subject to request-level authorization.

### Domain allowlist and existing sessions

Allowlist changes take effect at the application API boundary. Existing Supabase sessions are not globally revoked solely by a domain configuration change. Row Level Security continues to limit data access, and an Admin can delete an individual authentication identity when immediate revocation is required.

### Empty domain allowlist

When no domain is listed, the allowlist places no restriction of its own. That state does not open the app to the public: sign-in uses a Google OAuth client whose consent screen is set to Internal, so Google itself accepts only accounts of the organisation's Google Workspace. The allowlist is a second, application-level restriction on top of that, and an Admin can use it to narrow access to specific domains. The empty state exists so a new installation can be set up without locking the first Admin out.

### Members added before they have an organisation email

Most users self-register on their first Google sign-in. An Admin can also add a member who has no organisation email yet (Users page, "Add member") so they can be rostered, because rosters and requests point at profiles, which point at authentication identities. The identity is created already banned in Supabase Auth (`ban_duration`) and its profile is flagged `sign_in_blocked`, so the member cannot sign in with any Google account, whatever the domain allowlist says (including when the allowlist is empty and access is open). It exists only to be referenced.

An Admin can later set the member's work email, which is the only case where an email is changed through the app: it is refused for anyone who is not `sign_in_blocked`, and Admins cannot change the email of a member who has signed in. When the new address passes the domain allowlist, the ban is lifted and the flag cleared, so the member's first Google sign-in links to the same identity and keeps their roster shifts, requests and role. If it does not pass the allowlist, the member stays banned. Users cannot set `sign_in_blocked` themselves: the profile protection trigger rejects direct changes to it, like role and email. Deleting a member without history (shifts, requests, comments) removes the identity, as for any user.

### Participants outside the organisation

A request's participants (the people copied on its emails) are not limited to the allowed email domains. People who have no organisation address yet, such as new members, are added by an Admin or the requester and receive the request's emails like any other participant. The domain allowlist still decides who can sign in; it does not decide who can be emailed. The Admin-managed CC list (`email_cc_addresses`) has never been limited to those domains either.

Consequences accepted with this decision:

- Any non-viewer can have the organisation's sender email an outside address, with request text, by listing it as a participant and commenting. This is bounded by 50 participants per request, by the comment limit (10 a minute, 100 a day per member) and by the dispatcher's pause on Gmail quota errors; an Admin can find who did it from the request's participants and comments.
- A participant's address gives no access by itself: a person becomes a party of the request only when they sign in with a Google account whose verified email matches, and only the organisation's accounts can sign in. Removing a domain from the allowlist therefore stops a person's access, and the emails they were already listed for are not stopped; remove them from the request's participants instead.

### A request's lead and email-listed participants are parties

A request carries a lead email (filled from the department) and optional participants, some of whom are added by email before they have an account. A signed-in user whose profile email matches the request's lead email, or a participant's email, is a party of that request, with the requester's rights: read it (drafts included), comment, edit it while it is a draft, submit, revise a rejected request, delete it where the requester could, and manage participants. Approving, rejecting, issuing and the other approver actions stay with Admins and Approvers.

The match is on the profile email, which comes from Google sign-in and which users cannot change (an Admin can set the email only of a member who cannot sign in yet). One rule is applied in four places: `isPartyOfRequest` in the API (`requests.ts`, also used for comments), the read rules `can_view_inventory_request` and `can_view_program_request`, the comment insert policy (which asks the read rule), and the workflow action functions `perform_*_request_action_tx` (20261201020000). The browser follows the same rule only to decide which buttons to show. `build-tools/request-policy-db-check.mjs` checks the policy against the SQL, and `build-tools/lead-and-cc-view-db-check.mjs` covers reading and commenting.

Accepted consequences:

- The lead email is filled in from the department, so a department's lead can see, edit and delete every draft of that department, and revise its rejected requests.
- The lead email is a free-text field a requester can edit while the request is a draft, so a requester can make anyone a party of their own request by typing their address, as they already could by adding them as a participant.
- Matching is by email, not by account: a participant listed by email gains access when someone signs in with that address, which is the intent, since only the organisation's Google accounts can sign in.

### Viewer role reads every request

The Viewer role exists for oversight: it can read every program and inventory request, with its comments and participant email addresses, so that people outside the approval chain can follow the work. It cannot create, edit, transition, delete, comment on or upload for any request. The restriction is enforced in the API, in Row Level Security (including direct Data API writes) and in the workflow functions, and Admins decide who holds the role.

### Email dispatcher reachable without a user token

The `email-dispatcher` Edge Function is deployed with JWT verification off (`verify_jwt = false`), because `pg_cron` calls it on a schedule, not a signed-in user. Every call must carry a shared secret (`x-dispatch-secret`), compared in constant time; the database reads its copy from Vault, and the function from its own secrets. A call without the secret gets a 401 and sends nothing, and a call made before the function is configured only learns that it is not configured. The function sends only what is already queued in the outbox, so a caller cannot choose recipients or content. Overdue-return reminders are queued there by a service-only scheduled function as emails; they are not posted as comments.

The same endpoint, with the same secret, runs the nightly idle-instance check (`{"job": "idle-instances"}`, 20261231000000). Its recipients come from the function's secrets and from Google's audit log, never from the caller.

### Google Cloud key with read-only access

`GCP_SERVICE_ACCOUNT_KEY` is a long-lived service account key held only in the Edge Function secrets. The account needs only the Compute, Monitoring and Logs Viewer roles, and Setu requests read-only scopes, so Setu cannot start, stop or change anything. Only Admins can read the result (`getCloudInstances`): instance names, addresses, load and the email of whoever started each one. Nothing is stored in the database.

The nightly email also goes to whoever started an idle instance, as named in the project's audit log, so it can reach an address outside the allowed domains if such an account has rights in that Google Cloud project.

### Database error text in API responses

When a database or constraint error occurs, the API returns its message to the signed-in caller in the 400 response (and logs it on the server). The messages carry no secrets, keys or personal data from other users; they name constraints or tables and tell the user what to correct, such as a duplicate name or an item that is still in use. Callers are authenticated, allowed-domain users, and unauthenticated callers receive only a generic 401.

### Inventory catalogue readable by every signed-in user

The Inventory pages (item types and labels) are shown to Admins, Approvers and Viewers only. The catalogue itself (names, brands, models, locations and stock levels of item types) stays readable by every signed-in user through the API and Row Level Security, because anyone requesting items must be able to choose from it. Hiding the pages is a presentation choice; the data is operational reference data, not personal or confidential. Creating, changing and deleting item types and labels remains Admin-only.

### Archive first, delete only what was never used

Inventory types, inventory labels, users, departments, program types, program languages and session types that are no longer in use are archived, not deleted: they leave the pickers but stay on every request, comment, user and roster shift that mentions them, and an Admin can unarchive them at any time. The API refuses to newly choose an archived department, type, language or label for a request or user, but keeps one a record already has. Only records nothing has used can be deleted: an inventory type or label on any request, a department that a user or request has, a program type, language or session type used by a program, or a user with requests, comments or shifts, is refused with a message to archive it instead. The database enforces this for everything but users, which the API checks. Deleting a department used to clear it from every user and request; its foreign keys now refuse that. The built-in "Other" program type can be neither archived nor deleted.

An archived user keeps receiving the emails of requests they are a participant of. Every API call from them is refused at once, and so is every Data API read or write that depends on their role or on a request they take part in (see Authorization); only the catalogue reads that need nothing but a signed-in user, such as inventory types and departments, still work until their access token expires (at most an hour). Deleting the user removes the identity outright when that matters, but only for someone without history.

### Deleted records are kept in the trash for 30 days

Deleting an inventory type, an inventory label, a user, a department or a request copies the record and the rows that belong to it (a request's items, sessions, participants and activity; a type's labels; a user's profile and request participations) into `public.trash` as a JSON snapshot, then deletes it as before. Live screens, lists, emails and the SQL functions never read the trash. An Admin can restore an entry from the Trash page (in the menu, Admins only) within 30 days; a daily job (`purge_trash`) then removes it for good. This is a recovery aid, not an audit log: restoring removes the entry.

Two consequences are intentional. First, deleted personal data (a user's name, phone and email, a request's text and comments) stays in the database, readable only by the service role, for up to 30 days after deletion. Second, deleting a user still removes their authentication identity at once, so it remains the way to revoke access immediately; restoring recreates the identity with the same id (banned again if the member was `sign_in_blocked` or archived), and setting the work email of an archived member keeps the ban until they are unarchived and their profile and role, and their next Google sign-in links to it. A user who signs in again, or is added again, before being restored gets a new account, and the old entry can then no longer be restored. Restored activity is not emailed a second time.

### Hidden and reordered views are presentation only

An Admin can hide the Program requests, Inventory requests, Calendar, Roster, Inventory equipment, Inventory units and Blocks views from the menu and home screen (Other settings, stored in `home_content.hidden_views`) and choose their order in the menu and board switches (`home_content.view_order`). This is a display preference, not access control: the API never reads it, a hidden view's pages still open from a link, and access stays governed by authentication, Row Level Security and the request policy. Only Admins can change it, and the other pages for Admins and Approvers (Users, Departments, Other settings) cannot be hidden, so the setting cannot lock an Admin out of Other settings.

## 5 Secrets and Deployment Controls

- The browser receives only the Supabase publishable key, which does not bypass authentication or Row Level Security.
- Service-role credentials, database passwords, OAuth secrets, and deployment credentials are stored in provider or CI/CD secret storage.
- Development and production share one Supabase project (the free plan allows two, and this is a small internal app), so local development reads and writes live data. The API's CORS policy accepts `SETU_APP_ORIGIN` plus the optional `SETU_EXTRA_ORIGINS` (for example `http://localhost:47193`); CORS is not an authorization boundary, so every request still needs a valid token and passes the same checks. Migrations are tested against an isolated PostgreSQL (PGlite) in `npm test` before merging, and a nightly encrypted backup is described in `docs/database-backups.md`.
- Each production change has a recorded Git commit, CI run, migration run, and deployment result.
- The Progressive Web App caches only same-origin static assets; API responses and operational images remain network-first.
- Production is served through HTTPS with HSTS enabled.
- Every response carries a Content-Security-Policy that allows scripts only from the app's own origin (plus one hashed inline theme script), blocks plugins and framing, and limits network and image connections to the app and Supabase. `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy` are also set. The header is fixed text in `vercel.json`, so it names Supabase as `https://*.supabase.co`; the build adds a second policy to the page (a `<meta>` tag from `SETU_SUPABASE_URL`) that limits network and image connections to this deployment's own Supabase project, and the browser enforces both.
- The Data API exposes only the `public` schema. Images go through the Storage API (signed uploads and public URLs), not the Data API.
- Google sign-in uses the PKCE flow, so the redirect back to the app carries a one-time code that only the originating browser can exchange, not an access token.

## 6 Verification Completed

The reviewed release passed the following checks before production rollout:

| Verification area                                         | Result |
| --------------------------------------------------------- | ------ |
| Automated authorization and behavior tests                | Passed |
| Frontend and backend type checking                        | Passed |
| Formatting and production builds                          | Passed |
| Database migration execution in isolated PostgreSQL       | Passed |
| Unauthorized upload and image ownership tests             | Passed |
| Direct browser-role transaction-function denial           | Passed |
| Inventory capacity, schedule conflict, and rollback tests | Passed |
| Post-merge GitHub CI                                      | Passed |
| Supabase deployment                                       | Passed |
| Vercel production deployment and HTTPS availability       | Passed |

## 7 Rollout Recommendation

Setu is ready for a limited internal rollout. The initial user group should follow the documented use of the application, particularly the requirement that uploaded images contain no confidential, personal, or regulated information.

A new security review should be requested if the application begins storing sensitive information, is opened to external users, materially expands its authorization model, or introduces new third-party integrations.
