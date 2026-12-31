# Built-in Tools Reference

> The complete catalog of built-in agent tools — documents, web search, compute, decisions, forms, website guide links, channel account linking, calendar, email, Personal Assistant, and sub-agents

Built-in tools are platform-supplied capabilities that you attach to an agent without writing any integration code. Each one is a code-side factory: you enable it on an agent, optionally adjust a few binding settings, and the agent gets a tool whose behavior, parameters, and safety rails are maintained by the platform. This contrasts with webhook tools, which you define entirely yourself — see [webhook definitions](/docs/reference/webhook-definition) for those.

This page is the exhaustive catalog. For each tool it lists the agent-facing name, what the tool does, its parameters, and the operational notes that matter when you wire it up: ACL gating, dry-run behavior, and corpus scoping. For the conceptual model of how tools fit into an agent — tool types, binding-level overrides, and per-agent assignment — start at [tools](/docs/concepts/tools).

> [!NOTE]
> The exact parameter names and descriptions below are what the model sees in the tool schema. Most tools accept binding-level overrides (a custom `tool_name`, a custom `description`, and tool-specific settings such as which knowledge bases a search is bound to). Those overrides change what the agent sees and does without changing the underlying tool. Where a default appears below, it is the built-in default that applies when the binding does not override it.

## Document tools

Every document capability is consolidated into four tools: a single search, a metadata list, a read, and a single write. They operate over a unified document space — bound knowledge bases, files uploaded to the current conversation, and the signed-in end user's personal library — and they respect the same access-control and trigger-scoping rules everywhere. For the architecture behind them (the document lane, metadata facets, conversion), see [documents](/docs/concepts/documents).

> [!IMPORTANT]
> The legacy names `search_kb` and `search_knowledge_base` no longer exist as separate tools — document search is `search_documents`. Older tools such as `search_conversation_docs`, `search_my_documents`, `list_kb_docs`, `get_document_metadata`, `save_document_metadata`, `index_document_to_kb`, and `attach_to_kb` were absorbed into the four tools below. Search bindings keep their original tool name and corpus, so existing prompts keep working.

### search_documents

One hybrid search across everything the run can see. It runs the full retrieval pipeline against bound knowledge bases (dense + keyword search, fused, then reranked, with a per-chunk context prefix), and in parallel searches the conversation's uploaded files and the user's library. All candidates are merged and reranked into a single list — so scores are comparable across corpora — and the top results are returned, each carrying a scope tag (`kb`, `conversation`, or `library`).

An ordered collection can enable semantic search of checked reading results. The binding's `max_pointer_results` limits how many pointers fit within the result count. A missing or zero limit keeps passage-only search. Each pointer names the document and gives arguments for opening the original with `read_document`. Open the original before making a claim and cite the opened passage. Pointers carry no citation number. A preparation failure can leave the pointer index incomplete while search over the originals remains complete.

A conversation's file that is still being indexed has no chunks yet, so search cannot find anything in it. While the conversation has such a file, the result says so, names the file and points to `read_document`, so the agent does not take an empty result for proof that a detail is missing. A file whose text is already readable is searched word by word instead: the result adds its best passages, each with the offset `read_document` reads from, and the file counts as a source of the answer. Words of the file's own name are not looked for, and a call narrowed by `document_ids` searches only those files.

