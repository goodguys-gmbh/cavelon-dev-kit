# KB order profiles

A KB order tells Cavelon which document revisions belong to a collection
identified by the source system's `external_ref`. Use a profile for each kind
of collection, such as product manuals or contract sets. In the Admin, open
**Settings › Memory & documents › KB Order**. The profile editor has **Steps**,
**JSON**, and **Data and tools** tabs.

| Step | What to set |
|---|---|
| 1. Fetch | Limits and settings for receiving source documents. |
| 2. Convert | Text conversion, OCR, tables and images. |
| 3. Redact personal data | Privacy mode, model and the outputs it covers. |
| 4. Make searchable | Chunking and search preparation. |
| 5. Metadata | Document types, scalar columns and their extractor. |
| 6. Read | Reading model, instruction and structured entry lists. |
| 7. Verify quotes | Fixed quote verification against the originating text window. |
| 8. Condense | Per-document summaries of the reading results. |
| 9. Indexes | Collection-wide registers built from reading entries, with optional model-assisted person matching. |

**Verify quotes** records the source position of a located quote. Repeated
matches across pages carry candidate pages and an ambiguity flag. Unmapped
matches can leave the location unknown. When every match is on one page, that
page can stay on the entry. Open the candidate passages to establish which
location supports the entry. Text from generated image descriptions carries
no verified evidence credit.

**Condense** supports group and collection summaries through
`profile.condensing.levels`, which defaults to off. Keep it off in new and
example profiles. Cite the source document for any claim.

The order of the steps is fixed. Steps 1–4 are required. Steps 5, 6, 8 and
9 are optional, and Step 7 runs whenever **Read** is enabled. The **Use**
block sets **Access**, **Retrieval** and **Answering chat**. Set
`use.chat.harness_id` to the active answering solution's slug in a kit save,
or use `null` to use the tenant's fallback answering chat, then the tenant's
default solution if no fallback is configured.

Use `cavelon docs search "ordered knowledge bases"` or
`cavelon docs search "KB order roundtrip"` (`docs_search` over MCP) to find
guides published by the connected instance. Pass these page IDs to
`cavelon docs get <page>` or `docs_get` over MCP.

| Page ID | Covers |
|---|---|
| `concepts/kb-orders` | Ordered knowledge bases, preparation steps and answering scope |
| `reference/kb-management-api` | Profile, order settings and preparation-state API |
| `reference/kb-order-roundtrip` | Manifests, retrieval, polling and signed callbacks |
| `reference/builtin-tools` | Built-in corpus tools and their inputs |
| `reference/configuration` | Tenant connection settings and destination allowlists (platform operator access) |
| `reference/limits-and-quotas` | Knowledge-base order limits |

## Create, edit and try a profile

1. List profiles with `cavelon kb-order profiles`. Recent instances list
   access modes, versions and collection counts in one request. Create one with
   `cavelon kb-order profile create <slug> --access <mode>`. Choose
   `tenant` (**Everyone in this tenant**) or `groups` (**Named user groups**)
   with `--groups <a,b>`. With the tenant sign-in gate on, choose
   `source_system` (**Only the user the source system names at sign-in**).
   `--copy-of <slug>` copies a profile with group and collection summaries
   off and clones its managed steps. Custom step harnesses stay shared.
   Use the preview's confirmation command. Keep its `--copy-of-version`
   and `--idempotency-key` for retries. On `profile_copy_source_version_conflict`,
   read the source again and review a new preview. Older instances warn
   that the source version is unchecked and refuse an explicit version.
2. Read the new profile with
   `cavelon kb-order profile <slug> --output kb-orders/<slug>.yaml`. Edit the
   settings under `profile` in that snapshot, preserving the version and
   read-only fields. Keep the file inside the solution folder.
