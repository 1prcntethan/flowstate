import type { AvatarHead, AvatarStore } from "../src/avatars";

export class MemoryAvatarStore implements AvatarStore {
  objects = new Map<string, { contentType: string; bytes: Uint8Array }>();

  put(key: string, contentType: string, bytes: Uint8Array): void {
    this.objects.set(key, { contentType, bytes });
  }

  async presignPut(key: string): Promise<string> {
    return `https://avatars.test/${encodeURIComponent(key)}?upload=1`;
  }

  async presignGet(key: string): Promise<string> {
    return `https://avatars.test/${encodeURIComponent(key)}?read=1`;
  }

  async head(key: string): Promise<AvatarHead | null> {
    const object = this.objects.get(key);
    if (!object) return null;
    return { contentType: object.contentType, contentLength: object.bytes.byteLength };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
