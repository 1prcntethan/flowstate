import type { AvatarHead, AvatarStore } from "../src/avatars";

export class MemoryAvatarStore implements AvatarStore {
  objects = new Map<string, { contentType: string; bytes: Uint8Array }>();

  put(key: string, contentType: string, bytes: Uint8Array): void {
    this.objects.set(key, { contentType, bytes });
  }

  async presignPut(key: string, contentLength: number | null): Promise<string> {
    const bytes = contentLength == null ? "any" : String(contentLength);
    return `https://avatars.test/${encodeURIComponent(key)}?upload=1&bytes=${bytes}`;
  }

  async presignGet(key: string): Promise<string> {
    return `https://avatars.test/${encodeURIComponent(key)}?read=1`;
  }

  async head(key: string): Promise<AvatarHead | null> {
    const object = this.objects.get(key);
    if (!object) return null;
    return { contentType: object.contentType, contentLength: object.bytes.byteLength };
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const object = this.objects.get(fromKey);
    if (!object) throw new Error("missing");
    this.objects.set(toKey, { contentType: object.contentType, bytes: object.bytes });
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deletePrefix(prefix: string): Promise<void> {
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) this.objects.delete(key);
    }
  }
}
