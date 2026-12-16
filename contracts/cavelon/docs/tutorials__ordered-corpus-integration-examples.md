# Ordered corpus integration examples

> Practical source-job, host-backend and widget examples for KB orders, canonical fingerprints, target-aware polling, signed identity and conversation history.

Integrate two independent paths: a source job prepares a corpus, and a host
application lets an authenticated person ask about it. They share your stable
`external_ref`; neither needs to discover an instance-generated corpus ID.

This cookbook uses synthetic product documents and `example.org` addresses.
Configure a profile, retrieval root, answering solution and end-user identity
provider before running it. Read the
[roundtrip contract](/docs/reference/kb-order-roundtrip) for all fields and
recovery rules and the [setup walkthrough](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system)
for the dashboard settings.

## Preparation and conversation are separate paths

```mermaid
sequenceDiagram
    participant Job as Source job
    participant API as Instance
    participant Source as Source content endpoint
    Job->>API: POST full or increment (order key)
    API-->>Job: Accepted order ID and target fingerprint
    API->>Source: GET versioned bytes (optional source token)
    Source-->>API: Document bytes
    API->>API: Verify, prepare and publish atomically
    API-->>Job: Signed terminal callback, if configured
    Job->>API: GET report (order key)
    API-->>Job: Matching target completed or incomplete
```

```mermaid
sequenceDiagram
    participant Browser as Host page and widget
    participant Host as Host backend
    participant API as Instance
    participant Keys as Public JWKS endpoint
    Browser->>Host: Corpus status (host session cookie)
    Host->>Host: Authorize user for requested corpus
    Host->>API: GET order report (order key)
    API-->>Host: Readiness and gaps
    Host-->>Browser: Safe readiness summary
    Browser->>Host: Request short-lived token (host session cookie)
    Host-->>Browser: Signed end-user token
    Browser->>API: Question (chat key, end-user token, external_refs)
    API->>Keys: Read public signing keys, cached
    Keys-->>API: Public JWKS
    API->>API: Verify identity, entitlement, readiness and corpus ceilings
    API-->>Browser: Answer and citations
```

| Value | Where it belongs | Purpose |
|---|---|---|
| Chat-scoped API key | Browser widget and host backend | Select the tenant and permit chat; does not identify a person |
| `knowledge_bases.order` key | Source job and host backend only | Submit manifests and read their current reports |
| Source retrieval token | Source job and instance only | Read document bytes from the declared source |
| Private signing key | Identity provider or host backend only | Sign the authenticated person's token |
| Public JWKS | Reachable HTTPS endpoint | Let the instance verify signatures |
| `external_ref` | Source, host and widget | Stable corpus selection; never authorization by itself |

## Python: send a full target and wait for this order

