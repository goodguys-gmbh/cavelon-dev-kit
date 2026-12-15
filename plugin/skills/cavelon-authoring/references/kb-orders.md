# KB order profiles

<!-- B10: Align the profile vocabulary, step names and Admin labels with the platform guide. -->

A KB order tells Cavelon which document revisions belong to a collection
identified by the source system's `external_ref`. Use a profile for each kind
of collection, such as product manuals or contract sets. One profile document
describes the entire preparation and how the collection is used. Use labels
appropriate to the documents being ordered.

| Step | What to set |
|---|---|
| 1. Fetch | Limits and settings for receiving source documents. |
| 2. Convert | Text conversion, OCR, tables and images. |
| 3. Redact personal data | Privacy mode, model and the outputs it covers. |
| 4. Make searchable | Chunking and search preparation. |
| 5. Metadata | Document types, scalar columns and their extractor. |
| 6. Read | Reading model, instruction and structured entry lists. |
| 7. Verify quotes | Fixed quote verification. There are no settings. |
| 8. Condense | Summaries of the reading results. |
| 9. Indexes | Indexes over the recorded entries and any configured merging. |

The order of the steps is fixed. The `use` block sets who can read the
collection, how retrieval works and which active Chat solution answers.
Set `use.chat.harness_id` to that solution's slug in a kit save, or use
`null` to inherit the default.

<!-- B10: Confirm the platform guide's page IDs and search terms for order administration, round trips and answering. -->

Use `cavelon docs search "KB order"` (`docs_search` over MCP) to find the
guides published by the connected instance. Read the selected page with
`cavelon docs get <page>` (`docs_get` over MCP).

## Create, edit and try a profile

1. List profiles with `cavelon kb-order profiles`. Create one with
   `cavelon kb-order profile create <slug> --access <mode>`. Choose
   `tenant`, `groups` with `--groups <a,b>`, or `source_system` if the
   tenant has a sign-in claim. `--copy-of <slug>` copies another profile
   and clones its managed steps. Custom step harnesses stay shared.
2. Read the new profile with
   `cavelon kb-order profile <slug> --output kb-orders/<slug>.yaml`. Edit the
   settings under `profile` in that snapshot, preserving the version and
   read-only fields. Keep the file inside the solution folder.
3. Preview with `cavelon kb-order profile save <slug> kb-orders/<slug>.yaml`.
   The kit checks against the instance's profile schema when available.
   Review step changes and effects on collections in the instance's
   dry-run result. On older instances the preview describes the request.
   If the saved version changed, read a fresh snapshot and reapply your edit.
   Check collections that use the profile with
   `cavelon kb-order preparation <external_ref>` and wait for preparation to
   finish before confirming. Reading can continue after an order is marked
   completed.
4. Have a person confirm the save. Every profile, settings and gate change
   needs a person, including in YOLO mode. Use the MCP client's approval
   or give the person the CLI confirmation command from the preview.
   A solution's `apply` leaves KB order profiles out, including when
   `--include-tenant-wide` is used. Use `profile save` with the snapshot.
5. Review the tenant with `cavelon kb-order settings show`. Use
   `kb-order settings set` for retrieval sources, callback targets,
   the default profile and the default answering solution. Use
   `kb-order gate set <claim>` or `kb-order gate off` for the
   tenant sign-in policy. Turning it off requires a choice of tenant or
   groups access for each affected profile. Preview the switch and check
   the number of ordered collections affected.
6. Try an order with a new test reference and a small set of representative
   documents. The operator must enable `KNOWLEDGE_BASE_ORDERS`, which is
   off by default. The order endpoint returns 404 while it is off.
   `cavelon api describe place_order` shows the manifest contract. The
   source integration submits the order, or a person can submit a
   token-free test order through `cavelon api place_order`. Send documents
   through the configured source or hand over the accepted items with
   `submit_order_item`.
7. Check `cavelon kb-order status <external-ref>` for state and progress.
   `kb-order orders --ref <external-ref>` finds order IDs, and
   `kb-order order <id> --manifest` shows items, fetch attempts, callbacks
   and the manifest with the retrieval token redacted. Use
   `kb-order binding <kb>` to identify a knowledge base's order binding.
   Use `kb-order preparation <external-ref>` for reading, condensing and
   index evidence and the comparison with the current profile. Continue
   with `--cursor` when the response gives a next cursor.

