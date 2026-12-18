# 0040: Keep magic-link sign-in; no emailed verification code

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** 3
- **Relates to:** [0030](0030-auth-magic-link-and-rls-in-api.md) (magic link only, unchanged),
  [0038](0038-supabase-built-in-email-for-sign-in.md) (built-in email sender)

## Context
On 2026-11-16 the owner, on Safari with Apple Mail, found themselves signed in only in the
tab the magic link opened, and asked for sign-in to finish on the page where it started.

Checked then (local stack, Playwright, Chromium and WebKit): after the link signs in,
every tab of the same browser and site is signed in, including tabs opened earlier,
without a reload. The session lives in `localStorage` and supabase-js syncs open tabs.
A split only happens when the link opens in another browser, a private window (Safari
isolates private tabs) or another address, such as a Vercel deployment URL.

A 6-digit emailed code (Supabase `verifyOtp`), typed on `/login`, was built and tested
locally but never committed. Shipping it needs the code in the email. On 2026-12-18 the
Supabase dashboard would not let the owner edit email templates: on the free plan,
templates are locked while the project uses Supabase's built-in sender, and unlock only
with a custom SMTP sender.

## Options considered
1. **Code sign-in with Gmail as the SMTP sender:** free, no domain; needs a Google account,
   an app password and SMTP settings. Also lifts the built-in hourly cap (0038).
2. **Code sign-in with a transactional email service (for example Resend):** emailing
   other people needs a domain we own, so it costs money and DNS setup.
3. **Keep magic-link only:** no new service; the live sign-in already works.
4. **Switch to Firebase or another auth provider** (raised on 2026-11-16): a new service, a
   rewrite of the API's token check and of RLS (`auth.uid()`), and Firebase's email link
   opens a new tab too.

## Decision
Option 3, the owner's choice: no verification code. The local code-sign-in work was
discarded (sign-in form, e2e test, `supabase/templates/`, `config.toml` template settings).

## Consequences
- Sign-in finishes in the tab the email link opens. Other tabs of the same browser follow;
  a different browser or a private window needs its own link.
- The built-in sender's hourly cap stays (0038).
- Revisit with option 1 or 2 if the hourly cap or the new-tab step becomes a problem, for
  example once the site is shared more widely in Milestone 4.