Requires Python 3.11+ and `requests`. Set `CAVELON_URL` to your instance origin
and obtain `CAVELON_ORDER_KEY` through your deployment's secret store. Save the
[complete full-request example](/docs/reference/kb-order-roundtrip#1-declare-the-complete-target)
as `order.json`, adapting its identifiers, profile, retrieval descriptor and
items to your source. Every checksum must describe the exact served bytes.

```python
import json
import os
import time
from pathlib import Path
from urllib.parse import quote

import requests

def send_and_wait(order, max_wait_seconds=1800):
    origin = os.environ["CAVELON_URL"].rstrip("/")
    key = os.environ["CAVELON_ORDER_KEY"]
    ref = quote(order["external_ref"], safe="")
    url = f"{origin}/api/v1/knowledge-bases/by-ref/{ref}/order"
    headers = {"X-API-Key": key}
    response = requests.post(url, headers=headers, json=order, timeout=30)
    response.raise_for_status()
    accepted = response.json()
    order_id, target = accepted["order_id"], order["fingerprint"]
    deadline = time.monotonic() + max_wait_seconds
    while time.monotonic() < deadline:
        response = requests.get(url, headers=headers, timeout=30)
        response.raise_for_status()
        report = response.json()
        if report["order_id"] != order_id or report["fingerprint"] != target:
            raise RuntimeError("Target replaced; re-read and reconcile the source manifest")
        if report["state"] in ("failed", "superseded"):
            raise RuntimeError(f"Order ended as {report['state']}; inspect the report")
        if report["state"] in ("completed", "incomplete") and report["chat_ready"]:
            return report
        time.sleep(report.get("retry_after_seconds") or 15)
    raise TimeoutError("Wait ended; retain the accepted order and target for later polling")

if __name__ == "__main__":
    order = json.loads(Path("order.json").read_text(encoding="utf-8"))
    report = send_and_wait(order)
    print(json.dumps({"state": report["state"], "failed_items": report["failed_items"]}))
```

This example stops on HTTP refusals instead of automatically changing the
target or retrying a conflict. Inspect the structured error body and follow
the [recovery table](/docs/reference/kb-order-roundtrip#refusals-and-recovery).
Keep the accepted identity durable in a real job so a process restart resumes
polling rather than forgetting which change it is waiting for. The wait bound
is your application's choice, not an instance completion guarantee.

## JavaScript: canonical hashes and target-aware polling

Node.js 20+ supplies `fetch` and the cryptographic hash. Save this block as
`orders.mjs`. All item identities, versions and checksums must be strings.
JavaScript string ordering already compares UTF-16 code units, as the contract
requires. Explicit object-member insertion order gives the canonical ordering
for this restricted three-string shape; arbitrary JSON needs a full JCS library.

```javascript
import { createHash } from "node:crypto";

export function checksum(bytes) {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

export function fingerprint(items) {
  const identities = items.map(({ checksum, document_id, version }) => ({
    checksum, document_id, version,
  }));
  identities.sort((a, b) => a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : 0);
  return checksum(Buffer.from(JSON.stringify(identities), "utf8"));
}

export async function waitForTarget(url, headers, accepted, target, maxWaitMs = 1_800_000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Report HTTP ${response.status}: ${await response.text()}`);
    const report = await response.json();
    if (report.order_id !== accepted.order_id || report.fingerprint !== target) {
      throw new Error("Target replaced; re-read and reconcile the source manifest");
    }
    if (["failed", "superseded"].includes(report.state)) {
      throw new Error(`Order ended as ${report.state}; inspect the report`);
    }
    if (["completed", "incomplete"].includes(report.state) && report.chat_ready) return report;
    await new Promise(resolve => setTimeout(resolve, (report.retry_after_seconds || 15) * 1000));
  }
  throw new Error("Wait ended; retain the accepted order and target for later polling");
}
```

For example, save this as `submit.mjs` beside `orders.mjs`. Serve the exact
`product-note.txt` bytes at the declared source URL before running it. The
profile and retrieval root must already be configured:

```javascript
import { readFile } from "node:fs/promises";
import { checksum, fingerprint, waitForTarget } from "./orders.mjs";

const origin = process.env.CAVELON_URL;
const key = process.env.CAVELON_ORDER_KEY;
if (!origin || !key) throw new Error("Set CAVELON_URL and CAVELON_ORDER_KEY server-side");
const bytes = await readFile("product-note.txt");
const items = [{
  document_id: "DOC-1", ordnungsnummer: "1", version: "v1",
  path: "items/DOC-1.txt", media_type: "text/plain", checksum: checksum(bytes),
}];
const order = {
  kind: "full", external_ref: "catalogue-42", case_reference: "Product catalogue 42",
  manifest_version: 1, created_at: new Date().toISOString(), profile: "product-docs",
  fingerprint: fingerprint(items), items,
  retrieval: { base_url: "https://source.example.org/catalogues/42/" },
};
const url = `${origin.replace(/\/$/, "")}/api/v1/knowledge-bases/by-ref/${order.external_ref}/order`;
const headers = { "X-API-Key": key, "Content-Type": "application/json" };
const response = await fetch(url, {
  method: "POST", headers, body: JSON.stringify(order), signal: AbortSignal.timeout(30_000),
});
if (!response.ok) throw new Error(`Order HTTP ${response.status}: ${await response.text()}`);
const accepted = await response.json();
const report = await waitForTarget(url, headers, accepted, order.fingerprint);
console.log(JSON.stringify({ state: report.state, failed_items: report.failed_items }));
```

For an increment, compute the hash over the complete resulting manifest and
send its accepted predecessor as `base_fingerprint`. A changed full target
needs `expected_fingerprint`. Do not obtain either comparison from the older
generation currently answering, and do not overwrite a competing target
automatically.

## Host backend: signed identity and public JWKS

An existing identity provider can supply the JWT directly. If your host backend
issues it, authenticate the host session first. Use a stable opaque subject
from server-side identity data so the person keeps their conversation history
across logins. A pseudonym remains personal data; it is not an anonymity claim.

This Python helper uses `PyJWT[crypto]` and `cryptography`. The private key is
an RSA private-key object loaded by your deployment's key service, never sent
by a browser. Configure the same issuer, audience, algorithm and public JWKS
URL in **Settings → End-user authentication**; require authentication for a
restricted application. Replace the synthetic issuer and key ID with yours.

```python
import json
import time
import uuid

import jwt

ISSUER = "https://identity.example.org"
AUDIENCE = "cavelon-chat"
KEY_ID = "host-key-1"

