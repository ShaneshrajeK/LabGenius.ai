// src/server/security.ts
// Server-side log redaction and safe URL validation helpers.

export function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_API_KEY]")
    .replace(/(sk|ghp|gho|glpat)-[0-9A-Za-z_-]{10,}/g, "[REDACTED_TOKEN]")
    .replace(/([a-zA-Z0-9+.-]+:\/\/[^:\s/]+):[^@\s]+@/g, "$1:[REDACTED]@")
    .replace(/((?:password|secret|api_key|token)\s*[=:]\s*)([^\s,;]+)/gi, "$1[REDACTED]");
}

export function sanitizeLogError(error: unknown): string {
  if (error instanceof Error) {
    return redactSecrets(error.message || error.name);
  }
  return redactSecrets(String(error ?? "Unknown error"));
}

export function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
