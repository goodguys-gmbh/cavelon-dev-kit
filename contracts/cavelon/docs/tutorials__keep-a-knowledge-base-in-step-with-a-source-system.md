# Keep a knowledge base in step with a source system

> Let an external system declare what a corpus should contain, and have the platform converge on that declaration — fetch, verify, publish, and report back

Most knowledge bases are built: you create one, upload documents, and decide
when it is done. This one is **declared**. An external system says what the
corpus should contain, and the platform makes it so — fetching what is missing,
re-fetching what changed, dropping what was withdrawn, and reporting progress
until the corpus can answer.

Use it when the content lives somewhere else and changes there: a case file in a
records system, a product catalogue in an ERP, a policy set in a compliance
tool. You stop writing sync code and start describing a target state.

> [!NOTE]
> The **Knowledge base orders** feature flag is off by default and resolved per
> tenant. Otherwise admissible requests to the by-reference order, handover,
> preparation, and privacy-register endpoints get `404` if they reach the
> disabled flag check. You can configure profiles and order settings before a
> platform administrator enables the flag for the tenant.

The complete [KB-order roundtrip integration contract](/docs/reference/kb-order-roundtrip)
provides request fields, validated examples, report semantics and recovery actions.

## What you will build

A nightly job that hands the platform a list of documents and waits until the
corpus is answerable.

## 1. Prepare the three things an order needs

