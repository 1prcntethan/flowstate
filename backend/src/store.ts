import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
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

export type TransactItem =
  | { kind: "put"; table: string; item: Item; ifNotExists?: string }
  | { kind: "delete"; table: string; key: Item; userId?: string }
  | { kind: "update"; table: string; key: Item; values: Item };

export interface Store {
  get(table: string, key: Item): Promise<Item | undefined>;
  put(table: string, item: Item, ifNotExists?: string): Promise<void>;
  update(table: string, key: Item, values: Item): Promise<void>;
  querySessions(input: QueryInput): Promise<{ items: Item[]; lastKey?: Item }>;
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
    async transact(items) {
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: items.map((item) => {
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
                return {
                  Delete: {
                    TableName: item.table,
                    Key: item.key,
                    ConditionExpression: item.userId ? "userId = :u" : undefined,
                    ExpressionAttributeValues: item.userId ? { ":u": item.userId } : undefined,
                  },
                };
              }
              const names: Record<string, string> = {};
              const values: Record<string, unknown> = {};
              const sets = Object.keys(item.values).map((field, index) => {
                names[`#f${index}`] = field;
                values[`:v${index}`] = item.values[field];
                return `#f${index} = :v${index}`;
              });
              return {
                Update: {
                  TableName: item.table,
                  Key: item.key,
                  UpdateExpression: `SET ${sets.join(", ")}`,
                  ExpressionAttributeNames: names,
                  ExpressionAttributeValues: values,
                },
              };
            }),
          }),
        );
      } catch (error) {
        if (isConditional(error) || isTransactionCancel(error)) throw new ConditionalError();
        throw error;
      }
    },
  };
}

function isConditional(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "ConditionalCheckFailedException");
}

function isTransactionCancel(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "name" in error && error.name === "TransactionCanceledException");
}
