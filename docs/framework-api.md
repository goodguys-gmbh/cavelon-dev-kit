# Framework API

Version 0.6.0 targets the ChatFlow 2026.12.13 source for the full feature set. On older
instances, the kit uses the published contracts and reports unavailable
operations.

Start with the [Visual Guide (PDF)](Cavelon-Framework-Visual-Guide.pdf?raw=1)
for the architecture and request flows. The
[Developer Guide (PDF)](Cavelon-Framework-Developer-Guide.pdf?raw=1)
covers authentication, API operations and worked examples.

The dev-kit bundle includes the [Framework developer package](framework-examples.zip).
Extract it into an empty folder, open `index.html` and run `python3 -I -B -S verify.py`
with Python 3.11 or newer. This checks the included examples offline. For calls
to a specific instance, check its published operations and use its matching guide.

## Try the invoice example offline

In the root of an empty project or an existing Solution, use the installed CLI.

```sh
cavelon init --framework
cavelon validate --offline
cavelon framework test --json
```

Standalone setup needs no account. It creates a marker in
`framework/cavelon-invoices.json`, ten synthetic converted texts with expected signed
differences in `framework/invoices.json`, a Node.js HTTP example in
`framework/app.mjs` and instructions in `framework/README.md`. No Solution,
draft or package is created. Repeat setup
to restore missing files. Existing files are preserved. If a target is
already in use before setup, choose a different folder or move it aside.
To update an existing copy of `app.mjs`, generate a fresh example in an
empty folder and review the changes against your copy.

If setup stops partway through, rerun `cavelon init --framework` in the
same folder to complete missing files. The example accepts LF and CRLF
invoice text. Existing project files keep their contents.

Validation checks the marker, application file presence and fixture structure. For a mixed project it
also validates the Solution as usual. If the schema is missing, validate
once online with the personal login. The test uses the built-in comparison
on the local data, without executing project code. It simulates converted
text and synchronous webhooks. It cannot certify OCR accuracy, a deployed
Solution or webhook delivery.

| Path | Who compares the amounts | Correct decisions | Simulated Solution runs |
|---|---|---:|---:|
| A | The Solution handles every reference | 10 | 10 |
| B | The application compares integer cents | 10 | 0 |
| C | The application sends exceptions for review | 10 | 6 |

B runs alone until the project contains a Solution. Four totals match, three
differ and three are missing. INV-005 has an order of EUR 980 and an invoice
of EUR 1,080. Its signed difference is 10,000 cents. A missing or unreadable
total has a null difference. An ambiguous reference requires manual review
before sending anything to a webhook. Use the per-case JSON decisions to
locate an unexpected result.

## Add a Solution in the same folder

Use a test tenant you are allowed to work in. Check the slug first. Normal
CLI setup can create a draft for an unknown name.

```sh
cavelon login --instance https://cavelon.example.com --tenant acme
cavelon whoami
cavelon harness list
cavelon init --harness invoice-review
cavelon pull
cavelon validate
cavelon framework test
```

For both from the start, use `cavelon init --framework --harness invoice-review`.
For a Solution you already maintain, use only `cavelon init --framework`.
The example stays outside `package/` and `tests/`. Pull, preview and confirm
the Solution as usual. Test its actual behavior separately in a test tenant.

## Set up access for an application call

Use your personal login for discovery, permissions and Solution work.
A tool or search key used as the main login can receive HTTP 403 on
metadata before a request starts. Restore your personal login first.

```sh
cavelon api list --tag Framework
cavelon api describe framework_doc2md
cavelon framework login framework.tools.doc2md
cavelon api --framework framework_doc2md --file file=invoice.docx
```

Run login yourself. Enter a key only at the hidden prompt or pipe it from
a password manager with `--token-stdin`. Framework keys and signed proofs
require the system keyring. The kit never uses a file fallback for them.
If the keyring is unavailable, unlock it and unset `CAVELON_CREDENTIAL_STORE=file`.
Use `framework logout <scope-or-proof>` to remove any legacy entry from the
private credentials file before signing in again. Logout checks both stores
independently. If either still has the entry or cannot be checked, logout
reports `framework_logout_incomplete` (exit 5) with the status of each store.
If the instance or the personal login cannot verify the account, any saved
entry stays in place. Restore access, sign in as the same person in the same
tenant and retry Framework logout. Keep config and cache directories outside
the project. Each entry belongs to
the instance, verified tenant, personal user and named scope or proof.
Use one dedicated key per scope you need. Storing a key does not test its
permissions. The instance decides on each request. Never paste credentials
into CLI arguments, project files, chat, logs or MCP inputs.

