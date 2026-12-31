# Ordered knowledge bases

> How a KB order profile prepares collections in nine fixed steps, how managed storage and access modes work, and how answering solutions read prepared collections.

An **ordered** knowledge base (or **ordered collection**) is one a source system
maintains. It is not built by hand: the source declares what the collection
should contain, Cavelon fetches and prepares the declared documents
according to an **order profile**, and an answering solution reads the prepared
collection afterwards.

Active ordered collections count against the tenant's knowledge-base quota
(see [Limits and quotas](/docs/reference/limits-and-quotas#knowledge-base-order-limits));
with a raised quota, a tenant can hold hundreds or thousands of them — one per
regulatory case file, per industrial equipment manual set, per audit dossier, or
per customer project — without curating them individually. That shapes the
surfaces below: ordered collections are grouped apart from hand-maintained
corpora, hand uploads and manual document deletion are refused on ordered
collections, and preparation is configured in one
place under **Settings › Memory & documents › KB Order**.

If you are wiring a source system or a configuration tool, start with
[Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system);
the [roundtrip integration contract](/docs/reference/kb-order-roundtrip) covers
the order wire protocol, and the
[KB Management API](/docs/reference/kb-management-api#knowledge-base-orders-a-corpus-a-source-system-keeps-in-step)
documents the profile, order-settings, and preparation-state endpoints. This
page is the product model underneath all three.

## One profile for preparation, separate solutions for use

```text
     SOURCE SYSTEM                              Cavelon
                                                                         ┌────────────────────┐
  manifest ── order (profile or default) ─▶ 9-step preparation pipeline ▶│ ordered collection │
                                            (configured in the profile)  └────────────────────┘
                                                                                   ▲
  caller ──── question + external_refs ──▶ ┌──────────────────────┐                │
                                           │ ANSWERING solution   │────────────────┘
                                           │ (built in Solutions) │
                                           └──────────────────────┘
```

The source system names a **profile slug** (or omits `profile` when the tenant
has a `default_profile` configured). From that profile, the platform derives the
preparation settings (fetch bounds, conversion, redaction, chunking, metadata
extraction, document reading, quote verification, condensing, and
collection-wide indexes), who may access new collections, and which answering
chat solution resolves for requests naming those collections via
`external_refs`. On an ordered chat request, the caller names collections by
`external_refs` rather than choosing an answering harness directly.

Preparation and use are deliberately separated:

- **Preparation** is configured in the KB order profile under
  **Settings › Memory & documents › KB Order**. Steps 1–4 run during order
  ingestion; optional Steps 5–8 run per document (and may still be in progress
  after the order itself publishes its documents); optional Step 9 builds
  collection-wide indexes across the collection. You only configure the steps
  you need — optional steps stay off until enabled.
- **Use** (the answering chat solution) stays in **Solutions** as an ordinary
  single- or multi-agent harness. The profile points to the answering chat
  solution and sets access and retrieval rules (`use.also` is currently empty —
  workflows are not profile-bound answering harnesses).

## The Settings › KB Order page

**Settings › Memory & documents › KB Order** puts everything an administrator
needs in one place:

1. **Source-system connection and tenant defaults** — allowed HTTPS retrieval
   sources, named callback targets with their write-only signing secrets,
   API-key readiness, the tenant's **default profile**, and the tenant's
   **fallback answering chat**.
2. **Tenant sign-in gate and profile list** — the optional tenant-wide
   `chat_external_ref_claim` sign-in gate, and the list of profiles with each
   profile's usability verdict (`Usable` or why orders would refuse it),
   extraction status, and resolved answering solution. From here you create an
   empty profile, copy an existing profile, or open a profile to edit or remove
   it.
3. **Selected profile editor** — edits the selected profile as one document,
   with three tabs:
   - **Steps** — the nine fixed preparation steps as collapsible forms (with
     Step 7 marked **Fixed**, having no form and no JSON), followed by the
     **Use** block (`Answering chat`, `Access`, `Retrieval`, and a reference
     table of the platform tools) and read-only previews of any extra stored
     keys.
   - **JSON** — the entire `profile` object as one editable JSON document (not
     the outer API envelope), synced immediately in both directions with the
     **Steps** forms, with a **Format** action and line-level validation error
     navigation. Any stored key without a dedicated form control stays editable
     here under its step's `other` block and is never silently dropped on save.
   - **Data and tools** — a read-only overview of which store holds each step's
     output (object storage, MongoDB, PostgreSQL, Qdrant) and which built-in
     tools read it.

Above the tabs, **Apply schema to existing corpora** lets you dry-run and push
a changed metadata schema onto collections already created from that profile.

Saving a profile validates the entire document and writes its backing storage
atomically. If another administrator saved the profile first, the page shows a
conflict banner so you can either load their version (keeping your unsaved
draft beside the editor) or explicitly overwrite it.

## The nine fixed preparation steps

Every ordered collection follows nine steps in a fixed order. Steps 1–6, 8, and
9 carry your settings (only steps 1–4 are required; steps 5, 6, 8, and 9 are
optional); step 7 is fixed by the platform.

| Step | Name | What it configures |
|---|---|---|
| 1 | **Fetch** | Per-profile `max_file_mb` and `allowed_types` (narrowing, never widening, the tenant and platform limits shown in the read-only **Limits of the installation** summary beside it). |
| 2 | **Convert** | Document language, conversion engine, OCR mode/engine/languages, code and formula enrichment, table extraction mode (`accurate` / `fast`), table optimizer, Excel workbook export (`tables.export_xlsx`), picture extraction/scale, and optional vision-model picture descriptions. |
| 3 | **Redact personal data** | Mode (`off`, `pseudonymize`, or `anonymize`), whether to redact the document PDF (`document`), text outputs (`outputs`), or also export a redacted Word file (`word_file`), the installation-local `names_model`, and the `unclean` policy (`release` or `hold`). |
| 4 | **Make searchable** | Chunk size (`chunk_tokens`, 128–1024), chunk overlap (`chunk_overlap_tokens`, 0–128), and near-duplicate chunk removal (`remove_near_duplicates`). Short lines that look like a web page's menu or footer are kept in an ordered collection; other knowledge bases drop them. Embedding, reranker, and context-prefix models are set tenant-wide under **Settings › Models & retrieval**. |
| 5 | **Metadata** | Optional per-document structured extraction: `document_type`, simple facet/metadata columns (`metadata.columns`), model, and instruction. Supplied manifest source facts override model guesses where applicable (see below). |
| 6 | **Read** | Optional unsampled traversal of each document's available stored extracted text: model, instruction, `parallelism`, per-document `max_tokens` threshold, entry lists (`reading.lists`), and which lists reading considers (`reading.lists_read`; `null` considers all lists). |
| 7 | **Verify quotes** | **Fixed — nothing to configure.** Whenever Step 6 is on, each proposed quote is checked against its originating text window (which may be a split part) and given a matched place, candidate pages if ambiguous, or an unverified verdict. Cannot be switched off. |
| 8 | **Condense** | Optional per-document summarization (requires Step 6): model and instruction. Targets three forms per document (one sentence, one paragraph, and a structured summary under headings), sentence references and a mechanical cross-read heuristic (missing or rejected sentences can leave a form empty). Optionally add group and collection summaries and a fixed outline. |
| 9 | **Indexes** | Optional collection-wide registers (`indexes`, requires Step 6) merged mechanically from eligible published/current entries across documents, plus optional model-assisted person matching (`merging`: model, instruction, and per-run `max_calls`). |

Two examples from different fields illustrate how the same nine steps adapt
without changing platform code:

- **Regulatory inspection case file (`inspection-file`)**: Step 2 uses OCR for
  scanned correspondence; Step 3 pseudonymizes personal names with a local
  names model so one consistent placeholder register spans the file; Step 5
  extracts document type, filing date, and sender; Step 6 reads the extracted
  text of reports and transcripts into lists such as `parties`,
  `inspection_findings`, and the preset `key_statements` catch-all; Step 8
  condenses each read document; Step 9 builds a `parties` register (keyed on
  normalized name, split on birth date or registration ID) and a date-ordered
  `events` register.
- **Industrial turbine manual set (`turbine-manuals`)**: Step 2 enables formula
  enrichment, accurate tables with Excel export, and vision descriptions for
  wiring diagrams; Step 3 stays `off`; Step 5 extracts component family, manual
  revision, and effective date; Step 6 reads the extracted text of bulletins
  and chapters into lists such as `torque_specs`, `safety_warnings`, and
  `key_statements`; Step 8 condenses each read bulletin; Step 9 builds a
  `components` register (keyed on part number, comparing torque or interval
  fields so conflicting verified specifications surface in `contradictions`).

## Managed storage: hidden and locked

Behind each profile sit a **template knowledge base** and up to four
**preparation harnesses** (for steps 5 Metadata, 6 Read, 8 Condense, and 9
Indexes merging). You do not maintain them separately:

- **Dedicated template knowledge base (`limits.template_storage: "managed"`):**
  An empty prose knowledge base bound only to order profiles is hidden from
  **Knowledge Bases**, search, **Library**, and pickers, and does **not** count
  against the tenant's knowledge-base quota. Direct edits, uploads, text/FAQ
  writes, scrapes, or deletions through the knowledge-base UI or API are
  refused with **HTTP `409 Conflict`** and a message pointing to
  `Settings → KB Order, profile <slug>`.
- **Shared ordinary knowledge base (`limits.template_storage: "shared"`):** If
  a profile points at an existing knowledge base that already holds documents,
  uploads, indexed content, or an order binding, that knowledge base stays
  visible, editable, and counted against the tenant's knowledge-base quota in
  **Knowledge Bases**. Deleting it is still refused while a profile references
  it.
- **Managed preparation harnesses:** Creating or editing a plain single-agent
  preparation step through the profile marks its harness as managed. While
  bound and representable as a single instruction and model, it is hidden from
  **Solutions** and its pickers, and direct edits to its settings, persona,
  graph, triggers, channels, or deletion return **HTTP `409 Conflict`**
  pointing to `Settings → KB Order, profile <slug>`. Active managed step
  harnesses and their agents still count against the tenant's active solution
  and agent quotas.
- **Custom harnesses:** A preparation step whose harness has multiple agents,
  non-standard tools, handoffs, persona enabled, harness-level instructions,
  active guardrails, or explicit `fallback_models` is marked `custom` with its
  `reasons`. It stays visible and editable in **Solutions** and cannot be
  overwritten from the profile step form. (A managed Metadata step automatically
  attaches `read_document` scoped to the ordered collection and remains
  managed.) Returning a marked harness to the single-agent shape transfers
  editing back to the profile immediately.
- **Disabling a step or removing a profile:** Removing a profile is refused
  with `409 profile_in_use` while any ordered collection **or unfinished order**
  (`accepted` or `in_progress`) still references it. Disabling a step or
  removing a profile is refused with `409 profile_step_busy` while a run is in
  progress on a managed harness that is losing its last owning profile. If the
  profile owns a sole dedicated template that another object still depends on,
  the entire profile deletion is refused with `409` (wire `profile_conflict`,
  `reason_code: "profile_template_in_use"`). When removal succeeds, the
  platform deletes an unreferenced sole dedicated template and deletes
  unreferenced managed step harnesses; a managed harness still owned by another
  profile stays managed (`released_to_solutions: false`), while a managed
  harness losing its last owning profile but still referenced by another live
  consumer (such as a conversation, trigger, test suite, or catalog entry) is
  kept and released to **Solutions** (`released_to_solutions: true`).

## Access to ordered collections

Every profile declares who may open **new** collections created from it under
**Use › Access** (`use.access.mode`):

| Mode (`use.access.mode`) | Dashboard label | Who may open new collections |
|---|---|---|
| `source_system` | **Only the user the source system names at sign-in** | Browser chat turns must select the single `external_ref` named by the tenant-wide `chat_external_ref_claim` in a verified end-user JWT. Bound history and file reads can derive the corpus from the claim. Resume and approval also check the original bound conversation. ACL and entitlement checks still apply. When the sign-in gate is on, every profile with a chosen mode must use `source_system`. |
| `groups` | **Named user groups** | Every new collection receives `use.access.groups` (1 to 100 non-reserved group names) as both its visibility ACL and the default ACL stamped on staged documents. Unavailable while the tenant sign-in gate is on. |
| `tenant` | **Everyone in this tenant** | Every user of the tenant with knowledge-base read access may open new collections (empty reader groups). Unavailable while the tenant sign-in gate is on. |

**What holds for existing profiles and existing collections:**

- **Existing profiles created before access modes** (or imported from older
  packages without a stored choice) report `use.access.mode_chosen: false` and
  display an inherited effective mode (`source_system` if the tenant sign-in
  gate is set, otherwise `tenant`). That displayed mode is **not** a rewrite of
  document ACLs: new collections from an unchosen legacy profile keep the
  template's `default_acl_groups` and use its `filing_access` or the
  `default_groups` default. If the collection accepts email attachments and
  has no default groups, it uses `kb_readers`. The page asks you to confirm a mode or
  pick another allowed mode and save. Saving without changing access fields
  preserves the legacy entry; changing `mode` or `groups` requires setting
  `mode_chosen: true`. Once chosen, a mode can be changed but never cleared
  back to unchosen.
- **New profiles created on the page or through `POST /order-profiles`** must
  always choose an access mode (and then report `mode_chosen: true`).
- **Existing collections keep their stored ACL groups** when a profile's access
  mode changes; saving reports how many active collections differ in
  `impact.collections_with_different_access`. Later orders on an existing
  collection stamp that collection's own stored groups onto new or replaced
  documents. Only an **emptied** collection that is refilled later adopts the
  profile's current access mode — and only when the profile resolves and has a
  compatible explicit choice (`mode_chosen: true`).
- **Tenant sign-in gate scope, voice, and administration:** Enabling
  `chat_external_ref_claim` immediately enforces the signed-claim check on
  ordered browser chat turns and the bound history, file/attachment, resume,
  and approval endpoints for existing collections too. On general knowledge-base reads,
  a resolved reader’s groups and signed order selection govern content, downloads,
  entries, search and inventory. Without a file claim, the reader can still read
  ordinary knowledge bases within their existing grants. Current voice entry
  points cannot carry an ordered collection selection. With the gate on,
  HTTP realtime endpoints return `403 chat_corpus_binding_required`. An
  already-upgraded voice WebSocket sends an end-user authentication error
  event and closes with code `1008`.
  Inbound messaging channels and SIP/telephone runs also carry no signed
  collection selection, so pin their `search_documents` tool to explicit
  reference knowledge bases rather than leaving it unpinned. Knowledge-base
  administration and order administration endpoints use their own RBAC and
  API-key permissions, not the end-user sign-in claim.

## Lists, indexes, registers, and the catch-all preset

Structured knowledge extracted from ordered collections has three layers:

1. **Simple metadata columns (`metadata.columns`):** Per-document scalar or tag
   facts (such as `document_type`, `issue_date`, `system_code`, or `author`)
   filled in Step 5 (**Metadata**) and indexed as Qdrant payload facets where
   declared `categorical`, `tags`, or `numeric`.
2. **Entry lists (`reading.lists`):** Repeating structured facts inside a
   document (`json` columns whose `items` describe object entries, such as
   `torque_specs`, `safety_warnings`, `parties`, or `deadlines`). The profile
   document's `reading.lists` edits the lists on the profile's **first**
   document type. Each list has one configured source, shown in
   `limits.list_sources` in the profile document:
   - **`reading`** — Step 6 (**Read**) produces the list and Step 5
     (**Metadata**) leaves it out. Reading entries are stored in the reading
     tables and are available through `collection_overview` and `lookup_index`.
     `reading.lists_read` selects the lists to consider (`null` considers all
     lists). The reader requires compatible object entry definitions.
   - **`record`** — Step 5 produces the list when it has a record-backed
     definition and reading is off, leaves it out, or cannot use the definition.
   - **`none`** — A list marked `reading_only: true` in every document type
     that declares it has no producer when reading is off or excludes it.
     Incompatible reading-only definitions stay assigned to reading and report
     a warning in the profile document.
3. **Registers (`indexes`):** Collection-wide views built in Step 9
   (**Indexes**) by mechanically merging eligible published, current reading
   entries from one or more entry lists across the collection. Entries whose
   normalized `key` and `split` fields match form one row; rows sharing a `key`
   with differing `split` values (for example the same name with two different
   identifiers or dates) stay separate and are flagged as a cross-row conflict.
   Differing verified values on `compare` fields mark a row `contested` — note
   that textually different values can still count as agreeing under the
   date/token containment matching rules. Amounts are not suited as `key`,
   `split` or `compare` fields: signs are ignored, and decimals are compared as
   separate numbers, so `+50` and `-50` count as the same value. In the field
   that orders a register by date, ask for ISO dates (`YYYY-MM-DD`). German
   spellings such as `12.05.2026` are also understood. Any other spelling, such
   as an English `March 2026`, is sorted as text after the dates. When Step 9 `merging` is configured,
   an optional model-assisted person-matching pass can run after the mechanical
   merge and record derived match verdicts (`same` / `different` / `unclear`).
   Each source names a list that Step 6 reads; saving or previewing a profile
   with any other name is refused.
   A register never copies quotes into its own store: each row points back to
   its underlying reading entries.

### The catch-all preset on every new profile

Every new empty profile created through **Settings › KB Order** or
`POST /api/v1/knowledge-bases/order-profiles` starts with one neutral catch-all
entry list preset:

- **Name / label:** `key_statements` (**Key statements**)
- **Settings:** `catch_all: true`, `reading_only: true`,
  `max_entries_per_call: 10`, `passage_key: ["speaker"]`
- **Fields:** `topic` (short subject), `speaker` (who makes the statement, or
  `null` when the document itself states it), and `statement` (described as one
  neutral sentence up to 200 characters as an instruction to the model — the
  field has no schema-enforced `maxLength`; the entry's quote carries the exact
  text)
- **Rule:** stored in the list's `filter_description` so it stays editable in
  one place and survives renaming the list. During Step 6 (**Read**), any list
  marked `catch_all: true` is ordered **last**, instructing the reader to record
  only factual claims or positions that no other list of the profile already
  captures (no summaries, tables of contents, headings, or boilerplate).

At most **one** entry list per profile may carry `catch_all: true` (and if
multiple document types declare that list name, they must agree on the marker).
Copying an existing profile copies its lists exactly as stored, including
whether a catch-all list is present.

### Two registers the platform always keeps

Whenever Step 6 (**Read**) is enabled, the platform provides two built-in
registers alongside any registers declared in `indexes`:

- **`index`** — computed live from the collection's documents at lookup time
  (requires no stored Step 9 register build). Lists documents in collection
  order (by ordinal/reference number) with available page counts, reading
  state, and — when Step 8 (**Condense**) has produced one — the document's
  `derived_summary` (marked `partial` if reading had gaps, and always flagged
  as derived and never a source; summary availability varies independently of
  whether reading completed).
- **`contradictions`** — reads from the stored Step 9 register build and
  returns rows whose stored contested flags mark conflicting verified `compare`
  values or conflicting `split` values on a shared `key`. Because it reads the
  stored build, it requires a register build and can lag behind newer readings
  until rebuilt (surfaced in the coverage/staleness warning).

When a profile declares **no** `indexes` and has no previous stored build, the
Step 9 register worker skips building: `index` and plain entry-list lookups
(`lookup_index(entry_list="key_statements", …)`) still work, while
`collection_overview` reports `built: false` and `complete: false` even after
all document readings finish, and `contradictions` has no stored build to read.

## Quote verification and evidence rules

Step 7 (**Verify quotes**) runs automatically on every entry produced by Step 6
(**Read**) and cannot be turned off:

1. Each proposed quote is trimmed to at most 300 characters before lookup (at a
   word boundary when a space exists, or hard-cut if there is no space) and
   searched in its originating text window (which may be a split half/part)
   independently of the extracted field values. Only the trimmed wording is
   checked. If a very long string without spaces follows the first word, that
   one word can be enough for a verified quote. Lookup first tries verbatim
   matching (ignoring line breaks and spacing, without splitting a number, with
   a case-folded equality check running before the tolerant matcher) and then a
   tolerant passage match that allows minor inflection or OCR slips only in
   uncapitalized words while requiring every capitalized word and number
   verbatim in the same order.
2. For a located document-text match, the platform stores the matched wording
   (whose length can differ from the proposed quote's cap), its character
   offsets, and the PDF page or range when mapped. When matching copies are
   found on different pages, the entry stays verified and records
   `ambiguous: true` and the known `candidate_pages`. Its single location and
   offsets are cleared. `unmapped_candidate` records a matching location with
   no page number. Repetitions confined to the same page can keep the original
   location. The matcher also checks adjacent page pieces for a copy crossing their
   boundary. A further copy spanning three or more page pieces can still be missed.
   When a section is read again in halves because a list was full, a passage that
   stands in both halves on different pages can be listed once more than it
   occurs: once for each page and once as ambiguous. Count such passages in the
   document, not in the list.
3. When not found, the platform attempts **one** retry call per section for
   missed nonblank quotes from the ordinary section result when the reading
   budget permits. Blank quotes (`kein_zitat`) and entries carried over from a
   coarser split are not retried.
4. Any entry whose quote is still not found is **kept and visibly marked as
   unverified** (`verified: false`, no stored quote text; the model's unverified
   wording may remain in the recorded reading run row and in check metadata,
   and is never returned to agents as a quote).

An image description is generated during conversion. The reader recognizes
Markdown image alt text and description blocks marked as generated in the
stored page map. If a match lies wholly in or partly across a recognized
description and the matcher finds no document-text copy, the entry keeps the
matched wording and any known place, but the quote is unverified. The stored
verdict is `bildbeschreibung` or `teilweise_bildbeschreibung`. If a
document-text copy is found, the quote uses document-text evidence locations
and records detected image occurrences separately.

Without the stored map the reader can still recognize image alt text, but
cannot distinguish a generated description block from an ordinary quotation
block. A successful section read without the map records that image provenance
was unchecked. The [preparation resource](/docs/reference/kb-management-api#preparation-state-by-external-reference)
flags affected documents and counts them across the accepted target manifest.

What verified and unverified entries mean in practice:

- **What a verified quote establishes.** The passage matched text in the
  originating window. Inspect the cited passage to confirm the intended
  occurrence and whether it supports the extracted fields.
- **How entries appear in `lookup_index`.** A missed quote is labelled
  `(unverified)` and carries no quote text. A recognized image match can show
  its wording with an image-description label. A row with no verified entries
  has state `unverified`. Unverified entries, including image-description
  matches, cannot make a row `contested`. See the [tool reference](/docs/reference/builtin-tools#collection_overview-and-lookup_index)
  for ambiguous places and quote fields.
- **Answer grounding.** Recognized image-description quotes are excluded from
  verified reading counts, register evidence, matching evidence, and the
  verified quote inputs and references of document condensing. They cannot earn
  opening-equivalent `register_evidence` credit. The answer-grounding post-check
  also excludes their quote text in both modes:
  - With `register_evidence` **off**, the supporting-text view strips derived
    summary/filter metadata but keeps ordinary returned entry field values —
    including fields of unverified entries — so the post-check can still see
    them as supporting text.
  - With `register_evidence` **on**, the supporting-text view passes document-text
    quotes and their places and links. Separate eligibility logic checks quote
    currentness and excludes documents marked contested in that result before
    giving opening-equivalent grade credit.
- **Step 8 (Condense) cross-read:** Condensing checks selected details, such
  as numbers and dates, against the referenced entries' fields and verified
  quotes. Fields also count when their quote is unverified. For the name
  check on multi-word or quoted capitalized phrases, words elsewhere in the
  document can also count. The check does **not** verify every name, proposition,
  or relationship between facts. Flagged sentences get one repair attempt,
  which may fail; unrepairable sentences are dropped, so one or more of the
  three summary forms can end up empty. When every sentence was dropped, the
  document counts as incomplete at this step and has a finding for its missing
  summary.

## Summaries in levels

In **Settings → KB Order**, enable Step 8 (**Condense**) and choose **Write
summaries in levels (groups and whole collection)**. The level setting is
off by default. With it on, the tools can show reading-section summaries,
document summaries, summaries of groups of documents and one summary for
the collection. Document, group and collection summaries can each have a
single sentence, a paragraph and a structured form under headings.

A profile can enable group and whole-file summaries. Assistants with the
register tools use the overview to find the relevant group, document and
page, then cite the original passage. Assistants without those tools cannot
access the upper summaries. In one measurement on a file of 155 documents,
preparing the upper levels added about three quarters of the reading time and
one third of the reading tokens.

**Group documents by** can use `document_type` or one eligible scalar column
from Step 5. Values are matched without regard to case or repeated spaces,
and documents without a usable value go in a separate group. With no
field selected, groups follow the document index order. A large group for
one field value remains one logical group and can be processed in stages.

**Use a fixed outline for structured summaries** lets you set the order of
headings. For example, a maintenance bulletin can use *Operating limits*
and *Inspection schedule*, while a grant award can use *Funding period*
and *Reporting obligations*. The document uses the outline for its type
if configured, then the default document outline. Collection and group
summaries share a separate heading list. Where a list is unset the model
chooses headings. A configured heading can be absent if no sentence survives
under it. These outlines also work for document condensing with levels off.
The [profile API](/docs/reference/kb-management-api#configure-condensing-and-outlines)
describes the fields.

Use [the register tools](/docs/reference/builtin-tools#choosing-a-summary-depth)
to start at collection or group level, then select a document or its
reading sections. A collection sentence can point to groups or directly to
documents. Group references can name documents and their reading entries.
Document sentence references point to reading entries, with section and
page labels where available. A repeated quote can give several candidate
pages. The section view exposes the stored section summary and any
available page range. It has no per-sentence entry references. Cite the
passage of the document itself. A summary is a signpost and yields no source
credit.

The upper-level cross-read independently checks the claims in each
sentence against existing verified document-text quotes. The checker
returns verbatim spans of the sentence, and the platform checks that the
spans account for its wording, allowing uncovered whitespace and
punctuation. Any uncovered wording or unsupported claim prevents the
sentence from being verified. Each name, date or quantity checked in a
claim must appear in one of that claim's own quotes. The checker may
attach existing entries or document pointers, or split the sentence and
account for each part separately. In the same reply, the checker returns
one `sentence_verdicts` row per checked sentence or split part. A sentence
becomes covered only if the checker confirms that it follows as written
from the quotes assigned to its claim spans together.

The optional upper-level reference field `coverage` reports `covered`,
`partly_covered` or `uncovered`. A covered sentence can be followed to
its entry quotes for citation. Partly covered and uncovered sentences
remain signposts at every stage, including when a claim can only point
to a document summary or when the checker response is unusable. Failed
checks retain the sentence and record a gap. A sentence the checker leaves
out of its reply, or whose missing verdict alone would decide the result,
counts as not checked: it is recorded and checked again like a failed
check. Older references without a
coverage verdict are served with `verified: false`. Document summaries
use the document cross-read described above, and reading-section
summaries are stored from the reading calls.

A check has a fixed budget for candidate quotes. When the check cannot
include all eligible quotes, the `evidence_candidate_limit` gap identifies
the sentences that remain unverified. Their coverage verdicts still
describe the evidence the checker saw.

Group and collection summaries use published documents and may be partial,
missing or behind the current readings. An answer without any text, or one
cut off at the model's output limit, counts as a failed summary and is
retried. The same holds for the summary of a single document. When a source
corrects a number, title or document type, the group summaries over that
document and the collection summary read as outdated until they are written
again. In the tool output, check gaps,
freshness and coverage. Documents in scope, documents used as input and
documents named by the surviving sentences are different counts. A
completed order or a current profile comparison does not imply complete
summary coverage. Staging and processing budgets can leave gaps. A size
rewrite must retain every document and entry reference of the checked
form. Each accepted rewrite adds a `size_rewrite` note to the summary gaps
with the form and its sentence and character counts before and after the rewrite.
If the rewrite fails, the leading checked sentences that fit are
kept and the size gap counts the rest. An interrupted collection reduction
can repeat its intermediate work on a later run while reusing completed groups.
The summary of a very large document is also written in parts. If one part still
fails after its retries, the next run writes that document's summary again from
the start, without reading the document again.
When a group summary fails after its documents were read again, its earlier text
stays visible and marked. The collection summary then uses the current document
summaries of that group instead.
See [order limits](/docs/reference/limits-and-quotas#knowledge-base-order-limits).

When re-redaction changes the stored text, the old document reading and
section summaries are dropped. Related group and collection summary rows,
including checkpoints, are removed and text in associated upper-level
run records is cleared. Physical deletion removes the document's reading
records and invalidates related upper-level summaries. A document retired
with deleted status also invalidates related upper-level summaries, while
its own reading may remain stored until physical deletion. This cleanup
covers preparation records. The order's privacy and retention rules still
apply to the underlying data and to separate conversation records.

## Neutral tool names and second names

Answering solutions read a collection's reading state, registers, and entry
lists through two built-in read-only tools:

- **`collection_overview`** — reports document and page counts, how many
  documents are read completely vs incompletely/failed/in progress, which
  documents are incomplete, the declared and built-in registers, the entry
  lists, and person-matching status.
- **`lookup_index`** — pages through rows of a declared register, `index`, or
  `contradictions`, lists plain entries of an entry list, or searches across
  all lists at once with `match`, `where`, and `document` filters.

By default, both tools speak neutrally of a "collection" and its "documents".
A tool binding in **Solutions** can set `collection_label`, `document_label`,
and optional plurals (`collection_label_plural`, `document_label_plural`) so
the model sees domain terminology such as `manual` / `chapter` or `case file` /
`exhibit`.

Their earlier second names — **`akt_overview`** and **`lookup_akt_register`** —
continue to work as aliases for the exact same tools. Existing solutions and
packages that bind those second names without custom labels keep their exact
prior wording and result keys (`akt`, `akten`, `aktenstuecke`,
`ordnungsnummer`). See
[Built-in Tools Reference → collection_overview and lookup_index](/docs/reference/builtin-tools#collection_overview-and-lookup_index).

## Why preparation and answering harnesses run the entry agent directly

Neither the preparation steps nor ordered-corpus answering executes an
orchestration pipeline graph. Each call builds the harness and invokes its
**entry agent** directly:

| Role | Invoked when | Reads | Returns |
|---|---|---|---|
| Metadata (Step 5) | per document with stored text (or on schema propagation) | fits in one window (`min(12,000, ceiling / 2)` tokens), or sections capped at `METADATA_REEXTRACT_MAX_SECTIONS_PER_DOCUMENT` (default 256, enlarging sections and sampling only oversized sections; splitting in halves up to twice if cut off or if a list hits its per-call cap) | structured JSON — the document's metadata facets and lists assigned to `record` |
| Read (Step 6) | per document with stored text (a document indexed without its stored text is reported as not read, `no_stored_text`, and read once the text is back) | unsampled traversal of available stored text (~16,000-character sections), with preceding context and automatic half-splitting when cut off or full, subject to per-document `max_tokens` (checked before each call) and tenant ingestion budgets | section summaries and structured entries with proposed quotes (verified in Step 7); sections can fail or stay unread, and a read ends `failed` if no section produced usable output |
| Condense (Step 8) | per read document | section summaries and entries, grouped targeting 12 parts / ~120,000 characters (at most 5 stages; an oversized part still enters a group and the final call can exceed 120,000 characters) | up to three summary forms per document (sentence, paragraph, structured), passed through the cross-read heuristic |
| Merging (Step 9, optional) | after readings settle, up to `max_calls` pairs per run (later runs can decide remaining pairs) | candidate pairs of register rows with matching names | derived match verdicts (`same` / `different` / `unclear`), never citable |
| Answering (Use) | once per question | the ordered collections the request names, plus non-ordered reference corpora within the agent's corpus ceiling and order `references` narrowing | prose for the reader with document citations |

Orchestration nodes (trigger start, document save, output nodes) do not run on
these paths. **Graph Check** flags unreachable pipeline nodes on claimed
solutions. Handoffs, consults, sub-agents, tools, and guardrails remain
available inside a custom harness or answering solution.

> [!WARNING]
> On a custom Metadata extraction harness, every agent that can *finish* a run
> needs the same output schema. A run returns the shape of the agent that ended
> it, not the one that started it, so differing schemas behind a handoff make
> extracted metadata depend on which branch ran. Graph Check flags this.

## What the extractor decides, and what the source system overrides

For Step 5 (**Metadata**), the model extracts content fields (such as title,
category, entities, dates, and short description). Where the order manifest
supplies the **source system's own facts** and the value is applicable, those
source facts are stamped **after** extraction and overwrite the model's value:

```text
ordnungsnummer · ordner · dokumentart · seiten · aktenzeichen
```

Any schema column declaring `source_field` mapped to one of those five names
receives the source value under its own column name when supplied. When a
manifest omits `folder` (`ordner`), `document_type` (`dokumentart`) or
`pages` (`seiten`), the extracted value is preserved. Each item must supply
`ordnungsnummer`. If any item in the manifest has a prefixed designation
such as `ON 5`, items without one are treated as positions and do not
overwrite an extracted ordinal. In manifests without prefixed designations,
bare ordinals count as source facts.

The profile setting `fetch.prefix_plain_numbers` (Step 1, **Prefix plain document
numbers**) decides how such a bare number is shown. On puts the text `ON` in
front, so `5` reads `ON 5` in file names, indexes and summaries. Off shows it as
delivered. A new profile starts with it off, a copy takes the value of its
source, and a profile saved before the setting existed keeps the prefix. Numbers
in a manifest that writes its own designations are always shown as written.

After a change, an existing collection shows the new form in its indexes at once
and in its summaries when they are next rewritten. The change alone does not
start that rewrite; when one runs, it rewrites the group and collection summaries.
Documents fetched afterwards get the new form in their file name; existing file
names stay.

The facts belong to the file version the manifest names. If a replacement fails
and the previous version keeps answering, that version also keeps the facts of
the order that brought it.

## The corpus rules for answering solutions

Three rules govern what built-in corpus tools on an answering agent can reach
on a request carrying an ordered collection scope (`external_refs`):

**1. An agent's corpus selection is a ceiling, not a starting set.** Ticking a
reference knowledge base on an agent restricts the agent to that selection.
Anything outside the selection becomes unreachable — including ordered
collections named by the request.

**2. Ordered corpora are one entry, not a list.** Because ordered collections
are created dynamically per order, the knowledge-base picker offers a single
entry — **Ordered corpora** — standing for *whatever collections this request
names*. Ticking **Ordered corpora** plus a reference knowledge base (such as a
parts catalog or regulatory glossary) gives the agent both.

**3. Reference corpora need no declaration on the order.** For built-in corpus
tools on an ordered request, what a question may reach is:

```text
the ordered collections this request names  ∪  every knowledge base no order maintains
```

A reference knowledge base is reachable because it is not order-maintained
(unless the order narrows it via `references`). Any ordered collection that the
request did **not** name is outside that ceiling for built-in corpus tools.
(Custom tools or unrestricted runs outside an ordered request scope are not
governed by this ceiling.)

> [!NOTE]
> An agent that pins no knowledge bases at all reaches everything the reader
> may see. On an answering solution used with orders, Graph Check warns when
> corpus tools are unpinned so you do not inadvertently expose unrelated
> corpora.

## What the platform does not do or guarantee

- **New orders pin their preparation settings.** Saving a profile applies to new collections. Existing pinned collections keep their settings and managed preparation steps until an administrator confirms **Prepare again**. An order that adds or replaces documents on an existing reference uses the collection's pin. Collections created before pinning retain their previous behaviour, including live reading settings and the **Apply schema to existing corpora** action. Answering-solution selection continues to use the current profile.
- **Document reading is not a completeness guarantee.** Step 6 traverses
  available stored extracted text without sampling, but documents without
  stored text are skipped, order publication can finish before reading,
  condensing, and register builds settle, individual sections can fail or
  remain unattempted, and a list can be incomplete even inside a section marked
  read. A completed reading pass attests only to the planned stored text and
  its recorded gaps — never that conversion or OCR captured every page or that
  the model extracted every fact.
- **Quotes, unverified entries, and grounding have narrow guarantees.** A
  verified quote establishes a text match in the originating window. Check
  the passage itself for support for the claim. An image-description match is
  labelled and excluded from verified evidence. With `register_evidence` off,
  ordinary field values from unverified entries still reach the answer-grounding
  post-check.
- **Summaries, registers, and person-matching joins are signposts, never
  sources.** Cite the underlying document and include the page when the
  stored page map identifies it. The
  Step 8 cross-read is a heuristic over selected details, not a proof of every
  statement; a model's person-matching join is marked derived and never proves
  identity.
- **Caps refuse, stop, or truncate visibly, and threshold checks can overshoot.**
  Order size, declared page count, file size, JSON metadata bytes, reading
  token thresholds (checked *before* each call, so in-flight calls and the
  crossing call can exceed `reading.max_tokens`), and register page/turn
  budgets each have explicit bounds; see
  [Knowledge-base order limits](/docs/reference/limits-and-quotas#knowledge-base-order-limits).
- **Ordered-collection membership is manifest-owned.** Hand uploads and
  individual or bulk document deletion return `409`. Authorized administrators
  can still change KB settings or ACLs, edit internal document notes, use
  reprocessing or active-state controls where eligible, and withdraw the entire
  KB via `DELETE /api/v1/knowledge-bases/{kb_id}`. Dedicated templates refuse
  direct edits and deletion with `409`.

## What you see in the dashboard

| Surface | What it shows |
|---|---|
| Knowledge Bases | Ordered collections in a folded **Ordered Corpora** group with a count, kept out of ordinary browsing lists. Dedicated empty profile templates are hidden and free of quota; shared templates remain visible and counted. |
| Knowledge base uploads & edits | Hand uploads and individual or bulk document deletion return `409` on ordered collections. Direct edits and deletion of dedicated profile templates return `409` and point to **Settings › KB Order**. |
| Solutions | Answering solutions and any custom/unmanaged harnesses badged with the profile that claims them. Managed preparation step harnesses are hidden and locked against direct edits (`409`). |
| Agent canvas | Claimed answering/custom entry agents badged; Graph Check warnings for unreachable pipeline nodes, empty corpus bindings, and unpinned tools. |
| Settings › KB Order | Source-system connection and defaults, tenant sign-in gate, profile list with usability verdict, and the selected profile editor (**Steps**, **JSON**, and **Data and tools** tabs) plus **Apply schema to existing corpora**. |
| Knowledge Bases › KB Orders | Every order of the tenant with state, progress, manifest items, fetch attempts, callback deliveries, and stored manifest. |
| Playground | On a claimed answering solution, a **Court files** row above the chat accepts up to 5 ordered collection references, warns when empty, names the answering solution if different, and shows refusals for unaddressable references. To test bound chat under the sign-in gate, use a host chat with a verified end-user JWT. |
| Test suites | Names ordered collections in suite settings; a run naming none stops at preflight with `ordered_corpus_unaddressed`. |

## Maintaining an ordered setup

- **Read the profile usability verdict.** Each profile row in
  **Settings › KB Order** (and `GET /api/v1/knowledge-bases/order-profiles`)
  reports whether orders can use the profile, whether metadata extraction will
  run (or its skip reason), and which answering solution currently resolves
  (`profile`, `tenant_default`, or `tenant_harness`). Order reports expose that
  live resolution in `profile.answer_harness_source`; callback payloads keep
  the value recorded when the callback event was created.
- **Propagate metadata schema changes explicitly.** Use **Apply schema to
  existing corpora** (or `POST /order-profiles/{slug}/propagate-schema`) to
  preview and copy a changed metadata schema onto legacy, unpinned collections of that
  profile (note that completing metadata re-extraction queues a reading sweep,
  which can re-read documents if the reading fingerprint changed).
- **Retiring items vs withdrawing a whole collection.** Removing documents from
  an ordered collection through the source system uses a new order manifest
  (omitting those items, or sending an empty manifest to empty the collection).
  Withdrawing the entire knowledge base administratively uses
  `DELETE /api/v1/knowledge-bases/{kb_id}`: by default
  (`delete_conversations=false`) it preserves conversations and returns `409`
  if any conversation still references the KB; cascading deletion of those
  conversations requires `?delete_conversations=true` together with
  `conversations.delete` permission, and asynchronous cleanup can return
  `202 Accepted`. See
  [Delete a knowledge base](/docs/reference/kb-management-api#delete-a-knowledge-base).

## Related

- [Knowledge base management API](/docs/reference/kb-management-api#knowledge-base-orders-a-corpus-a-source-system-keeps-in-step) — profile document API, published schema, dry runs, `Idempotency-Key`, order settings, preparation state, and `reason_code` errors
- [KB-order roundtrip integration contract](/docs/reference/kb-order-roundtrip) — order manifests, fingerprints, reports, callbacks, and privacy register
- [Limits and quotas](/docs/reference/limits-and-quotas#knowledge-base-order-limits) — every enforced limit and cap for KB orders
- [Built-in tools reference](/docs/reference/builtin-tools#collection_overview-and-lookup_index) — `collection_overview`, `lookup_index`, and their second names
- [Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system) — end-to-end walkthrough
- [Ordered corpus integration examples](/docs/tutorials/ordered-corpus-integration-examples) — source jobs, signed identity, host-backend, and widget code

## Prepare a collection again

In **Admin › Settings › KB Order**, select the profile, then choose **Preview preparation** for a collection or **Preview all stale collections**. You need the same permission as for editing the profile. Saving a profile alone leaves existing preparations in place.

The preview shows the first step, the steps that follow, the document count, and how many documents have a recorded page count. Time and tokens come from the collection's previous preparation where measurements exist. Call durations can overlap. They measure processing effort and do not predict when the collection will finish. Missing measurements appear as **not recorded**.

Choose **Confirm preparation** to start. Existing conversations keep their collection. The platform uses the stored originals or, for later steps, its stored text and entries. Until preparation finishes, indexes and summaries can be incomplete. The page and preparation report show progress, and answers that use the collection carry a notice in the answer language when a translation is available. If the status check fails, the answer can still be shown while the failure is recorded in diagnostics. A stopped preparation keeps the notice. Choose **Preview resume** after correcting the cause. When the saved preparation shows that only the reading pointer step is still unfinished in a stopped run, the private report shows its counts and an enabled document search identifies the incomplete pointer index. Answers over the originals keep their usual presentation.

Metadata extraction stops admitting new calls after 45 minutes. Calls already admitted can finish. When the run has made progress or is waiting for capacity, the preparation continues automatically from saved work.

When the tenant's monthly ingestion token budget stops reading or condensing, **Collections and findings** names the budget in the affected reading and summary findings. The collection card names it beside documents that could not be read completely. The order status can report a `preparation_hold` while the collection is already available in chat. Raising the budget, or its monthly reset, starts nothing by itself, and the findings stay until the stopped work is done. Choose **Prepare collection again** to resume it. Later processing of the same collection, such as a new delivery, can also take up stopped work while budget is available.

If the platform cannot check a collection's findings, **Collections and findings** keeps the last known list and says since when it could not be checked. Answers that use the collection's tools say that completeness is uncertain. The check repeats by itself, and the note disappears after the next successful one.

In **Collections and findings**, choose **Prepare collection again** on one or more findings to request preparation. The same permission and input checks apply. The audit log records the accepted action. Findings stay open until the underlying gaps are resolved. Reconciliation waits while preparation runs or while a profile preparation is stopped. After a preparation that continued by itself and then stopped for another reason, it goes on.

With the current preparation profile, select findings for failed reading sections, list windows left open by a timeout, or reading and summaries that stopped at the monthly ingestion token budget. A repair keeps confirmed entries and resumes the selected work. A group or collection summary uses its current inputs. A separate list gap from an ordinary failure, or one whose historical coverage cannot be confirmed, stays visible after the known timeout windows finish.

When a changed profile starts a new preparation, the run starts at the earliest affected preparation step and can include eligible documents beyond the selected findings. **Preview resume** and confirmation continue the remaining work saved in a stopped preparation. **Prepare collection again** can also resume a stopped profile preparation. On a stopped reading repair, it plans the selected eligible gaps against the saved preparation pin. See [Preview preparation and review findings](/docs/reference/kb-management-api#preview-preparation-and-review-findings).

A batch prepares one collection at a time. A stopped or refused collection leaves the others free to proceed. **Cancel queued collections** affects only those still waiting. If the profile changes after confirmation, queued collections keep their previous preparation and show a refusal. Preview them again to see what the newer profile would require.

An open source order or ongoing document work prevents a new preparation. A source order arriving later takes priority: the preparation stops and continues by itself once the order has ended, whatever the result. It then works against the collection as the order left it, keeps the documents and steps that are still current, and uses the same token budget as before. Another order in between makes it wait again. If it cannot start because documents are still being processed, it tries again for up to the no-progress window of an order. After that, or when the cause does not end by itself, for example a missing original or a document held for review, it stays stopped and names the reason. Source order history and callbacks continue as usual. If reconversion needs a missing original, the preview lists the first 25 affected documents and lets you page through the rest. Changing the privacy mode requires switching through a new collection. An anonymizing target also requires a new collection when mappings to original names would otherwise remain.

While a preparation runs or is stopped, source-order polling, status requests and the order list and detail keep the last reported preparation outcome of completed orders. A document withdrawal or deletion makes those reports live. A redaction releases the saved outcome once it verifies the document version, before it writes the change. The reports stay live if that write later fails. A redaction declined because the document version changed leaves the saved outcome in place. After completion the reports describe the new preparation. Permissions, the privacy register and the explicit preparation view remain live throughout.


### Research guidance in the answering solution

Open **Solutions → Agents → Prompt** on the answering agent. Assigning its first collection overview or index lookup enables the standard guide. Existing assignments and imported packages without guide settings keep their previous prompt. The guide uses the configured tool names and the menu for the opened, readable collection. A collection whose reading is switched off gets no menu, and the guide sends nobody to a lookup there. Where no collection is read, the guide names no overview card either. Add local instructions below the standard guide or supply a replacement. The preview can use any profile that names the solution.

If the access check times out or fails, the guide omits the affected menu and asks the assistant to say that the answer may be incomplete, even with solution additions. A completed denial omits the menu silently, and a replacement guide skips the check because it has no platform menu.

The overview card shows known pages, documents, groups, available summary levels and search signposts, and incomplete readings. A small collection has at most 300 known pages by default. A medium collection has at most 2,000. The remaining collections are large. Set both limits in the solution. A small collection permits reading relevant documents in full. For a medium one, narrow the selection before opening documents. For a large one, follow the group, document and page references and state the coverage. Only original passages can support citations.

A marked catch-all list holds entries outside the more specific lists. An index lookup with several document references returns the known documents and lists unrecognized references in `unknown_documents`. If none resolve, the tool returns an error. Copy the short page cursor within the run to continue the same filters. An overview cursor continues its own collection only. An unreadable cursor calls for starting over. A changed reading or register build calls for repeating the lookup against the new data.

Under **Tools**, set the collection and document labels once for the agent. Saving or clearing them also updates its direct prepared-tool assignments. Older packages can supply both words on a binding. The overview binding has priority over the lookup binding, and each plural belongs to its singular. Level 11 packages carry agent-wide words in the agent’s `research_guide` object. A level 10 export warns about omitting those settings and retains labels on direct assignments.

Individual prepared-tool assignments accept a local tool name and an addition to their standard description or a replacement. Additions retain later improvements to the standard description. Solution packages carry this wording in the assignment’s `config_overrides`. A hosted web search receives its addition in the agent’s web search guidelines.

Re-importing a package without guide settings preserves any guide already configured on the destination agent. An explicit disabled guide switches it off. If at least half the documents have unknown page counts, the card reports unknown size unless known pages already exceed the large threshold. Use the large-collection route for unknown size.

The profile collections read route takes an optional `card_for` external reference. An empty reference selects the initial collection. The card uses the same stored readings and levels as the overview and is returned only for a wholly readable collection. The search signposts field reports the reading profile’s search pointer switch. The guide describes pointer results when a bound search of the collection can return them. The profile preview also follows the tenant fallback and default chat. Solution-specific additions take precedence where more specific. Summaries and signposts are never cited.