def issue_chat_token(subject, groups, private_key):
    # subject and groups come only from the already authenticated host session.
    now = int(time.time())
    return jwt.encode(
        {"iss": ISSUER, "aud": AUDIENCE, "sub": subject, "iat": now,
         "exp": now + 300, "jti": str(uuid.uuid4()), "groups": list(groups)},
        private_key, algorithm="RS256", headers={"kid": KEY_ID},
    )

def public_jwks(private_key):
    public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(private_key.public_key()))
    return {"keys": [{**public, "kid": KEY_ID, "use": "sig", "alg": "RS256"}]}
```

Expose the signed token at a same-origin host route such as `/bff/chat-token`
only after verifying the current session. Return `{"token":"…"}` with
`Cache-Control: no-store`; return `401` when the session expires. Publish only
the result of `public_jwks` at your HTTPS JWKS endpoint, never the private key.
Plan rotation so old public keys remain available while their tokens can still
be valid. Identity verification and caching behavior are described in
[End-user authentication](/docs/channels/end-user-auth#enterprise-sso-oidc-passthrough).

JWT signing establishes who the person is; it does not itself grant access to
every corpus. Configure claim mapping, group access and corpus entitlements for
your policy. A `groups` claim has only the effect your instance's configured
authorization rules give it. Never copy a demonstration's unrestricted access
assumption into a restricted application.

### Bind each chat turn to one signed corpus

For a tenant dedicated to single-corpus chat, configure
`settings.chat_external_ref_claim` through **Settings › Memory & documents › KB
Order** or via
`GET` and `PATCH /api/v1/knowledge-bases/order-settings` (with `?dry_run=true`
to preview the change first; see
[Order settings route](/docs/reference/kb-management-api#order-settings-route)).
Because enabling the tenant sign-in gate requires every profile with a chosen
access mode (`mode_chosen: true`) to use `source_system`, include a
`profile_access` map setting each such profile to `{"mode": "source_system"}`
in the same `PATCH` request (legacy profiles with `mode_chosen: false` may be
omitted). Set the claim path to `external_ref` for a top-level JWT claim, or
use the existing claim-path syntax, such as `record.ref` for
`{"record":{"ref":"catalogue-42"}}`. Configure each trusted issuer for this
tenant to sign the selected reference after the host has authorized the person
for that corpus.

Send the JWT in `X-End-User-Token` and `"external_refs":["catalogue-42"]` in
every `POST /api/v1/chat`, including follow-up turns and streamed replies. The
widget sends the selection from its `external-refs` attribute. For
`GET /api/v1/chat/greeting`, send `external_refs=catalogue-42`. The claim
must be one string and match the selected reference case-sensitively. Tenant
resolution, signature verification, group access, corpus readiness, and the
profile's rules for shared reference knowledge bases still apply.

| Response | Action |
|---|---|
| `403 chat_corpus_binding_required` | Provide the verified end-user JWT for the selected corpus. Send exactly one reference on each turn. A cookie alone, a knowledge-base ID alone, an array-valued claim, and a different reference all fail the binding. For history and file reads, check the current corpus grant as well. |
| `403 akt_forbidden` | The claim matches, but the person lacks the corpus grant. Check their group access. |
| `409 conversation_knowledge_base_mismatch` | Start a new session when switching corpora or moving from an older session into bound chat. |

The policy applies to every chat key, issuer, widget and order profile on this
tenant. Before activation, confirm the issuer's claim path and that every Chat
integration on the tenant can use the single-corpus policy. Use a separate
tenant for chat that needs a different policy. A second key or profile on
the same tenant shares the setting.

Start a fresh session when enabling the policy. WebRTC and WebSocket voice
chat, contact-form submission and standalone conversation creation cannot
supply an ordered selection. Dashboard Playground and the internal Chat test
runner have no verified end-user JWT claim. Chat and dialog suites run by the
Dev Kit use that runner and cannot exercise bound Chat. Use an ordinary host
chat request with the configured end-user sign-in to check the integration.
Public widget configuration still supplies presentation and sign-in information.

In bound mode, history lists and individual message reads require the same
verified corpus and its current grant, even when the request omits a history
filter. Earlier conversations lack proof that all their turns used only this
one ordered corpus and are excluded. Paused Chat turns and parked tool
approvals need the original bound conversation, its owner, the single stored
reference and current corpus access to resume. Older work without that proof
must start again in a new bound session. Deciding such a tool approval returns
HTTP 400 and marks the approval failed.

Start the bound chat before uploading its first conversation file. The file
explorer, downloads and attachments use the order's current document selection
for shared reference knowledge bases. An empty selection exposes no documents
from that knowledge base. Downloading an original ZIP requires a complete
expansion and current access to every member, including each member's group
permissions. For a shared knowledge base with a document selection, open
permitted members individually. Readable members also remain available if
another member prevents downloading the original.

History and continuation responses refresh figure links only for currently
readable documents. Later chat turns also recheck file access before reusing a
file image. For a shared image or scanned PDF, both the upload and its linked,
readable KB document must be `ready`. During conversion or reprocessing,
fresh attachments and saved history omit the pixels until the current
conversion permits the original. A held file or a file available only as a
redacted PDF contributes no original pixels to the model. Open the permitted
redacted download to read the reviewed copy.
Personal libraries and long-term memory retain their user-level scope and may
carry information across a person's conversations.

The default mode supports unscoped chat and selection of multiple ordered
corpora. To switch back, send `settings.chat_external_ref_claim: null` on
`PATCH /api/v1/knowledge-bases/order-settings` (previewing with
`?dry_run=true` first) together with `profile_access` entries switching every
profile that has a chosen `source_system` mode to `tenant` or `groups` in the
same write (legacy profiles with `mode_chosen: false` may be omitted). This
restores ordinary history visibility. A conversation created under the binding
retains its marker. Start a fresh session for unbound turns after rollback. The
claim path belongs to the tenant's integration settings. Configure it on each
target instance alongside its identity providers. Importing an order-profile
package preserves the target's setting.

## Host page: readiness and the widget

Implement `/bff/corpora/{external_ref}/status` in your authenticated host
backend. Authorize that person for the requested source corpus before querying
the instance with the server-side order key. Return only the readiness summary
your UI needs, for example `chat_ready`, `state` and sanitized gap counts.
Do not proxy arbitrary URLs or reveal source credentials and private reports.

The UI can open an already published generation when `chat_ready` is true,
while showing that an update is in progress. If it promises the newly submitted
version is ready, use the accepted identity and completion checks above instead.

Load `chat-widget.js` from your instance. Mount the element below after the
host's status check, using a source reference selected through your authorized
application route:

```html
<script src="https://assistant.example.org/chat-widget.js"></script>
<script>
  window.getEndUserToken = async function () {
    const response = await fetch("/bff/chat-token", {
      credentials: "same-origin", cache: "no-store",
    });
    if (!response.ok) throw new Error("Sign in again to continue");
    const { token } = await response.json();
    return token;
  };
