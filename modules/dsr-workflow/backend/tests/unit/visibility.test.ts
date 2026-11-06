import { describe, expect, it } from 'vitest';
import { isSensitiveKey, MessageRow, sanitizeMetadata, toSubjectView, visibilityForKind } from '../../src/modules/privacy/dsr-workflow/domain/visibility';

const m = (o: Partial<MessageRow>): MessageRow => ({
  id: 'm', visibility: 'SUBJECT_VISIBLE', direction: 'OUTBOUND', kind: 'STATUS_UPDATE', body: 'b',
  authorId: 'staff-1', authorType: 'USER', createdAt: new Date('2026-01-01T00:00:00Z'), ...o,
});

describe('data-subject communication visibility', () => {
  it('never exposes internal comments or reviewer notes', () => {
    const view = toSubjectView([
      m({ id: '1', kind: 'COMMENT', visibility: 'INTERNAL', body: 'internal' }),
      m({ id: '2', kind: 'REVIEWER_NOTE', visibility: 'INTERNAL', body: 'reviewer' }),
      m({ id: '3', kind: 'REVIEWER_NOTE', visibility: 'SUBJECT_VISIBLE', body: 'mislabelled' }),
      m({ id: '4', kind: 'STATUS_UPDATE' }),
    ]);
    expect(view.map((v) => v.id)).toEqual(['4']);
  });
  it('strips staff identifiers', () => {
    const [v] = toSubjectView([m({})]);
    expect(Object.keys(v).sort()).toEqual(['body', 'from', 'id', 'kind', 'sentAt']);
    expect(JSON.stringify(v)).not.toContain('staff-1');
  });
  it('forces visibility by kind', () => {
    expect(visibilityForKind('COMMENT')).toBe('INTERNAL');
    expect(visibilityForKind('REVIEWER_NOTE')).toBe('INTERNAL');
    expect(visibilityForKind('COMPLETION_NOTICE')).toBe('SUBJECT_VISIBLE');
    expect(() => visibilityForKind('BOGUS')).toThrow();
  });
});

describe('audit metadata sanitization', () => {
  it('redacts personal data keys and emails, keeps operational fields', () => {
    const out = sanitizeMetadata({
      email: 'a@b.com', firstName: 'Ann', justification: 'secret reason', systemName: 'CRM',
      stage: 'FINAL_RESPONSE', free: 'contact x@y.org now', nested: { phoneNumber: '123', count: 3 },
    }) as Record<string, any>;
    expect(out.email).toMatch(/redacted/);
    expect(out.firstName).toMatch(/redacted/);
    expect(out.justification).toMatch(/redacted/);
    expect(out.systemName).toBe('CRM');
    expect(out.stage).toBe('FINAL_RESPONSE');
    expect(out.free).toBe('contact [redacted-email] now');
    expect(out.nested.phoneNumber).toMatch(/redacted/);
    expect(out.nested.count).toBe(3);
  });
  it('token-based key matching avoids false positives', () => {
    expect(isSensitiveKey('description')).toBe(false);
    expect(isSensitiveKey('stage')).toBe(false);
    expect(isSensitiveKey('fileName')).toBe(true);
    expect(isSensitiveKey('ipAddress')).toBe(true);
  });
});
