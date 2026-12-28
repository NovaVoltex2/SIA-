import { AfricasTalkingSmsSender } from './africastalking.sms.js';
import { PermanentDeliveryError } from './channel.types.js';

/** Never calls the real API: every test passes a mocked fetch. */
function mockFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
}

const ok = {
  SMSMessageData: {
    Message: 'Sent to 1/1 Total Cost: XAF 25',
    Recipients: [{ statusCode: 101, number: '+237650000000', status: 'Success', messageId: 'ATXid_1' }],
  },
};

describe('AfricasTalkingSmsSender', () => {
  it('posts a form-encoded request with the api key header', async () => {
    const fetchFn = mockFetch(201, ok);
    const sender = new AfricasTalkingSmsSender({ username: 'sia', apiKey: 'test-key', senderId: 'SIA' }, fetchFn);

    await expect(sender.send('+237650000000', 'SIA: hello')).resolves.toEqual({ messageId: 'ATXid_1' });

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.africastalking.com/version1/messaging');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      apiKey: 'test-key',
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    const form = new URLSearchParams(init?.body as URLSearchParams);
    expect(Object.fromEntries(form)).toEqual({
      username: 'sia',
      to: '+237650000000',
      message: 'SIA: hello',
      from: 'SIA',
    });
  });

  it('uses the sandbox API for the sandbox username, and omits an unset sender id', async () => {
    const fetchFn = mockFetch(201, ok);
    await new AfricasTalkingSmsSender({ username: 'sandbox', apiKey: 'k' }, fetchFn).send('+237650000000', 'x');
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.sandbox.africastalking.com/version1/messaging');
    expect(new URLSearchParams(init?.body as URLSearchParams).has('from')).toBe(false);
  });

  it('gives up on an invalid number, retries on an insufficient balance', async () => {
    const invalid = mockFetch(201, {
      SMSMessageData: { Recipients: [{ statusCode: 403, status: 'InvalidPhoneNumber' }] },
    });
    await expect(new AfricasTalkingSmsSender({ username: 'u', apiKey: 'k' }, invalid).send('+1', 'x')).rejects.toBeInstanceOf(
      PermanentDeliveryError,
    );

    const balance = mockFetch(201, {
      SMSMessageData: { Recipients: [{ statusCode: 405, status: 'InsufficientBalance' }] },
    });
    const error = await new AfricasTalkingSmsSender({ username: 'u', apiKey: 'k' }, balance)
      .send('+237650000000', 'x')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PermanentDeliveryError);
  });

  it('treats refused credentials as permanent and server errors as transient', async () => {
    const sender = (status: number) => new AfricasTalkingSmsSender({ username: 'u', apiKey: 'k' }, mockFetch(status, {}));
    await expect(sender(401).send('+237650000000', 'x')).rejects.toBeInstanceOf(PermanentDeliveryError);
    const error = await sender(503).send('+237650000000', 'x').catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(PermanentDeliveryError);
    expect((error as Error).message).toContain('503');
  });
});
