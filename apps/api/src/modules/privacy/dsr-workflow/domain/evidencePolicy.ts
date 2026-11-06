import { createHash } from 'node:crypto';
import { Errors } from './types.js';

export const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;

type Sniffer = (b: Buffer) => boolean;
const startsWith = (sig: number[]): Sniffer => (b) => sig.every((v, i) => b[i] === v);
const isProbablyText: Sniffer = (b) => {
  const sample = b.subarray(0, 4096);
  if (sample.includes(0)) return false;
  return !sample.toString('utf8').includes('\uFFFD');
};

export const ALLOWED_TYPES: Record<string, { ext: string[]; sniff: Sniffer }> = {
  'application/pdf': { ext: ['pdf'], sniff: startsWith([0x25, 0x50, 0x44, 0x46]) },
  'image/png': { ext: ['png'], sniff: startsWith([0x89, 0x50, 0x4e, 0x47]) },
  'image/jpeg': { ext: ['jpg', 'jpeg'], sniff: startsWith([0xff, 0xd8, 0xff]) },
  'application/zip': { ext: ['zip'], sniff: startsWith([0x50, 0x4b, 0x03, 0x04]) },
  'application/json': { ext: ['json'], sniff: isProbablyText },
  'text/csv': { ext: ['csv'], sniff: isProbablyText },
  'text/plain': { ext: ['txt'], sniff: isProbablyText },
};

/** Strips paths/control chars; keeps a safe display name. */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKC')
    .split('')
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 31 && code !== 127;
    })
    .join('')
    .replace(/[^\w.\- ()]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 150);
  if (!cleaned) throw Errors.validation('Invalid file name');
  return cleaned;
}

export function validateEvidenceFile(input: { fileName: string; mimeType: string; data: Buffer }) {
  const fileName = sanitizeFileName(input.fileName);
  const spec = ALLOWED_TYPES[input.mimeType];
  if (!spec) throw Errors.validation(`File type ${input.mimeType} is not allowed`);
  if (input.data.length === 0) throw Errors.validation('File is empty');
  if (input.data.length > MAX_EVIDENCE_BYTES) throw Errors.validation('File exceeds the 25 MB limit');
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (!spec.ext.includes(ext)) throw Errors.validation('File extension does not match its type');
  if (!spec.sniff(input.data)) throw Errors.validation('File content does not match its declared type');
  const sha256 = createHash('sha256').update(input.data).digest('hex');
  return { fileName, mimeType: input.mimeType, sizeBytes: input.data.length, sha256 };
}
