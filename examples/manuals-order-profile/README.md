# Product manuals order profile

This example records component identifiers and operating limits from product
manuals. Start with a snapshot from your tenant so it carries the current
profile version, document shape and harness bindings. The profile appears
under **Settings › Memory & documents › KB Order** with **Everyone in this
tenant** access.

For reader-scoped inventory, content and search, have the signed-in host
application send valid reader credentials on each request. A call with only
an API key keeps its route's key access without a reader assignment.
See [Reader access on KB routes](../../docs/document-processing.md#reader-access-on-kb-routes).

```sh
cavelon kb-order profile create manuals --name "Product manuals" --access tenant
# Confirm the create before reading the snapshot.
cavelon kb-order profile manuals --output kb-orders/manuals.yaml
```

In the snapshot's `profile`, add the `revision` metadata column and keep
the **Key statements** (`key_statements`) catch-all preset. Add the
`components` entry list and configure its collection-wide register under
`indexes`, keyed by part number. Keep the rest of the snapshot's fields.
If the instance has no catch-all preset, leave `key_statements` out of
`column_order` and `lists_read` until you add that list.
Keep the new profile's default condensing settings with group and collection
summaries off.

```yaml
metadata:
  document_type: default
  columns:
    - name: revision
      type: string
      role: categorical
      filter_description: The manual revision printed on the title page.
  column_order: [revision, components, key_statements]
reading:
  lists:
    - name: components
      type: json
      role: hidden
      reading_only: true
      filter_description: Components with an explicit identifier and a name in this section.
      merge_key: [part_number]
      items:
        type: object
        additionalProperties: false
        required: [part_number, name]
        properties:
          part_number:
            type: string
          name:
            type: string
  lists_read: [components, key_statements]
indexes:
  - name: components
    order: title
    sources:
      - list: components
        key: [part_number]
        title: name
```

Add the displayed list entry to `reading.lists` alongside the preset.
Enable **Metadata** and **Read** with active tenant models and instructions.
Tell the reader to preserve exact component identifiers and quote their
source passages. **Verify quotes** checks those passages against the source
text. **Read** processes the catch-all last, so it can record factual
statements that fit none of the other lists, such as a stated operating
temperature.

```sh
cavelon kb-order profile save manuals kb-orders/manuals.yaml
```

Review the instance's dry run for the full pre-check, including rules beyond
the profile schema. A local preview on an older instance shows the proposed
request. If you've used the profile before, check each collection with
`cavelon kb-order preparation <external_ref>` where available. Saving starts
no preparation. Pinned collections keep their settings. For unpinned or
unverified collections, wait for reading to finish even after order
completion to avoid mixing results. See the
[profile guide](../../docs/document-processing.md#configure-a-kb-order-profile)
for how to check the pin and handle differences.

Submit a
[test order](../../docs/document-processing.md#ordering-document-revisions)
with one representative manual. Check the component register and its quotes
using `lookup_index` in the answering solution. For a test suite, use the
trial reference in `settings.external_refs` (**Court files** in the Admin).
Read `cavelon docs get concepts/kb-orders` for the preparation steps, entry
lists and registers.