Which corpora are searchable is set on the binding via a corpus pin (the legacy search tools are pinned to their original single corpus this way). The pin is a ceiling: the agent may narrow within it per call using `scopes`, but cannot search a corpus the binding excludes. The keys that bind knowledge bases to the tool are listed under [Binding knowledge bases to search_documents](#binding-knowledge-bases-to-search_documents).

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `query` | string | yes | The search query. If the bound knowledge base declares a content language, the schema instructs the agent to always write the query in that language for optimal keyword matching. |
| `document_ids` | array of string \| null | no | Restrict the search to these document ids. |
| `scopes` | array of string \| null | no | Narrow this call to a subset of the searchable corpora (`kb`, `conversation`, `library`). Only present when the binding allows more than one corpus. Defaults to all allowed corpora. |

When the bound knowledge base declares metadata facets (for example supplier, amount, or date), `search_documents` gains additional optional filter parameters generated from that schema, letting the agent constrain the knowledge-base portion of the search by those facets. Any other argument, such as a misspelled filter name, is never ignored: the call returns an `invalid_filters` error that names the unknown argument, lists the valid filters and suggests the closest one, so the agent can retry with the right name. The one exception is `limit`, the result count of `list_documents`, which models often pass to the search as well: `search_documents` accepts it and ignores it, because its result count comes from the retrieval settings.

Filter values follow the same rules in `search_documents`, `list_documents` and `query_structured_kb`, and the result always says what a rule changed:

- A categorical value is checked against the facet's declared values. A value spelled differently or shortened resolves to the stored value it means ("Musterdorf" finds "Musterdorf am See", "St. Pölten" finds "Sankt Pölten"); an exact match is preferred. A value that exactly one other facet declares moves to that facet. Any other undeclared value is refused with `invalid_filters`, listing the allowed values. A facet without declared values is matched against the values stored in the knowledge base and never refused.
- A pair of date facets such as `start_ymd` and `ende_ymd` also gets a `period` parameter (`{"from": …, "to": …}`) that keeps every entry whose run overlaps the period, including one that started earlier or ends later. The raw bounds remain available.
- A numeric filter leaves out entries that have no stored value for it; the result then says how many, so the agent can tell the user the list may be incomplete.
- When the search spans several knowledge bases and only some declare a facet, its filter applies to those only; hits from the others stay unfiltered, and the result names them.
- Called with filters but without a `query`, `search_documents` returns the documents whose metadata matches the filters, as `list_documents` would, and says so.

A tool assignment can pin filters with `config_overrides.fixed_facets`, for example `{"typ": ["veranstaltung"]}`. Every call of that assignment then filters by the pinned value, whatever the agent asks for. The pinned parameter leaves the tool's schema, and the description says what the tool covers. Two assignments of the same tool with different `tool_name` values stay two tools, so one skill can offer `list_events`, with the event type pinned and the date `period`, next to `list_offers` without dates. A pin of a facet the knowledge bases do not declare is refused like any unknown filter.

Notes:

- Knowledge-base hits respect access-control groups: when the run carries an authenticated end user, only knowledge bases that user is authorized for are searched, and chunk-level ACL filtering applies. See [chat users and groups](/docs/administration/chat-users-and-groups).
- The conversation corpus requires an active conversation; the library corpus requires an identified end user. When neither applies, those corpora simply contribute nothing.
- Read-only. There is no dry-run concern — search never mutates state.

### list_documents

Answers "which documents match X?" by querying the per-document metadata records rather than searching chunk text. You give it categorical and numeric facet filters drawn from the bound knowledge bases' declared metadata schema, and it returns matching documents with their metadata — id, filename, document type, the metadata object, and a summary.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| (facet filters) | varies | no | One optional parameter per declared metadata facet, generated from the knowledge base's metadata schema (categorical equals/in, numeric range). Several values match any of them, or all of them on a `tags` column declared `"match": "all"`. |
| `limit` | integer | no | Maximum number of documents to return. Defaults to 25 and is capped at that maximum. In entry mode, the entries per page (default 100). |
| `entries` | string | no | Entry mode: the name of an entry list (a `json` column of the metadata schema). Offered when a bound knowledge base declares one. |
| `where` | object | no | With `entries`: conditions on entry fields, all of which an entry must meet. A text matches a field with closed values exactly and any other text field by containment, ignoring case; a list matches any of its values; `null` matches an entry without the field; `{"from": …, "to": …}` is a range on a date or number field. |

**Entry mode.** A question about everything the documents hold on one topic (every witness applied for, every prior conviction) reads one entry list over all documents in scope. With `entries`, one call returns the matching entries as a flat list: each names its `document` (the order's number, a `title` column, or the filename) and `document_id`, carries the entry's fields without empty ones, and keeps any key the schema does not declare. Identical entries from several documents become one entry with `also_in`. The result has a `total`, pages with `limit`, `offset` and `next_offset` within the result's size budget, and a `coverage` counted over the documents in scope: how many there are, how many are extracted, how many hold the list, and which ones are not extracted, had the list cut short, or name the list without storing an entry, which the agent reads itself. The document facet filters narrow the scope; `fields` names entry fields. An entry's `zitat_geprueft` is the platform's check of its quotation against the document's text: `gefunden` (with the `read_document` offset where it starts), `nicht_gefunden` (the quotation is not in the document as written, so the entry comes without its `zitat`, and a merged entry shows a document whose quotation was not refuted), or absent when it was never checked; `where` filters on it, and it never keeps two identical entries apart. An unknown list, field or closed value is refused with an `invalid_entries` error that lists the valid ones.

Notes:

- Scoped to the binding's knowledge bases. With no knowledge base configured, it returns an empty result with a note rather than an error.
- A filter name the schema does not declare is refused with an `invalid_filters` error that lists the valid filters and the closest match. It is never ignored, so a misspelled filter cannot return an unfiltered list.
- Filter values, the `period` parameter and the note on entries without a stored value work as described for `search_documents` above.
- Called with a `query` (a `search_documents` parameter), the call runs as that search within the filters and lists the documents it finds, most relevant first, with a note saying so.
- Read-only.

### read_document

Returns the converted Markdown text of a document by id. It supports windowed reads of large documents, a section plan for reading a long document section by section, and a descriptor mode for metadata-only lookups.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `document_id` | string | yes | The document ID or a stored source URL from a search hit. When a crawled page and a FAQ or text entry share the URL, the tool prefers the accessible crawled page. Use the ID to read a specific entry. |
| `max_chars` | integer \| null | no | Body-text window, capped by the platform and binding limits. Defaults to 8000, or the lower configured limit. Set to `0` for descriptor mode: returns the document's facts and stored metadata instead of text. |
| `offset` | integer \| null | no | Character offset to start reading from, for windowed reads of large documents. |
| `outline` | boolean \| null | no | `true` returns the document's section plan instead of text. |
| `file` | string \| null | no | `redacted_pdf` or `tables_xlsx`: fetches a file the conversion wrote beside the text instead of reading it, see below. |

A deterministic [Tool Call node](/docs/reference/nodes-and-edges#tool_call) may omit `max_chars`, `offset` and `outline`: the window defaults to the bounded configured value, the offset to `0`, and outline mode to `false`. Explicit `null` uses the same defaults. `max_chars: 0` still requests descriptor mode. Model calls keep the provider's strict schema, where these optional values are represented by explicit nullable fields.

The text response is a JSON object with `text`, `truncated`, `total_chars`, and `content_hash`. If the document's conversion is still running, it returns `{ "pending": true }` and the agent can retry or fall back to search. If the conversion failed, it returns `{ "ok": false, "error": "not_converted", "reason": … }`; the reason is one the platform wrote, never a worker's error text. An upload outside a knowledge base (a chat attachment or a personal-library file) is readable as soon as its conversion has finished, while its chunks are still being indexed. The response then carries `"indexing": true`, and `search_documents` finds the document only once indexing has finished; a read that returns only part of the text says which offset to read on from. A knowledge-base upload stays `pending` until it is ready, because its chunk ACL is written with its chunks. Descriptor mode (`max_chars=0`) returns the filename, status, word count, summary, content hash, knowledge-base id, stored metadata, and `files`: the files the conversion kept that an agent may fetch.

`file` fetches one of those files: `redacted_pdf`, the redacted PDF of a document whose knowledge base pseudonymizes or anonymizes it, or `tables_xlsx`, its tables as an Excel workbook ([Files of a document](/docs/concepts/kb-ingestion#files-of-a-document)). The file passes the same tenant, knowledge-base, ACL and conversation checks as a read of the text, and becomes a document of the conversation: the answer carries its `document_id`, `filename` and a `ref`, the widget offers it for download, and `send_email` can attach it. The vault and the conversion report are never returned. A document **held** for its privacy review answers `held_for_privacy_review` to both reading and fetching until a person releases it.

A very long document is stored in several parts. Read by the document's own id, which `list_documents` and the link of a search hit carry, it is one text: `offset` counts through all parts in their order, `total_chars` and `word_count` are those of the whole document, `truncated` is false only at the end of the last readable part, and the section plan and a read by PDF page reach every part. If a part cannot be read (it is still being prepared, it failed, its access list excludes the reader, or it is outside its validity period), the response's `note` says which one, or the error message when no page can be read, and its text is left out; offsets then count without it. A part also has an id of its own, which the search pointers of a read document and the `Document ID:` line of a search hit in a later part name: read by that id, `offset` counts in that part's text alone and the text ends with the part.

The section plan (`outline=true`) follows the document's Markdown headings. Neighbouring small parts are merged, and a part longer than one read window is split at a paragraph boundary. However long the document is, it yields at most 48 sections. Each section carries `index`, `title`, `heading_path`, `headings`, `offset`, `length` and `document_id`, so `read_document(offset=…, max_chars=…)` reads exactly that section. The response also carries `total_chars`, `section_count` and `read_window_chars`. A `tool_call` node can produce the plan and feed a `for_each_item` loop in `map` mode, which summarizes or extracts from every section concurrently. The plan passes the same tenant, knowledge-base, ACL and conversation checks as a read of the text.

Operators set the body-text ceiling with `READ_DOCUMENT_MAX_CHARS` (default 20,000;
positive integer up to 1,000,000). A tool binding can lower that ceiling with a
positive integer `max_chars` in its configuration. Its `default_max_chars` controls
the window when the model omits the argument, and is clamped to that effective
ceiling. A positive integer model request is clamped too; a negative value,
boolean, float, string, or other invalid value uses the bounded default. None of
these values means unlimited. Only the integer `0` selects metadata-only mode.
The runtime tool schema reports the effective default and maximum. For example,
a platform ceiling of 20,000, binding maximum of 4,000 and binding default of
8,000 yield a 4,000-character window even if the model requests a million.

Body and ACL MongoDB reads run off the async request loop. Document, memory and
retrieval-snapshot stores borrow a shared client per process; process shutdown
closes it. Health checks and tenant cleanup keep separate, caller-owned clients.
Create stores in the process that uses them rather than carrying them across a
fork. Cancelling one tool waiter does not close another request's shared pool;
the MongoDB operation itself remains bounded by `MONGODB_OPERATION_TIMEOUT_MS`.

> [!TIP]
> For a targeted question inside a very large document, prefer `search_documents` with `document_ids` set to that document, rather than reading the whole thing into the context window.

Notes:

- Tenant-scoped: only documents belonging to the current tenant resolve.
- Read-only.

### save_document

The single document write. It optionally files a document into an allowed knowledge base, and optionally persists extracted metadata validated against that knowledge base's metadata schema. At least one of those two actions must be requested.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `document_id` | string | yes | The document id to save. |
| `metadata` | object \| null | no | Extracted metadata fields to persist. Validated against the knowledge base's metadata schema. |
| `document_type` | string \| null | no | The metadata schema document type to validate against. |
| `merge` | boolean \| null | no | Merge with existing metadata instead of replacing it. |
| `kb_id` | string \| null | no | File the document into this knowledge base: its id, or the name of a knowledge base the binding allows. The schema lists the allowed `name = id` mappings. Left out, the call only writes metadata, also where the binding allows exactly one knowledge base. |

Notes:

- ACL-gated. The agent can only file into the knowledge bases the tool's own assignment names (the knowledge base selection on the tool; in a package, `config_overrides.knowledge_base_names` on the tool assignment of the agent or of a skill it carries, which an import resolves to the workspace's ids). A knowledge base assigned to a skill is one the agent may read and grants no filing. An id or name outside the binding returns `kb_scope_denied` with the knowledge bases the agent may file into, and Graph Check warns about an assignment that names none (`filing_tool_without_knowledge_base`). Tenant-level knowledge-base ingestion must also be enabled.
- Dry-run-safe. During a Workbench debug dry-run the write is blocked and the tool returns a result describing what it would have written, with nothing persisted. A `kb_id` the agent or the trigger may not file into is answered with the refusal a live run gets, so a wrong target shows in a dry run; the document, the tenant's ingestion switch and the knowledge base's own filing settings are not checked there.
- Trigger-scoped. When a run is bound to a specific document or knowledge base by its trigger, writes outside that scope are denied.
- Access-restricted. A newly filed document is restricted to the knowledge base's default ACL groups, and the tool can only file into a knowledge base that has some; content identical to a document already in the KB reuses that document as it is. Filing an inbound email attachment also stamps email provenance automatically. See [chat users and groups](/docs/administration/chat-users-and-groups#where-a-group-actually-gates-something) and [email](/docs/channels/email).

### collection_overview and lookup_index

Two read-only tools for ordered collections whose order profile switches Step 6 (**Read**) on: a regulatory case file, the maintenance manuals of a turbine, the documents of a tender. A collection is one of the conversation's ordered knowledge bases; a non-ordered reference corpus beside it is never one. Step 6 traverses each document's available stored extracted text without sampling (documents without stored text are skipped, reading can lag behind order publication, individual sections can fail or stay unread, and lists can be incomplete even in a read section), verifies proposed quotes against the originating text window (or visibly marks unverified entries), and Step 9 registers merge eligible published/current entries across the collection. These tools are how an answering agent reads them. They read only the collections the conversation is about, by the same rule as `list_documents` and `read_document`.

By default, both tools speak neutrally of a "collection" and a "document" (with result keys `collection`, `collections`, `documents`, and `number`). A tool binding in **Solutions** can customize those nouns in its overrides, beside `tool_name`: `collection_label` and `document_label`, plus `collection_label_plural` and `document_label_plural` when the plural is not the label with an "s" (for example `manual` / `manuals` and `bulletin` / `bulletins`, or `case file` / `case files` and `exhibit` / `exhibits`). Their earlier second names **`akt_overview`** and **`lookup_akt_register`** remain valid aliases for the exact same tools: a solution or package that binds them without custom labels keeps its previous wording and result keys (`akt`, `akten`, `aktenstuecke`, `ordnungsnummer`) unchanged. Setting custom labels on a second-name binding switches it away from that previous wording to the custom labels and neutral result keys (`collection`, `collections`, `documents`, `number`). A package names each tool by its slug: one naming `akt_overview` or `lookup_akt_register` exports and imports as before; to move to the neutral tool names, bind `collection_overview` and `lookup_index` instead.

`collection_overview` answers "what exists for this collection and how far can it be trusted". Per collection: the number of documents and available page counts (plus `pages_unknown`), how many documents are read completely, incompletely, failed, in progress, not started, or outdated, up to 200 incomplete documents named by their index number (with `not_read_completely_more` counting any remainder), the profile-declared registers, the two built-in registers (`index`, computed live from documents, and `contradictions`, read from the stored build), every entry list with its description, fields (marking `[date]` fields and closed values), and entry count (including lists with no declared register, such as the preset `key_statements` catch-all list), and the status of the stored register build. Without a build, `registers.built` is `false`. With a build, `registers` instead gives `built_at` and `current`, plus declared register row counts and `matching`; it omits `built`. Note that on a profile with **no** declared `indexes` and no previous stored build, the register worker skips building: `collection_overview` reports `built: false` and `complete: false` even after all document readings finish (while live `index` and plain entry-list lookups still work). While documents are still being read, `registers.rebuilding` notes that registers are rebuilt as readings finish, so a long listing should be narrowed with `match`. `registers.matching` says how person matching stands: `off` (rows are joined only where their key values agree), `waiting_for_readings` (matching runs only while no document is being read), `running` (candidate pairs are still open and matching continues), `pairs_undecided` (undecided or failed pairs remain), or `decided`. It also reports per-register counts (`joined`, `unclear`, `several_mentions`, `refused`, `contradictory`, `stale`, `undecided`, `failed`, `orphaned`, `held`, `same_row`). `complete` is `true` only when every document is read completely and the stored registers are current; otherwise `note` states what an answer over the whole collection should disclose as missing.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `knowledge_base_id` | string | no | One collection; without it, every collection of the conversation. |

`lookup_index` works in three mutually exclusive modes:

1. **Register mode (`register` set):** pages through rows of one declared register, the live built-in `index` register, or the stored `contradictions` register.
2. **Single entry-list mode (`entry_list` set):** pages through plain entries of one entry list (no stored register build required).
3. **Cross-list search mode (both `register` and `entry_list` omitted):** searches across every entry list at once; requires at least one nonempty filter (`match`, `where`, or `document`). Returns `found` (mapping each matching list name to its entry count) and `entries` (the grouped entries by list).

Passing both `register` and `entry_list`, omitting both without a filter, or passing unknown arguments returns an error.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `register` | string | no | A register declared on the profile, or one of the two built-in registers: `index` (computed live from documents in collection order) or `contradictions` (contested rows from the stored register build). Mutually exclusive with `entry_list`. |
| `entry_list` | string | no | Instead of `register`: plain entries of one entry list (such as the catch-all `key_statements` list). Mutually exclusive with `register`. Omit both (with a nonempty `match`, `where`, or `document`) for cross-list search (`found` counts + grouped `entries`). |
| `where` | object | no | Exact field filter (for example `{"status": "open"}`, a list of values matching any of them, or a date / range `{"date": {"from": "2025-01-01", "to": "2025-06"}}` on a `[date]` field). On `index`: filters `document_type` and `date`. Entries without a date are counted in `undated_left_out`; on `index`, entries with an unparseable date are also counted in `unreadable_date_left_out`. |
| `document` | string or array | no | Restrict to entries from one document (or an array of documents): index number, document ID, or filename. On `index`, includes the document's paragraph and sectioned `derived_summary` when condensed (summary availability varies independently of whether reading completed). |
| `knowledge_base_id` | string | no | The collection, required when the conversation addresses several. |
| `match` | string | no | Literal case-insensitive substring matching: every whitespace-separated word must appear in the same entry's values or verified quote (no synonyms or stemming; field names are not searched). An unverified entry is matched on its field values only. On `index`, `match` searches the document number, filename, title, document type, and one-sentence summary. |
| `match_field` | string | no | With `match`: look only in this field. In cross-list search mode, lists without this field are named under `left_out`, not searched. On `index`, the field is `number`, `document`, `title`, `document_type` or `derived_summary`; any other name is refused with the known ones. |
| `fields` | array | no | Return only these fields in `values`. |
| `quotes` | integer | no | Quoted places per row, `0` to `5`. Default `0` when listing a register (compact), `2` with `match` or `row`. |
| `limit` | integer | no | Rows per page, at most `500`. Without it, a compact page (`quotes: 0`) is still capped at `500` rows (or earlier at the size budget), and a quoted page ends at `100` rows (or earlier at the size budget). |
| `cursor` | string | no | `next_cursor` of the previous page. An overview's cursor continues the one collection it came from. Repeat the call with `match` spelled exactly as before: another search word is refused, but one that differs only in `ß` and `ss` is not noticed, and the next page can then list the hits of the other spelling. |
| `row` | string | no | Inspect one row by its `row` handle, including any rows kept apart from it. A handle passed with a `register` or `document` it does not belong to is refused. |
| `places_from` | integer | no | With `row`: continue listing its places from this offset. |

A row has a `title`, a `state` (`supported`, `supported_several`, `contested`, `unverified`), its `values` (every stated value of every field, each with the places stating it, such as `DOC-14, PDF page 2`, marked `(unverified)` where the quote was not found in the originating text window), and the count of its `places`. The title and date come from verified entries wherever one states them, and from unverified ones only otherwise. With `quotes > 0`, each returned quote record carries `verified`, a place, and `cite_as` when a document link is available. A verified quote carries the matched wording and the available page in `pdf_page` for a single place. An ambiguous place is labelled in `at` (for example, two candidate pages in a maintenance bulletin). Returned quote records and plain list entries use `place_ambiguous: true` and `ambiguous_pages` for known candidates, and `unmapped_candidate: true` if another candidate is unpaged. These multiple-location results omit `pdf_page`. Inspect the candidate passages to establish which one supports the claim. A quote the reader could not find has no returned wording. A recognized image-description match can return its matched wording with `verified: false`, `in_image_description: true`, and `quote_source` set to `image_description` or `partial_image_description`. Register value places label these matches as image descriptions. Unverified entries cannot make the row contested or earn `register_evidence` opening credit. A contested row lists under `contested` every differing verified value with its places and chooses none (note that textually different values can still count as agreeing under the date/token containment rules, and `contradictions` reads stored contested flags that can lag behind newer readings until rebuilt). In the built-in `index` register, available page counts are shown and a condensed document's one-sentence summary stands under `derived_summary` (with `partial` when reading had gaps) and a note that it is derived and never a source; answer post-checks never count `derived_summary` as support. Plain entries of an entry list need no register build; their `next_cursor` is refused once the list's entries change. A row whose `identity` is `mentions` was joined on a name alone (gathering mentions that may belong to different entities) and lists same-name rows kept apart from it under `kept_apart`. When these don't fit beside the row, `kept_apart` carries only their `row` handles, titles, states and place counts; look each one up with `row` to see its values.

`match` performs literal case-insensitive substring matching across an entry's extracted values and verified quote sentence, requiring all words in the same entry. For example, searching `"pressure valve"` in a turbine manual set matches an entry whose verified quote says `"replace the main pressure valve before restart"`, but not one that says only `"valve"`; searching `"delivery notice"` in a case file matches `"signed delivery notice of 2025-04-12"`, but not `"shipment receipt"`. For a conceptual topic rather than a name, date, or exact term, the agent searches chunks with `search_documents` first and uses `lookup_index` for structured coverage over an entry kind (listing the register/list or matching on exact names and dates found).

Where person matching is switched on for the collection, a row carries `matches`. A join of mentions under different names shows `by` (`model` or `person`), the places it joined, and `differs_across_join` (fields whose values differ between the two sides). Every other note joins nothing and shows its kind under `not_joined`, the `verdict`, and `by`, together with the `row` handle of the other row (except `same_row`, which supplies `mentions` inside the same row where available instead of another row handle):

- `several_mentions`: the model took the rows for one person, but this row gathers several mentions of the name and the model saw only one of them, so nothing is joined.
- `unclear` (possibly identical), `different`.
- `held`: a pair not sent to the model (either a person already kept them apart, or the row gathers several unseparated mentions of a name).
- `same_row`: a person decided that mentions inside this single row are different persons (carrying `mentions`, not a handle to another row); the register keeps them in one row only because their key values agree.
- `refused` and `contradictory`: a `same` decision that cannot hold, with `because`.
- `stale`: a person's decision made on an earlier reading.
- `undecided` and `failed` (with `attempts`).

Any kind the tools do not recognize is shown in general words. Everything in `matches` is derived and not citable: the agent states two mentions are one person only where a passage of the collection says so, and presents a person's join as that person's decision. The answer post-check never counts `matches` as supporting text, with `register_evidence` on or off.

Notes:

- **A register is never a source, and grounding differs by `register_evidence`.** Nothing in the output names the register as citable; cite the underlying document and include the page when the place has one. Recognized image-description quotes are excluded from the supporting-text view and cannot earn `register_evidence` opening credit.
  - With `register_evidence` **off**, the supporting-text view strips derived keys (`derived_summary`, `matches`, `matching`, `filter`, `left_out`, `error`) and preserves ordinary returned field values — including fields of unverified entries — so the answer-grounding post-check can still see them as supporting text.
  - With `register_evidence` **on**, the supporting-text view passes verified document-text quotes and their places and links (`at`, `pdf_page` or `ambiguous_pages`, `quote`, `cite_as`, as available). Separate eligibility logic requires current document text and excludes documents marked contested in that result for opening-equivalent grade credit.
- **Bounded, never silently.** A page ends at `limit` (default `500` when compact, `100` when quoted, max `500`) or at the `list_documents` size budget, states `total` with the filter, and gives `next_cursor` while more follow. A row larger than the page budget is still returned with its places cut to what fits, reporting `places_left_out` and `read_on` to continue (note that oversized-row truncation does not bound every first result and cannot force the model to disclose omitted places); the cursor moves past it. Stored-register cursors and row handles expire on rebuild. The live `index` cursor follows the document order and has no build stamp.
- **Turn cap: half the working window (checked before the next call).** Before each call, the runtime checks accumulated estimated register output in this turn (estimated at 2.5 bytes per token) against half the model's working window. Because the check runs *before* the next call, a preceding result may itself exceed half the window. Once the accumulated size reaches the cap, both tools answer further calls in that turn with a one-line note so the run continues; the coverage line under the answer states rows read against total, though the tool cannot force the model to disclose unread rows in prose.
- **Coverage state by mode (`register_state` vs `reading_state`).** Stored-register pages carry `register_state`. A live `index` page carries it only when a stored build exists. Plain `entry_list` and cross-list pages carry `reading_state` from the current readings. Both report how many documents are covered, cap named incomplete documents at `200` (with a remainder count), and emit a one-sentence `warning` when coverage is partial or stored registers are behind.
- **No-build and reading-off notices differ by mode.** When reading is switched off for the collection, both tools report that in one line. When reading is on but no stored register build exists yet, declared registers and `contradictions` return a one-line no-build notice, whereas live `index` and plain `entry_list` / cross-list lookups still work without a stored register build.
- **Known limit: restricted documents (ACL notices differ by tool).** When any document of a collection is withheld from the reader by its document ACL, `lookup_index` refuses register/list lookups for that collection and directs the agent to document tools; `collection_overview` marks that collection unavailable while still returning any other accessible collections in the conversation.
- The documents a lookup showed count for the answer's provenance line as listed entries, not as opened documents.
- Read-only.

### Choosing a summary depth

For a conversation with a collection whose profile enables summary levels,
the answering tools expose these arguments. The selected collection must
have levels enabled. Ordinary conversation and document access checks still
apply. The tools read stored summaries. An overview can queue a background
refresh when those summaries need rebuilding and reading is no longer in
progress.

| Depth | Tool arguments | Returned view, when available |
|---|---|---|
| Collection | `collection_overview`; add `structured: true` for the outline | `derived_summary` with the collection's sentence and paragraph, optional `sections`, and the groups with their labels and sentences |
| Group | `lookup_index` with `group` set to the group key from the overview, with `register: "index"` or no register | The group's summary under `derived_summary` and the group's document rows with their short summaries |
| Document | `lookup_index` with `register: "index"` and `document` | Document rows with the selected documents' paragraph and structured summary in addition to the short summary |
| Reading section | `lookup_index` with `register: "index"`, one `document` and `sections: true` | `derived_summary.section_summaries` in the document row, with the stored text, read state, headings and any available page range |

For collection and group views, `coverage_documents: true` requests the
names behind the coverage counts. A cursor that stands inside those names
continues them without the argument. Pass `derived_summary.next_cursor` back
as `cursor` on an overview. Group and document-section lookups return their
continuation as the lookup's `next_cursor`. Keep the original selection and
filters as you page. The response budget can omit individual forms or
section text, and changed inputs can make a continuation invalid. In a
section view the page range may be estimated from stored entry locations
when the section itself has no stored range. Missing text or pages are
possible even when a section is listed.

Group keys (`g1`, `g2`) are positions and move when a group comes or goes.
While the collection's text is older than the groups shown, its references
name the group each cited document is in now, and no group where the document
is gone or none is cited. A group that lost its documents stays listed as
outdated until the next build; if its key belongs to another group by then,
its `group` is its value (for example the document type), or null.

For sentences shown with references, follow `references` to the groups,
documents, entries or section numbers named by that view, and use the place
labels to find pages. Verified entries with an ambiguous place show the
candidate pages. A reference can be unverified, refer only to a document or
group, or lack a recoverable page. The section view has no sentence-level
references. A document sentence reports `verified: true`
only when every entry it names is verified document-text evidence. All content under `derived_summary` is excluded as supporting
text in both grounding modes. Open the relevant document or inspect its
register entries to find evidence.

A group or collection reference can report `coverage` as `covered`,
`partly_covered` or `uncovered`. It reports `verified: true` when the
check accounted for the full sentence, its cited quotes supported every
claim and the whole sentence as written, and every cited entry still
qualifies as verified document-text evidence. To cite a covered claim,
fetch the entry quote or read the original page. Partly covered and uncovered sentences remain pointers
to the documents below, including when evidence is incomplete or the
check fails. The `note` and `statements_without_checkable_detail` count
the statements that have no name, date or number to compare or could not be
checked. The references do not mark these one by one, so go by each
reference's `coverage`. Older references without
a coverage verdict omit the optional field and report `verified: false`.
A missing entry can still be named by its stored ID until the summary is
rebuilt. The reference reports `verified: false` and gives no place for
that entry.

An `evidence_candidate_limit` gap lists the check's sentence keys for
unverified sentences when the available quotes exceeded its budget or
their documents were split across checker calls.

## Document authoring tools

Four tools let an agent **create**, **edit**, **duplicate**, and **revise** documents during a run. They are generic platform builtins — assign them per agent like any other tool. They are **not** part of `personal_assistant_access`; to let a Personal Assistant author documents, assign `create_document` (and friends) alongside it.

Every tool produces or updates an `UploadedDocument` (conversation-scoped, 24 h TTL unless promoted to a knowledge base with `save_document`). The returned `document_id` is the universal handle: pass it to `save_document` to file it into a KB, to `send_email` (as `attachments: [{ "document_id": "…" }]`) to email it, or to `files_write` / `my_files_write` (as `document_id`) to save it to a connected OneDrive / SharePoint / Google Drive. Generated files are downloadable through the standard file-download endpoint. All four are governed as **WRITE** actions and are blocked during Workbench dry-runs.

**Editing a file that lives in the cloud.** The authoring tools resolve their target by platform `document_id` and never edit a drive in place. To revise a cloud Office file, bring it onto the platform first with `files_import(file_id)` (enterprise shared drive) or `my_files_import(file_id)` (the signed-in user's own drive) — which downloads the `.docx` / `.xlsx` / `.pptx` and returns a `document_id` — then `revise_document(document_id, …)`, then `files_write` / `my_files_write(document_id)` to save the edited version back. See [the document access model](/docs/concepts/document-access-model) for the full three-worlds picture.

Editing model:

- **`edit_document` (Tier 1)** — whole-source replace for text documents: the agent supplies the full new Markdown and the platform re-renders it. Saves a **new version** linked to the original (immutable lineage); the old version stays available.
- **`revise_document` (Tier 2)** — formatting-preserving edits of real Office binaries (docx/xlsx/pptx) via targeted operations.

### create_document

Generate a new document and save it as a downloadable file.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `title` | string | yes | Used for the filename and a top heading. |
| `format` | string | yes | `markdown`, `txt`, `html`, `pdf`, `docx`, `xlsx`, or `pptx`. |
| `content` | string \| null | no | Markdown body. Used for prose formats (md/txt/html/pdf/docx) and, optionally, pptx. With `content_format: "html"`, pass a complete HTML document here instead. |
| `content_format` | string \| null | no | `markdown` (default) or `html`. With `html`, `content` is a full HTML document rendered faithfully with its own CSS — only valid for `format` `pdf` or `html`. |
| `sheets` | array \| null | no | For `xlsx`: a list of sheets, each `{ name, columns, rows }`. |
| `slides` | array \| null | no | For `pptx`: a list of slides, each `{ title, bullets }` (alternative to `content`). |

Notes:

- Markdown is the authoring language for prose: headings, lists, tables, bold/italic, inline and fenced code render to the chosen format.
- For a pixel-precise layout (e.g. an invoice), set `content_format: "html"` (PDF/HTML only) and pass a **complete HTML document** — its own CSS (`@page` sizing/margins, flex/grid, custom fonts) is preserved through the same WeasyPrint engine the platform uses for billing invoices. No JavaScript runs. Default (`markdown`) behaviour is unchanged.
- **PDF** rendering blocks all remote resource fetches (only inline `data:` images/fonts) in both Markdown and HTML modes, so prompt-injected markup cannot make the renderer reach out to the network. For **HTML** output the document is stored as-authored, and the platform serves it with a sandbox `Content-Security-Policy` that blocks scripts and remote fetches when it is previewed in-platform. Either way, embed logos as base64 `data:` URIs, not remote URLs.
- Spreadsheet cell values that begin with `=`, `+`, `-`, or `@` are stored as literal text to prevent formula injection.
- Documents authored with `content_format: "html"` are not re-editable via `edit_document` / `duplicate_document` (they return `unsupported_source`) — regenerate them with `create_document`.

### edit_document

Revise a text document by supplying its full new content (whole-source replace). Saves a new linked version.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `document_id` | string | yes | The document to revise. |
| `content` | string | yes | The full revised document as Markdown. |
| `format` | string \| null | no | Output format. Null keeps the original's. |
| `title` | string \| null | no | New title. Null keeps the original's name. |

Notes:

- Spreadsheets and slide decks cannot be edited this way — regenerate them with `create_document` (the tool returns an `unsupported_source` error).
- Documents authored with `content_format: "html"` (raw-HTML source) also cannot be edited this way — they return `unsupported_source`; regenerate them with `create_document`.
- For formatting-preserving edits of a real Word/Excel/PowerPoint file, use `revise_document`.

### duplicate_document

Copy an existing document into a new one (new lineage), optionally with a new title and/or replacement content.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `document_id` | string | yes | The document to duplicate. |
| `new_title` | string \| null | no | Title for the copy. Null reuses the original's name. |
| `content` | string \| null | no | Replacement Markdown. Null copies the original's editable text (imported Office files keep their formatting via `revise_document`). |
| `format` | string \| null | no | Output format. Null keeps the original's. |

Notes:

- Documents authored with `content_format: "html"` (raw-HTML source) cannot be duplicated — they return `unsupported_source`; regenerate them with `create_document`.

### revise_document

Make targeted, formatting-preserving edits to an existing **Word (docx)**, **Excel (xlsx)**, or **PowerPoint (pptx)** file, saved as a new version.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `document_id` | string | yes | A docx, xlsx, or pptx document. |
| `operations` | array | yes | Ordered operations. docx/pptx: `{ "op": "replace_text", "find": "…", "replace": "…" }`. xlsx: `{ "op": "set_cell", "cell": "B2", "value": …, "sheet": "optional" }`. |

Notes:

- Returns how many replacements/cells were applied. Find/replace is run-level, so a term split across differently-formatted runs may not match — the returned count is exact, never optimistic.
- Targeting a non-Office document returns `unsupported_revise_target` (use `edit_document` for text documents).
- To revise a file that lives in a cloud drive, import it first — `files_import` (enterprise shared drive) or `my_files_import` (the user's own drive, Personal Assistant) — then `revise_document` the returned `document_id`, then `files_write` / `my_files_write(document_id)` to save it back.

## web_search

Searches the public web for current information the knowledge base does not contain. On models that support a hosted web-search tool, the platform uses it directly; on other model backends it falls back to an HTTP search backend. Either way the agent-facing tool is named `web_search` and takes a single query.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `query` | string | yes | The search query to look up on the web. |

Binding-level settings (not agent parameters) tune the hosted variant: the search context size (`low`, `medium`, `high`), an approximate user location to localize results, and an allowed-domains restriction.

Notes:

- Reaches external services. Treat it as an egress capability when reasoning about [governance](/docs/administration/governance).

## compute

An exact calculator for the agent. LLMs are unreliable at arithmetic, dates, and aggregating numbers — attach `compute` and the agent can offload those to deterministic code instead of guessing. It is pure and in-process: no network, no filesystem, no code execution. A single `op` parameter selects the operation; the other parameters depend on it.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `op` | string | yes | Which computation to run: `eval`, `arithmetic`, `aggregate`, `array`, `round`, `concat`, `now`, `parse_date`, `format_date`, `date_add`, `date_diff`. |
| `expression`, `variables` | string, object | for `eval` | A bounded arithmetic formula like `(a+b)*1.2`, with numeric names supplied in `variables` (e.g. `{"a": 3, "b": 4}`). |
| `operator`, `a`, `b` | string, number, number | for `arithmetic` | `add` / `subtract` / `multiply` / `divide` on two numbers. |
| `agg`, `values` | string, array | for `aggregate` | `sum` / `avg` / `min` / `max` / `count` over a list of numbers. |
| `fn`, `items`, `order`, `key` | string, array, string, string | for `array` | `unique` / `flatten` / `sort` / `length` over a list; `sort` takes `order` and an optional object `key`. |
| `value`, `places` | number, integer | for `round` | Round a number to `places` decimals. |
| `parts` | array | for `concat` | Join values into one string. |
| `value`, `format`, weeks/days/hours/minutes/seconds, `a`/`b`/`unit` | — | for date ops | `now`, `parse_date`, `format_date` (strftime pattern), `date_add` (offsets), `date_diff` (between `a` and `b` in `unit`). Dates are ISO-8601 UTC. |

The tool returns a JSON envelope: `{"result": …}` on success or `{"error": "…"}` on invalid input (bad type, division by zero, an unsafe expression). Semantics match the deterministic ops of the [Transform node](/docs/reference/nodes-and-edges#transform), so a calculation gives the same answer whether an agent calls the tool or a graph author wires a transform.

Notes:

- `op=eval` is not Python `eval`. It parses the formula and allows only numbers, `+ - * / // % **`, parentheses, and the names you pass in `variables` — function calls, attribute access, and oversized exponents are rejected.
- `aggregate`, `array`, and `concat` inputs are capped by list length (binding setting `max_items`).
- Pure computation, no side effects — safe to attach widely. For arbitrary code execution (custom formulas beyond arithmetic) there is deliberately no tool; that would be a separate sandboxed capability.

Binding-level settings (not agent parameters): `description` to override the tool description, and `max_items` to cap list sizes.

## evaluate_decision

Bounded classification, routing and scoring. The agent hands the tool some evidence and one or more explicit questions about it; a model answers each question within the values you allowed, and the platform validates every answer before the agent sees it. Use it where an agent would otherwise improvise a classification in free text: routing a request, checking a condition, rating how well a passage answers a question.

Each question has a `name` (the answer's key) and one of three modes:

| Mode | The answer is | You supply |
|------|---------------|------------|
| `predicate` | `true` or `false`: does the condition hold? | `question` |
| `choice` | exactly one of the listed values, or the fallback | `question`, `options` (2 to 32 `{value, description}`), optional `fallback` |
| `score` | the `value` of one rubric level | `question`, `levels` (2 to 11 `{value, label, description}`, lowest first) |

A `choice` falls back to `other` ("none of the options fits, or the evidence is not enough to tell") unless you set `fallback` to another `{value, description}`, or to `null` to force one of the options. A score's level values are integers from 0 to 100 in strictly increasing order. They mean only "higher is a higher level of this rubric": scores from two different rubrics, or from two different models, are not comparable, and the numbers are not percentages.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `evidence` | string | yes | The text to evaluate: the visitor's message, the passage, the ticket. Pass it verbatim. It may be empty when images carry the evidence. |
| `questions` | array | yes, unless the binding sets them | Independent questions about the same evidence (8 per call by default, 16 at most). |
| `context` | string | no | Framing such as "Requests sent to a hotel concierge". |
| `include_current_images` | boolean | no | Add the images the visitor attached to the current message to the evidence. |
| `images` | array | no | Uploaded images that are part of the evidence, as `{uploaded_document_id, detail}` (`detail`: `auto`, `low` or `high`). |

Several independent questions share one call and one model request. A question that depends on another's answer belongs in a later call: ask, read the answer, then ask the next question.

The tool returns one JSON result:

| Field | Meaning |
|-------|---------|
| `ok` | `true` when every answer is usable (`success` or `low_confidence`) |
| `outcome` | The worst outcome among the answers, or the request's own outcome when no model was asked |
| `answers.<name>` | `value`, `label` (scores), `is_fallback` (choices), `reason`, `confidence`, `model`, `outcome` and `error` |
| `provenance` | `backend`, `provider`, `model`, `key_source`, `local`, `confidence_source`, `attempts`, `images` (how many were sent), and `fallback_used`, `fallback_model`, `fallback_reason` |
| `usage`, `latency_ms` | Tokens spent across every attempt, and the time taken |
| `error`, `detail` | Why the request was not answered at all (`invalid_request`, `limit_exceeded`, `model_not_available`, `modality_unsupported`, `image_unavailable`, `data_policy_requires_local_model`, `configuration_invalid`, …) |

Every answer has one of five outcomes:

| Outcome | Meaning | `value` |
|---------|---------|---------|
| `success` | A valid answer that meets the threshold, if one is set | set |
| `low_confidence` | A valid answer below `min_confidence`, or with no confidence while a threshold is set (`error: confidence_unavailable`) | set |
| `refusal` | The model declined to answer | `null` |
| `unsupported` | The configuration or model cannot serve the request; nothing was sent | `null` |
| `provider_failure` | The model failed, timed out (`error: timeout`) or kept answering outside the allowed values (`error: invalid_answer`) | `null` |

If the provider confirms cancellation, the tool stops the enclosing agent or workflow run as `cancelled`. It returns no decision to the agent and skips retries and fallback models. The standalone API reports cancellation for the entire evaluation.

An answer outside the allowed values is never passed on: the tool asks the model again for that question only (`max_retries`, default 1), and reports `provider_failure` if it still does not fit.

### Images

Images can be part of the evidence, next to the text or on their own: a photo of a damaged room, a screenshot attached to a ticket, a scanned delivery note. The agent sets `include_current_images` to add what the visitor attached to the current message. That works even when the agent's own model takes no images and the chat stripped them, as long as the decision model does. A workflow passes `images` by uploaded document id, for example from `$.attachments`.

Images go only to a decision model whose registry entry declares the **vision** capability. If the model does not declare it, the request is refused with `outcome: unsupported` and `error: modality_unsupported`, and nothing is sent. A fallback model without vision is not asked either. An image is never dropped so that the text alone gets answered.

An image named by id must be one of your workspace's uploads, of type PNG, JPEG, GIF or WebP, at most 5 MB. In a conversation it must also belong to that conversation, to the visitor's own library, or to a knowledge base the visitor may read, which is the same rule the document tools apply. An image that does not qualify refuses the whole request with `error: image_unavailable` and its position in `detail`. A request takes at most 4 images. Set `max_images` lower, or to 0 to turn image evidence off.

Images count as evidence for `data_policy` like text does: under `local_only` they go only to a local vision model.

### Confidence and thresholds

`confidence` is reported only when one exists, together with its `source`. A chat model is asked for its own estimate (`model_estimated`). A dedicated decision model returns a probability for every possible answer, and the confidence is its probability for the answer it returned (`native`), the same meaning for every such provider. Neither is calibrated, and a confidence from one model says nothing about another's. When there is no confidence, the field is `null`; the tool never makes one up.

Set `min_confidence` (0 to 1) on the binding, or on a single question, to turn uncertain answers into `low_confidence`. With a threshold set, an answer without a confidence also becomes `low_confidence`, so an unknown never passes as sure. Give `low_confidence` an explicit branch: ask the visitor a clarifying question, hand over to a person, or take the fallback route. Pick the threshold from your own transcripts: run a few dozen real cases, look at which wrong answers came with which estimates, and set the threshold above them. Re-check it when you change the decision model.

### Examples

**Hotel concierge routing.** One call classifies the request and flags it for review:

```json
{
  "evidence": "Hi, the shower in room 12 has been cold since yesterday and nobody called back.",
  "context": "Messages sent to a hotel's concierge chat",
  "questions": [
    {"name": "intent", "mode": "choice", "question": "What does the guest want?",
     "options": [
       {"value": "information", "description": "A question about the hotel or the area"},
       {"value": "availability", "description": "Rooms, tables or appointments on a date"},
       {"value": "complaint", "description": "Something went wrong during the stay"}
     ]},
    {"name": "needs_staff", "mode": "predicate", "question": "Does a staff member need to act on this today?"}
  ]
}
```

Hand over on `intent = complaint` or `needs_staff = true`, and treat `intent = other` or a `low_confidence` answer as a reason to ask what the guest needs.

**Relevance of supplied sources.** Score each passage the agent found before quoting it. Put the passages in the evidence with labels, and ask one question per passage:

```json
{
  "evidence": "Question: Can I bring my dog?\n[1] Pets up to 10 kg are welcome for €15 per night.\n[2] Breakfast is served from 7 to 10.",
  "questions": [
    {"name": "passage_1", "mode": "score", "question": "How well does passage [1] answer the question?",
     "levels": [{"value": 0, "label": "irrelevant"}, {"value": 1, "label": "related"}, {"value": 2, "label": "answers it"}]},
    {"name": "passage_2", "mode": "score", "question": "How well does passage [2] answer the question?",
     "levels": [{"value": 0, "label": "irrelevant"}, {"value": 1, "label": "related"}, {"value": 2, "label": "answers it"}]}
  ]
}
```

**Coding-task triage.** Classify an incoming ticket and rate its size before a workflow routes it:

```json
{
  "evidence": "Login page throws 500 when the email contains a plus sign. Stack trace attached.",
  "questions": [
    {"name": "kind", "mode": "choice", "question": "What kind of work is this?",
     "options": [{"value": "bug"}, {"value": "feature"}, {"value": "question"}]},
    {"name": "size", "mode": "score", "question": "How large is the change likely to be?",
     "levels": [{"value": 1, "label": "small", "description": "One function, under an hour"},
                {"value": 2, "label": "medium", "description": "A few files, under a day"},
                {"value": 3, "label": "large", "description": "Design work or several days"}]},
    {"name": "security_relevant", "mode": "predicate", "question": "Could this affect authentication or data access?"}
  ]
}
```

### Dedicated decision models

A decision model is a classifier, not a chat model: it answers typed questions about a text with probabilities, in one fast pass, and writes no text. Cavelon speaks both protocols such models use, so one registry entry is all any of them needs: add the model in [Model Registry](/docs/administration/model-registry#decision-models) with the **Decision** capability, and pick it as the **Decisions** role or as a binding's `model`.

| Registry entry | Protocol | Models |
|----------------|----------|--------|
| provider `openai` | OpenAI's Decisions API (`POST /v1/decisions`) | OpenAI's decision models |
| any other provider, with the server's base URL | System One API (`POST /v1/systemone`) | TypeSafe's hosted Jev, the open-source Kev and Laya on your own server |

Through a decision model, a predicate, a choice (its fallback category included) and a score are each one question of the same request, and the result looks the same whichever protocol answered it. It gives no `reason` and is asked once: its answers are probabilities, so asking again would repeat them. A refusal is that question's own outcome. Images go only to an OpenAI decision model that declares **vision**; a System One model takes text alone, so a request with images is refused as `modality_unsupported`. A self-hosted one keeps the evidence inside your deployment, which `data_policy: local_only` accepts.

### Binding settings

Set these on the Tools page (**Evaluate Decision → Configure**), which applies to every agent, or in an agent's assignment `config_overrides`, which applies to that agent only:

| Setting | Default | Effect |
|---------|---------|--------|
| `model` | the **Decisions** model role, else the `utility_fast` role | The decision model: any active chat model of your registry, or a dedicated decision model (see below). Independent of the agent's own model. |
| `fallback_model` | none | Asked only for questions the decision model failed on (`provider_failure`, timeouts included). The result says so in `provenance.fallback_*`. |
| `data_policy` | `any` | `local_only` sends evidence only to a model inside your deployment, and never to a fallback outside it. |
| `local_hosts` | none | Host names you declare inside your deployment, in addition to private addresses and internal service names. |
| `min_confidence` | none | The threshold described above. |
| `request_confidence` | `true` | Ask the model for its own estimate. Off: no confidence is asked for or reported. |
| `timeout_seconds` | 20 | Per model, retries included (1 to 60). |
| `max_retries` | 1 | Re-asks for answers outside the allowed values (0 to 2). |
| `max_questions`, `max_evidence_chars` | 8, 20,000 | Request limits (at most 16 and 100,000). |
| `max_images` | 4 | Images per request (0 to 4). 0 turns image evidence off. |
| `questions` | none | Fixed questions. The agent then passes only the evidence, so every conversation is classified the same way. |

The configuration sheet shows what each model can do for a decision, as its registry entry states it:

- **Strict structured output.** The request carries a JSON schema the model must follow. Every answer is validated either way.
- **Images.** The model is sent images.
- **Native confidence.** Confidences come from the provider rather than the model's own estimate.

A capability the entry neither declares nor rules out shows as **unknown**. An unknown vision is treated as no. To use a self-hosted vision model, declare **vision** on its registry entry.

Under `local_only`, a model counts as local when its Base URL names a private, loopback or link-local address, `localhost`, a single-label service name (such as `vllm`), a host under `.local`, `.internal`, `.lan`, `.home.arpa`, `.svc` or `.cluster.local`, or a host in `local_hosts`. A model without a Base URL, or one routed through the platform's LiteLLM proxy, counts as external. The check reads the registry entry; it never asks a model whether the evidence may leave.

Notes:

- Attaching the tool changes nothing on its own. It runs only when the agent calls it, or a workflow's [Tool Call node](/docs/reference/nodes-and-edges#tool_call) runs it with the evidence and questions as its input. Branch on `answers.<name>.outcome` and `answers.<name>.value` after it; a result with `ok: false` is recorded as that node's failure.
- The answer is evidence for the next step. It grants no permission, starts no action and is not an approval: approvals stay with the Approval node and the governance queue.
- Every model call is metered to your workspace as `decision` usage, failed and timed-out calls included, and counts against the monthly inference allowance. The run trace shows the tool call with its result, including the model, the outcome, the latency, the tokens and any fallback.
- Programs reach the same evaluation without an agent through [`POST /api/v1/decision-evaluations`](/docs/reference/api-endpoints#decision-evaluations).
- The decision runs on the generic structured-output backend over your registry models. A provider's native decision endpoint, with native confidences, is not supported yet.

## show_form

Renders an interactive form inside the chat widget so the user can submit several pieces of structured information at once, instead of being asked question by question. The agent authors the form on the fly from a fixed field vocabulary; the platform validates the structure and forwards it to the widget. The user's submitted values arrive on the next turn.

The form is the assistant output for that turn, so accompanying prose is optional. Streaming clients receive it as a `ui_directive` event; non-streaming clients receive the same object in `ChatResponse.ui_directives`. Both paths persist it on the assistant message so conversation replay can render the form later.

The form is authored as a single structured argument (a `FormSpec`). Its top-level shape:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `form_id` | string | yes | Stable identifier for this form instance, used as the key in the submission payload. A short slug such as `damage_claim`. |
| `title` | string | yes | Heading shown above the form. |
| `description` | string | no | Short paragraph shown below the title. |
| `submit_label` | string | no | Label of the submit button. Defaults to `Submit`. |
| `fields` | array | yes | The fields to render, in order. 1 to 20 fields. |

Each entry in `fields` is one input:

| Field attribute | Type | Required | Description |
|-----------------|------|----------|-------------|
| `id` | string | yes | Stable key in the submitted payload. Letters, digits, and underscores; must start with a letter. |
| `label` | string | yes | Human-readable label shown above the field. |
| `type` | string | yes | One of `text`, `textarea`, `number`, `date`, `email`, `tel`, `url`, `select`, `checkbox`, `radio`. |
| `required` | boolean | no | If true, the widget blocks submission until the user fills this field. |
| `placeholder` | string | no | Placeholder shown inside empty text, number, or date fields. |
| `help_text` | string | no | Short hint shown beneath the field. |
| `default` | string \| number \| boolean | no | Pre-filled value. |
| `options` | array of `{value, label}` | conditional | Choices for `select` and `radio`. Required for those types. |
| `min`, `max` | number | no | Inclusive bounds for `number`. |
| `min_length`, `max_length` | integer | no | Length bounds for text-like inputs. |
| `pattern` | string | no | A regular expression the value must match. |

Notes:

- The platform validates structure (field ids are unique, choice fields have options, bounds are coherent), not meaning. An invalid spec is rejected with an explanation and the agent is told to fix and retry.
- File upload, multi-step forms, and conditional visibility are intentionally not part of the field vocabulary.
- See the widget's rendering of forms in the [widget channel](/docs/channels/widget) and the directive on the wire in [SSE events](/docs/reference/sse-events).

## guide_visitor_to_page

Shows the website visitor a card with a **Go to page** or **Go to checkout** button: the product, plan or service page the agent found in the knowledge base, or the site's checkout, with the visitor's choices as URL parameters where the site accepts them. The agent clicks nothing on the website; the visitor completes the purchase there. Setup and a worked example: [send website visitors to the right page or checkout](/docs/tutorials/guide-visitors-to-checkout).

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `page_url` | string | for a page | The page's address as a knowledge-base search returned it. For a checkout it picks the website the checkout belongs to. |
| `destination` | string | no | `page` (default) or `checkout`. |
| `checkout_label` | string | no | Which configured checkout link to use when a website lists several. |
| `options` | object | no | The visitor's choices by name, for example `{"variant": "red-42", "quantity": 2}`. Values are strings or numbers of up to 100 characters. |
| `title` | string | no | A heading for the card; defaults to the page's own title. |
| `summary` | string | no | One line under the heading, for example "Red, size 42, 2 pairs". |

Which addresses can be linked is decided by the server, never by the model:

- A **page** must be a page of one of the tenant's active web sources, still live in a knowledge base the agent may search. The card links the stored address of that page; a query or fragment the model added is dropped.
- A **checkout** is one of the checkout links the administrator listed on the web source (**Knowledge Bases → Sources → Visitor links**).
- **Options** reach the address only through the web source's parameter template, or the placeholders of a checkout link. Unknown options are dropped and reported back, values are percent-encoded, and a placeholder can stand only in the path or the query.
- Only `https` addresses without user information and on the standard port are linked.

The result tells the agent which options were applied and which were ignored, and, when a checkout link still needs a choice, which one to ask for. A refused link returns an error with a reason and no card. On a surface without cards (a messaging channel, e-mail or voice) the result carries the address for the agent to write into its answer.

The card reaches the client as a `guide_to_page` [UI directive](/docs/reference/sse-events), is stored with the assistant message, and is shown again in the conversation history and in **Conversations**.

Binding-level settings (not agent parameters): `description` to override the tool description, `open_in_new_tab` (default off: the link opens in the visitor's current tab), and `knowledge_base_ids` to limit the knowledge bases whose pages may be linked. When the tenant has answer-link tracking on, the link carries the configured `utm_source`. The tool's configuration shows how often the widget showed its cards and how often visitors followed them, per agent and destination, over the last 30 days.

## show_embed

Shows a map of a place, a route, several places on one map, or a YouTube or Vimeo video below the answer (**Show Map or Video** on the Tools page). Every surface that shows the card — the widget, the Playground and **Conversations** — starts with a placeholder that names the provider, says it receives the reader's IP address and links its privacy policy; one click loads the frame, and the choice is remembered per provider for the browser session. Nothing reaches the provider before that click.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `kind` | string | yes | `map`, `route`, `places` or `video`. |
| `place` | string | for a map | The address or place name as the agent's sources write it. The model never passes coordinates. |
| `origin` | string | for a route | Where the reader starts, as they said it. The agent asks for it; it never guesses. |
| `destination` | string | for a route | The destination's address or place name from the agent's sources. |
| `travel_mode` | string | no | For a route: `driving` (default), `walking`, `bicycling` or `transit`. |
| `search` | string | for places | What to find and where, for example "restaurants near Neuer Platz, Klagenfurt". |
| `video_url` | string | for a video | A YouTube or Vimeo link (or a bare id) as it appears in the agent's sources. |
| `label` | string | no | A short title above the map or video, up to 120 characters. |
| `start_seconds` | integer | no | Where a video starts. |

- **Maps.** When the tenant stored a **Google Maps Embed key**, maps come from Google Maps, and Google finds the place. Otherwise the platform looks the place up with a Nominatim-compatible geocoder (the platform setting `GEOCODER_URL`) and shows an OpenStreetMap map; a place it cannot find becomes a link the agent gives instead. **Countries for the address lookup** (for example `at,de`) keeps a short name from resolving abroad.
- **Routes and several places on one map** exist only as Google maps (Google's `directions` and `search` modes; OpenStreetMap's embed shows one marker and no route). Without a Google key the agent gives a Google Maps link instead. A route without a start is refused, and the agent asks the reader where they start. **Several places on one map are off** until you switch them on for an agent in its tool options: they show what Google finds, not your sources, so competitors can appear.
- **Town or region for addresses** (in the tool's settings): visitors often leave the town out ("vom Keplerplatz zum Hauptbahnhof"), and a map provider then guesses it. With a town set, the agent adds it to places, routes and searches unless the visitor names another town; without one, it takes the town from its sources or asks. Google's Embed API offers no way to fix the town itself.
- **The Google key is a tenant secret** (`google_maps_embed_key`), set in the tool's settings and never shown again. It stays out of the tool's configuration, the answers and their history: a card carries an encrypted token, and `GET /api/v1/embeds/google-map` adds the key when the reader clicks. The token is encrypted, not only signed, so a log that keeps the link learns neither the place nor a route's start. Google's Embed API takes the key in the map's address, so the reader's browser receives it once the map loads; restrict the key in Google Cloud to the Maps Embed API and to your website's domains and this dashboard's domain. The Maps Embed API is free, but Google requires a billing account.
- **Videos** are shown only when their link appears in this turn's sources: a tool result, an attached file, the reader's message or the agent's instructions. A made-up video is refused with a reason.
- At most two per answer; the same one twice is shown once. On a surface without cards (a messaging channel, the API, e-mail) the result carries a link for the agent to write into its answer; on a call it tells the agent to describe the place in words.
- **Per agent**, the tool's options choose which providers it may use (Google Maps, OpenStreetMap, YouTube, Vimeo) and whether it may show several places on one map.

The card reaches the client as a `show_embed` [UI directive](/docs/reference/sse-events), is stored with the assistant message, and is shown again in the conversation history and in **Conversations**. A customer site whose Content-Security-Policy restricts frames must allow the providers: see [what the embedding page must be able to reach](/docs/channels/widget#what-the-embedding-page-must-be-able-to-reach).

## link_chat_account

Lets a customer who writes through a messaging channel (WhatsApp, Slack, Instagram, Messenger and the like) link the conversation to their Chat User account, so the assistant remembers them across conversations. A channel's sender id is no identity on its own; the customer proves an email address with a one-time code first. How memory then works: [memory for messaging channels](/docs/concepts/memory#memory-for-messaging-channels).

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `action` | string | yes | `send_code` emails a code to `email`; `confirm` checks the code the customer typed back; `unlink` removes the link. |
| `email` | string or null | for `send_code` | The customer's email address. |
| `code` | string or null | for `confirm` | The code exactly as the customer typed it. |

- It works only in a conversation that came in through a messaging channel. In the website chat, the Playground, a test run or a manual run it answers that linking is not available here.
- It needs **OTP sign-in** switched on under **Audience → Sign-in**, and follows the same rules as the widget's sign-in: the same codes and hourly limits, with one sender on one channel standing in for the widget's network limit. The answer to `send_code` is the same whether or not a Chat User has the address.
- The address the code went to is kept on the server for 15 minutes; `confirm` checks the code against it, so the model never names the address twice. On a correct code the Chat User is found or created exactly as an OTP sign-in would, and the sender is linked to it, replacing an earlier link of that sender.
- Each result carries a `reply` that tells the agent what to say. No result contains the code.
- Linking and unlinking are audited as `end_user.channel_linked` and `end_user.channel_unlinked`. Operators see a Chat User's linked senders, masked, in the Chat User's detail under **Audience** and can remove them there.

## Calendar tools

Enterprise Calendar adds five tools that operate on the tenant's configured calendar through a connected provider. Each tool is thin: it validates arguments and delegates to the calendar dispatcher, which owns consent pre-flight, idempotency, the provider call, and audit logging. Every call is recorded with its agent run id. For setup — outbound and inbound configs, provider connection, subscriptions — see [calendar](/docs/channels/calendar).

All five tools accept an optional explicit `outbound_config_id`; when omitted they use the tenant's default calendar config.

> [!IMPORTANT]
> Calendar tools run a scope pre-flight. If the connected grant covers only read access but the agent calls a write tool, the tool returns a typed `insufficient_scope` error before contacting the provider, with guidance to re-authorize.

### calendar_list_events

Lists events in a time window — used for conflict detection or briefing the agent on what is upcoming.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `start_at` | string | yes | ISO-8601 timestamp marking the start of the window. |
| `end_at` | string | yes | ISO-8601 timestamp marking the end of the window. Must be after `start_at`. |
| `query` | string \| null | no | Free-text search across title, description, location, organizer, and attendees. |
| `i_cal_uid` | string \| null | no | Filter to a specific iCalendar UID. |
| `max_results` | integer \| null | no | Maximum events to return, 1 to 250. Defaults to 100. |
| `include_cancelled` | boolean \| null | no | Include cancelled/deleted events. Defaults to false. |
| `event_types` | array \| null | no | Optional event type filter. Google supports the full set; Microsoft maps default and out-of-office best effort. |
| `metadata_filter` | `{key, value}` \| null | no | Server-side exact lookup for events previously stamped with `metadata`. |
| `outbound_config_id` | string \| null | no | Explicit calendar config id, or null to use the tenant default. |

Read-only. `max_results` limits what comes back, not what is looked at: the provider's continuation pages are followed until the window is covered, so a match on a later page is still found. The response carries `window_complete`, which is false only when the provider had still more pages than one request may read.

### calendar_find_free_slots

Finds open slots that fit a target duration within a window, honoring a configurable buffer around existing events. Free-slot search reads the whole window regardless of `max_results` — a busy event it did not see would read as free time. If the provider does not finish handing the window over, the call returns `ok:false` with `event_window_incomplete` instead of slots computed from part of it.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `window_start` | string | yes | Earliest acceptable slot start (ISO-8601). |
| `window_end` | string | yes | Latest acceptable slot end (ISO-8601). Must be after `window_start`. |
| `duration_minutes` | integer \| null | no | Desired slot duration. Defaults to the config's default duration when null. |
| `buffer_minutes` | integer \| null | no | Minimum gap around existing events. Defaults to the config's buffer when null. |
| `max_results` | integer \| null | no | Maximum candidate slots, 1 to 20. Defaults to 3 when null. |
| `attendee_emails` | array \| null | no | Additional attendees whose free/busy availability must also be open. |
| `outbound_config_id` | string \| null | no | Explicit calendar config id, or null for the default. |

Read-only.

### calendar_book_event

Creates a calendar event with optional attendees, optional location, and optional description. Enforces attendee-domain rules, a daily booking cap, and idempotency in the dispatcher.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `subject` | string | yes | Event title. |
| `start_at` | string | yes | ISO-8601 start time, with timezone. |
| `end_at` | string | yes | ISO-8601 end time. Must be after `start_at`. |
| `attendees` | array of `{email, name?, type?}` | no | Optional attendee list. May be empty or omitted for guestless phone or metadata-only appointments. `type` may be `required`, `optional`, or `resource`. |
| `time_zone` | string \| null | no | IANA timezone (for example `Europe/Berlin`), or null to use the config default. |
| `body_text` | string \| null | no | Plain-text agenda or description. |
| `location` | string \| null | no | Physical location string. |
| `meeting_mode` | string \| null | no | `default`, `online`, `physical`, or `none`. `online` adds the provider-native online meeting link. |
| `availability` | string \| null | no | `busy` or `free`. Controls whether the event blocks the calendar. |
| `visibility` | string \| null | no | `default`, `public`, `private`, or `confidential`. |
| `reminder_minutes` | integer \| null | no | Popup reminder minutes before start, 0 to 40320. |
| `metadata` | object \| null | no | Provider-neutral private string key/value metadata to stamp on the event for later `metadata_filter` lookup. |
| `outbound_config_id` | string \| null | no | Explicit calendar config id, or null for the default. |
| `dry_run` | boolean \| null | no | If true, log a dry-run booking but skip the provider call. |

Notes:

- Write tool. In addition to the explicit `dry_run` argument, the booking is automatically treated as a dry run when the run itself is a dry run (for example a Workbench debug run) — it records the intent without touching the provider.
- `metadata` maps to Microsoft Graph single-value extended properties and Google Calendar private extended properties. Keys must be short strings using letters, numbers, `_`, `-`, or `.`, and values must be strings.
- For guestless appointments, put the human-readable identity in `subject` and stable lookup fields such as phone number or client id in `metadata`; later `calendar_list_events` calls can find the event with `metadata_filter`.

### calendar_update_event

Updates a calendar event by provider event id. Only send fields that should change; omitted fields are left unchanged. The event must live in the calendar the selected outbound config points at — an id from another calendar of the same mailbox returns `ok:false` with `event_not_found` and nothing is modified.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `provider_event_id` | string | yes | The provider's event id, as returned by `calendar_book_event` or `calendar_list_events`. |
| `subject` | string \| null | no | Updated event title. |
| `start_at` | string \| null | no | Updated ISO-8601 start time, with timezone. |
| `end_at` | string \| null | no | Updated ISO-8601 end time. |
| `attendees` | array of `{email, name?, type?}` \| null | no | Replacement attendee list. Omit to leave attendees unchanged. |
| `time_zone` | string \| null | no | IANA timezone for updated start/end values. |
| `body_text` | string \| null | no | Updated plain-text agenda or description. |
| `location` | string \| null | no | Updated physical location string. |
| `meeting_mode` | string \| null | no | `online` adds the provider-native online meeting link. `none` and `default` leave existing online links unchanged. |
| `availability` | string \| null | no | `busy` or `free`. |
| `visibility` | string \| null | no | `default`, `public`, `private`, or `confidential`. |
| `reminder_minutes` | integer \| null | no | Popup reminder minutes before start, 0 to 40320. |
| `metadata` | object \| null | no | Provider-neutral private string key/value metadata to add or replace on the event. |
| `outbound_config_id` | string \| null | no | Explicit calendar config id, or null for the default. |
| `dry_run` | boolean \| null | no | If true, preview the update but skip the provider call. |

### calendar_cancel_event

Cancels a previously-booked event by its provider event id. Attendees receive the provider's standard cancellation notice. As with updates, the event must live in the calendar the selected outbound config points at; otherwise the call returns `ok:false` with `event_not_found` and cancels nothing.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `provider_event_id` | string | yes | The provider's event id, as returned by `calendar_book_event` or `calendar_list_events`. |
| `outbound_config_id` | string \| null | no | Explicit calendar config id, or null for the default. |

## Email tools

Two tools let an agent send mail and prepare attachments through the tenant's approved outbound mailbox. Filing an inbound attachment into a knowledge base is handled by `save_document` with a `kb_id`, described above. For mailbox setup, caps, allowed domains, and threading, see [email](/docs/channels/email).

### send_email

Sends an email through the tenant's configured outbound mailbox. The mailbox layer enforces daily send caps, allowed-recipient domains, send windows, attachment limits, HTML sanitization, and idempotency. When replying to the message that triggered the run, the platform threads and quotes the original automatically.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `to` | string or array of string | yes | Recipient address(es). |
| `cc` | string, array, or null | no | Carbon-copy recipients. |
| `bcc` | string, array, or null | no | Blind-copy recipients. |
| `subject` | string | yes | Email subject. |
| `body_text` | string | yes | Plain-text body. |
| `body_html` | string \| null | no | Optional HTML body. |
| `in_reply_to` | string \| null | no | Message-ID to thread to. Omit the key entirely to auto-thread to the triggering email; pass an explicit id to thread elsewhere; pass null to suppress threading. |
| `include_quoted_history` | boolean \| null | no | Append the original inbound email as a quoted block. Omit to defer to the trigger's default (normally on). Only applied when replying. |
| `attachments` | array | no | Attachments to include, referencing blobs staged by `stage_email_attachment`. |
| `outbound_config_id` | string \| null | no | Explicit outbound mailbox config id. |
| `conversation_id` | string \| null | no | Associated conversation id. |
| `dry_run` | boolean | no | If true, validate and record without dispatching. |

Notes:

- Dry-run-safe. As with bookings, the send is treated as a dry run when the run is a dry run, even without the explicit argument.
- A grant that does not cover sending returns a typed `insufficient_scope` error; guardrail violations and backend failures return structured `allowed: false` results the agent can surface.
- An assignment can pin the sender with `config_overrides.outbound_config_id`. When that mailbox is paused or removed, or when no mailbox is active at all, the tool stays on the agent and a call returns `email_mailbox_unavailable` with `retryable: false`; it never sends from another mailbox. See [Sending email from agents](/docs/channels/email#sending-email-from-agents).

### stage_email_attachment

Stages a generated file (for example a PDF the agent produced) into temporary storage so a later `send_email` call can attach it. It returns a blob reference the agent passes back in `send_email`'s `attachments`.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `filename` | string | yes | The attachment filename. Sanitized server-side. |
| `mime_type` | string | no | The content type. Defaults to a generic binary type. |
| `content_base64` | string | yes | The file content, base64-encoded. |

Notes:

- The content must be valid base64 and within the platform's generated-attachment staging limit, or staging returns `staged: false` with a reason. The later `send_email` call separately enforces the outbound mailbox's combined per-message attachment limit.
- Dry-run-safe: staging is blocked during a Workbench debug dry-run.

## Cloud Files (enterprise)

Tenant-identity tools for the organization's **shared** Microsoft 365 (OneDrive / SharePoint) or Google Workspace drive, via the tenant's connected service account. Assign them per agent like any other tool. Each operation is seeded once per provider — Microsoft as `files_*`, Google as `drive_files_*` — over a shared implementation, so an agent can be given one or both. (For a *signed-in end user's own* drive, use the per-user `my_files_*` tools in the [Personal Assistant](#personal-assistant-access) bundle instead.)

| Tool (Microsoft / Google) | Action | Use it for |
|---|---|---|
| `files_search` / `drive_files_search` | read | Find files by name or content; returns matches with an open-link. |
| `files_get` / `drive_files_get` | read | Fetch one file's metadata + open-link by id. |
| `files_browse` / `drive_files_browse` | read | Navigate drives, sites, and folders; discover the `drive_id` other tools need. |
| `files_read` / `drive_files_read` | read | Read and return a file's text content by id (summarize, answer questions). |
| `files_write` / `drive_files_write` | **write** | Create or overwrite a file — from text **or** an existing platform `document_id` (e.g. from `create_document` / `revise_document`). |
| `files_import` / `drive_files_import` | read | Import a `.docx` / `.xlsx` / `.pptx` into a platform `UploadedDocument`, returning a `document_id` for `revise_document`. |

Together with the [document authoring tools](#document-authoring-tools) these compose the full round-trip on a shared tenant drive: `files_search` → `files_import` → `revise_document` → `files_write`.

Notes:

- **Availability.** These tools require a connected provider with the matching capability (read or, for `files_write`, write). Until the tenant connects the account, the Tools page lists them under **Needs setup** with a **Connect Microsoft** or **Connect Google** button, and they are skipped at graph-build time.
- **PDF pages.** Connected-drive reads, including `my_files_read`, can return `page_ranges` when the converter verifies where the text comes from. Each entry gives the physical PDF page, counting from 1, and its start and exclusive end within the returned `text`, counting Unicode code points from 0. Use a page reference for text covered by a verified range. When `page_ranges_truncated` is true, the result includes only the first 128 ranges.
- **Shared-drive writes are governed.** `files_write` / `drive_files_write` act on the tenant's shared drive under the service identity (a tenant-wide blast radius), so they are governed **WRITE** actions: an operator can set a **deny** or **require-approval** policy for them in **Action permissions**. `require_approval` is never silent — it pauses for human approval (HITL) or fails closed. The platform default once connected is *allow*; tighten it per tenant if shared-drive writes should be gated.

## Personal Assistant Access

`personal_assistant_access` is different from ordinary built-ins: it is an assignable bundle, not a callable end-user tool. Attach this one tool when an agent should work with the signed-in user's own Microsoft 365 or Google Workspace data. At graph-build time, the platform expands the bundle into provider-neutral `my_*` tools that match the tenant's Assistant Login provider and granted capabilities.

Every expanded tool acts as the signed-in end user through delegated OAuth. It never uses the tenant/shared service account. Anonymous users, missing consent, expired consent, or missing scopes return structured results such as `connection_required` or `insufficient_scope`; the assistant should explain the reconnect or permission step instead of falling back to a shared account.

The bundle itself has no parameters and is not shown to the model as a callable tool. The model receives the generated `my_*` tool schemas plus an automatic **Personal Assistant Guidelines** instruction section with the exact available tools and operating rules for search/read-before-write, confirmation tokens, identity boundaries, contacts resolution, scheduling, file handling, and task updates.

| Field | Value |
|-------|-------|
| Agent-facing bundle name | `personal_assistant_access` |
| Runtime identity | Signed-in end user, delegated OAuth |
| Providers | Microsoft 365 and Google Workspace |
| Operation namespace | Generated `my_*` tools |
| Safety | Writes and destructive actions preview and require confirmation by default; signed-in widget users can turn on Personal Assistant mode for per-conversation fast actions where governance allows |
| Overdrive | Per signed-in user and conversation; never bypasses governance, scopes, auth, audit, or provider permissions |

Possible expansion:

| Family | Generated tools |
|--------|-----------------|
| Mail read | `my_mail_search`, `my_mail_get_message`, `my_mail_get_thread`, `my_mail_list_attachments`, `my_mail_read_attachment` |
| Mail write/send | `my_mail_create_draft`, `my_mail_update_draft`, `my_mail_send_draft`, `my_mail_send`, `my_mail_reply`, `my_mail_forward`, `my_mail_move`, `my_mail_mark`, `my_mail_label` |
| Calendar read | `my_calendar_list_calendars`, `my_calendar_list_events`, `my_calendar_get_event`, `my_calendar_find_free_slots`, `my_calendar_find_mutual_availability` |
| Calendar write/delete | `my_calendar_book_event`, `my_calendar_update_event`, `my_calendar_cancel_event`, `my_calendar_rsvp` |
| Files read | `my_files_search`, `my_files_browse`, `my_files_get`, `my_files_read`, `my_files_import`, `my_files_copy_status` (Microsoft only) |
| Files write/delete | `my_files_create_folder`, `my_files_write`, `my_files_upload`, `my_files_move`, `my_files_copy`, `my_files_rename`, `my_files_delete`, `my_files_restore`, `my_files_share`, `my_files_unshare` |
| Contacts | `my_contacts_search`, `my_contacts_get` |
| Tasks | `my_tasks_list`, `my_tasks_create`, `my_tasks_update`, `my_tasks_complete`, `my_tasks_delete` |

Notes:

- Do not manually attach individual `my_*` tools during normal setup. They are runtime expansion targets for the bundle.
- `my_files_import` bridges the user's cloud drive to the platform authoring tools: it pulls a `.docx` / `.xlsx` / `.pptx` into a platform `UploadedDocument` (returning a `document_id`) so `revise_document` can edit it; `my_files_write(document_id)` then saves the result back. It needs the read-files capability and is offered automatically when a Personal Assistant agent is also assigned the document authoring tools.
- The Tools configuration sheet's API preview shows the full possible expansion. The exact runtime set is filtered by provider support and the user's granted Assistant Login capabilities.
- Personal calendar create/update/list tools support the same provider-neutral calendar metadata fields as tenant calendar tools: `metadata` on `my_calendar_book_event` and `my_calendar_update_event`, and `metadata_filter` on `my_calendar_list_events`.
- Keep Personal Assistant tools separate from tenant tools such as `send_email`, `calendar_*`, and tenant cloud-file tools unless a workflow deliberately needs both identity models.
- See [Personal Assistant](/docs/tutorials/personal-assistant) for setup, prompts, confirmation behavior, overdrive, and rollout guidance.

## spawn_subagents (experimental)

`spawn_subagents` lets a parent or orchestrator agent create temporary worker agents during a run, execute them concurrently, and receive compact results to synthesize itself. It is opt-in and intended only for splitting genuinely independent subtasks where parallelism improves latency or quality. For reusable, predefined specialists, prefer consult edges instead — see [the agent graph](/docs/concepts/agent-graph).

The tool takes a reason and a list of worker specifications:

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `reason` | string | yes | Why parallel sub-agents help with this request. |
| `workers` | array | yes | The temporary workers to create. |
| `synthesis_instructions` | string | no | How the parent should merge the workers' findings. |

Each worker entry requires a `name` and an `objective`, and may also carry a `role`, `system_prompt`, detailed `instructions`, private `context`, task `input` or `data`, `constraints`, `success_criteria`, an optional `tool_slugs` subset, and an `output_mode` of `text`, `json`, or `json_schema` (with an accompanying schema for the structured case).

> [!CAUTION]
> Workers are strictly bounded. They run with a read-only tool set — document search and read, structured-knowledge-base queries, and web search — and cannot write persistent state or contact external systems beyond those tools. Recursive spawning is not permitted: a worker cannot itself spawn sub-agents. Per-call limits clamp the number of workers, concurrency, turns per worker, per-worker timeout, and input/output size.

Notes:

- Experimental and gated by platform configuration. When disabled, the tool returns a status result rather than running. An assignment without `worker_model` inherits the one the tool or the tenant's binding names, else the parent agent's; `worker_model: null` always selects the parent's.
- The worker's reasoning level: **Automatic** stores none and inherits the level the tenant's binding or the tool's default supplies, or, where neither states one, the worker model's nearest level to `low`. See [Dynamic sub-agents](/docs/concepts/agent-graph#dynamic-sub-agents) for the rules.
- The default worker cap is 4 (configurable up to 8 on the binding); recursive spawning and worker state writes are rejected.

## Automate it

A built-in tool reaches an agent through a tool assignment. Find the tool's id in `GET /api/v1/tools` by its slug (for example `search_documents`), then assign it:

| Method and path | What it does |
|---|---|
| `POST /api/v1/agents/{agent_id}/tools` | Assign a tool: `tool_definition_id`, optional `config_overrides` |
| `PATCH /api/v1/agents/{agent_id}/tools/{tool_definition_id}` | Change the assignment's `config_overrides` or `is_active` |
| `POST /api/v1/skills/{skill_id}/knowledge-bases` | Attach a knowledge base to a skill: `knowledge_base_id` |
| `POST /api/v1/agents/{agent_id}/skills` | Give the agent that skill |

### Binding knowledge bases to search_documents

Which knowledge bases `search_documents` searches comes from two sources. The first is the assignment's `config_overrides`; the second is the knowledge bases attached to the agent's active skills. The same rule applies to `list_documents` and `read_document`.

| Key in `config_overrides` | Type | Effect |
|---|---|---|
| `knowledge_base_ids` | array of knowledge base ids | The knowledge bases the tool may search |
| `knowledge_base_scope` | `"selected"` or `"all"` | `"selected"`: exactly the listed ids, and an empty list means none. `"all"` or no value: the listed ids are joined with the skills' knowledge bases |
| `corpora` | array of `kb`, `conversation`, `library` | The corpus pin described under [search_documents](#search_documents). Default: all three |
| `fixed_facets` | object | Filters pinned on every call, see above |
| `entry_lists` | object | `list_documents` only, for its entry mode: `holds_field` and `truncated_field` name `tags` fields that list, per document, the entry lists it holds and the ones its extractor cut short, so the coverage can report them; `location_fields` name the entry fields that say where a document states an entry (place first, then quote), which are always returned and ignored when identical entries are merged; `identity_fields` maps a list to the fields that identify one of its facts across documents that word it differently |

```json
{
  "tool_definition_id": "<id of search_documents>",
  "config_overrides": {
    "knowledge_base_ids": ["<kb id>"],
    "knowledge_base_scope": "selected",
    "corpora": ["kb"]
  }
}
```

If neither the assignment nor a skill names a knowledge base, the tool is not pinned. It then searches every knowledge base the reader is allowed to read. Bind explicitly when an agent must stay inside one corpus. A chat request that names knowledge bases still narrows the search further; it never widens it.

In a solution package the binding travels by name: `agents[].tool_assignments[].config_overrides.knowledge_base_names`, which the import resolves to the installing tenant's ids. A tool a skill assigns is pinned the same way, in `skills[].tool_assignments[].config_overrides.knowledge_base_names`; the knowledge bases a skill reads travel in `skills[].knowledge_base_assignments`.

## Related

- [Give an Agent a Tool](/docs/tutorials/tool-using-agent) — an end-to-end tutorial that assigns a tool to an agent and tests it in the Playground
- [Tools](/docs/concepts/tools) — the tool model, binding overrides, and per-agent assignment
- [Documents](/docs/concepts/documents) — the document lane, metadata facets, and conversion behind the document tools
- [Webhook definitions](/docs/reference/webhook-definition) — defining your own HTTP tools
- [Calendar](/docs/channels/calendar) and [email](/docs/channels/email) — channel setup for the calendar and email tools
- [Governance](/docs/administration/governance) — controlling which actions agents may take
