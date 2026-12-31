# KB Management API

> Programmatically create and configure knowledge bases, ingest and manage documents, run web scraping, and drive structured-data KBs — auth scopes, request and response shapes, and curl examples.

The KB Management API is the write surface for knowledge bases: it lets a backend integration do everything the dashboard's Knowledge Bases screen does, without a browser. Create and configure a knowledge base, upload files, add text and FAQ entries, crawl and re-crawl web sources, rebuild the search index, and manage structured (SQLite-backed) KBs — all over HTTP with an API key.

**Two ways in, and they are different jobs.** Everything up to the order
section below is a knowledge base *you* build: you create it, you upload, you
decide when it is done. The last section is the opposite — an external system
declares what the corpus should contain and the platform converges on that
declaration, fetching, verifying and publishing on its own. If your content
lives in another system and changes there, read
[Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system)
first; it is a walkthrough, and this page is the reference behind it.

This page documents the **management** endpoints. It does not cover *querying* a KB — for direct retrieval (ranked chunks from a prose KB, filtered records from a structured KB) use the [KB Search API](/docs/channels/kb-search-api), which is the read surface. For how ingestion, chunking, and ranking actually work under the hood, see [Knowledge bases](/docs/concepts/knowledge-bases). Every endpoint, method, path, and scope below is verified against the running platform; where the in-app API guide and the live API disagree, this page wins.

All paths are relative to the `/api/v1` base prefix on your instance host, so the full URL for creating a KB is `https://your-instance.com/api/v1/knowledge-bases`.

## Authentication and scopes

Every management endpoint requires an API key scoped to `knowledge_base` (an `admin` key also works, since `admin` is a superset of `knowledge_base` and `chat`). Pass the key as a Bearer token:

```http
Authorization: Bearer cbp_YOUR_API_KEY
```

The same endpoints are also reachable from an admin dashboard session (JWT cookie). In that case the platform enforces the matching role permission instead of the API-key scope. The permission required depends on the operation:

| Operation group | JWT permission | API-key scope |
|-----------------|----------------|---------------|
| Read (list/get/config/debug) | `knowledge_bases.view` | `knowledge_base` |
| KB create/update/delete/rebuild/purge/structured config | `knowledge_bases.manage` | `knowledge_base` |
| Document upload/delete/reprocess/entries/active | `knowledge_bases.manage_documents` | `knowledge_base` |
| Scraping, discovery, sync, URL management | `knowledge_bases.manage_scraping` | `knowledge_base` |
| Restoring removed pages, undoing a scrape run | `knowledge_bases.restore_content` | `knowledge_base` |

