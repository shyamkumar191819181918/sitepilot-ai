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

## Stage 3 AI Intelligence Security Controls

- **Server-only provider isolation:** `GeminiExplanationAdapter` (`@google/genai` Interactions API, default `gemini-helium`) uses `import 'server-only'`; `AI_API_KEY` / `GEMINI_API_KEY` are never returned by `/api/health`, API responses, or client bundles.
- **Model lifecycle & error accuracy:** Verified Dec 2026 lifecycle rules substitute deprecated `gemini-4-argon` (deprecated Dec 15, 2026 → `gemini-4-carbon`), `gemini-2.5-flash` (→ `gemini-3.5-flash-lite`), `gemini-2.5-pro` (→ `gemini-3.8-flash`), `gemini-2.0-*`, and `gemini-1.5-*` with explicit warnings; `gemini-2.5-flash-lite` remains permitted. HTTP `404` and model-specific HTTP `400` responses classify as non-retryable `AI_MODEL_UNAVAILABLE` (`503`).
- **Privacy opt-out:** All Gemini Interactions API calls pass `store: false` so untrusted website audit payloads are not retained server-side by the model provider.
- **Prompt-injection boundaries (`src/lib/ai/prompt-builder.ts`):** System instructions remain strictly separated from untrusted scanner/website data wrapped inside `<untrusted_finding_data>` XML tags; delimiter breakouts (in keys and values) and control characters are neutralized, recursive evidence JSON is depth/key/length bounded, and total serialized prompts are hard-capped at `MAX_PROMPT_CHARS` (`12,000`).
- **Strict Zod validation & critical grounding rejection:** Explanations and recommendations must pass strict Zod schemas (`aiExplanationOutputSchema`, `aiRecommendationsOutputSchema`, allowlisted HTTPS `documentation_links`). Post-validation checks ALL fields including `recommended_steps` and `expected_benefit` and rejects/retries (or falls back from) claims of applied fixes and unsupported numeric score/timing/benefit claims instead of relying only on advisory warnings. Scanner `finding_id`, `rule_id`, `category`, `severity`, and `priority` are always locked server-side.
- **No automatic code application:** Illustrative `code_example` snippets are rendered as React-escaped text inside `<pre><code>` (never `dangerouslySetInnerHTML`) with an explicit warning that changes are never applied automatically. `POST /api/findings/:id/fix` and approval workflows are deferred to Stage 4 per `SITEPILOT_MASTER_SPEC.md`.
- **Auth, CSRF, isolation, & rate limits:** `GET`/`POST /api/findings/[id]/explain` and `/recommendations` verify Firebase identity, require same-origin `Origin` on cookie-authenticated `POST` requests (exempting explicit Bearer token flows), enforce user-ownership via `findFindingByIdForUser`, enforce mode-aware caching, enforce durable daily quotas (`usage_limits`, charging external attempts including failures), and apply single-process burst limiting (`InMemoryBurstRateLimiter`, which does **not** synchronize across multiple server instances). Live PostgreSQL RLS (`SET LOCAL app.current_user_id`) remains unverified until a database is provisioned.