For signed search, store the key with `cavelon framework login framework.search.read`
and the separate short-lived reader proof from your authorized host with
`cavelon framework login X-End-User-Token`. Renew expired proofs the same
way. Use `cavelon framework logout X-End-User-Token` after testing and
`cavelon framework logout framework.search.read` to remove that key.
Do this before logging out of the personal account. Local removal does
not revoke credentials at the issuer.

## Operation coverage

Every row uses `cavelon api --framework <operation>` or MCP `api` with
`framework: true` and the same operation name. Inspect the published
schema with `cavelon api describe <operation>`. Only tagged operations
matching the supported contract are eligible. The personal login supplies
metadata. Only the scoped service request carries the key and any proof.

| Operation | Key scope | Additional inputs |
|---|---|---|
| `framework_doc2md` | `framework.tools.doc2md` | `--file file=invoice.docx` |
| `framework_ocr` | `framework.tools.ocr` | `--file file=scan.png` |
| `search_knowledge_base` | `framework.search.read` | `kb_id`, JSON query, stored `X-End-User-Token` |
| `open_framework_passage` | `framework.search.read` | `kb_id`, `doc_id`, `version`, `content_hash`, `text_sha256` from the hit and stored `X-End-User-Token` |
| `place_order` | `framework.orders.write` | `external_ref` and `--body @manifest.json` with the assigned profile and direct uploads only |
| `get_order_by_ref` | `framework.orders.write` | `external_ref` |
| `submit_order_item` | `framework.orders.write` | `external_ref`, `--file content=guide.pdf`, `--body @item.json` containing a `metadata` field |
| `get_order_preparation` | `framework.orders.write` | `external_ref` and optional paging parameters |
| `framework_read_run` | `framework.runs.read` | `harness_id`, `run_id`, stored `X-Solution-User-Token` |
| `framework_read_artifact` | `framework.runs.read` | Same as run plus `artifact_id`. Use CLI `--output result.bin` for binary data |

Pass parameters as `name=value`. Use project files and choose a new output
path. For a delivery, inspect the manifest and check the existing order by
reference before retrying. For binary responses MCP cannot save files.
The CLI preserves the bytes with `--output`. The run bridge reads existing
results only. To start a Solution, use a configured trigger.

### Request page diagnostics

The optional `diagnostics=true` query parameter requires a platform that
publishes and returns page diagnostics. Check `cavelon api describe` or MCP
`api_describe` for `framework_doc2md` and `framework_ocr` before using it.

```sh
cavelon api --framework framework_doc2md diagnostics=true --file file=invoice.pdf
cavelon api --framework framework_ocr diagnostics=true --file file=scan.png
```

In the MCP `api` call, use `params: ["diagnostics=true"]` and
`file: ["file=invoice.pdf"]` for the doc2md example. Each upload has one
multipart field named `file`. Omitting the parameter preserves the usual
`format`, `text` and `pages` response. When supplied by the platform,
`diagnostics` adds a document `status`, per-page `page_status` and
`warnings`. Page numbers are one-based. A warning with `page: null`
has no page location. Complete coverage does not guarantee text or digit
accuracy.

On HTTP 409 with `error.details.reason_code` set to
`restored_work_review_required`, pause tool submissions. Contact the
installation operator with the request ID and wait for confirmation that
new work is admitted.

### Deliver a collection

For known delivery refusals, CLI and MCP expose `error.details.order_code`
and a correction matched to the operation, HTTP status and code. Diagnostic
messages come from the kit. Unknown codes leave the generic HTTP guidance
in place.

Use the exact `external_ref` and profile assigned to your Framework delivery
key. Supply a full or increment manifest with the assigned `profile`. Send
items directly. Omit retrieval, callbacks, references, privacy transfer and
redaction directives. The general catalog also covers personal calls, so its
schema alone cannot check the key binding. See `guides/framework-orders.md`
in the [offline handbook](framework-examples.zip) for the complete manifest
and fingerprint calculation.

