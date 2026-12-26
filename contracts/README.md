# Contract snapshots

The kit's tests run against what a Cavelon instance publishes, never against a
live instance. Each folder holds one instance version's published contracts,
and the fake server in `cli/test/` serves them.

## Framework API

The kit OpenAPI snapshot comes from the unreleased ChatFlow merge
[`2bbc44063`](https://github.com/goodguys-gmbh/ChatFlow/tree/2bbc44063d8bcc95e5f930db3e428e3a0d1e54aa).
The full catalog has 1,345 operations and 1,667 schemas. The Framework
catalog has 10 operations and 42 schemas. The kit trim contains 188
operations and 447 schemas. To reproduce it from the kit root, set
`CHATFLOW` to the ChatFlow repository and run

```sh
mkdir -p cli/build
git -C "$CHATFLOW" show 2bbc44063d8bcc95e5f930db3e428e3a0d1e54aa:docs/openapi.json > cli/build/framework-openapi-source.json
node cli/scripts/trim-openapi.mjs cli/build/framework-openapi-source.json cli/build/framework-openapi.json
cmp cli/build/framework-openapi.json contracts/cavelon/openapi.json
```

The upload operation publishes structured 503 with `Retry-After` in positive
integer seconds. On older servers and for pending storage confirmation, a
missing `received` indicates unknown receipt. Reconcile before resending.
A missing `reading.reason_code` means structured evidence is unavailable.
The optional `preparation_hold` reports a recorded gap in the published
collection while deliveries continue.
The converters publish optional page diagnostics. Variable PUT publishes
`If-Match`, `If-None-Match` and 412.

The offline package `docs/framework-examples.zip` comes from ChatFlow
[`c7b363a45`](https://github.com/goodguys-gmbh/ChatFlow/tree/c7b363a45e8d4873a2efa085376a8af1a109b584)
and has SHA-256
`3c7890147b6c1e68672ce73758b19662d9f9dcb67185212a10d5d0d973982e3a`.
The archive includes the API Keys and Auth chapter from the same source.
Generate the ZIP from a clean export of `c7b363a45` using Python
3.11.16 on Linux x86_64 and the checked-in PDFs in
`examples/framework/guides/` with
`python -B scripts/package_framework_examples.py --zip --from-image framework-examples.zip`.
Run `python -I -B -S verify.py` from the extracted archive and use
`(cd docs && sha256sum --strict -c SHA256SUMS)` for the direct PDF downloads and examples ZIP.
Both direct PDF downloads are dated 2026-12-23 and match their copies in the ZIP.
Both PDFs are byte-identical to the files at the merge. The checked-in
Developer Guide attachment remains at ChatFlow 2026.12.8
(`17e5ce96c4b51e32a1842f9629e62d42586aa85f`). The ZIP's standalone
`framework-openapi.json` matches the merge byte for byte. The generated
handbook also takes changes to the API Keys and Auth, Deliver and Restore
a Document Collection, and Framework Search chapters. The multipart refresh
updates the KB order round-trip chapter, the HTML handbook and the ZIP's
inventory. Both PDF guides and the Framework OpenAPI are byte-identical
between the two merges.

Both result reads require the Solution user header. The snapshot keeps the
key list bindings and personal and delivery variants on shared order routes.
Upload returns 202 with `OrderItemAccepted`. The order, status and upload
routes describe 404 with `OrderError` or `OrderReferenceNotFound`. Preparation
uses `OrderError` with the profile fields. On refresh compare methods, paths, scopes
and proofs with `docs/framework-openapi.json` in ChatFlow and
`cli/src/framework-access.ts` in the kit. To simulate a pre-Framework
instance, first restore the 2026.12.8 replacements below, then
`cavelon-pre-framework/openapi-changes.json`, then the older replacements.

## `cavelon/`

The Built-in Tools, KB Management API, KB Order Round-trip and source-system
sync tutorial pages were rendered and scrubbed from ChatFlow `c7b363a45`.
The full and Framework OpenAPI files and the error catalog, package v3 and
order profile publishers produce the same contracts as `2bbc44063`.

The error catalog and the Ordered Knowledge Bases and KB Management API
pages come from the merge's offline publishers. The catalog revises the
`collection_profile_current` hint. The profile schema and the v3 package
schema are byte-identical after scrubbing. Compared with 2026.12.8, the
trim also takes two changes already present in the merge's parent.

- `StructuredKBConfigResponse` publishes `max_upload_file_size_mb`.
- `UploadDefaultsChange.max_file_size_mb` drops its static
  maximum of 100.

Restore `cavelon-2026.12.8/openapi-changes.json` and the saved
`collection_profile_current` catalog entry to test the older contract.

The profile schema updates were first published offline at ChatFlow
[`6f9cff786`](https://github.com/goodguys-gmbh/ChatFlow/tree/6f9cff7860460a04e1624d51e02defd7a39d05dd).
The schema publishes `profile_index_list_not_read` and the capabilities mirror
its version. The save refusal still uses HTTP 422 and `profile_index_invalid`.
The profile schema also publishes optional `applied_limit` and
`applied_limit_contract_starts_at` on the knowledge-base count. The fake
can serve the earlier 2026.12.8 profile schema and behavior.

The error catalog includes `precondition_failed` and the revised hint for
`collection_profile_current`. The KB order profile publisher includes
`sign_in_method_not_allowed` as an HTTP 403 reason. The profile document and
capabilities carry the same schema version. The API Keys and Auth and
Settings pages cover tenant sign-in methods, and the index links to
Dashboard Single Sign-On. The dashboard sign-in operations are outside the
trim. The v3 package schema matches the 2026.12.6 snapshot byte for byte and
the format level stays 11. Use `PYTHONHASHSEED=0` with the offline publishers
to reproduce the package schema's definition order.

| Snapshot | SHA-256 |
| --- | --- |
| `openapi.json` | `86c653903e95e293865413850b42c14b6317d811f3baafeb842e3b9b37bf12c1` |
| `meta-error-catalog.json` | `9706c62e452ab9bbdb0895775879d3e7ad634206775d2fa2afece244cc8400f0` |
| `meta-package-schema-v3.json` | `1a9ea4d2642ac1592af748af294a0f4acad0740fdbd2ae9783ad5ca961059e9a` |
| `order-profile-schema.json` | `c8a53ada104e0a032d6250b4943c393fb55b284cf8e7c01f711544f386ad985e` |
| `meta-capabilities.json` | `d3ddc06ba5946add24c31a91f9416773dc202d6c00d06b42f81d8ac153cb0b41` |

From `contracts/cavelon/`, the following command gives
`f01b7491bc1f4d0a55271494ab18005dc4fdebb001f488129109c2affaaef90a`.

```sh
sha256sum openapi.json meta-error-catalog.json meta-package-schema-v3.json order-profile-schema.json | sha256sum
```

The historical snapshot for ChatFlow `83e37da57` on 2026-12-21 gave
`aca28693ebd9efab5f0fa136ed60f3e6cb2fea794d297034e86f50e774c4913e`.

For the 0.4.0 release against ChatFlow 2026.12.6, the same command gave
`586c2619a56b4142018c2586c670b8af09b9c4fb676b8b38489ec4826f34ad9f`
with 181 operations and 415 schemas.

On 2026-12-20 the kit trimmed the OpenAPI offline from ChatFlow
[`9512ac6d2`](https://github.com/goodguys-gmbh/ChatFlow/tree/9512ac6d2).
The research guide preview now publishes its read-only marker and
`GuidePreviewResponse` including `effective_descriptions`. The offline v3 package
schema publisher produced the same schema and version after scrubbing. The exporter now counts an explicit guide key even
when null or empty. Restore `cavelon-bfa7c7ada/openapi-changes.json`
before the older replacements below.

On 2026-12-20 the kit refreshed the selected OpenAPI, v3 package and
profile schemas, profile version in capabilities, error catalog and KB
orders page offline from ChatFlow
[`bfa7c7ada`](https://github.com/goodguys-gmbh/ChatFlow/tree/bfa7c7ada).
The operation set, format level and docs index are unchanged. The profile
schema adds the HTTP refusal `document_processing_failed`. The catalog
adds three preparation stop reasons. To simulate earlier instances, first
apply `cavelon-e4fd4f90c/openapi-changes.json`. The fake restores the
previous schema versions and reason codes, removes the pointer bounds
and omits the pointer property on skill tool assignments.

On 2026-12-20 the kit refreshed the selected OpenAPI, v3 package schema,
capabilities ceiling and KB order docs offline from ChatFlow
[`e4fd4f90c`](https://github.com/goodguys-gmbh/ChatFlow/tree/e4fd4f90c).
Level 11 carries research guidance and tool description edits. The preview
uses POST without a published read-only marker. The profile schema and error catalog are unchanged.
Restore `cavelon-d3172d898/openapi-changes.json` before the replacements
below. The fake also restores the level-10 package schema and capabilities.

On 2026-12-20 the kit refreshed the trimmed OpenAPI, profile and v3 package
schemas, capabilities profile version, error catalog and the KB order, KB
Management API and Built-in Tools pages offline from ChatFlow
[`d3172d898`](https://github.com/goodguys-gmbh/ChatFlow/tree/d3172d898).
The operation set and format level are unchanged. The profile schema and
package definitions advertise the two reading pointer settings independently.
For earlier instances apply the `cavelon-238f049ae/` OpenAPI replacements
first. The fake restores the earlier profile and package versions and omits
the new package properties, local marker and index error.


On 2026-12-20 the kit took the trimmed OpenAPI from ChatFlow
[`238f049ae`](https://github.com/goodguys-gmbh/ChatFlow/tree/238f049ae)
(unchanged on main at `5872e66a8`), the profile publisher's schema and
capabilities version, the package profile warning and the updated KB order,
KB Management API, limits and configuration pages. The error catalog and
operation selection are unchanged. The preparation POST now documents 200
for previews, 202 for acceptance and the structured refusals separately.
The judge returns an operation ID on 202. `cavelon-71f504ea2/` preserves
the earlier M5 profile and OpenAPI differences. Apply these before the M4
replacements when reconstructing M4.

On 2026-12-18 the M5 snapshot was generated offline from ChatFlow
[`71f504ea2`](https://github.com/goodguys-gmbh/ChatFlow/tree/71f504ea2).
The checked-in `docs/openapi.json` was trimmed to the kit operations.
The profile publisher supplied `document_schema()` and its version in
capabilities. The offer still lists the same operations. The
`instance_meta` publishers supplied the error catalog, v3 package schema
and capabilities with the existing development version, phase, tenant flag
and limits. The package ceiling is now 10 and a knowledge base can report
`extractor_omission: "retired"`. The docs corpus renderer supplied the
snapshot pages and tenant index with the connector and billing pages
visible. The results were scrubbed as below.

The preparation POST previews with HTTP 200 and accepts with 202. Its
published 200 schema also permits an acceptance. Idempotency and validation
errors can carry only the profile error envelope without a preparation
reason. The judge route returns the findings on 202 and records the run ID
only in the audit. The fake follows those handlers while the snapshot
preserves the published schemas.

`cavelon-m4/` keeps the previous profile and meta contracts, docs index
and KB order pages from kit commit `91857cc`. Its `openapi-changes.json`
contains the previous values of changed paths and component schemas, with
null for each addition to remove. Apply those replacements to the trimmed
M5 document before simulating older releases. This keeps the M4
`include` choices, refusal shapes and profile schema independent of M5.

On 2026-12-18 the OpenAPI snapshot took the reader header and 401 updates
for the selected KB reads from ChatFlow main (`1487ceffe`), using the
trimmed OpenAPI before and after the reader search fix. The error-catalog
snapshot takes `reader_authentication_required` from the catalog publisher
at the same revision. The KB routes currently return reader 401s with a
`detail` field only.

On 2026-12-16 the checked-in OpenAPI from ChatFlow main
(`19ae22053`, including M4 at `961f4f8af`) matched the OpenAPI generator and
was trimmed and scrubbed as below. The selection includes the profile list's
`include=version` and access and collection fields, profile and managed-resource
refusals, the owner in harness details, and the optional preparation evidence.
The profile schema and the package schema's `kb_orders` marker come from their
publishers at the same revision. The profile schema version updates the
capabilities offer. The error-catalog publisher still emits the same catalog.
`cavelon-m3/order-profile-schema.json` holds the previous profile schema, and
the fake can omit the M4 fields, parameters and refusals.

On 2026-12-16 the docs index and the pages linked from the KB order guidance
were rendered from ChatFlow main (961f4f8af) with its docs corpus publisher,
ahead of deployment. The tenant index keeps Database Connector pages visible
for the connector tests. Configuration Reference is served to the fake
server's platform readers.

On 2026-12-15 the OpenAPI was refreshed whole again from the instance's main
branch (31addcaf7) after its third KB order release (M3). The selection adds
the profile schema route, the order settings read and PATCH and the
preparation state of a collection by external reference; the existing profile
writes now take `dry_run` and the create an `Idempotency-Key`. The
capabilities take the instance's `kb_order_profiles` block (schema version and
path, the operations it offers, and whether preparation is on for the tenant),
generated by its publisher. `order-profile-schema.json` is what
`GET /api/v1/knowledge-bases/order-profiles/schema` serves: the save body's
JSON Schema with the published reason codes (`x-reason-codes`). The error
catalog is unchanged. The fake server still plays M2, M1 and M0, which publish
none of these.

On 2026-12-15 the OpenAPI and the error catalog were refreshed whole from
the instance's main branch after its KB order profile release (M2). The
OpenAPI generator matched the checked-in full reference. The selection adds
the order-profile list, create, remove, document read and save, and schema
propagation, the order list, detail and manifest, the latest order by
external reference, a knowledge base's order binding, and the tenant PATCH
with `kb_orders_version`. Because the trim is whole, the snapshot also takes
main's changes to existing operations and schemas since 2026-12-05, and its
operations are now in the trim's canonical order. The error catalog comes
from the instance's publisher. The profile routes' own codes (`profile_*`)
are not in it yet, and its `profile_unknown` names a test suite's run
profile. Package schema and capabilities are unchanged. The scrub keeps
`PKCS#12` and leaves an unchanged file untouched, so a large integer keeps
its digits. The trim now scrubs the instance's `x-cavelon-*` texts too.

On 2026-12-05 the merged instance source emitted its OpenAPI, v3 package
schema, package capabilities and error catalog. The OpenAPI generator
matched the checked-in full reference byte-for-byte. The selection covers
the optional reasoning read diagnostic, available-model list, export query
ceiling, stored citation and reader history passage fields, and the document
passage operation with its response schemas. The v3 schema supplies the
registry mapping's required fields and bounds and the level-8 marker.
Document metadata schemas and retrieval policies remain open objects in v3.
The catalog supplies `reasoning_level_not_declared`. New invalid reasoning
writes and metadata schema failures use the existing `config_invalid`.

The read-only Test metadata check showed release 2026.12.1, a level-7
ceiling in capabilities, package schema and export query, and no published
reasoning diagnostic or passage operation. The newer snapshots and local
synthetic fixtures describe the merged source ahead of that deployment.

On 2026-12-05 the merged instance source supplied the KB order and signed
Chat selection contracts. Its generated OpenAPI matched its checked-in
reference. The selection covers the explicit and named-source order schemas
and the end-user header on Chat, Greeting, history, message reads,
continuation and cancellation. The error-catalog publisher supplied
`chat_corpus_binding_required` and `conversation_knowledge_base_mismatch`.
`akt_forbidden` is a runtime refusal documented by the ordered Chat API.
The package format is unchanged. The read-only Test check still showed the
explicit-only order contract and no end-user header on Chat. The new
snapshots come from the merged source.

The compatibility fixture `cli/test/fixtures/explicit-order-openapi.json`
contains the order operation and its referenced schemas, trimmed from the
published OpenAPI immediately before named sources were added. It includes
the predecessor's write-only retrieval token annotation. A separate local
test removes the annotation to exercise the kit's fallback.

On 2026-12-03 the served 2026.12.0 OpenAPI and v3 package schema supplied
the reasoning contracts for tenant registry reads and writes, platform
preset models and package model entries. The optional Boolean defaults to
false. The package schema constrains true to the OpenAI effort format.
The capabilities, export query and package schema already publish level 7.

On 2026-12-03 the published OpenAPI, v3 package schema, capabilities and error
catalog supplied the outbound client certificate contracts. The selection covers
metadata reads, person-only writes and secret input markers, MCP and webhook
discovery requests, callback configuration and import preview target needs.
The advertised ceiling is 7. Certificate references require level 6.

On 2026-12-01 the export query ceiling, the capabilities format level and
the v3 package schema were refreshed from ChatFlow main ahead of its Hub
release. The v3 schema takes the level 5 marker and manifest description,
`PackageSourceURL.discovery_context` and its `DiscoveryHistory` definition
from the schema publisher. The error catalog takes
`duplicate_web_source_target` from its package blocker entries. The Regression
Testing page takes the Causes paragraph under Quality reports.
[Published OpenAPI and generators at 39585a8](https://github.com/goodguys-gmbh/ChatFlow/tree/39585a8f8bdb333be2bbcb04750cd1fa165db213)

On 2026-12-01 `AgentRunResponse.steps_with_error` was selected from
[ChatFlow's checked-in OpenAPI](https://github.com/goodguys-gmbh/ChatFlow/blob/0ff85b95a91362cbaf76f813eabeac7059e8e5cc/docs/openapi.json).
The run list and detail GETs populate the count, including steps whose error
edge the run followed (ChatFlow #7450 and #7495). Other routes returning the
same model leave the default zero.

On 2026-12-01 the export's `format_level` query parameter and the
`PackageVersions` OpenAPI component were selected from ChatFlow's checked-in
`docs/openapi.json`, with prose removed. The capabilities and v3 package
schema publishers (`instance_meta.py` and `package_schema.py`) both report
level 4 at this revision. The two optional `PackageManifest` fields were
generated from its Pydantic definitions in `agent_graph_package.py`. The
level-4 Approval config takes `edit_schema` from the same revision of
`agent_graph_rules/node_config_schema.py`.
[ChatFlow source at 0ff85b9](https://github.com/goodguys-gmbh/ChatFlow/tree/0ff85b95a91362cbaf76f813eabeac7059e8e5cc/app/services)

On 2026-12-01 the OpenAPI snapshot took `MetaPrincipal.withheld_surfaces`,
`MetaPrincipal.withheld_operations` and their `WithheldOperation` schema
from the checked-in OpenAPI of goodguys-gmbh/ChatFlow#7655 (merge commit
`0ecabd15a0d30463c0a0437a9f2b9be4dc3b9a20`), with prose removed.
The published entry calls its nullable operation identifier `operation`.
The kit matches its method and path. The fake server can omit either list.

On 2026-12-01 three fields of the v3 package schema were selected from the
instance's schema publisher, `app/services/package_config_schemas.py`.
The webhook and email_received trigger definitions use the published
[`_document_handling()`](https://github.com/goodguys-gmbh/ChatFlow/blob/a7f2ef8f0ff5bca8c40fd60bd9da08f7bac8ed19/app/services/package_config_schemas.py)
from ChatFlow #7427. The Save Document step's `kb_name` comes from
[`_ACCEPTED_NODE_KEYS["document_save"]`](https://github.com/goodguys-gmbh/ChatFlow/blob/bd0fe55286039e344a68f9db078cc87242d1aecb/app/services/package_config_schemas.py)
in ChatFlow #7489.

On 2026-12-01 four entries in `meta-error-catalog.json` were selected from
the [source of the instance's `/meta/error-catalog` at ChatFlow #7562](https://github.com/goodguys-gmbh/ChatFlow/blob/8a1566ce453c9a4c013c39c6fd637d318bf4fa8a/app/services/instance_meta.py#L197-L227).
The package entry `web_source_kb_not_in_package` comes from
`agent_graph_package.PREVIEW_BLOCKER_CODES`. The catalog reads the registered
rules in `agent_graph_rules/rules/filing.py` and `experience.py` for
`filing_tool_without_knowledge_base`, `learning_agent_outside_workflow` and
`learning_agent_without_approval`. Both Experience codes share the published
rule's explanation and hint. The usual snapshot scrub keeps the first
paragraph of each rule's explanation.

On 2026-11-30 `PackageAgent.experience_config` in the package schema was typed
as instance release 2026.11.19 publishes it (goodguys-gmbh/ChatFlow#7525): an
object without other keys, `enabled`, `scope_path` (at most 200 characters,
the `$.run_state.`/`$.trigger_payload.` root pattern) and `focus` (at most
500), or null. Everything else stays as recorded.

On 2026-11-26 the Experience contracts were selected from the instance's
source on ChatFlow main (goodguys-gmbh/ChatFlow epic #7154), without running an
instance: `TestRunCreate.experience` (`on`, `off`, `waiting`) and
`TestRunBrief.experience`, without prose, and `PackageAgent.experience_config`,
an open object like the other agent configs. Everything else stays as
recorded. The fake server records the choice in a run's `config` and, when a
test sets `runExperienceStamp`, the stamp's `experience`; by default it plays an
instance older than Experience, whose runs record neither, and a test edits the
OpenAPI to drop `experience`.

On 2026-11-11 the capacity-limit contracts were selectively refreshed from the
instance build of goodguys-gmbh/ChatFlow#6507 (its OpenAPI generator, without
running an instance): the five capacity fields of `TenantDetailResponse` may
be `null` (no limit), the `knowledge_bases`, `agents` and `tools` rows of
`TenantQuotaUsage` take any field (a `null` limit, `change`, `zero_means`),
and `LimitChange`/`QuotaChange` take `null_means`. The capabilities'
`tenant_quotas.changes` take the five capacity changes as that build publishes
them for a tenant not on Processing-Step terms. Everything else stays as
recorded. The fake server also plays an older instance without any of it
(`capacityContract: false`), which publishes no capacity change and says
nothing about a row's 0.

On 2026-11-10 the run-batch contracts were selected from an unreleased
instance build's own OpenAPI generator, without running an instance:
`GET /api/v1/test-suites/{suite_id}/batches/{batch_id}` with
`TestRunBatchResponse` and `TestRunBatchPass`, `TestRunResponse.batch_id` and
`.batch_operation_id`, and `TestRunSummary` with the counts it references
(`TestRunCaseCounts`, `TestRunTagResult`, `TestRunRepetition`,
`TestRunScoreSpread`). Everything else stays as recorded. The fake server
plays a run outside a batch with both fields null and an older instance
that omits both fields and the batch route.

On 2026-11-02 the response-rule contracts were selectively refreshed from a
running instance: `PackageAgent.response_rules`, `PackagePersona.plain_language`
and the `TextMatchCriterion` shape used by the report-only sentence check.
The OpenAPI takes `GET`/`PUT /api/v1/bot-persona` and the agent list, create,
get and update operations, with their referenced components, trimmed as below;
the four agent operations are added to `kit-operations.json`. Other operations,
package fields, capabilities and catalog entries stay as recorded. The map is
open in the published package schema, so its values are checked by the
instance's import preview, not by a field list in the CLI. The fake server
also plays an older instance without either field, which warns and ignores
them, and models the instance preserving either saved value on omission.
These tests check contracts and transport, not a model's wording.

On 2026-11-02 the run-profile contracts were selected from an unreleased
instance build's own OpenAPI generator, without running an instance:
`TestRunCreate.profile` and `.tags`, and `TestSuiteResponse.profiles` and
`.gate_profile`, without prose. Everything else stays as recorded. The fake
server plays an instance without them (a listing without `profiles`, and an
OpenAPI edited to drop `profile`).

On 2026-10-28 the OpenAPI and the package schema were refreshed whole from a
deployed instance that publishes the engagement rules, the chat turn's
`status` and a test suite's `purpose`: the OpenAPI trimmed as below, with its
version set back to `v0.0.0-dev` and issue references dropped, and the package
schema scrubbed as below. Besides what the notes below select, this takes in
what the instance changed since the last refresh: an agent's `fallback_models`
and `fallback_allows_external`, the guardrail directions `context` and
`tool_output`, a test suite's schedule (`TestSuiteSchedule`, `run_on`), a
webhook trigger's `external_refs_path`, a chat start node's `demo_history`, a
URL source's review word counts, the documents' redaction fields, a
publication's field and text changes and its rollback readiness, the readiness
check's `published` parameter, and the secret names of KB order callbacks. The
error catalog, the capabilities and the docs pages stay as recorded: their
texts follow an instance's settings and public base URL.

On 2026-10-28 the engagement-rule contracts were selected from an unreleased
instance build's own generators (the function behind `/meta/package-schema`
and the OpenAPI generator), without running an instance. In the package
schema, the persona takes the typed `engagement_rules` (four kinds tagged by
`kind`, under `$defs/Engagement*`), `engagement_rules_kinds`, and the
`x-cavelon-live` marks on its live fields. In the OpenAPI it takes
`GraphPublicationMetadata.live_fields`, the export's `engagement_rules_kinds`
parameter, and `POST /api/v1/bot-persona/engagement/preview` with its
`x-cavelon-read-only` mark and its schemas, without prose. Everything else
stays as recorded. Later that day they were checked against a deployed
instance, which publishes them as selected; its OpenAPI also gives the persona
(`BotPersonaSchema`) `engagement_rules` and `engagement_rules_kinds` (see the
refresh above). The fake server also plays an instance without them (open
rule objects, no live marks, no `engagement_rules_kinds`, no read-only mark).

On 2026-10-17 the document-files contracts were selectively refreshed from an
immutable merged instance build, without running an instance. The checked-in
output of its OpenAPI generator supplies KB create/detail/update, document
file list/download, normal document/ZIP download and both person-only release
operations, with their referenced schemas. Existing operations and component
shapes stay as recorded. Processing settings remain open dictionaries; the
instance validates the five table/privacy keys and the names model's registry
entry id. Document status remains a string and can be `held`. The package
schema already preserves the configuration unchanged. Capabilities, error
catalog, unrelated snapshots and defaults stay as recorded. Tests cover the
file metadata against the response schema and an older instance without the
file-list operation; these snapshots do not prove real document conversion.

Also on 2026-10-20 the instance's development contract for solution publication
was selected: four lifecycle routes and their DTOs, import response publication
metadata, optional harness version/draft fields, bound-confirmation marks and
eight publication/rollback error-catalog entries. The OpenAPI and catalog were
generated from the instance's own generators without running a live instance;
only the relevant shapes were selected. These routes are used only when an
instance advertises them, with missing/older metadata remaining unknown.
This records the interface, not deployment or real-person acceptance.

On 2026-10-20 the conversation trace export and optional chat, page-context,
tenant and execution-identity metadata were selectively refreshed from an
immutable merged instance build's checked-in OpenAPI, without running an
instance. The added operation is listed in `kit-operations.json`. This includes
`PageContext.domain`, the chat confirmation/reader binding fields, the force
activation person-only field marker, metadata extraction parallelism and its
published write bounds, database quota usage, and execution-identity steering
metadata. Existing required fields, unrelated shapes and feature defaults stay
as recorded. The export response is an open JSON attachment; the CLI preserves
its original bytes and manifest instead of reconstructing a trace summary.
Snapshot tests do not verify server signatures or prove deployment.

On 2026-10-12 the database connector contracts were selectively refreshed
from an immutable merged instance build, without running an instance.
Only database operations and their referenced schemas, the connector offer,
database catalog entries, query package definitions and the two database
administration pages are taken in. The new draft test-run operation is
listed in `kit-operations.json`. This covers private targets, SSH, Kerberos,
listener redirects, compatible engines, optional Db2 and run-surface evidence.
Connector and credential defaults stay off; older response fields remain
optional in the kit. Snapshots prove interfaces, not database execution or
runtime approval enforcement. The instance's confirmation-unavailable hint
is retained verbatim; where it publishes `write_needs_confirmation`, the
kit adds current path guidance and preserves the source as `instance_hint`.

On 2026-10-08 the database limits were selectively refreshed from the
instance's checked-in OpenAPI and published catalog definitions without
running a live instance: the optional `DatabaseConnectorInstanceResponse.limits`
and its two schemas, the two `max_database_*` fields on the tenant's detail
and limits request, and `database_connection_limit_reached` and
`database_query_limit_reached`. The default capabilities still have the
connector off, so they correctly contain neither database limit entry.
Connector-on fixtures exercise the published `tenant_change` fields and
bounds. Unrelated contract changes stay outside this refresh.

Recorded on 2026-10-04 from an instance with its default settings: every
optional feature off, rate limiting on, a tenant without settings of its own,
no licence entitlement, and an empty billing month. Refreshed on 2026-10-05
from an instance that publishes a test step's criterion shapes (judge criteria
and assertions by `type`), marks secret body fields (`x-cavelon-secret`), and
replaces a same-named document on upload (`replace_existing`); its
capabilities differ from the snapshot's only in settings, so that file stays. The chat
and deactivate operations were added the same day, trimmed from an instance
whose other operations match the snapshot. Later that day `include_tenant_wide`
was taken in on the export's query and the import request, from an instance
that also publishes newer trace, chat, document and readiness fields the
snapshot does not have yet, and then the package schema's `x-cavelon-scope:
tenant` on the six sections that instance marks tenant-wide (`tenant_settings`,
`model_registry`, `model_role_defaults`, `realtime_config`,
`telephony_config`, `kb_orders`); the rest of that schema matches the
snapshot.

Refreshed on 2026-10-06 from an instance build whose database connector was
not deployed anywhere yet, so its contracts were generated from that build's
code without running it: the package schema, the error catalog and the
capabilities from the functions its `/api/v1/meta` routes return, the OpenAPI
from its generator, and the docs index (with the new Database Connectors page)
from its docs corpus, all at default settings (the connector off,
`may_write_queries` false), then trimmed and scrubbed as below. The
capabilities' `limits` need a database to compute, so they stay as recorded on
2026-10-04, and `personal_access_tokens_enabled` and `operations_api_enabled`
stay off as recorded there. The same build also publishes other changes since
the last refresh (an agent's reasoning effort, knowledge base defaults, the
knowledge outcomes in the error catalog), which the snapshot now carries.

Later on 2026-10-06 the OpenAPI was generated again, the same way, from an
instance build whose `/meta/principal` publishes what a credential may really
do: the acting `tenant` (id, name, slug) and `needs_a_person` (the operations
the credential's permissions would allow that a person runs instead). Trimmed,
it differs from the snapshot only there and in `MetaLimits.tenant_quotas`,
which that build may leave out (null).

Refreshed on 2026-10-07 from the instance's main branch with its SQL Server
support, again without running it. The OpenAPI is the reference its generator
writes into the repository (`docs/openapi.json`). With
`GET /api/v1/database-connectors/instance` added to the list, the trimmed
snapshot gains that route (the dialects the instance runs and its egress
addresses). It also gains the connections' `ca_certificates`,
`write_privileges_acknowledged` and `query_enable_refusal`. The error catalog
and the package schema come from the functions behind `/meta/error-catalog`
and `/meta/package-schema`. Only the catalog's database connector codes are
taken in: `write_privileges_unacknowledged`, and the SQL Server wording of
`unavailable` and `forbidden_keyword`. The same build also refuses personal
access tokens on person-only operations (`person_only_operation`, and new
wording for `secret_needs_a_person` and `approval_needs_a_person`), which
changes what `secrets set` may do; that waits for the change that adapts the
kit to it. The build's `model_role_not_configured` waits with it. The package
schema is unchanged; it already named `mssql`. The capabilities differ only in settings
and stay. Of the docs, only the Database Connectors page is taken in (a
paragraph on testing an identity-scoped query as a Chat User). The index and
the other pages changed in parts the kit does not read, and stay as recorded.

On 2026-10-07 the error catalog took three entries from the instance's current
development build, as its catalog defines them: the new wording of
`secret_needs_a_person` (a personal access token cannot set or delete a secret
either) and `approval_needs_a_person`, and the new `person_only_operation`,
from the instance build that refuses every token and key on what a person runs.
The rest of the catalog stays as recorded.

Later on 2026-10-07 the snapshot was refreshed from the instance's next
build, which is not released or deployed anywhere yet, again without running
it: the change that binds a confirmation to a personal access token's exact
guarded request on the server. The OpenAPI is the reference that build's
generator writes (`docs/openapi.json`), trimmed with `POST /api/v1/confirmations`
added to the list; against the snapshot it differs only in that route, its
`Confirmation*` schemas, `MetaCapabilities.confirmations`, and
`x-cavelon-confirmation`, `x-cavelon-confirmation-when` and a `428` response on
the six guarded operations. The capabilities gain `confirmations` as that
build's `/meta/capabilities` returns it at its default settings (`enforced`
true), and the error catalog its four `confirmation` codes, as its
`/meta/error-catalog` defines them (`confirmation_required`,
`confirmation_invalid`, `confirmation_not_needed`,
`confirmation_needs_a_token`). The rest stays as recorded. Until that build is
released, a deployed instance publishes none of this; the fake server plays
both (`confirmations: null` is the instance without it).

Later on 2026-10-07 the snapshot took in the instance's SQL Server
stored-procedure queries, from its main branch, again without running it. The
OpenAPI is the reference its generator writes (`docs/openapi.json`), trimmed
the same way; against the snapshot it differs only in three fields, which are
taken in (`DatabaseConnectionResponse.procedure_call_refusal`,
`DatabaseConnectionTestResponse.procedure_findings` and
`DatabaseQueryTestRunResponse.notice`), and in the confirmation route and its
fields, which that branch does not carry yet and which stay as recorded. The
error catalog, from the function behind `/meta/error-catalog`, takes in only
the database connector's changes: the new `procedure_call_form`,
`write_privileges_block_procedure`, `procedure_definition_unreadable` and
`procedure_definition_writes`, and the new wording of `not_select`,
`query_failed` and `write_privileges_unacknowledged`. The package schema takes
in only the new description of a query's `sql_text`, which names the
procedure call. The Database Connectors page did not change.

Later on 2026-10-07 the package schema and error catalog took in workflow
Tool Call database queries from the instance's main branch, without running
it. They were generated from the functions behind `/meta/package-schema`
(`package_schema("v3")`) and `/meta/error-catalog` (`error_catalog()`), using
that branch's source and existing Python environment. Only the
`NodeConfig_tool_call` and `DatabaseQueryNodeOutput` definitions and the
`tool_call_database_query_missing` catalog entry are taken in, then scrubbed
as below; unrelated changes stay as recorded. The output publishes both the
query's column/row result and its `{error, message}` failure. No new API
operation is called by the kit, so the operation list and OpenAPI stay.

Later on 2026-10-07 the snapshot took write-query interfaces from an
immutable merged instance build, without running it. The checked-in output
of its OpenAPI generator was verified before selection; only the connection's
four write-status/count fields, the instance's write offer, the query
create/update/response write fields and the test/run evidence fields are
taken in. The functions behind `/meta/package-schema` and
`/meta/error-catalog`, read through the build's existing Python environment,
supply only the query's `kind`, `max_affected_rows`, `requires_confirmation`,
`max_calls` and SQL description, the workflow query output's published error
enum, and eight codes (`writes_not_allowed`, `too_many_rows_affected`,
`write_outcome_unknown`, `confirmation_unavailable`, `write_statement_refused`,
`write_procedure_definition_refused`, `tool_call_limit_reached`,
`key_needs_a_person`). Only the Database Connectors docs page is refreshed,
from its corpus renderer. Texts are scrubbed as below. Connection management,
reader overrides, query confirmation/nonce and activation entries, unrelated
schemas, capabilities and all recorded defaults stay as they were. A
response field absent on an older instance stays unknown. A later merged
instance build counts Agent stages and direct nodes together against the
workflow run's budget, preserving per-turn limits and leaving reads uncapped.
Its relevant HTTP, package, catalog and administration-page shapes are
unchanged. Snapshots and fake tests prove interfaces; runtime enforcement
needs the instance's execution evidence.

Later on 2026-10-07 the snapshot took in the optional
`MetaPrincipal.needs_a_person_when` from the instance's published OpenAPI
generator output, without running an instance. Only that property is selected;
the existing operation-entry schema and every other route, schema and default
stay as recorded. The Database Connectors page takes the API key's
identity-bound testing guidance, and Regression Testing takes only the reader
setting and the section on testing as a Chat User. The published API endpoints
page supplies the distinction between unconditional and conditional principal
restrictions. The fake server also plays an instance that omits the new list.

On 2026-10-28 `TestSuiteResponse` took `purpose` (a string or null) and
`counts_for_readiness` (a boolean, true by default) by hand, ahead of the
instance release that publishes them in `GET /api/v1/test-suites`: a campaign's
question check is listed with `purpose: engagement_check` and
`counts_for_readiness: false`. Nothing else changed. Refresh this schema from
the instance's published OpenAPI once that release is out. The fake server
also plays an instance that lists neither field, where the kit falls back to
the `engagement` and `rule:<id>` tags.

The tests switch features on in the fake server where a command needs them
(personal access tokens, the operations API, Sandboxes, Masterloop, archive
uploads, the database connector); the snapshot keeps the defaults.

On 2026-10-07 the snapshot took connection management, login scripts and the
schema explorer from the published development build, without running it.
The OpenAPI comes from the reference its generator writes (`docs/openapi.json`),
trimmed to the six added operations and their referenced schemas. Existing
operations and component shapes stay as recorded. Create and update publish
password as optional, secret and person-only; this build's login-script
response publishes only `read_only`, and its connection response does not yet
publish `allows_writes`. The two Database Connectors/Setup pages come from
the docs corpus's renderer; only their index entries change. The catalog's
generator was checked for connection-specific additions and none were needed.
Capabilities, package schema, unrelated pages and all defaults stay as recorded.

On 2026-10-07 the query authoring contracts were refreshed from the published
development build, without running an instance. Its OpenAPI generator adds
the query create, update and delete operations, their request and response
schemas, and their `x-cavelon-confirmation` marks and 428 responses. The import's
confirmation condition now also names `database_queries.would_write`.
The functions behind `/meta/capabilities`, `/meta/package-schema` and
`/meta/error-catalog` supply only the connector's query-authoring offer, the
package query's permission description, and `database_query_needs_superadmin`:
the tenant Owner's `database_connectors.manage` allows a personal access token
to write queries after the person's approval. Unrelated snapshots stay as
recorded; connector and token defaults stay off and `may_write_queries` stays
false. The tests also play an instance without the new report or confirmation
metadata.

On 2026-10-07 the snapshot took in Chat User readers from the published
development build, without running the instance. The OpenAPI generator's
output matches its `docs/openapi.json` reference; only `ChatRequest` and
`TestRunCreate`'s `reader_mode` and `reader_chat_user_id`, the Chat User
listing route, and its `EndUserListResponse` and `EndUserResponse` (including
`email_verified`) are taken in, then trimmed. The functions behind
`/meta/package-schema` and `/meta/error-catalog` supply only the new
`allows_anonymous` description and the `identity_required` message and hint,
then scrubbed. All other snapshot entries and capability defaults stay as
recorded. The fake server also plays instances without reader overrides,
principal permissions, OpenAPI or the email verification flag.

Later on 2026-10-07 the OpenAPI took in activation route effects from the
instance's merged build, without running it. The source is the immutable
checked-in output of its OpenAPI generator, verified before selection.
Only `HarnessReadinessResponse`'s three `takes_default_route` fields,
`HarnessActivationResponse` (the harness response plus its three
`took_default_route` fields), the activation's response reference and its
confirmation condition are taken in, without prose. All other snapshots,
settings, reader overrides and existing confirmation entries stay as
recorded. A schema default of false is not a response: an omitted flag
remains unknown. The fake server plays older schemas and omitted response
flags, list-only channel counts, and a route effect that changes after its
preview; readiness reserves no state.

On 2026-10-08 the snapshot took the instance's clarified confirmation wording
from an immutable merged development build, generated without running it.
Only the `confirmation_required` catalog message changed: the client asks its
person, and the instance binds the id to the exact request. The Dev-Kit page
was added as rendered by that build's docs corpus, then scrubbed as below;
its existing index entry now carries the same description. The description
of `POST /api/v1/confirmations` changed in the full published OpenAPI, but the
trimmer removes descriptions. Comparing the trimmed references before and
after this wording change gives identical bytes, and the confirmation
operation and schemas still match this snapshot. No code, header, shape or
confirmation flow changed. This build reaches production with its next deploy.

On 2026-10-09 the snapshot took database query list parameters from an
immutable merged instance build, without running it. The OpenAPI generator's
checked-in output, trimmed as below, differs from the snapshot in
`QueryParameter`'s `list` and `max_items` and its new example; only those are
taken in (other differences in the trimmed output stay as recorded). The
functions behind `/meta/package-schema` and `/meta/error-catalog`, read
through the build's existing Python environment, supply only the same two
fields with their descriptions, the parameter's description and example, the
query's `sql_text` and `parameters` descriptions, the five list codes
(`parameter_context_list`, `parameter_list_type`, `parameter_list_optional`,
`list_parameter_outside_in`, `list_too_long_to_confirm`) and the hint of
`parameter_constraint_not_applicable`, which now names `max_items`; then
scrubbed as below. The test-run request already took any JSON value, so no
operation or request shape changed. Capabilities, docs pages and all other
entries stay as recorded. Tests also play an instance whose schema has no
`list`.

Later on 2026-10-09 the snapshot took the instance's Oracle dialect from an
immutable merged instance build, without running it. The OpenAPI generator's
checked-in output, trimmed as below, differs from the build before Oracle
only in `oracle` in four dialect enums (the login script's `dialect` query
parameter, `DatabaseConnectionCreate`, `DatabaseConnectionUpdate` and
`DatabaseLoginScriptResponse`); only those are taken in (other differences in
the trimmed output stay as recorded). From the package schema's source, only
the connection reference's `dialect` description and the query's `sql_text`
description, and from the error catalog's source only the message of
`forbidden_keyword` and of `write_statement_refused`, which now name the
Oracle refusals; no code, field or setting is new. The Database Connector
Setup and Database Connectors pages take the build's Oracle changes, nothing
else. Capabilities and every other entry stay as recorded; the default
capabilities still list no dialect, as the connector is off. The fake server
also plays an instance whose OpenAPI does not name `oracle`.

On 2026-10-28 the chat turn contracts were selected from an immutable merged
instance build's checked-in OpenAPI, without running an instance: the chat file
upload (`POST /api/v1/chat/files`), the conversation list and detail
(`GET /api/v1/conversations`, `GET /api/v1/conversations/{conversation_id}`)
with their referenced schemas, and `ChatRequest.preview_draft`. The three
operations are listed in `kit-operations.json`. Two parts come from the
instance's generators in an unreleased build, also without running it: the
optional `ChatResponse.status` (`completed`, `cancelled`, `waiting`,
`blocked` or null; a recent instance always sends it, null for a turn that
failed or was refused, and an older one leaves it out), selected from its
OpenAPI without prose, and the package schema's description of a harness's
`settings` (an open object describing `attached_documents`:
`wait_until_readable`, default true, and `wait_seconds`, 0 to 120), selected
from its package schema. Later that day both were checked against a deployed
instance, which publishes them as selected (see the refresh above). Existing operations, schemas, capabilities and defaults stay as
recorded. The fake server also plays an instance without the upload, the
conversation list, `preview_draft`, `status` or the setting's description.

| File | Source |
|---|---|
| `openapi.json` | `GET /openapi.json`, trimmed by `cli/scripts/trim-openapi.mjs` to the operations listed in [`kit-operations.json`](kit-operations.json) and the components they reference, without prose descriptions |
| `meta-capabilities.json` | `GET /api/v1/meta/capabilities`: the instance's version, features and contract versions, and `limits` with each limit's value, source, who changes it and how |
| `meta-error-catalog.json` | `GET /api/v1/meta/error-catalog`: every rule and API error code with its message, hint and docs page |
| `meta-package-schema-v3.json` | `GET /api/v1/meta/package-schema?version=v3`: the JSON Schema of a solution package |
| `order-profile-schema.json` | `GET /api/v1/knowledge-bases/order-profiles/schema`: the JSON Schema of a KB order profile save, with its reason codes |
| `docs/llms.txt` | `GET /llms.txt`, with the base URL `https://cavelon.example.com` and the version `meta-capabilities.json` reports |
| `docs/<section>__<page>.md` | `GET /api/v1/docs/<section>/<page>.md`: the pages the kit's commands and skills point to |

## Refreshing

1. Fetch the bodies above from an instance at its default settings, with a
   personal access token, and save each under the file name in the table
   (`openapi.json` anywhere outside the repository, as it is the whole API).
   `cavelon` caches the first four under
   `<cache>/<instance>/<version>/` whenever a command reads them (`<cache>` is
   `~/.cache/cavelon` by default, or `CAVELON_CACHE_DIR`), the capabilities as
   `capabilities.<hash>.json`, once per tenant.
2. Trim the OpenAPI and clean the texts:

   ```bash
   cd cli
   node scripts/trim-openapi.mjs /path/to/openapi.json
   node scripts/scrub-contracts.mjs                 # --rename <old>=Cavelon for an older product name in the texts
   ```

   `trim-openapi.mjs` stops when a listed operation is no longer published.
   `scrub-contracts.mjs` drops developer notes the texts may carry: issue
   references, and a rule's explanation past its first paragraph. Where the
   instance was not at its default settings, `--rename` takes its texts back
   to the defaults: `--rename <its base URL>=` makes the error catalog's docs
   links relative, and a branded product name or a version can be renamed the
   same way (rename whole words, so `CAVELON_TENANT` stays).
3. Update the date above, run `npm test` in `cli/`, and fix what the new
   contracts break.

A command that calls a new operation adds it to `kit-operations.json` in the
same change, then trims again. `contract.test.ts` fails when the snapshot holds
an operation the list does not name, or misses one it does.

When the kit supports several instance versions, each gets its own folder
here, and the contract tests run against every one.

## `offline-bundle-manifest.schema.json`

Not a snapshot but a contract the kit publishes: the schema of `manifest.json`
in the offline bundle each release carries (`docs/offline-bundle.md`), which an
instance reads to choose and verify the bundle that fits it.
`packaging/bundle/build-bundle.mjs` writes the manifest and
`cli/test/offline-bundle.test.ts` validates it against this schema. A change
that a reader of the current `format` cannot follow raises `format`.

## `clients/`

`winget-1.12.0/` holds Microsoft's WinGet version, installer and default-locale
schemas, retrieved from their official `aka.ms` schema URLs on 2026-10-14,
with the upstream MIT license. The community repository's PR template recommends
this schema version. `cli/test/winget-packaging.test.ts` validates all generated
manifests against them; native WinGet install and uninstall run separately in CI.

The schemas the coding agents publish for their plugin formats, which
`cli/test/plugin-packages.test.ts` checks the release's packages against:

- `agent-plugins-1.0.0/plugin.schema.json` and `mcp.schema.json`: the
  [Agent Plugins](https://agent-plugins.org) 1.0.0 manifest and MCP file, which
  Cursor, VS Code with GitHub Copilot, Copilot CLI and Kiro read. Downloaded on
  2026-10-07 from `https://agent-plugins.org/schemas/1.0.0/`.

Gemini CLI publishes no schema for `gemini-extension.json`; the test holds the
rules its loader applies, and CI runs `gemini extensions validate`. CI also
compares the kept schemas with the published ones and warns when they differ
(`.github/scripts/test-plugin-packages.sh`); refresh them by downloading the
same URLs again.