</script>
<chatbot-widget
  api-url="https://assistant.example.org"
  api-key="<chat-scoped-key>"
  external-refs="catalogue-42"
  auth-callback="getEndUserToken">
</chatbot-widget>
```

Keep the token in memory rather than persistent browser storage. A failed host
session must fail token renewal; do not keep returning an expired token. The
widget forwards it as `X-End-User-Token`. See
[Widget reference](/docs/reference/widget-reference) for token refresh and
event handling. References are not secret; changing them must still face the
instance's entitlement checks. Do not combine `external-refs` with `harness-id`.

### Conversation history belongs to the signed user

The host backend can read the current person's earlier conversations with the
chat key and that person's verified token. Supply `external_ref` to filter to
one source corpus. Treat this filter as selection, not an authorization gate.

```javascript
export async function loadHistory(origin, chatKey, endUserToken, externalRef) {
  const url = new URL("/api/v1/end-user/me/conversations", origin);
  url.searchParams.set("external_ref", externalRef);
  const response = await fetch(url, {
    headers: { "X-API-Key": chatKey, "X-End-User-Token": endUserToken },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Conversation history HTTP ${response.status}`);
  return response.json();
}
```

Use the same signed subject on each login. Do not select another person's
history by a browser-supplied `contact-id`, and do not use the order key for
conversation routes. The [Chat API](/docs/channels/chat-api) describes the
conversation resources and their response shapes.

## Callback receiver and integration checks

Use the executable Python
[signature verification example](/docs/reference/kb-order-roundtrip#callback-verification-and-delivery).
Verify the timestamp and exact raw body before parsing JSON, deduplicate on
(`order_id`, `event`) and keep polling authoritative. A callback is a wake-up
signal, not proof that a still-current target has finished.

Check both paths independently:

1. Submit a synthetic full order, wait for its own target and repeat it without creating another order.
2. Update it while its old generation answers; confirm the job waits and the UI labels the current generation honestly.
3. Exercise a failed item and show `incomplete` gaps without hiding the usable corpus.
4. Reject altered/stale callbacks; accept a duplicate without duplicate work.
5. Reject an expired host session, unknown reference and a corpus the person is not entitled to read.
6. Sign in again as the same subject and confirm conversation history remains theirs.

## Related

- [KB-order roundtrip integration contract](/docs/reference/kb-order-roundtrip) — complete fields, failure codes and recovery.
- [Ordered knowledge bases](/docs/concepts/kb-orders) — extraction, answering and corpus ceilings.
- [End-user authentication](/docs/channels/end-user-auth) — provider setup, claim mapping and group access.
- [Widget reference](/docs/reference/widget-reference) — embedding, token renewal and events.
