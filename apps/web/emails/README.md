# Harbor invitation email

`supabase-invite.html` is a branded replacement for Supabase Authentication →
Emails → Invite user. Suggested subject: **Your invitation to Harbor**.

The template uses Supabase's `{{ .Email }}` and `{{ .ConfirmationURL }}` variables.
Keep the confirmation URL unchanged in both links. It contains a sensitive,
single-use account invitation. Do not add click tracking or third-party images.
This template does not change account creation, application membership, or the
destination of Supabase's invitation link. Harbor's current `/staff/accept` flow
expects its own D1 invitation token; it does not consume Supabase invite sessions.

New Free projects using Supabase's default sender cannot customize the email
subject or body. Configure a custom SMTP provider before applying this template.
The project dashboard confirmed that restriction on November 11, 2026.
On November 12, 2026, custom Gmail SMTP was verified as enabled and this template
was applied to project `rdylcwliwizjvunbdggw`, with the subject **Your invitation
to Harbor**. Supabase confirmed the save and rendered the branded preview.
No invitation was sent during template application; delivery has not been tested.

`../../../output/review/harbor-invite-preview.html` contains desktop and mobile
previews using a sample address and an inert example.com link. It is not a live
invitation. Browser inspection checks layout only, not Gmail/Outlook delivery.

The existing application invitations sent by `/api/staff` through Resend are a
separate flow. This Supabase template is not used by that endpoint.

References:
- https://supabase.com/docs/guides/auth/auth-email-templates
- https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier
