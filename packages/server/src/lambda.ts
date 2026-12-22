// The Lambda behind the API Gateway WebSocket API. One function takes all three routes:
// `$connect`, `$disconnect`, and `$default` (every message a device sends).

import { randomUUID } from 'node:crypto';
import {
  ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { ServerMessage } from '@dykm/engine';
import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { DynamoStore } from './dynamo-store.js';
import { GoneError, handleConnect, handleDisconnect, handleMessage, type Deps } from './handler.js';
import { secureRandom } from './random.js';
import { engine } from './real-engine.js';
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

/** Sends the event to the shared handler. Kept apart from the AWS clients so it can be tested. */
export async function route(deps: Deps, event: WebSocketEvent): Promise<LambdaResult> {
  const { routeKey, connectionId } = event.requestContext;
  switch (routeKey) {
    case '$connect':
      // Just accept. The device names its game in `hello`, so there is nothing to store yet.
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

// Made on first use and kept for the life of the container.
let store: Store | undefined;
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
      await management.send(
        new PostToConnectionCommand({ ConnectionId: connectionId, Data: JSON.stringify(message) }),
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
  };
  return route(deps, event);
}
