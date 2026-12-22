import { describe, expect, it } from 'vitest';
import { isGone, route, type WebSocketEvent } from './lambda.js';
import { BAD_MESSAGE } from './messages.js';
import { createHarness } from './testing/harness.js';

function event(routeKey: string, connectionId: string, extra: Partial<WebSocketEvent> = {}): WebSocketEvent {
  return {
    requestContext: {
      routeKey,
      connectionId,
      domainName: 'abc123.execute-api.us-east-1.amazonaws.com',
      stage: 'production',
    } as WebSocketEvent['requestContext'],
    isBase64Encoded: false,
    ...extra,
  };
}

describe('route', () => {
  it('accepts $connect without storing or sending anything', async () => {
    const h = createHarness();
    const result = await route(h.deps, event('$connect', 'c1', { queryStringParameters: { code: 'ABCD' } }));
    expect(result).toEqual({ statusCode: 200 });
    expect(await h.store.findConnection('c1')).toBeNull();
    expect(await h.store.getGame('ABCD')).toBeNull();
    expect(h.sent).toEqual([]);
  });

  it('accepts $connect with no query string', async () => {
    const h = createHarness();
    expect(await route(h.deps, event('$connect', 'c1', { queryStringParameters: null }))).toEqual({ statusCode: 200 });
  });

  it('hands a message on $default to the handler', async () => {
    const h = createHarness();
    const body = JSON.stringify({ action: 'hello', code: 'abcd' });
    expect(await route(h.deps, event('$default', 'c1', { body }))).toEqual({ statusCode: 200 });
    expect(h.lastView('c1').code).toBe('ABCD');
  });

  it('reads a base64 body', async () => {
    const h = createHarness();
    const body = Buffer.from(JSON.stringify({ action: 'ping' })).toString('base64');
    await route(h.deps, event('$default', 'c1', { body, isBase64Encoded: true }));
    expect(h.inbox('c1')).toEqual([{ type: 'pong' }]);
  });

  it('answers a message with no body with an error, and still returns 200', async () => {
    const h = createHarness();
    expect(await route(h.deps, event('$default', 'c1'))).toEqual({ statusCode: 200 });
    expect(h.inbox('c1')).toEqual([{ type: 'error', message: BAD_MESSAGE }]);
  });

  it('forgets the connection on $disconnect', async () => {
    const h = createHarness();
    await route(h.deps, event('$default', 'c1', { body: JSON.stringify({ action: 'hello', code: 'ABCD' }) }));
    expect(await h.store.findConnection('c1')).not.toBeNull();
    expect(await route(h.deps, event('$disconnect', 'c1'))).toEqual({ statusCode: 200 });
    expect(await h.store.findConnection('c1')).toBeNull();
  });
});

describe('isGone', () => {
  it('knows a closed connection by the error name or the 410', () => {
    expect(isGone(Object.assign(new Error('gone'), { name: 'GoneException' }))).toBe(true);
    expect(isGone({ $metadata: { httpStatusCode: 410 } })).toBe(true);
  });

  it('does not mistake other failures for one', () => {
    expect(isGone(new Error('timeout'))).toBe(false);
    expect(isGone({ name: 'LimitExceededException', $metadata: { httpStatusCode: 429 } })).toBe(false);
    expect(isGone(null)).toBe(false);
    expect(isGone('GoneException')).toBe(false);
  });
});