On `place_order`, HTTP 202 means the target was accepted or is being
prepared. HTTP 200 means the target was already reached. Check the report
for its state and `chat_ready`. For each requested upload, put the entire
manifest item in the `metadata` field of `item.json`. Include `document_id`,
`ordnungsnummer`, `version`, `path`, `media_type` and `checksum` (the
`sha256:` prefix and the hex digest of the exact file bytes). Keep those
values identical to the accepted manifest. Send the original bytes with
`--file content=guide.pdf --body @item.json`. An agent's upload preview
includes the file SHA-256. When a person needs to run the command in a
terminal, keep the generated `--file-sha256` argument. The CLI checks the
digest and sends the bytes it checked. A changed file stops the upload
(exit 4) and requires a new preview.

A successful `submit_order_item` returns HTTP 202 with an
`OrderItemAccepted` body such as `{"document_id":"Guide"}`. The item is
staged. CLI and MCP return the body and also accept an older HTTP 200.
Check progress with `cavelon api --framework get_order_by_ref external_ref=library`
or MCP `api` with `{"framework":true,"operation":"get_order_by_ref","params":["external_ref=library"]}`.
In `get_order_preparation`, `documents[].received: true` confirms matching
bytes even before activation. Only explicit `false` indicates that the target
has neither matching stored bytes nor an upload awaiting confirmation.
If the field is absent or null, compare the accepted fingerprint, check your
upload records and read preparation again before resending.

During reconciliation, read `work_hold` from `get_order_by_ref` and
`documents[].receipt_hold` on every page of `get_order_preparation`.
If either reports `restored_work_held`, leave open receipts as they are and
pause every upload for that order, including items with `received: false`.
Ask the installation operator how to proceed with the held work. Admission
of new work can leave these holds in place.

After a lost response or HTTP 503 `storage_unavailable`, check the target
with `get_order_by_ref` and the receipt with `get_order_preparation`.
CLI and MCP report `error.details.order_code` for this refusal and derive
`error.details.retry_after_seconds` only from a valid positive integer
`Retry-After` header. Wait at least that long. If the delay is missing or
invalid, check availability with the operator. The kit never retries for you.
An identical upload for the current target can resume storage or reuse a
confirmed receipt, even before activation.

### Reading and preparation

`incomplete` is a terminal order state. Use `chat_ready` for current chat
availability and inspect `failed_items` and `completeness` for gaps. On
instances that check every stored part, a document can appear in
`failed_items` because one part failed, even though its readable parts
were published. A historical `completed` state records the order's outcome
at the time. Check current findings for `item_unavailable` and the part
counts. Ask a KB operator to reconvert the stored original if a part is
missing. A new delivery of identical bytes can reuse the existing document.

`get_order_by_ref` can report `preparation_hold` with code
`ingestion_budget_exceeded` and `affected_documents`. It counts distinct
current documents identified in reading or summary gaps. An upper-level
summary gap can report zero identified documents. Orders, uploads,
conversion and publication continue, and `state` and `chat_ready` still
describe publication and chat availability. Continue normal delivery.
`work_hold` and `receipt_hold` can require uploads to pause. An older
instance may omit `preparation_hold`.

`reading.reason_code: preparation_timeout` means a model call timed out
while reading a section or continuing a list. A missing code leaves the cause
unknown. On instances with the extended preparation deadline, each model
call has a 60-minute budget including transport retries. The entire preparation
may take longer. Follow the same order while preparation continues.

