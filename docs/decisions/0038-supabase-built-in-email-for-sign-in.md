# 0038: Keep Supabase's built-in email for magic links (for now)

- **Status:** Accepted
- **Date:** 2026-11-16
- **Milestone:** 3

## Context
Magic-link sign-in (0030) sends its emails through Supabase's built-in email sender. On
the production check, emails reached the owner and other addresses. After a few tries,
Supabase answered "too many attempts, try again in an hour": the built-in sender has a
small hourly cap for the whole project (Authentication → Rate Limits in the dashboard).
The sign-in form already shows that message (`LoginForm.tsx`, HTTP 429).

The same check found a deployment mistake: the Supabase **secret** key had been put in
Vercel's `NEXT_PUBLIC_SUPABASE_ANON_KEY`, so it was built into the public bundle (and
Supabase refuses secret keys from browsers, so sign-in failed). The key was deleted in
the dashboard, the variable was replaced with the publishable key, and the site was
rebuilt. The revoked key now gets a 401.

## Options considered
1. **Keep the built-in sender**: no new service or account; the hourly cap is shared by
   every visitor, so a burst of sign-ups would be refused for an hour.
2. **Custom SMTP (for example Resend's free tier)**: higher limits and our own sender
   address, but a new service, a sending domain, and DNS records.

## Decision
Option 1. Everything works as a guest (demo mode), and sign-in is only needed to save
things, so the cap costs little at portfolio traffic. Revisit when Milestone 4 adds the
case-study README and the site gets shared more widely.

## Consequences
- During a busy hour some visitors can't get a sign-in email; they still have every
  feature as a guest.
- Moving to custom SMTP needs only dashboard settings (Authentication → SMTP), no code
  change. Ask before adding the service.
- Key hygiene: TrackSync uses only the **publishable** key (Vercel
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, Render `SUPABASE_ANON_KEY`). The secret key belongs
  nowhere in this project: the API and ETL reach the database with database URLs.