<!-- B10: Align access terminology and the documented boundary between profile saves, schema propagation and re-preparation. -->

## Access and existing collections

- A saved profile is meant for new orders. When a profile is saved during
  preparation, documents whose reading starts after the save use the new
  settings while documents already read keep their earlier results. Use
  `kb-order preparation <external_ref>` to compare recorded reading
  fingerprints with the current profile. If the collection has mixed
  results, prepare it again.
- `kb-order profile propagate-schema <slug>` previews copying the metadata
  schema to existing collections. The extractor can run again and use the
  tenant's model budget.
- Pick the mode explicitly. An inherited profile may show
  `use.access.mode_chosen: false` and follows the tenant gate. Set
  `mode_chosen: true` when choosing its access. With a claim, all profiles
  must use `source_system`. Without a claim, chosen modes are `tenant`
  or `groups`. Gate commands send the claim and compatible access modes
  for all chosen profiles in one write. Changes to group access leave
  existing collections and chunk ACLs as they were.
- A person sets the callback signing secret in the Admin and supplies
  `retrieval.token` in the source integration. Keep both out of kit files,
  arguments and tool calls.
- Remove a profile with `kb-order profile remove <slug>` once no collection
  or unfinished order uses it. Its dedicated template is deleted. Managed
  step harnesses still in use elsewhere are retained and released to
  Solutions. The removal result names them.

<!-- B10: Confirm managed storage, custom step and list/index wording against the profile documentation. -->

## Templates, lists and indexes

The template knowledge base and managed preparation harnesses are hidden
from ordinary lists and locked. Edit them through the profile. A direct
write returns 409 and points to **Settings → KB Order** and the profile
slug. Check `limits.template_storage` and `limits.step_ownership` in
the snapshot. Edit a step marked `custom` in its own solution.

- Use `metadata.columns` for scalar fields and `reading.lists` for structured
  lists. A list's `items` describes its rows in JSON Schema. Use `merge_key`
  to identify repeated entries where applicable. `reading_only: true` keeps
  a list out of metadata extraction. `reading.lists_read` selects which
  lists the reader fills (`null` selects all).
- A new empty profile includes the editable `key_statements` catch-all
  preset on instances that support it. Reading starts disabled. Mark at
  most one list with `catch_all: true`. The reader puts it last. Its
  `filter_description` should ask for factual claims or positions that fit
  none of the other lists, with verbatim quotes. If no catch-all exists,
  claims outside the configured lists have no list to go into.
- Configure indexes from entry lists. Automatic grouping uses exact matches
  on the normalized identifying key. Keep similar entries with different
  keys separate.
- When renaming a column or list, pass `--rename old=new` to `profile save`.
  Use `columns:` or `lists:` before the old name to disambiguate and
  `--rename list.old_field=new_field` for a field. In MCP use `rename`.
  Without explicit renames the changes count as deletions and additions
  and can change preparation fingerprints.

<!-- B10: Confirm built-in tool terminology, Ordered corpora UI label and suite documentation. -->

## Answer and test

- Bind the answering agent's `collection_overview` to inspect available
  lists and indexes and check their coverage. Use `lookup_index` to find or
  page through rows and their source evidence, including entries from a
  list without an index. Existing bindings to the previous names
  `akt_overview` and `lookup_akt_register` still work.
- An unpinned corpus tool on an order-bound solution can reach every
  corpus in the tenant, subject to the caller's access. When the tool
  should follow the collection selected for the run, choose **Ordered
  corpora**, plus any intended fixed reference knowledge bases.
  `kb_order_corpus_tool_unpinned` reports a tenant-wide tool.
- Set the test suite's `settings.external_refs` to the external references
  the answering solution should read. A suite missing the selection stops
  at preflight with `ordered_corpus_unaddressed`. Exercise signed-in Chat
  in the host application, which supplies the verified end-user JWT.
  The kit's Chat and suite runner cannot supply that claim. Read the
  instance's `concepts/regression-testing` page with `docs get` or
  `docs_get` for suite settings.

For a refusal with `details.reason_code`, try `cavelon explain <reason_code>`
(`explain` over MCP). In particular `kb_order_profile_unknown` identifies an
order profile even when the response's primary code is `profile_unknown`.
