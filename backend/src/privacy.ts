export const FORBIDDEN_FIELDS = [
  "screenshot",
  "image",
  "ocrText",
  "rawOcr",
  "screenText",
  "focusedApp",
  "windowTitle",
] as const;

const FORBIDDEN = new Set(FORBIDDEN_FIELDS.map((field) => field.toLowerCase()));

export function findForbiddenField(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenField(item);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN.has(key.toLowerCase())) return key;
    const found = findForbiddenField(child);
    if (found) return found;
  }
  return null;
}
