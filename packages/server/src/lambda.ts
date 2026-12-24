// The Lambda behind the API Gateway WebSocket API. One function takes all three routes:
// `$connect`, `$disconnect`, and `$default` (every message a device sends).

import { randomUUID } from 'node:crypto';
import {
  ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { KEY_PARAM } from '@dykm/engine';
import type { ServerMessage } from '@dykm/engine';
import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { DynamoStore } from './dynamo-store.js';
import {
  GoneError,
  handleConnect,
  handleDisconnect,
  handleMessage,
  mayConnect,
  type Deps,
} from './handler.js';
import { secureRandom } from './random.js';
import { engine } from './real-engine.js';
import { TOPIC_ENV, snsClientFor, snsReports } from './sns-reports.js';
import type { Store } from './store.js';

/**
 * `$connect` also carries the query string from the URL the socket was opened with. The key is
 * missing when there was none, and null is allowed for here too, as REST events send it.
 */
export type WebSocketEvent = Omit<APIGatewayProxyWebsocketEventV2, 'queryStringParameters'> & {
  queryStringParameters?: Record<string, string | undefined> | null;
};

export interface LambdaResult {
  statusCode: number;
}

/**
 * Sends the event to the shared handler. Kept apart from the AWS clients so it can be tested.
 * `sitePassword` is the site's shared password, or nothing when the site has none.
 */
export async function route(deps: Deps, event: WebSocketEvent, sitePassword?: string): Promise<LambdaResult> {
  const { routeKey, connectionId } = event.requestContext;
  switch (routeKey) {
    case '$connect':
      // Anything but a 2xx here and API Gateway refuses the connection, so a device without
      // the password never gets to send a message. Refusals aren't logged: a flood of them
      // would only pay for log lines.
      if (!mayConnect(sitePassword, event.queryStringParameters?.[KEY_PARAM])) return { statusCode: 403 };
      // The device names its game in `hello`, so there is nothing to store yet.
      await handleConnect(deps, connectionId, event.queryStringParameters?.code);
      break;
    case '$disconnect':
      await handleDisconnect(deps, connectionId);
      break;
    default:
      await handleMessage(deps, connectionId, bodyOf(event));
  }
  return { statusCode: 200 };
}

function bodyOf(event: WebSocketEvent): string {
  if (!event.body) return '';
  return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
}

/** API Gateway answers 410 when the connection a message is addressed to has closed. */
export function isGone(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  return e.name === 'GoneException' || e.$metadata?.httpStatusCode === 410;
}

/**
 * API Gateway answers 429 when the stage's message cap has no room for a send right now. The
 * cap counts what the API sends out as well as what comes in, so a pile-up (a whole table
 * joining or reconnecting in the same second) can have a few sends refused.
 */
export function isThrottled(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  return (
    e.name === 'TooManyRequestsException' ||
    e.name === 'LimitExceededException' ||
    e.$metadata?.httpStatusCode === 429
  );
}

/**
 * How long to wait, in ms, before each further try of a send the cap refused. The waits are
 * short on purpose: the function is billed while it waits, so a flood of refused sends must not
 * be able to hold it open for long. Each wait is spread from half to one and a half times its
 * length so a pile-up's retries don't all land together.
 */
export const RETRY_AFTER_MS: readonly number[] = [120, 300];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a send, trying again after a short wait if the cap refused it. Other failures pass through. */
export async function sendWithRetry(
  post: () => Promise<void>,
  wait: (ms: number) => Promise<void> = sleep,
  random: () => number = Math.random,
  onRetry: () => void = () => {},
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await post();
      return;
    } catch (err) {
      const base = RETRY_AFTER_MS[attempt];
      if (base === undefined || !isThrottled(err)) throw err;
      onRetry();
      await wait(base * (0.5 + random()));
    }
  }
}

// Made on first use and kept for the life of the container.
let store: Store | undefined;
let reports: Deps['sendReport'] | undefined;
const managementClients = new Map<string, ApiGatewayManagementApiClient>();

function storeFromEnv(): Store {
  if (!store) {
    const tableName = process.env.TABLE_NAME;
    if (!tableName) throw new Error('TABLE_NAME is not set');
    const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
    store = new DynamoStore({ client, tableName });
  }
  return store;
}

/**
 * "Something broke?" reports go to the alerts topic Terraform names. Nothing is made or checked
 * until a report is sent, so a function without the topic still runs every game.
 */
function reportsFromEnv(): Deps['sendReport'] {
  if (!reports) {
    const topicArn = process.env[TOPIC_ENV];
    reports = snsReports({ client: snsClientFor(topicArn), topicArn });
  }
  return reports;
}

/**
 * Messages go back to devices through the API's own endpoint, which the event names. (If the
 * API is ever put behind a custom domain, this has to become the execute-api host instead.)
 */
function senderFor(event: WebSocketEvent): Deps['send'] {
  const endpoint = `https://${event.requestContext.domainName}/${event.requestContext.stage}`;
  let client = managementClients.get(endpoint);
  if (!client) {
    client = new ApiGatewayManagementApiClient({ endpoint });
    managementClients.set(endpoint, client);
  }
  const management = client;
  return async (connectionId: string, message: ServerMessage): Promise<void> => {
    try {
      const command = new PostToConnectionCommand({
        ConnectionId: connectionId,
        Data: JSON.stringify(message),
      });
      await sendWithRetry(
        async () => {
          await management.send(command);
        },
        sleep,
        Math.random,
        () => console.log(`[dykm] send to ${connectionId} refused by the cap, trying again`),
      );
    } catch (err) {
      if (isGone(err)) throw new GoneError(connectionId);
      throw err;
    }
  };
}

export async function handler(event: WebSocketEvent): Promise<LambdaResult> {
  const deps: Deps = {
    store: storeFromEnv(),
    send: senderFor(event),
    engine,
    now: Date.now,
    random: secureRandom,
    newPlayerId: randomUUID,
    log: (line) => console.log(line),
    // Made when a report is sent and not before: nothing about reports can stop a game's call.
    sendReport: (report) => reportsFromEnv()(report),
  };
  return route(deps, event, process.env.SITE_PASSWORD);
}
