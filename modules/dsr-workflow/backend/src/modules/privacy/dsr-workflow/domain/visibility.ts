/**
 * Single choke point for anything shown to a data subject. Internal comments
 * and reviewer notes can never pass through here: the filter is an allowlist
 * on visibility AND kind, and the output DTO contains no staff identifiers.
 */
export interface MessageRow {
  id: string;
  visibility: 'INTERNAL' | 'SUBJECT_VISIBLE';
  direction: 'INBOUND' | 'OUTBOUND' | 'INTERNAL';
  kind: string;
  body: string;
  authorId: string | null;
  authorType: 'USER' | 'SYSTEM' | 'DATA_SUBJECT';
  createdAt: Date;
}

export interface SubjectMessageDTO {
  id: string;
  from: 'ORGANIZATION' | 'YOU';
  kind: string;
  body: string;
  sentAt: string;
}

export const SUBJECT_VISIBLE_KINDS: ReadonlySet<string> = new Set([
  'SUBJECT_MESSAGE',
  'INFO_REQUEST',
  'STATUS_UPDATE',
  'EXTENSION_NOTICE',
  'COMPLETION_NOTICE',
  'REJECTION_NOTICE',
]);

export const INTERNAL_ONLY_KINDS: ReadonlySet<string> = new Set(['COMMENT', 'REVIEWER_NOTE']);

export function isSubjectVisible(m: Pick<MessageRow, 'visibility' | 'kind'>): boolean {
  return m.visibility === 'SUBJECT_VISIBLE' && SUBJECT_VISIBLE_KINDS.has(m.kind) && !INTERNAL_ONLY_KINDS.has(m.kind);
}

export function toSubjectView(messages: MessageRow[]): SubjectMessageDTO[] {
  return messages.filter(isSubjectVisible).map((m) => ({
    id: m.id,
    from: m.authorType === 'DATA_SUBJECT' ? 'YOU' : 'ORGANIZATION',
    kind: m.kind,
    body: m.body,
    sentAt: m.createdAt.toISOString(),
  }));
}

/** Kind ⇒ forced visibility; callers cannot override this. */
export function visibilityForKind(kind: string): 'INTERNAL' | 'SUBJECT_VISIBLE' {
  if (INTERNAL_ONLY_KINDS.has(kind)) return 'INTERNAL';
  if (SUBJECT_VISIBLE_KINDS.has(kind)) return 'SUBJECT_VISIBLE';
  throw new Error(`Unknown message kind: ${kind}`);
}

// ---------------------------------------------------------------------------
// Audit / log sanitization: strip anything that could be personal data.
// ---------------------------------------------------------------------------
const SENSITIVE_WORDS = new Set([
  'email', 'phone', 'mobile', 'address', 'dob', 'birth', 'ssn', 'national', 'passport',
  'body', 'message', 'note', 'notes', 'token', 'password', 'secret', 'ip', 'content',
  'comment', 'justification', 'reason', 'details', 'first', 'last', 'full', 'file',
]);
const SAFE_NAME_KEYS = new Set(['systemName', 'departmentName']);
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/g;

function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_\-.]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

export function isSensitiveKey(key: string): boolean {
  if (SAFE_NAME_KEYS.has(key)) return false;
  const words = keyWords(key);
  return words.some((w) => SENSITIVE_WORDS.has(w)) || words.includes('name');
}

export function sanitizeMetadata(input: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return input.replace(EMAIL_RE, '[redacted-email]').slice(0, 200);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (input instanceof Date) return input.toISOString();
  if (Array.isArray(input)) return input.slice(0, 50).map((v) => sanitizeMetadata(v, depth + 1));
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (isSensitiveKey(k)) {
        // Record presence/length of free text without its content.
        out[k] = typeof v === 'string' ? `[redacted:${v.length} chars]` : '[redacted]';
      } else {
        out[k] = sanitizeMetadata(v, depth + 1);
      }
    }
    return out;
  }
  return '[unsupported]';
}
