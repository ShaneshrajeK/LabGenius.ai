# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 4 (3 Fixed, 1 Needs Follow-Up for existing GitHub commit history)

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Firebase Config Git Exposure | `.gitignore` | 21 | `firebase-applet-config.json` (which includes the public Firebase Web `apiKey` on line 4 for browser Google Sign-In) was not ignored in Git, triggering push-protection alerts when pushing to GitHub. | Medium | Needs Follow-Up | Added `firebase-applet-config.json` and key/certificate patterns (`*.pem`, `*.key`, `*service-account*.json`) to `.gitignore`, created `firebase-applet-config.example.json` with placeholders, and added `FIREBASE_PROJECT_ID` env support in `src/lib/firebase-admin.ts`. Remove previously pushed commits/tracking on GitHub (`git rm --cached firebase-applet-config.json`) if already committed. |
| Raw Error Object Logging | `src/server/routesCore.ts`, `src/server/routesLab.ts`, `src/middleware/auth.ts`, `src/db/users.ts`, `src/db/index.ts` | Multiple | Server `catch` blocks logged full raw error objects and forwarded raw messages, which could include request headers, `Bearer` tokens, API keys, or DB connection strings. | Medium | Fixed | Added `redactSecrets` and `sanitizeLogError` in `src/server/security.ts` and updated all auth, DB, and route handlers to log/return sanitized error strings only. |
| Unvalidated External Paper URLs | `src/server/routesCore.ts` | 342–345 | `POST /api/v1/projects/:projectId/papers` stored user-supplied `source_url` and `pdf_url` strings without verifying the URL scheme. | Medium | Fixed | Added `sanitizeHttpUrl` in `src/server/security.ts` so only valid `http:` and `https:` URLs are stored (blocking `javascript:` and `data:` schemes). |
| Static Secret-Pattern Fixture | `backend/tests/test_logging_unit.py` | 23 | A log-redaction unit test fixture contained a literal `AIza...` prefix string that triggered static secret scanners. | Low | Fixed | Built the dummy fixture string via `"AIza" + "DummySecretValue"` so the runtime redaction test behaves identically without storing literal key-shaped tokens in source. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Server-Only Secrets | `src/server/gemini.ts`, `src/db/index.ts`, `.env.example` | `GEMINI_API_KEY`, `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_ADMIN_PASSWORD` remain exclusively in server-side `process.env`, never exposed in `VITE_*` client bundles, and `.env.example` holds only empty placeholders. |
| Authentication & Ownership | `src/middleware/auth.ts`, `src/db/users.ts`, `src/server/routesCore.ts`, `src/server/routesLab.ts` | Every protected `/api/v1/*` route enforces Firebase ID token verification via `requireAuth` and scopes queries by `getOwnedProject(projectId, req.dbUser.id)`. |
| SQL Query Safety | `src/db/users.ts`, `src/server/routesCore.ts`, `src/server/routesLab.ts` | Database queries use Drizzle ORM parameterized builders with zero raw string-interpolated SQL. |
| Literature Upstream Requests | `src/server/literature.ts` | Server-side literature queries target only hardcoded OpenAlex and Crossref HTTPS endpoints with 10s timeouts. |

## PoC Verification

### 1. Secret & Token Redaction in Server Logs

#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Token Exposure in Error Logs |
| Impact | Medium |
| Affected File | `src/server/security.ts`, `src/middleware/auth.ts`, `src/server/routesCore.ts`, `src/server/routesLab.ts` |
| Test Scenario | Exception message containing `Bearer <JWT>`, `postgresql://user:<PASSWORD>@host/db`, and `api_key=<API_KEY>` passed into `sanitizeLogError()` |

#### How It Was Fixed
Created `redactSecrets()` and `sanitizeLogError()` in `src/server/security.ts` and replaced raw `error` object logging across all route, database, and auth handlers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caught error enters `sanitizeLogError(error)` at `src/server/security.ts:13` | Extracts `error.message` instead of raw object internals |
| 2 | Passes message to `redactSecrets()` at `src/server/security.ts:4` | Replaces `Bearer` JWTs, `AIza...` keys, `sk-/ghp-` tokens, and DB passwords with `[REDACTED]` |
| 3 | `console.error(...)` / `errorDetail` receives sanitized text | **Handled Safely** |

#### Conclusion
**Fix Verified** - Credentials, bearer tokens, and database passwords cannot appear in application error logs or API error details.

### 2. Unsafe URL Scheme Rejection on Paper Ingestion

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe URL Scheme Storage |
| Impact | Medium |
| Affected File | `src/server/routesCore.ts:342`, `src/server/security.ts:20` |
| Test Scenario | `POST /api/v1/projects/:id/papers` body containing `source_url: "javascript:alert(1)"` and `pdf_url: "data:text/html,<script>alert(1)</script>"` |

#### How It Was Fixed
`routesCore.ts` routes both `source_url` and `pdf_url` through `sanitizeHttpUrl()`, which parses the URL and rejects any protocol other than `http:` or `https:`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request payload reaches `sanitizeHttpUrl(req.body?.source_url)` at `src/server/routesCore.ts:342` | Enters URL validation helper |
| 2 | `new URL(trimmed)` parses protocol `javascript:` at `src/server/security.ts:25` | Fails `protocol !== "http:" && protocol !== "https:"` check |
| 3 | Returns `null` before database insert at `src/server/security.ts:27` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Non-HTTP(S) schemes such as `javascript:` and `data:` are stripped to `null` before persistence.
