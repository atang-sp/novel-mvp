# Android forum authentication

The web app exposes email/password sign-in, invitation-code email registration, forum SSO sign-in/provisioning, and explicit linking of a forum identity to an existing same-email account. No social OAuth, passwordless email entry point or password-reset form is exposed in the current web UI. Email confirmation uses the existing web callback. Android retains email/password and invitation registration; users with confirmation enabled confirm email and then sign in in the app.

Android now opens forum authentication in the system browser using SDK 57 `expo-web-browser`. No prior novel website session is needed. The existing web SSO signature, browser nonce cookie, rate limit and atomic nonce consumption still apply. The callback uses an existing external identity mapping, the existing new-user provisioning path, or requests explicit ownership proof for an existing email account. Browser cookies never become native credentials.

The app generates a random 256-bit verifier and sends only its SHA-256 challenge when creating a transaction. The verifier remains in OS SecureStore with the pending transaction. Browser launch is single use. Callback returns only an opaque random code and transaction ID to the fixed `novel-mvp://forum-return` destination. The app checks its locally initiated transaction, scheme and destination, and exchanges the code plus verifier over HTTPS. Login transactions expire after ten minutes; issued codes expire after two minutes. The server atomically claims login codes before creating a session. Session credentials are returned only in a no-store HTTPS response and saved by the existing native Supabase SecureStore adapter. A lost exchange response requires starting authorization again.

Existing-email binding does not create or merge accounts. The app explains linking and asks for the existing account credentials and explicit confirmation. A separate nonpersistent Supabase client verifies the password without navigating away. The server validates the bearer token and confirmed email; a service-only database function locks the transaction, inserts the unique external identity and consumes the transaction atomically. Conflicts require a new authorization. The bound account session is installed only after this succeeds. Users should complete binding within the two-minute code window.

Cancellation clears the local transaction. Unknown, expired, mismatched or replayed returns cannot install a session. Pending state survives process termination until its expiry; the callback route can resume it. Errors are localized in Simplified Chinese, Traditional Chinese and English. A fully lost callback requires starting again. The existing daily SSO cleanup now also removes old mobile transactions. No tokens, passwords or server secrets are included in redirect links or application logs. Custom scheme interception can deny service, but intercepted codes cannot be redeemed without the device verifier.

## Verification evidence (2026-11-05)

- Mobile TypeScript and ESLint checks passed; server TypeScript and ESLint checks passed.
- Full Node test suite: 172 passed. Eight new authentication tests include real ephemeral PostgreSQL binding/permissions/expiry/replay, exchange code/verifier/race protection, device-side pending state/destination/expiry/cancellation, explicit binding authorization/mismatch, signed mobile callback identity preservation and callback replay, unchanged web-cookie session creation, same-email binding without provisioning, and invalid-signature/browser-nonce rejection.
- Next.js production build passed.
- Production Supabase target: `hwsrthsfgmmpqsgrzsnq` (`noval`), verified against Vercel's production public configuration before mutation.
- Applied only `20261105000000_mobile_forum_auth.sql`, transactionally recording its migration history. Verified RLS and denied anon table access / authenticated binding-function execution. Counts of users, stories and external identities were unchanged by the migration. Existing unrelated `20261007152000_allow_client_story_ids.sql` is absent from production migration history and was not applied as part of authentication.
- Vercel project: `atangsp2025-9213/novel-mvp`; staged production deployment `dpl_Axwxi8k4oveKMh7p1Xs2s9kL2Qrj`, then promoted to `https://novel-mvp.vercel.app` after HTTP checks.
- Staged and public production: mobile start 200 with fixed-origin URL; malformed exchange 400, no-store; web forum entry 307 to forum provider. Staged invalid signed callback rejected with login redirect 302.
- Deployment error-log scan for the first 15 minutes returned zero error records.
- Native build uses the available local Android toolchain because EAS is not signed in. The generated native project is configured through Expo prebuild. Final APK certificate matched the installed app (`fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`). `adb install -r` succeeded and the app launched, preserving data. APK: `.test-artifacts/apk/yaoge-forum-login-arm64.apk` (41,450,595 bytes; SHA-256 `e6c20fbf6222f69f0235da9fd9d13f5da9460dda3262e61bfd311e65509eeeef`).