With permission to view KB findings, use `cavelon kb-order findings library`
or MCP `kb_order_findings`. The summary can identify the timed-out sections
in `reading_incomplete` or the list continuation in `reading_list_cut`.
`summary_incomplete` describes a missing or unfinished document, group or
collection summary. `search_chunks_lost` can indicate clipped or deduplicated
search passages, or reading search pointers that are pending or failed.
Filter by `--kind` or MCP `kind` where the instance publishes the choice.
Where reported, `no_stored_text` identifies a missing input to the first
reading, and `reading_gaps` or `summary_missing` explains an incomplete
summary. A disabled summary reports `not_started` and an existing summary
finding closes on the next collection change. Use `--state closed` or MCP
`state: "closed"` to review closed findings.
For `output_cut_off`, check `detail.reason_code`, `detail.reasons` for group
or collection summaries and `detail.reason` for metadata. Have the profile
administrator [review the affected step](document-processing.md#review-output-limits).
Use `--json` for the complete text and structured details. For budget-stopped
reading or summaries, raise the budget or wait for its reset, then have
an authorized operator preview and confirm `kb-order reprepare-findings`
where supported. Resetting the budget alone schedules no preparation.
When selecting group or collection summaries on supporting instances,
allow for extra model calls. The run can also retry cut-off summaries for
unselected groups and the collection, even on a current profile.
If a selected group or collection hit the budget, the run can also
retry other budget-stopped groups and the collection.

### Delivery references

Use the same reference as the upload. A 404 with `unknown_knowledge_base`
appears as `framework_not_found` with `error.details.order_code` in both clients.
If `error.details.reason_code` is `order_resource_disabled`, check the
external reference first, then the tenant's **Knowledge base orders**
setting. The by-reference response can cover either cause.
An unbound reference can return only `{"detail":"Collection not found"}`
on placement, status or upload. Check the key binding and exact reference
without assuming that the collection exists. Preparation adds the profile
error with `error.reason_code` set to `not_found`. CLI and MCP expose this
known value as `error.details.reason_code` and omit private server messages.

## MCP

Call `init` with `{"framework":true}`, then `validate` and `framework_test`.
Use the same `solution_dir` for every call. For a service request, first
call `api_list` with `{"tag":"Framework"}` and `api_describe` with the
operation name. For example, an authorized search through `api` takes

```json
{"operation":"search_knowledge_base","framework":true,"params":["kb_id=notes"],"body":"{\"query\":\"maintenance\"}"}
```

A person sets up local access outside the agent. Review the normal preview
for changes, including file uploads. Respect `needs_person` and the exact
confirmation token. Never retry a change automatically.

## Use HTTP without installing the kit

Copy the generated `app.mjs` into a trusted Node.js 20.3+ backend and import
its `checkInvoice` function. It uses standard fetch, FormData and Blob.
Pass a trusted HTTPS origin without a trailing slash, a verified order in
integer cents, document bytes and a dedicated conversion key supplied by your
secret manager. Set `documentType` to `pdf` for doc2md or `png`, `jpg` or
`jpeg` for OCR. The default `docx` retains the controlled DOCX workflow.
For a paginated source with a known count, pass it as `expectedPages`.
A missing or different count requires manual review.
For B omit the optional trigger settings. For C use a
synchronous JSON webhook with secret-header authentication and configure
its idempotency path as `event_id`.

```js
import { checkInvoice } from "./app.mjs";

const decision = await checkInvoice({
  origin, reference, ordered, document, documentType: "pdf", key: conversionKey,
  trigger: triggerId, secret: webhookSecret, eventId: invoiceVersionId
});
```

The example requests diagnostics once per conversion. With PDF and images,
it returns `manual` for missing, partial, unknown or inconsistent coverage,
even when the extracted total looks right. Complete coverage can include
a genuine blank page. A controlled DOCX can use the legacy Markdown response
with `pages: null`, or the same response with `not_paginated`, no page
entries and no warnings. An HTTP refusal returns `manual` without retrying.
Review manual cases against the source before progressing. Complete page
coverage does not guarantee text or digit accuracy. The example never pays
or approves invoices.

The example sends only the event ID, reference and signed difference to
the webhook. Supply an immutable ID per invoice version. The response must
be completed and synchronous with matching `reference`, `decision` and
`delta` in `result.structured_output`. On a timeout, duplicate or invalid
reply, keep the case open and reconcile the existing event before any retry.
The webhook secret belongs only to the backend. The parser expects the
controlled invoice layout for every document type. The title and total can
start with one to six Markdown heading markers followed by a space. The
parser requires exactly one line beginning with `Total EUR` after the
optional prefix. The amount must fill the remaining line and include two
decimal places. A second such line leaves the total unresolved even when
that line is empty or unreadable.

## Troubleshooting

For a failed service call, use the HTTP status and the request ID to ask
the operator for help. The CLI and MCP show the ID when the instance returns
its UUID in `X-Request-ID`. In JSON, look for `error.details.request_id`.
The kit keeps server messages and document content out of the error report.
It does not retry the operation automatically. Framework uses the common
CLI exit codes, also exposed as `error.exit_code` in MCP. Missing resources
(404) exit 1, conflicts (409 or 412) exit 4, and validation responses
(400 or 422) exit 3. Authentication or permission refusals (401 or 403) exit 7. Rate limits
(429) and server errors exit 8.

| Symptom | Next step |
|---|---|
| No project or missing fixtures | Run `cavelon init --framework` at the project root. Restore malformed files from version control. |
| No OpenAPI, missing tag or incompatible route | Check `cavelon status` and ask the operator to publish the current contract and route. Stay with the offline test meanwhile. |
| Personal access or principal unavailable | Check `cavelon whoami` and the tenant selection. The instance must identify the user and tenant through `/api/v1/meta/principal`. |
| 202 on `submit_order_item` | The upload was accepted. Check `get_order_by_ref` for progress before using the collection. |
| 401 during a service call | Check expiry and revocation of the service key and any required proof. Renew only the affected entry. |
| 403 on `models list` or `models_list` | Standalone Framework calls do not require model administration. For an agent in a Solution, ask a Tenant Owner or Builder with `agents.manage_llm_config` to verify its model. |
| 403 during a service call | Check the tenant grant, key scope, resource binding and user permissions with the operator. |
| 404 with reason code `order_resource_disabled` | Check the external reference first. Then run `cavelon api read_capabilities --json` with the personal login and check `kb_order_profiles.preparation_enabled_for_tenant` for the target tenant. |
| 404 with `unknown_knowledge_base` and no reason code on status or upload | Check the external reference, the key binding and whether the first order was accepted. |
| Other 404 or 405 after discovery | Verify routing and visibility. A 404 alone does not establish whether a resource exists. |
| 409 with `restored_work_review_required` | Pause submissions and contact the installation operator with the request ID. Wait for confirmation that new work is admitted. For uploads, reconcile the order and receipts first. The kit reports `error.details.reason_code` for tools and `error.details.order_code` for uploads. |
| 409 with `restored_work_held` on upload | Leave the receipt open and pause uploads for the order. Ask the installation operator how to proceed with this work. Include the request ID, order reference and item ID. The kit reports `error.details.order_code`. |
| 409 with `tenant_capacity_exhausted` on upload | The upload would exceed the tenant's storage limit. Pause uploads and ask the installation operator to resolve the quota. Include the request ID. Once capacity is available, check the order with `get_order_by_ref` and the receipt with `get_order_preparation` before deciding whether to resend. The kit reports `error.details.order_code`. |
| 409 with `tenant_capacity_exhausted` on `place_order` | The order request would exceed the tenant's capacity. Do not resend until the installation operator has resolved the tenant's capacity. Include the request ID. The kit reports `error.details.order_code`. |
| 409 with `item_not_in_manifest` | Check the target with `get_order_by_ref`. Compare the document ID, version, checksum and media type with the accepted manifest. |
| 409 with `unexpected_predecessor` | Check the reference. Omit the predecessor and removals for an initial full order. |
| 409 with `missing_manifest` | Stop and ask the operator to recover the accepted manifest. |
| 409 with `expected_fingerprint_required` or `expected_fingerprint_mismatch` | Read the accepted target and review the changes before setting `expected_fingerprint`. |
| Other 409 | Read the accepted order or current resource again before deciding on a new request. |
| 422 with `checksum_mismatch` | Compare the checksum of the exact file bytes with the accepted manifest. |
| 422 with `invalid_delivery` | Check the assigned profile and remove unsupported fields. Use direct uploads. |
| 429 | Wait at least the number of seconds in `error.details.retry_after_seconds` when supplied. Check the existing order before resubmitting a delivery. |
| HTTP 422 (exit 3) on doc2md | The converter could not read the document. Check that the input opens and meets the converter's limits. |
| HTTP 503 (exit 8) on PDF doc2md | The conversion service is unavailable. Ask the operator to check conversion capacity and the API's offline PDF models, including any `DOCLING_ARTIFACTS_PATH` override. The same status applies with or without page diagnostics. |
| 503 with `storage_unavailable` on upload | Observe the reported delay when available. Check `get_order_by_ref` and `get_order_preparation` before deciding whether to resend. |
| Unsupported operation | Inspect the instance guide and use its documented integration. Never substitute a personal credential for a service key. |
| Uncertain delivery | Check the order by reference or reconcile the webhook event with the operator before resubmitting. |
