# SitePilot AI — API Specification (Stage 2)

## Implemented Endpoints

| Method | Path | Auth | Status | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Active | Safe non-secret service configuration flags, stage label, and fair-use limits |
| `POST` | `/api/validate-url` | Public | Active | Zero-egress SSRF syntax, scheme, port, hostname, and literal IP range check |
| `GET` | `/api/auth/session` | Bearer / Cookie | Active (503 if unconfigured) | Returns verified Firebase user identity |
| `POST` | `/api/auth/session` | ID token body | Active (503 if unconfigured) | Verifies Firebase ID token and sets HttpOnly `sitepilot_session` cookie |
| `DELETE` | `/api/auth/session` | Public | Active | Clears session cookie |
| `GET` | `/api/sites` | Bearer / Cookie | Active (503 until DB connected) | Lists current user's sites |
| `POST` | `/api/sites` | Bearer / Cookie | Active (503 until DB connected) | Validates input + SSRF rules and creates a site |
| `GET` | `/api/sites/:id` | Bearer / Cookie | Active (503 until DB connected) | Fetches one site owned by caller |
| `PATCH` | `/api/sites/:id` | Bearer / Cookie | Active (503 until DB connected) | Updates name/URL with ownership check |
| `DELETE` | `/api/sites/:id` | Bearer / Cookie | Active (503 until DB connected) | Deletes site with ownership check |
| `POST` | `/api/scans` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Validates SSRF/DNS, enforces daily quota, runs mobile/desktop/both PSI audits |
| `GET` | `/api/scans/:id` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Fetches scan status, category results, and normalised findings |
| `POST` | `/api/scans/:id/rescan` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Runs follow-up scan for owned scan target |
| `GET` | `/api/sites/:id/scans` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Lists scan history for owned website project |
| `GET` | `/api/findings/:id` | Bearer / Cookie | Stage 2 (503 until Auth/DB connected) | Fetches stored evidence for a single finding owned by caller |

## Error Response Format

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Safe user-facing explanation"
  }
}
```

## Planned Future Endpoints

- Stage 3: `POST /api/findings/:id/explain`
- Stage 4: `POST /api/findings/:id/fix`, `POST /api/fixes/:id/approve`, `POST /api/fixes/:id/reject`
- V1.1: `POST /api/github/connect`, `POST /api/fixes/:id/pull-request`
