import { ConditionalError, type Condition, type Item, type QueryInput, type Store, type TransactItem } from "../src/store";

function keyOf(table: string, key: Item): string {
  return `${table}:${JSON.stringify(key)}`;
}

export class MemoryStore implements Store {
  tables = new Map<string, Map<string, Item>>();
  batchChunks: number[] = [];

  private bucket(table: string): Map<string, Item> {
    const existing = this.tables.get(table);
    if (existing) return existing;
    const created = new Map<string, Item>();
    this.tables.set(table, created);
    return created;
  }

  private id(table: string, item: Item): string {
    if (table.includes("follow")) return keyOf(table, { followerId: item.followerId, followeeId: item.followeeId });
    if (table.includes("block")) return keyOf(table, { blockerId: item.blockerId, blockedId: item.blockedId });
    if (table.includes("report")) return keyOf(table, { reporterId: item.reporterId, reportKey: item.reportKey });
    if (table.includes("group")) return keyOf(table, { groupId: item.groupId, itemKey: item.itemKey });
    if (table.includes("usernames")) return keyOf(table, { username: item.username });
    if (table.includes("sessions")) return keyOf(table, { userId: item.userId, sessionId: item.sessionId });
    return keyOf(table, { userId: item.userId });
  }

  async get(table: string, key: Item): Promise<Item | undefined> {
    const item = this.bucket(table).get(this.id(table, key));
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
    const id = this.id(table, key);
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

  async queryFollows(table: string, followerId: string): Promise<Item[]> {
    return [...this.bucket(table).values()].filter((item) => item.followerId === followerId).map((item) => ({ ...item }));
  }

  async queryFollowers(table: string, followeeId: string): Promise<Item[]> {
    return [...this.bucket(table).values()].filter((item) => item.followeeId === followeeId).map((item) => ({ ...item }));
  }

  async queryUserGroups(table: string, userId: string): Promise<Item[]> {
    return [...this.bucket(table).values()]
      .filter((item) => item.userId === userId && String(item.itemKey ?? "").startsWith("MEMBER#"))
      .map((item) => ({ ...item }));
  }

  async queryGroupItems(table: string, groupId: string, prefix?: string): Promise<Item[]> {
    return [...this.bucket(table).values()]
      .filter((item) => item.groupId === groupId)
      .filter((item) => !prefix || String(item.itemKey ?? "").startsWith(prefix))
      .map((item) => ({ ...item }));
  }

  async queryBlocks(table: string, blockerId: string): Promise<Item[]> {
    return [...this.bucket(table).values()].filter((item) => item.blockerId === blockerId).map((item) => ({ ...item }));
  }

  async queryBlocked(table: string, blockedId: string): Promise<Item[]> {
    return [...this.bucket(table).values()].filter((item) => item.blockedId === blockedId).map((item) => ({ ...item }));
  }

  async queryReports(table: string, reporterId: string): Promise<Item[]> {
    return [...this.bucket(table).values()].filter((item) => item.reporterId === reporterId).map((item) => ({ ...item }));
  }

  async queryReportsAbout(table: string, targetUserId: string): Promise<Item[]> {
    return [...this.bucket(table).values()].filter((item) => item.targetUserId === targetUserId).map((item) => ({ ...item }));
  }

  async queryInvite(table: string, inviteCode: string): Promise<Item | undefined> {
    const item = [...this.bucket(table).values()].find((row) => row.inviteCode === inviteCode && row.itemKey === "META");
    return item ? { ...item } : undefined;
  }

  async batchGet(table: string, keys: Item[]): Promise<Item[]> {
    const items: Item[] = [];
    for (let index = 0; index < keys.length; index += 100) {
      const chunk = keys.slice(index, index + 100);
      this.batchChunks.push(chunk.length);
      for (const key of chunk) {
        const item = await this.get(table, key);
        if (item) items.push(item);
      }
    }
    return items;
  }

  async transact(items: TransactItem[]): Promise<void> {
    const snapshot = new Map([...this.tables.entries()].map(([table, rows]) => [table, new Map(rows)]));
    try {
      for (const item of items) {
        if (item.kind === "put") await this.put(item.table, item.item, item.ifNotExists);
        else if (item.kind === "update") this.applyUpdate(item);
        else this.applyDelete(item);
      }
    } catch (error) {
      this.tables = snapshot;
      throw error;
    }
  }

  private applyUpdate(item: Extract<TransactItem, { kind: "update" }>): void {
    const bucket = this.bucket(item.table);
    const id = this.id(item.table, item.key);
    const current = { ...(bucket.get(id) ?? { ...item.key }) };
    if (!this.matches(current, item.conditions)) throw new ConditionalError();
    for (const [field, delta] of Object.entries(item.add ?? {})) {
      const raw = current[field];
      const previous = typeof raw === "number" ? raw : 0;
      current[field] = previous + delta;
    }
    bucket.set(id, { ...current, ...(item.values ?? {}) });
  }

  private applyDelete(item: Extract<TransactItem, { kind: "delete" }>): void {
    const bucket = this.bucket(item.table);
    const id = this.id(item.table, item.key);
    const current = bucket.get(id);
    if (item.ifExists && !current) throw new ConditionalError();
    if (item.userId && current?.userId !== item.userId) throw new ConditionalError();
    bucket.delete(id);
  }

  private matches(current: Item, conditions: Condition[] | undefined): boolean {
    for (const condition of conditions ?? []) {
      const value = current[condition.field];
      if (condition.op === "exists" && value == null) return false;
      if (condition.op === "notExists" && value != null) return false;
      if (condition.op === "lt" || condition.op === "lte" || condition.op === "gt" || condition.op === "gte") {
        if (typeof value !== "number") return false;
        if (condition.op === "lt" && !(value < condition.value)) return false;
        if (condition.op === "lte" && !(value <= condition.value)) return false;
        if (condition.op === "gt" && !(value > condition.value)) return false;
        if (condition.op === "gte" && !(value >= condition.value)) return false;
      }
    }
    return true;
  }
}
