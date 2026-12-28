import { Notification, Priority, SendResult } from './types';
import { parseV1, parseV2 } from './responses';

export { Priority, SendOutcome, InvalidResponse } from './types';
export type { Notification, RecipientResult, SendResult } from './types';

const legacyPriority: Record<Priority, number> = {
    very_low: -2, moderate: -1, normal: 0, high: 1, emergency: 2,
};

function checkText(name: string, value: unknown, limit: number) {
    if (value === undefined) return;
    if (typeof value !== 'string' || /[\ud800-\udfff]/u.test(value)
            || new TextEncoder().encode(value).length > limit) {
        throw new TypeError(name + ' must be valid UTF-8 of at most ' + limit + ' bytes.');
    }
}

function validate(n: Notification, version: 1 | 2, idempotencyKey?: string) {
    if (!Array.isArray(n.apiKeys) || !n.apiKeys.length) {
        throw new TypeError('At least one API key is required.');
    }
    const pattern = version === 2 ? /^[a-f0-9]{40}$/ : /^[a-f0-9]{40}$/i;
    for (const key of n.apiKeys) {
        if (typeof key !== 'string' || !pattern.test(key)) throw new TypeError('Invalid API key.');
    }
    if (n.providerKey !== undefined && (typeof n.providerKey !== 'string' || !pattern.test(n.providerKey))) {
        throw new TypeError('Invalid provider key.');
    }
    if (!n.application) throw new TypeError('Application is required.');
    checkText('Application', n.application, 256);
    checkText('Event', n.event, 1024);
    checkText('Description', n.description, 10000);
    checkText('URL', n.url, 512);
    if (n.priority !== undefined && !Object.values(Priority).includes(n.priority)) {
        throw new TypeError('Invalid priority.');
    }

    if (version === 1) {
        if (idempotencyKey !== undefined) throw new TypeError('V1 does not support idempotency keys.');
        if (!n.event && !n.description) throw new TypeError('V1 requires an event or description.');
        return;
    }
    if (!n.event) throw new TypeError('V2 requires an event.');
    if (n.apiKeys.length > 1024) throw new TypeError('V2 accepts at most 1024 API keys.');
    if (n.url !== undefined && !/^[a-z][a-z0-9+.-]*:[^\x00-\x20\x7f]+$/i.test(n.url)) {
        throw new TypeError('V2 requires an absolute URI.');
    }
    if (idempotencyKey !== undefined &&
            (typeof idempotencyKey !== 'string' || !/^[!-~]{1,255}$/.test(idempotencyKey))) {
        throw new TypeError('Use 1–255 printable ASCII characters without spaces for the idempotency key.');
    }
}

export class ProwlClient {
    private version: 1 | 2 = 2;

    constructor(private readonly transport: typeof fetch = globalThis.fetch) {}

    static v1(transport?: typeof fetch) {
        const client = new ProwlClient(transport);
        client.version = 1;
        return client;
    }

    static v2(transport?: typeof fetch) {
        return new ProwlClient(transport);
    }

    async send(notification: Notification, idempotencyKey?: string): Promise<SendResult> {
        const version = this.version;
        validate(notification, version, idempotencyKey);
        const apiKeys = [...notification.apiKeys];
        const { application, event, description, url, providerKey, priority = Priority.Normal } = notification;
        const fields = { application, event, description, url, providerkey: providerKey };
        const headers: Record<string, string> = {};
        let body: string;

        if (version === 1) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
            headers.Accept = 'application/xml';
            const form = new URLSearchParams({
                apikey: apiKeys.join(','),
                priority: String(legacyPriority[priority]),
            });
            for (const [name, value] of Object.entries(fields)) {
                if (value !== undefined) form.set(name, value);
            }
            body = form.toString();
        } else {
            headers['Content-Type'] = headers.Accept = 'application/json';
            if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
            body = JSON.stringify({ apikeys: apiKeys, ...fields, priority });
        }

        const response = await this.transport('https://api.prowl.app/' + version + '/add', {
            method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(10_000),
        });
        const text = await response.text();
        return version === 1 ? parseV1(response.status, text) : parseV2(response.status, text, apiKeys);
    }
}
