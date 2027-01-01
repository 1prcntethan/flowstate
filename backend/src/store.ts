import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

export type Item = Record<string, unknown>;

export type QueryInput = {
  table: string;
  userId: string;
  start?: string;
  end?: string;
  limit: number;
  exclusiveStartKey?: Item;
};

export type Condition =
  | { op: "exists" | "notExists"; field: string }
  | { op: "lt" | "lte" | "gt" | "gte"; field: string; value: number };

export type TransactItem =
  | { kind: "put"; table: string; item: Item; ifNotExists?: string }
  | { kind: "delete"; table: string; key: Item; userId?: string; ifExists?: string }
  | {
      kind: "update";
      table: string;
      key: Item;
      values?: Item;
      add?: Record<string, number>;
      conditions?: Condition[];
    };

export interface Store {
  get(table: string, key: Item): Promise<Item | undefined>;
  put(table: string, item: Item, ifNotExists?: string): Promise<void>;
  update(table: string, key: Item, values: Item): Promise<void>;
  querySessions(input: QueryInput): Promise<{ items: Item[]; lastKey?: Item }>;
  queryFollows(table: string, followerId: string): Promise<Item[]>;
  queryFollowers(table: string, followeeId: string): Promise<Item[]>;
  queryUserGroups(table: string, userId: string): Promise<Item[]>;
  queryGroupItems(table: string, groupId: string, prefix?: string): Promise<Item[]>;
  queryInvite(table: string, inviteCode: string): Promise<Item | undefined>;
  queryBlocks(table: string, blockerId: string): Promise<Item[]>;
  queryBlocked(table: string, blockedId: string): Promise<Item[]>;
  queryReports(table: string, reporterId: string): Promise<Item[]>;
  queryReportsAbout(table: string, targetUserId: string): Promise<Item[]>;
  batchGet(table: string, keys: Item[]): Promise<Item[]>;
  transact(items: TransactItem[]): Promise<void>;
}

export class ConditionalError extends Error {
  constructor() {
    super("conditional");
    this.name = "ConditionalError";
  }
}

export function tableNames() {
  return {
    users: process.env.USERS_TABLE ?? "",
    usernames: process.env.USERNAMES_TABLE ?? "",
    sessions: process.env.SESSIONS_TABLE ?? "",
    follows: process.env.FOLLOWS_TABLE ?? "",
    groups: process.env.GROUPS_TABLE ?? "",
    blocks: process.env.BLOCKS_TABLE ?? "",
    reports: process.env.REPORTS_TABLE ?? "",
  };
}

