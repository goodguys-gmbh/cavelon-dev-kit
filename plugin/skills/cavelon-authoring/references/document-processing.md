<!-- Generated from docs/document-processing.md by npm run build in cli/. -->
# Document tables, privacy and conversion files

These features require an instance that publishes the document-files operations.
`cavelon api describe <operation>` shows the instance's current contract. On an
older instance, a missing operation is reported as unavailable; the kit does not
pretend the feature is enabled.

## Configure a knowledge base

For an ordered collection, configure these settings through its
[KB order profile](#configure-a-kb-order-profile).

The five settings live in `document_processing_config`, on a knowledge base in
`package/knowledge_bases.yaml` or in the create/update API body:

| Key | Values | Meaning |
|---|---|---|
| `table_optimizer` | boolean | Transcribe, repair and check tables using the existing `vision_model`; there is no separate table model. |
| `export_tables_xlsx` | boolean | Save the tables as an Excel workbook beside the converted document. |
| `privacy_document` | `off`, `pseudonymize`, `anonymize` | Redact the stored PDF that readers and agents download. |
| `privacy_outputs` | `off`, `pseudonymize`, `anonymize` | Redact the indexed Markdown, workbook, pictures and table findings. If `privacy_document` is also on, use the same mode for both. |
| `privacy_model` | registry entry UUID or `null` | Select the names model by its registry **id**, not its `model_id`. |

Unset switches mean off. Use `cavelon models list --json` to find the names
model's `id`. It must be active, belong to the tenant and have a `base_url`.
OpenAI and Azure OpenAI providers and endpoints are refused by the instance.
Its credentials belong in the model registry, entered by a person in the Admin;
there are no `privacy_model_url` or `privacy_model_api_key` settings here.

```yaml
- name: Records
  document_processing_config:
    table_optimizer: true
    export_tables_xlsx: true
    privacy_document: pseudonymize
    privacy_outputs: pseudonymize
    privacy_model: <registry-entry-id>
```

Use the usual validate, preview and apply loop for a package change. To change
an existing KB directly, read its current configuration first and preserve the
other keys: the nested configuration is sent as a whole.

```sh
cavelon api get_knowledge_base kb_id=<kb-id> --json
cavelon api update_knowledge_base kb_id=<kb-id> --body @kb-update.json --json
```

`kb-update.json` contains `{"document_processing_config": {...}}`. Creating a
KB uses `create_knowledge_base` with `name` and that configuration. The instance
validates the types, privacy modes and model selection; its 400 message is
reported unchanged. Agent-driven writes retain the ordinary approval policy.

The existing `ocr_engine`, `do_ocr` and `table_mode` values are unchanged.
`bitmap_area_threshold` has no effect with the instance's current OCR engine.

### A ready scan contains only its margin stamp

A scan with a short outer-margin stamp as its only text can qualify for
automatic OCR when the scanned image covers nearly the entire page. If an earlier conversion
marked the PDF ready with just the stamp, run the conversion again on that
document after the instance is updated. With its IDs in `KB_ID` and `DOC_ID`, run

```sh
cavelon api reprocess_document kb_id="$KB_ID" doc_id="$DOC_ID" reconvert=true
```

### A KB order document has a missing stored part

On instances that report part loss, use `kb-order findings <external-ref>`
to check the `item_unavailable` finding and its part counts. If an active
part failed and still has stored Markdown, an operator can reprocess it by its
UUID from `place.stored_parts`. If a part or its text is gone, reprocess
the root using `stored_document_id` and `reconvert=true` as above while
the original upload is available. This rebuilds every part and can
temporarily remove the document from search. Check the findings afterward.

If a replacement is needed, deliver a revised file with its new checksum
under the same manifest `document_id`. An identical delivery can reuse
the existing root even if a part is gone. The `retry_failed` action is
for web scraping. With a current profile and no stopped run,
`kb-order reprepare` and `kb-order reprepare-findings` refuse a part-loss
repair with `collection_profile_current`. If `reprepare` can resume
saved ingestion work or replay a changed profile, check its plan for a
conversion or search step. Rebuilding a missing part record requires
conversion of the original.

## Inspect and download files

```sh
cavelon kb documents --kb Records --json
cavelon kb files <document-id> --kb Records --json
cavelon kb download <document-id> --kb Records --output record.pdf
cavelon kb download <document-id> --kb Records --file <file-id> --output tables.xlsx
```

`kb files` returns the document's status, a privacy summary with no names, and
file metadata: `id`, `kind`, `filename`, `content_type`, `size_bytes`,
`created_at`, `agent_readable` and `restricted`. `privacy` can be null, and a
document can have no conversion files. The summary reports the document and
output modes, clean/held state, findings and failure counts; a released
document can also carry `{at, by}` in `released`.

Use the file's **id** for `kb download --file`. The readable kinds are
`redacted_pdf` and `tables_xlsx`. The conversion report and privacy vault are
restricted: only a dashboard person with `knowledge_bases.manage_documents`
can read them. Listing their metadata gives no access to their contents.

Without `--file`, the instance's normal document download decides which PDF
is served. With `privacy_document` on, kit credentials receive the redacted
PDF. The chat, upload and ZIP downloads follow the same privacy rules.
Downloads write the received bytes to a new local file without interpreting
the media type, and refuse to overwrite an existing one. This applies to
both the default download and the file selected with `--file`.
An agent's output stays inside its solution folder, including over MCP.

The MCP tools are `kb_documents`, `kb_files` and `kb_download`; the last takes
`document`, `kb`, optional `file` (the file id), and required `output`.

## A document held for review

`status: held` means the redaction did not pass its checks. The document is
not indexed or readable, and downloads are refused. `kb documents` keeps that
status and marks `needs_person: true`. An upload waited to a held result exits
with code 5 and names the held documents. The kit skips separate deactivation
when the upload reports a held document, even if a later batch is refused.
In that case the result still reports the batch error and names the held
documents.

A person with `knowledge_bases.manage_documents` reviews and releases the
document in the Admin. Both the KB-document and conversation-upload release
operations are person-only. Neither an API key nor a personal access token
can release one, even in a person's terminal or with YOLO; the kit sends no
release request. KB orders continue waiting while a document is held.

## Configure a KB order profile

A KB order brings the desired revisions of a collection's documents into
Cavelon. In **Settings › Memory & documents › KB Order**, create a profile
for each collection type, for example product manuals. The **Steps** tab
shows **Fetch**, **Convert**, **Redact personal data**, **Make searchable**,
**Metadata**, **Read**, **Verify quotes**, **Condense** and **Indexes** in
that order. **Verify quotes** is fixed and runs with **Read**. The **Use**
block sets **Answering chat**, **Access** and **Retrieval**.

**Convert** can generate image descriptions. A quote matched wholly or partly
in a generated description without a document-text match may appear with its
wording and known place, marked unverified. Read
`cavelon docs get concepts/kb-orders` under **Quote verification and evidence
rules** for how the reader tracks image descriptions and repeated quotes.

A dedicated template knowledge base and managed preparation harnesses are
hidden and locked. Edit them through the profile. A direct write returns
409 and points to the profile in **Settings › KB Order**. A shared template
knowledge base stays visible and editable. Edit custom step harnesses in
**Solutions**. The profile read shows storage and step ownership under
`limits`.

Create a profile and export its snapshot inside the solution folder. This
example chooses **Everyone in this tenant** for product manuals.

```sh
cavelon kb-order profiles
cavelon kb-order profile create manuals --access tenant
cavelon kb-order profile manuals --output kb-orders/manuals.yaml
```

Confirm the create in the client or in your terminal before exporting.
Edit the snapshot's `profile` fields and preserve its version.
`cavelon kb-order profile save manuals kb-orders/manuals.yaml` previews
your edit. Where available, the instance's `dry_run` runs the full save
validation and rolls back. The schema covers the document shape. The dry run
also checks outline headings and document type keys for duplicates after
normalizing whitespace and case. On older instances a local preview only
shows what the kit would send. Specify `--rename old=new` for renamed
columns or lists and `--rename list.old_field=new_field` for a renamed
field. The version guard requires a fresh read on conflict.

If you edit, move or delete the snapshot during a confirmed save, the
instance can still save the earlier edit. The command reports the saved
`version`, `file_updated: false` and `file_conflict: true`. Read the profile
with `--output` under a new name and compare the files before saving again.
When saving through a link inside the solution, the target file's extension
determines the snapshot format for both reading and writing.

On instances with **Prefix plain document numbers**, set
`profile.fetch.prefix_plain_numbers` to `true` for `ON 5` or `false` for
`5` when the source delivers the bare number `5`. Leaving it out of a
save keeps the stored choice. New empty profiles start with it off,
profiles created before the setting keep the prefix, and copies inherit
their source's choice. A change shows up in indexes immediately, in
summaries the next time they are rewritten, and in file names for documents
fetched afterwards. Existing file names stay as they are.

Check the source of each list before confirming. Where supported, the
profile's `limits.list_sources` names one producer per list. **Read** fills
`reading` lists and metadata extraction skips them. A regular list can fall
back to `record` (metadata). A reading-only list with **Read** disabled or
the list unselected has source `none`. Review the reported `reason` and
`limits.warnings` for missing producers, incompatible row shapes, missing
tags and index sources that name unread lists. The save preview shows the
proposed sources and warnings in CLI text and MCP `warnings`. Save previews
and confirmed saves also expose reported warning entries in
`profile_warnings` in JSON. Leave missing fields unknown on older instances.

- `profile_index_name_reserved` identifies an index named `index` or
  `contradictions`. Rename the index, keep its sources, and preview again.
- `profile_list_field_reserved` identifies a list in `columns`. Rename
  the field named at the end of the message, save, and prepare the collections
  again.

Both reserved-name warnings allow the save to proceed.

Enabling a new step can create an agent. Where reported, HTTP 409
`tenant_capacity_exhausted` blocks both a preview and a save. Free an agent
slot or ask the operator to raise the limit. At capacity, save with the
old step disabled before enabling its replacement.

On instances with this check, each source under **Indexes** must name a
list that **Read** reads. An existing profile can still load with
`profile_index_list_not_read` in `limits.warnings`. Its `columns` field
names the unread lists, which contribute no rows to the affected indexes.
Both preview and save return HTTP 422 with reason `profile_index_invalid`
and list the names the profile reads. This can block a save even when the
edit affects a different setting. Correct or remove the source, or define
and select the intended list in **Read**. Package import and profile copying
can carry existing settings without running this check. Read the resulting
profile and review its warnings.

Saving starts no preparation. The answering solution still resolves from
current settings. A profile can serve both pinned and unpinned collections.
The preview samples at most one reference per open order state. If the
instance offers `cavelon kb-order preparation <external_ref> --json`,
use it to check each collection before confirming.

- **Pinned.** A list in `collection.changed_steps`, even `[]`, means that
  running and pending preparation and later deliveries to that reference
  keep the pinned settings. If `collection.profile_comparison` is `older`,
  preview `cavelon kb-order reprepare <slug> <knowledge-base-id>` where offered to adopt the current profile. For
  `stopped`, check whether to resume the run.
- **Legacy collection without a pin.** An instance that publishes the pin
  field omits it for these collections. Wait until reading finishes, even
  after the order completes. Later reads can use the new settings while
  earlier results remain. If results are mixed, consider a new reference
  with the current profile. In-place re-preparation requires a pin.
- **Unknown.** If the read fails or the contract does not establish what
  a missing field means, wait for reading to finish before saving.

`older` alone does not prove that results are mixed. An empty
`impact.changed_steps` means the compared steps did not change. A pin can
still differ, for example in conversion settings. The dry run's
`plan.older_collections` compares pins or, for unpinned collections,
recorded reading, condensing and index evidence against the proposed profile.
Check the comparison again after saving.

Use `cavelon kb-order profile propagate-schema manuals` to preview **Apply
schema to existing corpora**. Only legacy collections without a preparation
snapshot are eligible. Confirming copies only the metadata schema and
reruns **Metadata** from cached text, using the tenant's model budget.
When extraction completes, the platform queues a reading sweep that can
re-read documents if the reading fingerprint changed. To retire a profile,
find the dependent collections with `cavelon kb-order collections <profile>`
and check unfinished orders with `cavelon kb-order orders`. Let unfinished
orders settle. A person with permission then withdraws each collection through
the documented administrative procedure on their instance. Use the section **Retiring items vs withdrawing a whole
collection** from `cavelon docs get concepts/kb-orders`. An empty manifest
empties the collection and keeps it bound to the profile. Withdrawal preserves
conversations by default and can be refused while a conversation still
references the collection. Review those dependencies before withdrawing it.
Once no collection or unfinished order uses the profile, preview
`cavelon kb-order profile remove <profile>` and confirm the removal.

See the [profile workflow](kb-orders.md)
for entry lists, indexes, access choices and tests.
Read `cavelon docs get concepts/kb-orders` for the platform guide,
`cavelon docs get administration/settings` for the Admin settings, and
`cavelon docs get reference/kb-management-api` for the profile API.

### Review output limits

Existing profiles keep their values. Around 4,096 tokens, a model that
reasons before answering can use the entire allowance before returning
visible text. Reasoning and visible text share the limit.

On instances listing `profile_output_limit` in the profile schema's
`x-warning-codes`, check `limits.warnings` for that advisory. Its
`columns` is empty. The message names enabled steps set to 4,096 tokens
or less, except when an automatic value reflects a model maximum that low.
A visible open cut-off finding can trigger it even after an increase. If it
says findings could not be checked, completeness is uncertain. Check the
findings again. Leave `limits` alone. Only this warning can change between
read and save without affecting the instance's comparison of `limits`.

1. Read a fresh snapshot with `cavelon kb-order profile <slug> --output <file>`.
2. Under `profile`, raise the affected setting if the model supports it
   or choose a model with more room. For a custom step, edit its harness.

   | Managed step | Setting |
   | --- | --- |
   | Metadata | `metadata.other.agent.max_output_tokens` |
   | Reading | `reading.other.max_output_tokens` |
   | Document, group and collection summaries | `condensing.other.max_output_tokens` |
   | Merging | `merging.other.max_output_tokens` |

3. Preview with `cavelon kb-order profile save <slug> <file>`. Review the
   impact and warnings, then confirm the save. Finished collections stay
   as they are. Only prepare affected collections again on request, with
   separate approval. This spends model budget.

On instances with automatic limits, omit `max_output_tokens` when creating
a managed step. The instance chooses a value and adjusts it when you switch
models. Editing the same model's registry entry leaves the saved value
unchanged. An explicit number or `null` at creation, or changing the saved
value later, turns off tracking. Echoing the same value preserves it.
Copies keep both the value and its tracking marker. If a
self-hosted endpoint rejects the automatic value because its lower maximum
is undeclared, set a supported value explicitly. Older instances can lack
both the warning and automatic selection. Check their stored settings and
endpoint limits.

## Ordering document revisions

`cavelon api describe place_order` shows the order contract published by the
selected instance. The CLI and MCP `api` call the same
`POST /api/v1/knowledge-bases/by-ref/{external_ref}/order` operation.
Read `cavelon docs get reference/kb-order-roundtrip` for the integration
contract and `cavelon docs get tutorials/keep-a-knowledge-base-in-step-with-a-source-system`
for the walkthrough.

A platform administrator enables the **Knowledge base orders** feature
flag for the tenant. It defaults to off, and the order endpoint returns 404
while it is off. Use `cavelon kb-order settings show`
to check the tenant's defaults, retrieval sources and callback targets.
Use `cavelon kb-order settings set` to preview and confirm changes. For
example, add a source with
`--retrieval-source manuals=https://docs.example.com/files/`. When creating
a collection, send its profile slug in the order or set `--default-profile`.
The source backend submits orders with a server-side API key scoped to
`knowledge_bases.order`. Read `cavelon docs get administration/api-keys-and-auth`
for key permissions. Set `callback.target` to the name of a configured
callback target. A person configures its write-only signing secret in
**Settings › Memory & documents › KB Order**.

| Published request | Retrieval descriptor | Manifest item |
|---|---|---|
| `OrderRequest` | `retrieval.base_url` selects a configured HTTPS retrieval root or a directory beneath it on the same host and port | Supply the relative `path`. |
| `VersionedOrderRequest` | `retrieval.versioned_source` names a configured retrieval source | Supply literal `document_id` and `version`. Omit `path` and `base_url`. The instance encodes each identifier as a separate path segment. |

For each item's `checksum`, use `sha256:` followed by 64 lowercase
hexadecimal digits for the source bytes. A versioned source on an instance
that publishes MD5 item support can also supply `md5:` followed by 32
lowercase hexadecimal digits. Both request forms use the same fingerprint
algorithm. Keep only `document_id`,
`version` and `checksum` from each item in the target manifest, sort by
document ID in UTF-16 code-unit order, canonicalize the array with RFC 8785
and hash its UTF-8 bytes with SHA-256. Prefix the result with `sha256:`.
Use the checksum as sent. Switching an item's checksum algorithm changes
the target fingerprint even when its bytes are identical.

`retrieval.token` is a write-only credential. Credentialed orders belong in
the source integration. The kit refuses a supplied value before preview or
send. Sending a retrieval descriptor without a token clears a previously
bound credential. Omit the entire descriptor to retain the binding on a
request that permits reuse, such as a status refresh.

For a small integration trial, submit an order with a new test reference
and known source bytes. For direct item delivery, submit the explicit-path
order without `retrieval`. In `order.json`, use `kind: "full"`, the same
`external_ref` as in the path, the profile slug and the manifest required
by the instance. After acceptance, use `submit_order_item` for each
accepted item. It takes multipart `metadata` (JSON) and `content` (file).
In `item-form.json`, put the manifest item under the top-level
`metadata` key, with the same identity, version and checksum.

```sh
cavelon api place_order external_ref=manuals-trial --body @order.json
cavelon api submit_order_item external_ref=manuals-trial --body @item-form.json --file content=manual.pdf
```

Use `cavelon kb-order status <external-ref>` to check progress and
`cavelon kb-order order <id> --manifest` to inspect the accepted order.
Where offered, `cavelon kb-order preparation <external-ref>` shows reading, condensing and
index evidence and, where fingerprints are available, compares the
collection's preparation with the current profile. Continue with
`--cursor` when the response gives a next cursor. Use the order report for
fetch attempts and `cavelon kb documents --kb <kb>` for document status.
Use `permanent` to tell whether a file has failed for good. On newer
instances `attempts` includes platform waits and can exceed six.

Where supported, a source correction to a title, number or document type
can reach citations, document fields and summaries after the delivery
response. This happens without another order or callback. Rewriting
affected summaries spends model budget.

### Check findings and interrupted preparations

An order can be `completed` with gaps. Check `completeness`, including
`completeness.items[].reading`, in `kb-order status <external-ref> --json`
and read the current findings. Newer instances detect more cut-offs.
Preparing again can mark a previously complete document incomplete or failed.

Look for `output_cut_off` in `detail.reason_code` for sections, list
continuations and document summaries, `detail.reasons` for group and
collection summaries, and `detail.reason` for metadata. Review all causes.
The two finding previews show these fields directly on each selected row.
Use `cavelon explain output_cut_off` and
[review the step limit](#review-output-limits) before retrying.

Older instances may describe only metadata cut-offs and retry cut-off
summaries as failed calls (`condense_failed`). On newer instances, hourly
retries stop for a group or collection level with unchanged inputs when
all its open failures are cut-offs. A concurrent transient failure keeps
the usual retry policy. A new preparation request gives the affected level
one fresh attempt, even on the same profile revision where supported.
Resuming the same operation preserves that attempt.

Before confirming `kb-order reprepare-findings`, check the scope. With
a current profile, targeted reading repair covers only the selected
matching reading gaps. Where supported, selecting a group or collection
summary can also retry cut-off summaries for unselected groups and the
collection. If that group or collection hit the budget, the run can
also retry other budget-stopped groups and the collection. These extra
model calls cost budget even with an unchanged profile. The preview has
no work plan.

`kb-order findings <external-ref>` and the `judge` and `reprepare-findings`
previews warn when `unchecked_since` gives the time of the first failed
check. The last known list may be incomplete, even if the page is empty.
The instance retries automatically. A reader who cannot access the
collection or any of its documents always sees `null` on instances that
publish this field. That value alone cannot establish completeness.

A findings check can also fail with HTTP 503 `service_unavailable` on
the findings, judgement, preparation report, profile list or profile
collections request. Completeness is unknown. Keep previous results, wait
briefly and retry the same request. The instance applied no judgement and
accepted no preparation.

For `superseded_by_source_order`, check the latest run with
`cavelon kb-order preparation <external-ref>`. Where the instance reports
automatic continuation, preparation continues after the order ends under
a new run ID. Remove the old `--operation-id` filter from `kb-order preparations`.
If preparation stays stopped, check the new reason. An upgrade can restart
previously interrupted preparations and spend model budget. On older
instances, preview and approve a manual resume after the order ends.
If the message is unclear, check `cavelon explain superseded_by_source_order`.

If status reports `preparation_hold` with `ingestion_budget_exceeded`,
orders and uploads continue while metadata, reading or summaries may
remain incomplete. The count covers distinct current documents identified
in reading and summary gaps. A higher-level summary gap can have zero
identified documents. Check `kb-order findings <external-ref>` for
recorded reasons. Raise the budget or wait for a reset, then preview and
confirm `kb-order reprepare-findings` where supported. The budget change
alone schedules no preparation.

On a recent instance the preparation API also accepts `include=documents`
for per-document source, conversion, ingestion, extraction, reading and
summary-call evidence, and `include=indexes` for list counts and register
build evidence across the collection. With `--include indexes`, check each
list's `source`, optional `source_reason` and `counts_source` where published.
When the counts come from `reading_index`, a zero count can mean the list
was never indexed. The metadata record may still contain entries. Read
`cavelon docs get reference/kb-management-api` under **Preparation state by
external reference** for the request and response fields.

## Reader access on KB routes

On instances that apply reader assignments to KB reads, `groups` and
`source_system` govern inventory and content as well as Chat. The inventory
omits collections outside the reader's assignment. Direct lookups typically
return HTTP 404. The document list for a hidden collection returns an empty
list.

On current instances, standalone prose and debug search also use the resolved
reader's groups and signed order selection. A search can return group-restricted
knowledge bases and passages the reader has access to. Searching an unassigned
collection returns HTTP 404.

A request with only an API key skips the reader assignment and keeps the
route's key-only access. For per-user access, use a `knowledge_bases.read`
key for content, inventory and prose search. Debug search requires a
`knowledge_base` key for reader-scoped calls. Send valid reader credentials
on each read, such as a JWT in `X-End-User-Token`. Keep the key on the server
and require readers to sign in before making those calls. Admin-scoped keys
skip reader assignment. Dashboard operators retain their search access.
The KB order sign-in gate selects a collection from the signed claim. Tenant
end-user sign-in enforcement is a separate setting.

With enforced sign-in, content routes require a reader and return HTTP 401
for a read key alone. Inventory and standalone prose and debug search still
admit key-only requests within the key's scopes. Without reader groups, those
searches can return unrestricted passages from active KBs without group
restrictions, including ordered collections whose profile does not use groups.
With optional or disabled sign-in, an expired reader session or an
empty token header alone behaves like a key-only request. A non-empty JWT
rejected by a configured verifier returns HTTP 401, including in optional mode.

In the host app, distinguish reader credential refusals from an invalid API
key using HTTP 401 and the response's `detail`. The platform uses messages
such as `Reader authentication required` and `Invalid end-user token.` for
reader refusals, and `Invalid API key` for an invalid key. The instance's error
catalog lists `reader_authentication_required`. KB routes currently send the
reader refusal as detail text only.

## Chat with an ordered corpus

By default a tenant supports ordinary unscoped Chat and Chat with up to five
ordered references from one profile. For single-corpus Chat with source-system
sign-in, preview `cavelon kb-order gate set record.ref` using the claim path
in your end-user JWT. This sets the tenant sign-in gate
(`chat_external_ref_claim`) and updates the compatible access modes for
all profiles with a chosen mode in one write. When the gate is on, chosen
modes use `source_system`. To switch it off, use `cavelon kb-order gate off`
with the intended replacement modes, for example `--profile manuals=groups:readers`.
Review the affected collection count and confirm the switch. Start a fresh Chat session after
the switch. The setting is local to the tenant. On an older instance
without the order settings route, manage it in **Settings › Memory &
documents › KB Order**.

The host uses a Chat-scoped API key to select the tenant and call Chat.
For an opted-in tenant, the host also supplies the signed-in person's JWT in
`X-End-User-Token`. The instance verifies it against the tenant's trusted
issuer and checks the person's current grant for the selected corpus.
Send exactly one matching, case-sensitive string in
`external_refs` on each Chat turn, including streamed and follow-up turns.
Greeting takes the selection in its `external_refs` query parameter.
End-user history, message reads, continuation and cancellation use the
verified identity and current corpus grant. A history filter is optional
and cannot grant access. Read `cavelon docs get tutorials/ordered-corpus-integration-examples`
for signed-in Chat and `cavelon docs get channels/end-user-auth` for
verified identity. In the answering agent's knowledge-base picker, choose
**Ordered corpora** to follow the request's collection selection, plus any
intended fixed reference knowledge bases.

The kit keeps end-user tokens out of CLI arguments and MCP tools.
`cavelon chat`, `--as-chat-user` and the internal Chat/dialogue test runner
cannot supply the verified claim. Exercise bound dialogue in the signed-in
host application. Tenants with the setting omitted can continue using their
usual kit Chat and dialogue suites. An answering solution's suites specify
their collections in `settings.external_refs`.

| Response | Action |
|---|---|
| 403 `chat_corpus_binding_required` | Check the verified claim and the single selection on each turn. For history and continuations, check current access to the bound corpus. |
| 403 `akt_forbidden` | The selection matched. Check the end user's grant for the corpus. |
| 409 `conversation_knowledge_base_mismatch` | Start a new session for the selected corpus. |

## The solution's `read_document` tool

This is a built-in tool inside a Cavelon solution, separate from the kit's
MCP tools. Bind it as usual and let the instance supply its parameter schema.
Use the document ID from a search or list to select an exact entry. On instances
with source URL lookup, `document_id` also accepts a search hit's stored HTTP(S)
address. When a crawled page and a FAQ or text entry share that address, the
crawled page is preferred. Use the ID on older instances.

Its optional `file` argument takes a **kind**, `redacted_pdf` or `tables_xlsx`,
or null for an ordinary text read. The fetched file becomes a document of the
conversation. The answer is `{ok, file, document_id, filename, size_bytes, ref}`;
the widget can offer it and `send_email` can attach it.

Descriptor mode (`max_chars: 0`) adds `files: [{file, filename, size_bytes}]`.
Text reads and file fetches of a held document return
`{ok: false, error: "held_for_privacy_review"}`. The vault and conversion report
are never returned. See the instance's `reference/builtin-tools` and
`reference/kb-management-api` pages with `cavelon docs get`.