## Real-device acceptance completed (2026-11-05)

On Redmi K30 5G, the user completed forum login, confirmed automatic return to the Android app, and confirmed the original library was correct. No password was requested, recorded or entered by the agent; screen/UI collection remained stopped while the user authenticated.

The production transaction created at `2026-11-05T13:00:18.070652Z` records browser launch, completed callback and consumed exchange, with an existing mapped account and no binding required. A separate read-only check confirmed the external identity mapping predates this login. Production totals remained 6 users, 12 stories and 1 external identity, matching the pre-migration counts. Evidence is in `.test-artifacts/forum-auth/device-acceptance-server.json` and `.test-artifacts/forum-auth/original-account-evidence.json`; these contain only transaction status and aggregate counts, with no credentials or account email.

Also observed on the phone: a forged deep-link return was rejected with the localized expiry message without establishing a session; system browser launch succeeded; browser Back returned to the app with the localized cancellation message. The final APK was installed with `adb install -r` after exact certificate comparison and launched successfully.

## Remaining coverage limits

- Actual existing-email account binding, new forum-user provisioning, production network interruption, process termination during authorization, actual expiry and real-service callback/code replay were not exercised with real accounts. Their relevant security and regression paths are covered by automated tests; these are not described as real-service acceptance.
- Web forum entry and callback/session regression checks passed, but a separate real-user browser-only end-to-end login was not performed in this task.
- The custom return scheme may be intercepted to deny service; an intercepted authorization code alone cannot be exchanged without the initiating device verifier.
- Lost exchange responses require fresh forum authorization. Binding must be confirmed within the two-minute issued-code window.
- EAS was not signed in; this internal APK was built with the local Android toolchain and retains the existing internal signing certificate.
- The unrelated older client-story-ID migration remains unapplied; no production data was modified to simulate successful authentication.

## Completion evidence by requirement

1. Web auth entry points were inspected; native email/password and invitation registration remain, with forum login and explicit existing-account binding added. All three language catalogs include the new messages.
2. The user confirmed forum authorization returns automatically to the app and restores the original library; production records confirm use of a preexisting identity and a consumed device exchange.
3. System-browser launch and cancellation were observed on the phone. Tests cover signed nonce validation, verifier-bound code exchange, callback and code replay, expiry, invalid returns, network errors, matching confirmed ownership and atomic binding. Redirects contain only an opaque code and state; session material is carried in a no-store HTTPS response.
4. The production Vercel and Supabase targets and migration history were checked before changes. The additive authentication migration was committed and verified; user/story/identity totals remained unchanged. The tested production build was promoted and public endpoint checks passed.
5. SDK 57 official WebBrowser/Crypto documentation was consulted before integration, and `expo install` selected the compatible browser module. Mobile and server lint/type checks, the production web build, and all 172 automated tests passed.
6. The final internal APK matches the installed signature, was installed without uninstalling, and launched. Real-device success, forged-return rejection and cancellation were verified; the limits above distinguish automated replay/error tests from live service coverage.
7. This report records implementation scope, test evidence, production migration/deployment state, APK path/checksum, device acceptance and remaining limitations.

## PR integration dependency maintenance

PR #21 also updates Next.js / eslint-config-next to 15.5.29, Zod to 4.6.7, and affected Undici lockfile resolutions to patched compatible versions. The production dependency audit reports zero vulnerabilities. Expo remains on SDK 57, updated to 57.0.32 with the compatible Crypto 57.0.4, Linking 57.0.13 and Router 57.0.30 patches selected through `expo install --fix`.

The real-device acceptance and APK checksum above refer to the already installed authentication build before these dependency maintenance changes. They are not a claim of additional device acceptance of the updated dependency tree. The patches are verified by the PR checks; no further production migration is required by this maintenance change.
