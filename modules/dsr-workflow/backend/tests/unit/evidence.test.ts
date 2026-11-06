import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sanitizeFileName, validateEvidenceFile } from '../../src/modules/privacy/dsr-workflow/domain/evidencePolicy';
import { assertValidStorageKey, EncryptedLocalStorage, newStorageKey } from '../../src/modules/privacy/dsr-workflow/infra/storage';
import { computeAuditHash, verifyAuditChain } from '../../src/modules/privacy/dsr-workflow/domain/auditChain';

const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(64)]);

describe('evidence upload controls', () => {
  it('accepts valid pdf and computes sha256', () => {
    const r = validateEvidenceFile({ fileName: 'report.pdf', mimeType: 'application/pdf', data: pdf });
    expect(r.sha256).toHaveLength(64);
  });
  it('rejects disallowed types', () =>
    expect(() => validateEvidenceFile({ fileName: 'x.exe', mimeType: 'application/x-msdownload', data: pdf })).toThrow(/not allowed/));
  it('rejects spoofed content', () =>
    expect(() => validateEvidenceFile({ fileName: 'x.pdf', mimeType: 'application/pdf', data: Buffer.from('MZ\x90') })).toThrow(/content/));
  it('rejects mismatched extension', () =>
    expect(() => validateEvidenceFile({ fileName: 'x.png', mimeType: 'application/pdf', data: pdf })).toThrow(/extension/));
  it('sanitises path traversal in names', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\evil<script>.pdf')).toBe('evil_script_.pdf');
  });
});

describe('private encrypted storage', () => {
  const key = randomBytes(32).toString('base64');
  it('refuses public directories', () => {
    expect(() => new EncryptedLocalStorage('/srv/app/public/evidence', key)).toThrow(/public/);
    expect(() => new EncryptedLocalStorage('relative/dir', key)).toThrow(/absolute/);
    expect(() => new EncryptedLocalStorage('/srv/private', 'short')).toThrow(/32 bytes/);
  });
  it('encrypts at rest and round-trips', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'dsr-ev-'));
    const s = new EncryptedLocalStorage(root, key);
    const k = newStorageKey(randomUUID(), randomUUID());
    await s.put(k, pdf);
    const onDisk = readFileSync(path.join(root, k));
    expect(onDisk.includes(Buffer.from('%PDF'))).toBe(false);
    expect((await s.get(k)).equals(pdf)).toBe(true);
    await s.remove(k);
    expect(readdirSync(path.dirname(path.join(root, k)))).toHaveLength(0);
  });
  it('rejects crafted storage keys', () => {
    expect(() => assertValidStorageKey('../../etc/passwd')).toThrow();
  });
  it('detects tampered ciphertext', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'dsr-ev-'));
    const s = new EncryptedLocalStorage(root, key);
    const other = new EncryptedLocalStorage(root, randomBytes(32).toString('base64'));
    const k = newStorageKey(randomUUID(), randomUUID());
    await s.put(k, pdf);
    await expect(other.get(k)).rejects.toThrow();
  });
});

describe('audit hash chain', () => {
  const ev = (i: number) => ({
    organizationId: 'o', requestId: 'r', actorId: 'u', actorType: 'USER', action: 'a' + i,
    entityType: 'E', entityId: null, metadata: { i }, createdAt: new Date(2026, 0, i + 1).toISOString(),
  });
  it('verifies an intact chain and detects tampering', () => {
    let prev: string | null = null;
    const chain = [0, 1, 2].map((i) => {
      const p = ev(i);
      const hash = computeAuditHash(prev, p);
      const row = { ...p, id: 'id' + i, prevHash: prev, hash };
      prev = hash;
      return row;
    });
    expect(verifyAuditChain(chain).valid).toBe(true);
    const tampered = chain.map((c, i) => (i === 1 ? { ...c, action: 'dsr.approval.forged' } : c));
    expect(verifyAuditChain(tampered)).toEqual({ valid: false, brokenAtId: 'id1' });
  });
});
