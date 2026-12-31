# KB-order roundtrip integration contract

> KB orders from full, increment and status manifests through source retrieval, fingerprints, reports, signed callbacks and external-refs chat integration.

A source system declares the complete target state of a corpus. Cavelon
accepts that declaration, retrieves and verifies the documents, prepares a new
generation and publishes it atomically. The source system reads a report and
decides what its application offers to its users.

This reference describes the integration boundary with neutral examples. It
applies to records, catalogues, projects and other document collections. It
does not prescribe an identity provider, deployment location, model, legal
agreement or processing-time guarantee. For the guided setup, use
[Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system).
For configuration and operator inspection, use the
[Knowledge base management API](/docs/reference/kb-management-api#configure-a-tenant-for-orders).

## The roundtrip and responsibilities

```text
Source backend             Instance                 Source content endpoint
  POST full manifest ------> |
  <------ 202 + report       |
                            | ------ GET item bytes ------>
                            | <------ bytes ---------------
                            | verify, prepare, publish
  <------ signed callback --|
  GET current report ------>|
  <------ report -----------|
  browser: external-refs + chat key + end-user token ------> answering solution
```

| Participant | Responsibility |
|---|---|
| Source backend | Stable identifiers, item versions and checksums, complete manifests, conflict handling and polling |
| Source content endpoint | Serve the exact bytes of the requested version; enforce the source's access policy |
| Instance | Validate, retrieve, check checksums, retry, prepare, publish and report failures |
| Callback receiver | Verify raw bytes, reject stale signatures, deduplicate and acknowledge |
| Host application | Authenticate its users, check corpus readiness and show missing-document warnings |

Before sending an order, ask the instance operator to enable **Knowledge base
orders** for the tenant. The flag defaults to off and applies to the by-reference
order, item handover, preparation, and privacy-register endpoints. An otherwise
admissible request that reaches the disabled flag check returns
`404 unknown_knowledge_base` with `reason_code: "order_resource_disabled"`.
The tenant
needs a usable profile, configured retrieval roots, suitable quotas and, if
callbacks are used, a named target with its signing secret. The profile
configures the nine-step preparation pipeline (fetch, convert, redact, make
searchable, metadata, read, verify quotes, condense, and indexes), the
collection access mode, and the answering and retrieval setup — its dedicated
template knowledge base and managed preparation harnesses are hidden and
maintained through the profile.
The first accepted `full` creates a corpus; an order never adopts a knowledge
base someone already maintains by hand.

## Resources, authentication and conventions

All paths below are relative to the instance's HTTPS origin.

| Method and path | Purpose |
|---|---|
| `POST /api/v1/knowledge-bases/by-ref/{external_ref}/order` | Declare a full target, apply an increment or ask about a named target |
| `GET /api/v1/knowledge-bases/by-ref/{external_ref}/order` | Read the latest report without a request body or credential changes |
| `POST /api/v1/knowledge-bases/by-ref/{external_ref}/items` | Optionally supply bytes for an item already in the accepted target |
| `GET /api/v1/knowledge-bases/by-ref/{external_ref}/preparation` | Read paginated per-document reading, condensing, and index preparation state for the currently accepted target manifest (`after` is not an immutable snapshot; [details](/docs/reference/kb-management-api#preparation-state-by-external-reference)) |
| `GET /api/v1/knowledge-bases/by-ref/{external_ref}/privacy-register` | Read the privacy register of a pseudonymized corpus (`privacy_registers.read` by itself on an API key, not combined with `knowledge_bases.order`, or a signed-in dashboard person with `knowledge_bases.manage_documents`; see [Reading the register](#reading-the-register)) |

The source backend uses `X-API-Key` with a key carrying the dedicated
`knowledge_bases.order` scope. This is distinct from a browser's chat key and
from credentials used to read the source. Keep the order key server-side.
Dashboard-session callers need the corresponding knowledge-base permissions;
the dedicated source key does not grant the dashboard's order-history reads.
See [API keys and authentication](/docs/administration/api-keys-and-auth).

Requests and reports are UTF-8 JSON. Send `Content-Type: application/json` for
orders; direct item delivery uses multipart. Timestamps carry a timezone.
Checksums and fingerprints are `sha256:` followed by 64 lowercase hex digits.
An order that selects `retrieval.versioned_source` may also give an item's
checksum as `md5:` followed by 32 lowercase hex digits.
An order is limited to 8 MiB (enforced via `Content-Length` on the handler; see
[Knowledge-base order limits](/docs/reference/limits-and-quotas#knowledge-base-order-limits)),
with at most 5,000 `items` and 5,000 `removed` entries; tenant capacities may be
lower. Unknown fields are ignored. Optional fields set to `null` have the same
meaning as omitted fields.

`external_ref` is the source's stable opaque identifier: 1–120 characters from
`A-Z`, `a-z`, `0-9`, `_` and `-`. The POST body must match the path.
`case_reference` is a display label, never the technical identity. Different
corpora can share a display label; the instance disambiguates their names.

An optional request `X-Request-Id` is reflected in error-body `request_id`.
The response's `X-Request-ID` is independently generated by the instance for
audit correlation; do not expect it to equal the supplied value.

## Order request

| Field | Type and bound | Use |
|---|---|---|
| `kind` | `full`, `increment`, `status` | Required |
| `external_ref` | URL-safe string, 1–120 | Required; same as path |
| `case_reference` | string, 1–120 | Required display label |
| `manifest_version` | integer ≥ 1 | Required, informational; never a concurrency token |
| `created_at` | timezone-aware timestamp | Required |
| `fingerprint` | SHA-256 fingerprint | Required target after this request |
| `profile` | string, at most 120 | Optional on `full`; otherwise use the tenant default |
| `expected_fingerprint` | fingerprint | Required when a `full` changes a known target |
| `base_fingerprint` | fingerprint | Required on `increment` |
| `retrieval` | descriptor below | Supply on `full` and `increment` for source fetching; optional on `status` |
| `callback` | descriptor below | Optional on `full` and `increment` |
| `items` | array of manifest items | Supply the complete list on `full` (`[]` for an empty target); additions/replacements on `increment` |
| `removed` | array of document identifiers | Optional on `increment` |
| `privacy_register_from` | URL-safe string, 1–120 | Optional on the `full` that creates a corpus: the `external_ref` of the corpus this one replaces, whose privacy register it takes over unless the new corpus anonymizes. See [Privacy register](#privacy-register) |
| `references` | array of `{knowledge_base_id, document_ids}`, at most 20 | Optional on `full` and `increment`: per shared reference knowledge base, the documents a conversation about this corpus may read. Not part of the fingerprint. See [Reference documents](#reference-documents) |

Send `items: []` for a removal-only increment. A missing or null item list is
also treated as empty; on `full` it therefore declares an empty target.

A `status` body carries the six required common fields. It must not carry
`items`, `removed`, `profile`, `callback`, `base_fingerprint`,
`expected_fingerprint`, `privacy_register_from` or `references` with non-null values. A supplied retrieval descriptor
can refresh credentials only for the already bound source address.

### Manifest item

| Field | Type and bound | Use |
|---|---|---|
| `document_id` | string, 1–120 | Required, stable unique item identity within this corpus |
| `ordnungsnummer` | string, 1–40 | Required source reference or sequence label; not identity |
| `path` | string, 1–2,048 | Required relative path by default. Omit it when the order selects `retrieval.versioned_source`. |
| `version` | string, 1–40 | Required source version |
| `checksum` | SHA-256 checksum, or MD5 with `retrieval.versioned_source` | Required hash of the bytes the source will serve |
| `media_type` | string, 1–255 | Required media type |
| `title` | string | Optional display title |
| `document_type` | string, at most 255 | Optional source terminology |
| `folder` | string, at most 255 | Optional source grouping |
| `pages` | integer ≥ 1 | Optional, permits a size check before retrieval |
| `redaction` | `source_redacted`, `derived` or null | Optional. `source_redacted`: the source system built this item only from outputs that are already redacted; a corpus with privacy on does not redact it again. See [Items derived from redacted outputs](#items-derived-from-redacted-outputs). `derived`: the source system built this item from the corpus; it is redacted with the corpus's privacy register but adds nothing to it. See [Items built from the corpus](#items-built-from-the-corpus) |

`ordnungsnummer` is the established wire name for a source's ordinal or
reference label. Use it unchanged for compatibility; its value need not be
German or belong to a particular industry. `document_id` is the identity.
Item IDs must be unique, and an increment cannot both supply and remove one
ID. Paths must not be absolute URLs, start with `/` or contain `..` traversal.
Invalid text such as NUL or unpaired Unicode surrogates is refused.

The fetcher checks the resolved HTTPS origin and directory again for every
stored path, before sending a bearer. Ordinary nested paths and UTF-8 filenames
with percent-encoded characters are supported. A stored path with malformed
escapes, ambiguous separators or a second layer of URL escaping is refused
before the request. The item report records a permanent `unreachable` failure.

### Retrieval and callbacks selected by the order

The default retrieval descriptor requires `retrieval.base_url`, an unambiguous HTTPS directory
equal to or below a retrieval root configured for the tenant, on the same host
and port and at a path-segment boundary. For example, root
`https://source.example.org/catalogues/` admits
`https://source.example.org/catalogues/42/`, but not `/catalogues-other/`.
URLs containing credentials, queries, fragments, traversal or ambiguous
encoding are refused. A corpus stays pinned to its original base URL.

`retrieval.token` and timezone-aware `retrieval.expires_at` are independently
optional. Without a token, no `Authorization` header is sent. Without an
expiry, the instance does not age the access out. This does not configure
mutual TLS or another access mechanism; the source and deployment must already
provide whichever protection they require. The source address is still checked.

A **present** `retrieval` block replaces the credentials: omitting its token
clears an existing token. Omitting the **whole block** on `status` leaves the
binding alone. Refresh an expired credential with `kind: "status"`, the
current target fingerprint and the same base address. A stale target or changed
address is refused before credentials change.

`callback.target` is a configured name, not a URL. Optional `callback.events`
selects events from the terminal `completed`, `incomplete`, `failed`,
`superseded` and from `privacy_rechecked` (a privacy recheck, see
[Privacy register](#privacy-register)); the default is all of them. Configure
the receiver and signing secret before use.

### Fetch by document ID and version

For a source serving immutable revisions, set `retrieval.versioned_source` to an
exact key in the tenant's `kb_orders.retrieval_sources`. For example, configure
`library` as `https://files.example.org/library/` and send
`"retrieval": {"versioned_source": "library"}` on the order. Include any
required `token` and `expires_at` in that descriptor. Omit `retrieval.base_url`
and every `items[].path`. With `document_id` equal to `Field guide` and
`version` equal to `2+1`, the instance requests
`GET /library/Field%20guide/2%2B1` from the configured host.

Send literal values. The instance encodes each value as one UTF-8 URL segment.
The named form accepts the following fixed character ranges for both identifiers.

| Characters | Inclusive Unicode code points |
|---|---|
| ASCII space and visible ASCII | U+0020–U+007E, excluding slash, backslash, percent and semicolon |
| Latin text, phonetic characters and combining accents | U+00A1–U+00AC, U+00AE–U+036F |
| Greek and Cyrillic text | U+0386, U+0388–U+038A, U+038C, U+038E–U+03A1, U+03A3–U+052F |
| Numero sign | U+2116 (`№`) |
| Kana, unified Han ideographs and Hangul syllables | U+3041–U+3096, U+30A1–U+30FF, U+4E00–U+9FFF, U+AC00–U+D7A3 |

The complete segments `.` and `..` are reserved. For identifiers outside this
repertoire, use the existing order form with an explicit relative `path`.
Identifier spelling is preserved, including combining accents. The source must decode each segment
once and authorize the requested revision within the scope of the supplied
credential. Configure distinct source directories or scope access at the
source when document IDs are local to a collection.

Serve the bytes with the document's declared media type. For example, a PDF
item requests `Accept: application/pdf`. The conversion pipeline uses the
returned type to select a filename suffix. A download service that only
offers `application/octet-stream` should also offer the declared type.
Send `Content-Length` when available. The instance enforces the byte limit
while streaming, including when that header is absent.

The source must assign a new version whenever the bytes change and serve
identical bytes for each replay of a revision. Keep a revision available while
its target may still need fetching, including delays for retry, credential
renewal and recovery. Retain older bytes longer if your integration can
resubmit those targets. Source `401` and `403` responses permit credential
refresh, `404` is permanent, and `429` and `5xx` responses use bounded retries.
The source retry budget is six attempts with exponential backoff. A later
`Retry-After` on a transient response extends the wait. Only failures of the
source count: a wait for a renewed credential, for storage or for the
instance's own recovery uses up none of the six. While no order has supplied a
source address, each try counts.
Fetch failures appear under `failed_items` as `unreachable`.
A file that arrives but cannot be converted is fetched again while its order is
open, at most six more times. A new order that still names it starts over. This
count and the source retry budget are separate: neither uses up the other.

Both order shapes require `items[].checksum`. The source can compute SHA-256
once when it stores a revision and reuse the digest on subsequent manifests.
A source that keeps only an MD5 digest per revision can send that instead in
the named form, as `md5:` followed by 32 lowercase hex digits. The order with an
explicit `path` refuses `md5:` with `400 malformed_request`, and so does an
increment in that form on a target that still names an MD5 item. Each item names
one algorithm, and a manifest may mix them. The instance hashes the received
bytes with the item's algorithm and compares them with that expected digest
from the authenticated order before conversion or indexing. A mismatch is a
permanent `checksum_mismatch`. Hashing only the first download would record
what arrived without detecting a wrong first response. The fingerprint takes
the checksum exactly as sent, so switching an item between SHA-256 and MD5
changes the target even when its bytes stay the same.

The named source uses the same three-field fingerprint described below, even
for an empty target. Existing manifests retain their saved paths. A full
replay can update paths at the same fingerprint. An increment changes the
paths of the items it supplies. A status refresh can use either descriptor
for the exact bound address. Changing or removing a source name affects
future descriptors. Accepted work keeps its stored address and credential.
Revoke the credential at the source to withdraw access immediately.
The optional direct upload endpoint still takes
ordinary manifest metadata including the concrete relative `path`, with the
item's checksum as the accepted target names it, MD5 included.

## Fingerprints, retries and concurrent changes

For every item, retain **only** `document_id`, `version`, `checksum`. Sort
items by `document_id` in UTF-16 code-unit order. Serialize the resulting array
with RFC 8785 JSON canonicalization, encode as UTF-8 and hash those bytes.
For this restricted shape, all object keys and all values are strings, so the
following implementation produces the canonical representation:

```python
import hashlib
import json

def fingerprint(items):
    identities = [
        {"checksum": item["checksum"], "document_id": item["document_id"], "version": item["version"]}
        for item in items
    ]
    identities.sort(key=lambda item: item["document_id"].encode("utf-16-be"))
    canonical = json.dumps(identities, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()
```

The fingerprint of an increment covers the **whole resulting manifest**, not
only its delta. Apply replacements/additions and removals to the accepted
manifest first. The instance independently derives the target fingerprint.

| Rule | Consequence |
|---|---|
| Same full target | Returns the existing order; creates no second order, even while it runs |
| Changed full target | Must name the last accepted target in `expected_fingerprint` |
| Increment | Must name the last accepted target in `base_fingerprint` |
| Concurrent change | A stale comparison is `409` with `current_fingerprint`; re-read and reconcile |
| Stale status target | `409 target_fingerprint_mismatch`; no credential update |

The comparison is against the last **accepted** target, which may differ from
the generation currently answering. A valid new order supersedes outstanding
work for the previous target. An item whose bytes arrive only after that is kept
for the order that is running then, and discarded when none is: it never becomes
searchable on its own. A matching fingerprint does not prove that all
preparation is finished. `manifest_version` does not decide ordering.

Titles, paths, source labels, folders and page counts are outside the hash.
Their stored manifest values follow the latest delivery, even at the same
fingerprint. A corrected number, title, document type, folder or page count of
an unchanged document is carried on after the response, or after the order ends
for a new target: to the name shown in citations and lists, to the metadata
fields that take it from the source, and to the group and collection summaries
that can name it. Nothing is fetched, converted or read again, but rewriting
summaries uses model tokens. The response reports the target, not this
follow-up. Until a summary is written again, its status says that it is older
than the collection. Fields an editor set by hand stay. For a change of the
content itself, raise the item's `version`. A path correction alone can update a later fetch
without causing reprocessing; replaying an older manifest can restore its old
non-fingerprint values.

## Worked roundtrip

These synthetic requests use a single text document whose bytes are
`Product note` followed by a newline. Hash the actual bytes in your own source;
the example's checksum is not a substitute for that calculation.

### 1. Declare the complete target

Send this body to `POST /api/v1/knowledge-bases/by-ref/catalogue-42/order` with
the order key. `product-docs` and `source-events` must already be configured.

```json
{
  "kind": "full",
  "external_ref": "catalogue-42",
  "case_reference": "Product catalogue 42",
  "manifest_version": 1,
  "created_at": "2026-10-09T08:00:00Z",
  "profile": "product-docs",
  "fingerprint": "sha256:b4061a0d4c939237579717f0d4e078c7ef778df9549ea9a61834622cf5f86f2e",
  "retrieval": {
    "base_url": "https://source.example.org/catalogues/42/"
  },
  "callback": {
    "target": "source-events"
  },
  "items": [
    {
      "document_id": "DOC-1",
      "ordnungsnummer": "1",
      "path": "items/DOC-1.txt",
      "version": "v1",
      "checksum": "sha256:714c3ec45729e08f2e52ac97ca2508aa6c407cf8ac0a6dbc982294d470d37fde",
      "media_type": "text/plain",
      "title": "Product note"
    }
  ]
}
```

`202` means accepted, including a request queued behind other work. `200` means
this target was already completed or incomplete. A repeated full request can
still return `202` with the same `order_id` while that order runs.
Retain the returned `order_id` and your target `fingerprint`.

### 2. Retrieve and prepare

The instance retrieves `https://source.example.org/catalogues/42/items/DOC-1.txt`,
checks its bytes against `checksum`, converts/indexes it and performs the
extraction configured by the profile. A retrieval token, if supplied, is sent
as `Authorization: Bearer …`. Destination and redirect checks remain in force;
an order does not authorize retrieval from a different host.

### 3. Poll the accepted target to completion

`GET /api/v1/knowledge-bases/by-ref/catalogue-42/order` returns the latest
report. For **your target to finish**, require the accepted order identity,
matching fingerprint and terminal `completed` or `incomplete`, as well as
`chat_ready`. This predicate is suitable for a polling loop:

```python
def target_is_ready(report, order_id, target):
    return (
        report["order_id"] == order_id
        and report["fingerprint"] == target
        and report["state"] in ("completed", "incomplete")
        and report["chat_ready"]
    )
```

Stop and reconcile if the latest report belongs to a newer order. Handle
`failed` and `superseded` explicitly, bound the wait, and respect
`retry_after_seconds` when supplied. Do not wait forever for a success state.
`chat_ready: true` **alone** means a corpus can answer; during an update it can
still be answering from its previous published generation.

### 4. Receive a signed terminal notification

The configured receiver gets a JSON envelope with `event`, `order_id`,
`external_ref`, `case_reference`, `fingerprint`, `occurred_at` and the full
`report`. Correlate it with the order and target; an old order's `superseded`
notification can arrive after the new one was accepted. Poll the latest report
to establish current state. Callback signing and delivery are specified below.

### 5. Apply a change

The next synthetic version contains `Updated product note` followed by a
newline. Send this complete increment request to the same endpoint:

```json
{
  "kind": "increment",
  "external_ref": "catalogue-42",
  "case_reference": "Product catalogue 42",
  "manifest_version": 2,
  "created_at": "2026-10-09T09:00:00Z",
  "fingerprint": "sha256:693448e9e98a16eea29eff946af095650ad8583488791e8eeee0000c3b5de083",
  "retrieval": {
    "base_url": "https://source.example.org/catalogues/42/"
  },
  "items": [
    {
      "document_id": "DOC-1",
      "ordnungsnummer": "1",
      "path": "items/DOC-1.txt",
      "version": "v2",
      "checksum": "sha256:0f670db9de6bc87734bd0f729c50c84370f9a76fe6cc98b5be99c21f3b4feaae",
      "media_type": "text/plain",
      "title": "Product note"
    }
  ],
  "base_fingerprint": "sha256:b4061a0d4c939237579717f0d4e078c7ef778df9549ea9a61834622cf5f86f2e",
  "removed": []
}
```

If another sender already changed the target, re-read/reconcile the source's
complete desired manifest and send a `full` with `expected_fingerprint` set to
the current accepted target. Recompute its target hash. Do not blindly retry
the stale increment or silently drop someone else's changes.

To retire an item, omit it from the next complete manifest or put its ID in an
increment's `removed` array. It stops answering when the new generation is
published. Item retirement is not deletion of the corpus or proof that its
original bytes were erased; retention and administrative corpus withdrawal are
separate operations. To withdraw the entire ordered knowledge base
administratively, call
`DELETE /api/v1/knowledge-bases/{kb_id}` (by default `delete_conversations=false`
preserves conversations and returns `409` if any still reference the KB;
cascading conversation deletion on an ordered corpus requires
`?delete_conversations=true` and `conversations.delete`, and cleanup may return
`202 Accepted`). See [Ordered knowledge bases](/docs/concepts/kb-orders) and
[Delete a knowledge base](/docs/reference/kb-management-api#delete-a-knowledge-base).

## Reports and publication states

| Field | Meaning |
|---|---|
| `order_id`, `external_ref`, `case_reference` | Order identity, source identity and display label |
| `knowledge_base_id` | Stable instance identifier for diagnostics; the host can keep using `external_ref` |
| `fingerprint` | The accepted target described by this report, not proof that it has been published |
| `state` | The order's lifecycle below |
| `chat_ready` | Whether the corpus has an answering published generation |
| `difference` | Counts `new`, `changed`, `removed`, `unchanged` |
| `progress` | Counts `done` and `total`; the work represented by this order |
| `estimated_completion`, `estimate_quality` | Estimate or null, with `measured`, `estimated` or `unknown`; not a deadline guarantee |
| `failed_items` | Item ID, source label, `reason` and `permanent`. A long document stored in several parts is listed when one part failed for good |
| `retry_after_seconds` | Polling delay when the instance is shedding load, or null |
| `profile.profile`, `profile.extraction`, `profile.extraction_skipped_reason` | Profile slug, extraction (`scheduled`/`none`) and an optional skip reason recorded for this order |
| `profile.answer_harness_source` | Current answering selection: `profile`, `tenant_default` or `tenant_harness`; see the timing and availability rules below |
| `references` | Only on a corpus whose orders declared [reference documents](#reference-documents): per reference knowledge base its `knowledge_base_id`, the `document_ids` a conversation may read, and `unresolved_document_ids`, those of them the knowledge base does not hold (never uploaded or deleted since), which read nothing. Describes the corpus, not the order |
| `source_redacted` | Only when this order's manifest has items with `redaction: source_redacted`: their `document_id`s. The platform did not redact them; see [Items derived from redacted outputs](#items-derived-from-redacted-outputs) |
| `privacy.register_revision`, `privacy.items`, `privacy.warnings` | Only on a corpus with a privacy register (one that pseudonymizes, or took one over): the register's revision, and every item redacted with it or waiting to be, with `document_id` (the manifest's), `knowledge_base_document_id`, `state` (`privacy_queued`, `privacy_recheck` or `privacy_redacted`) and `privacy_revision`, the register revision of its current redaction, plus `rechecks` and `last_recheck`, the privacy rechecks that redacted it again. Waiting items come first, in the order they will be redacted. `warnings` lists each item declared `redaction: derived` whose redaction found what the register does not hold (`code: derived_unregistered`, with `found` counting them by category); empty when there is none. Describes the corpus, not the order; see [Privacy register](#privacy-register) |

No extraction is a valid profile choice. Its skip reason is
`no_extractor_harness` or `no_facet_columns`.

The answering selection is derived from the **current configuration for the
corpus's profile** whenever a report is assembled, including reports about old
or superseded orders:

| `answer_harness_source` | Selection |
|---|---|
| `profile` | The profile explicitly names an answering solution |
| `tenant_default` | The profile names none; `kb_orders.default_answer_harness` selects the tenant's KB-order fallback |
| `tenant_harness` | Neither is configured; use the tenant's default solution |

This field is not a snapshot of the selection at order acceptance. Changing
an answering binding changes subsequent polling reports without creating a
new order; a removed profile uses the tenant's fallback levels. Extraction
fields continue to describe the accepted order. The selection level does not
prove availability: a named solution can later become unavailable, and a
tenant can have no default solution yet. Inspect the profile's verdict in
**Settings → KB Order** or the profile inspection resource for availability.
An unavailable answering solution does not prevent reading order status.

A callback contains the selection when its event report was assembled.
Delivery retries keep that stored report; poll again for the current
configuration. Older stored callbacks can omit `answer_harness_source` (or
carry null), so consumers must accept both when reading historical events.

| State | Terminal? | Meaning |
|---|---|---|
| `accepted` | No | Accepted, not yet started |
| `in_progress` | No | Retrieving and preparing |
| `completed` | Yes | Target published, every item succeeded; `chat_ready: true` |
| `incomplete` | Yes | Target published with permanently failed items; `chat_ready: true` |
| `failed` | Yes | Target could not be prepared; an older answering generation can remain |
| `superseded` | Yes | Another accepted target replaced this order; readiness remains that of the corpus |

`incomplete` is answerable, but the application should show its gaps. A
completely unsuccessful update must not withdraw a previously useful answering
generation. The published generation changes atomically after preparation
settles; readers do not see a half-built target.

Per-item failure reasons are `unreachable`, `checksum_mismatch`,
`unsupported_media_type`, `too_large`, `scan_unreadable`, `conversion_failed`,
`platform_error`, `retrieval_credential_expired`. These are **not** order
refusal codes. A permanent source/content failure requires correction and a
new item version. Escalate `platform_error` to the instance operator rather
than changing a valid source. `retrieval_credential_expired` is non-permanent:
refresh credentials for the same source and current target using `status`.

`conversion_failed` and `scan_unreadable` say that the file arrived and could
not be read. Their `permanent` depends on whether the failed document is still
in the corpus:

- `true` while an order runs and after it ended `incomplete`: the document is
  there and stays failed. Correct the file and send it as a new item version. A
  running order may still repeat the fetch on its own and drop the entry.
- `false` after an order ended `failed`: the document was discarded with the
  order. A new order that names the same version fetches the file again. Until
  that fetch, its reports, including the `202` answer, still carry the entry.

## Callback verification and delivery

```http
Content-Type: application/json; charset=utf-8
X-Cavelon-Signature: t=<unix-seconds>,v1=<lowercase-hex-hmac>
X-Cavelon-Delivery: <fresh-identifier-per-attempt>
```

The signature is `HMAC-SHA256(secret, ASCII(timestamp) + b"." + raw_body)`.
Verify the exact received bytes before parsing or reformatting JSON, compare
in constant time and reject timestamps outside your tolerance (five minutes
is recommended). For example:

```python
import hashlib
import hmac
import time

def verify_callback(raw_body, header, secret, tolerance=300):
    try:
        parts = dict(part.split("=", 1) for part in (header or "").split(","))
        timestamp = parts["t"]
        if abs(time.time() - int(timestamp)) > tolerance:
            return False
        expected = hmac.new(
            secret.encode("utf-8"), timestamp.encode("ascii") + b"." + raw_body,
            hashlib.sha256,
        ).hexdigest()
        return hmac.compare_digest(expected.encode("ascii"), parts["v1"].encode("ascii"))
    except (KeyError, ValueError, UnicodeError):
        return False
```

Delivery can fail or arrive more than once. Deduplicate durably on **(`order_id`, `event`)**,
and for `privacy_rechecked` on **(`order_id`, `event`, `recheck_id`)**: one order
can see several rechecks. `X-Cavelon-Delivery` changes per attempt and is not a
deduplication key. Return
a `2xx` after safely accepting the event; its response body is not inspected.
An event that matches the order's callback selection is queued with its
first attempt due immediately. It runs when a worker picks it up.
Timeouts and non-`2xx` responses are
retried across **8 retry intervals** starting at **2 min** (2 min, 10 min,
30 min, 1 h, 2 h, 4 h, 8 h, 8 h — **9 total attempts** across **23 h 42 min**
of scheduled waits). The HTTP client uses a 10-second timeout. A removed target
or missing signing secret is recorded as `unroutable` with no retries.
Polling remains authoritative even when all callback attempts fail.

## Refusals and recovery

The order integration returns the nested envelope `{"error":{"code":"…","message":"…"}}`
(distinct from framework HTTP errors), optionally including `reason_code` (on
profile-related refusals, capacity/existence refusals, and
`order_resource_disabled`), `field`, `current_fingerprint`, and the caller's
`request_id`. On `POST /by-ref/{external_ref}/items`, the same
`404 unknown_knowledge_base` with `order_resource_disabled` covers an unknown
reference and disabled orders for the tenant, so check the reference first,
then the tenant's **Knowledge base orders** setting.
`GET /by-ref/{external_ref}/preparation` distinguishes an unknown reference
from a disabled flag. Branch on `error.reason_code` when present and fall back to
`error.code`. For framework responses without a nested error, check `code`
or `detail.code` and use the HTTP status when neither is present. For the published `x-reason-codes`
discovery catalog and tool integration routes, see
[KB Management API → Error envelope and reason codes](/docs/reference/kb-management-api#error-envelope-and-reason-codes);
for every enforced numeric cap, see
[Limits and Quotas → Knowledge-base order limits](/docs/reference/limits-and-quotas#knowledge-base-order-limits).

| HTTP | Codes | Action |
|---|---|---|
| 400 | `malformed_request`, `missing_field` | Correct the request; do not retry unchanged |
| 401 / 403 | Authentication or permission refusal | Correct the credential or scope. The framework response can contain only `detail` |
| 404 | `unknown_knowledge_base` | Check the reference and installation feature enablement |
| 401 | `end_user_not_verified` | A register read sent an end-user token or session that could not be verified; send a valid one, or none for a read without an end user |
| 409 | `external_ref_mismatch`, `item_not_in_manifest` | Correct path/body or item/accepted-target mismatch |
| 409 | `target_fingerprint_mismatch`, `base_fingerprint_mismatch`, `expected_fingerprint_required`, `expected_fingerprint_mismatch` | Re-read the target and reconcile using the appropriate comparison field |
| 409 | `order_superseded` | Another request won; read the current target before deciding to submit again |
| 409 | `profile_conflict`, `retrieval_source_changed` | An order cannot rebind the existing corpus's profile or source |
| 409 | `tenant_capacity_exhausted` | Ask the instance operator to resolve capacity before resubmitting |
| 409 | `case_reference_exhausted`, `knowledge_base_exists` | Naming/collision refusal; the latter can be retried unchanged |
| 409 | `privacy_register_busy` | The corpus named by `privacy_register_from` is still redacting; resend once none of its documents is processed |
| 404 / 422 | `privacy_register_source_unknown` | `privacy_register_from` names no corpus of this tenant, or the corpus the order creates |
| 422 | `reference_knowledge_base_unknown` | An entry of `references` names no knowledge base of this tenant, or an ordered corpus; `field` names the entry |
| 413 | `payload_too_large` | Reduce the request size within the target-state rules |
| 422 | `fingerprint_not_derivable`, `duplicate_document_id`, `unexpected_field`, `invalid_item_path` | Correct the manifest or request shape |
| 422 | `retrieval_source_not_allowed`, `callback_target_unknown` | Correct tenant configuration or the selected destination |
| 422 | `profile_required`, `profile_unknown`, `profile_invalid`, `profile_extractor_unavailable`, `profile_vision_model_unavailable`, `profile_answer_harness_unavailable` | Correct the profile and its active dependencies |
| 415 / 422 | `unsupported_media_type` / `checksum_mismatch` | Direct-item delivery format or byte checksum is invalid |
| 429 / 503 | `rate_limited` or `RATE_LIMIT_EXCEEDED` / `not_accepting` | **Not accepted**. Resend after the `Retry-After` header |
| 503 | `service_unavailable` on a preparation report | The server could not finish the findings check in time or could not establish access. The order is unchanged and completeness is unknown. Wait briefly and request the report again. |
| 500 | `internal_error` | Escalate to the instance operator and retry with the same target identity |

A `202` with `retry_after_seconds` is already accepted; poll it. A `429` or
`503 not_accepting` is not accepted; resubmit later. A request timeout is
ambiguous: use the report and idempotent full-target retry to establish whether
acceptance happened. Do not split a full manifest into several smaller `full`
orders: each would declare the others absent. Use valid increments with their
own resulting target fingerprints when staging a large change.

## Privacy register

A corpus whose profile **pseudonymizes** keeps **one privacy register**: the
register of the people, organizations, addresses and numbers its documents
named, with the placeholder each received. Every document of the corpus is
redacted with it, so a person found in the complaint keeps her placeholder in
every annex, and a new person counts on from the highest number. A name that
only one document marks as a name (with title and role) is also taken out of
the other documents the register reaches.

- **One redaction at a time.** Two redactions from the same register would give
  two different people the same number, so the documents of such a corpus are
  redacted one after the other, in order of arrival. Only the redaction waits:
  reading the redacted PDF, tables, picture descriptions and indexing run in
  parallel as before, and a document held for privacy review does not hold up
  the next one. While an item waits, the report lists it under `privacy.items`
  with the state `privacy_queued`. Other corpora never wait. A redaction that
  fails leaves the register as it was.
- **Only pseudonymize.** A corpus that **anonymizes** keeps no register: each
  document is redacted on its own and in parallel, nothing maps a placeholder
  to a name during or after the redaction, and placeholders count from 1 in
  each document, so the same person may carry different numbers in different
  documents. Its report has no `privacy`
  section. The register is never given to an agent; the ordering system reads
  it as described in [Reading the register](#reading-the-register).
- **Placeholders are never reused.** Deleting a document does not free its
  placeholders. Deleting the corpus deletes its register.
- **Older documents are rechecked.** When a redaction adds entries or new ways
  of writing one, the corpus's older documents are checked against them once
  its queue is empty (after a batch upload once, not after each document): an
  entry, or a part of one, that still stands in a document's redacted text
  gets that document redacted and converted again through the queue with the
  current register. So are the documents whose hint at a shared surname would
  be incomplete, and the older documents of a person whose surname alone is
  shared from now on. The check reads the redacted text only, not the
  original: a name a scan's OCR read differently stays where it is. While a
  document is redacted again its item has the state `privacy_recheck`; once
  its new redacted PDF, tables and text are stored, its `privacy_revision` is
  higher than before. Fetch its files again when it rises.
- **A name found is taken out where it stands.** A document whose redacted
  text still holds a name of the register, and no other reason to be redacted
  again, is not converted again from its original: the name is taken out of
  its stored redacted PDF (a scan's pages are read again by OCR, and checked
  again afterwards), text, tables, Word file and report, and only the parts of
  its text that changed are indexed anew. Where that cannot take every place,
  for instance a name printed in a picture, the document is converted again in
  full, as before. Either way its `privacy_revision` rises; the recheck's
  `path` says which way it went.
- **A recheck is notified.** When every document of a recheck run is converted
  again (or failed), the corpus's latest order gets a signed `privacy_rechecked`
  callback, finished order or not, if it named a callback target and did not
  leave the event out of `callback.events`. Its body carries `event`,
  `order_id`, `recheck_id`, `external_ref`, `case_reference`, `fingerprint`,
  `occurred_at`, the report, and `rechecked`: per document `document_id` (the
  manifest's), `knowledge_base_document_id`, `reason` (`found`, `hint` or
  `surname`), `state` (`redacted` or `failed`), `revision` and, for a
  redacted one, `path` (`in_place` or `converted`, as in the report).
- **The report keeps each recheck.** Without a callback, poll the report: each
  item of `privacy.items` lists under `rechecks`, oldest first, every recheck
  that stored a new redaction of it, and repeats the newest as `last_recheck`
  (null while none did). Each one carries `revision` (the `privacy_revision`
  it stored), `reason` (`found`, `hint` or `surname`, as in the callback),
  `path` (`in_place`: the names found were taken out of the stored outputs;
  `converted`: converted again in full from the original), `at` (when its new
  redacted version was stored) and `recheck_id` (the callback's). They stay until the document or the corpus is deleted. Only
  `found` means a name, or a part of one, stood readable in the redacted text,
  so files fetched before `at` may contain it; where several reasons led to
  the same redaction, `found` is reported. A recheck that failed stored no new
  redaction and is not listed.

  ```text
  "last_recheck": {
    "revision": 3,
    "reason": "found",
    "path": "in_place",
    "at": "2026-11-19T08:12:00Z",
    "recheck_id": "6f1c2a9e-0d4b-4c57-9a3e-2b8f7c1d5e40"
  }
  ```
- **Switching a case's privacy mode** creates a new corpus. Its first order names
  the old one in `privacy_register_from`. A new corpus that pseudonymizes, or
  one that redacts nothing, takes over the old register with its revision
  before its first document is redacted, so every placeholder stays and numbers
  count on (a corpus that redacts nothing carries it unused). A new corpus that
  anonymizes takes nothing over; the old register goes with the old corpus, and
  a later switch back to pseudonymize starts a new register. Switch while none
  of the old corpus's documents is processed: otherwise the order is refused
  `409 privacy_register_busy`. Delete the old corpus afterwards, as before.

When re-redaction replaces stored text, the related reading and its
document and section summaries are dropped. If the profile writes group
and collection summaries, affected upper-level summaries and their saved
work in progress are removed too. A replacement summary can appear after
the new reading is available. See [Summaries in levels](/docs/concepts/kb-orders#summaries-in-levels)
for which records are affected on deletion.

### Items derived from redacted outputs

An ordering system may add a document of its own to the manifest, built only
from outputs the corpus already redacted (and from public data), such as a
summary of what it found in the court file. Redacting it again can take a
court's case number in a table for a file reference, and a corpus with privacy
on refuses `.md` and `.txt` because it cannot redact them. Such an item says
`"redaction": "source_redacted"`:

- **It is converted as delivered.** Nothing in it is redacted, no redacted PDF
  is made of it, and `.md` and `.txt` are accepted.
- **It stays outside the privacy register.** It waits for no redaction slot, is
  never redacted with the register, adds no entry and no revision, appears in no
  entry's `documents`, is not listed under `privacy.items`, and the recheck
  skips it. Its text should carry only placeholders the register already gave
  out; the platform does not check that.
- **The declaration is recorded.** The order report lists the item under
  `source_redacted`, and the document shows "Not redacted: declared redacted by
  the source system" in the knowledge base.
- **It is read when the document converts.** The newest order naming the item
  decides, like its other fields outside the fingerprint. A document already in
  the corpus at the item's checksum keeps the redaction it was converted with
  until it converts again (a new `version`, or a reprocess).

Declare only items whose every part came from redacted outputs or public data:
the declaration is the source system's, and the platform takes it as given.

### Items built from the corpus

An ordering system may also add a document it built from the corpus that still
needs redacting, such as its evaluation of the case with the original file
names in its labels. Redacted like any item, everything it found would go into
the privacy register: each new entry has the corpus's older documents checked
again, and an evaluation built again from them can start that over. Such an
item says `"redaction": "derived"`:

- **It is redacted with the register, which it only reads.** A name the
  register holds gets its placeholder (`[PERSON-1]`), as in every other
  document of the corpus. A name, address or number the register does not hold
  gets its category's placeholder without a number (`[PERSON]`, `[ADRESSE]`),
  so no later document can give the same number to someone else.
- **It adds nothing to the register.** No entry, no revision, no recheck of the
  older documents, and it appears in no entry's `documents`. It waits for no
  redaction slot, and the recheck skips it.
- **What it found is reported.** The order report's `privacy.warnings` names
  each such item that held what the register does not, with a count by
  category and no value: a redaction of an original may have missed it, or
  the item carries data it should not. The document's privacy report counts
  them too.
- **Which items to declare is the ordering system's choice**: its evaluation
  only, or every document it builds from the corpus. In a corpus that
  anonymizes, which keeps no register, the item is redacted as any other.

### Reading the register

`GET /api/v1/knowledge-bases/by-ref/{external_ref}/privacy-register` returns
what each placeholder of the corpus's documents stands for. The ordering system
uses it for its own processing, or to show the names to its users, who already
hold the originals.

- **Who reads it.** An API key reads the register only if it has the
  `privacy_registers.read` scope. The key needs no other scope. `admin` does
  not include this scope, so a key issued before it existed is refused with
  `403`, and so is a key with `knowledge_bases.order` alone. Only the tenant
  owner can issue it: create a key with `knowledge_bases.order` and
  `privacy_registers.read` for the ordering system (see
  [API keys](/docs/administration/api-keys-and-auth#scopes)). In the Admin, a
  person who may manage the corpus's documents reads it too, as they read a
  document's vault. A personal access token never reads it, so no agent does.
- **Every read is audited** as `knowledge_base.privacy_register_read`. The
  entry records the key (or the person), the corpus and the revision returned.
- **A read for one of your users.** Send that user's `X-End-User-Token` (or
  embed session), as for chat. The audit entry then also names the Chat User.
  If a token is sent and cannot be verified, the read is refused with
  `401 end_user_not_verified` and is not logged as a read without the user.
  Reads for your own processing send no token.
- **The answer** is `external_ref`, `kept`, `revision`, `taken_from` and
  `entities`. `revision` is the report's `privacy.register_revision`: compare it
  with the copy you stored to tell whether anything changed. Each entity has:
  - `placeholder` (`[PERSON-1]`) and its `category`;
  - `value`, the original text;
  - `variants`, every spelling found;
  - `shares_with`, for a surname standing alone: the placeholders of the people
    it may be;
  - `documents`, the manifest's `document_id`s it was found in;
  - `added` (`document`, `revision`), where it was added;
  - `changed`, the revision in which its variants last grew.

  Entities the redaction left readable have no placeholder and are not listed.
  The response is sent with `Cache-Control: no-store`.
- **A corpus without a register** answers `200` with `kept: false`, `revision:
  null` and no entities. This applies to a corpus that anonymizes, one that
  has redacted nothing yet, and one redacted before registers existed.

## Optional direct-item delivery

Send `multipart/form-data` to the `items` endpoint with `metadata` containing
one complete manifest item as JSON and `content` containing its bytes. The
item must already belong to the accepted manifest with that version and
checksum. The bytes are verified with the checksum's algorithm, SHA-256 or MD5.
Successful intake is `202`; it still needs preparation. This can
save a source fetch, but does not bypass the manifest or its fingerprint.

While an order runs, the item is published with that order. When none runs, it
is published as soon as it is prepared: this supplies an item the last order
could not fetch.

An item is discarded, and never becomes searchable, when a new order that does
not name these bytes is accepted during the upload or begins before the item is
prepared. An item already prepared by then answers until that order completes,
like any other withdrawn item. A discarded upload is answered `202` as well, so
read the current target to see what counts.

## From a prepared corpus to an authenticated conversation

Use the same source identifier in the host application's widget:

```html
<chatbot-widget
  api-url="https://assistant.example.org"
  api-key="<chat-scoped-key>"
  external-refs="catalogue-42"
  auth-callback="getEndUserToken">
</chatbot-widget>
```

The host authenticates its user and supplies a signed end-user token. Configure
the issuer, signature verification, audience and enforced authentication for
the intended access policy; an unsigned browser `contact-id` is not proof of
identity. Keep the order key and source retrieval credential out of the browser.
See [End-user authentication](/docs/channels/end-user-auth) and the
[Widget reference](/docs/reference/widget-reference).

`external-refs` and `harness-id` are mutually exclusive. Multiple references
must belong to the same profile. The instance checks each reference in the
tenant, the user's entitlement and its readiness, and derives the answering
solution from the profile. The request reaches its named ordered corpora plus
non-ordered reference corpora, subject to reader access and agent/tool ceilings.
It cannot reach a different ordered corpus merely because it shares a tenant.

### Reference documents

A tenant can keep one reference knowledge base for every corpus, for example the
public text of every decision any case file cites. Without a declaration, a
conversation about a corpus may read all of it. When a conversation may read only
what its own corpus cites, the order says so in `references`, for example
`"references": [{"knowledge_base_id": "3f2a9c4e-7b1d-4e8a-9c2f-5d6e7a8b9c01",
"document_ids": ["0b6f3c1e-5d2a-4c1b-9a7e-2f4d8c6b1a90"]}]`.

`knowledge_base_id` and `document_ids` are the instance's ids, as the
[knowledge-base management API](/docs/reference/kb-management-api) returns them
on upload. For a conversation about this corpus, the instance then holds the
document tools of every agent to these documents, whatever the model passes:
`search_documents` searches that knowledge base only in them, `list_documents`
lists only them, and `read_document`, or a search with `document_ids`, naming
another of its documents is refused with `document_not_cited`. A knowledge base
not named in `references` is unaffected, and `document_ids: []` leaves none of
that knowledge base readable. A conversation about several corpora reads every
document any of them declares, and a knowledge base one of them declares stays
limited to those documents.

The declaration belongs to the corpus and changes with each order: a list
replaces it, absent or null keeps what an earlier order declared, and
`references: []` withdraws it. It is outside the fingerprint, so an order at an
unchanged target still replaces it. An id the knowledge base does not hold is
accepted and reported under `references.unresolved_document_ids` in the order
report. A knowledge base that is itself an ordered corpus is never a reference.

Chat refusals form a separate catalogue: `unknown_akt` (404), `akt_forbidden`
(403), `akt_not_ready` (409), `profile_mismatch` and `too_many_akte` (422), and
`harness_unavailable` (503). These established wire names remain unchanged even
when the integration is not about case files. Earlier conversations are read
through the authenticated end-user conversation API and belong to the signed
user identity, not to a browser-supplied contact label.

## Read this contract through the dev-kit

The instance serves this same page to coding agents; no customer repository or
separate skill installation is needed:

```bash
cavelon docs search KB order roundtrip
cavelon docs get reference/kb-order-roundtrip
```

The equivalent MCP tools are `docs_search` and `docs_get`. The authenticated
index is `/llms.txt` (also `/api/v1/docs/llms.txt`); this page is returned by
`GET /api/v1/docs/reference/kb-order-roundtrip.md`. Docs access uses a personal access token or an API key with `knowledge_base`
or `admin` scope; the dedicated order key alone cannot read it. It follows the
caller's audience permissions, and an instance serves the documentation in
its own build. A newly merged page appears after that instance is updated.
Reading documentation does not grant the order API's dedicated scope or
execute an order. KB-order API integration remains distinct from the kit's
ordinary knowledge-source upload/seed workflow.

## Acceptance checks

- Submit a valid first full order and retain its order ID and target hash.
- Repeat it while running and after completion: no second order appears.
- Prove identical canonical hashes in source and instance, including non-ASCII IDs.
- Change the target while an older generation answers: readiness alone must not finish the new wait.
- Race two increments: reconcile the losing comparison without losing desired content.
- Exercise a missing item, a wrong checksum and expired retrieval credentials.
- Verify a callback, a changed byte, a stale timestamp and duplicate delivery.
- Disable callbacks at the receiver and establish completion by polling alone.
- Test unknown references, another user's entitlement and cross-profile chat selection.
- Test actual processing, answer quality, load, retention and deployment data boundaries with representative material.

## Related

- [Ordered corpus integration examples](/docs/tutorials/ordered-corpus-integration-examples) — source jobs, signed identity, host-backend and widget code.
- [Ordered knowledge bases](/docs/concepts/kb-orders) — extraction, answering and corpus selection.
- [Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system) — guided integration.
- [Knowledge base management API](/docs/reference/kb-management-api) — configuration, order history and diagnostics.
- [Widget reference](/docs/reference/widget-reference) — browser attributes and events.
