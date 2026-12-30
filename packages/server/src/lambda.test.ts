import { describe, expect, it } from 'vitest';
import {
  isGone,
  isThrottled,
  RETRY_AFTER_MS,
  route,
  sendWithRetry,
  type WebSocketEvent,
} from './lambda.js';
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

  describe('with a site password', () => {
    const connect = (query: Record<string, string> | null) =>
      event('$connect', 'c1', { queryStringParameters: query });

    it('refuses $connect without the password, and logs nothing', async () => {
      const h = createHarness();
      const lines: string[] = [];
      const deps = { ...h.deps, log: (line: string) => lines.push(line) };
      expect(await route(deps, connect({ code: 'ABCD' }), 'goose chase')).toEqual({ statusCode: 403 });
      expect(await route(deps, connect(null), 'goose chase')).toEqual({ statusCode: 403 });
      expect(lines).toEqual([]);
    });

    it('refuses $connect with the wrong password', async () => {
      const h = createHarness();
      expect(await route(h.deps, connect({ code: 'ABCD', key: 'duck chase' }), 'goose chase')).toEqual({
        statusCode: 403,
      });
    });

    it('accepts $connect with the password, however the phone typed it', async () => {
      const h = createHarness();
      expect(await route(h.deps, connect({ code: 'ABCD', key: 'goose chase' }), 'goose chase')).toEqual({
        statusCode: 200,
      });
      expect(await route(h.deps, connect({ code: 'ABCD', key: ' Goose  Chase ' }), 'goose chase')).toEqual({
        statusCode: 200,
      });
    });

    it('lets everyone in when the password is empty', async () => {
      const h = createHarness();
      expect(await route(h.deps, connect({ code: 'ABCD' }), '')).toEqual({ statusCode: 200 });
      expect(await route(h.deps, connect({ code: 'ABCD' }), '   ')).toEqual({ statusCode: 200 });
    });

    it('still takes messages and disconnects, which only a connected device can send', async () => {
      const h = createHarness();
      const hello = event('$default', 'c1', { body: JSON.stringify({ action: 'hello', code: 'ABCD' }) });
      expect(await route(h.deps, hello, 'goose chase')).toEqual({ statusCode: 200 });
      expect(await route(h.deps, event('$disconnect', 'c1'), 'goose chase')).toEqual({ statusCode: 200 });
    });
  });

  it('hands a message on $default to the handler', async () => {
    const h = createHarness();
    const body = JSON.stringify({ action: 'hello', code: 'abcd', v: 2, create: true });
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
    const hello = JSON.stringify({ action: 'hello', code: 'ABCD', v: 2, create: true });
    await route(h.deps, event('$default', 'c1', { body: hello }));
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

describe('isThrottled', () => {
  it('knows a send the message cap refused by the error name or the 429', () => {
    expect(isThrottled(Object.assign(new Error('slow down'), { name: 'TooManyRequestsException' }))).toBe(true);
    expect(isThrottled({ name: 'LimitExceededException' })).toBe(true);
    expect(isThrottled({ $metadata: { httpStatusCode: 429 } })).toBe(true);
  });

  it('does not mistake other failures for one', () => {
    expect(isThrottled(new Error('timeout'))).toBe(false);
    expect(isThrottled({ name: 'GoneException', $metadata: { httpStatusCode: 410 } })).toBe(false);
    expect(isThrottled(null)).toBe(false);
  });
});

describe('sendWithRetry', () => {
  const throttled = () => Object.assign(new Error('Too Many Requests'), { name: 'TooManyRequestsException' });

  /** A send that fails with each of `errors` in turn, then works. */
  function flaky(errors: unknown[]) {
    const waits: number[] = [];
    let calls = 0;
    const post = async () => {
      calls += 1;
      const err = errors[calls - 1];
      if (err !== undefined) throw err;
    };
    const wait = async (ms: number) => {
      waits.push(ms);
    };
    return { post, wait, waits, calls: () => calls };
  }

  it('sends once when the send works', async () => {
    const f = flaky([]);
    await sendWithRetry(f.post, f.wait, () => 0.5);
    expect(f.calls()).toBe(1);
    expect(f.waits).toEqual([]);
  });

  it('tries again after a short wait when the cap refused the send', async () => {
    const f = flaky([throttled()]);
    await sendWithRetry(f.post, f.wait, () => 0.5);
    expect(f.calls()).toBe(2);
    expect(f.waits).toEqual([RETRY_AFTER_MS[0]]);
  });

  it('spreads each wait from half to one and a half times its length', async () => {
    const low = flaky([throttled(), throttled()]);
    await sendWithRetry(low.post, low.wait, () => 0);
    expect(low.waits).toEqual(RETRY_AFTER_MS.map((ms) => ms * 0.5));

    const high = flaky([throttled(), throttled()]);
    await sendWithRetry(high.post, high.wait, () => 1);
    expect(high.waits).toEqual(RETRY_AFTER_MS.map((ms) => ms * 1.5));
  });

  it('gives up after the last wait and passes the refusal on', async () => {
    const f = flaky(RETRY_AFTER_MS.map(throttled).concat([throttled()]));
    await expect(sendWithRetry(f.post, f.wait, () => 0.5)).rejects.toThrow('Too Many Requests');
    expect(f.calls()).toBe(RETRY_AFTER_MS.length + 1);
  });

  it('says so each time it tries again', async () => {
    const f = flaky([throttled(), throttled()]);
    let told = 0;
    await sendWithRetry(f.post, f.wait, () => 0.5, () => {
      told += 1;
    });
    expect(told).toBe(2);
  });

  it('does not retry any other failure', async () => {
    const gone = Object.assign(new Error('gone'), { name: 'GoneException' });
    const f = flaky([gone]);
    await expect(sendWithRetry(f.post, f.wait, () => 0.5)).rejects.toBe(gone);
    expect(f.calls()).toBe(1);
    expect(f.waits).toEqual([]);
  });

  it('never keeps the function waiting longer than a second in all', () => {
    expect(RETRY_AFTER_MS.reduce((sum, ms) => sum + ms * 1.5, 0)).toBeLessThan(1000);
  });
});
