import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface EvidenceStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const KEY_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i;
const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;
const ENCRYPTION_OVERHEAD_BYTES = 12 + 16;
const MAX_ENCRYPTED_BYTES = MAX_EVIDENCE_BYTES + ENCRYPTION_OVERHEAD_BYTES;

async function ensureSafeDirectory(directory: string, root: string): Promise<void> {
  const resolvedRoot = path.resolve(root);
  const resolvedDirectory = path.resolve(directory);
  const relative = path.relative(resolvedRoot, resolvedDirectory);

  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Evidence storage directory escapes the configured root');
  }

  const directories = [
    resolvedRoot,
    ...(relative ? relative.split(path.sep).map((_, index, parts) =>
      path.join(resolvedRoot, ...parts.slice(0, index + 1))
    ) : []),
  ];

  for (const current of directories) {
    await mkdir(current, { recursive: true, mode: 0o700 });

    const info = await lstat(current);
    const canonical = await realpath(current);

    if (
      info.isSymbolicLink() ||
      !info.isDirectory() ||
      canonical !== current
    ) {
      throw new Error('Evidence storage path must contain only real, non-symlink directories');
    }

    await chmod(current, 0o700);
  }
}

export function newStorageKey(organizationId: string, requestId: string): string {
  return `${organizationId}/${requestId}/${randomUUID()}`;
}

export function assertValidStorageKey(key: string) {
  if (!KEY_RE.test(key)) throw new Error('Invalid evidence storage key');
}

/**
 * Local filesystem storage with AES-256-GCM encryption at rest.
 * - root must be absolute and outside any web-served/public directory
 * - keys are server-generated UUID paths; user input never reaches the path
 * Swap for an S3/GCS implementation of EvidenceStorage in production
 * (private bucket, SSE-KMS, no public ACLs).
 */
export class EncryptedLocalStorage implements EvidenceStorage {
  private readonly key: Buffer;

  constructor(
    private readonly root: string,
    keyBase64: string,
    forbiddenRoots: string[] = [],
  ) {
    if (!path.isAbsolute(root)) throw new Error('Evidence storage root must be an absolute path');
    const resolved = path.resolve(root);
    const segments = resolved.split(path.sep).map((s) => s.toLowerCase());
    if (segments.some((s) => ['public', 'static', 'www', 'dist', 'build', 'uploads-public'].includes(s)))
      throw new Error('Evidence storage root must not be inside a public/static directory');
    for (const f of forbiddenRoots) {
      const rel = path.relative(path.resolve(f), resolved);
      if (!rel.startsWith('..') && !path.isAbsolute(rel))
        throw new Error('Evidence storage root is inside a forbidden directory');
    }
    this.key = Buffer.from(keyBase64, 'base64');
    if (this.key.length !== 32) throw new Error('Evidence encryption key must be 32 bytes (base64)');
    this.root = resolved;
  }

  private filePath(key: string) {
    assertValidStorageKey(key);
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new Error('Path escapes storage root');
    return p;
  }

  async put(key: string, data: Buffer) {
    if (!Buffer.isBuffer(data) || data.length > MAX_EVIDENCE_BYTES) {
      throw new Error('Evidence file exceeds the storage size limit');
    }

    const p = this.filePath(key);
    await ensureSafeDirectory(path.dirname(p), this.root);

    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([cipher.update(data), cipher.final()]);
    const out = Buffer.concat([iv, cipher.getAuthTag(), enc]);

    await writeFile(p, out, { mode: 0o600, flag: 'wx' });
  }

  async get(key: string) {
    const p = this.filePath(key);
    await ensureSafeDirectory(path.dirname(p), this.root);

    const info = await lstat(p);
    const canonical = await realpath(p);

    if (info.isSymbolicLink() || !info.isFile() || canonical !== p) {
      throw new Error('Evidence storage entry must be a regular, non-symlink file');
    }

    if (
      info.size < ENCRYPTION_OVERHEAD_BYTES ||
      info.size > MAX_ENCRYPTED_BYTES
    ) {
      throw new Error('Encrypted evidence file has an invalid size');
    }

    const raw = await readFile(p);

    if (
      raw.length < ENCRYPTION_OVERHEAD_BYTES ||
      raw.length > MAX_ENCRYPTED_BYTES
    ) {
      throw new Error('Encrypted evidence file has an invalid size');
    }

    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
  }

  async remove(key: string) {
    const p = this.filePath(key);
    await ensureSafeDirectory(path.dirname(p), this.root);

    try {
      const info = await lstat(p);
      if (info.isSymbolicLink() || !info.isFile() || await realpath(p) !== p) {
        throw new Error('Evidence storage entry must be a regular, non-symlink file');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }

    await rm(p, { force: true });
  }
}
