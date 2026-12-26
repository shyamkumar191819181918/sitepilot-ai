# SitePilot AI — Security Controls (Stage 2)

## Implemented SSRF & Network Isolation Controls

- **Syntax & literal IP validation (`src/lib/validation/url.ts`):**
  - Allows `http:` and `https:` only; blocks embedded credentials and non-standard ports (only 80/443).
  - Blocks `localhost`, `.localhost`, `.local`, `.internal`, `.home.arpa`, `.invalid`, and cloud metadata hosts.
  - Blocks private RFC1918, loopback, link-local (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), multicast, reserved, unspecified, documentation, benchmarking, numeric encodings, and IPv6 loopback/ULA/link-local/multicast/IPv4-mapped ranges.
- **DNS resolution & redirect guard (`src/lib/security/ssrf-guard.ts`):**
  - Resolves **all** A/AAAA records (`all: true, verbatim: true`) and rejects if any returned IP falls in a blocked range (mitigates DNS rebinding).
  - `followRedirectsSafely` enforces `redirect: 'manual'`, loop detection, max redirect limit, strict timeout, and full syntax + DNS revalidation on **every** redirect hop.
  - `readResponseWithByteLimit` enforces streaming response byte caps.
- **Outbound network boundary (`src/lib/scanner/pagespeed-adapter.ts`):**
  - The Next.js web server NEVER fetches arbitrary user-supplied URLs directly; outbound scan requests target `https://www.googleapis.com/pagespeedonline/v5/runPagespeed` exclusively with `redirect: 'error'`, timeout enforcement, and byte caps.
  - `PAGESPEED_INSIGHTS_API_KEY` remains strictly server-side (`import 'server-only'`) and is never exposed to clients or error messages.
- **Future browser-worker isolation requirement:**
  - Any Stage 2+/V2.0 Playwright or direct Lighthouse container MUST run as a non-root user with zero application/database credentials mounted and OS/VPC egress firewall rules blocking RFC1918, loopback, link-local, and cloud metadata ranges to close socket-level TOCTOU gaps.

## Auth, Headers & Honesty Controls

- Baseline security headers in `next.config.ts` (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- Strict Firebase ID token / HttpOnly session cookie verification; zero mock sessions.
- Failed, unavailable, and completed audits are clearly separated—never presenting mock fixtures or missing scores as real `0` or passing results.