All three are set in one place — **Settings → Memory & documents → KB Order** — and that page also shows which of them this tenant is still
missing. Work from there; this section says what each one is for. The keys
behind it, for an installation done from a script, are in
[Configure a tenant for orders](/docs/reference/kb-management-api#configure-a-tenant-for-orders).

**A profile.** It decides how documents are prepared in nine fixed steps
(fetch, convert, redact personal data, make searchable, metadata, read, verify
quotes, condense, and indexes) and who may open and answer from the prepared
collections. Create a profile (from defaults or copied from an existing
profile) under a slug in **Settings → KB Order**, choose its access mode
(`source_system`, `groups`, or `tenant`), and edit it through the **Steps**
forms or synced **JSON** tab; a new empty profile comes preset with the neutral
`key_statements` catch-all reading list. The platform maintains its dedicated
template knowledge base and managed step harnesses hidden and locked behind the
profile (`409` on direct edits). The order selects only the slug — it never carries processing settings itself —
so you can retune preparation on the profile without touching the integration.
Saving a profile queues no preparation and leaves settings already copied onto
existing collections (conversion, redaction, chunking, ACLs) unchanged even on
later orders, though Step 6 (**Read**), Step 8 (**Condense**), Step 9
(**Indexes**), and answering-solution resolution read the profile's current
bindings for existing collections too. (Running **Apply schema to existing
corpora** explicitly re-runs Step 5 metadata extraction, whose completion
queues a reading sweep that can re-read documents if the reading fingerprint
changed.)

**A retrieval source.** Where the platform fetches from. Configured once, per
tenant, as a name and an absolute `https` URL. An order may only name a source
that is already on file.

`token` and `expires_at` are optional. Leave them out when the source is
protected some other way — a private network, mutual TLS, an address allow-list
— and the platform fetches without an `Authorization` header and never ages the
access out. The examples below use a `base_url` checked against the sources
on file. A source serving immutable revisions can also use its configured name
and omit item paths. That form also accepts an item checksum as `md5:` and 32
lowercase hex digits when your source keeps MD5 rather than SHA-256. See [Fetch by document ID and version](/docs/reference/kb-order-roundtrip#fetch-by-document-id-and-version).

**An API key** with the `knowledge_bases.order` scope. It grants this one
resource — not document reading, not chat.

## 2. Describe the target state

This complete order starts a collection of pump maintenance sheets. Configure
`product-sheets` as a profile that accepts plain text and allow
`https://manuals.example.org/pumps/` as a retrieval root. For this example,
the two source files contain `Pump guide, revision one.` and `Service note.`
respectively, each followed by one newline. Use your own source URL and serve
the exact example bytes, or recompute checksums and fingerprints for your files.

```json
{
  "kind": "full",
  "external_ref": "pump-maintenance",
  "case_reference": "Pump maintenance sheets",
  "manifest_version": 1,
  "created_at": "2026-12-01T02:00:00Z",
  "profile": "product-sheets",
  "fingerprint": "sha256:c045bc34e9105ef59e7ee963f1337bc0b24af51022d760273bf76840d37e0009",
  "retrieval": {
    "base_url": "https://manuals.example.org/pumps/"
  },
  "items": [
    {
      "document_id": "GUIDE-1",
      "ordnungsnummer": "1",
      "path": "files/pump-guide-v1.txt",
      "version": "v1",
      "checksum": "sha256:03395da913e599dc9c13f30cf442d64bf47be51ee93acdd32e49f7506554bef8",
      "media_type": "text/plain",
      "title": "Pump guide"
    },
    {
      "document_id": "NOTE-2",
      "ordnungsnummer": "2",
      "path": "files/service-note.txt",
      "version": "v1",
      "checksum": "sha256:6878955832cc71a397e608d402a4914bd5ca3f4f727b5d692c05ea7c85c8ffe3",
      "media_type": "text/plain",
      "title": "Service note"
    }
  ]
}
```

`external_ref` is **your** identifier. The platform never parses it and you
never have to store a platform UUID.

`ordnungsnummer` is a required per-item label, and its name is a leftover from
the first integration this interface was built for. Read it as *the ordinal or
reference this document carries in your system* — an invoice number, a sequence
position, a section id. It is displayed and reported back; it is never an
identity, and `document_id` remains the only thing that identifies an item.

### Computing the fingerprint

Take `{document_id, version, checksum}` from each item, sort by `document_id`,
serialise as JSON per RFC 8785, and hash:

```python
import hashlib, json

def fingerprint(items):
    identities = [
        {"checksum": i["checksum"], "document_id": i["document_id"], "version": i["version"]}
        for i in items
    ]
    identities.sort(key=lambda e: e["document_id"].encode("utf-16-be"))
    canonical = json.dumps(identities, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return "sha256:" + hashlib.sha256(canonical.encode()).hexdigest()
```

Two details worth getting right, because both cause confusing rejections:

- **Sort by UTF-16 code unit, not code point.** They differ above the basic
  plane. Python sorts by code point unless you encode first, as above.
- **Only those three fields.** Titles, folders and page counts stay out. That is
  deliberate: correcting a folder name must not look like a new corpus and
  re-run the night's work. When an item's *content* changes, raise its
  `version`.

## 3. Send it, then poll

Use the full order above as `order`. Set `BASE` to your instance's HTTPS
origin followed by `/api/v1` and `KEY` to your server-side order key.

```python
import requests

external_ref = order["external_ref"]
r = requests.post(
    f"{BASE}/knowledge-bases/by-ref/{external_ref}/order",
    headers={"X-API-Key": KEY}, json=order, timeout=30,
)
```

`202` means accepted. `200` means this target was already completed or
incomplete. Repeating a full target returns its existing order, including `202`
while it is still running. Retain its identity for the wait:

```python
import time

r.raise_for_status()
accepted = r.json()
order_id = accepted["order_id"]
target = order["fingerprint"]
deadline = time.monotonic() + 1800  # Choose a bound appropriate for your workload.
while time.monotonic() < deadline:
    response = requests.get(
        f"{BASE}/knowledge-bases/by-ref/{external_ref}/order", headers={"X-API-Key": KEY},
        timeout=30,
    )
    response.raise_for_status()
    report = response.json()
    if report["order_id"] != order_id or report["fingerprint"] != target:
        raise RuntimeError("Another order replaced this target; re-read and reconcile")
    if report["state"] in ("failed", "superseded"):
        raise RuntimeError(f"Order ended as {report['state']}; inspect its report")
    if report["state"] in ("completed", "incomplete") and report["chat_ready"]:
        break
    time.sleep(report.get("retry_after_seconds") or 30)
else:
    raise TimeoutError("Order still running; retain its identity and inspect the report")
```

`chat_ready` describes the **corpus**, not your order: a corpus still answering
from an earlier generation stays `true` while a new order is being worked.
To wait for your change, also match the accepted order and fingerprint and
require a successful terminal state. The 30-minute bound above is an application
choice, not a processing-time guarantee.

On the platform's side, the same report, every item's outcome and the delivery of
your callbacks are visible under **Knowledge bases → KB Orders**, so an operator
can answer "what happened to my order" without touching the API.

Pass your `external_ref` in the chat widget's `external-refs` attribute, together
with its chat-scoped key and authenticated end-user token. The profile selects
the answering solution; see step 6. Keep `knowledge_base_id` for diagnostics.

## 4. Send only what changed, from the second night on

For the same collection, replace the guide with the bytes
`Pump guide, revision two.` followed by one newline and retire the service
note. Send this increment to the same endpoint after the full target has
been accepted. The existing retrieval binding serves the new file.

```json
{
  "kind": "increment",
  "external_ref": "pump-maintenance",
  "case_reference": "Pump maintenance sheets",
  "manifest_version": 2,
  "created_at": "2026-12-02T02:00:00Z",
  "base_fingerprint": "sha256:c045bc34e9105ef59e7ee963f1337bc0b24af51022d760273bf76840d37e0009",
  "fingerprint": "sha256:e34eb982061c8e97cbeb09a4c756d496b7118a9c94e9e2100127596ef993068c",
  "items": [
    {
      "document_id": "GUIDE-1",
      "ordnungsnummer": "1",
      "path": "files/pump-guide-v2.txt",
      "version": "v2",
      "checksum": "sha256:6cf747ee046e895165b4a5d19153d8bc109cb8f359a17e8fca651af81dac3759",
      "media_type": "text/plain",
      "title": "Pump guide"
    }
  ],
  "removed": [
    "NOTE-2"
  ]
}
```

`base_fingerprint` is a compare-and-swap: the increment is accepted only if it
builds on the last *accepted* target. If something else moved the corpus in the
meantime you get `409` with `current_fingerprint` — re-derive from that and
resend. This is what stops two jobs from silently overwriting each other.

An item in `removed` stops being searchable when the new state is published. Its
bytes stay for your retention policy to decide about.

## 5. Get told instead of asking

Set `callback.target` to a configured target to queue a signed notification
for selected terminal events. The first attempt is due when the event is
queued. Retries can arrive more than once or fail to deliver. Verify the
notification with your signing secret:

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

Three rules that matter:

1. **Verify the body as it arrives.** Not after parsing and re-serialising the
   JSON — the signature is over the exact bytes.
2. **Expect duplicates.** Deduplicate terminal notifications on `order_id`
   plus `event`. For `privacy_rechecked`, include `recheck_id`.
3. **Keep polling authoritative.** The callback is a nudge. A lost one costs you
   a delay, not a wrong answer — which is only true if you never treat it as the
   source of truth.

## Reading the outcome

| `state` | What it means |
|---|---|
| `completed` | every item is in |
| `incomplete` | the generation is published with failed items or a known page gap when the page-gap option is enabled |
| `failed` | nothing could be prepared; whatever was answering before still does |
| `superseded` | a newer order took over |

An `incomplete` target may still answer from the material it published.
Check `chat_ready`, `failed_items` and the report's completeness details
before displaying the collection as ready. A long document is stored in several
parts: it counts as done once every part is indexed, and it stands in
`failed_items` when one of them failed for good, while its other parts answer. An unreadable scan can produce a
failed item or a known page gap, depending on how conversion ended.

## When something is refused

Order-handler refusals leave the target unchanged. Use the returned code
where present, and the HTTP status for framework refusals without a code:

| Code | Fix |
|---|---|
| `fingerprint_not_derivable` | your fingerprint is not what your items produce — recompute |
| `duplicate_document_id` | an identifier appears twice, or in `items` and `removed` |
| `base_fingerprint_mismatch` | the corpus moved; re-derive from `current_fingerprint` |
| `expected_fingerprint_required` | a changed full order must name the target it replaces |
| `retrieval_source_not_allowed` | that `base_url` is not configured for the tenant |
| `profile_required` | no `profile` and no tenant default |
| `rate_limited`, `RATE_LIMIT_EXCEEDED`, or `not_accepting` | **nothing was accepted** — resend after `Retry-After` |

The last row is the one to code carefully: `429` and `503` mean *not accepted*.
A `202` that carries `retry_after_seconds` means the opposite — accepted and
queued.

## Handing a document over directly

If you already hold the bytes, skip the fetch:

```http
POST /api/v1/knowledge-bases/by-ref/{external_ref}/items
multipart/form-data:  metadata=<one item as JSON>  content=<the bytes>
```

It saves a round trip and nothing else: the item must already be in the accepted
target at exactly that version and checksum, or it is `409`. An upload that
could introduce an item would produce a corpus your fingerprint no longer
describes.

## 6. Let people ask about it

A prepared corpus is not yet an answerable one. Two more settings turn it into
an application, and neither is carried by the order:

**Name an answering solution on the profile.** Settings → KB Order, in the
selected profile's **Use** block (**Chat for this profile**). Whatever the order
names as its `profile` decides who answers about the corpora it creates — so a
front end cannot address the wrong agent, because it never names one. Three
fallback levels apply, and the profile row says which level is currently
configured to answer.

**Set that agent's corpus tools to "Ordered corpora".** In the tool's knowledge
base picker, ordered corpora appear as one entry rather than one row each — there
may be thousands, and the corpus this conversation is about does not exist when
the agent is configured. Tick it, plus any reference corpus the agent should
always see; the selection is additive. If your profile switches Step 6
(**Read**) on, also attach `collection_overview` and `lookup_index` (or their
earlier second names `akt_overview` and `lookup_akt_register`) so the agent can
inspect reading coverage, the built-in `index` and `contradictions` registers,
declared registers, and entry lists.

Then the embed carries **your** identifier and nothing of ours:

```html
<chatbot-widget
  api-url="https://…"
  api-key="<a chat-scoped key>"
  external-refs="case-2024-0815"
  auth-callback="myTokenFunction">
</chatbot-widget>
```

What a question may reach is *the corpora it named, plus every corpus no order
maintains* — so a glossary is searchable without being declared anywhere, and a
corpus this request did not name is unreachable by any path. The model is in
[Ordered knowledge bases](/docs/concepts/kb-orders).

## 7. Check that it actually works

Four checks, in the order they catch things:

**1. The profile row and readiness badge.** Settings → KB Order. The profile row
says `Usable`, names the metadata extraction status and names who answers. A
profile that quietly dropped to a fallback agent reads clearly in the row —
that line is where the fallback level shows.

**2. Graph Check on both canvases.** It flags what the canvas cannot: an
orchestration node that never runs on an order path, a corpus tool pinned to
nothing (every call returns an empty result, which a model reads as an empty
corpus rather than a fault), and an unpinned one that reaches every corpus the
tenant holds.

**3. The report, not the HTTP status.** `GET …/order` returns `state`,
`progress` and `failed_items`. `incomplete` means answerable; `202` with
`retry_after_seconds` means accepted.

**4. A question only a reference corpus can answer.** The difference between
"the corpus is searchable" and "the corpus *and* its reference material are
searchable" is invisible from outside — an answer without the glossary is not
wrong, only poorer. Ask something that needs the glossary and check the citation
says where it came from. The Playground can ask the same question: open the
answering solution, name the file in the **Court files** row above the chat, and
read the row — it says when no file is named, which solution will answer when
that is not the open one, and why a file cannot be addressed.

> [!TIP]
> Ordered corpora sit in their own folded collection on the Knowledge bases page,
> and uploads and deletes on them are refused with `409`. That is deliberate: the
> manifest is the source of truth, and a hand edit would be undone by the next
> reconciliation — minutes later, with nothing on screen to explain it.

## Related pages

- [Ordered corpus integration examples](/docs/tutorials/ordered-corpus-integration-examples) — source jobs, signed identity, host-backend and widget code.
- [KB-order roundtrip integration contract](/docs/reference/kb-order-roundtrip) — complete requests, publication rules, callbacks and recovery.
- [Ordered knowledge bases](/docs/concepts/kb-orders) — the model underneath this tutorial: the two harnesses, why each is a single agent, and the corpus rules.
- [Knowledge base management API](/docs/reference/kb-management-api) — the full resource reference, report fields and error catalogue.
- [API keys and authentication](/docs/administration/api-keys-and-auth) — the `knowledge_bases.order` scope.
- [Settings](/docs/administration/settings) — **Settings → KB Order**, where order profiles, their nine preparation steps, and their answering chat and access mode are configured.
- [Widget reference](/docs/reference/widget-reference) — the embed attributes, including `external-refs`.
