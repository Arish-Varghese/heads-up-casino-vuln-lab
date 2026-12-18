# Vulnerability: Cross-Site Request Forgery (CSRF) on Bet Placement

## Severity
High

## Location
POST /bet (and other state-changing routes lacking CSRF protection,
including /admin/update-balance and /profile/edit) — server.js

## Description
None of the application's state-changing routes include any CSRF
protection (no anti-CSRF token, no Origin/Referer validation). This
allows an external, attacker-controlled web page to submit a forged
request to this application using a logged-in victim's own browser and
session, without the victim ever interacting with the real application.

## Steps to Reproduce
*(These steps were valid against the code at the time of testing; CSRF
protection has not yet been added as of this writing.)*

1. Log in as a user (Arish, balance 1000).
2. Create a standalone HTML file outside the project (not served by
   this application), containing an auto-submitting form targeting the
   app's /bet endpoint:
   ```html
   <html>
   <body>
     <form action="http://localhost:3000/bet" method="POST" id="f">
       <input type="hidden" name="choice" value="heads">
       <input type="hidden" name="amount" value="100">
     </form>
     <script>document.getElementById('f').submit();</script>
   </body>
   </html>
   ```
3. With the victim still logged in (same browser), open this HTML file
   directly as a local file:// page.
4. The form auto-submits on page load. The browser automatically
   attaches the victim's real session cookie to this cross-origin
   request, and the server processes it as a legitimate bet.
5. The victim's balance changes (e.g. 1000 -> 1100 on a win) despite the
   victim never visiting the real application to place this bet.

## Evidence
- csrf-baseline-balance.png — Arish's balance before the attack: 1000.
- csrf-login-session.png — confirms Arish's genuine login and the
  session cookie issued, establishing the victim identity.
- csrf-forged-request-burp.png — the actual forged POST /bet request
  captured in Burp Suite. Notably, the request shows Origin: null and
  Sec-Fetch-Site: cross-site — both automatically added by the browser
  because the request originated from a local file:// page rather than
  the application itself — alongside the victim's real, valid session
  cookie. The server responded with a 302 redirect, confirming the bet
  was accepted and processed.
- csrf-balance-after.png — Arish's balance after the attack: 1100,
  confirming the forged bet was genuinely processed by the server.

## Root Cause
State-changing routes rely solely on session cookie presence for
authentication, with no additional verification that the request
genuinely originated from the application's own pages. Browsers
automatically attach cookies to many types of cross-site requests,
including top-level form navigations (as used here), which this
application does nothing to detect or reject.

## Technical Note: SameSite Cookie Behavior
Modern browsers apply a default SameSite=Lax policy to cookies that do
not explicitly set a SameSite attribute (as is the case here, since
express-session does not set one). SameSite=Lax does block cookies on
many cross-site background requests (e.g. a fetch() call or an <img>
tag loaded from another origin), but it still permits cookies on
top-level navigations caused by a standard HTML form submission — which
is exactly the technique used in this exploit. This is why a classic
auto-submitting form still worked despite the browser's default
protections, while a fetch()-based equivalent likely would have been
blocked without additional CSRF-specific defenses.

## Fix
Implemented CSRF protection using the `csrf-csrf` library, which
implements the Signed Double Submit Cookie pattern.

### Changes Made

1. Installed `csrf-csrf` and `cookie-parser` dependencies.

2. Configured CSRF protection in `server.js` using `doubleCsrf()`,
   binding generated tokens to the user's session ID.

3. Registered the CSRF protection middleware globally to validate
   incoming state-changing requests before they reach route handlers.

4. Added hidden CSRF token fields to all five POST forms:
   - Login
   - Signup
   - Bet placement
   - Profile editing
   - Admin balance update

5. Configured `getCsrfTokenFromRequest` to extract tokens from
   the submitted form body instead of the default HTTP header.

6. Initialized anonymous sessions on the login and signup pages
   to ensure the session ID remains consistent between token
   generation and form submission.

7. Configured the CSRF cookie with SameSite=Strict to provide
   an additional layer of protection against cross-site requests.


## Verification
(to be added once fixed)