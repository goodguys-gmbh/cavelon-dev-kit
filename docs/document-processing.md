# Document tables, privacy and conversion files

These features require an instance that publishes the document-files operations.
`cavelon api describe <operation>` shows the instance's current contract. On an
older instance, a missing operation is reported as unavailable; the kit does not
pretend the feature is enabled.

## Configure a knowledge base

The five settings live in `document_processing_config`, on a knowledge base in
`package/knowledge_bases.yaml` or in the create/update API body:

| Key | Values | Meaning |
|---|---|---|
| `table_optimizer` | boolean | Transcribe, repair and check tables using the existing `vision_model`; there is no separate table model. |
| `export_tables_xlsx` | boolean | Save the tables as an Excel workbook beside the converted document. |
| `privacy_document` | `off`, `pseudonymize`, `anonymize` | Redact the stored PDF that readers and agents download. |
| `privacy_outputs` | `off`, `pseudonymize`, `anonymize` | Redact the indexed Markdown, workbook, pictures and table findings. |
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
    privacy_outputs: anonymize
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
Downloads write a new local file and refuse to overwrite an existing one.
An agent's output stays inside its solution folder, including over MCP.

The MCP tools are `kb_documents`, `kb_files` and `kb_download`; the last takes
`document`, `kb`, optional `file` (the file id), and required `output`.

## A document held for review

`status: held` means the redaction did not pass its checks. The document is
not indexed or readable, and downloads are refused. `kb documents` keeps that
status and marks `needs_person: true`. An upload waited to a held result exits
with code 5 and names the held documents; the kit keeps replacement documents
active rather than deactivating them for an unreadable replacement.

A person with `knowledge_bases.manage_documents` reviews and releases the
document in the Admin. Both the KB-document and conversation-upload release
operations are person-only. Neither an API key nor a personal access token
can release one, even in a person's terminal or with YOLO; the kit sends no
release request. KB orders continue waiting while a document is held.

## Ordering document revisions

`cavelon api describe place_order` shows the order contract published by the
selected instance. The CLI and MCP `api` call the same
`POST /api/v1/knowledge-bases/by-ref/{external_ref}/order` operation.

The tenant's `KNOWLEDGE_BASE_ORDERS` feature is off by default. While it
is off, the order endpoint returns 404. Before enabling it, configure a
document knowledge base as a template in `settings.kb_orders.profiles` and
an allowed HTTPS base in `settings.kb_orders.retrieval_sources` for source
fetching. When creating a corpus, name the configured profile in the order
or set `kb_orders.default_profile`. The source backend submits orders with
a server-side API key scoped to `knowledge_bases.order`.

| Published request | Retrieval descriptor | Manifest item |
|---|---|---|
| `OrderRequest` | `retrieval.base_url` selects an allowed HTTPS base | Supply the relative `path`. |
| `VersionedOrderRequest` | `retrieval.versioned_source` names an exact key in the tenant's `kb_orders.retrieval_sources` | Supply literal `document_id` and `version`. Omit `path` and `base_url`. The instance encodes each identifier as a separate path segment. |

Both forms require each item's `checksum` to be `sha256:` followed by 64
lowercase hexadecimal digits for the source bytes. Both use the same target
fingerprint. Keep only `document_id`, `version` and `checksum` from each item,
sort by document ID in UTF-16 code-unit order, canonicalize the array with
RFC 8785, and hash its UTF-8 bytes with SHA-256. An instance that publishes
only `OrderRequest` takes the explicit-path form.

`retrieval.token` is a write-only credential. Credentialed orders belong in
the source integration. The kit refuses a supplied value before preview or
send. Sending a retrieval descriptor without a token clears a previously
bound credential. Omit the entire descriptor to retain the binding on a
request that permits reuse, such as a status refresh.

## Chat with an ordered corpus

By default a tenant supports ordinary unscoped Chat and Chat with multiple
ordered references. A tenant administrator can opt in to single-corpus Chat
through `PATCH /api/v1/tenants/{tenant_id}`. A tenant-scoped writer needs
`settings.manage` to change this setting and `settings.view` because the
response includes the tenant's settings.
Set `settings.kb_orders.chat_external_ref_claim` to the verified JWT claim
path, for example `record.ref`. Preserve the other order settings when
saving the `kb_orders` object. Omitting the claim field preserves its current
value. An explicit `null` disables the policy. Start a fresh session when
enabling or disabling it. The setting is local to the tenant and package
transfer preserves the destination's policy.

The host uses a Chat-scoped API key to select the tenant and call Chat.
For an opted-in tenant, the host also supplies the signed-in person's JWT in
`X-End-User-Token`. The instance verifies it against the tenant's trusted
issuer and checks the person's current grant for the selected corpus.
Send exactly one matching, case-sensitive string in
`external_refs` on each Chat turn, including streamed and follow-up turns.
Greeting takes the selection in its `external_refs` query parameter.
End-user history, message reads, continuation and cancellation use the
verified identity and current corpus grant. A history filter is optional
and cannot grant access.

The kit keeps end-user tokens out of CLI arguments and MCP tools.
`cavelon chat`, `--as-chat-user` and the internal Chat/dialogue test runner
cannot supply the verified claim. Exercise bound dialogue in the signed-in
host application. Tenants with the setting omitted can continue using their
usual kit Chat and dialogue suites.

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
