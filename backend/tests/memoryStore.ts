import { ConditionalError, type Item, type QueryInput, type Store, type TransactItem } from "../src/store";

function keyOf(table: string, key: Item): string {
  return `${table}:${JSON.stringify(key)}`;
}

export class MemoryStore implements Store {
  tables = new Map<string, Map<string, Item>>();

  private bucket(table: string): Map<string, Item> {
    const existing = this.tables.get(table);
    if (existing) return existing;
    const created = new Map<string, Item>();
    this.tables.set(table, created);
    return created;
  }

  private id(table: string, item: Item): string {
    if (table.includes("usernames")) return keyOf(table, { username: item.username });
    if (table.includes("sessions")) return keyOf(table, { userId: item.userId, sessionId: item.sessionId });
    return keyOf(table, { userId: item.userId });
  }

  async get(table: string, key: Item): Promise<Item | undefined> {
    const item = this.bucket(table).get(keyOf(table, key));
    return item ? { ...item } : undefined;
  }

  async put(table: string, item: Item, ifNotExists?: string): Promise<void> {
    const bucket = this.bucket(table);
    const id = this.id(table, item);
    if (ifNotExists && bucket.has(id)) throw new ConditionalError();
    bucket.set(id, { ...item });
  }

  async update(table: string, key: Item, values: Item): Promise<void> {
    const bucket = this.bucket(table);
    const id = keyOf(table, key);
    const current = bucket.get(id) ?? { ...key };
    bucket.set(id, { ...current, ...values });
  }

  async querySessions(input: QueryInput): Promise<{ items: Item[]; lastKey?: Item }> {
    const rows = [...this.bucket(input.table).values()]
      .filter((item) => item.userId === input.userId)
      .filter((item) => {
        if (!input.start || !input.end) return true;
        const sessionId = String(item.sessionId);
        return sessionId >= input.start && sessionId <= input.end;
      })
      .sort((left, right) => String(right.sessionId).localeCompare(String(left.sessionId)));
    const startAt = input.exclusiveStartKey
      ? rows.findIndex((item) => item.sessionId === input.exclusiveStartKey?.sessionId) + 1
      : 0;
    const slice = rows.slice(Math.max(0, startAt), Math.max(0, startAt) + input.limit);
    const last = slice.length === input.limit && startAt + slice.length < rows.length ? slice[slice.length - 1] : undefined;
    return {
      items: slice.map((item) => ({ ...item })),
      lastKey: last ? { userId: last.userId, sessionId: last.sessionId } : undefined,
    };
  }

  async transact(items: TransactItem[]): Promise<void> {
    const snapshot = new Map([...this.tables.entries()].map(([table, rows]) => [table, new Map(rows)]));
    try {
      for (const item of items) {
        if (item.kind === "put") await this.put(item.table, item.item, item.ifNotExists);
        else if (item.kind === "update") await this.update(item.table, item.key, item.values);
        else {
          const bucket = this.bucket(item.table);
          const id = keyOf(item.table, item.key);
          const current = bucket.get(id);
          if (item.userId && current?.userId !== item.userId) throw new ConditionalError();
          bucket.delete(id);
        }
      }
    } catch (error) {
      this.tables = snapshot;
      throw error;
    }
  }
}