3. Preview with `cavelon kb-order profile save <slug> kb-orders/<slug>.yaml`.
   The kit checks the document shape against the instance's profile schema
   when available. Use the instance's dry run as the full pre-check. It also
   checks rules such as case-insensitive outline heading and document type
   key uniqueness. Review [list sources and warnings](#templates-lists-and-indexes)
   with the person before approval. Use the projected values in the preview
   over those in the snapshot. On older instances a local preview only
   describes the request.
   If the saved version changed, read a fresh snapshot and reapply your edit.
   Enabling a new step can create an agent. Where reported,
   `tenant_capacity_exhausted` also blocks the preview. Free an agent slot
   or ask the operator to raise the limit. To swap steps at capacity, save
   with the old step off before enabling the new one.
   The preview samples open orders. Before confirming, check each collection
   with `cavelon kb-order preparation <external_ref> --json` where offered. Follow
   [Access and existing collections](#access-and-existing-collections).
4. Have a person confirm the save. Every profile, settings and gate change
   needs a person, including in YOLO mode. Use the MCP client's approval
   or give the person the CLI confirmation command from the preview.
   If `file_conflict` is true after success, the instance saved the reported
   version and the local snapshot was left alone. Read a fresh snapshot
   under a new name and compare before proposing another save.
   A solution's `apply` leaves KB order profiles out, including when
   `--include-tenant-wide` is used. Use `profile save` with the snapshot.
5. Review the tenant with `cavelon kb-order settings show`. Use
   `kb-order settings set` for retrieval sources, callback targets,
   the default profile and the fallback answering chat. Use
   `kb-order gate set <claim>` or `kb-order gate off` for the
   tenant sign-in gate (`chat_external_ref_claim`). Turning it off requires
   a choice of tenant or groups access for each profile with a chosen mode.
   Preview the switch and check the number of ordered collections affected.
6. Try an order with a new test reference and a small set of representative
   documents. A platform administrator enables the **Knowledge base orders**
   feature flag for the tenant. It defaults to off, and the order endpoint
   returns 404 while it is off.
   `cavelon api describe place_order` shows the manifest contract. The
   source integration submits the order, or a person can submit a
   token-free test order through `cavelon api place_order`. Send documents
   through the configured retrieval source or deliver accepted items directly
   with `submit_order_item`. A Framework upload returning 202 is staged.
   On 503 with `storage_unavailable`, respect the `Retry-After` delay
   reported by the kit in `error.details.retry_after_seconds` when available.
   During reconciliation, check `work_hold` in `get_order_by_ref` and
   `documents[].receipt_hold` on every page of `get_order_preparation`.
   If either reports `restored_work_held`, leave receipts open and pause
   all uploads for the order, including items with `received: false`.
   Only explicit `received: false` identifies missing bytes. If unknown,
   reconcile the fingerprint and upload records.
   For HTTP 409, read `error.details.order_code`. On `item_not_in_manifest`,
   check the target with `get_order_by_ref` and compare the document ID,
   version, checksum and media type with the accepted manifest. On
   `restored_work_review_required`, pause submissions and contact the
   installation operator with the request ID. Wait for confirmation that
   new work is admitted, then reconcile the order and its receipts.
   On `restored_work_held` in an upload or during reconciliation, ask the
   operator how to proceed with the held work before sending any further
   item for that order. Include the available request ID, order reference
   and affected item IDs. Admission of new work can leave the holds in place.
   If a Framework upload returns 409 with `tenant_capacity_exhausted` in
   `error.details.order_code`, pause uploads and ask the installation operator
   to resolve the tenant's storage quota. Include the request ID. Once
   capacity is available, check the order with `get_order_by_ref` and the
   receipt with `get_order_preparation` before deciding whether to resend.
   If `place_order` returns 409 with `tenant_capacity_exhausted` in
   `error.details.order_code`, do not resend until the installation operator
   has resolved the tenant's capacity. Include the request ID.
7. Check `cavelon kb-order status <external-ref>` for state and progress.
   Read `permanent` to decide whether a file has failed for good. On newer
   instances `attempts` includes platform waits and can exceed six.
   Even after `completed`, check `completeness`, including
   `completeness.items[].reading`, and current findings for gaps.
   Where reported, `preparation_hold` names a gap in published preparation.
   Deliveries continue. For `ingestion_budget_exceeded`, the count covers
   distinct current documents identified in reading or summary gaps and can
   be zero for an upper-level summary gap. Check `kb-order findings`.
   `kb-order orders --ref <external-ref>` finds order IDs, and
   `kb-order order <id> --manifest` shows items, fetch attempts, callbacks
   and the manifest with the retrieval token redacted. Use
   `kb-order binding <kb>` to identify a knowledge base's order binding.
   For `conversion_failed` or `scan_unreadable`, use `permanent` where
   reported. With `true`, correct the file and send a new item version.
   An open order can retry the fetch and clear the entry itself. With
   `false` after the order failed, a new order can fetch the same version
   again. Its reports can retain the entry until the fetch. If the collection
   is busy, an order can take about a minute longer to finish.
   Where offered, use `kb-order preparation <external-ref>` for reading, condensing and
   index evidence for the accepted target and the comparison with the current
   profile. Continue with `--cursor` when the response gives a next cursor.

On supporting instances, corrected source titles, numbers and document
types reach existing documents and affected summaries after the delivery
response. No further order or callback is needed. Rewriting summaries
uses model budget.

### Output limits

Older instances can report `output_cut_off` only for metadata and retry
cut-off summaries as failed calls (`condense_failed`). Check the extractor
and endpoint limits there. Where available, look for `output_cut_off` in
`detail.reason_code` for sections, list continuations and document summaries,
`detail.reasons` for group and collection summaries and `detail.reason` for
metadata. Keep every cause. Both previews show the corresponding fields
on each selected row. On newer instances hourly retries stop when all open
failures at a summary level are cut-offs and inputs stay the same. A fresh
preparation request gives the level one new attempt. Resuming the same
operation preserves that attempt.

1. Read `kb-order profile <slug> --output <file>` (`kb_order_profile`).
   Existing profiles keep their values. Around 4,096 tokens, reasoning can
   consume the entire allowance before visible text starts. Look for
   `profile_output_limit` in `limits.warnings` where supported. Read the
   message even with empty `columns`. A visible open cut-off can trigger
   the warning at any limit. If findings could not be checked, say that
   completeness is unknown.
2. Recommend raising the affected setting under `profile` if supported or
   choosing a model with more room. Check `metadata.other.agent.max_output_tokens`,
   `reading.other.max_output_tokens`, `condensing.other.max_output_tokens`
   (all summary levels) or `merging.other.max_output_tokens`. Edit the
   harness for a custom step. Leave `limits` unchanged.
3. Preview `kb-order profile save <slug> <file>` (`kb_order_profile_save`),
   review impact and warnings, then confirm the save. Finished collections
   stay unchanged. Only prepare affected collections again on explicit
   request and with separate approval. This costs model calls.

Where automatic selection is supported, omit `max_output_tokens` for a new
managed step. The instance chooses a value and updates it on a model
switch. A number or `null` at creation, or changing the saved value later,
disables tracking. Sending back the same value preserves tracking. Copies
retain the value and its tracking marker. If a self-hosted endpoint
rejects the automatic value because its lower limit is undeclared, set a
supported value explicitly. See [step limits](document-processing.md#review-output-limits).

### Preparation evidence

On instances that publish detail options, pass `--include documents` for source-attempt,
conversion, ingestion, extraction, reading and summary-call evidence on
the requested page. `--include indexes` adds collection-wide reading-list
counts and register build evidence. In `collection.index_details.lists[]`,
`source` identifies the configured producer and `source_reason` explains a
fallback or incompatible shape. With `counts_source: reading_index`, the
counts cover indexed reading entries. A `record` list can have values even
when the count is zero. A list absent from the schema may have counts
without a producer. Leave missing fields unknown.
Use both flags together to request both
sets of evidence and `--json` to see the full response. Read
`cavelon docs get reference/kb-management-api` under **Preparation state by
external reference** for both options.

## Check collection findings

Use `kb-order preparation <external-ref> --include findings` for
`open_findings` per document and collection and the breakdown in
`collection.findings`. Use `kb-order findings <external-ref> --json`
(`kb_order_findings`) to locate individual findings. Both reads require
`knowledge_bases.view` or key scope `knowledge_bases.order`. A reader may
see fewer findings and smaller counts. The instance may refresh and store
derived findings while serving the list.

A timestamp in `unchecked_since` marks the first failed check. Treat even
an empty page as the last known, possibly incomplete list. The instance
retries automatically. Show the warning in both judgement and preparation
previews. A reader without access to the collection or any document in it
always gets `null` where the field is offered.

If a findings check returns HTTP 503 `service_unavailable`, completeness
is unknown. Keep previous results, wait briefly and retry the same request.
The instance applied no judgement and accepted no preparation.

Read each `summary` for affected sections (`reading_incomplete`) or
list continuations (`reading_list_cut`). Read `detail.reason_code` where
supplied. An absent cause leaves it unknown. A Framework reading can report
`preparation_timeout`. Where the extended deadline applies, the 60-minute
budget covers one model call including transport retries. Check
`summary_incomplete` for missing or unfinished document, group or collection
summaries and `search_chunks_lost` for missing search passages or pending or
failed reading search pointers. Disabling summaries reports `not_started`
where reported. An open summary finding then closes on the next change to
the collection. Review closed findings with `--state closed` or MCP
`state: "closed"`. The overview card's `not_read_completely` entries can
include a model timeout.

Where reported, `no_stored_text` means an indexed document has never been
read and its stored text is missing. It can be read once the text returns.
Existing readings stay available. An incomplete summary with `reading_gaps`
used a partial reading. Reading returns to `running` while sections are
retried. With `summary_missing`, verification dropped every sentence, so
`counts.failed_runs` can be zero. Repeating preparation with the same text,
rules and profile does not resolve that finding.

For `item_unavailable`, read the reported `counts.parts_failed` and
`counts.parts_total` for part loss. `place.stored_parts` lists the IDs
still recorded. A metadata finding's `place.stored_part` names a further
part. Leave absent fields unknown. `incomplete` ends the order and can
publish readable parts. Check current findings even after `completed`.
On instances that read across stored parts, `read_document` with the root
ID still returns one window. Check its `note` for gaps even at the last
window. Read `cavelon docs get reference/builtin-tools` for offsets and
PDF page ranges.

- Filter with `--state` (default `active`, also `open`, `unjudged`,
  `acknowledged`, `harmless`, `closed` or `all`), `--kind` and `--document`
  (manifest ID or stored document UUID). Keep filters and pass
  `next_cursor` as `--cursor`. The default page has up to 100 findings,
  with `--limit` up to 500.
- `total` counts matches across pages. `counts` covers all visible findings.
  `counts.open` includes `evidence_check`. `open_findings` counts only confirmed
  and possible losses. Acknowledged findings stay open. Harmless and closed
  findings do not count as open.
- If the read route or
  enums are missing, use `kb-order preparation <external-ref>` for the
  available evidence only when the `operation_unavailable` hint suggests it.

Where supported, preview `kb-order judge <external-ref> <action> --finding-id <uuid>`
(`kb_order_judge`). Repeat the flag for 1–500 distinct visible IDs (MCP
`finding_id` array). Use `acknowledged` or `harmless` with an optional
`--note` of up to 1,000 characters after trimming. Use `unjudged` to clear
the judgement and note. A judgement starts no preparation. Without the
judgement route, stay read-only.

Only on explicit request, preview `kb-order reprepare-findings <external-ref>
--finding-id <uuid>` (`kb_order_reprepare_findings`) where offered. This
requests preparation without judgement. The server rechecks the findings
and sets the scope at acceptance. The preview shows no work plan. For a
new run with a current profile, targeted reading repair covers only
matching open reading gaps from the selection and keeps confirmed results.
Where supported, `kb_order_reprepare_findings` can retry a cut-off group
or collection summary. Before asking for approval, explain that selecting
a group or collection summary can also retry cut-off summaries for
unselected groups and the collection. If that group or collection hit
the budget, the run can also retry other budget-stopped groups and the
collection. These retries cost extra model calls.

Some instances also support retries for reading and summaries stopped
by the ingestion budget. For a budget stop, first
raise the ingestion budget or wait for its reset, then explicitly
preview and confirm preparation again. The budget change alone schedules
no work. Later processing, such as a new delivery, can pick up stopped work.
An ineligible selection or an instance without targeted repair results in
`collection_profile_current`. With a changed profile or when resuming a
stopped run, preparation can cover the whole collection, including newly
added documents. This can spend tenant model budget.

For a lost stored part, ask an operator to reprocess the root
(`stored_document_id`) with `reconvert=true` if the original is available.
A failed, active part with stored Markdown can be reprocessed by its own
ID. An unchanged delivery can reuse the existing root. On a current
profile, targeted reading repair refuses this finding with
`collection_profile_current`. See
[document recovery](document-processing.md#a-kb-order-document-has-a-missing-stored-part).

Use `kb-order reprepare` to preview resuming saved work. From findings, a
stopped reading repair is replanned for the selected remaining gaps on its
saved target. A different collection pin causes refusal. Other stopped runs
resume on the saved target and reconcile the document set.
There is no retry key. Follow the returned
`operation_id` with `kb-order preparations <slug> --operation-id <uuid>`.
If the ID is absent, inspect `kb-order preparations <slug>` by reference.
If the run stops, check the latest reason and findings by reference.
Never restart automatically. If the action is unavailable, use the single
collection preview below where offered.

Both changes require read access and `settings.manage` or key scope `admin`.
Show the person the action, IDs, timestamps, note and effect, with the
summary and reason where the preparation preview supplies them. Follow
`needs_person` even in YOLO mode. The preview scans ten pages at most.
Use `--cursor` from `findings --state all` for later selections. If a finding
changes or closes, review the refreshed findings and obtain a fresh approval.
Do the same when the `unchecked_since` warning appears, changes or clears.

## Access and existing collections

Use `kb-order profiles` to spot earlier collections, the first changed
steps and open findings. Where available, inspect the profile with these
read-only commands (`settings.manage` or API key scope `admin`).

- `kb-order collections <slug>` lists references, KB IDs, document and
  page counts, comparison and findings. Totals cover the whole profile.
  The instance may refresh and store derived findings during this read.
- `kb-order preparations <slug>` shows differences, runs, step counts
  and batch status. Check the reasons for any stops or refusals.
- `kb-order affected-documents <slug> <knowledge-base-id>` rechecks which
  documents block preparation. Other blockers may cause a refusal.

Follow `next_cursor` with `--cursor` (25 rows by default, up to 100).
The first two lists are paged locally. Restart if the list changes.
On older instances use `kb-order preparation <external-ref>` where offered
(`knowledge_bases.view` or API key scope `knowledge_bases.order`). If this
route is missing too, the API provides no preparation information by
external reference. Where the read is available, check
`collection.first_changed_step` and `collection.preparation` for the first
difference and progress. Follow a `preparing` run with the available reads.
For a by-reference 404 with reason code `order_resource_disabled`, check
the external reference first, then the tenant's **Knowledge base orders**
setting. The same refusal can cover either cause.

Where supported, preview one collection with
`kb-order reprepare <slug> <knowledge-base-id>` (`kb_order_reprepare`).
Use the collection UUID from `kb-order collections`. Show the person the
target, current profile version, steps, document and page counts, historical
usage and blockers. Keep the key for retries. Follow `needs_person` even in
YOLO mode. Only the person can approve the exact preview in the client or
run the printed command with its token in their terminal. After a conflict,
read again and present a fresh preview. Never start automatically.
Match the accepted ID to `progress.id` in `kb-order preparations`. The CLI
can also poll with `--wait` (90 seconds by default, up to 1 hour with
`--timeout`). When that local wait ends, keep following the accepted ID with
`kb-order preparations <slug> --operation-id <uuid>`. Preparation can take
longer than a single 60-minute model call. After 45 minutes metadata
extraction closes admission to new calls. Admitted calls can finish. On
supporting instances progress or a
capacity wait allows automatic continuation from saved work. Follow the
same `running` ID. Without progress or a capacity wait, the run can stop
with `time_limit`. Check the reason before previewing a resume.

For `superseded_by_source_order`, follow the collection with
`kb-order preparation <external-ref>`. Where the instance reports automatic
continuation, it starts a new run ID after the order ends. Drop the old
`--operation-id` filter. Check the new reason if it stays stopped.
After an upgrade even earlier interruptions can restart and spend budget.
Older instances require a manual resume after the order ends. If the
message is unclear, check `cavelon explain superseded_by_source_order`.

For `output_cut_off`, [review the step limit](#output-limits) before retrying.
For `cleanup_incomplete` wait for cleanup storage. For
`acl_reconciliation_pending` wait for permission updates to finish.
Check `cavelon explain <code>` and get fresh approval to resume the accepted
target. A completed run can still have `skipped_documents`.

Where supported, use `kb-order reprepare-batch <slug>`
(`kb_order_reprepare_batch`) to preview every stale collection. Show the
target, scope, steps and blockers for each member across all pages. Require
explicit selection with `--all` or repeat `--knowledge-base-id` for the
complete set (MCP `all: true` or `knowledge_base_id` array). Use single
previews for subsets. Follow `needs_person`, reuse the key on retry and
repeat the review on any change. Follow `batch_id` with
`kb-order preparations <slug> --batch-id <uuid>`. Check each refusal and
cancellation. A batch with every member cancelled or refused exits 5.
Older instances can report a generic `preparation_failed`. Investigate the
step before previewing a single resume.
For single and batch previews, the server rejects changed preparation inputs,
first steps or refusals on confirmation. The kit also checks the profile
version. Explain that costs are estimates and documents added after preview
are included if present at start.

Only if offered, preview `kb-order cancel-batch <slug> <batch-id>`
(`kb_order_cancel_batch`) and get separate approval. This cancels only
queued collections. Running steps continue.

- Saving starts no preparation. The answering solution still resolves from
  current settings. Check each reference separately, including completed orders.
- A list in `collection.changed_steps`, even `[]`, marks a pin. Running and
  pending preparation and later deliveries keep the pinned settings.
  If `collection.profile_comparison` is `older`, preview re-preparation
  where supported. For `stopped`, check whether to resume. Never infer mixed results
  from `older` alone. With `changed_steps: []`, `first_changed_step` can be null.
- Compare `impact.changed_steps` (stored versus proposed profile) with
  `plan.older_collections` (active collections versus the proposal). Even
  with an empty impact, pins can differ on other inputs such as conversion.
  Without a pin, the comparison uses recorded reading, condensing and
  index evidence. Differences can predate the edit.
- For legacy collections without a pin, wait until reading finishes even
  after order completion. New reads can use changed settings while earlier
  results remain. These collections cannot be re-prepared in place. If
  results are mixed, consider a new reference with the current profile.
  If read access or the contract leaves the pin unclear, wait for reading
  to finish before saving.
- `kb-order profile propagate-schema <slug>` previews **Apply schema to
  existing corpora**. Confirming copies only the metadata schema to unpinned
  collections and runs **Metadata** again from cached text, using the
  tenant's model budget. When that finishes, it queues a reading sweep
  that can re-read documents if the reading fingerprint changed.
- Pick the mode explicitly. An inherited profile may show
  `use.access.mode_chosen: false` and follows the tenant gate. Set
  `mode_chosen: true` when choosing its access. With a claim, all profiles
  with a chosen mode must use `source_system`. Without a claim, chosen modes
  are `tenant` or `groups`. Gate commands send the claim and compatible access modes
  for all chosen profiles in one write. New or replaced documents in existing
  collections use the collection's stored ACL groups. An emptied collection
  adopts the profile's current compatible chosen mode when refilled.
- On instances with reader assignment on KB routes, inventory and content
  apply the signed-in reader's assignment as well as Chat. Reader-aware prose
  and debug search use the resolved reader's groups and signed order selection.
  Keep the key on the server and require valid reader credentials on each
  reader-scoped call. Enforced tenant end-user sign-in requires a reader for
  content on read keys. Inventory and standalone prose and debug search retain
  key-only access within the key's scopes when no reader credential is sent.
  Use HTTP 401 and the response's `detail` in the host app to distinguish a
  reader credential refusal from an invalid key.
  [Reader access on KB routes](document-processing.md#reader-access-on-kb-routes)
- A person sets the write-only callback signing secret in **Settings ›
  Memory & documents › KB Order** and supplies `retrieval.token` in the
  source integration. Keep both out of kit files, arguments and tool calls.
- Remove a profile with `kb-order profile remove <slug>` once no collection
  or unfinished order uses it. A sole dedicated template is deleted if
  unreferenced. A step harness still owned by another profile stays managed.
  A step harness losing its last owning profile is released to **Solutions**
  if a live consumer still uses it. The removal result names kept harnesses.

## Templates, lists and indexes

A dedicated template knowledge base (`limits.template_storage: managed`)
and managed preparation harnesses are hidden from ordinary lists and
locked. Edit them through the profile. A direct write returns 409 and
names the profile in **Settings › KB Order**. A shared template knowledge
base (`limits.template_storage: shared`) stays visible and editable, with
deletion blocked while a profile references it. Check `limits.step_ownership`
in the snapshot. Edit a step marked `custom` in **Solutions**.

- Use `metadata.columns` for scalar fields and `reading.lists` for structured
  lists. A list's `items` describes its rows in JSON Schema. Use `merge_key`
  to identify repeated entries where applicable. `reading.lists_read`
  selects lists for **Read** (`null` selects all).
- Keep amounts out of register `key`, `split` and `compare` fields. The
  normalizer ignores signs and compares the parts of decimals separately.
- Check `limits.list_sources` on a profile read or `result.limits.list_sources`
  in a create preview. The save preview shows projected advice in CLI text
  and MCP `warnings`. Save previews and confirmed saves return reported
  entries in JSON `profile_warnings`. Each list has one configured source. For `reading`,
  **Read** supplies the entries and metadata extraction skips that list.
  Unverified entries may lack a verified quote or location.
- If **Read** is off, the list is unselected or the definition is incompatible,
  a regular list falls back to `record` (metadata). A `reading_only` list has
  source `none` when disabled or unselected. If selected with an incompatible
  shape, it stays with `reading`. Check `reason` on the producer. Never infer
  the source from selection alone or fill in missing fields on older instances.
- Review each `limits.warnings` entry's `reason_code`, `columns` and `message`.
  For `profile_list_without_producer`, check whether to enable **Read** and
  select the list. For `profile_reading_list_shape_differs`, check the item
  schema against actual reading output. For `profile_list_tag_undeclared`,
  align the answering tool's `holds_field` and `truncated_field` with the
  reading settings. For `profile_index_list_not_read`, the affected lists
  appear in `columns` and add no rows to the indexes that name them. A stored
  or copied profile can still be read with this warning. The instance's
  profile schema lists supported codes under `x-warning-codes` where available.
- For `profile_index_name_reserved`, rename the index to avoid `index`
  and `contradictions`. Keep its sources and preview the save again.
  For `profile_list_field_reserved`, `columns` names the list. Rename the
  field named at the end of the message, save, and prepare the collections
  again. Both reserved-name warnings allow saving.
- Where the profile schema offers `fetch.prefix_plain_numbers`, set it to
  `true` for `ON 5` or `false` for `5`. Omission on save keeps the stored
  choice. Indexes reflect the change immediately, summaries on their next
  rewrite, and file names on later fetches.
- In a tenant package the field sits directly under
  `kb_orders.profiles.<name>`. An explicit `false` needs package format
  level 12. Omitting the field on import keeps an existing profile's
  choice and creates a new profile with the prefix off. To keep `ON 5`
  for a new profile, add `"prefix_plain_numbers": true` before importing
  or turn it on in the profile afterwards.
- A new empty profile includes the editable **Key statements**
  (`key_statements`) catch-all preset on instances that support it. **Read**
  starts disabled. Mark at most one list with `catch_all: true`. The reader
  puts it last. Its
  `filter_description` should ask for factual claims or positions that fit
  none of the other lists, with verbatim quotes. If no catch-all exists,
  claims outside the configured lists have no list to go into.
- For questions that span sections or documents, try search pointers when
  passage search misses relevant context. With **Read** enabled, set
  `profile.reading.search_pointers: true` in the profile snapshot if the
  profile schema offers it. It defaults to false. The API omits it when off
  and preserves the previous choice on omission during save. Send false
  explicitly to turn it off. This setting stays local even for a tenant
  import. The package schema describes it at
  `PackageKbOrderProfile.x-local-settings.reading`. Keep it out of `package/`.
- Review the save preview. A change to this switch alone shows `indexes` in
  `impact.changed_steps`. Saving starts no preparation. Check older pins and
  preview re-preparation separately to rebuild from retained reading. Check
  `collection.preparation.search_pointers` and the order report's
  `completeness.search_pointers` for stored, excluded and failed units by kind.
- In the package, check for `config_overrides.max_pointer_results` on the
  `search_documents` entry in `tool_bindings`, `agents[].tool_assignments`
  or `skills[].tool_assignments`. Check each schema separately. New instances
  publish integer bounds of 0 to 50. Older ones can omit the bounds or field.
  Start with 1 or 2 for discovery. The effective cap fits inside `max_results`
  on that binding. Zero (the default) gives passage-only search.
  Ensure the agent can open originals with `read_document`. Test with
  representative questions and compare how often it finds a supporting passage.
- Configure Step 9 **Indexes** to build collection-wide registers from
  eligible published, current reading entries. A row groups entries whose
  normalized `key` and `split` values match. Rows that share a `key` and have
  different `split` values stay separate and are flagged as a conflict.
  Each source must name a list read by Step 6. Where the instance enforces
  this, both preview and save refuse an unread list with reason
  `profile_index_invalid` (HTTP 422) and name the lists the profile reads.
  Even a change to another setting can be refused. Correct or remove the
  source, or define and select its list in `reading.lists` and
  `reading.lists_read`. Profile copying and package import can leave the
  issue in place. Check the profile's warnings before editing it.
- When renaming a column or list, pass `--rename old=new` to `profile save`.
  Use `columns:` or `lists:` before the old name to disambiguate and
  `--rename list.old_field=new_field` for a field. In MCP use `rename`.
  Without explicit renames the changes count as deletions and additions
  and can change preparation fingerprints.

## Guide the answering agent

Use the standard guide when questions range from a single fact to a full
inventory or chronology. Keep a measured prompt for a narrow workflow
until the guide improves representative tests. Check
`cavelon schema agents.research_guide`. This is a solution setting on the
answering agent in `package/agents.yaml`. It needs package level 11.
Omission preserves an existing target guide. Exports omit the key when
there is no guide. Both `research_guide: null` (reset) and `research_guide: {}`
(enabled defaults) need level 11. A level-10 importer can ignore the key
silently. Empty `description_addition` and `description_replacement` strings
do not raise the level. Use `enabled: false` to disable the guide.
Set `small_pages` and `medium_pages` only if the default cutoffs of 300 and
2000 pages lead to poor routing. Test both sides of each cutoff. Treat unknown size as large.

Start with a short `addition` to the guide. It takes precedence for more
specific instructions. An exceptional `replacement` takes over the whole
guide, including its rules for verification and incomplete results.
Each accepts 8000 characters of plain text. Set agent-wide
`collection_label` and `document_label` in the guide (64 characters each).
When inheriting older binding words, check the overview first, then lookup.
Keep a plural with its singular. In `config_overrides` on a binding or an
agent or skill tool assignment, leave `levels_enabled` and
`guide_page_thresholds` to the platform. Use
`description_addition` to extend standard wording. Only use
`description_replacement` when you can maintain the entire description.
It misses future improvements. Each accepts 4000 plain-text characters.

Before applying, save a draft such as this in `guide.yaml` outside `package/`.

```yaml
settings: {enabled: true, addition: Check revisions before comparing dates.}
bindings:
  - key: collection_overview
  - key: lookup_index
    overrides: {document_label: exhibit}
  - key: read_document
```

Use the agent's effective bindings. Add `profile: court` for an available
profile. Run `cavelon kb-order guide-preview <agent-id> guide.yaml --json`
or `kb_order_guide_preview` with `agent_id` and `file`. Check the guide,
profile and mixed labels. The instance can use a neutral example when no
profile is available. Compare `descriptions` (standard text) with
`effective_descriptions` (what the agent receives) by prepared collection
or document tool key. Hosted web search has no entry. If the latter map
is missing, binding additions and replacements remain unverified. For
a POST without `x-cavelon-read-only`, use the `api` operation
`previewPreparedCollectionResearchGuide` with personal approval. If the
route is absent, report that limitation. Check tool behavior in a test.
The preview omits the runtime warning when the instance cannot check a
collection's lists. A replacement guide skips that check.

## Answer and test

- Bind the answering agent's `collection_overview` to inspect available
  entry lists and registers and check their coverage. Use `lookup_index` to
  page through register rows and their source evidence or to look up entries
  in an entry list without a register. Both require **Read**. Existing aliases
  `akt_overview` and `lookup_akt_register` still work.
- Continue a `collection_overview` cursor in the collection that returned
  it. Start from the first page when its documents or groups change.
- Read group keys such as `g1` and `g2` from the current `collection_overview`.
  They are positions that can move. Where reported, `group` can be a value
  or `null`, and `references[].groups` can be empty.
- Use a `row` handle with its register. If you also pass `document`,
  choose a document that contributes to that row. For `match_field` on
  `index`, use `number` (`ordnungsnummer` with the legacy German alias),
  `document`, `title`, `document_type` or `derived_summary`.
- For an ordered request, built-in corpus tools can reach its selected
  ordered collections and non-ordered reference knowledge bases, subject to
  access, the agent's selections and the order's `references` limits. In the
  knowledge-base picker, choose **Ordered corpora** plus any intended fixed
  reference knowledge bases. An unpinned tool can reach other corpora when
  the solution runs outside an ordered request. Graph Check reports unpinned
  corpus tools with `kb_order_corpus_tool_unpinned`.
- Set the test suite's `settings.external_refs` to the external references
  the answering solution should read. A suite missing the selection stops
  at preflight with `ordered_corpus_unaddressed`. Exercise signed-in Chat
  in the host application, which supplies the verified end-user JWT.
  The kit's Chat and suite runner cannot supply that claim. Read the
  instance's `concepts/regression-testing` page with `cavelon docs get`
  or `docs_get` for the **Court files** suite setting. Read
  `tutorials/ordered-corpus-integration-examples` for signed-in Chat.

For a refusal with `details.reason_code`, try `cavelon explain <reason_code>`
(`explain` over MCP). In particular `kb_order_profile_unknown` identifies an
order profile even when the response's primary code is `profile_unknown`.
