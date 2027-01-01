/** One classify at a time. A second caller is skipped and not recorded. */
export function createSingleFlight() {
  let current: Promise<unknown> | null = null;
  return async function run<T>(work: () => Promise<T>): Promise<T | { skipped: true }> {
    if (current) return { skipped: true };
    const job = work();
    current = job;
    try {
      return await job;
    } finally {
      current = null;
    }
  };
}

export function isSkipped(value: unknown): value is { skipped: true } {
  return typeof value === "object" && value !== null && "skipped" in value && value.skipped === true;
}

export function isSidecarUnavailable(value: unknown): value is { unavailable: true } {
  return typeof value === "object" && value !== null && "unavailable" in value && value.unavailable === true;
}
