import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ProwlClient, Priority, SendOutcome, InvalidResponse } from '../dist/index.js';

const a = 'a'.repeat(40);
const b = 'b'.repeat(40);
const input = { apiKeys: [a], application: 'Midnite', event: 'Complete' };
const sent = { apikey: a, status: 'sent' };
const failed = { apikey: b, status: 'error', error: 'invalid_key' };
const json = (...notifications) => JSON.stringify({ notifications });
const reply = (body, status = 200) => async () => new Response(body, { status });

test('CommonJS and ES imports expose the same default V2 client', async () => {
    assert.equal(createRequire(import.meta.url)('..').ProwlClient, ProwlClient);
    const client = new ProwlClient(async (url, init) => {
        assert.equal(url, 'https://api.prowl.app/2/add');
        assert.equal(init.method, 'POST');
        assert.equal(init.redirect, 'error');
        assert.deepEqual(init.headers, { Accept: 'application/json', 'Content-Type': 'application/json' });
        assert.deepEqual(JSON.parse(init.body), {
            apikeys: [a], application: 'Midnite', event: 'Complete', priority: 'normal',
        });
        return new Response(json(sent));
    });
    assert.equal((await client.send(input)).outcome, SendOutcome.Accepted);
});

test('V2 preserves the request order and retry key', async () => {
    const client = ProwlClient.v2(async (_, init) => {
        assert.equal(init.headers['Idempotency-Key'], 'deploy-1');
        assert.deepEqual(JSON.parse(init.body), {
            apikeys: [a, b], application: 'Midnite', event: 'Complete', priority: 'high',
            providerkey: a, description: 'Done 🚀', url: 'app:open',
        });
        return new Response(json(sent, failed));
    });
    const result = await client.send({
        ...input, apiKeys: [a, b], providerKey: a, priority: Priority.High,
        description: 'Done 🚀', url: 'app:open',
    }, 'deploy-1');
    assert.equal(result.outcome, SendOutcome.PartiallyAccepted);
    assert.deepEqual(result.recipients, [
        { apiKey: a, acceptedByProwl: true, errorCode: null },
        { apiKey: b, acceptedByProwl: false, errorCode: 'invalid_key' },
    ]);
});

test('V2 can reject every recipient with HTTP 200', async () => {
    const result = await ProwlClient.v2(reply(json({ apikey: a, status: 'error' }))).send(input);
    assert.equal(result.outcome, SendOutcome.Rejected);
    assert.equal(result.recipients[0].errorCode, null);
});

for (const [index, priority] of Object.values(Priority).entries()) {
    test('V1 form, aggregate result and limits for ' + priority, async () => {
        const client = ProwlClient.v1(async (url, init) => {
            assert.equal(url, 'https://api.prowl.app/1/add');
            assert.equal(init.headers.Accept, 'application/xml');
            assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
            assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body)), {
                apikey: a.toUpperCase() + ',' + b, priority: String(index - 2),
                application: 'Midnite', description: 'One & two', providerkey: b,
            });
            return new Response('<prowl><success code="200" remaining="0" resetdate="123"/></prowl>');
        });
        const result = await client.send({
            apiKeys: [a.toUpperCase(), b], providerKey: b, priority,
            application: 'Midnite', description: 'One & two',
        });
        assert.equal(result.outcome, SendOutcome.Accepted);
        assert.deepEqual(result.recipients, []);
        assert.equal(result.rateLimitRemaining, 0);
        assert.equal(result.rateLimitResetAt, 123);
    });
}

for (const [version, status, body, code, message] of [
    ['v1', 400, '<prowl><error code="400">A &amp; B</error></prowl>', 400, 'A & B'],
    ['v1', 200, '<prowl><error code="401">Denied</error></prowl>', 401, 'Denied'],
    ['v2', 429, '{"code":"throttled","detail":"Wait"}', 'throttled', 'Wait'],
    ['v1', 502, 'Gateway error', null, null],
    ['v2', 502, 'Gateway error', null, null],
]) {
    test(version + ' rejection ' + status, async () => {
        const result = await ProwlClient[version](reply(body, status)).send(input);
        assert.equal(result.outcome, SendOutcome.Rejected);
        assert.equal(result.httpStatus, status);
        assert.equal(result.errorCode, code);
        assert.equal(result.errorMessage, message);
    });
}

for (const [label, changes, key, version = 'v2'] of [
    ['legacy idempotency', {}, 'key', 'v1'],
    ['legacy missing text', { event: '' }, undefined, 'v1'],
    ['missing event', { event: undefined, description: 'ok' }],
    ['empty retry key', {}, ''], ['spaces', {}, 'a b'], ['newline', {}, 'a\n'],
    ['long retry key', {}, 'x'.repeat(256)], ['relative URI', { url: '/path' }],
    ['too many keys', { apiKeys: Array(1025).fill(a) }], ['no keys', { apiKeys: [] }],
    ['uppercase', { apiKeys: [a.toUpperCase()] }], ['bad provider', { providerKey: 'bad' }],
    ['empty app', { application: '' }], ['app bytes', { application: 'é'.repeat(129) }],
    ['event bytes', { event: 'x'.repeat(1025) }], ['description bytes', { description: 'x'.repeat(10001) }],
    ['url bytes', { url: 'app:' + 'x'.repeat(509) }], ['lone surrogate', { description: '\ud800' }],
    ['unknown priority', { priority: 'urgent' }],
]) {
    test('rejects before sending – ' + label, async () => {
        const client = ProwlClient[version](() => assert.fail('Unexpected fetch'));
        await assert.rejects(client.send({ ...input, ...changes }, key), TypeError);
    });
}

for (const [label, body, version = 'v2'] of [
    ['XML', '<prowl>', 'v1'], ['root', '<html><success code="200"/></html>', 'v1'],
    ['DTD', '<!DOCTYPE prowl><prowl><success code="200"/></prowl>', 'v1'],
    ['nested', '<prowl><x><success code="200"/></x></prowl>', 'v1'],
    ['JSON', '{'], ['count', json()], ['order', json(failed)],
    ['status', json({ ...sent, status: 'unknown' })], ['contradiction', json({ ...sent, error: 'bad' })],
    ['error type', json({ ...failed, apikey: a, error: 400 })],
]) {
    test('rejects malformed HTTP 200 – ' + label, async () => {
        await assert.rejects(ProwlClient[version](reply(body)).send(input), InvalidResponse);
    });
}

test('propagates transport failures', async () => {
    const failure = new Error('Offline');
    const client = new ProwlClient(async () => { throw failure; });
    await assert.rejects(client.send(input), error => error === failure);
});
