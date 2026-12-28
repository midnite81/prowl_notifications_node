# Prowl Notifications for Node.js

Send notifications from server-side JavaScript or TypeScript on Node.js 20 or later.
Keep recipient and provider keys on the server. Recipient results also contain keys,
so avoid logging whole results.

## Installation

From this checkout, run `npm ci` to install dependencies and build the library.
To use it locally from another project, run `npm install /path/to/prowl_notifications_node`.

## V2

```ts
import { ProwlClient, Priority, SendOutcome } from '@midnite81/prowl-notifications';

const client = new ProwlClient();

export async function notifyDeployment(apiKey: string, deploymentId: string) {
    const result = await client.send({
        apiKeys: [apiKey],
        application: 'Midnite',
        event: 'Deployment complete',
        priority: Priority.Normal,
    }, deploymentId);

    return result.outcome === SendOutcome.Accepted;
}
```

The default client and `ProwlClient.v2()` use JSON. Provide 1–1024 lowercase
40-character hexadecimal API keys, an application and an event. Optional fields
are `description`, `providerKey`, `url` (an absolute URI) and `priority`.
Application, event, description and URL limits are 256, 1024, 10000 and 512 UTF-8 bytes respectively.

The second argument is an optional idempotency key (1–255 printable ASCII
characters without spaces). Reuse it with the same notification when retrying.
The client uses a 10-second timeout and does not retry automatically.

HTTP 200 results include ordered `recipients` with `apiKey`, `acceptedByProwl`
and nullable `errorCode`. The overall `outcome` is `SendOutcome.Accepted`,
`SendOutcome.PartiallyAccepted` or `SendOutcome.Rejected`. Acceptance means
Prowl accepted the submission. Delivery happens separately.

## Legacy V1 and CommonJS

```js
const { ProwlClient } = require('@midnite81/prowl-notifications');

async function notify(apiKey) {
    return ProwlClient.v1().send({
        apiKeys: [apiKey],
        application: 'Midnite',
        description: 'Deployment complete',
    });
}
```

V1 accepts an event, description or both and rejects idempotency keys.
It returns an aggregate result with an empty recipient list. Some keys may
be invalid even on acceptance. Where available, `rateLimitRemaining` and
`rateLimitResetAt` (Unix seconds) describe the rate limit.

## Errors and testing

Request rejections return `httpStatus`, `errorCode` and `errorMessage`
(the latter two may be null). Invalid input rejects with `TypeError`,
unusable HTTP 200 responses with `InvalidResponse`, and transport failures
propagate. Both factories and the constructor accept a custom fetch function.

Run `npm test` to build and run the mocked suite without credentials.
Run `npm pack` to build a local tarball.

[MIT licence](LICENSE)

## Publishing

Push a new version tag such as `v1.2.3` or `1.2.3` to publish the tagged
commit to npm. GitHub Actions sets the package version from the tag in the
runner, builds the package and runs the tests before publishing. Stable
versions use `latest`. Prereleases such as `v1.2.3-beta.1` use `next`.

To preview a version without publishing, select **Actions → Publish to npm
→ Run workflow** and enter the proposed tag. The preview uses the selected
branch or tag as its source. npm trusts this repository’s `publish.yml`
workflow through OIDC, so no npm token is stored in GitHub.