For an API key these permission distinctions collapse: a single `knowledge_base` scope authorizes the whole surface. A key that should only read holds `knowledge_bases.read` instead: every endpoint on this page that creates, changes or deletes refuses it with `403` ([what it reaches](/docs/administration/api-keys-and-auth#a-key-that-only-reads-knowledge-bases)). Tenant isolation applies to every route. Resource lookups return `404` for another tenant’s KB. Some list endpoints return an empty result.

When a request also authenticates a reader, their groups and signed order selection govern content, downloads, entries, search, and inventory (list, detail, metadata schema, unreadable statistics and cleanup status). An unassigned collection is absent from the list and unavailable by ID. With source-system selection enabled, a reader without a file claim can still read ordinary knowledge bases within their existing grants. API-key-only search and inventory keep their existing key scopes. Internal profile templates are hidden from inventory. Source inventories, scrape jobs and structured configuration follow the same assignment. Reader assignment applies when the platform resolves a reader. Under optional or disabled sign-in, a request with no resolved reader keeps the key's access. An expired, signed-out or cross-site session cookie, or an empty token header alone, has the same effect as sending no reader credential. A non-empty token rejected by a configured verifier returns HTTP 401. When the tenant ignores a token header, a valid session can still identify the reader.

For calls using a `knowledge_base` or `knowledge_bases.read` key, enforced sign-in requires a reader for content, and debug search requires the `knowledge_base` scope with or without a signed-in reader. Missing or invalid reader credentials return HTTP 401. When no reader credential is sent, inventory keeps its key-only response and standalone prose and debug search use the key’s own scopes with an empty reader group set. These searches can return unrestricted chunks from active knowledge bases without group restrictions, including ordered collections whose profile does not use groups. Presenting an invalid or empty credential without a valid reader on these routes returns HTTP 401. Tenants that bind readers through the source system and need to enforce that binding against the calling application for content must use enforced sign-in and account for the key-only inventory and standalone search exceptions.


> [!WARNING]
> A `knowledge_base` key can read and mutate all of a tenant's KB content. Keep it server-side; never ship it to a browser. See [API keys and authentication](/docs/administration/api-keys-and-auth) for scopes, rotation, and origins.

## The processing pipeline

Every prose document — uploaded, scraped, or entered by hand — flows through the same asynchronous pipeline. Ingestion endpoints return `202 Accepted` immediately with the document in a transient status; the pipeline runs on a Celery worker and flips the status to `ready` (or `failed`) when it finishes.

```mermaid
flowchart LR
    Upload["Upload / Scrape / Entry"] --> Convert["Text extraction"]
    Convert --> Chunk["Chunking (~512 tokens)"]
    Chunk --> Context["Context prefix (LLM)"]
    Context --> Embed["BGE-M3 embedding (1024d)"]
    Embed --> Index["Qdrant hybrid index"]
```

1. **Text extraction** — PDF, DOCX, HTML, and the other supported formats are converted to clean plain text.
2. **Chunking** — text is split into overlapping segments (defaults: 512 tokens, 64 overlap; see [Retrieval parameters](/docs/reference/retrieval-parameters)).
3. **Context prefixing** — each chunk gets an LLM-generated contextual summary prepended before embedding.
4. **Embedding** — dense vectors via BGE-M3 (1024 dimensions).
5. **Indexing** — vectors plus server-side BM25 tokens land in Qdrant for hybrid search.

Because ingestion is async, the correct pattern is: submit, then poll `GET /knowledge-bases/{kb_id}/documents` (or `GET /knowledge-bases/{kb_id}` for aggregate counters) until statuses settle. MongoDB is the ground truth; Qdrant is a disposable index you can rebuild at any time with [rebuild-index](#rebuild-the-search-index).

## Knowledge bases

### Create a knowledge base

```http
POST /knowledge-bases
```

Returns `201 Created`.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Product Docs",
    "description": "Product documentation and guides",
    "content_language": "en"
  }'
```

Request body:

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `name` | string | Yes | 1–255 chars. Must be unique within the tenant. |
| `description` | string | No | Free text. |
| `kb_type` | string | No | `prose` (default) or `structured`. |
| `content_language` | string | No | ISO code (max 10 chars). Improves BM25 keyword matching; see [Knowledge bases](/docs/concepts/knowledge-bases). |
| `chunking_config` | object | No | Per-KB chunking overrides (`target_tokens`, `overlap`, …). |
| `retrieval_config` | object | No | Per-KB retrieval overrides (`top_k`, `rerank_candidates`, `rerank_top_k`, `score_threshold`, `rerank_score_threshold`). A prose KB stores only what you send; a value left out follows the platform default. The response's `effective_retrieval_config` holds the values a search uses. |
| `scraping_config` | object | No | Per-KB scraping defaults. |
| `document_processing_config` | object | No | Validated processing options. `classification_deny`, when present, must be a list of picture-class names (`["logo", "icon", …]`); an empty list means no image kind is skipped, and omitting the key inherits the converter's own default of logo/icon/signature/stamp/qr_code/bar_code. `table_optimizer`, `export_tables_xlsx` and `export_docx` are booleans; `export_docx` (default off) also keeps the redacted document as a Word file, `redacted_docx`, and takes effect only while `privacy_outputs` is on; `privacy_document` and `privacy_outputs` are `off`, `pseudonymize` or `anonymize`, and when both are on they must be the same mode (400 otherwise; a knowledge base has one privacy mode); `privacy_model` is the **id of a Model Registry entry** (not a model name) used as the names model, and must not be one of OpenAI's models or lack a base URL (400 otherwise). `privacy_unclean` is `release` (the default, also when the key is absent) or `hold`: what happens to a document whose redaction is not clean ([Privacy](/docs/concepts/kb-ingestion#privacy-pseudonymize-and-anonymize)). Changing it from `hold` to `release` releases the documents held so far and needs a person signed in to the dashboard who holds `knowledge_bases.manage_documents` while any is held (403 otherwise). See [Tables](/docs/concepts/kb-ingestion#tables) and [Privacy](/docs/concepts/kb-ingestion#privacy-pseudonymize-and-anonymize). |
| `acl_groups` | string[] | No | Access-control groups that gate this KB's content. |
| `default_acl_groups` | string[] | No | **Access rule** for documents filed into this KB by email, by an agent (`save_document`, the Save Document node) or by a trigger run: only chat users holding one of these groups can read them. Required when `accepts_email_attachments` is true, and before an agent or a trigger can file into the KB. Naming a group nobody holds makes those documents unreadable — the response carries an `acl_warnings` array saying so. Has no effect on dashboard or direct uploads, User Library promotions, scraped pages or cloud-drive files, and changing it does not re-stamp documents already filed. |
| `accepts_email_attachments` | boolean | No | Requires KB ingestion enabled at the tenant level first. |
| `sync_interval_hours` | integer | No | Auto-sync interval (≥ 1). |
| `tool_name` | string | No | Structured KBs only — the agent tool name (default `query_database`). |
| `tool_description` | string | No | Structured KBs only — the agent tool description. |

Response (a `KBResponse`):

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "name": "Product Docs",
  "description": "Product documentation and guides",
  "kb_type": "prose",
  "content_language": "en",
  "status": "active",
  "document_count": 0,
  "failed_document_count": 0,
  "source_counts": { "web": 0, "upload": 0, "text": 0, "faq": 0 },
  "total_chunks": 0,
  "sync_interval_hours": null,
  "last_sync_at": null,
  "created_at": "2026-07-07T12:00:00Z",
  "display_order": 0,
  "structured_config": null
}
```

Creating a `structured` KB additionally provisions two builtin agent tools (a search tool and a detail tool) and a `structured_config` block; you then upload a SQLite file and index it (see [Structured knowledge bases](#structured-knowledge-bases)).

> [!NOTE]
> A tenant is capped at `max_knowledge_bases` KBs. Exceeding the cap, or reusing an existing name, returns `400`.

### List knowledge bases

```http
GET /knowledge-bases
```

Returns an array of `KBResponse`, ordered by type, then `display_order`, then newest first. Each entry carries live `source_counts` (web / upload / text / faq) computed from the documents table.

```bash
curl https://your-instance.com/api/v1/knowledge-bases \
  -H "Authorization: Bearer cbp_YOUR_API_KEY"
```

### Get a knowledge base

```http
GET /knowledge-bases/{kb_id}
```

Returns one `KBResponse`. `document_count`, `total_chunks`, `failed_document_count`, and `source_counts` are recomputed live from the documents table, so they are immune to counter drift — poll this endpoint to watch ingestion converge.

### Update a knowledge base

```http
PATCH /knowledge-bases/{kb_id}
```

Send only the fields you want to change. Accepts the same configuration fields as create, plus `upload_config` (widget/playground user uploads — only one KB per tenant may have this enabled) and `clear_sync_interval` (set true to remove the auto-sync schedule).

```bash
curl -X PATCH https://your-instance.com/api/v1/knowledge-bases/{kb_id} \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "description": "Updated docs", "sync_interval_hours": 24 }'
```

### Delete a knowledge base

```http
DELETE /knowledge-bases/{kb_id}
DELETE /knowledge-bases/{kb_id}?delete_conversations=true
```

Returns `204 No Content` when every provider has already proved the content absent. If durable cleanup remains, returns the shared `202 Accepted` cleanup response described below; the KB is then in `deletion_pending` until the status resource reports completion. Cascades: MongoDB documents are soft-deleted, Qdrant vectors and object-store blobs are purged, and the PG row (with its documents, source URLs, web sources, and scrape jobs) is removed. Irreversible.

By default (`delete_conversations=false`), conversations are preserved and deletion returns `409 Conflict` if any conversation still references the knowledge base. On an ordered collection, cascading deletion of referencing conversations requires `?delete_conversations=true` together with the `conversations.delete` permission (and cleanup may return `202 Accepted`). Direct deletion of a dedicated profile template knowledge base is refused with `409 Conflict` while a profile owns it; delete the profile instead.

### Purge content (keep the KB shell)

```http
POST /knowledge-bases/{kb_id}/purge
```

Removes **all** content but keeps the KB itself. For a prose KB this deletes every document, source URL, web source, and scrape job and resets the counters. For a structured KB it removes the SQLite file and Qdrant vectors and resets the config to `pending`. Its generated search and detail tools are **kept**, so agent, skill and realtime assignments survive the round trip — the tools stop being built into agents while the config is not `ready`, and resume on the next upload or push. This is an audited, destructive operation.

Response (`PurgeResponse`):

```json
{
  "message": "Purged all content from 'Product Docs'",
  "documents_removed": 42,
  "urls_removed": 12,
  "sources_removed": 2,
  "jobs_removed": 3,
  "rows_removed": 0
}
```

The `PurgeResponse` is returned with `200 OK` only after cleanup is verified. If provider cleanup or finalization remains, purge returns the shared `202 Accepted` response instead.

### Accepted cleanup and polling

KB delete, KB purge, single-document delete, and bulk-document delete preserve their existing synchronous success responses when the bounded inline work completes. Otherwise the tombstones and cleanup operations have already committed, and the endpoint returns `202 Accepted` with `Retry-After` and `Location` headers:

```json
{
  "status": "pending",
  "operation": "purge",
  "knowledge_base_id": "550e8400-e29b-41d4-a716-446655440000",
  "documents_scheduled": 42,
  "uploads_scheduled": 3,
  "urls_scheduled": 12,
  "sources_scheduled": 2,
  "jobs_scheduled": 3,
  "rows_scheduled": 0,
  "message": "Cleanup is scheduled and continues automatically."
}
```

The scheduled counts describe accepted work, not work already removed. Wait for the `Retry-After` interval, then `GET` the tenant-scoped path in `Location` (normally `/api/v1/knowledge-bases/{kb_id}/cleanup-status`) until it returns `"status": "completed"`:

```json
{
  "status": "pending",
  "knowledge_base_id": "550e8400-e29b-41d4-a716-446655440000",
  "lifecycle_status": "purging",
  "document_operations_pending": 4,
  "uploads_pending": 1,
  "structured_cleanup_pending": false
}
```

Do not repeat the destructive request merely because it returned `202`; background workers and recurring recovery sweeps own the accepted cleanup.

### Rebuild the search index

```http
POST /knowledge-bases/{kb_id}/rebuild-index
```

Returns `202 Accepted`. Rebuilds the Qdrant index from MongoDB ground truth. It reuses stored content, chunks, and context prefixes, but re-embeds every chunk with the tenant's active embedding profile. It performs **no** scraping, re-chunking, or LLM calls; an externally hosted embedding profile can incur provider usage. Use it after a Qdrant outage or a bulk data operation. Response:

```json
{ "message": "Qdrant index rebuild started", "kb_id": "550e8400-..." }
```

### Recalculate counters

```http
POST /knowledge-bases/{kb_id}/recalculate-counters
```

Recomputes `document_count` and `total_chunks` from the documents table and returns the refreshed `KBResponse`. Rarely needed — the read endpoints already compute counters live.

### Re-extract document metadata

```http
POST /knowledge-bases/{kb_id}/metadata-schema/reextract
Content-Type: application/json

{"mode": "behind"}
```

Runs the knowledge base's saved extractor over the cached text of its documents and answers `202` with the run's `task_id`. The body chooses the documents: `{"mode": "behind"}` lets the server select every active, converted document and extract those whose metadata is missing, stale or invalid (an invalid record is tried once per schema version and text); `{"document_ids": [...]}` names them; no body takes every document, unchanged ones included. `mode` and `document_ids` together are refused with `422`.

In each mode the extractor receives the base's name and the resolved document type's fields and allowed values before the document blocks. See [Metadata, schema, and facets](/docs/concepts/documents#metadata-schema-and-facets).

Admission closes at 45 minutes. Admitted calls finish and record their usage. The next run resumes from the saved section, part or attempt and includes documents waiting for capacity, without another request, until every document has had its turn, a run makes no progress, or the tenant's ingestion budget is spent. `GET /knowledge-bases/{kb_id}/metadata-schema` reports it: `metadata_reextract_in_progress`, and in `metadata_schema.reextract_progress` the run's counts, its `status` (`running`, `continuing`, `finished`, `timed_out`, `stopped`) and `chain` (`run`, `total`, and `done`, the documents earlier runs processed). Each section or split part has up to three attempts. Ordinary metadata extraction defaults to 120 seconds per attempt. Ordered collections use the [3,600-second preparation deadline](/docs/reference/limits-and-quotas#preparation-reading-condensing-and-register-limits) per attempt. A document that times out on all attempts is counted as failed, named in `last_reextract.timed_out_documents`, and retried once at the end. The response also carries `extracted_documents_by_type`, the number of documents a schema change for that type would re-extract.

```http
POST /knowledge-bases/{kb_id}/metadata-schema/reextract/stop
```

Ends the running re-extraction: the run finishes the documents in hand and no further run starts. `409` when none is running. Both need `knowledge_bases.manage`.

### Reorder knowledge bases

```http
PATCH /knowledge-bases/reorder
```

Sets `display_order` from a supplied ID ordering. Body: `{ "ordered_ids": ["<kb_id>", "<kb_id>", ...] }`.

## Documents

### Upload files

```http
POST /knowledge-bases/{kb_id}/documents/upload
```

Returns `202 Accepted`. Upload one or more files as `multipart/form-data` under the repeated field name **`files`**. Supported formats include PDF, DOCX, DOC, TXT, HTML, MD, CSV, XLSX, XLS, JSON, XML, RTF, ODT, and PPTX; the effective allow-list and per-file size cap come from the tenant and per-KB upload settings. ZIP archives are expanded into their child files. An optional `replace_doc_ids` form field (a JSON object mapping filename → existing document ID) replaces those documents: each new file becomes the next generation of the document it names, and the old one is retired once the new one is in place. The new generation keeps the access groups the replaced document's chunks carried and its metadata record. A replaced document that carried no groups stays unrestricted — the knowledge base's default ACL groups are not applied to an upload. If those groups cannot be read, the upload is refused with `503` and nothing changes.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/documents/upload \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -F "files=@product-guide.pdf" \
  -F "files=@faq.docx"
```

Response — an array of `DocumentResponse`, each starting in a transient status:

```json
[
  {
    "id": "a1b2c3d4-...",
    "filename": "product-guide.pdf",
    "source_type": "upload",
    "source_url": "minio://...",
    "has_original": true,
    "mime_type": "application/pdf",
    "file_size_bytes": 184320,
    "status": "pending",
    "chunk_count": 0,
    "is_active": true,
    "error_message": null,
    "created_at": "2026-07-07T12:01:00Z"
  }
]
```

Large files (for example wide CSVs) are split into shards internally; the list endpoint collapses shards into one row per upload (see below).

### Replace a file by uploading it again

A file whose name matches an active document in the knowledge base replaces it; you don't need `replace_doc_ids` for that. The new file becomes the next generation of the old document, exactly as if you had named it in `replace_doc_ids`: it keeps the old document's access groups and metadata record, the old document and its chunks leave retrieval when the upload is accepted, and the new one answers once its `status` is `ready`.

- **The match** is the exact filename, case-sensitive, against active documents that earlier calls of this operation created, from the dashboard or the API. Documents that arrived another way are never matched by name: email attachments, agent filings, files added from the upload library, cloud-drive files, and the items of an [ordered knowledge base](/docs/concepts/kb-orders), which refuses uploads anyway.
- **An inactive document of that name** is not matched: the file becomes a new document beside it, and the inactive one stays as it is until you activate or delete it. Naming an inactive document in `replace_doc_ids` is refused with `409` and a message that says it is inactive; activate it first, or upload without replacing.
- **A file a chat visitor uploaded** is not matched either, and naming one in `replace_doc_ids` is refused with `409` and a message that says a chat visitor uploaded it: the visitor's file stays as it is, so upload without replacing to add yours beside it. The same holds for any other document that did not come from this operation, such as a scraped page.
- **Several active documents of that name** are all retired; the newest one's access groups and metadata carry over.
- **Unchanged bytes** are not processed again: the response returns the document that is already there, with `upload_outcome: "deduplicated"` (see [below](#identical-content-is-stored-once)).
- **A name the request carries twice**, or one that `replace_doc_ids` maps, is not matched by name.
- **To keep both**, send the form field `replace_existing=false`.

Each document in the response lists what it replaced in `replaced_document_ids`, newest first, and `[]` when it replaced nothing:

```json
[
  {
    "id": "b4d66765-...",
    "filename": "faq.md",
    "status": "pending",
    "replaced_document_ids": ["094e95e9-..."]
  }
]
```

The audit entry `document.uploaded` names them as well, in `replaced_document_ids`.

### Identical content is stored once

A knowledge base keeps each content once. A file whose bytes equal a `ready` active document of the knowledge base that is readable by the same access groups the file would get stores nothing and starts no ingestion, whatever its filename and also with `replace_existing=false`: the response returns that existing document, under its own `id` and `filename`, with its current `status` and `operation_id`. Each document in the response says what the upload did with its file in `upload_outcome`:

| `upload_outcome` | Meaning |
|---|---|
| `created` | A new document; `replaced_document_ids` is `[]`. |
| `replaced` | A new document that replaced the documents in `replaced_document_ids`. |
| `deduplicated` | Nothing was stored: identical content is already the document this entry names. |

A client should report a `deduplicated` file as "identical content is already document …; nothing uploaded", not as uploaded. To store the same content a second time, change the bytes; to replace a document with identical bytes, name it in `replace_doc_ids`, which always creates a new generation.

To know before uploading, compare the file's SHA-256 with `file_sha256` in [List documents](#list-documents): it is the lowercase hex SHA-256 of the bytes each document was uploaded or synced with (a ZIP archive's member, not the archive), the value this comparison uses. A match on an active `ready` document means that upload would be `deduplicated`, unless the document is restricted to other access groups than the upload would give the file. `file_sha256` is `null` for a scraped page, a text or FAQ entry, a shard part and a document stored before the hash was recorded: their stored hash is not one of a file, so no file a client hashes would match it.

### Link an upload to its public web address

An optional `external_source_urls` form field records where each file is published, so a citation can link to that page instead of the stored file. It is a JSON object, sent as a string, that maps each final filename to an `https://` URL without credentials. Each name must match exactly one uploaded file, archive children included. Anything else is refused with `400`.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/documents/upload \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -F "files=@fee-schedule.pdf" \
  -F 'external_source_urls={"fee-schedule.pdf":"https://www.example.com/fees.pdf"}'
```

The upload response always shows `"external_source_url": null`, even when the map was valid: the response does not report this field. The URL is stored on the document at once:

- `GET /knowledge-bases/{kb_id}/documents` returns it as `external_source_url` on that document.
- Ingestion copies it onto every chunk of the document. When the knowledge base's metadata schema declares a column with the `source_url` role, that column's value is used instead.
- A citation links to it only when the knowledge base's `retrieval_config.citation_mode` is `source_url` or `source_url_only`. The default, `document`, links to the stored file. `source_url_only` shows no link for a document without a URL.

If the same bytes are already in the knowledge base with a different URL, the upload is refused with `409`; replace that document explicitly with `replace_doc_ids`.

### List documents

```http
GET /knowledge-bases/{kb_id}/documents
```

Returns an array of `DocumentResponse`, newest first, excluding soft-deleted documents. By default the list hides shard children so one uploaded file shows as one row; on a sharded primary, `total_chunk_count` is the sum across all shards while `chunk_count` is the primary's own slice. Pass `?include_shards=true` to surface every shard.

```bash
curl https://your-instance.com/api/v1/knowledge-bases/{kb_id}/documents \
  -H "Authorization: Bearer cbp_YOUR_API_KEY"
```

`DocumentResponse` fields:

| Field | Type | Notes |
|-------|------|-------|
| `id` | string | Document UUID. |
| `filename` | string | Display filename (shard suffix stripped). |
| `source_type` | string | `upload`, `user_upload`, `url`, `text`, or `faq`. |
| `source_url` | string \| null | `minio://…` for uploads (a storage key, not a link), the page URL for scraped docs, `faq://…` for FAQ entries. |
| `has_original` | boolean | `true` when the download route serves the original file (an upload with a stored object); `false` for scraped, text and FAQ entries. Offer the download route instead of presenting a `minio://…` key as a link. |
| `mime_type` | string \| null | File MIME type. |
| `file_size_bytes` | integer \| null | Stored size. |
| `file_sha256` | string \| null | Lowercase hex SHA-256 of the uploaded or synced file, the value upload deduplication compares ([details](#identical-content-is-stored-once)). `null` for scraped pages, text and FAQ entries, shard parts and documents stored before the hash was recorded. |
| `status` | string | `pending`, `processing`, `ready`, `failed`, or `deleted`. |
| `chunk_count` | integer | Chunks produced for this row. |
| `total_chunk_count` | integer \| null | Sum across a sharded upload (only on sharded primaries). |
| `is_active` | boolean | Whether this document is included in search. |
| `error_message` | string \| null | Populated when `status` is `failed`. |
| `created_at` | ISO 8601 | Creation timestamp. |
| `parent_document_id` / `shard_index` / `shard_total` | — | Sharding metadata; `null` for non-sharded documents. |

To fetch the shard breakdown of a single sharded upload:

```http
GET /knowledge-bases/{kb_id}/documents/{doc_id}/shards
```

### Get document content

```http
GET /knowledge-bases/{kb_id}/documents/{doc_id}/content
```

Returns the converted text, word count, content hash, and — for scraped documents with a flagged change — the pending content and its review reason.

### Delete a document

```http
DELETE /knowledge-bases/{kb_id}/documents/{doc_id}
```

Returns `204 No Content` after verified cleanup, or the shared `202 Accepted` cleanup response while durable provider cleanup continues. Soft-deletes the document (MongoDB), removes its Qdrant vectors and object-store blob, and decrements KB counters atomically. Deleting a shard child is retargeted at the primary, so the whole upload is torn down together.

### Reprocess a document

```http
POST /knowledge-bases/{kb_id}/documents/{doc_id}/reprocess
```

Returns `202 Accepted`. Clears the existing chunks and vectors and re-runs the pipeline against the stored source — use it after changing chunking settings. Reprocessing a sharded primary re-splits from scratch; reprocessing a single shard re-runs just that shard. Metered against the tenant's ingestion budget.

### Reprocess every failed document

```http
POST /knowledge-bases/{kb_id}/documents/reprocess-failed
```

Reprocesses the documents of the knowledge base whose status is `failed`, in one request instead of one per document. Each document goes through the same checks and steps as [Reprocess a document](#reprocess-a-document), so it needs the same `knowledge_bases.manage_documents` permission and is metered the same way. The whole call is one request against your rate limit.

| Query parameter | Type | Default | Description |
|-----------------|------|---------|-------------|
| `reconvert` | boolean | `false` | Convert each stored original upload again, as on the single route. |
| `limit` | integer | `100` | The most failed documents one call reaches, `1` to `200`. |
| `after` | document id | — | Continue after this document: the `next_after` of the previous call. |
| `source_types` | string | all | Comma-separated filter, for example `upload,user_upload`. |

```bash
curl -X POST "https://your-instance.com/api/v1/knowledge-bases/{kb_id}/documents/reprocess-failed?source_types=upload,user_upload" \
  -H "Authorization: Bearer cbp_YOUR_API_KEY"
```

```json
{
  "scheduled": ["3f0c…", "9a41…"],
  "skipped": [
    { "document_id": "b7d2…", "reason": "needs_rescrape", "detail": "This page has no stored content to reprocess; re-scrape it instead" }
  ],
  "remaining": 0,
  "next_after": null
}
```

- `scheduled` lists the documents queued for reprocessing. They leave the `failed` status, so repeating the call does not queue them twice.
- `skipped` lists the documents left as they were, with a stable `reason`: for example `no_longer_failed` (another request re-queued it first), `needs_rescrape`, `no_stored_content`, `no_stored_upload`, `stored_upload_missing`, `lifecycle_operation_in_progress` or `restored_work_held`. A skipped document keeps its `failed` status and its error.
- Documents are taken in id order. `remaining` counts the failed documents the call did not reach; pass `next_after` as `after` to continue past the ones it did, skipped ones included.
- A refusal that would hold for every later document stops the call at that document: `ingestion_budget_exhausted`, `storage_capacity_exceeded`, `storage_usage_unverifiable`, `stored_upload_unverifiable` or `cleanup_incomplete`. The documents after it count under `remaining`; call again once the cause is resolved.
- A failed part of a sharded upload whose original also failed is left to the original: reprocessing the original splits the upload again and replaces its parts.

In the Admin, **Reprocess failed (N)** does the same: next to the status filters in **Content › Content** for every failed document, and above the list in **Content › Sources › Documents** for failed uploads.

### Batch toggle active state

```http
PATCH /knowledge-bases/{kb_id}/documents/active
```

Activate or deactivate documents in bulk. Deactivated documents keep their content but are excluded from search results (their vectors are removed and restored on re-activation).

```bash
curl -X PATCH https://your-instance.com/api/v1/knowledge-bases/{kb_id}/documents/active \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "updates": [
      { "id": "doc_id_1", "is_active": false },
      { "id": "doc_id_2", "is_active": true }
    ]
  }'
```

Response: `{ "activated": 1, "deactivated": 1 }`.

### Bulk delete documents

```http
DELETE /knowledge-bases/{kb_id}/documents/bulk
```

Deletes documents in one call. Omit `source_types` to select every document, or pass a comma-separated query filter such as `?source_types=text,text_atomic,faq`. A completed request returns `{ "deleted_count": 3 }`; accepted background cleanup returns the shared `202 Accepted` response.

### Files of a document, and releasing a held one

A conversion with tables as Excel or privacy on keeps the files it wrote beside the text ([Files of a document](/docs/concepts/kb-ingestion#files-of-a-document)).

```http
GET /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/files
```

Returns `{document_id, status, privacy, files}`. `privacy` is the privacy report of the last conversion, or `null`. For an ordered item the source system declared built from redacted outputs it is `{"source_redacted": true, "placeholders": "court_file"}` (or `"document"`): the item was not redacted, and `source_redacted` is `true` on it in the document list ([details](/docs/reference/kb-order-roundtrip#items-derived-from-redacted-outputs)). Otherwise it names nobody: `document_mode`, `outputs_mode`, `clean`, `held`, `entities` (what was redacted, count by category such as `{"PERSON": 3, "ADRESSE": 6}`), `document` (how many `texts` and table `cells` got placeholders), and what makes a result not clean: `output_found` (count by category of what the converter's final check still finds in the text, the JSON and the workbook), `residuals` (`page`, `category` and `count` of what was found again in the redacted PDF; `found_again` is their number), `model_failed_pages`, `ocr_failed_pages`, `unread_pages`, and `metadata_left` and `parts_left` with the PDF field and part names in `metadata_fields_left` and `pdf_parts_left`. An ordered item declared built from the corpus (`redaction: derived`, [details](/docs/reference/kb-order-roundtrip#items-built-from-the-corpus)) also has `derived: true` and `unregistered`, a count by category of what it held that the corpus's privacy register does not. Each file has `id`, `kind` (`redacted_pdf`, `redacted_docx` (the redacted document as a Word file, with `export_docx`; a download only, never indexed), `tables_xlsx`, `conversion_report`, `privacy_vault`, and `privacy_review`, the Markdown review report of a redaction that is not clean), `filename`, `content_type`, `size_bytes`, `created_at`, `agent_readable` and `restricted`.

```http
GET /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/files/{file_id}
```

Returns the file. A `restricted` file (the report, the vault) is served only to a person signed in to the dashboard who holds `knowledge_bases.manage_documents`, and each read is audited (`document.privacy_file_read`); an API key or personal access token gets 403.

```http
POST /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/release
```

Releases a document whose status is `held` (its redaction was not clean and the knowledge base holds such documents): it is indexed as it was converted. Person-only, needs `knowledge_bases.manage_documents`, audited (`document.privacy_released`); `409` when the document is not held. A held conversation upload is released with `POST /api/v1/admin/uploads/{file_id}/release`, which converts its stored bytes again and publishes that conversion. An upload whose redaction is not clean has `redaction_not_clean: true` in `GET /api/v1/admin/uploads`, and its review report at `GET /api/v1/admin/uploads/{file_id}/privacy-review` (person-only, `knowledge_bases.manage_documents`, audited as `uploaded_document.privacy_file_read`). A document's `redaction_not_clean` in the document list says the same.

With `privacy_document` on, `GET .../documents/{doc_id}/download`, the chat download routes and the ZIP export serve the redacted PDF to every caller except a person in the dashboard who may manage the documents; a held document serves nothing (404).

### Download documents

An uploaded file's original bytes are retrievable at `GET /knowledge-bases/{kb_id}/documents/{doc_id}/download`, and every uploaded file in the KB can be exported as a single archive via `GET /knowledge-bases/{kb_id}/documents/download-all`. Extracted images from a converted document are served under `GET /knowledge-bases/{kb_id}/documents/{doc_id}/images/{image_name}`.

For both downloads, clients can read the suggested filename from the `Content-Disposition` response header. Prefer `filename*`, which carries the percent-encoded UTF-8 name, and use the quoted ASCII `filename` as a fallback.

## Text and FAQ entries

Text and FAQ entries are documents you author inline — no file needed. Both are ingested through the same pipeline as uploads (they run context-prefix generation, so they count against the ingestion budget) and appear in the document list with `source_type` `text` or `faq`.

### Create a text entry

```http
POST /knowledge-bases/{kb_id}/text-entries
```

Returns `201 Created`.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/text-entries \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Return Policy",
    "content": "We offer a 30-day return policy on all items...",
    "reference_url": "https://example.com/returns"
  }'
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `title` | string | Yes | 1–500 chars. |
| `content` | string | Yes | 1–100000 chars. |
| `reference_url` | string | No | Up to 2000 chars; shown as the source link. |
| `atomic` | boolean | No | Split each list item / paragraph into its own chunk. |
| `max_atomic_tokens` | integer | No | Token cap per atomic chunk (1–4096). |

### Create a FAQ entry

```http
POST /knowledge-bases/{kb_id}/faq-entries
```

Returns `201 Created`. A question/answer pair is stored as a single chunk for precise retrieval.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/faq-entries \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "question": "What are your business hours?",
    "answer": "Monday through Friday, 9 AM to 6 PM EST.",
    "reference_url": "https://example.com/contact"
  }'
```

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `question` | string | Yes | 1–500 chars. |
| `answer` | string | Yes | 1–10000 chars. |
| `reference_url` | string | No | Up to 2000 chars. |

Both create endpoints return a `TextFAQEntryResponse` (`id`, `source_type`, `title`/`content` or `question`/`answer`, `reference_url`, `status`, `chunk_count`, `is_active`, `created_at`).

### Other text/FAQ operations

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/knowledge-bases/{kb_id}/text-faq-entries` | List all text and FAQ entries. |
| GET | `/knowledge-bases/{kb_id}/text-faq-entries/export` | Export entries for backup or migration. |
| POST | `/knowledge-bases/{kb_id}/text-entries/bulk` | Create up to 200 text entries at once. |
| POST | `/knowledge-bases/{kb_id}/faq-entries/bulk` | Create up to 200 FAQ entries at once. |
| PATCH | `/knowledge-bases/{kb_id}/text-entries/{doc_id}` | Update a text entry (re-ingests). |
| PATCH | `/knowledge-bases/{kb_id}/faq-entries/{doc_id}` | Update a FAQ entry (re-ingests). |

## Web scraping

Scraping ingests web pages into a prose KB. The lifecycle is: **discover** URLs (from a homepage or sitemap), review and prune the discovered URL list, then **scrape** or **sync** to fetch and index the active pages. Scrape, discover, and sync endpoints return `202 Accepted` with a `ScrapeJob` you poll for completion. Scraping is metered against the tenant's ingestion budget.

### Start a scrape job

```http
POST /knowledge-bases/{kb_id}/scrape
```

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/scrape \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "urls",
    "urls": ["https://docs.example.com/getting-started"],
    "create_source": true
  }'
```

Request body (`ScrapeRequest`):

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `mode` | string | Yes | `homepage` (crawl a site from its homepage), `sitemaps` (parse `sitemap.xml`), or `urls` (scrape an explicit list). |
| `urls` | string[] | Yes | At least one URL (seeds, sitemap URLs, or the pages to scrape). |
| `settings` | object | No | Per-job scrape settings. |
| `create_source` | boolean | No | Persist a reusable web source for recurring re-scrapes. Default `false`. |
| `force` | boolean | No | Re-scrape even if content is unchanged. Default `false`. |

A page whose web source was removed is never scraped. With `mode: "urls"` and `create_source: false` (a re-scrape of existing pages), the URLs of such pages are left out of the job and listed in the response's `skipped` as `{ "url", "url_id", "reason": "web_source_inactive" }`; when no URL is left, the route answers `409` with the same list under `detail.skipped`. With `create_source: true` (an import), the web source the URLs are added to takes such a page over and scrapes it, which is how to bring a page of a removed web source back with fresh content. A sitemap or homepage run that finds the URL does the same. Only the response that starts a job carries `skipped`.

### Discover URLs without scraping

```http
POST /knowledge-bases/{kb_id}/discover
```

Registers URLs from a homepage or sitemap as source URLs **without** fetching content — useful for reviewing what will be included before committing. Body (`DiscoverRequest`): `mode` (`homepage` or `sitemaps`), `urls` (≥ 1), and optional `create_source`.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/discover \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "mode": "sitemaps", "urls": ["https://docs.example.com/sitemap.xml"], "create_source": true }'
```

### Poll job status

```http
GET  /knowledge-bases/{kb_id}/scrape            # list all jobs
GET  /knowledge-bases/{kb_id}/scrape/{job_id}   # one job
POST /knowledge-bases/{kb_id}/scrape/{job_id}/cancel
```

A `ScrapeJobResponse` carries `id`, `job_type`, `status` (`pending`, `running`, `processing`, `completed`, `failed`, `cancelled`), `progress`, `stats`, `error_message`, and timestamps. The detail GET also returns `retrying_total` and up to 50 `retrying` pages, most attempts first. Each row gives the `url_id`, `url`, `attempts`, `max_attempts` and the next eligible time (`next_attempt_at`, when known). A reason of `attempt_failed` includes the page error when it can be matched to that attempt. Otherwise `error` is null. With `attempt_unfinished`, an earlier attempt stopped before recording a result. The reason `storage_size_unknown` means the page is waiting for the workspace storage size to be measured. Its `error` is null. The storage wait ends when its retry is published. Only eligible pending work for the current page generation of a running job appears here. URL rows expose `retry_reason` separately from their last scrape error. An older worker can finish writing its page error after the next attempt is published. While that delivery is unclaimed, the error can still identify the preceding attempt if it was the only possible writer. A missing write or several possible writers leave the legacy outcome unknown. The URL keeps its last error, and the job lists a retry only when it has an attributable reason. Other job responses leave the list empty and the total null.

Poll the job until its status is terminal:

```python
import requests, time

BASE = "https://your-instance.com/api/v1"
H = {"Authorization": "Bearer cbp_YOUR_API_KEY", "Content-Type": "application/json"}
kb_id = "YOUR_KB_ID"

job = requests.post(f"{BASE}/knowledge-bases/{kb_id}/scrape", headers=H, json={
    "mode": "homepage",
    "urls": ["https://docs.example.com"],
    "create_source": True,
}).json()

while True:
    status = requests.get(f"{BASE}/knowledge-bases/{kb_id}/scrape/{job['id']}", headers=H).json()
    if status["status"] in ("completed", "failed", "cancelled"):
        break
    time.sleep(5)

print(status["stats"])
```

### Sync a knowledge base

```http
POST /knowledge-bases/{kb_id}/sync
```

Reconciles the KB against its ground truth (sitemaps / URL list): new URLs are scraped, existing URLs are checked for changes, stale URLs are removed. Body (`SyncRequest`) is all optional: `mode`, `urls`, `settings`, `force`, `allow_mass_delete`. Send `{}` to sync from the KB's saved sources.

**The reconciler refuses degenerate diffs.** A sync whose resolved ground truth is empty is always aborted with nothing deleted — a sitemap that momentarily returns nothing must not be read as "the site has no pages". A sync that would remove `SYNC_MAX_STALE_RATIO` (default `0.5`) or more of the active URLs is aborted unless you pass `"allow_mass_delete": true`. Knowledge bases with fewer than `SYNC_STALE_RATIO_MIN_CORPUS` (default `10`) active URLs skip the ratio check but are still blocked from losing every page. An empty ground truth is never overridable — use the bulk `remove` URL action for a deliberate wipe.

The abort happens in the worker, not at request time: `POST /sync` still returns `202` with a job. The refusal surfaces as that `ScrapeJob` reaching `status: "failed"` with the reason in `error_message`, so poll the job rather than relying on the HTTP status.

### Manage web sources

Web sources are persistent scrape configurations you can re-run to keep a KB in sync.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/knowledge-bases/{kb_id}/web-sources` | List configured web sources. |
| PATCH | `/knowledge-bases/{kb_id}/web-sources/{source_id}` | Update a source's URL list, settings, or status. On a URL-list source, removing a URL from the list deactivates it and soft-deletes its document; the page stays restorable while inside the retention window. On a sitemap or homepage source, the list names where pages are found, so changing it removes no pages; a later sync removes pages that no listed sitemap still contains. |
| POST | `/knowledge-bases/{kb_id}/web-sources/{source_id}/run` | Re-run additive discovery/scraping for the source (default, empty body or `{"reconcile": false}`). Pass `{"reconcile": true}` on an active Sitemaps source or single-URL Website source to run opt-in complete source reconciliation using only the source's stored URLs and settings with `allow_mass_delete=false` (extra fields such as incoming URLs are rejected). Returns `202` + a `ScrapeJob`; if the listing is partial or the source changes mid-crawl, pages are kept and `stats.listing_incomplete` explains why nothing was removed. |
| DELETE | `/knowledge-bases/{kb_id}/web-sources/{source_id}` | Deactivate the source and soft-delete its indexed content. Its URLs move to `status: "removed"` and stay restorable for the retention window; `?hard_delete=true` removes the source row itself, not the retained page content. |

### Manage individual URLs

```http
GET /knowledge-bases/{kb_id}/urls
```

Use `?skip_reason=shared_text` to page through URLs that have no stored version and returned text also seen at other URLs. Each row carries its URL and `skip_reason`. Dashboard operators with unrestricted document access also receive `shared_text_excerpt` (up to 160 characters) when document privacy is off. Other readers receive `null` for the excerpt. The next regular sync fetches these pages again. In the scrape job’s `stats`, `skip_shared_text` counts them separately from `skip_site_outage`. Both counts contribute to `urls_skipped`.

Lists discovered/registered URLs, paginated and filterable via query params: `status` (including `gone` for URLs retired automatically after HTTP `404`/`410`), `document_status`, `active` (boolean), `unlisted` (boolean — pages absent from their source's latest complete listing, which bypass stale sitemap `lastmod` on scheduled sync while still honouring conditional `304`), `search`, `page` (default 1), and `per_page` (default 50, max 10000). Returns `{ items, total, page, per_page }`.

Pages retired as `status: "gone"` leave retrieval immediately without setting `excluded_at`, so they recover automatically when listed again or when a subsequent fetch answers `200`. Pages switched off manually keep `excluded_at` and stay off; transient failures (`5xx`, timeouts, bot challenges, consent pages) and incomplete listings never retire a document.

```bash
curl "https://your-instance.com/api/v1/knowledge-bases/{kb_id}/urls?active=true&per_page=200" \
  -H "Authorization: Bearer cbp_YOUR_API_KEY"
```

| Method | Endpoint | Description |
|--------|----------|-------------|
| PATCH | `/knowledge-bases/{kb_id}/urls/{url_id}` | Update a URL's `active`, `priority`, `category`, `description`, or scrape-scheduling fields. |
| POST | `/knowledge-bases/{kb_id}/urls/{url_id}/reprocess` | Re-fetch and re-process a single URL. **Append-only** — it touches only this URL and can never deactivate or remove any other page in the KB. Returns `202` + `SourceURLResponse`. |
| POST | `/knowledge-bases/{kb_id}/urls/{url_id}/approve-update` | Approve a flagged content change and re-index. |
| POST | `/knowledge-bases/{kb_id}/urls/{url_id}/reject-update` | Discard a flagged content change, keep the old content. |
| POST | `/knowledge-bases/{kb_id}/urls/bulk` | Apply a bulk action to many URLs. |

Bulk action body (`BulkURLRequest`):

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `action` | string | Yes | One of `activate`, `deactivate`, `reprocess`, `remove`, `force_next_scrape`, `snooze`, `clear_snooze`, `retry_failed`, `approve_update`, `reject_update`. |
| `url_ids` | string[] | Yes | URL IDs to act on. |
| `skip_until` | string | No | ISO datetime — required for `snooze`. |

Response: `{ "action": "reprocess", "affected": 2, "skipped": [{ "url_id": "…", "reason": "web_source_inactive" }] }`.

`reprocess`, `force_next_scrape` and `retry_failed` only take effect through a scrape, and a page whose web source was removed is never scraped. Such pages are left alone and listed in `skipped` with the reason `web_source_inactive`; the rest of the selection is processed, and `affected` counts only those. The single-URL `reprocess` route answers `409` for the same page.

`approve_update` and `reject_update` settle the held updates of up to 500 pages in one call: each page goes through its single-URL `approve-update` or `reject-update` route. A page that route refuses is listed in `skipped` with the reason `no_pending_update`, `not_found`, `ingestion_budget_exhausted` or `retry` (the page is busy; call again) and the route's message in `detail`; the other pages are still decided. Other actions return an empty `skipped`.

`reprocess` dispatches one append-only job per selected URL, so a bulk reprocess never reconciles the whole knowledge base. `remove` deactivates the URL and soft-deletes its document to `status: "removed"` — recoverable through the restore endpoints below while inside the retention window — whereas `deactivate` only drops the vectors and leaves the URL registered.

### Restore removed pages

Restoring re-indexes the retained copy in the document store: no re-fetch, no re-chunking, and no contextual-prefix LLM pass. The retained chunks are re-embedded with the active profile before they return to Qdrant, so embedding-provider usage applies. Restore works only while the page is inside its retention window (`MONGODB_DELETED_TTL_DAYS`, default 30 days); past that the URL is re-registered but needs a fresh scrape.

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/knowledge-bases/{kb_id}/urls/{url_id}/restore` | Restore one removed page. Returns `202` + `{ knowledge_base_id, requested, skipped }`, or `409` with `detail.code: "web_source_inactive"` for a page whose web source was removed. |
| POST | `/knowledge-bases/{kb_id}/urls/restore-deleted` | Restore a selection, or every removed page in the KB. Returns `202` + `{ knowledge_base_id, requested, skipped }`. |

Body for `restore-deleted` is optional:

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `url_ids` | string[] | No | Omit to restore **every** removed page in the knowledge base. An unknown or cross-KB id returns `404`. |
| `reason` | string | No | Recorded in the audit trail. |

Both are additive: they put back the pages you target and touch nothing else, so neither can remove or deactivate anything. Pages whose retained content has expired are reported in the worker result rather than silently skipped.

A removed page whose web source was removed stays removed: a restored copy could never be updated, because every scrape skips it. `restore-deleted` and undo list such pages in `skipped` with the reason `web_source_inactive` and restore the rest; `requested` counts only those. To bring such a page back, import its URL again (see [Start a scrape job](#start-a-scrape-job) with `create_source: true`).

### Undo a scrape run

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/knowledge-bases/{kb_id}/scrape/{job_id}/undo-preview` | What an undo would put back: `{ job_id, removed_by_this_run, restorable, expired, source_removed }`. `source_removed` counts pages whose web source was removed since; they stay removed. |
| POST | `/knowledge-bases/{kb_id}/scrape/{job_id}/undo` | Restore exactly the pages this run removed. Returns `202` + `{ knowledge_base_id, requested, skipped }`, `400` when the run has no removed pages left to put back, or `409` when all of them belong to a web source that was removed since. |

Undo is additive and idempotent: it restores only pages that are *still* removed, so a page re-scraped or deliberately removed again since the run is left alone. It covers scrape and sync runs — operator bulk removes are recovered through the restore endpoints above.

## Structured knowledge bases

A structured KB wraps a SQLite database and exposes its rows to the agent as searchable, filterable tools — good for catalogs, inventories, and directories. The lifecycle is: create the KB with `kb_type: "structured"` → upload a SQLite file (auto-introspection) → review and adjust the schema config → start indexing → the data is queryable.

### Upload a SQLite file or a table

```http
POST /knowledge-bases/{kb_id}/structured/upload
```

Returns `202 Accepted`. Send the file as `multipart/form-data` under the field name **`file`** (singular). A SQLite file is recognized by its magic bytes; a `.csv`, `.tsv`, `.xlsx`, `.json` or `.jsonl` file is converted to a one-table SQLite file first ([how](/docs/concepts/structured-kbs#uploading-a-spreadsheet-csv-or-json)), and anything else is refused with `400` and the reason. The result is checked against the size limit, stored, and introspected; identical bytes on a healthy config are skipped, and the same table converts to the same bytes.

```bash
curl -X POST https://your-instance.com/api/v1/knowledge-bases/{kb_id}/structured/upload \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -F "file=@products.sqlite"
```

Response: `{ "message": "SQLite file uploaded. Schema introspection started.", "config_id": "...", "file_hash": "...", "file_size_bytes": 12345 }`.

### Read and update the config

```http
GET   /knowledge-bases/{kb_id}/structured/config
PATCH /knowledge-bases/{kb_id}/structured/config
```

`GET` returns a `StructuredKBConfigResponse` (`status`, `tool_name`, `tool_description`, `schema_snapshot`, `column_overrides`, `display_mapping`, `row_count`, `max_results`, …). `indexing_progress` contains only `rows_indexed`, `total_rows`, and `eta_seconds`. Durable source work is summarized separately as `source_lifecycle.state` (`idle`, `storing_snapshot`, `finalizing_update`, `retiring_previous_snapshot`, `clearing`, or `cleanup_failed`), an optional `source_lifecycle.started_at`, and `source_mutations_blocked`. Internal object paths, task IDs, metering IDs, and recovery markers are never part of the customer response. `PATCH` adjusts column behavior and tool settings before indexing:

```bash
curl -X PATCH https://your-instance.com/api/v1/knowledge-bases/{kb_id}/structured/config \
  -H "Authorization: Bearer cbp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "tool_name": "search_products",
    "tool_description": "Search the product catalog",
    "column_overrides": {
      "price": { "searchable": true, "filterable": true, "type": "numeric" },
      "category": { "filterable": true, "type": "categorical" }
    },
    "max_results": 10
  }'
```

`PATCH` accepts `column_overrides`, `display_mapping`, `display_name`, `tool_name`, `tool_description`, `detail_tool_enabled`, `detail_card_prompt`, `max_results` (1–100), `max_enum_values` (1–200), and `selected_table` (switch tables in a multi-table SQLite file).

### Index and manage

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/knowledge-bases/{kb_id}/structured/start-indexing` | Begin indexing after schema review (requires status `schema_review`). Returns `202`. |
| POST | `/knowledge-bases/{kb_id}/structured/cancel-indexing` | Cancel an in-flight introspection/indexing task. |
| POST | `/knowledge-bases/{kb_id}/structured/re-index` | Re-index from the already-uploaded SQLite file. Returns `202`. |
| DELETE | `/knowledge-bases/{kb_id}/structured/data` | Reset the structured data (keeps the KB and config shell). |
| GET | `/knowledge-bases/{kb_id}/structured/records/{record_id}` | Fetch a single indexed record. |
| POST | `/knowledge-bases/{kb_id}/structured/generate-upload-key` | Mint a dedicated, narrowly-scoped key for pushing SQLite or table updates. |
| DELETE | `/knowledge-bases/{kb_id}/structured/upload-key` | Revoke that upload key. |

> [!NOTE]
> **Querying** a structured KB (filtered records) uses `POST /knowledge-bases/{kb_id}/structured/search`, which is documented on the read surface — see [KB Search API → structured search](/docs/channels/kb-search-api#structured-kb-search). The `/structured/query-test` endpoint is the dashboard's diagnostic twin.

## Errors

| Status | Meaning | Common causes |
|--------|---------|---------------|
| `400` | Bad request | Missing/invalid fields, unsupported file type, file too large, wrong KB type for the operation, tenant limit reached, duplicate KB name, KB not in the required state. |
| `401` | Unauthorized | Missing or invalid API key / expired session. |
| `403` | Forbidden | API key lacks the `knowledge_base` scope, or a JWT user lacks the required `knowledge_bases.*` permission. |
| `404` | Not found | Unknown or cross-tenant `kb_id`, `doc_id`, `job_id`, or `url_id`. |
| `409` | Conflict | State conflict — for example enabling user uploads on a second KB when another already has them enabled. |
| `422` | Validation error | Field type mismatch, invalid UUID, out-of-range value. |
| `429` | Rate limited | Too many requests — back off and retry. |
| `500` | Server error | The API answered and failed. Retry with backoff; the JSON `detail` is safe to log. |
| `502` `503` `504` | Proxy could not reach the API | A deploy or a restart. Temporary — retry with backoff. The body is **not** from the API (`{"error": "upstream_unavailable", …}`, header `X-Upstream-Down: 1`, no `X-Request-ID`), so never display it. |

Errors return JSON: `{ "detail": "API key missing required scope: knowledge_base" }` — except the last row, where the body comes from the proxy rather than from this API.

## A complete flow

Create a KB, ingest a document and a FAQ entry, wait for processing, then confirm the KB is populated. (To *query* the KB, switch to the [KB Search API](/docs/channels/kb-search-api).)

```python
import requests, time

BASE = "https://your-instance.com/api/v1"
KEY = "cbp_YOUR_API_KEY"
H = {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"}
AUTH = {"Authorization": f"Bearer {KEY}"}  # no Content-Type for multipart

# 1. Create a knowledge base
kb = requests.post(f"{BASE}/knowledge-bases", headers=H, json={
    "name": "Support Articles",
    "description": "Customer support articles and FAQs",
    "content_language": "en",
}).json()
kb_id = kb["id"]

# 2. Upload a document
with open("guide.pdf", "rb") as f:
    requests.post(
        f"{BASE}/knowledge-bases/{kb_id}/documents/upload",
        headers=AUTH,
        files={"files": ("guide.pdf", f, "application/pdf")},
    )

# 3. Add a FAQ entry
requests.post(f"{BASE}/knowledge-bases/{kb_id}/faq-entries", headers=H, json={
    "question": "How do I reset my password?",
    "answer": "Go to Settings > Security > Reset Password.",
})

# 4. Wait for processing to settle
while True:
    docs = requests.get(f"{BASE}/knowledge-bases/{kb_id}/documents", headers=H).json()
    if not any(d["status"] in ("pending", "processing") for d in docs):
        break
    time.sleep(3)

kb = requests.get(f"{BASE}/knowledge-bases/{kb_id}", headers=H).json()
print(f"Ready! {kb['document_count']} docs, {kb['total_chunks']} chunks")
```

## Knowledge base orders — a corpus a source system keeps in step

A different way in, for a different job. Everything above is a knowledge base
you build: you create it, you upload documents, you decide when it is done. A
knowledge base order is the opposite — an external system declares what the corpus
should contain, and the platform converges on that declaration and reports back.

It is domain-neutral by design: any corpus whose contents live in another system
and change there — a regulatory case file, an equipment manual set, an audit
dossier, or a project archive — has the same shape.

> [!TIP]
> This section is the reference. For a walkthrough with working code — computing
> the fingerprint, sending the first order, polling, sending only what changed,
> and verifying the signed callback — see
> [Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system).

> [!NOTE]
> The **Knowledge base orders** feature flag ships disabled and is resolved per
> tenant. While it is off, otherwise admissible requests to the by-reference
> endpoints (`/by-ref/{external_ref}/order`, `/items`, `/preparation`, and
> `/privacy-register`) get `404` at the flag check, with
> `reason_code: "order_resource_disabled"`. Order history (`/orders*`,
> `/{kb_id}/order-binding`), profile CRUD/schema/settings routes, and
> `GET /api/v1/meta/capabilities` remain available even while the flag is off.

For the complete wire contract, field bounds, worked requests and recovery
actions, read the [KB-order roundtrip integration contract](/docs/reference/kb-order-roundtrip).

### The resource

```http
POST /api/v1/knowledge-bases/by-ref/{external_ref}/order        set, extend or ask
GET  /api/v1/knowledge-bases/by-ref/{external_ref}/order        the report, no body
POST /api/v1/knowledge-bases/by-ref/{external_ref}/items        hand one item over
GET  /api/v1/knowledge-bases/by-ref/{external_ref}/preparation  preparation evidence per document
```

`{external_ref}` is the *source system's* identifier, opaque to the platform.
The literal `by-ref` segment exists so that two kinds of key never share one
path position: `/knowledge-bases/{kb_id}` carries the platform's UUID.

Authentication is an API key carrying the dedicated `knowledge_bases.order`
scope — it grants `/by-ref/{external_ref}/order`, `/items`, and `/preparation`
and nothing else. Reading a pseudonymized corpus's privacy register
(`GET /by-ref/{external_ref}/privacy-register`) is separate: on an API key it
requires `privacy_registers.read` **by itself** (not combined with
`knowledge_bases.order`), and on a dashboard session it requires a signed-in
person with `knowledge_bases.manage_documents` (personal access tokens are
refused). On a dashboard session, `POST …/order` and `POST …/items` require
`knowledge_bases.manage`, while `GET …/order` and `GET …/preparation` require
`knowledge_bases.view`.

Five read endpoints serve the dashboard and operators rather than the source
system:

```http
GET /api/v1/knowledge-bases/order-profiles               the configured profiles, and whether each is usable (settings.manage / knowledge_base)
GET /api/v1/knowledge-bases/{kb_id}/order-binding        is this corpus order-driven? (knowledge_bases.view / knowledge_base)
GET /api/v1/knowledge-bases/orders                       the tenant's orders, newest first (state, external_ref, external_ref_contains, limit, cursor)
GET /api/v1/knowledge-bases/orders/{order_id}            one order: report, items with outcome, fetch attempts, callback deliveries
GET /api/v1/knowledge-bases/orders/{order_id}/manifest   what that order asked for, as JSON
```

The four order-history and binding reads (`/{kb_id}/order-binding`, `/orders`,
`/orders/{order_id}`, `/orders/{order_id}/manifest`) require
`knowledge_bases.view` on a dashboard session and `knowledge_base` on an API
key; `GET /order-profiles` requires `settings.manage` on a dashboard session
and `knowledge_base` on an API key. All of them remain withheld from a
`knowledge_bases.read` key. For creating, reading, and editing profiles and
order settings programmatically, see
[Order profile and tool API](#order-profile-and-tool-api) below.

The detail read also accepts `state` and `external_ref`. They are the list's own
filters and decide only `previous_id`, `next_id`, `position` and `total` — the
neighbours of this order in the list the reader was looking at, so that stepping
from one order to the next stays inside the filter they chose. They never change
which order is returned.

The manifest is a read of its own because it can be large: the contract allows
5000 items, and the detail is polled every five seconds while an order runs. It
names its own provenance in `source`. When the request body was recorded,
the response says `delivered` and includes the original body with any
`retrieval.token` replaced by `[redacted]`. With no stored body, the response
says `reconstructed` and rebuilds the body from the stored manifest
rows, which is a weaker record and says so in `caveats`: the `created_at` the
source system sent was never stored, the item fields outside the fingerprint are
taken from the most recent delivery at the same fingerprint (12.5), and an
increment's stored manifest is the state it produced rather than the change it
sent. `caveats` is never empty in either case.

### Where to look

Everything the order flow records is on the dashboard, in three places. **Knowledge
bases → KB Orders** lists every order of the tenant with the report it was given —
state, progress, difference, whether the corpus answers — and opens into one
order's manifest items with what became of each (the document's status, a fetch
failure with its reason, or outstanding), the corpus's fetch attempts with their
retry budget, and the callback outbox with attempts, last status and last error.
A fetch row shows which item it is and whether it worked; open it for the address
requested, what the source answered, how long it took and how much came back. The
order's own manifest is behind *Show the manifest*, loaded only when asked for.
The list filters by state and by corpus, and both filters are in the URL, so a
narrowed list can be linked — and a row carries them onward, so stepping through
orders from the detail page stays inside the list it was opened from. The
knowledge base's own **Settings** tab carries the *Order binding* card for the
latest order, with a **KB Orders for this corpus** link that opens the list
already narrowed to it. The **Audit log** records
`knowledge_base_order.target_accepted` for every accepted order and
`knowledge_base_order.item_uploaded` for a direct handover. For dashboards,
eleven Prometheus series count the flow: `chatflow_kb_orders_total`,
`chatflow_kb_order_terminal_total`, `chatflow_kb_order_items_total`,
`chatflow_kb_order_publish_latency_seconds`, `chatflow_kb_order_callbacks_total`,
`chatflow_kb_order_callback_backlog`, and — for orders that stopped moving —
`chatflow_kb_order_redrives_total` with
`chatflow_kb_order_oldest_open_age_seconds`.
`chatflow_kb_order_oldest_open_age_seconds` is the one to alert on: it rises
while an order sits in `accepted` or `in_progress` and falls again the moment
nothing is open, and the API reads it from PostgreSQL on every scrape. The
direct hand-over and the bodyless status read carry outcome counters of their
own, `chatflow_kb_order_handovers_total` and
`chatflow_kb_order_status_reads_total`, because neither of them is an order.
`chatflow_kb_order_schema_refusals_total{tenant_id, code}` is the one to read
when a source system reports that everything it sends is refused while none of
those counters moves: it counts what the request schema turned away before any
handler was reached — a reference outside the permitted alphabet, a body that did
not parse, a required field that is absent — and the `kb_order_schema_refused`
log line beside it names the reference and the field. The two list and detail
reads above are
the page's own; they need `knowledge_bases.view` on the dashboard and the ordinary
`knowledge_base` scope on an API key, never the order scope.

### The corpus is created, never chosen

An order does not point at an existing knowledge base, and there is no way to
make it. The first accepted `full` order **creates** one, from the profile, and
binds it to the `external_ref`; every later order on that reference reaches the
same corpus. `case_reference` is what the knowledge base is **named**, so choose
it as a name a person will recognise in the knowledge base list, not only as a
file number.

Two corpora can share a case reference. If that display name is taken, the
platform tries a name with the `external_ref` appended
(`Turbine Unit 7 — 2026 (export-2026-0815)`), followed by numbered variants.
If all 50 candidates are taken, the request returns
`409 case_reference_exhausted`. A concurrent creation can also return
`409 knowledge_base_exists`.

That the order path never *adopts* an existing knowledge base is a different
rule and it still holds: an order claims to know the corpus's **complete**
target state and retires whatever its manifest omits. Pointed at a knowledge
base somebody had been uploading to, the first `full` order would retire every
uploaded document. So the order path only ever touches what it created itself.

Where this is visible afterwards: the report carries `knowledge_base_id`, and
the knowledge base's own **Settings** tab shows a read-only card naming the
external reference, the profile and version, the source, the state of the last
order and the agreed fingerprint.

### One order, three shapes

| `kind` | What it says |
|---|---|
| `full` | this is the complete contents |
| `increment` | these items change, these are gone, on top of the state named in `base_fingerprint` |
| `status` | how far along is it — and, with a `retrieval` block, here are fresh credentials for the source already bound, or none at all |

### The fingerprint is the agreement

Every shape carries a `fingerprint`: SHA-256 over an RFC 8785 canonicalisation
of `{document_id, version, checksum}` for each item, sorted by `document_id`.
Business metadata is outside it deliberately — correcting a folder name must not
look like a new corpus.

That one value does three jobs, which is why the rules read the way they do:

- **Idempotency.** A `full` order whose fingerprint already *is* the current
  target reuses the order and returns its report. The resend can still update
  item metadata, reference selections and retrieval credentials. Corrected
  item metadata reaches shown names, source fields and summaries shortly after
  the response, without a new order or callback.
- **Compare-and-swap.** An `increment` names `base_fingerprint` and is accepted
  only against the last *accepted* target — not the one currently answering. A
  changed `full` order on a known corpus must name `expected_fingerprint`.
- **Proof.** The platform recomputes the target from the items and refuses
  `422 fingerprint_not_derivable` if the claim does not match. On an
  increment, it checks `base_fingerprint` before applying the delta and
  recomputing the target. On a full order, it verifies the target before
  checking for replay or comparing `expected_fingerprint`.

Orders for an existing corpus are serialised. If the first change makes the
second request's base or expected fingerprint stale, the second returns
`409` with `current_fingerprint`. Concurrent first creations can return
`409 order_superseded`. Use `current_fingerprint` when supplied, or read the
latest report before retrying.

### Destinations are configured, never supplied

`retrieval.base_url` must equal or lie below an HTTPS source base directory configured for the tenant (same host and port, at a path-segment boundary), and
`callback.target` is the **key** of a configured destination rather than a URL.
An order selects; it never points somewhere new. Unconfigured values are
`422 retrieval_source_not_allowed` and `422 callback_target_unknown`, refused
before any state changes.

### Credentials are optional; the address is not

`retrieval.token` and `retrieval.expires_at` may both be left out. Omitted, they
say the source needs no bearer credential and the access does not expire: the
platform fetches with **no `Authorization` header at all** and never holds an
item waiting for a renewal. Use this when the source is protected some other way
— a private network, mutual TLS, an address allow-list — rather than inventing a
token nothing checks.

The default descriptor requires `base_url` and each item's relative `path`.
Sources that serve immutable document revisions can select a configured base
by name and let the instance derive those paths. Both forms require the
expected SHA-256 of each item's bytes. The named form also accepts MD5, as
`md5:` followed by 32 lowercase hex digits, and the instance verifies the
download with the algorithm the item names. See [Fetch by document ID and version](/docs/reference/kb-order-roundtrip#fetch-by-document-id-and-version).

One consequence worth knowing: a `retrieval` block that is **present** without a
token **clears** a credential bound earlier, and the corpus is fetched
unauthenticated from then on. To leave a binding alone, leave the whole
`retrieval` block out — which is what an ordinary `status` call does.

### Order profile and tool API

Tools, developer kits, and automation configure KB order profiles and tenant
order settings through a dedicated interface. Profile write and settings routes
require `settings.manage` on a dashboard session and `admin` on an API key;
discovery, listing, schema propagation, and preparation-state routes use their
own permissions as shown in the table below.

| Method and path | Purpose | Dry run | Auth (JWT / API key) |
|---|---|---|---|
| `GET /api/v1/meta/capabilities` | Announces `kb_order_profiles` (`schema_version`, `schema_path`, `operations`, `preparation_enabled_for_tenant`) | — | any authenticated user / `knowledge_base` or `admin` |
| `GET /api/v1/knowledge-bases/order-profiles/schema` | Published JSON Schema of the profile PUT body (`x-schema-version`) with HTTP refusal and profile warning codes | — | `settings.manage` / `admin` |
| `GET /api/v1/knowledge-bases/order-profiles` | List configured profiles with usability, extraction, answering, access, and collection information. Add `?include=version` for document versions | — | `settings.manage` / `knowledge_base` |
| `POST /api/v1/knowledge-bases/order-profiles` | Create an empty profile or copy an existing profile using `copy_of` and an optional `copy_of_version`. Supports `Idempotency-Key` | `?dry_run=true` | `settings.manage` / `admin` |
| `GET /api/v1/knowledge-bases/order-profiles/{slug}/document` | Read the whole profile (`profile`, `version`, read-only `limits`) as one JSON document | — | `settings.manage` / `admin` |
| `PUT /api/v1/knowledge-bases/order-profiles/{slug}/document` | Atomically validate and save the whole profile and its managed step harnesses. Queues no preparation | `?dry_run=true` | `settings.manage` / `admin` |
| `DELETE /api/v1/knowledge-bases/order-profiles/{slug}` | Remove a profile entry, delete its unreferenced sole dedicated template and unreferenced managed step harnesses, or release harnesses with live consumers to Solutions | `?dry_run=true` | `settings.manage` / `admin` |
| `POST /api/v1/knowledge-bases/order-profiles/{slug}/propagate-schema` | Preview or apply the profile's metadata schema to ordered collections without a preparation pin | body `{"dry_run": true}` (default) | `settings.manage` + `knowledge_bases.manage` / `knowledge_base` |
| `GET /api/v1/knowledge-bases/order-profiles/{slug}/collections` | List collections, profile comparisons and open finding counts | — | `settings.manage` / `admin` |
| `GET /api/v1/knowledge-bases/order-profiles/{slug}/preparations` | List collections with a changed pin or recorded preparation progress or batch status | — | `settings.manage` / `admin` |
| `POST /api/v1/knowledge-bases/order-profiles/{slug}/preparations` | Preview preparation or confirm the preview to start or resume it | omit `confirmation` | `settings.manage` / `admin` |
| `GET /api/v1/knowledge-bases/order-profiles/{slug}/preparations/{knowledge_base_id}/affected-documents` | Page through documents blocking preparation | — | `settings.manage` / `admin` |
| `POST /api/v1/knowledge-bases/order-profiles/{slug}/preparations/{batch_id}/cancel` | Cancel collections still waiting in a batch | — | `settings.manage` / `admin` |
| `GET /api/v1/knowledge-bases/order-settings` | Read `kb_orders_version`, connection/default settings, and boolean `callback_secrets_set`. The response omits secret values and unrelated tenant settings | — | `settings.manage` / `admin` |
| `PATCH /api/v1/knowledge-bases/order-settings` | Update retrieval sources, callback targets, write-only `callback_secrets`, defaults, and the tenant sign-in gate (with `profile_access`) | `?dry_run=true` | `settings.manage` / `admin` |
| `GET /api/v1/knowledge-bases/by-ref/{external_ref}/preparation` | Paginated reading, condensing, and index preparation evidence for the accepted target manifest. Add `?include=findings` for finding counts | — | `knowledge_bases.view` / `knowledge_bases.order` |
| `GET /api/v1/knowledge-bases/by-ref/{external_ref}/findings` | Filter and page through visible preparation findings | — | `knowledge_bases.view` / `knowledge_bases.order` |
| `POST /api/v1/knowledge-bases/by-ref/{external_ref}/findings/judge` | Judge visible findings or start preparation for their collection | — | `settings.manage` / `admin` |

### Listing profiles and resolving managed resources

Both profile list forms return `access_mode`, `access_mode_chosen`, `version`,
and `collection_count`. A legacy profile can show a suggested mode with
`access_mode_chosen: false`. By default, `version` is null. Add the exact query
`?include=version` to compute the same opaque version as the profile document
for each resolvable profile. An unresolvable profile still returns null. This
option performs document-version work per profile. `collection_count` counts
distinct collection IDs linked to that slug by this tenant's order references.

A new collection pins its preparation profile when its first order is accepted.
Saving a profile leaves that collection and its running preparation on the pinned version.
Subsequent orders for the same external reference also use that pin.
The profile list reports `earlier_profile_collections` and groups that count by
`first_changed_steps`. On `GET /api/v1/knowledge-bases/by-ref/{external_ref}/preparation`,
`collection.changed_steps` lists the changed steps in preparation order and
`collection.first_changed_step` gives the first one. Older collections created before pinning
omit those two snapshot fields and report the comparison supported by their recorded preparation evidence.

Direct harness or template write guards return HTTP 409 for managed resources.
The harness PATCH, activation, deactivation, set-default, deletion, publication,
discard-draft, and rollback operations declare this conflict in OpenAPI.
For callers authorized to read the profile list, the top-level `reason_code`
is `kb_order_managed_harness` or `kb_order_managed_template`, and
`profile_slug` identifies the managing profile. Where there are multiple
owners, it gives the first slug in sorted order. The early graph-authoring
guard returns the same fields for callers who can read profiles and whose API
key, if restricted to specific harnesses, includes the target harness.

Harness detail at `GET /api/v1/harnesses/{id}` or
`GET /api/v1/harnesses/by-slug/{slug}` first applies its usual access checks.
Callers with the profile-list permission (`settings.manage` for a dashboard
session, `knowledge_base` or `admin` for an API key) then see
`managed_by_profile_slug`, with null for an ordinary harness. The list still
omits managed steps and shows the ownership field as null for authorized
profile readers. For other callers the ownership fields are omitted.

### Discovery through capabilities

`GET /api/v1/meta/capabilities` returns the instance's capability map. The
excerpt below shows its `kb_order_profiles` key (other top-level capability
fields are omitted), which lets a client check contract support, cache the
profile schema by digest, and read whether the KB orders feature flag is active
for the resolved tenant (`true`, `false`, or `null` in Platform mode):

```json
{
  "kb_order_profiles": {
    "schema_version": "e9cc0f2d7a6ab0c1f40224894d3075604d651581b1649edfc0c3793e06f40e02",
    "schema_path": "/api/v1/knowledge-bases/order-profiles/schema",
    "operations": [
      "document_schema",
      "preview_create",
      "preview_update",
      "preview_delete",
      "reason_codes",
      "idempotent_create",
      "preparation_state",
      "order_settings",
      "preview_order_settings"
    ],
    "preparation_enabled_for_tenant": true
  }
}
```

### Published profile schema and reason-code catalog

```http
GET /api/v1/knowledge-bases/order-profiles/schema
```

Returns the JSON Schema of the `PUT /order-profiles/{slug}/document` payload
(`profile`, `version`, optional `limits`, optional `renames`), extended with:

- `x-schema-version` — SHA-256 hex digest of the schema (matches
  `kb_order_profiles.schema_version` in `/api/v1/meta/capabilities`).
- `x-reason-codes` — discovery map from published machine-readable
  `reason_code` values to `{"code": "<wire code>", "http_status": [<status>, ...]}`.
- `x-warning-codes` — advisory codes for list ownership, incompatible entry shapes, computed tags, an index over a list the profile does not read and an index named like a built-in register (`index`, `contradictions`).

The profile document reports each list’s configured producer (`reading`, `record` or `none`) in
`limits.list_sources`. Applicable warnings appear in `limits.warnings`.

Start with the `GET` document and preserve the read-only profile fields,
including bindings, access projections, and server-derived values under
`use.retrieval.other`. You may omit `use.chat.unavailable_reason` and
top-level `limits`. Changing a server-owned value can return `422` with
`reason_code: "profile_readonly_field"`. Top-level `version` is the optimistic
concurrency token. A stale version returns `409` with wire code and reason
`profile_conflict`.

### Error envelope and reason codes

Refusals from the profile routes, `/order-settings`, `/by-ref/{external_ref}/preparation`,
and profile-related refusals on `/by-ref/{external_ref}/order` return a nested
`error` object carrying both the wire `code` and a finer-grained `reason_code`:

```json
{
  "error": {
    "code": "profile_invalid",
    "message": "use.access.groups must name at least one reader group",
    "reason_code": "profile_groups_required"
  }
}
```

For the nested error envelope, use `error.reason_code` when present and fall
back to `error.code`. For framework responses without that envelope, check
top-level `code` or `detail.code` and use the HTTP status when no code is
present.

- **Unknown profile.** When path resolution reaches an unconfigured slug,
  the profile document GET/PUT, profile DELETE and schema propagation routes
  return HTTP 404 with `error.code: profile_unknown` and
  `error.reason_code: kb_order_profile_not_found`. Request validation and
  version checks can reject the request earlier. A source order naming an
  unknown profile still receives HTTP 422 with `profile_unknown` and
  `kb_order_profile_unknown`. An unknown `settings.default_profile` on
  settings PATCH returns HTTP 422 with `order_settings_invalid` and
  `order_settings_default_unknown`.
- **`x-reason-codes` is a discovery surface, not an exhaustive list.** Generic
  profile-route handlers can echo the wire `code` as `reason_code`, and
  `/by-ref/{external_ref}/order` and `/items` also emit order-specific
  `error.code` values (such as `fingerprint_not_derivable` or
  `base_fingerprint_mismatch`) without a `reason_code`.
- Find the complete catalogue of preparation stop reasons, including
  `superseded_by_source_order`, in `api_error_codes` from
  `GET /api/v1/meta/error-catalog`. Read the reason code from preparation
  progress or batch status. A preparation stopped with that reason continues by
  itself after the source order ends, under a new run id. If it cannot, the
  reason changes to the one that prevents it.
- **Framework errors.** On profile-interface routes, including order settings
  and preparation, normalized framework errors include top-level `detail`,
  `code`, and `message` plus the nested `error` object. Order and handover
  validation refusals use the nested order envelope. Authentication and
  rate-limit failures can follow the framework response shape.
- **Findings check unavailable.** The findings list, judgement, preparation
  report, profile list and profile collections routes can return HTTP `503`
  with `error.reason_code` set to `service_unavailable` and the message
  “Findings could not be checked. Completeness is uncertain.” The server
  could not finish the check in time or could not establish access. Treat
  completeness as unknown. The request changed no judgement and started
  no preparation. Wait briefly and try the same request again.
- **Feature-flag vs unknown reference.** On `GET /by-ref/{external_ref}/preparation`,
  a disabled feature flag returns `404` (`code: "unknown_knowledge_base"`,
  `reason_code: "order_resource_disabled"`), while an unknown `external_ref`
  when enabled returns `404` with `code: "unknown_knowledge_base"` (and no
  disabled reason). On `POST /by-ref/{external_ref}/items`, the same
  `404 unknown_knowledge_base` with `order_resource_disabled` covers an unknown
  reference and disabled orders for the tenant, so check the reference first,
  then the tenant's **Knowledge base orders** setting.

Query `GET /api/v1/knowledge-bases/order-profiles/schema` and read
`x-reason-codes` for the catalog published by the running instance. Published
categories include:

- **Profile validation (`422`, wire code `profile_invalid`):** `profile_access_choice_required`,
  `profile_access_mode_invalid`, `profile_groups_required`,
  `profile_groups_disallowed`, `profile_group_names_invalid`,
  `profile_reserved_group`, `profile_source_sign_in_required`,
  `profile_sign_in_claim_required`, `profile_catch_all_multiple`,
  `profile_catch_all_conflict`, `profile_catch_all_type_invalid`,
  `profile_catch_all_requires_list`, `profile_column_invalid`,
  `profile_column_list_mismatch`, `profile_column_name_conflict`,
  `profile_column_order_invalid`, `profile_document_type_invalid`,
  `profile_document_type_required`, `profile_reading_required`,
  `profile_step_disable_and_edit`, `profile_step_instruction_required`,
  `profile_step_model_unavailable`, `profile_step_tool_unavailable`,
  `profile_step_agent_settings_invalid`, `profile_step_configuration_ineffective`,
  `profile_step_sandbox_binding`, `profile_custom_step`,
  `profile_shared_step_conflict`, `profile_readonly_field`,
  `profile_unknown_field`, `profile_required_field`,
  `profile_setting_duplicated`, `profile_rename_source_missing`,
  `profile_rename_target_missing`, `profile_rename_target_repeated`,
  `profile_privacy_mode_required`, `profile_privacy_scope_required`,
  `profile_processing_invalid`, `profile_retrieval_invalid`,
  `profile_chat_binding_unavailable`, `profile_index_invalid`,
  `profile_budget_exceeded`, `profile_template_*`,
  `profile_uploads_disabled` / `profile_upload_owner_conflict`, and
  `kb_order_profile_unknown` (`422`, wire code `profile_unknown`).
- **Order-settings validation (`422`, wire code `order_settings_invalid`):**
  `order_settings_gate_access_required`, `order_settings_callback_target_unknown`,
  `order_settings_secret_name_invalid`, `order_settings_secret_value_invalid`,
  `order_settings_secret_is_ciphertext`, `order_settings_answer_is_evaluator`,
  `order_settings_answer_is_managed`, `order_settings_destination_name_invalid`,
  `order_settings_destination_url_invalid`, `order_settings_default_slug_invalid`,
  `order_settings_default_unknown`, and the shared access/claim checks prefixed
  with `order_settings_`. The catalog also publishes
  `order_settings_step_in_sandbox` (a harness on a sandbox allowlist would
  become a managed preparation step).
  The scoped settings PATCH represents a secret edit with one value per
  name and only edits existing profiles' access fields.
- **Tenant settings secret conflict (`422`, wire code `order_settings_invalid`):**
  `PATCH /api/v1/tenants/{tenant_id}` returns
  `error.reason_code: order_settings_secret_conflict` when the same secret name
  appears in `secret_replacements` and `remove_secret_keys`. The response also
  carries the original top-level `detail`.
- **Bad request, auth, not found, rate limit and service unavailable (`400` / `401` / `403` / `404` / `429` / `503`):**
  `idempotency_key_invalid` (`400`), `request_invalid` (`400` / `422`),
  `unauthenticated` (`401`), `forbidden` (`403`),
  `not_found` (`404`), `order_resource_disabled` (`404`, wire code
  `unknown_knowledge_base`), `RATE_LIMIT_EXCEEDED` (`429`), and
  `service_unavailable` (`503`).
- **Conflicts (`409`):** `profile_conflict`, `profile_copy_source_version_conflict`
  (wire code `profile_conflict`), `order_settings_version_conflict`,
  `profile_template_binding_changed`, `profile_no_longer_resolves`,
  `profile_template_in_use`, `profile_in_use`, `profile_step_busy`,
  `profile_exists`, `knowledge_base_exists`, `tenant_capacity_exhausted`,
  `idempotency_conflict`, and `idempotency_request_in_progress`.

### Creating a profile with dry run and idempotency

```http
POST /api/v1/knowledge-bases/order-profiles
POST /api/v1/knowledge-bases/order-profiles?dry_run=true
Idempotency-Key: seed-turbine-manuals-v1
```

Request body (`OrderProfileCreateIn`):

```json
{
  "slug": "turbine-manuals",
  "name": "Turbine maintenance manuals",
  "access": {
    "mode": "groups",
    "groups": ["field-engineers"]
  }
}
```

- `slug` must be 1–120 characters (`[A-Za-z0-9][A-Za-z0-9_-]{0,119}`).
- `name` must be 1–255 characters and unique among the tenant's knowledge bases.
- `access` is required (`mode` is `source_system`, `groups`, or `tenant`;
  `groups` must be non-empty for `groups` and empty otherwise).
- Optional `copy_of` names an existing profile slug to copy. Without `copy_of`,
  the profile starts on platform defaults with all model-backed steps off and
  the preset catch-all entry list `key_statements` (`catch_all: true`,
  `reading_only: true`, `max_entries_per_call: 10`). With `copy_of`, portable
  template settings and lists are copied, each profile-owned step (`metadata`,
  `reading`, `condensing`, `merging`) is cloned into its own managed harness,
  and any `custom` or unmanaged step keeps pointing at the same harness.
- Optional `copy_of_version` takes the opaque `version` from
  `GET /order-profiles/{copy_of}/document` or the matching row of
  `GET /order-profiles?include=version`. This is the same document version
  used by PUT. Use it in both the dry run and the live create. For a readable
  source, the server compares the version before checking whether the profile
  can be copied. A mismatch returns HTTP 409 with `error.code: profile_conflict`
  and `error.reason_code: profile_copy_source_version_conflict`. A matching
  version proceeds to the usual copy validation. Reload and review the source
  after a mismatch. Supplying a version without `copy_of` returns HTTP 422
  with `error.code` and `error.reason_code` both `profile_invalid`.
  The published `x-reason-codes` entry for `profile_copy_source_version_conflict`
  indicates that the instance supports the source version guard.
- Which bound steps are cloned or kept, and which provider a clone receives,
  are outside the document version check. Copying evaluates the current
  profile bindings, including bindings from other profiles, and assigns the
  provider from the current model registry entry.
- A live create returns `201 Created` with `OrderProfileDocumentOut`
  (`profile`, `version`, `limits`). To review step decisions, compare a second
  dry run just before creating. Compare `plan.steps` and the projected step
  settings in `result.profile`, treating newly allocated harness IDs as
  provisional. The dry run shows the model ID. Check the current model
  registry entry if its provider matters for the copy.
- **`Idempotency-Key`:** optional header of 1–200 printable ASCII characters
  (no leading/trailing whitespace). Repeating the identical create body with
  the same key within **24 hours** returns the stored `201` response with
  `Idempotent-Replayed: true`. Reusing the key with a different body returns
  `409 idempotency_conflict`. A completed copy replays its recorded result
  even if the source version has since changed. A concurrent request while
  the first is still running returns `409 idempotency_request_in_progress` with `Retry-After: 1`
  (pending lease: 15 minutes). A failed create releases its key immediately.
- **Dry run (`?dry_run=true`):** validates and executes inside a transaction
  that rolls back before returning `200 OK` with `ProfilePreview`
  (`{"dry_run": true, "plan": {…}, "result": {…}}`). Newly allocated IDs and
  versions in `result` are provisional. If `Idempotency-Key` already matches a
  completed create, a dry run returns `plan.replayed: true`, `plan.template: "kept"`,
  and the recorded result without consuming a new key.

### Reading and updating a profile document

The published schema requires a non-null outline to contain at least one heading list.
A PUT with `?dry_run=true` is the complete pre-check. It also checks heading lists and
document type keys for duplicates after whitespace normalization and Unicode case folding.


```http
GET /api/v1/knowledge-bases/order-profiles/{slug}/document
PUT /api/v1/knowledge-bases/order-profiles/{slug}/document
PUT /api/v1/knowledge-bases/order-profiles/{slug}/document?dry_run=true
```

`GET` resolves the profile (with `allow_unavailable_answer_harness=True`, so a
`200` lets you inspect and repair a profile even when its answering harness is
unavailable — it does **not** prove the profile can currently accept orders;
check `use.chat.unavailable_reason` or `GET /order-profiles`) and returns
`OrderProfileDocumentOut`:

- `profile` — the full profile across all configurable blocks (`slug`, `name`,
  `fetch`, `convert`, `tables`, `images`, `privacy`, `search`, `metadata`,
  `reading`, `condensing`, `indexes`, `merging`, `use`, `other`). The meaning
  of `null` depends on the field (see the published schema): for many optional
  knobs it means unset / platform default applies, while for some fields it is
  an explicit control or nullable output (for example `reading.lists_read: null`
  means read every declared list, `reading.max_tokens: null` means no profile
  token threshold, `use.chat.harness_id: null` falls back to the tenant
  fallback, and `metadata.skipped_reason: null` means no skip reason). Unmapped
  stored keys are preserved under each block's `other`.
  `fetch.prefix_plain_numbers` (boolean) says whether a document number the
  order delivers as a bare number is shown with `ON ` in front in file names,
  indexes and summaries. `GET` always returns it; a `PUT` without it keeps the
  stored value. A new profile starts with `false`, a profile saved before the
  setting existed reads `true`. See
  [KB orders](/docs/concepts/kb-orders).
- `version` — opaque 64-character lowercase hex SHA-256 revision string
  required on `PUT`.
- `limits` — read-only installation and tenant limits (`pages_per_document`,
  `largest_file_mb`, `tenant_max_file_mb`, `allowed_types`, `knowledge_bases`,
  `metadata_bytes_per_document`, `queue_ceiling_items`, `no_progress_hours`,
  `fetch_record_retention_days`, `incomplete_on_missing_pages`), plus
  `template_storage` (`managed` or `shared`), `template_shared_with`, and
  `step_ownership` (`{metadata, reading, condensing, merging}` booleans).

`PUT` sends `{"version": "<from GET>", "profile": {…}}` (or the entire `GET`
response with `limits` unchanged), plus optional `renames` (`columns`, `lists`,
`fields` old-to-new maps to preserve unshown keys when renaming).

- A stale `version` returns `409 profile_conflict`.
- A new step creates an agent. If the agents of all new steps do not fit in the
  tenant's [agent limit](/docs/reference/limits-and-quotas#tenant-resource-quotas),
  the save returns `409 tenant_capacity_exhausted`, also with `?dry_run=true`,
  and nothing is stored. Reading the profile again does not help: remove agents
  or raise the limit. At the limit, to exchange one step for another, switch the
  old one off and save, then switch the new one on.
- Enabling an unbound step (`metadata`, `reading`, `condensing`, or `merging`)
  requires an instruction and an explicit active `model` ID; the platform
  creates a hidden, locked managed harness for it. For `metadata`, `reading`,
  and `condensing`, `instruction` is a top-level field of that step block;
  only `merging` accepts either `merging.other.instruction` or top-level
  `merging.instruction`. Disabling `reading` requires disabling `condensing`
  and `merging` in the same request.
- A typical first edit enables Step 6 (**Read**) in four steps:
  1. `GET /api/v1/knowledge-bases/order-profiles/turbine-manuals/document` and
     save `doc["version"]` and `doc["profile"]`.
  2. Mutate `doc["profile"]["reading"]` in place: set `enabled: true`,
     `model: "<active-model-id>"`, and `instruction: "Extract every torque
     specification, safety warning, and key statement with verbatim quotes."`
     while keeping every other block and read-only field untouched.
  3. Preview with `PUT /api/v1/knowledge-bases/order-profiles/turbine-manuals/document?dry_run=true`
     sending `{"version": doc["version"], "profile": doc["profile"]}` and check
     `plan` and `result.impact`.
  4. Commit with `PUT /api/v1/knowledge-bases/order-profiles/turbine-manuals/document`
     using the same `version` (if another edit landed in between, `409
     profile_conflict` tells you to re-`GET`).
- A live save returns `200 OK` with `SavedOrderProfileDocument` (`profile`,
  `version`, `limits`, and `impact`: `changed_steps`, `collections`,
  `documents`, `collections_with_different_access`, and optional
  `kept_managed_harnesses` when a disabled step's harness had live consumers
  and was released to Solutions). `impact.changed_steps` compares the stored
  and proposed profile's `metadata`, `reading`, `condensing`, `indexes`,
  and `merging` fingerprints. Access differences are counted in
  `collections_with_different_access`. Saving queues no preparation.
- `?dry_run=true` rolls back the transaction and returns `200 OK` with
  `ProfilePreview` (non-replayed `PUT` previews omit `plan.replayed`). The
  excerpt below shows the shape with `result.profile` and `result.limits`
  abbreviated (on the wire they contain the full projected objects):

```json
{
  "dry_run": true,
  "plan": {
    "template": "kept",
    "steps": {
      "reading": "created"
    },
    "affected_collections": [],
    "older_collections": []
  },
  "result": {
    "profile": {},
    "version": "c84f1e29a73b5d60e12a94f83c71b052d6e4a8f19c30b7e2514d6a89f0c3e712",
    "limits": {},
    "impact": {
      "collections_with_different_access": 0,
      "changed_steps": ["reading"],
      "collections": 0,
      "documents": 0
    }
  }
}
```

When any of those five fingerprints changes, `plan.affected_collections`
lists all active, non-emptied collections of the profile. A preparation pin
covers additional inputs, including conversion, so an empty save impact can
still coincide with a pin difference. Before saving, use
`plan.older_collections` to warn about collections that differ from the
proposed profile. The comparison uses each collection's pin or, for collections
without a pin, recorded reading, condensing, and index evidence. It can include
differences that already existed before the edit.

### Configure condensing and outlines

In the profile document, `profile.condensing.levels` enables group and
collection summary generation and the deeper register-tool views. It
requires `condensing.enabled` and is false when unset. Omit the field from
an update to preserve its stored value on an enabled condensing step.
`profile.condensing.group_by` accepts `"document_type"`, a declared scalar
metadata column, or null for consecutive groups in document index order.
A non-null grouping field requires levels to be on. Rename or clear a
grouping field explicitly if the profile's metadata column is renamed or
removed.

`profile.condensing.outline` takes these optional keys:

- `collection` gives the heading order for collection and group summaries.
- `default` gives the heading order for documents with no type-specific list.
- `document_types` maps document type names to heading lists. The matching
  folds case and whitespace. For example, a type called `pump inspection`
  can have different headings from a type called `grant award`.

A non-null outline requires enabled condensing and at least one heading
list. An unset list lets the model choose at that scope. A list has 1–32
nonblank headings, each at most 200 characters. Type keys also have a
200-character limit. Names that differ only by case and whitespace are
duplicates. To clear the outline, send null. Saving profile changes
queues no preparation. The update preview's `plan.older_collections`
and [preparation comparison](#preparation-state-by-external-reference)
account for recorded condensing settings. Read
[Summaries in levels](/docs/concepts/kb-orders#summaries-in-levels)
for the evidence and coverage rules.

### Deleting a profile

```http
DELETE /api/v1/knowledge-bases/order-profiles/{slug}
DELETE /api/v1/knowledge-bases/order-profiles/{slug}?dry_run=true&kb_orders_version=<ver>&profile_version=<ver>
```

Removes `slug` from `kb_orders.profiles` (clearing `default_profile` if it
pointed at `slug`), deletes its sole dedicated empty template if nothing else
references it, and deletes unreferenced managed step harnesses. Refusals and
remaining ownership rules:

- **`409 profile_in_use`:** refused while any ordered collection **or
  unfinished order** (`accepted` or `in_progress`) references `slug`.
- **`409 profile_template_in_use` (wire code `profile_conflict`):** if the
  profile owns a sole dedicated template that another object still depends on,
  the entire deletion is refused.
- **`409 profile_step_busy`:** checked on managed harnesses losing their last
  owning profile; refused if any run is still in progress on such a harness.
- **Remaining harness ownership:** a managed harness still owned by another
  profile stays managed (`kept_managed_harnesses[].released_to_solutions: false`);
  a managed harness losing its last owning profile while still referenced by
  another live consumer (conversation, trigger, test suite, or catalog entry)
  is kept and released to **Solutions** (`released_to_solutions: true`).
- **Optional version guards:** pass `kb_orders_version` (from
  `GET /order-settings`) to guard against concurrent
  tenant order-settings edits (`409 order_settings_version_conflict`), and
  `profile_version` (from `GET /order-profiles/{slug}/document`, or the literal
  `"unresolvable"` when deleting a broken profile whose document no longer
  resolves) to guard against concurrent edits to the profile itself
  (`409 profile_conflict`).

`?dry_run=true` previews the deletion in a rolled-back transaction and returns
`ProfilePreview`.

### Order settings route

```http
GET   /api/v1/knowledge-bases/order-settings
PATCH /api/v1/knowledge-bases/order-settings
PATCH /api/v1/knowledge-bases/order-settings?dry_run=true
```

Reads and updates tenant-wide order settings without touching unrelated tenant
settings or reading encrypted secret strings.

Example `GET` response (`OrderSettingsSnapshot`). The revision belongs to
this example tenant:

```json
{
  "kb_orders_version": "71e3ad8efa8739c18f95b577ba6dd76b285de1cafd1f21f8a671dc1275d88ad6",
  "settings": {
    "retrieval_sources": {
      "manuals-prod": "https://manuals.example.org/exports/"
    },
    "callback_targets": {
      "manuals-events": "https://events.example.org/cavelon"
    },
    "default_profile": "turbine-manuals",
    "default_answer_harness": null,
    "chat_external_ref_claim": null
  },
  "callback_secrets_set": {
    "manuals-events": false
  }
}
```

Example `PATCH` request (`OrderSettingsPatch`). In your request, substitute
the exact `kb_orders_version` from your own `GET` response and the target's
signing secret. A revision mismatch returns `409` with
`error.reason_code: "order_settings_version_conflict"`.

```json
{
  "kb_orders_version": "71e3ad8efa8739c18f95b577ba6dd76b285de1cafd1f21f8a671dc1275d88ad6",
  "settings": {
    "callback_targets": {
      "manuals-events": "https://events.example.org/cavelon"
    },
    "default_profile": "turbine-manuals"
  },
  "callback_secrets": {
    "manuals-events": "whsec-replace-with-random-secret"
  }
}
```

- **Omitted fields vs replaced maps:** omitting a field inside `settings`
  preserves its stored value, **but** providing `retrieval_sources` or
  `callback_targets` replaces that entire map. When rotating a secret for an
  existing target, either omit `settings.callback_targets` or include every
  target you want to keep — never send a partial map.
- `callback_secrets` is write-only: send a plain secret string (1–16,384
  characters) to set or rotate a target's signing secret, or `null` to remove
  it. Sending an already encrypted ciphertext value is refused with
  `422 order_settings_secret_is_ciphertext`. Responses only report boolean
  status in `callback_secrets_set`.
- When toggling `settings.chat_external_ref_claim` on or off, include
  `profile_access` (`{"<slug>": {"mode": "source_system" | "tenant" | "groups", "groups": [...]}}`)
  for every profile that already has a chosen mode (`mode_chosen: true`) so the
  gate switch is validated and applied atomically; legacy profiles with
  `mode_chosen: false` may be omitted.
- `?dry_run=true` returns `200 OK` with `OrderSettingsPreview` (`dry_run: true`,
  projected `result`, and `plan`: `changed_settings`, `profile_access`,
  `callback_secrets`, `collections_affected_by_gate`) without saving.

### Preparation state by external reference

```http
GET /api/v1/knowledge-bases/by-ref/{external_ref}/preparation?limit=100&after=<document_id>
```

Returns paginated preparation evidence (`PreparationPage`) for the **currently
accepted** target manifest of `external_ref` — including manifest items still
awaiting their bytes. Requires the KB orders feature flag (`404` with
`reason_code: "order_resource_disabled"` while off; `404` with
`code: "unknown_knowledge_base"` for an unknown reference while on),
`knowledge_bases.order` for an API key, or `knowledge_bases.view` for a
dashboard session. `limit` accepts `1`–`500` (default `100`). If the response
has a non-null `next_cursor`, pass its value as `after` on the next
request. This is an exclusive document ID in the currently accepted manifest.
If the target changes between requests, later pages reflect the newer manifest.

Example first page for `GET /api/v1/knowledge-bases/by-ref/turbine-unit-7/preparation?limit=1`
on a two-document collection (with illustrative SHA-256 digests):

```json
{
  "external_ref": "turbine-unit-7",
  "profile_slug": "turbine-manuals",
  "target_fingerprint": "sha256:4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
  "collection": {
    "documents": 2,
    "profile_comparison": "current",
    "image_provenance_unchecked": 1,
    "current_fingerprints": {
      "reading": "3c9e4a71b02f8d56e14c93a8b7d20e65f1a4c8d39e7b2051a6c4d8f29e0b1734",
      "condensing": {
        "harness_id": "550e8400-e29b-41d4-a716-446655440000",
        "graph": "7a2d9f14c6e80b35a1d4f7c9e2b6083a5d1f4c7e9b2a6083d5f1c4a7e9b20638",
        "rules": "5fb7aede8c53d6ead3773b7765b44c8216faa6f72b702215531f954c0f187787"
      },
      "indexes": "a81c4f9e2d70b563c4a1e8f29d0b7365a4c1e8f29d0b7365a4c1e8f29d0b7365"
    },
    "recorded_reading_fingerprints": [
      "3c9e4a71b02f8d56e14c93a8b7d20e65f1a4c8d39e7b2051a6c4d8f29e0b1734"
    ],
    "reading": {
      "state": "done",
      "enabled": true,
      "counts": { "done": 2 }
    },
    "condensing": {
      "state": "done",
      "enabled": true,
      "counts": { "done": 2 }
    },
    "indexes": {
      "state": "done",
      "enabled": true,
      "missing": [],
      "fingerprint": "a81c4f9e2d70b563c4a1e8f29d0b7365a4c1e8f29d0b7365a4c1e8f29d0b7365"
    }
  },
  "documents": [
    {
      "document_id": "BULLETIN-104",
      "stored_document_id": "a1b2c3d4-0000-4000-8000-000000000104",
      "reading": {
        "state": "done",
        "reason": null,
        "fingerprint": "3c9e4a71b02f8d56e14c93a8b7d20e65f1a4c8d39e7b2051a6c4d8f29e0b1734",
        "image_provenance_unchecked": true,
        "sections_read": 4,
        "sections_total": 4,
        "gaps": []
      },
      "condensing": {
        "state": "done",
        "prepared_with": {
          "harness_id": "550e8400-e29b-41d4-a716-446655440000",
          "graph": "7a2d9f14c6e80b35a1d4f7c9e2b6083a5d1f4c7e9b2a6083d5f1c4a7e9b20638",
          "rules": "5fb7aede8c53d6ead3773b7765b44c8216faa6f72b702215531f954c0f187787"
        },
        "reason": null
      },
      "indexes": {
        "state": "done",
        "reason": null,
        "scope": "collection"
      }
    }
  ],
  "next_cursor": "BULLETIN-104"
}
```

How to interpret preparation evidence:

- In a “Prepare again” run, the optional `collection.preparation.skipped_documents`
  counts unavailable documents visible to this reader. Each skipped document has an
  `item_unavailable` finding and contributes zero to every `completed_documents_by_step`
  count. A completed run with a positive skipped count prepared the available documents
  and left the collection incomplete. If every document is unavailable when the run
  is requested, admission refuses it and keeps the previous preparation.
- Stage states are `not_started`, `running`, `done`, `failed`, and `incomplete`.
- `documents[].reading` is `failed` with reason `no_stored_text` when the
  document is indexed but was never read and its stored text is missing. The
  document is read once the text is stored again. A reading that already exists
  stays as it is.
- `documents[].condensing` is `incomplete` with reason `reading_gaps` when the
  summary rests on a reading with gaps, and with reason `summary_missing` when
  the check dropped every sentence of the summary.
- `collection.profile_comparison` compares the current profile against the
  preparation pin, or against recorded reading, condensing, and index evidence
  for collections without a pin. It reports `current`, `older` for a difference,
  or `unknown` when the comparison is unavailable. An administrative replay
  reports `preparing` or `stopped` until it completes. Its progress, target and
  latest stop reason are available in the preparation response.
- `documents[].reading.image_provenance_unchecked` flags a stored reading
  section whose recorded runs include a read without a source map.
  `collection.image_provenance_unchecked` counts flagged manifest items across
  the accepted target, regardless of pagination. This is a count of items
  where the check was limited, not a count of images or suspicious quotes.
  An older or unattempted reading may have no recorded check. Without the
  map, generated description blocks cannot be distinguished from ordinary
  quotation blocks. Markdown image alt text is still recognizable.
- With summary levels enabled, the comparison also checks the configuration
  fingerprint of stored group and collection summaries. It reports unknown
  when this evidence is missing, unless another comparison already shows
  a mismatch. The document comparisons account for the configured outline
  for each document type. The per-document condensing states still report
  document preparation, and this resource does not return the upper
  summaries or attest to their coverage.
- Published or staged document rows matched by content hash can carry evidence
  produced in a previous generation.
- `collection.indexes.enabled` reflects whether the profile declares any
  `indexes` (`bool(defs)`): when it is `false`, the live built-in `index` view
  in `lookup_index` can still work. If a stored build already exists, it can
  be refreshed to an empty set of declared registers. A collection with no
  build can report `state: "not_started"` with an empty `missing` array.
  `indexes.scope` on each document row is `"collection"`. A stored build
  can report `document_readings` or `current_build` under `indexes.missing`
  when it has reading gaps or is behind. `live_build_status_unavailable`
  means the runtime could not check Valkey for an in-progress build.
- Treat stage `done` and `profile_comparison: "current"` separately from order
  `chat_ready` (on `GET …/order`) and from OCR/page or entry completeness: a
  collection can be `chat_ready: true` while reading/condensing/indexes are
  still `running`, and `reading.state: "done"` attests only to planned stored
  text and recorded gaps.
- `GET …/order` can include `preparation_hold` with `code: "ingestion_budget_exceeded"`
  and `affected_documents` when the published collection has reading or summary
  gaps caused by the monthly ingestion token budget. The count deduplicates
  current documents identified in the gaps. A summary gap can have no identified
  documents. The field is absent once the recorded gaps clear.

Use `include=documents` to add `documents[].details` to that page. It includes
the recorded source attempt, conversion page coverage, overall ingestion
status and times, metadata extraction evidence, reading progress, and the
latest recorded summary call. A null means the corresponding evidence is
unavailable. The source attempt applies to the accepted item version and
checksum. The additional reading detail counts committed section states even
while a reading is running. Ingestion times apply to the shared document
pipeline. The summary duration applies to one call.

Use `include=indexes` to add `collection.index_details`. Reading lists show
verified and unverified entry counts for the current published documents and
the latest entry update. The verified count is for document-text evidence.
Entries whose quotes come wholly or partly from an image description count as
unverified. A list named by the profile but absent from the
collection schema has `defined_in_schema: false`. Zero entries can also mean no
list was built. Each list has `counts_source: "reading_index"`. Where the schema
defines a producer, `source` names it and `source_reason` explains any fallback or
unsupported definition. A record-backed list can therefore have zero indexed entries
even when the metadata record contains values.
Registers show the last recorded build, whether it is current, the number of
rows and the counts of verified and unverified entry references. The verified
count uses the current document-text evidence behind those references. Every
other reference, including one whose entry is missing, counts as unverified. A
register can have zero rows after a successful build, and the same entry can
be referenced by more than one row. Both verified counts use the same
document-evidence rule as the register tools.

Use `include=findings` to add `collection.findings` and `open_findings` counts
at collection and document level. Repeat the query parameter to combine
options, for example `?include=documents&include=indexes&include=findings`.
With the document or index options, the response keeps
public diagnostic messages and filters raw reading and summary error text.
Index details cover the collection on every page. Stage fingerprints indicate
whether the recorded evidence matches current settings. The response has no
historical full-profile version.
The two detail fields are omitted by default. A register with no recorded
build has null reference counts. Counts can also be null if a rebuild
replaces the recorded build during the request.

### Preview preparation and review findings

POST to the profile's `/preparations` route with `knowledge_base_id` for one
collection or `{}` to preview all collections with a changed pin. HTTP 200
returns `confirmation` and `collections`, with each collection's target,
steps, previous cost evidence and any refusal. Repeat the selection with its
`confirmation` to start or resume. HTTP 202 returns `id` for the collection
run or batch. Use the profile's GET `/preparations` route to follow
`progress` and `batch`. To cancel waiting collections use
`POST /preparations/{batch_id}/cancel`, which returns `cancelled`. To page
through blocking documents use `GET /preparations/{knowledge_base_id}/affected-documents`
with `after` and `limit` (defaults to 25, maximum 100). The response contains
`documents`, `count`, and `next_cursor`.

The start request accepts an optional `Idempotency-Key` of 1–200 printable
ASCII characters without spaces. A replay returns the same HTTP 202 and
`id` with `Idempotent-Replayed: true`. A malformed key returns HTTP 400 with
`error.reason_code: idempotency_key_invalid`. HTTP 409
can report `idempotency_conflict` or `idempotency_request_in_progress`.
Preparation refusals also include `reason` with `code`, `message`, `count`
and `documents`. Invalid request fields return HTTP 422 with
`error.reason_code: request_invalid`.

GET the collection's `/findings` route to page through visible findings.
Filter by `state` (defaults to `active`), `kind`, or `document`. Continue with
`after=next_cursor` and set `limit` up to 500 (defaults to 100). The page
contains `counts`, `total`, `findings`, and `next_cursor`. A long document is
stored in several parts; a finding about one of them stands at the document, and
`place.stored_part` names the part. An `item_unavailable` finding about lost
parts lists them in `place.stored_parts`; a part whose record is gone is only
counted, in `counts.parts_failed`.
When the check that refreshes the findings fails, the page still returns the last
known list, and `unchecked_since` holds the time of the first failed check. Treat
that list as possibly incomplete. The check repeats every minute, and
`unchecked_since` is `null` again after one that succeeds. A reader who may read
neither the collection nor a document in it always gets `null`. Tools that read the
collection add "Findings could not be checked. Completeness is uncertain." to
their result during that time.
When the monthly ingestion token budget stopped reading or condensing, the
affected `reading_incomplete` or `summary_incomplete` finding includes
`detail.reason_code: "ingestion_budget_exceeded"` and names the cause in `summary`.

POST to `/findings/judge` with 1–500 `finding_ids` and an `action`.
`acknowledged`, `harmless`, and `unjudged` return HTTP 200 with
`external_ref`, `knowledge_base_id`, `counts`, and `findings`.
`prepare_again` requests preparation using the selected findings and returns
HTTP 202 with those fields plus the run's `operation_id`. Send
`expected_updated_at` keyed by finding ID to judge the version displayed.
An optional `note` can contain up to 1,000 characters after trimming.

The server determines the work when it accepts the request.

- With the current preparation profile, eligible findings identify failed
  reading sections, list windows left open by a timeout, or unfinished
  reading and summaries stopped by the monthly ingestion token budget. The
  repair keeps confirmed entries. For a group or collection summary, it runs
  the upper-level summary step on the current collection.
- When a changed profile starts a new preparation, the run starts at the
  earliest affected preparation step and can include eligible documents
  beyond the selected findings.
- [**Preview resume**](/docs/concepts/kb-orders#prepare-a-collection-again)
  and confirmation continue the remaining work saved in a stopped preparation.
  A `prepare_again` request can resume a stopped profile preparation. On a
  stopped reading repair, the request plans the selected eligible gaps against
  the saved preparation pin.

Check the OpenAPI paths and methods for route support, the preparation
`include` enum for `findings`, and the Judge HTTP 202 schema for
`operation_id`. The `kb_order_profiles.schema_version` capability matches
the profile schema's `x-schema-version`.

### Configure a tenant for orders

Configure order profiles, preparation steps, access modes, and destinations in
**Settings › Memory & documents › KB Order**, or programmatically through the
[Order profile and tool API](#order-profile-and-tool-api) above
(`POST /api/v1/knowledge-bases/order-profiles`,
`DELETE /api/v1/knowledge-bases/order-profiles/{slug}`,
`GET`/`PUT /api/v1/knowledge-bases/order-profiles/{slug}/document`, and
`GET`/`PATCH /api/v1/knowledge-bases/order-settings`). Legacy scripts may also
write `settings.kb_orders` via `PATCH /api/v1/tenants/{tenant_id}`. The legacy
route uses a dashboard admin-user credential. A tenant-scoped settings writer
needs `settings.view` for the returned tenant record, `settings.manage` to
change `kb_orders`, and `settings.secrets.manage` to change `webhook_secrets`.
Platform tenant managers can use their `tenants.manage` permission. For a
tenant `admin` API key, use the dedicated `/order-settings` route.

The legacy example assumes the named knowledge base and answering solutions
already exist. Substitute their UUIDs and the signing secret, and include
the existing profiles, destination entries, and webhook secrets you intend
to retain when replacing those maps.

```json
{
  "settings": {
    "kb_orders": {
      "profiles": {
        "inspection-file": {
          "template": "11111111-2222-4333-8444-555555555555",
          "answer_harness": "22222222-3333-4444-8555-666666666666",
          "access": { "mode": "groups", "groups": ["inspectors"] }
        }
      },
      "default_profile": "inspection-file",
      "default_answer_harness": "33333333-4444-4555-8666-777777777777",
      "retrieval_sources": { "source-prod": "https://files.example.org/exports/" },
      "callback_targets": { "source-prod": "https://events.example.org/cavelon" }
    },
    "webhook_secrets": { "kb_order_callback:source-prod": "whsec-replace-with-random-secret" }
  }
}
```

| Key | What it decides | Missing it means |
|---|---|---|
| `kb_orders.profiles` | Slug → an object with `template`, optional `answer_harness`, `access` (`mode` and optional `groups`), and optional `reading` (legacy entries may still be a bare template UUID string). An empty template KB bound only to profiles is hidden from **Knowledge Bases**, free of the knowledge-base quota, and locked against direct edits/uploads/deletes (`409` pointing to **Settings › KB Order**); edit it through the profile document instead. An existing ordinary KB with documents or an order binding stays visible, counted, and editable as a shared template (`limits.template_storage: "shared"`), and deleting it is refused while a profile points at it. | An order naming an unconfigured slug is refused with `422 profile_unknown`. |
| `kb_orders.profiles[].access` | Explicit access choice for new collections (`mode`: `source_system`, `groups`, or `tenant`; `groups`: 1–100 non-reserved group names when `mode` is `groups`). | Existing entries without `access` report `mode_chosen: false` and inherit `source_system` when `chat_external_ref_claim` is set or `tenant` otherwise; new profiles created via `POST /order-profiles` or the UI must choose a mode. |
| `kb_orders.profiles[].answer_harness` | Id of the solution that answers questions about corpora of this kind. Optional. | Answering falls back to `default_answer_harness`, then to the tenant's default harness. Each profile row in settings identifies the selection and availability. Order reports expose the current selection in `profile.answer_harness_source` (`profile`, `tenant_default`, `tenant_harness`); callback reports retain it at event creation. This is not the selection at order acceptance or proof of availability. See the [report contract](/docs/reference/kb-order-roundtrip#reports-and-publication-states). |
| `kb_orders.profiles[].reading` | The reading, condensing, register, and person-matching settings for collections of this profile: `read_harness` (required when on), `condense_harness`, `lists` (entry list names, `null` for all), `max_tokens`, `parallelism`, `registers` (declared indexes), `match_harness`, and `max_match_calls`. | Absent or `null`: documents of this profile's collections are not read. On `PATCH /tenants/{tenant_id}`, sending a profile without `reading` keeps the stored reading part. The optional boolean `reading.search_pointers` enables semantic discovery of verified catch-all entries and checked summaries. It defaults to false. Packages omit this setting and preserve its destination value. Send `"reading": null` to switch it off (existing readings stay). Renaming a slug drops its reading unless sent under the new slug. |
| `kb_orders.chat_external_ref_claim` | Optional path to the single ordered-corpus reference in a verified end-user JWT. Applies to every chat key, provider and profile on this tenant, including follow-up turns. When set, every profile with a chosen mode must use `source_system`. See [signed corpus selection](/docs/tutorials/ordered-corpus-integration-examples#bind-each-chat-turn-to-one-signed-corpus). | Unconfigured tenants allow mixing `tenant` and `groups` profiles and support unscoped and multi-corpus chat. Omitting this field preserves its value. Send `null` to disable it (switching compatible profiles in the same write) and start fresh sessions for unbound turns. Package transfers omit the local claim field. |
| `kb_orders.default_answer_harness` | Id of a solution, used when a profile names none of its own. | Answering falls back to the tenant's default harness. |
| `kb_orders.default_profile` | One of the slugs above, used to create a collection when a full order names no `profile` of its own. | Creating an unknown collection without either choice returns `422 profile_required`. An existing collection uses its stored profile. |
| `kb_orders.retrieval_sources` | Name → HTTPS base directory. An order's `retrieval.base_url` must equal or descend from a configured URL on the same host and port at a path-segment boundary. Alternatively, `retrieval.versioned_source` selects the exact base by name. Existing corpora remain pinned to their original base URL. | Every order carrying `retrieval` is refused with `422 retrieval_source_not_allowed`, so nothing can be fetched at all. |
| `kb_orders.callback_targets` | Name → https URL. An order's `callback.target` is one of these **names**. | An order naming a callback is refused with `422 callback_target_unknown`. |
| `webhook_secrets["kb_order_callback:<name>"]` | The HMAC-SHA256 key the delivery to that target is signed with. Prefer setting it via `callback_secrets` on `PATCH /api/v1/knowledge-bases/order-settings`. | The order still succeeds, and the notification is never delivered: the outbox records `no signing secret stored for callback target …`. |
| `rate_limits.kb_orders` | Requests per minute against the order resource. Optional, and it only lowers: orders are also charged to the tenant's admin write limit, so a higher value has no effect. To raise order throughput, raise the admin write limit. Set it with `PATCH /api/v1/tenants/current/rate-limits`. | The tenant's admin write limit applies. |

With `reading.search_pointers` enabled, a search binding may set `max_pointer_results`
to a positive integer. Its value limits reading pointers within the existing result
count. Missing or zero keeps passage-only search. A pointer names a document and
gives the page range or offset accepted by `read_document`. Open the original
before using or citing a fact. The preparation result reports checked units,
exclusions and failures by kind. Section prose remains available in the overview.
Changing only this switch rebuilds the pointer index from the retained reading.
After a change to the condensing step's assistant, pointers can come from the previous
document summaries until the new ones are written. They still lead to the
original passages.
The profile API omits `reading.search_pointers` when it is off. A search that
reaches the pointer scan limit or its deadline marks the pointer index incomplete
and preserves the passage results. A recheck awaiting redaction or recovery
withholds pointers that depend on the affected document.
The private preparation report exposes `collection.preparation.search_pointers`
to a caller with access to the whole collection. A stopped pointer rebuild reports
the counts it stored and failed for each kind. Existing checked pointers can
still appear alongside the original passages. The completed source order keeps
its previous result until replay completes. Initial preparation and successful
replay expose the pointer counts in `completeness.search_pointers`.


**A changed profile and the collections already created from it.** Saving a
profile queues no preparation. A collection copies template settings (such as
conversion, redaction, chunking, retrieval, language, and initial ACLs) once
when the first full order creates it; later orders on that collection do **not**
automatically refresh those copied settings. Step 6 (**Read**), Step 8
(**Condense**), and Step 9 (**Indexes**) use the collection's preparation pin
when present. Collections without a pin use the profile's current bindings.
Answering-solution resolution uses the current bindings for all collections.
To push a changed metadata schema onto collections without a pin, use
**Apply schema to existing corpora** on the profile, backed by
`POST /api/v1/knowledge-bases/order-profiles/{slug}/propagate-schema` with
`{"dry_run": true}` (reports the plan) or `{"dry_run": false}` (applies it).
The JSON body is required and `{}` defaults to preview. It copies the
profile's **metadata schema** — facet columns, document types, and extractor
binding — onto collections without a pin created from that slug and template,
bumps each changed collection's schema version, and triggers Step 5 (**Metadata**) re-extraction
from cached text (without touching conversion, chunking, or language). When
metadata re-extraction completes, its completion hook queues a reading sweep;
if the profile's reading fingerprint changed, that sweep can re-read documents.
A collection that already carries the template's schema is reported as skipped.

If you still use `PATCH /api/v1/tenants/{tenant_id}` directly rather than
`PATCH /api/v1/knowledge-bases/order-settings`, note two properties of that
write: `settings` merges at the top level while nested objects are replaced
wholesale (so sending `webhook_secrets` must keep every unrelated entry), and
inside `kb_orders`, omitting `chat_external_ref_claim` or a kept profile's
`reading` preserves them.

A platform administrator enables the **Knowledge base orders** flag for the
tenant. It gates the by-reference order, handover, preparation, and
privacy-register routes. For order, handover, and preparation requests from
the source system, use an API key with the dedicated `knowledge_bases.order`
scope. See [API keys and authentication](/docs/administration/api-keys-and-auth).

### The report, and what to watch

| Field | Use it for |
|---|---|
| `state` | `accepted` → `in_progress` → `completed` \| `incomplete` \| `failed` \| `superseded` |
| `chat_ready` | **the field a UI switches on.** It describes the *corpus*, not the order |
| `knowledge_base_id` | the stable platform identifier for diagnostics; ordered-corpus chat uses the source's `external_ref` via `external-refs` |
| `progress` | `done` of `total`, projected from real document state |
| `failed_items` | per item: `reason` and whether it is `permanent`. A long document is stored in several parts; the item is `done` once every part is indexed and listed here when one failed for good, and its `item_unavailable` finding counts the lost parts (`parts_failed`, `parts_total`) |
| `completeness` | per ready item: pages present, read and missing (empty pages, unread image pages, pages the manifest declares beyond the file), failed tables, pictures and steps, whether the page map is stored, and prefix, deduplication, over-long chunk and extraction coverage; and, when the profile reads documents, `reading` with its `state` and whether it has a `summary` (`false`: read, summary missing; a later reading run can try condensing again; `null` when the profile condenses nothing). An item missing a page is `pages_complete: false`, one whose pages are not known (a format without pages, or converted before pages were recorded) `pages_complete: null`. With `KB_ORDER_INCOMPLETE_ON_MISSING_PAGES`, a known page gap also changes an otherwise `completed` order to `incomplete`. The counters `items_pages_incomplete`, `items_pages_unknown` and `items_not_reported` (manifest items not ready, so not in `items`) stand beside `items`; about 0.5 MB per 1,000 items. The order list carries the counters only |

A target with both ready and failed items publishes as `incomplete`. If no
item is ready and at least one failed, the order is `failed` and an earlier
published generation can still answer. Use `chat_ready` together with the
target's state and read the reported gaps before showing it as ready for use.

### Polling, and the callback that does not replace it

Poll the `GET` form. To wait for the submitted target, match its accepted
`order_id` and `fingerprint`, require `completed` or `incomplete`, and check
`chat_ready`. Readiness alone can still describe an earlier published generation
during an update. Stop on a failed or replaced target and bound the wait.
See the [polling example](/docs/reference/kb-order-roundtrip#3-poll-the-accepted-target-to-completion).
If the order names a `callback.target` and the event passes its event filter,
the platform queues a signed notification:

```http
X-Cavelon-Signature: t=<unix>,v1=<hex>
X-Cavelon-Delivery: <fresh per attempt>

signed_payload = "<t>" + "." + <raw body, byte for byte>
v1             = hex(HMAC-SHA256(shared secret, signed_payload))
```

Verify the body **as it arrives**, not after re-formatting the JSON, and reject
timestamps outside your tolerance (for example, five minutes). Deduplicate
terminal events on `order_id` plus `event`. For `privacy_rechecked`, include
`recheck_id` in the deduplication key.

Polling stays authoritative. Treat callbacks as a reason to poll sooner
because delivery can fail or arrive more than once.

The first attempt is due when the event is queued and runs when a worker
picks it up.
Timeouts and non-`2xx` responses are retried across **8 retry intervals** —
2 min, 10 min, 30 min, 1 h, 2 h, 4 h, 8 h, 8 h (**9 total attempts** with
**23 h 42 min** of scheduled waits). The HTTP client uses a **10-second**
timeout. After the last failed attempt
the delivery is abandoned: the outbox row records `abandoned after N
attempt(s): …`, a `warning` is logged, and
`chatflow_kb_order_callbacks_total{outcome="abandoned"}` counts it. Two cases
are never retried at all, because nothing a retry could do would change them —
a `callback.target` removed from the tenant configuration after acceptance, and
a target with no stored signing secret. Both are recorded the same way, under
`outcome="unroutable"`.

### Handing an item over directly

`POST …/items` takes `multipart/form-data` with a `metadata` part (one manifest
item) and a `content` part (the bytes), and answers `202`. It saves a round trip
and nothing else: the item must already be in the accepted target at exactly
that version and checksum, or it is `409`. The bytes are verified with that
checksum's algorithm, SHA-256 or MD5. An upload that could introduce an
item would produce a corpus the fingerprint no longer describes.

### When the platform says no

| Code | HTTP | Means |
|---|---|---|
| `fingerprint_not_derivable` | 422 | the claimed target is not what the items produce |
| `duplicate_document_id` | 422 | an identifier appears twice |
| `base_fingerprint_mismatch` | 409 | the increment builds on a stale target |
| `expected_fingerprint_required` / `_mismatch` | 409 | a changed full order must name what it replaces |
| `retrieval_source_changed` | 409 | a different configured source than the one bound |
| `profile_required` / `profile_conflict` | 422 / 409 | no profile to create from, or a later order naming another |
| `rate_limited` / `RATE_LIMIT_EXCEEDED` / `not_accepting` | 429 / 503 | **not accepted** — retry after `Retry-After` (`RATE_LIMIT_EXCEEDED` comes from the tenant's general auth rate limiter before the order handler runs) |

`429` and `503` are not `202`. They mean nothing was accepted and the order must
be sent again; a `202` carrying `retry_after_seconds` means the opposite.

## Related pages

- [Ordered corpus integration examples](/docs/tutorials/ordered-corpus-integration-examples) — source jobs, signed identity, host-backend and widget code.
- [KB-order roundtrip integration contract](/docs/reference/kb-order-roundtrip) — the complete source integration boundary.
- [Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system) — the walkthrough for the order resource: profiles, fingerprints, increments and signed callbacks.
- [KB Search API](/docs/channels/kb-search-api) — the read surface: prose and structured search, response shapes, and tuning.
- [Knowledge bases](/docs/concepts/knowledge-bases) — how content is ingested, chunked, embedded, and ranked.
- [Retrieval parameters reference](/docs/reference/retrieval-parameters) — every retrieval and chunking knob with defaults and ranges.
- [Limits and quotas](/docs/reference/limits-and-quotas) — upload sizes, document caps, and rate limits.
- [API keys and authentication](/docs/administration/api-keys-and-auth) — scopes, rotation, and origins.
- [API endpoints reference](/docs/reference/api-endpoints) — the public API-key surface (chat, KB search, voice).
