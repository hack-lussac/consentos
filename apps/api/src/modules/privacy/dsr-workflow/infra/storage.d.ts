export interface EvidenceStorage {
    put(key: string, data: Buffer): Promise<void>;
    get(key: string): Promise<Buffer>;
    remove(key: string): Promise<void>;
}
export declare function newStorageKey(organizationId: string, requestId: string): string;
export declare function assertValidStorageKey(key: string): void;
/**
 * Local filesystem storage with AES-256-GCM encryption at rest.
 * - root must be absolute and outside any web-served/public directory
 * - keys are server-generated UUID paths; user input never reaches the path
 * Swap for an S3/GCS implementation of EvidenceStorage in production
 * (private bucket, SSE-KMS, no public ACLs).
 */
export declare class EncryptedLocalStorage implements EvidenceStorage {
    private readonly root;
    private readonly key;
    constructor(root: string, keyBase64: string, forbiddenRoots?: string[]);
    private filePath;
    put(key: string, data: Buffer): Promise<void>;
    get(key: string): Promise<Buffer>;
    remove(key: string): Promise<void>;
}
