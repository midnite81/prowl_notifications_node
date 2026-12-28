export const Priority = {
    VeryLow: 'very_low',
    Moderate: 'moderate',
    Normal: 'normal',
    High: 'high',
    Emergency: 'emergency',
} as const;

export type Priority = (typeof Priority)[keyof typeof Priority];

export const SendOutcome = {
    Accepted: 'accepted',
    PartiallyAccepted: 'partially_accepted',
    Rejected: 'rejected',
} as const;

export type SendOutcome = (typeof SendOutcome)[keyof typeof SendOutcome];

export interface Notification {
    apiKeys: readonly string[];
    application: string;
    event?: string;
    description?: string;
    priority?: Priority;
    url?: string;
    providerKey?: string;
}

export interface RecipientResult {
    apiKey: string;
    acceptedByProwl: boolean;
    errorCode: string | null;
}

export interface SendResult {
    outcome: SendOutcome;
    httpStatus: number;
    recipients: RecipientResult[];
    errorCode: string | number | null;
    errorMessage: string | null;
    rateLimitRemaining: number | null;
    rateLimitResetAt: number | null;
}

export class InvalidResponse extends Error {
    override name = 'InvalidResponse';
}
