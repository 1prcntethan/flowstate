import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const AVATAR_CONTENT_TYPE = "image/webp";
export const AVATAR_MAX_BYTES = 102400;
export const AVATAR_PUT_TTL_SECONDS = 120;
export const AVATAR_GET_TTL_SECONDS = 900;

export type AvatarHead = {
  contentType: string | null;
  contentLength: number | null;
};

export interface AvatarStore {
  presignPut(key: string, contentLength: number | null, expiresIn?: number): Promise<string>;
  presignGet(key: string, expiresIn?: number): Promise<string>;
  head(key: string): Promise<AvatarHead | null>;
  copy(fromKey: string, toKey: string): Promise<void>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

const KEY_PATTERN = /^avatars\/[A-Za-z0-9._:-]+\/\d+\.webp$/;
const PENDING_KEY_PATTERN = /^pending\/[A-Za-z0-9._:-]+\/\d+\.webp$/;

export function avatarObjectKey(userId: string, timestamp = Date.now()): string {
  return `avatars/${userId}/${timestamp}.webp`;
}

export function avatarPendingKey(userId: string, timestamp = Date.now()): string {
  return `pending/${userId}/${timestamp}.webp`;
}

export function confirmedAvatarKey(pendingKey: string): string {
  return pendingKey.replace(/^pending\//, "avatars/");
}

export function ownsAvatarKey(userId: string, key: unknown): key is string {
  if (typeof key !== "string") return false;
  if (!KEY_PATTERN.test(key)) return false;
  return key.startsWith(`avatars/${userId}/`);
}

export function avatarPutSignableHeaders(bindLength: boolean): Set<string> {
  return bindLength ? new Set(["content-type", "content-length"]) : new Set(["content-type"]);
}

export function ownsPendingAvatarKey(userId: string, key: unknown): key is string {
  if (typeof key !== "string") return false;
  if (!PENDING_KEY_PATTERN.test(key)) return false;
  return key.startsWith(`pending/${userId}/`);
}

export function readAvatarKey(value: unknown): string | null {
  return typeof value === "string" && KEY_PATTERN.test(value) ? value : null;
}

export async function signedAvatarUrl(store: AvatarStore, avatarKey: string | null): Promise<string | null> {
  if (!avatarKey) return null;
  try {
    return await store.presignGet(avatarKey, AVATAR_GET_TTL_SECONDS);
  } catch {
    return null;
  }
}

class UnconfiguredAvatarStore implements AvatarStore {
  async presignPut(): Promise<string> {
    throw new Error("Avatar storage is not configured");
  }
  async presignGet(): Promise<string> {
    throw new Error("Avatar storage is not configured");
  }
  async head(): Promise<AvatarHead | null> {
    return null;
  }
  async copy(): Promise<void> {
    throw new Error("Avatar storage is not configured");
  }
  async delete(): Promise<void> {
    return;
  }
  async deletePrefix(): Promise<void> {
    return;
  }
}

export function s3AvatarStore(bucket = process.env.AVATARS_BUCKET ?? ""): AvatarStore {
  if (!bucket) return new UnconfiguredAvatarStore();
  const client = new S3Client({});
  return {
    async presignPut(key, contentLength, expiresIn = AVATAR_PUT_TTL_SECONDS) {
      const bindLength = typeof contentLength === "number";
      return getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: AVATAR_CONTENT_TYPE,
          ...(bindLength ? { ContentLength: contentLength } : {}),
        }),
        { expiresIn, signableHeaders: avatarPutSignableHeaders(bindLength) },
      );
    },
    async presignGet(key, expiresIn = AVATAR_GET_TTL_SECONDS) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
    },
    async head(key) {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return {
          contentType: result.ContentType ?? null,
          contentLength: typeof result.ContentLength === "number" ? result.ContentLength : null,
        };
      } catch {
        return null;
      }
    },
    async copy(fromKey, toKey) {
      await client.send(
        new CopyObjectCommand({
          Bucket: bucket,
          CopySource: `${bucket}/${fromKey}`,
          Key: toKey,
          ContentType: AVATAR_CONTENT_TYPE,
          MetadataDirective: "REPLACE",
        }),
      );
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async deletePrefix(prefix) {
      let token: string | undefined;
      do {
        const listed = await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        for (const object of listed.Contents ?? []) {
          if (object.Key) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
        }
        token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
      } while (token);
    },
  };
}
