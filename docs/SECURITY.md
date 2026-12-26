# SitePilot AI — Security Controls (Stage 1)

## Implemented in Stage 1

- **Security headers (`next.config.ts`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` locking camera/microphone/geolocation, `poweredByHeader: false`.
- **SSRF URL syntax & literal IP filter (`src/lib/validation/url.ts`):**
  - Allows only `http:` and `https:` schemes.
  - Rejects embedded usernames/passwords and non-standard ports (only 80/443).
  - Blocks `localhost`, `.localhost`, `.local`, `.internal`, `.home.arpa`, `.invalid`, `metadata.google.internal`, and cloud metadata hosts.
  - Blocks private RFC1918, loopback, link-local (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), multicast, reserved, unspecified, documentation, benchmarking, integer/hex IP encodings, and IPv6 loopback/ULA/link-local/multicast/IPv4-mapped ranges.
  - **Stage 2 requirement:** Server-side DNS resolution, validating every returned A/AAAA record, and revalidating every redirect hop to prevent DNS rebinding and TOCTOU.
- **Auth & identity isolation:**
  - Zero passwords stored by SitePilot servers (delegated to Firebase Authentication).
  - Protected dashboard routes never fall back to mock or guest sessions.
  - Server APIs verify Firebase ID tokens / HttpOnly session cookies via `firebase-admin/auth` and never trust client-supplied `user_id`.
- **Secrets safety:**
  - Server config isolated with `import 'server-only'`.
  - `.env*` ignored in `.gitignore` and `.gcloudignore`; `/api/health` returns booleans and non-secret stage metadata only.
- **Honest AI & accessibility boundaries:**
  - AI output validated strictly with `zod` (`aiExplanationOutputSchema`).
  - Rule-based fallback never invents scores or DOM evidence.
  - Accessibility disclaimer disclosed on the landing page footer and FAQ.