export function dynamoStore(): Store {
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return {
    async get(table, key) {
      const result = await doc.send(new GetCommand({ TableName: table, Key: key }));
      return result.Item as Item | undefined;
    },
    async put(table, item, ifNotExists) {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: item,
            ConditionExpression: ifNotExists ? `attribute_not_exists(${ifNotExists})` : undefined,
          }),
        );
      } catch (error) {
        if (isConditional(error)) throw new ConditionalError();
        throw error;
      }
    },
    async update(table, key, values) {
      const names: Record<string, string> = {};
      const valuesMap: Record<string, unknown> = {};
      const sets = Object.keys(values).map((field, index) => {
        names[`#f${index}`] = field;
        valuesMap[`:v${index}`] = values[field];
        return `#f${index} = :v${index}`;
      });
      await doc.send(
        new UpdateCommand({
          TableName: table,
          Key: key,
          UpdateExpression: `SET ${sets.join(", ")}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: valuesMap,
        }),
      );
    },
    async querySessions(input) {
      const names: Record<string, string> = { "#u": "userId" };
      const values: Record<string, unknown> = { ":u": input.userId };
      let condition = "#u = :u";
      if (input.start && input.end) {
        names["#s"] = "sessionId";
        values[":start"] = input.start;
        values[":end"] = input.end;
        condition += " AND #s BETWEEN :start AND :end";
      }
      const result = await doc.send(
        new QueryCommand({
          TableName: input.table,
          KeyConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ScanIndexForward: false,
          Limit: input.limit,
          ExclusiveStartKey: input.exclusiveStartKey,
        }),
      );
      return {
        items: (result.Items ?? []) as Item[],
        lastKey: result.LastEvaluatedKey as Item | undefined,
      };
    },
    async queryFollows(table, followerId) {
      return queryAll(doc, {
        TableName: table,
        KeyConditionExpression: "followerId = :f",
        ExpressionAttributeValues: { ":f": followerId },
      });
    },
    async queryFollowers(table, followeeId) {
      return queryAll(doc, {
        TableName: table,
        IndexName: "followeeId-index",
        KeyConditionExpression: "followeeId = :f",
        ExpressionAttributeValues: { ":f": followeeId },
      });
    },
    async queryUserGroups(table, userId) {
      return queryAll(doc, {
        TableName: table,
        IndexName: "userId-index",
        KeyConditionExpression: "userId = :u",
        ExpressionAttributeValues: { ":u": userId },
      });
    },
    async queryGroupItems(table, groupId, prefix) {
      const values: Record<string, unknown> = { ":g": groupId };
      let condition = "groupId = :g";
      if (prefix) {
        values[":p"] = prefix;
        condition += " AND begins_with(itemKey, :p)";
      }
      return queryAll(doc, {
        TableName: table,
        KeyConditionExpression: condition,
        ExpressionAttributeValues: values,
      });
    },
    async queryBlocks(table, blockerId) {
      return queryAll(doc, {
        TableName: table,
        KeyConditionExpression: "blockerId = :b",
        ExpressionAttributeValues: { ":b": blockerId },
      });
    },
    async queryBlocked(table, blockedId) {
      return queryAll(doc, {
        TableName: table,
        IndexName: "blockedId-index",
        KeyConditionExpression: "blockedId = :b",
        ExpressionAttributeValues: { ":b": blockedId },
      });
    },
    async queryReports(table, reporterId) {
      return queryAll(doc, {
        TableName: table,
        KeyConditionExpression: "reporterId = :r",
        ExpressionAttributeValues: { ":r": reporterId },
      });
    },
    async queryReportsAbout(table, targetUserId) {
      return queryAll(doc, {
        TableName: table,
        IndexName: "targetUserId-index",
        KeyConditionExpression: "targetUserId = :t",
        ExpressionAttributeValues: { ":t": targetUserId },
      });
    },
    async queryInvite(table, inviteCode) {
      const items = await queryAll(doc, {
        TableName: table,
        IndexName: "inviteCode-index",
        KeyConditionExpression: "inviteCode = :c",
        ExpressionAttributeValues: { ":c": inviteCode },
      });
      return items[0];
    },
    async batchGet(table, keys) {
      const items: Item[] = [];
      for (let index = 0; index < keys.length; index += 100) {
        let pending = keys.slice(index, index + 100);
        while (pending.length > 0) {
          const result = await doc.send(
            new BatchGetCommand({
              RequestItems: { [table]: { Keys: pending } },
            }),
          );
          items.push(...((result.Responses?.[table] ?? []) as Item[]));
          pending = (result.UnprocessedKeys?.[table]?.Keys ?? []) as Item[];
        }
      }
      return items;
    },
    async transact(items) {
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: items.map((item) => toTransact(item)),
          }),
        );
      } catch (error) {
        if (isConditional(error) || isTransactionCancel(error)) throw new ConditionalError();
        throw error;
      }
    },
  };
}

async function queryAll(
  doc: DynamoDBDocumentClient,
  input: {
    TableName: string;
    IndexName?: string;
    KeyConditionExpression: string;
    ExpressionAttributeValues: Record<string, unknown>;
  },
): Promise<Item[]> {
  const items: Item[] = [];
  let exclusiveStartKey: Item | undefined;
  do {
    const result = await doc.send(
      new QueryCommand({
        ...input,
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );
    items.push(...((result.Items ?? []) as Item[]));
    exclusiveStartKey = result.LastEvaluatedKey as Item | undefined;
  } while (exclusiveStartKey);
  return items;
}

function toTransact(item: TransactItem) {
  if (item.kind === "put") {
    return {
      Put: {
        TableName: item.table,
        Item: item.item,
        ConditionExpression: item.ifNotExists ? `attribute_not_exists(${item.ifNotExists})` : undefined,
      },
    };
  }
  if (item.kind === "delete") {
    const conditions: string[] = [];
    const values: Record<string, unknown> = {};
    if (item.userId) {
      conditions.push("userId = :u");
      values[":u"] = item.userId;
    }
    if (item.ifExists) conditions.push(`attribute_exists(${item.ifExists})`);
    return {
      Delete: {
        TableName: item.table,
        Key: item.key,
        ConditionExpression: conditions.length > 0 ? conditions.join(" AND ") : undefined,
        ExpressionAttributeValues: Object.keys(values).length > 0 ? values : undefined,
      },
    };
  }
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets = Object.keys(item.values ?? {}).map((field, index) => {
    names[`#s${index}`] = field;
    values[`:s${index}`] = item.values?.[field];
    return `#s${index} = :s${index}`;
  });
  const adds = Object.keys(item.add ?? {}).map((field, index) => {
    names[`#a${index}`] = field;
    values[`:a${index}`] = item.add?.[field];
    return `#a${index} :a${index}`;
  });
  const conditions = (item.conditions ?? []).map((condition, index) => {
    names[`#c${index}`] = condition.field;
    if (condition.op === "exists") return `attribute_exists(#c${index})`;
    if (condition.op === "notExists") return `attribute_not_exists(#c${index})`;
    if (!("value" in condition)) return `attribute_exists(#c${index})`;
    values[`:c${index}`] = condition.value;
    const operator = { lt: "<", lte: "<=", gt: ">", gte: ">=" }[condition.op];
    return `#c${index} ${operator} :c${index}`;
  });
  const expression = [sets.length > 0 ? `SET ${sets.join(", ")}` : "", adds.length > 0 ? `ADD ${adds.join(", ")}` : ""]
    .filter(Boolean)
    .join(" ");
  return {
    Update: {
      TableName: item.table,
      Key: item.key,
      UpdateExpression: expression,
      ConditionExpression: conditions.length > 0 ? conditions.join(" AND ") : undefined,
      ExpressionAttributeNames: Object.keys(names).length > 0 ? names : undefined,
      ExpressionAttributeValues: Object.keys(values).length > 0 ? values : undefined,
    },
  };
}

function isConditional(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "ConditionalCheckFailedException");
}

function isTransactionCancel(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "TransactionCanceledException");
}
