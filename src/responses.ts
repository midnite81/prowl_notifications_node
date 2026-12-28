import { SaxesParser } from 'saxes';
import { InvalidResponse, SendOutcome, SendResult } from './types';

function result(httpStatus: number): SendResult {
    return {
        httpStatus, outcome: SendOutcome.Rejected, recipients: [],
        errorCode: null, errorMessage: null, rateLimitRemaining: null, rateLimitResetAt: null,
    };
}

export function parseV2(status: number, text: string, keys: string[]): SendResult {
    const response = result(status);
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        if (status !== 200) return response;
        throw new InvalidResponse('Invalid V2 JSON.');
    }
    if (status !== 200) {
        if (typeof data?.code === 'string') response.errorCode = data.code;
        if (typeof data?.detail === 'string') response.errorMessage = data.detail;
        return response;
    }

    const rows = data?.notifications;
    if (!Array.isArray(rows) || rows.length !== keys.length) {
        throw new InvalidResponse('Unexpected V2 recipient count.');
    }
    let accepted = 0;
    response.recipients = rows.map((row, index) => {
        if (row?.apikey !== keys[index] || !['sent', 'error'].includes(row.status)) {
            throw new InvalidResponse('Invalid or out-of-order V2 recipient.');
        }
        const acceptedByProwl = row.status === 'sent';
        if (row.error != null && (acceptedByProwl || typeof row.error !== 'string')) {
            throw new InvalidResponse('Invalid V2 recipient error.');
        }
        if (acceptedByProwl) accepted++;
        return { apiKey: keys[index], acceptedByProwl, errorCode: row.error ?? null };
    });
    if (accepted > 0) {
        response.outcome = accepted === keys.length ? SendOutcome.Accepted : SendOutcome.PartiallyAccepted;
    }
    return response;
}

function integer(value?: string): number | null {
    if (!value || !/^[+-]?(0|[1-9]\d*)$/.test(value.trim())) return null;
    return Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function readEnvelope(text: string) {
    const parser = new SaxesParser();
    let depth = 0;
    let success: Record<string, string> | undefined;
    let error: { code: number | null; message: string } | undefined;
    let readingError = false;

    parser.on('doctype', () => { throw new InvalidResponse('Unexpected DTD.'); });
    parser.on('opentag', ({ name, attributes }) => {
        depth++;
        if (depth === 1 && name !== 'prowl') throw new InvalidResponse('Unexpected XML root.');
        if (depth !== 2) return;
        if (name === 'success') success ??= attributes;
        if (name === 'error' && !error) {
            error = { code: integer(attributes.code), message: '' };
            readingError = true;
        }
    });
    const append = (content: string) => {
        if (readingError && error) error.message += content;
    };
    parser.on('text', append);
    parser.on('cdata', append);
    parser.on('closetag', () => {
        if (depth === 2) readingError = false;
        depth--;
    });
    parser.write(text).close();
    return { success, error };
}

export function parseV1(status: number, text: string): SendResult {
    const response = result(status);
    let envelope;
    try {
        envelope = readEnvelope(text);
    } catch {
        if (status !== 200) return response;
        throw new InvalidResponse('Invalid V1 XML.');
    }
    const { success, error } = envelope;
    if (error) return { ...response, errorCode: error.code, errorMessage: error.message };
    if (status !== 200) return response;
    if (success?.code !== '200') throw new InvalidResponse('Missing V1 success confirmation.');
    return {
        ...response, outcome: SendOutcome.Accepted,
        rateLimitRemaining: integer(success.remaining),
        rateLimitResetAt: integer(success.resetdate),
    };
}
