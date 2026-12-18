import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CID } from 'multiformats/cid';
import * as raw from 'multiformats/codecs/raw';
import { sha256 as multihashSha256 } from 'multiformats/hashes/sha2';
import type { IpfsStorageBackend } from '@mitraloan/shared';
import { config } from '../config.js';

export interface IpfsPutResult {
  cid: string;
  sha256: string;
  sizeBytes: number;
  storageBackend: IpfsStorageBackend;
}

export interface IpfsFetchResult {
  bytes: Buffer;
  sha256: string;
  storageBackend: IpfsStorageBackend;
}

export class DualModeIpfsClient {
  constructor(
    private readonly kuboUrl = config.ipfsKuboUrl,
    private readonly blockstoreDir = config.ipfsBlockstoreDir,
    private readonly timeoutMs = config.ipfsTimeoutMs
  ) {
    fs.mkdirSync(this.blockstoreDir, { recursive: true });
  }

  private async computeLocalCidV1(bytes: Uint8Array): Promise<string> {
    const digest = await multihashSha256.digest(bytes);
    return CID.createV1(raw.code, digest).toString();
  }

  async isKuboReachable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.kuboUrl}/api/v0/version`, {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async uploadBytes(bytes: Buffer, fileName: string): Promise<IpfsPutResult> {
    const sha256Hex = crypto.createHash('sha256').update(bytes).digest('hex');

    // Primary: Try local Kubo (:5001)
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(bytes)]), fileName);
      const res = await fetch(
        `${this.kuboUrl}/api/v0/add?pin=true&cid-version=1&raw-leaves=true`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as { Hash?: string };
        if (json.Hash) {
          this.writeLocalBlock(json.Hash, bytes);
          return {
            cid: json.Hash,
            sha256: sha256Hex,
            sizeBytes: bytes.length,
            storageBackend: 'KUBO',
          };
        }
      }
    } catch {
      // Fall through to local CIDv1 blockstore
    }

    // Fallback: deterministic multiformats CIDv1 blockstore
    const cid = await this.computeLocalCidV1(bytes);
    this.writeLocalBlock(cid, bytes);
    return {
      cid,
      sha256: sha256Hex,
      sizeBytes: bytes.length,
      storageBackend: 'LOCAL_BLOCKSTORE',
    };
  }

  private writeLocalBlock(cid: string, bytes: Buffer): void {
    fs.mkdirSync(this.blockstoreDir, { recursive: true });
    const safeCid = path.basename(cid);
    fs.writeFileSync(path.join(this.blockstoreDir, safeCid), bytes);
  }

  async fetchRawAndHash(cid: string): Promise<IpfsFetchResult> {
    let bytes: Buffer | null = null;
    let storageBackend: IpfsStorageBackend = 'LOCAL_BLOCKSTORE';

    // Try Kubo first
    try {
      const res = await fetch(
        `${this.kuboUrl}/api/v0/cat?arg=${encodeURIComponent(cid)}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      );
      if (res.ok) {
        bytes = Buffer.from(await res.arrayBuffer());
        storageBackend = 'KUBO';
      }
    } catch {
      // Fall back to local blockstore
    }

    if (!bytes) {
      const safeCid = path.basename(cid);
      const blockPath = path.join(this.blockstoreDir, safeCid);
      if (!fs.existsSync(blockPath)) {
        throw new Error(`IPFS block not found for CID ${cid}`);
      }
      bytes = fs.readFileSync(blockPath);
      storageBackend = 'LOCAL_BLOCKSTORE';
    }

    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    return { bytes, sha256, storageBackend };
  }

  async downloadVerified(cid: string, expectedSha256: string): Promise<Buffer> {
    const { bytes, sha256 } = await this.fetchRawAndHash(cid);
    if (sha256 !== expectedSha256) {
      throw new Error(
        `BYTE_INTEGRITY_MISMATCH: expected ${expectedSha256}, got ${sha256}`
      );
    }
    return bytes;
  }
}

export const ipfsClient = new DualModeIpfsClient();
