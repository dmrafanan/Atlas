# Public storefront and invite-only agent accounts

The storefront, product catalogue, shopping assistant, portfolio and demo pages
are public. The inbox and team-management APIs require active staff membership.
Agents use Supabase email/password authentication; ChatGPT identity headers have
no authority in the application. Set the Sites audience to public only after
publishing this version. Do not remove authorization checks from staff APIs.

## Supabase project setup

1. Create a Supabase project and enable email/password authentication.
2. Disable public account signup in Authentication settings. Keep email
   confirmation enabled. Account creation happens only from the server after a
   valid invitation has been checked.
3. Set the Site URL to `https://atlas-enterprise-rag.frutos3.chatgpt.site`. Allow
   that origin's `/staff/reset` redirect. Add a localhost redirect only to a
   dedicated development project when testing locally.
4. Set the password policy to at least 15 characters. The app accepts new
   passwords from 15 through 128 characters, including spaces and passphrases.
5. Configure custom SMTP for password recovery. Supabase's default sender is
   limited to project-team addresses and is intended for demos, not production.
6. In the **Reset Password** email template, use a link to:

   `{{ .SiteURL }}/staff/reset#token_hash={{ .TokenHash }}`

   The app verifies the token as type `recovery`. Do not use implicit-flow access
   tokens or enable email link tracking. Other email templates are not used by
   this application's invitation flow.
7. Copy the project URL, publishable API key and a dedicated backend secret key
   into the server environment. Never put a secret key into client code, source
   control or a hosting manifest. A connected Supabase integration may configure
   the project and retrieve keys securely. The local development file `.dev.vars`
   is ignored by Git and is not uploaded.

## Required server configuration

| Name | Purpose |
| --- | --- |
| `SUPABASE_URL` | HTTPS project origin, e.g. `https://project-ref.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Project publishable key (`sb_publishable_…`) |
| `SUPABASE_SECRET_KEY` | Dedicated backend secret key (`sb_secret_…`) |
| `STAFF_SESSION_SECRET` | Cryptographically random secret, at least 32 characters |
| `STAFF_ADMIN_EMAIL` | Verified email of the first administrator |
| `STAFF_SITE_ORIGIN` | Exact canonical HTTPS origin of this website |

The adapter also accepts legacy `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` if current keys are unavailable. Current API keys go
only in `apikey`; a verified user access token goes in `Authorization`. Legacy
JWT keys remain supported for compatibility.

Generate an encryption secret with `python3 -c 'import secrets;
print(secrets.token_hex(32))'`. Local and hosted environments should use separate
secrets and preferably separate Supabase projects. Rotating the encryption secret
invalidates existing application sessions. Configure hosted values through Sites,
then deploy to apply them. Without complete configuration the login UI says setup
is pending and the staff APIs fail closed; public shopping continues to work.

## First administrator and migration

Create the first administrator as a confirmed email/password user in Supabase's
Users dashboard, using the configured `STAFF_ADMIN_EMAIL`. The account owner
should choose the password themselves. Sign in at `/staff`; the first verified
login binds the administrator membership to the Supabase user ID.

If the same email has an active legacy administrator membership, that one
configured administrator can migrate after verified Supabase authentication.
Revoked memberships never regain access through bootstrap configuration. Other
legacy agents must be explicitly revoked and issued a fresh invitation before
moving to Supabase. Existing Supabase memberships cannot be rebound to another
provider account merely because an email matches. Pending legacy invitation links
remain usable through the new password-setup page.

## Inviting agents

Administrators open `/staff/team`, choose an email and role, and create a private
invitation link. A matching invitation and a password are required at
`/staff/accept`. The valid email-bound invitation acts as email confirmation;
Supabase stores the new account and password. Existing users must supply their
current password. The administrative API never overwrites an existing password.

Invitations expire after 48 hours, work once, and are stored only as hashes. A
replacement cancels earlier pending invitations for that email. A cancellation or
revocation during registration still prevents membership activation. The app may
leave an unused provider account if a request loses a race; that account has no
inbox access. Administrators are limited to 20 invitations per hour.

To email invitations automatically, configure `RESEND_API_KEY` and
`STAFF_EMAIL_FROM` using a verified sender, in addition to `STAFF_SITE_ORIGIN`.
Otherwise share the private link directly with the intended recipient. Password
recovery uses Supabase SMTP independently of invitation delivery through Resend.

## Sessions and authorization

Passwords travel over HTTPS directly through the server to Supabase and are never
stored or logged by this app. The browser receives an opaque, random, HttpOnly,
SameSite=Lax cookie (`__Host-harbor_staff`, Secure, Path=/). Only its SHA-256 hash is
stored in D1. Supabase access/refresh tokens are encrypted with AES-GCM in D1,
bound to the session ID, and never returned to the browser or stored in browser
local storage. Sessions have an absolute eight-hour lifetime and rotate at login
and password recovery. Refresh is serialized with a short database lock.

Every protected API request checks a current verified Supabase identity and active
D1 membership. Supabase user metadata cannot assign app roles. Agents can handle
all inbox conversations. Administrators can also invite/cancel/revoke, including
other administrators, but cannot revoke themselves. Revocation deletes application
sessions and cancels pending invitations. Password recovery invalidates all prior
application sessions. Logout deletes the local session even if Supabase is down.

Login and recovery routes enforce same-origin POST requests, bounded JSON bodies,
durable per-email and per-IP rate limits, and safe error messages. Supabase also
applies its own provider limits. Only a trusted hosting proxy should populate
`CF-Connecting-IP`; missing addresses share a conservative fallback rate bucket.
Provider outages deny staff access and do not grant anonymous fallback access.

MFA is not yet enforced by this application. Enabling an MFA factor in Supabase
alone does not make this app require an AAL2 session. Add an enrollment/challenge
flow and server-side AAL enforcement before claiming MFA protection. This remains
a fictional store with simulated orders; real payments and business integrations
are separate work.

## Checks and local preview

Run `npm run typecheck`, `npm run build`, then `npm run test:staff` and
`node --test tests/rendered-html.test.mjs`. The auth integration suite uses the
compiled production Worker, real in-memory SQLite and an explicit fake Supabase
provider. It sends no real emails and does not prove live project/SMTP setup.
Perform a real invitation, wrong-password login, recovery, logout and revocation
check after the Supabase project is connected.

Apply the new `drizzle/0002_worthless_bug.sql` migration once to an existing local
D1 database, after the earlier migrations. Sites applies pending hosted migrations
during deployment. An explicit `STAFF_DEV_EMAIL` can still preview a local member
on loopback in development; it is compiled out of production. Leave it empty to
review the email/password UI and normal authentication behavior.
