// A stand-in for the DynamoDB document client that keeps items in memory. It understands only
// the commands and expressions dynamo-store.ts uses, and throws on anything else, so a change
// to the store's expressions fails loudly here instead of passing silently.

import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { DynamoStoreOptions } from '../dynamo-store.js';

type Item = Record<string, unknown>;
type Names = Record<string, string> | undefined;
type Values = Record<string, unknown> | undefined;

function conditionFailed(): Error {
  const err = new Error('The conditional request failed');
  err.name = 'ConditionalCheckFailedException';
  return err;
}

export class FakeDynamo {
  /** Items by `pk|sk`. */
  readonly items = new Map<string, Item>();
  /** Every command sent, in order. */
  readonly commands: object[] = [];
  /** Queries return this many items a page, so the store's paging gets exercised. */
  pageSize = 2;

  readonly client: DynamoStoreOptions['client'] = {
    send: (async (command: object) => this.handle(command)) as DynamoStoreOptions['client']['send'],
  };

  item(pk: string, sk: string): Item | undefined {
    return this.items.get(`${pk}|${sk}`);
  }

  private key(key: Item | undefined): string {
    if (!key) throw new Error('FakeDynamo: no key');
    return `${String(key.pk)}|${String(key.sk)}`;
  }

  private check(existing: Item | undefined, condition: string | undefined, names: Names, values: Values): void {
    if (condition === undefined) return;
    if (condition === 'attribute_not_exists(pk)') {
      if (existing) throw conditionFailed();
      return;
    }
    if (condition === 'attribute_exists(pk)') {
      if (!existing) throw conditionFailed();
      return;
    }
    const equals = /^(#\w+) = (:\w+)$/.exec(condition);
    if (equals) {
      const name = names?.[equals[1] as string];
      if (name === undefined) throw new Error(`FakeDynamo: no name for ${equals[1]}`);
      if (!existing || existing[name] !== values?.[equals[2] as string]) throw conditionFailed();
      return;
    }
    // The report count: room for one more, or one to give back. A comparison with an
    // attribute that isn't there is false, as it is in DynamoDB.
    const room = /^attribute_not_exists\((#\w+)\) OR (#\w+) < (:\w+)$/.exec(condition);
    if (room && room[1] === room[2]) {
      const held = existing?.[this.name(names, room[1] as string)];
      if (held !== undefined && !(this.number(held) < this.number(values?.[room[3] as string]))) throw conditionFailed();
      return;
    }
    const above = /^(#\w+) > (:\w+)$/.exec(condition);
    if (above) {
      const held = existing?.[this.name(names, above[1] as string)];
      if (held === undefined || !(this.number(held) > this.number(values?.[above[2] as string]))) throw conditionFailed();
      return;
    }
    throw new Error(`FakeDynamo: condition not supported: ${condition}`);
  }

  private name(names: Names, placeholder: string): string {
    const name = names?.[placeholder];
    if (name === undefined) throw new Error(`FakeDynamo: no name for ${placeholder}`);
    return name;
  }

  private number(value: unknown): number {
    if (typeof value !== 'number') throw new Error(`FakeDynamo: not a number: ${String(value)}`);
    return value;
  }

  private put(input: { Item?: Item; ConditionExpression?: string; ExpressionAttributeNames?: Names; ExpressionAttributeValues?: Values }): void {
    const key = this.key(input.Item);
    this.check(this.items.get(key), input.ConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
    this.items.set(key, structuredClone(input.Item as Item));
  }

  private handle(command: object): unknown {
    this.commands.push(command);

    if (command instanceof GetCommand) {
      const item = this.items.get(this.key(command.input.Key));
      return { Item: item ? structuredClone(item) : undefined };
    }

    if (command instanceof PutCommand) {
      this.put(command.input);
      return {};
    }

    if (command instanceof DeleteCommand) {
      const key = this.key(command.input.Key);
      const old = this.items.get(key);
      this.items.delete(key);
      return { Attributes: command.input.ReturnValues === 'ALL_OLD' ? old : undefined };
    }

    if (command instanceof UpdateCommand) {
      const { Key, UpdateExpression, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues } =
        command.input;
      const key = this.key(Key);
      const existing = this.items.get(key);
      this.check(existing, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues);
      // One SET, one ADD, or a SET and then an ADD: all the store uses. An update makes the
      // item when there is none, and ADD counts from zero when the number isn't there yet.
      const parts = /^(?:SET (#\w+) = (:\w+))?(?:(?:^| )ADD (#\w+) (:\w+))?$/.exec(UpdateExpression ?? '');
      if (!parts || (parts[1] === undefined && parts[3] === undefined)) {
        throw new Error(`FakeDynamo: update not supported: ${UpdateExpression}`);
      }
      const next: Item = { ...(existing ?? Key) };
      const changed: Item = {};
      if (parts[1] !== undefined) {
        const name = this.name(ExpressionAttributeNames, parts[1]);
        next[name] = changed[name] = ExpressionAttributeValues?.[parts[2] as string];
      }
      if (parts[3] !== undefined) {
        const name = this.name(ExpressionAttributeNames, parts[3]);
        const held = next[name] === undefined ? 0 : this.number(next[name]);
        next[name] = changed[name] = held + this.number(ExpressionAttributeValues?.[parts[4] as string]);
      }
      this.items.set(key, next);
      return { Attributes: command.input.ReturnValues === 'UPDATED_NEW' ? changed : undefined };
    }

    if (command instanceof QueryCommand) {
      const { KeyConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues, ExclusiveStartKey } =
        command.input;
      if (
        KeyConditionExpression !== '#pk = :pk AND begins_with(#sk, :prefix)' ||
        ExpressionAttributeNames?.['#pk'] !== 'pk' ||
        ExpressionAttributeNames?.['#sk'] !== 'sk'
      ) {
        throw new Error(`FakeDynamo: query not supported: ${KeyConditionExpression}`);
      }
      const pk = ExpressionAttributeValues?.[':pk'] as string;
      const prefix = ExpressionAttributeValues?.[':prefix'] as string;
      const matches = [...this.items.values()]
        .filter((item) => item.pk === pk && String(item.sk).startsWith(prefix))
        .sort((x, y) => String(x.sk).localeCompare(String(y.sk)));
      const from = ExclusiveStartKey ? matches.findIndex((item) => item.sk === ExclusiveStartKey.sk) + 1 : 0;
      const page = matches.slice(from, from + this.pageSize);
      const last = page[page.length - 1];
      const more = from + this.pageSize < matches.length;
      return {
        Items: page.map((item) => structuredClone(item)),
        LastEvaluatedKey: more && last ? { pk: last.pk, sk: last.sk } : undefined,
      };
    }

    if (command instanceof TransactWriteCommand) {
      for (const entry of command.input.TransactItems ?? []) {
        if (!entry.Put || Object.keys(entry).length !== 1) throw new Error('FakeDynamo: only Put is supported in a transaction');
        this.put(entry.Put);
      }
      return {};
    }

    throw new Error(`FakeDynamo: command not supported: ${command.constructor.name}`);
  }
}
