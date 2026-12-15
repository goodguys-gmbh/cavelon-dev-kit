# Product manuals order profile

<!-- B10: Align the profile, catch-all list and index terms with the platform guide. -->

This example records component identifiers and operating limits from product
manuals. Start with a snapshot from your tenant so it carries the current
profile version, document shape and harness bindings.

```sh
cavelon kb-order profile create manuals --name "Product manuals" --access tenant
# Confirm the create before reading the snapshot.
cavelon kb-order profile manuals --output kb-orders/manuals.yaml
```

In the snapshot's `profile`, add the `revision` column and keep the
existing `key_statements` catch-all. Add the `components` list and its
index using these entries. Keep the rest of the snapshot's fields. If the
instance has no catch-all preset, leave `key_statements` out of
`column_order` and `lists_read` until you add that list.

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
Enable Metadata and Read with active tenant models and instructions. Tell
the reader to preserve exact component identifiers and quote their source
passages. The catch-all can record other factual statements, such as a
stated operating temperature that fits no specific list.

```sh
cavelon kb-order profile save manuals kb-orders/manuals.yaml
```

Review the preview. If you've used the profile before, check each
collection with `cavelon kb-order preparation <external_ref>` and wait for
preparation to finish before confirming. The saved profile is meant for new
orders. Documents whose reading starts after the save use its new settings
even in an order that was already open. If a collection ends up with mixed
reading results, prepare it again.

Submit a
[test order](../../docs/document-processing.md#ordering-document-revisions)
with one representative manual. Check the component index and its quotes
using `lookup_index` in the answering solution. For a test suite, use the
trial reference in `settings.external_refs`.
