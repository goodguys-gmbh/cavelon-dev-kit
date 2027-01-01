# Changelog

All notable changes to the Cavelon dev-kit are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project uses [semantic versioning](https://semver.org/): one version for the
CLI, the skills and the plugin.

## [Unreleased]

### Fixed

- KB order findings and both selection previews now show metadata and
  summary cut-offs alongside other causes in the CLI and MCP. Use
  `explain profile_output_limit` or `explain output_cut_off` to find the
  affected profile setting and review the fix before preparing again.
  Preparation previews warn when retrying group or collection summaries
  can spend model budget on cut-offs or budget stops in unselected groups
  and the collection.

## [0.6.0] - 2027-01-01

The full feature set targets ChatFlow 2026.12.13. The kit checks the
contracts published by each instance.

### Upgrading from 0.5.0

- **Update the CLI and MCP server together.** Refresh the plugin, run
  `cavelon setup --update` and run `cavelon init --update` in each solution
  with generated files. Move custom MCP pins and CI ranges to 0.6. Restart
  your agents. An old process writing to the same folder can undo the new
  protection for local edits.
- **Check large integers before importing.** Version 0.5.0 may have rounded
  digits. Back up your edits. Compare flagged fields with a fresh pull of
  the same instance, tenant, solution and shared sections in a separate
  folder. If the instance also has rounded values, use a trusted original.
  Restore the digits without quotes, validate and preview again. An upgrade
  cannot recover missing digits. See the [recovery steps](docs/getting-started.md).
- A checksum from 0.5.0 or earlier may cover edits the import skipped.
  If `pull` stops with exit 4, review the files it names, including ignored
  files and comments. Keep local work and leave `.cavelon/` intact. The
  JSON or MCP error lists all paths even when terminal output is shortened.

### Added

- Follow the [Masterloop guide](docs/masterloop.md) and try the
  [two-solution countdown](examples/masterloop/) without a Sandbox.
  `docs search masterloop` finds the node reference. `validate` checks
  portable iteration bindings and `apply` shows each resolved iteration
  ID, flagging ambiguous loop names when the preview omits the solution.
  `limits` separates caps from defaults. Unpublished limits may still apply.
- Compare runs and save acceptance reports with `test compare` and
  `test report` or MCP's `test_compare` and `test_report`. Both read the
  instance. Reports can create a new local file. Only completed, evaluated
  runs can be comparable. The comparison prefers returned steps and flags
  conflicting stored counts. A successful read gives no release verdict.
- Review skipped graph edges in the import preview and result, including
  endpoints, the reason and a suggested fix. `api` runs Graph Check and
  runtime options without confirmation when the instance explicitly
  publishes these POSTs as read-only. Contract snapshots and offline
  Framework examples track the target source.
- `whoami` shows an API key's solution restriction when published. A
  filtered list leaves an unseen default route unknown. Solution lookups
  explain ambiguous access before suggesting a new draft.

### Fixed

#### Projects and imports

- Keep decimal integer digits in YAML and JSON through initialization,
  pull, formatting, validation, saved previews and imports, including test
  suites. Reject colliding YAML keys. Rounding checks cover renamed or
  reordered cases and identify the file and field without revealing remote
  values. A possible match or failed comparison stops unattended imports
  with exit 4. A changed warning requires a fresh preview. Personal
  confirmation commands omit `--json`.
- Preserve integer literals as numbers in API requests, saved and draft
  database tests, CLI and MCP output, quotas, traces, event streams,
  profile snapshots and cached contracts. Ordinary JavaScript
  `JSON.parse` can still round them. Fractions and exponents are unchanged.
- Protect local edits during pull, including sections omitted on import.
  Check export headers and file name collisions before writing. Retain
  JSON tests and existing single-file suite lists.
- Validate active edges, Trigger Start bindings and handoff solutions.
  Check node lists against the selected instance, tenant and solution.
  Prioritize errors in shortened output. Preview warns about endpoints
  an import may skip or replace mode may remove, respecting shorter HTTP
  timeouts. `schema` links node types to their published config schemas.
- Check portable Masterloop solution and Sandbox tokens against declarations
  while allowing UUIDs in local snapshots. Treat absent and empty agent
  solution names alike and flag one-sided handoff assignments.

#### Runs, knowledge bases and access

- Report unknown verdicts in waits, watches and MCP for incomplete batches
  or conflicting success evidence. Prefer reported or inferred failures to
  rounded pass rates. Keep the latest valid verdict per pass, including
  failures remembered across timeouts and missing results in direct waits.
  `test run --wait` labels a missing final verdict unknown.
- Check up to five operations concurrently. After a positive wait timeout,
  open IDs share one last round of up to five seconds, included in
  `waited_ms`. Unchecked IDs remain in `resume`. Optional details use
  only time left after verdict checks.
- Warn about possibly incomplete lists in KB order findings and previews.
  Any change to that warning requires fresh approval. Explain failed
  findings checks, file retries, corrected source details, model output
  limits and preparations interrupted by source orders on older and newer
  instances. Include the document processing guide with the skill.
- Preserve concurrent profile snapshot edits and respect a link target's
  format. Count cancellations in KB preparation batches and identify
  batches entirely refused or cancelled. Qualify name matches in KB upload
  dry runs and number rows across split order tables.
- Explain reading pointer timeouts in `trace` and `chat` using tool headers
  and retrieval warnings, ignoring quoted messages in answers. Continue
  trace ID checks after a 403 and report the refusal if no type matches.
- Preserve solution restriction explanations in KB order and database
  commands. After a 404, CLI and MCP `api` suggest a missing `harness_id`
  where supported. Persona operations default to the folder's solution.

#### Files, setup and diagnostics

- Mark local exports as changing in MCP. Publish complete downloads via
  hard links where available. Otherwise create a new file exclusively and
  leave failed writes for review. Check API output destinations with
  sibling files before sending and identify leftover probes.
- `api --output` and recovery files keep original response bytes, including
  integer IDs and empty bodies. Client certificate reads still save only
  public metadata.
- Keep separate pre-commit checks for solutions sharing a repository.
  Preserve Husky starters, mixed line endings and non-shell hooks. Refuse
  directories at installer destinations. Resume interrupted Framework
  setup and accept CRLF invoice text.
- Retain run IDs and known OAuth settings. Explain channel and Framework
  delivery errors locally and omit raw bodies, echoed input and untrusted
  delivery messages from errors.

## [0.5.0] - 2026-12-29

<!-- Set the release date in the heading on publication day. -->

The ChatFlow 2026.12.10 source at `78498ad556c2e01fa2285d0e4f23e8cd34bda668`
is the baseline for the full feature set, including KB order profile
warnings, document number prefixes and package format level 12. The kit discovers Framework routes and converter
parameters from the instance contract.
On older instances, omit `diagnostics` when it is absent from `api describe`.
The kit accepts the older HTTP 200 upload response. It reads advertised KB
order routes and reports `operation_unavailable` for unsupported writes.
Older instances can ignore variable preconditions. For existing variables,
the kit sends `If-Match` only when the read returns a strong ETag.

### Upgrading from 0.4.0

- Refresh installed plugins, run `cavelon setup` for generated user entries
  and run `cavelon init --update` in each solution. Update manual MCP pins to
  `@cavelon/cli@0.5` and update CI ranges separately.
- Write previews put the no-write status first and offer a copyable
  `next_command`, or `person_command` for a person in their own terminal.
  Read these fields in automation and keep `confirm` for display. Structured
  consumers that reject unknown JSON fields need to allow the new fields.
  Handoffs now retain the reviewed target and options. Regenerate old
  confirmation tokens after updating. For input read from stdin, supply
  the reviewed input again instead of copying a confirmation command.
  To store an empty variable deliberately, pass an explicit empty string.
  If a handoff is unavailable, read `confirmation_hint` when present. For
  literal percent signs or exclamation marks in Windows handoffs, run the
  preview in PowerShell. `fmt --check` reports formatting changes and
  explains how to format the project manually.
- A repeated `init` checks explicit solution and tenant selections against
  the existing project. Scripts that relied on a mismatched selection being
  ignored now receive exit 4. In an unbound folder, follow the explicit
  `pull --harness <slug>` instruction to bind it. Importing files with
  `init --from` leaves an existing project file untouched. Set its
  `harness` explicitly if the project should use the imported solution.
  An unbound tenant is reported even when the command can use a default.
- Update scripts that expected exit 8 for every non-authentication Framework
  refusal. Framework now uses the common mapping: 400/422 exit 3, 409/412
  exit 4, 428 exit 5, 401/403 exit 7, 408/429/5xx exit 8 and other HTTP
  errors exit 1. Treat variable write conflicts (HTTP 412, exit 4) as a
  reason to read the current value and request a fresh preview.
- Completed test runs print a trace command. Scripts that scrape the old
  text layout should use `test run --json` and read each run's `run_id`.

### Added

- Create standalone or mixed projects with `init --framework`, validate
  them and run the offline invoice examples with `framework test`. Use
  scoped Framework access in CLI and MCP, including staged order uploads.
  A person stores scoped credentials in the system keyring.
  The offline bundle includes the Framework examples and both PDF guides.
  The Developer Guide and Visual Guide are also separate GitHub release assets.
- Framework staged uploads recognize HTTP 202 and return the accepted
  document ID. Check order and preparation receipts before resending. CLI
  and MCP report restored-work holds and tenant capacity refusals. On a 503
  storage refusal they report the wait in seconds from a valid `Retry-After`
  header. The Developer Guide and offline examples cover delivery evidence
  and reading timeouts.
- Read finding summaries directly in `kb-order findings`, including
  affected sections and list continuations when a model request times out.

### Changed

- Limits and status account for lower quotas from signed future contracts.
  Limits show both values and the contract start date when available.
- A published zero solution licence cap now explains that the grace period
  has ended and directs you to the operator for a renewed licence.
- Upload-size changes show the requested value and flag a smaller size applied
  by the instance. Tenant limit resets can clear an override at a platform cap.
- KB order judgement and preparation previews include the locations and
  counts reported for selected findings, including unavailable document
  parts. The guides explain when to reconvert the stored original.
- KB order status shows reported ingestion-budget holds and the number of
  affected documents. Deliveries can continue. Findings and preparation
  previews show the reported reason, so operators can review the gaps and
  prepare the collection again once budget is available.
- On instances that check register sources, profile reads show which lists
  a register names but the profile does not read. When previewing or saving
  such a profile, the instance names the sources to fix, even for an edit
  to another setting. Use `cavelon explain profile_index_list_not_read` or
  `cavelon explain profile_index_invalid` for repair guidance.
- KB order profile reads and writes show reserved index and list-field
  warnings and the plain-number prefix choice where the instance reports
  them. Packages with an explicit prefix-off setting require format level
  12. A package that omits the setting creates new profiles with the prefix
  off on supporting instances and keeps the choice for existing profiles.
- The KB order skill explains group keys, incomplete preparation,
  failed order items and profile saves at the agent limit.
- Refresh the contract snapshots, documentation and Framework example bundle
  from the ChatFlow 2026.12.10 source. The error catalog explains variable precondition
  failures and how to review findings when the collection profile is current.
- CLI and MCP can request and describe optional doc2md and OCR page
  diagnostics on platforms that publish them. The Node invoice example
  requires complete, consistent coverage for PDF and images before comparing
  totals. A genuine blank page is allowed. The controlled DOCX example
  still accepts a legacy Markdown result with a null page count.
- On the new platform, PDF doc2md returns HTTP 422 (exit 3) for an unreadable
  document and HTTP 503 (exit 8) if conversion is unavailable, including
  when the PDF models cannot load.
- Use a dashboard sign-in method allowed by your tenant to reach the token
  page. A tenant that requires its company account can refuse personal
  access tokens. `cavelon login` still uses an issued token or tenant API key.
- The Framework invoice example and offline comparison accept a total
  formatted as a Markdown heading. A second total line makes the amount
  unresolved even when that line is empty or unreadable.
- The testing skill documents preparation notices in the answer language.
  On current instances, status-check failures appear in diagnostics. In
  structured CLI and MCP answers, use the notice's `code`.
- Standalone installers show executable download progress on interactive
  terminals. Agent setup shows plain progress lines on stderr in text mode.
- Update the MCP SDK to 1.32.3, the optional native keyring to 2.1.3, and
  Hono to 4.13.28. The Hono update includes upstream security fixes.

### Fixed

- Token budget refusals show the allowed range. Where the platform enforces
  an allocation, a Tenant Owner can set the monthly limit for platform models
  from 1 token up to that allocation. Only the operator can give more or
  remove the limit. Older instances may allow owners to do either.
- Explain the server-determined scope of `kb-order reprepare-findings` in
  CLI and MCP previews and help, including targeted reading retries and
  possible collection-wide preparation.
- Interactive login and setup show the instance's personal access token page
  before asking for the token. Token refusals during login also link to the page.
- Codex setup limits its plugin query to the Cavelon marketplace. If a
  plugin-state query fails, setup names the failed command and leaves that
  agent's setup unchanged.
- `variables set` and `variables_set` use write preconditions when
  creating a variable or replacing a value read with a strong ETag.
  A supporting instance can return a conflict (exit 4) so you can review
  a new preview. Scripts can still use a bare `--confirm`.
- `explain order_resource_disabled` and the by-reference order hints ask
  you to check the external reference first, then the tenant's Knowledge
  base orders setting.
- `api --output` requires a new file path in an existing writable directory
  and checks it before sending the operation. Scripts that reused an export path should write to
  a new path and replace their destination separately after a successful save.
  If a file appears during the request, check the operation's result before
  retrying. The request completed even though the save failed.
- KB replacement that separately deactivates documents binds file contents
  and the wait policy to the preview. After confirmation it checks every file
  before the first upload and each batch again before sending. Copy the full
  command, including `--wait` and `--timeout` when shown. Request a new
  preview after editing files or changing the wait policy. With `--wait`,
  the kit waits for verified ingestion before deactivating old documents
  separately. Instance-managed replacements still retire the old documents
  when the upload is accepted. An unreadable document list stops a
  replacement when the instance offers the list.
- Fix a longstanding KB upload error that could report a different file as
  identical and skip its separate deactivation. If the upload response cannot
  be matched to an input, the kit reports the ambiguity and keeps documents
  whose replacement it cannot verify active.
- Separate KB deactivation requires a confirmed replacement. Uploads involving
  ZIP archives or duplicate input filenames need a matching file hash in the
  response. Check `existing[].reason` or the text warning when deactivation is
  skipped, then use `cavelon kb documents` to verify the current state.
- When a KB upload returns documents held for privacy review and a later batch
  is refused, the kit skips separate deactivation and reports the held
  documents in CLI and MCP.
- ZIP uploads accept the instance's list of extracted documents, which can
  contain more documents than input files. A failed KB upload can return
  `confirmed_uploads` together with `unconfirmed_uploads` or
  `rejected_uploads`. Scripts should use
  `not_uploaded` only for files that were never sent and check the knowledge
  base before retrying an unconfirmed batch. MCP marks the response as an error.
- `logout` and `logout --all` keep instances listed when credential removal
  cannot be verified. Scripts should handle exit 5, use the per-instance
  `status` and `stores` fields in `logged_out` and retry after restoring store access.
  Framework logout explains how to retry if the personal account cannot be verified.
- An invalid or unexpectedly empty JSON success response now returns
  `invalid_json_response` with exit 8 and an MCP error. Scripts should handle
  the error and read the current state before retrying a change. The
  published documentation endpoints still return Markdown as text.
- `kb download` saves original response bytes in both modes, even for an
  incorrect media type. Normalize
  text or JSON explicitly if your scripts relied on the prior re-encoding.
- A KB profile removal blocked by a collection explains how to withdraw the
  collection and account for its conversations before retrying.
- Setup explains how a person can reopen a confirmation in their terminal.
  The security guide distinguishes an unanswered dialog from an explicit
  decline.

## [0.4.0] - 2026-12-21

The full set of KB order features below requires instance release 2026.12.6.
On older instances, the CLI and MCP use the operations and fields the
instance publishes. Unavailable operations return `operation_unavailable`.
For a level-10 target, use `pull --format-level 10` on the source and
review `manifest.left_out` for omitted settings.

### Added

- Preview, start or resume one collection with `kb-order reprepare` or
  prepare all stale collections on a profile with `kb-order reprepare-batch`.
  A person approves the exact preview. Follow the run or batch by ID and
  check refusals per collection. A separate approval for `kb-order cancel-batch`
  cancels only queued work.
- With personal approval, `kb-order judge` records a judgement on selected
  finding versions. A separate approval lets `kb-order reprepare-findings`
  start or resume preparation of the whole collection without judging it.
- Review list sources and warnings before saving a profile. Check older
  collections even when no steps differ. `kb-order preparation --include indexes`
  shows where each list and its counts come from.
- Enable `reading.search_pointers` in the local profile to find checked
  summaries and verified catch-all entries. Set `max_pointer_results` in
  the package for search bindings and agent or skill tool assignments.
  Validation checks the published limits. Retrieval traces show pointer counts.
- Guide answering agents with `research_guide` and tool description edits.
  Any explicit `research_guide` key requires package format level 11,
  including `null` (clear the guide) and `{}` (use defaults). Nonempty
  description additions and replacements also require level 11.
- Compare standard tool descriptions with `effective_descriptions`, the
  wording the agent receives, in `kb-order guide-preview` or
  `kb_order_guide_preview`. Older responses without the effective text
  trigger a warning. Without `x-cavelon-read-only: true`, neither tool
  sends the draft. A coding agent needs personal approval to use
  `api previewPreparedCollectionResearchGuide` instead.
- Request a collection overview with `kb-order collections --card-for`
  and inspect visible cards, unresolved references and continuation
  cursors in chat and traces.

### Changed

- When metadata extraction reaches its time limit, the instance can
  continue under the same preparation ID. If preparation stops, check
  `time_limit`, `cleanup_incomplete` or `acl_reconciliation_pending` before
  resuming. `search_pointer_index_incomplete` flags an incomplete pointer
  index. The profile schema also lists `document_processing_failed`.
- The MCP fallback now starts `@cavelon/cli@0.4`. Refresh installed plugins,
  run `cavelon setup` for generated user entries and `cavelon init --update`
  in each solution. Update manual pins and CI ranges separately.

## [0.3.1] - 2026-12-19

### Added

- List a profile's collections and preparation runs with `kb-order collections`
  and `kb-order preparations`. Use `kb-order affected-documents` to identify
  documents blocking preparation and `kb-order findings` to filter findings
  by state, kind or document. These four read-only commands and their MCP
  tools require KB order milestone 5. On older instances, the kit suggests
  `kb-order preparation <external-ref>` only if the instance offers that
  read. Otherwise it explains that the API lacks preparation information
  by external reference.
- Where supported, `kb-order profiles` counts collections using earlier
  profile versions and shows open findings. `kb-order preparation` shows
  progress and differences from the pinned profile, and checks which evidence
  the instance offers. With `--include findings`, it shows open losses by
  document and collection alongside total finding counts.
- `kb-order profile create --copy-of` and `kb_order_profile_create` now
  check the previewed source version where supported. Use
  `--copy-of-version` (`copy_of_version` over MCP) to require a specific
  version. Older instances warn and refuse an explicit version.
- `chat` shows collection preparation notices beside structured answers
  and avoids repeating them in prose. Use `--sse` (`sse: true` over MCP)
  to collect notices and the final answer from server-sent events.

### Fixed

- `kb-order profile save` distinguishes pinned preparation from legacy
  collections where saving during reading can mix results. The preview
  checks a sample of open orders and advises waiting when a pin is unclear.
  `propagate-schema` clarifies that it updates metadata for unpinned collections.
- KB order errors now retain the preparation reason, affected document
  count and up to 25 examples. Profile copy conflicts explain how to
  review the changed source. Extractor and signing secret conflicts give
  specific guidance when the instance omits a hint.
- `validate` identifies invalid fields in engagement banners and recognizes
  rule kinds with additional constraints in the v3 package schema.

### Documentation

- The CLI README's command table now includes `kb-order`. Both READMEs link
  to the guide for configuring profiles and tracking document preparation.

## [0.3.0] - 2026-12-18

### Added

- Read KB orders and their profiles with the new `kb-order` commands and their
  read-only MCP tools: `kb-order profiles` lists each profile with its access
  mode (and whether a person chose it) and version; `kb-order profile <slug>`
  shows the nine steps in the profile page's order and `use`, or saves the
  document with its version as a snapshot file in the solution folder
  (`--output`, YAML or JSON; `apply` does not read it). `kb-order orders`,
  `order <id> [--manifest]`, `status <external_ref>` (with each item's reading
  state where the instance reports it) and `binding <kb>` read orders and
  ordered collections. An instance without a route is refused before anything
  is sent (`operation_unavailable`). An unknown order profile is reported as
  one, not as a test suite's run profile, following the instance's
  `reason_code` where it sends one.
- Change KB order profiles, the order settings and the sign-in gate with new
  `kb-order` commands and their MCP tools. Each previews first (with the
  instance's own `dry_run` where it offers it) and then needs a person's yes,
  in YOLO mode too, as the change is tenant-wide and live.
  `kb-order profile create <slug> --access …` (empty, with the catch-all list,
  or `--copy-of`; a confirmed create sends an Idempotency-Key),
  `profile save <slug> <file>` (the version from the file, a check against the
  instance's profile schema, `--rename old=new`, a clear refusal when the
  profile changed since, and the save's impact), `profile remove` (both
  versions it read; names the harnesses it kept) and `profile propagate-schema`.
  `kb-order settings show` and `settings set` (retrieval sources, callback
  targets, default profile and answer, by slug; secrets are never taken, a
  person sets them in the Admin), and `kb-order gate set <claim>` and
  `gate off`, which send the gate and the access of every affected profile in
  one write. `kb-order preparation <external_ref>` reads how far a collection
  is prepared. The kit reads what an instance offers from
  `/api/v1/meta/capabilities` (`kb_order_profiles`) first; an instance without
  it never gets `dry_run` or the settings route, and the settings are only
  read there. Refusals carry the instance's `reason_code` with a hint.
- A knowledge-base name that matches a KB order profile's hidden template
  names that profile and says the template changes only through it.
  `harness list --help` says that a profile's managed step harnesses are not
  listed.

### Changed

- The MCP fallback now starts `@cavelon/cli@0.3`. Refresh the plugin where
  installed. Run `cavelon setup` for generated user entries and
  `cavelon init --update` for generated solution entries pinned to 0.2.
  Update manually pinned entries and CI ranges where they are configured.
- KB order guidance explains reader assignment on KB reads and how host apps
  can identify a reader credential refusal. Standalone prose and debug search
  apply the resolved reader's groups and retain their key-only rules under
  enforced sign-in. The guidance also describes the instance's dry run as the
  full profile pre-check.
- KB order profile commands explain that a save can change how unread
  documents in an open order are read. Save previews look for open orders
  using the profile and point to `kb-order preparation` to check collections
  before saving. Previously completed reading keeps its results.
- On instances publishing the milestone 4 contracts, the profile list gets
  access, version and collection count in one request. Sign-in gate previews
  use the list's access data. Preparation accepts `--include documents` and
  `--include indexes` for additional evidence. Managed harness details and
  refused writes identify the owning profile when the credential may read it.
- A solution's folder no longer claims that `apply --include-tenant-wide`
  imports `kb_orders`: the instance does not apply it in an import into one
  solution. `validate` and `pull` read the exclusion marker in the package
  schema. The import preview uses the instance's omission reason when
  available. Older instances still get the kit's warning and
  `target_solution_skips` in `--json`. The testing skill notes that suites of a
  solution answering from an ordered collection need `settings.external_refs`.
- `models list` shows the registry's reason and repair step for an unreadable
  reasoning setting. The import preview can preserve an unchanged legacy mapping.
- Validate, apply and confirmation recognize format level 8 on document
  metadata columns that declare numeric YYYYMMDD dates. Downgrade guidance
  describes the date rules a lower-level export omits.
- Chat points readers of document links to the stored citations on instances
  that publish passage lookup. CLI and MCP API reads expose the page and line
  information the reader may access.

- `api describe place_order` shows the published request forms for explicit
  paths and named versioned sources. The CLI and MCP keep retrieval credentials
  and the Chat end-user header out of requests. Chat refusals now distinguish
  a missing corpus binding, a missing grant and a session bound elsewhere.

- Validate and apply check model reasoning defaults against the target's
  package format level. A level-6 export reports the loss of an enabled
  default and retains outbound certificate references. `models list` and
  MCP `models_list` show the default reported by the registry.
- Read outbound client certificate metadata with `client-certificates list|get`
  or the corresponding MCP tools. Validation and apply previews locate missing
  identities and direct a person to the Admin. Certificate references require
  package format level 6.
- Package format level 5 preserves web-source discovery history through pull,
  validation and import. When link targets need local review, the kit explains
  which target upgrade allows the transfer, including for exports that understate
  the level. Duplicate targets in a preview
  identify the package entries to rebind.
- When a key lookup names a different tenant, the CLI keeps the instance's
  refusal and identifies which tenant to select. The troubleshooting and document guides cover
  read-only tenant errors, stored source URL lookup and reconverting stamped scans.

## [0.2.22] - 2026-12-01

### Changed

- When `trace` finds a trigger run without traces, or a loop command reports
  the run's detail, it shows the number of steps with errors if the instance
  supplies it. A run that continued along an error edge keeps its
  `completed` status (#371).
- `pull --format-level <n>` and the MCP pull tool can request an export for
  an older target and report the exporter's omissions. Repeated pulls update
  the manifest when its content changes. Validate and apply explain how to
  recover when the package declares a higher level than the target reads (#371).
- `cavelon test run --wait` waits for every pass of a repeated run profile.
  Standalone `wait` and MCP `operation_status` report the same failed passes
  and cases. A failed pass exits 1 even while later passes run, and its batch
  stays in the resume command. Manual review exits 5 when no pass has failed.
  JSON keeps the suite name and adds `pass` and `planned_passes` to each batch row.
  `cavelon trace <batch-operation-id>` lists the trace command for each pass.
  Thanks to @sniippii for the batch support and two-pass regression test (#362).

### Added

- `validate` warns at a Save Document step when it names a
  knowledge base whose package settings disable promotion of documents
  generated or uploaded in the run (#371).

## [0.2.21] - 2026-12-01

### Changed

- The expense-approval example now fails its 118 EUR and 649 EUR cases when the
  selected approver is missing or belongs to the wrong R8.1 tier (#388).
- `api list` marks operations the instance withholds from this role and
  `--usable` leaves them out of operation lists and tag counts. MCP tools
  mark withheld primary operations and identify unavailable modes. Package
  import, activation, default changes, chat, secret changes and limit changes
  check the selected operation. Without OpenAPI, a limit preview reports
  uncertainty when it cannot identify a withheld route (#379).
- The authoring skill shows how to file webhook and email documents into a
  named knowledge base and how to address the two Experience workflow warnings.
  The package guide explains how existing skill and voice tool pins migrate (#371).
- The authoring skill says to keep the slug of an agent that learns: its
  insights are stored under the solution and the agent's slug, so an agent
  applied under a new slug starts with none (#376).
- On Linux and macOS, `cavelon apply` shows the beginning and end of long
  warnings in previews and confirmed imports. When it leaves out text, it
  prints the path to a private cache file with every warning from that response,
  including the complete filing fixes and package paths. On Windows it
  prints every warning in full (#371).

### Fixed

- When an import preview cannot say which active solutions a shared write
  reaches, `cavelon apply` asks a person before confirming it, including in
  YOLO mode. This also covers open previews saved by an older kit (#371).

## [0.2.20] - 2026-11-26

### Added

- `cavelon test run --experience off|waiting` (and the `test_run` tool's
  `experience`) runs the cases without what the solution's agents learned, or
  with the insights that wait for review too. The output says such a run is a
  measurement that votes for no release gate or readiness. An instance older
  than Experience refuses it before anything is sent (#376).
- `test run --wait` and `cavelon trace <test-run>` show what a run's agents
  held and what its stages were handed, and warn when agents with insights
  handed none (a `scope_path` that keeps them apart from the cases' values).
- The authoring and testing skills describe an agent's `experience_config` and
  how to measure what the insights do (#376).

## [0.2.19] - 2026-11-24

### Added

- `cavelon validate` reports `kb_filing_access_invalid`: a knowledge base that
  accepts email attachments without a `default_acl_groups` entry or
  `filing_access: kb_readers`, or one with `kb_readers` and groups. The import
  preview blocks these; before, validate said "Valid". An entry that leaves a
  field out to keep an existing knowledge base's value gets a warning (#369).
- `cavelon apply` shows the shared rows a preview changes (`changes shared:`
  tools, knowledge bases, skills, guardrails) and, for each active solution it
  reaches, the skills, guardrails and published workflow steps it reaches
  through, where the instance names them. The new refusals for web sources
  and tool bindings show at their line in the package (#371).

### Changed

- `cavelon apply`: on an instance whose preview does not name
  `changed_skills` and `changed_guardrails`, a preview that changes skills,
  guardrails, tools, knowledge bases or tool bindings, or that carries web
  sources, needs a person. YOLO and an agent's own confirmation no longer
  take it as routine: that preview follows only agents' assignments, so an
  empty "reaches active" did not mean no active solution was reached (#371).

## [0.2.18] - 2026-11-11

### Added

- `cavelon limits set` changes a tenant's capacity limits (`max_agents`,
  `max_tools`, `max_knowledge_bases`, `max_documents_per_kb`,
  `max_storage_bytes`) where the instance publishes them: an operator's
  change, in Platform mode with `--tenant`. `none` (or `unlimited`) sends JSON
  `null` and lifts the limit; `0` allows none. An instance that does not
  publish them refuses before sending (`limit_not_found`) (#363).

### Fixed

- `cavelon limits` showed a capacity limit of `0` as "no limit". Where the
  instance marks the row (`zero_means: none_allowed`) it now reads
  `0 of 0 (none allowed)` and counts as full; a lifted limit (`null`) reads
  "no limit" (#363).

## [0.2.17] - 2026-11-06

### Added

- `cavelon test run --profile <key>` (MCP `test_run` `profile`) runs one of a
  suite's run profiles in place of the whole suite, so a deploy can run its
  smoke profile. Without `--suite` it runs the profile on every suite that has
  it and lists the others as skipped (`no_profile`). Where a suite's gate names
  a profile, only a run of that profile counts for publishing. `--tags` runs
  the cases carrying one of the tags. An instance older than run profiles
  refuses both before anything is sent (`operation_unavailable`).
  Missing OpenAPI or a missing run request schema also refuses the selection;
  ordinary whole-suite runs retain their older-instance fallback.

### Changed

- Update CLI dependencies and the release workflow's publishing dependencies.

- `test run` says "campaign question checks" about skipped suites only when
  they are; a suite a person keeps out of the vote is listed as not voting.

### Fixed

- Align skills and agent prompts with the existing authentication,
  preview/YOLO and readiness rules: permission refusals have their own repair
  steps, `validate --offline` explicitly avoids instance reads, report-only
  assertions keep their meaning, and gate profiles determine the readiness run.

- Claude Code's plugin now shows a connection-check notice at session start
  in Cavelon workspaces, with an immediate warning if neither `cavelon` nor
  `npx` can launch. All four skills and generated solution instructions require
  an actual session `whoami` check before instance work, a clear failure/repair
  message and an announced CLI fallback. `setup --check` now explicitly reports
  that it checks a separate server, not the running agent session.

## [0.2.16] - 2026-11-02

### Added

- Authoring guidance for per-agent response rules and the persona's
  `plain_language` levels, with role-specific examples and a test suite that
  combines a style judge criterion with a report-only long-sentence check.
  Contract snapshots now describe these settings where the instance publishes
  them; older instances still warn `package_field_unknown` and ignore them.

## [0.2.15] - 2026-10-29

### Fixed

- The release signs the offline bundle with GitHub's OIDC token only and
  retries a failed attempt, instead of waiting for an interactive sign-in no
  one can complete. The CLI, skills and plugin are unchanged from 0.2.14; this
  version also makes them npm's `latest` again, which 0.2.13 had become when it
  was published after 0.2.14.

## [0.2.14] - 2026-10-28

### Added

- `cavelon chat` (MCP `chat`) warns when an active solution's published
  version answers while the solution has unpublished draft changes: a change
  applied since publishing is not what answered. The warning names the draft's
  revision, the published version and the `--draft` command that tries the
  draft. Nothing is said with `--draft`, for a solution without a draft, or
  where the instance does not report `has_draft`.

## [0.2.13] - 2026-10-28

### Changed

- `cavelon chat` (MCP `chat`) answers with an active solution's published
  version, as visitors get it, with a personal access token too: it sends
  `source: "api"`, so the turn counts as API traffic on the instance (the
  tenant's API limits and processing-step cap apply). Before, a token whose
  role holds `playground.use` was a Playground run and got a pending draft
  with or without `--draft`. `--draft` keeps answering with the draft as a
  Playground run. A solution that is not active has no published version and
  still answers a person's token as a Playground run. On an instance that does
  not publish `source` on chat nothing changes, and a personal access token is
  warned that a pending draft may answer.

## [0.2.12] - 2026-10-28

### Added

- `cavelon chat --file <path>` attaches a file to the message: it is uploaded
  to the turn's conversation first and named in `file_ids`, so a solution's
  wait for a file still being read can be tried. `cavelon chat --draft` asks
  for an active solution's unpublished draft (`preview_draft`). A personal
  access token holding `playground.use` chats as the Playground does and gets
  the draft without it too; `--draft` is refused before sending where the
  draft cannot be had (an API key, a token without `playground.use`). Both
  options are refused before anything is sent on an instance that does not
  publish them.
  A tenant whose document uploads are off refuses the file with
  `chat_uploads_off`, which names the Admin setting instead of the token's
  role, and the message is not sent.
- `cavelon validate` warns about a solution's `settings.attached_documents`
  value the instance would ignore (`attached_documents_value_ignored`) or
  clamp (`attached_documents_wait_clamped`), with the bounds the package
  schema publishes. An instance whose schema does not describe the setting is
  not checked.
- `cavelon engagement preview` (MCP `engagement_preview`) shows what a visitor
  gets on a page at a moment: the starter questions, the calendar's open doors,
  the banners and the decoration. It uses the folder's engagement rules, or
  the solution's with `--stored`. The instance's read-only preview stores and
  counts nothing; an instance that does not mark it read-only is refused
  before anything is sent.
- `cavelon.yaml` can leave fields to the Admin. `unmanaged` lists JSON
  pointers that `pull` does not write and `apply` does not send.
  `managed_kinds` names the engagement rule kinds the folder manages, such as
  `starters`. `pull` then writes only those, and `apply` imports them with
  `engagement_rules_kinds`, so campaigns edited in the Admin survive. On an
  instance that can only replace the whole list, `apply` leaves it out.
  `validate` warns about fields and rules these settings leave out.

### Changed

- `cavelon test run` without `--suite` no longer runs suites that never vote
  in readiness, such as a campaign's question check: they are listed as
  `skipped` and never change the exit code. `--suite` still runs one. The
  instance's `counts_for_readiness` mark decides where it publishes one; on an
  older instance, the `engagement` and `rule:<id>` tags identify the check.

- The first chat turn carries a `session_id` the kit chose. A turn that is
  not answered within `--timeout` now ends with `chat_turn_timeout` (exit 6):
  the turn goes on on the instance and its answer is stored, so the error
  names the conversation, or the session to find it by, and how to read it,
  instead of suggesting a retry that would run the turn twice. As an MCP tool,
  `chat` waits 45 s and looks the conversation up within its 50 s.
- `cavelon chat` shows the turn's `status` where the instance reports one: a
  cancelled turn reads "cancelled" instead of "(no text)" and exits 1;
  `waiting` and `blocked` are named with the answer; a turn reported with
  status `null` (failed or refused, by a limit for example) reads "did not
  complete" with the instance's message and `limit_error`, and exits 1. An
  older instance sends no status, and its turn is answered, as before.
- `pull` and `fmt` no longer add a key the package schema describes to an
  open map that does not hold it, such as `attached_documents` to a
  solution's `settings`: the instance stores such a map as it comes.
- `validate` and `fmt` check and order `persona.engagement_rules` from the
  instance's package schema: all four kinds, their pages, time windows,
  priority and card layouts. A union tagged by a discriminator (a rule's
  `kind`) is checked against the branch its tag names, so a mistake gives one
  finding, not one per kind.
- The apply preview lists the engagement rules an import adds, removes or
  changes, by id, kind and name, and warns when rules would be removed or
  replaced. On an active solution, persona fields that reach visitors at once
  are named instead of "live traffic stays on the published version", and the
  preview asks for a person. The fields come from the instance's
  `x-cavelon-live` marks and `publication.live_fields`. An older instance is
  read as its docs describe it: the engagement rules, the greeting and the
  teasers.

### Fixed

- `engagement_rules: []` and a left-out `engagement_rules` no longer count as
  the same value. An empty list removes the solution's rules, while a left-out
  list keeps them. The same holds for every list field whose default is null.

## [0.2.11] - 2026-10-22

### Changed

- New-solution guidance now includes connected Canvas Chat/Trigger Start
  nodes and useful saved demo inputs, with Masterloop iteration exceptions.
  Draft creation returns the guidance through CLI and MCP; the support FAQ
  example includes a Chat Start and a demo question covered by its tests.

- Updated the CLI and test dependencies, including the Vitest security fix.

### Fixed

- Testing guidance distinguishes plain-text trigger output checks from JSON
  paths, preventing assertions against a nonexistent `answer` wrapper.

- Removing file-based skills also removes their empty reference directories,
  including when switching from fallback files to a native plugin. Personal
  files remain in place.

## [0.2.10] - 2026-10-22

### Fixed

- Codex setup updates now refresh the plugin and its skills from a registered
  local marketplace without running the Git-only marketplace upgrade command.
  Local checkout and offline bundle files remain unchanged; Git marketplaces
  still update normally. Disabled plugins stay disabled. Update guidance now
  distinguishes Git and local sources.

## [0.2.9] - 2026-10-21

### Changed

- Publication reviews now show readiness warnings and check results before
  the person's single, publication-specific MCP form. The form explains live
  traffic and waiting-run effects and explicitly acknowledges remaining
  warnings. Changed findings invalidate previews, and the kit rechecks the
  review after form approval. Readiness blockers still prevent publication;
  YOLO and terminal fallback retain their existing approval rules.

- Updated the Vite test dependency and its locked development dependencies.
- Release setup documentation reads GitHub's published immutable OIDC subject
  before configuring the Windows signing federation.

## [0.2.8] - 2026-10-20

### Added

- Windows release signing now uses Azure OIDC authentication with short-lived
  tokens in the protected release environment and a profile-scoped signing role.
  The workflow requires a valid Authenticode signature before publishing.
  Existing client-secret signing remains supported; incomplete enabled
  configuration fails the release.

- Solution-publication inspection, publish, draft discard and pinned-version
  rollback commands/MCP tools when offered by the instance. Live publication,
  rollback and draft removal keep fresh person confirmation in YOLO, bind
  reviewed versions/revisions/affected waiting runs, and never force readiness.
  Apply and solution listings preserve optional draft/publication metadata.

- `trace --kind conversation --trace <id> --export <file>` saves the instance's
  original JSON export and integrity manifest through CLI or MCP. Output stays
  inside the solution and never overwrites a file; the saved file's SHA-256 is
  reported separately from the instance's unverified signature.

- Document privacy and table support: `kb documents`, `kb files` and
  `kb download` (also MCP tools) show held documents and conversion file ids,
  save readable PDFs/workbooks without overwriting files, and preserve the
  instance's privacy summary. KB processing settings use the model registry
  entry id; the setup and `read_document(file: ...)` are documented.

### Fixed

- Excel downloads preserve their binary bytes rather than decoding the OpenXML
  MIME type as text. A held upload needs human review and does not deactivate
  replacement documents. Both document-release operations stay dashboard-only,
  including in a person's token terminal and in YOLO mode.

### Changed

- Refreshed optional published chat/page-context, tenant quota/parallelism and
  execution-identity metadata, preserving older-instance fallbacks and feature
  defaults. Testing guidance distinguishes unattended runs from activation
  evidence and documents trace-export access and integrity limits.

- WinGet manifests use Microsoft's recommended 1.12 schema. Native Windows CI
  and releases validate, install, verify the command hash/version and uninstall
  the portable package; missing WinGet no longer silently skips qualification.
  Public winget availability still depends on Microsoft's repository acceptance.
  A manual CI run can verify installation from the public community source and
  records the exact command and installed version before availability is announced.

## [0.2.7] - 2026-10-14

### Fixed

- The Windows installer retries short-lived file-sharing and lock violations
  for up to two seconds per move, including replacement and rollback. Persistent
  locks and other errors still fail; verified identical executables stay in place.
- The scripted OpenCode runtime check no longer waits on the public npm
  registry. With the kit's plugin configured, OpenCode 1.18.35 installs
  `@opencode-ai/plugin` before its first session. A stalled registry reproduces
  the intermittent Windows startup timeout's signature: no client output,
  provider or instance calls. A loopback stand-in now refuses that install, and
  failures keep bounded client log tails and registry requests. Whether this
  caused the Windows stalls is not yet confirmed.

### Changed

- Updated the MCP SDK, native credential-store dependency and development tooling.
- CI uses updated pinned GitHub Actions and checks each MCP error-catalog code
  separately, keeping the same coverage with a bounded deadline per case.

## [0.2.6] - 2026-10-14

### Fixed

- MCP approval failures, cancelled forms and missing answers offer the exact
  own-terminal confirmation command instead of reporting a person's refusal.
  A failed form request routes later previews on that connection to the terminal;
  explicit declines still change nothing and are never retried automatically.
- API discovery and execution recognize pure POST searches when the instance
  explicitly publishes `x-cavelon-read-only: true`. Knowledge-base searches on
  those instances no longer ask for a personal confirmation. Unknown POSTs and
  explicit person-only or confirmation requirements keep their existing guards.

### Changed

- Scripted coding-client qualification retains bounded failure diagnostics before
  sandbox cleanup, including startup timeouts without client output. The
  intermittent Windows OpenCode startup stall remains under investigation.

## [0.2.5] - 2026-10-13

### Fixed

- The macOS piped installer reads setup answers from the terminal's actual
  device, avoiding Bun's `/dev/tty` input hang. If the device cannot be found,
  installation keeps unspecified choices and explains how to finish setup.

## [0.2.4] - 2026-10-13

### Added

- Database connection commands accept public SSH bastion, Kerberos and listener
  redirect settings. Instance, test and run output shows published private targets,
  SSH/engine steps, run surface and redirect evidence, with older-instance fallbacks.
- `db test-run <slug> --draft` validates and tests package SQL before apply, without
  saving it. Write tests report dry-run/rollback evidence and never retry an ambiguous outcome.
- Saved query delete, enable, disable and rename commands preview first and require
  the person's approval. Delete prints removed assignments; pull follows a rename.
- Validation warns about Citus administrative calls and visible unconfirmed write
  paths. Database contract snapshots, errors, documentation and skills cover the
  instance's current connector behavior, compatible engines and optional Db2 support.

### Fixed

- Generic API calls refuse published secret fields in personal terminals as well
  as agent sessions. Connection CA changes and weaker TLS direct a token to the
  Admin where the instance publishes the person-only restriction.
- Confirmation guidance names approved workflow paths instead of suggesting that
  turning query confirmation off alone permits an unattended write.

## [0.2.3] - 2026-10-12

### Added

- Installers now offer separate plugin/skill updates and a personal YOLO choice
  for agent-managed MCP sessions. Updates preserve login and unspecified choices;
  explicit flags support unattended installs. Restart the agent to apply them.
- `cavelon setup --update` refreshes agent plugins, owned user skills and the
  current solution's generated setup. `setup --mcp-mode yolo|standard --yes`
  changes only the personal MCP startup preference; `--no-yolo` overrides it for
  one process. Scope binding and critical-change approval remain unchanged.

## [0.2.2] - 2026-10-12

### Added

- Opt-in `--yolo` for a CLI invocation or MCP process automatically previews
  and executes eligible routine changes within one target scope. Critical
  changes still require a person's answer; permissions and request binding
  remain unchanged. See [Confirmations and YOLO mode](docs/confirmations.md).

### Changed

- Routine draft work and known routine generic API changes no longer ask for
  an extra chat approval. Default mode retains exact-preview confirmation;
  a critical change uses one native dialog or the person's own terminal.

## [0.2.1] - 2026-10-09

This patch keeps solution-owned files within their solution and preserves the
private configuration/cache boundary across MCP solution selection. Update the
CLI and plugin together; existing 0.2 MCP entries keep their release-line pin.

### Fixed

- Check generated files, local state, previews, manifests and environment files
  through the same solution boundary, including files that do not exist yet.
  Initialization checks destinations before creating a draft or writing files.
- Keep relative private configuration and cache locations anchored to the MCP
  process directory when a tool selects a child solution. Internal solution
  links and repository-owned worktree hooks remain supported.
- Preserve Windows drive roots during manifest discovery in the standalone
  executable, avoiding an incorrect `path_outside_solution` refusal. (#253)
- Report initialization filenames relative to the selected solution even when
  its directory has another filesystem path spelling.

## [0.2.0] - 2026-10-09

The release line moves to 0.2: the plugin and the MCP entries the kit writes
start `npx -y @cavelon/cli@0.2 mcp` when no `cavelon` is installed, and
`setup` and `init --update` move the entries 0.1 wrote. Database connections
accept the `oracle` dialect where the instance publishes it.
[Upgrading from 0.1 to 0.2](docs/upgrading-to-0.2.md) says how to move each
part, or go back. Person approval on native Windows, WSL and macOS, and each
customer's model, network, offline and database pilot, remain separate gates.

### Added

- Oracle database connections, where the instance's OpenAPI publishes the
  dialect: `db connections create --dialect oracle`, and `db login-script
  oracle` (or `--dialect oracle`) prints the instance's profile-based
  read-only login script (`YOUR_SCHEMA` when no `--schema` is given).
  `validate` warns of what the instance refuses at save time in one
  recognizable `SELECT`/`WITH` read or `INSERT`/`UPDATE`/`DELETE` write:
  `DBMS_*`/`UTL_*` packages, `HTTPURITYPE`, database links and PL/SQL
  keywords (`forbidden_keyword`), and in a write also `RETURNING`
  (`write_statement_refused`); a PL/SQL block or several statements are left
  to the instance. `q'[…]'` literals are read as text and a trailing semicolon
  is accepted. An instance older than Oracle refuses the dialect locally
  where it serves its OpenAPI. (#237)
- [Upgrading from 0.1 to 0.2](docs/upgrading-to-0.2.md): the new pin, and
  steps for each install route, the plugin and `setup`'s files, solution
  repositories (`init --update`), CI ranges and offline machines, with a way
  to stay on or go back to 0.1.
- A [customer pilot](docs/customer-pilot.md) checklist and report template:
  credentials stay with people, the coding model and the instance's
  execution provider are separate customer decisions, and evidence is
  labeled automated, simulated or actual person.

### Changed

- The release-line pin is `@cavelon/cli@0.2` in the plugin and in the MCP
  entries `setup` and `init --agents` write. Entries that start the installed
  `cavelon mcp`, and the offline packages, are unchanged. Documentation, MCP
  and CI examples name `@cavelon/cli@0.2` and `cavelon>=0.2,<0.3`. An entry
  with personal options or another command or range keeps its pin until you
  change it.

### Fixed

- An MCP entry in the exact form an earlier release line wrote
  (`npx -y @cavelon/cli@0.1 mcp`, or its `cmd /c` form) stays the kit's own:
  `setup` and `init --update` move it to the 0.2 line and `setup --remove`
  takes it out, instead of leaving it as a personal server. Entries with
  personal options, and other servers, settings and comments, stay as they
  are. (#240)
- `setup --agents` help names `goose` and `omp`, which setup already
  accepted. (#242)

## [0.1.18] - 2026-10-09

Saved database queries accept list parameters for `IN` and `NOT IN` filters,
including JSON-array test values and workflow arguments. Maintained repository
tooling prepares supervised person-approval checks on additional hosts; actual
Windows, WSL, macOS and customer qualification remain separate.

### Added

- Maintained portable person-approval supervisor for loopback child-solution
  deleting imports and query-limit changes, with own-terminal and Pi/OMP native
  TUI drivers, simulated safety checks and separately attested machine-readable
  evidence. Windows, WSL, macOS and editor qualification remain open.

- Database query list parameters, where the instance publishes them: `list`
  and `max_items` travel through pull, fmt and apply. `validate` refuses a
  context, optional or non-string/integer/number/date list, `max_items`
  without a list, a list outside `IN (:name)` or `NOT IN (:name)`, and a write
  query that asks the person first with `max_items` above 20, by the
  instance's codes, which `explain` explains. `db test-run --value` takes a
  list as a JSON array. A workflow Tool Call node's `input_schema` must
  declare a list argument as an array. An older instance gets no list checks
  and scalar values as before.

## [0.1.17] - 2026-10-09

Cline, Kilo, Goose and OMP native setup complete the seven-client extension;
database tenant limits show published caps and counts. Linux person checks
cover native dialogs in OpenCode, Pi, Kilo, Goose and OMP, and the person's own
terminal for Qwen and Cline. Native platform workflows, human UI and customer
pilots are recorded separately in the [qualification matrix](docs/coding-agent-qualification.md).

### Added

- Reproducible released-client CLI workflows for all seven pinned clients on
  native Linux x64, macOS arm64 and Windows x64. Each uses generated setup and
  the standalone Cavelon artifact for two synthetic draft/test/trace journeys;
  Qwen uses its native deferred tool search/call flow. No person answer or
  real provider is used; human UI and customer network/model checks stay separate.

- Goose native user YAML extension and skills, safe setup/check/update/removal,
  preserved configuration layers and personal settings, and session shell guards.
  Interactive CLI forms ask the person freshly; headless confirmation refuses.

- OMP native profiles, autoload extension and skills, independently from Pi.
  Preserve personal YAML and compatible MCP bindings, and recheck canonical
  user policies before tool startup. Native TUI approval asks the person afresh,
  while print/RPC uses the person’s terminal (#225).

- Published database connection/query limits and current counts in `db instance`
  and `limits`, with source, platform defaults and key/source filtering.
  Operator tenant overrides work when metadata publishes only `tenant_change`;
  an omitted explicit tenant now gives actionable guidance. Refreshed response
  schemas, both creation-refusal codes and database-limit documentation (#221).
- Kilo-native CLI/editor settings and skills, preserved compatible OpenCode
  and operator configurations, ownership-based lifecycle and bundled CLI
  server/TUI approval plugins. Effective binding changes refuse tool dispatch;
  editor/headless approval uses the person’s terminal. Its native shell hook
  and guarded launch protect person-only commands (#220).
- Cline shared native user MCP setup and skills, independent CLI configuration
  overrides, project skills without an ineffective project MCP file, and safe
  ownership-based check/update/remove. Guarded changes use the person’s own
  terminal; the coding client needs a process-scoped guarded launch. CLI and
  editor qualification remain separate (#213).

## [0.1.16] - 2026-10-08

OpenCode and Pi native approval, Qwen Code CLI setup, and guarded imports from
multi-solution repositories. Cline, Kilo, Goose and OMP follow separately.

### Added

- OpenCode and Pi user setup and project init with all four skills and bundled
  native adapters. Each guarded change asks the person in the client's UI;
  built-in MCP and headless modes retain the own-terminal route. See the
  [qualification matrix](docs/coding-agent-qualification.md) for tested versions,
  platforms and limits (#193, #198, #201).
- Safe native check/update/remove with exact config bindings, references and
  asset hashes. Personal entries, comments and permissions are preserved;
  edited assets and concurrent config changes refuse. Failed writes roll back.
  Portable project profiles and verified user/project ownership prevent duplicate
  tools. npm and standalone carry versioned assets, hashes and redistribution
  licenses without runtime dependency downloads (#201).
- Qwen Code CLI native commented settings, user/project skills, direct
  `QWEN_HOME` support and managed MCP policy diagnostics. Lifecycle operations
  track only kit-owned files; guarded changes use the person's own terminal
  (#207).

### Fixed

- Root MCP sessions can select a child solution with `solution_dir`, including
  its environment and saved deleting-import preview. Selection is confined to
  the original workspace, isolated per call and retained in hints and terminal
  fallbacks. Every guarded import still requires fresh person approval (#203).
- Recognize Pi's `PI_SESSION_ID` and Qwen's `QWEN_CODE` shell markers. Pi
  sessions that disable environment exposure need a process-scoped
  `CAVELON_AGENT=1` launch (#194, #207).
- Token login from recognized coding-agent shells refuses before reading
  input, contacting the instance or replacing the login, including
  `login --token-stdin`. Log in from your own terminal (#208).
- Concurrent contract-cache replacement retries transient Windows sharing
  locks with a bounded wait. Failure preserves the old file and removes only
  the writer's temporary copy (#211).

## [0.1.15] - 2026-10-08

Clear responsibility for guarded changes: the kit asks the person; the
instance binds its confirmation to the exact request.

### Changed

- Clarified guarded-change confirmation (#189): the kit asks the person before
  each guarded change, through the MCP client's dialog or their own terminal.
  The instance binds its confirmation id to the token, tenant and exact
  request; it does not verify the person's answer. Updated MCP instructions,
  skills, API guidance and the published contract wording. Codes, header and
  flow stay the same, with no extra Admin approval step. Database passwords
  and **Allow write queries** remain person-only in the Admin.

## [0.1.14] - 2026-10-07

Database connection and query authoring, Chat User readers, workflow query
nodes, accurate activation previews and reliable Windows reinstalls.

### Added

- Conditional identity guidance from the instance's optional
  `needs_a_person_when`: `whoami`, API discovery and MCP tool descriptions
  show it separately from unconditional restrictions. Dedicated query tests
  with `end_user.*` parameters and test runs choosing a Chat User refuse an
  API key before execution only when the matching restriction is published.
  Ordinary query tests, unrestricted readers, suites with a saved reader,
  personal access tokens and older instances keep their existing behavior.

- Write-query interfaces (#171): query packages retain
  published `kind`, `max_affected_rows`, `requires_confirmation` and
  `max_calls`; validation warns on explicitly disabled connection writes
  and confirmation-required workflow nodes. Query and run output carries
  the instance's write settings, dry-run/rollback and commit evidence,
  without inventing omitted values. The published refusal catalog includes
  `tool_call_limit_reached` and ambiguous outcomes are never retried.
  Passwords, privilege acknowledgment and enabling writes stay in the Admin.
  Workflow Tool Call argument/identity checks are preserved. The current
  budget counts direct nodes and Agent stages together across the workflow
  run, including iterations, concurrent branches and resume. Read queries
  have no run cap, and ordinary chat per-turn limits are unchanged.

- Database connection management (#170): `db connections create`, `update`,
  `delete` and `ca` follow `database_connectors.manage`, validate published
  fields and upload only public certificates. Passwords stay in the Admin;
  creation prints the `needs_a_person` step. `db login-script` prints only
  the instance's published login SQL (this build offers `read_only`), and
  `db schema` explores the catalog read-only under the manage gate. Optional
  `allows_writes` is output only; enabling writes stays in the dashboard.
  Includes a [connect-a-database walkthrough](docs/connect-a-database.md),
  connection skill guidance and compatibility with older routes/principals.

- Database query authoring from package files (#169): `pull`, `validate` and
  `apply` retain published query definitions, and a personal access token
  holding `database_connectors.manage` may apply them. Query writes always
  need the person's approval, including on drafts; MCP asks the person and
  an agent shell prints their terminal command. After approval, the kit sends
  the instance's nonce for that exact import or API query mutation. Unchanged
  definitions remain unguarded, and refused credentials get the instance's
  permission blocker and an actionable next step. Older metadata keeps its
  fallbacks. Connection commands and write-query semantics are separate.

- `chat --as-chat-user <id>` and `test run --as-chat-user <id>` read
  knowledge and identity-bound database queries as a selected Chat User
  (#172). Test overrides apply to each run and never edit saved suites.
  Published permissions are checked before sending, older instances refuse
  unsupported selection explicitly, and `api list_chat_users` exposes
  `email_verified` to choose a reader for email-bound queries.

- Workflow Tool Call nodes for saved database queries (part of #171):
  `validate` checks model-sourced argument names, explains missing queries
  with `tool_call_database_query_missing`, and warns when a trigger path
  reaches an identity-bound or non-anonymous query. The published schema and
  error catalog, authoring skill and docs include a Transform feeding the
  query and a Router branching on `{error, message}`. Checks follow each
  instance's schema; dynamic payloads still need runtime validation.

### Fixed

- MCP session guidance follows the instance's published database manage
  permissions, including authorized personal access tokens. Query approval
  remains required; passwords and enabling writes stay with a person in the
  Admin (#186).

- Connection deletion checks published person-only restrictions and known
  missing manage permission before offering a preview or confirmation. An
  older principal that omits permissions still leaves the final decision to
  the instance (#170).

- Re-running the Windows installer leaves a byte-identical, verified executable
  in place (#180), so an open MCP process or file handle cannot block an
  already up-to-date installation. Version labels alone never skip replacement.

- `activate` reads a null single-read `channel_count` from the matching
  published solution-list row (#174). Unknown reach still needs a person,
  as does a true or omitted readiness `takes_default_route` flag, including
  assigning an unassigned route without `--make-default`. Known no reach
  activates without confirmation only with explicit false. Preview and
  `status` explain the route effect; success reports the actual
  `took_default_route` fields because readiness reserves no state. Schema
  defaults never replace omitted response flags, and person confirmation,
  server confirmation ids, rights checks and the force refusal remain.

- `apply` still previews with an API key when the instance reserves imports
  for a person, but offers no confirm command and names the Admin or the
  person's own personal access token instead (#173). `apply --confirm`
  refuses before sending (`import_needs_a_person`, exit 5). A 403 for an
  operation listed in the credential's `needs_a_person` prefers the person
  hint over the catalog's generic permission advice, retaining specific
  server hints. Personal access tokens and older-instance fallbacks keep
  working as before.

## [0.1.13] - 2026-10-07

The kit as a plugin for more coding agents, an offline bundle, and SQL Server
stored procedures:
- plugin packages for Cursor, VS Code with GitHub Copilot, Copilot CLI, Kiro
  and Gemini CLI, and one install page per client in `docs/install/`;
- `cavelon setup` installs the Gemini CLI extension from the release;
- an offline bundle per release (`cavelon-bundle-<version>.tar.gz`), signed
  with Sigstore, for instances whose developers reach neither GitHub, npm nor
  PyPI;
- SQL Server stored-procedure queries: `validate`, the `db` commands, `apply`
  and `explain` show the instance's procedure checks and refusals;
- `uvx` is named as the install method when `UV_CACHE_DIR` moved uv's cache.

### Added

- SQL Server stored-procedure queries (#162): a query on an `mssql`
  connection may be one call, `EXEC [schema].[procedure] @p = :p, …`, and the
  instance checks the connection's login and the procedure's definition before
  it saves, enables or runs one. The kit shows those checks:
  - `validate` warns, with file and line, of an `EXEC` the instance would
    refuse: not in that form on SQL Server (`procedure_call_form`), or on
    another dialect (`not_select`);
  - `db connections` names a connection where a stored-procedure query cannot
    be saved or run now (`procedure_call_refusal`), and `db queries <query>`
    says that a query calls a procedure and why it cannot run now;
  - `db test` lists the stored-procedure queries whose procedure no longer
    passes (`procedure_findings`), and warns;
  - `db test-run` shows the instance's `notice` (a procedure that ended the
    connector's transaction, and whether its query was switched off), and a
    refused run names the step that lifts the refusal and `cavelon explain`;
  - `apply` and `explain` show the four new codes
    (`procedure_call_form`, `write_privileges_block_procedure`,
    `procedure_definition_unreadable`, `procedure_definition_writes`) from the
    instance's error catalog.
  The `--json` output and the MCP tools carry the instance's new fields as it
  sends them. On an instance older than stored-procedure queries none of
  these fields exist, and the kit says nothing of them.
- Plugin packages for the clients without a marketplace in this repository
  (#155), rendered at release time from `plugin/`, the one source of the skills
  and the MCP entry (`node packaging/render.mjs plugins`), and attached to each
  release with `checksums-plugins.txt` and build provenance:
  `cavelon-agent-plugin.tar.gz` (and `-windows`) in the Agent Plugins 1.0
  format that Cursor, VS Code with GitHub Copilot, Copilot CLI and Kiro (as a
  power) read; a Gemini CLI extension per platform
  (`<platform>.cavelon-gemini-extension.tar.gz`, named so that
  `gemini extensions install https://github.com/goodguys-gmbh/cavelon-dev-kit`
  picks it); and `cavelon-marketplace.tar.gz` for Claude Code and Codex on a
  machine that cannot reach GitHub. `--server installed` renders them with
  `cavelon mcp` in place of the npx fallback. The tests check every manifest
  against the Agent Plugins schemas (kept in `contracts/clients/`) and Gemini
  CLI's rules, and CI has Gemini CLI validate, install and list the extension.
- One install page per client in `docs/install/`: Claude Code, Codex, Cursor,
  VS Code with GitHub Copilot (and Copilot CLI), Kiro, Gemini CLI, and cloud
  agents and CI (`npx`, `uvx`). Each covers the install, the first login, how
  to check that the skills and MCP tools are listed, updating and removing,
  and says what was verified with the client.
- `cavelon setup` installs the Cavelon extension in Gemini CLI from this
  version's release (`gemini extensions install … --ref v<version> --consent`,
  run in an empty folder of the kit's cache, which Gemini CLI then trusts), and
  takes out the files an earlier `setup` wrote there. Where the release has no
  extension (every release up to 0.1.11), it writes the files as before.
  Cursor, VS Code and Kiro keep the files: their plugins install only from
  their own window, VS Code's are off by default, and a Kiro power loads only
  when a prompt names its keywords.
- The update notice in an agent session names how the agent that started the
  server updates the plugin: `gemini extensions update cavelon`,
  `copilot plugin update cavelon`, or for Cursor, VS Code and Kiro the update
  section of their install page.
- An offline bundle per release (#156), for instances whose developers reach
  neither GitHub, npm nor PyPI: `cavelon-bundle-<version>.tar.gz` holds every
  platform's executable, the install scripts, the plugin for Claude Code and
  Codex with an MCP entry that starts the `cavelon` on the PATH (never npx, no
  update check), the skills, the plugin packages for the other clients in
  their offline variant (`cavelon mcp`, never npx), and a
  `manifest.json` listing every file with its size and SHA-256, the version
  and the instance contract versions the release understands (schema:
  `contracts/offline-bundle-manifest.schema.json`). The release workflow signs
  the bundle and its manifest keylessly with Sigstore (`cosign sign-blob`,
  bundle format), so no signing secret exists, and anyone can verify them
  against this repository's release workflow, also offline with Sigstore's
  trusted root. The same inputs build the same bytes.
  [docs/offline-bundle.md](docs/offline-bundle.md) describes the format,
  verifying, installing, and how an instance chooses and serves the bundle
  that fits it.
- `install.sh` and `install.ps1` take a local folder in `CAVELON_DOWNLOAD_URL`
  (such as the offline bundle's `bin`), not only a URL.

### Fixed

- `cavelon --version` and the update notice named pip, with `pip install
  --upgrade cavelon`, for a `uvx` run whose cache `UV_CACHE_DIR` moved; they
  now name uvx, as for uv's default cache.

## [0.1.12] - 2026-10-07

A person confirms what reaches live traffic or the whole tenant, and the
instance binds a confirmation to the request; database connections on SQL Server;
`cavelon` on PyPI:
- live, tenant-wide and destructive changes need the person's own yes, in the
  MCP client's dialog or their own terminal; a coding agent's confirm alone no
  longer sends them;
- on an instance that enforces it, the kit sends the instance's confirmation
  id with such a change, only after that yes; **update before your instance
  enables it**, or those changes are refused (nothing is changed);
- secrets follow what the instance lets a token do;
- `db instance` and CA certificate expiry for database connections, and SQL
  Server;
- `uvx cavelon`, `pipx install cavelon` and `pip install cavelon`.

### Added

- `cavelon` on PyPI (#151): `uvx cavelon` runs it without installing, and
  `uv tool install cavelon`, `pipx install cavelon` or `pip install cavelon`
  install it. Each platform's wheel carries the release's standalone executable
  as its `cavelon` script, so Python is needed only to install it; wheels exist
  for Linux x64 and arm64 (glibc 2.17 or newer), macOS 13 or newer and Windows
  x64. The release workflow builds them from the attested executables after
  the GitHub release and publishes them through PyPI's trusted publishing,
  with attestations. `cavelon --version` and the update notice name uv, pipx,
  uvx or pip as the install method, with its upgrade command, from a marker
  the wheel installs; the latest version is still looked up on GitHub.
- `cavelon db instance` (`db_instance`) says what the instance offers for
  database connections (#146): the dialects it runs, and the addresses it
  connects to databases from (`egress_ips`), which the customer allows through
  their database's firewall, with how many connections each process opens per
  connection. Where the operator named no addresses, it says to ask them. An
  instance older than `GET /api/v1/database-connectors/instance` gets the
  dialects from its capabilities and a line that it does not publish the rest.
  The cavelon-loop skill names it where a person sets up a connection.
- `db connections` shows each connection's CA certificates (subject and
  expiry, `ca_certificates` in `--json`) and warns of one that has expired or
  expires within 30 days, since the connection's TLS check and its queries
  fail from then. An instance that publishes only the fingerprints gets a line
  that a CA is set. It also names a connection whose queries cannot be
  enabled, with the instance's code (`query_enable_refusal`), such as
  `write_privileges_unacknowledged`.
- SQL Server (`mssql`) connections: `db instance`, `apply`'s dialect check and
  `explain` take the instance's word for them, and the skills, `db test`'s help
  and the concepts say that a SQL Server login that can write runs no query
  (`write_privileges_unacknowledged`) until it may only read or a superadmin
  acknowledges it.
- The contract snapshot carries SQL Server: the error catalog's
  `write_privileges_unacknowledged` and its wording of `unavailable` and
  `forbidden_keyword`, and the connections' `write_privileges_acknowledged`
  and `query_enable_refusal`.

### Changed

- `setup`'s refusal to change something without a terminal to ask is now
  `yes_required` (was `confirmation_required`, which the instance now uses for
  its own check of a request-bound confirmation).

### Fixed

- The database commands that read name the permission a 403 is missing:
  `database_connectors.view`, which the tenant roles that see tools hold
  (#146).

- An instance that lets only a person signed in to the Admin set or delete a
  secret refuses every personal access token there, not only a tenant API key
  (#149). `cavelon secrets set` then failed after asking for the value, and
  `apply`, `activate`, `status` and `secrets list` sent the person to that
  command. The kit now reads it from `/meta/principal`, whose `needs_a_person`
  lists both operations for the credential:
  - `secrets set` and `secrets delete` refuse before they read a value or send
    anything (`secret_needs_a_person`, exit 5), naming the Admin's Settings ›
    Secrets page;
  - `apply`'s needs and `set_commands`, the reminder after an import,
    `activate`, `status`, `secrets list` and `whoami` ("may set secrets") name
    that page instead of the command, and so does the hint for a role that may
    not set secrets;
  - the MCP server's instructions, the skills and the docs say both ways.
  An instance that does not publish `needs_a_person` takes a personal access
  token there, and nothing changes for it. The contract snapshot carries the
  instance's new wording of `secret_needs_a_person` and
  `approval_needs_a_person`, and `person_only_operation`.

### Security

- A coding agent could confirm a live, tenant-wide or destructive change on
  its own: the preview handed it the confirm token (or preview id), and the
  token is a hash it could even compute, so nothing made a person take part
  (#134). These changes now need the person's own yes on top of the token:
  `harness default`, `activate` where it previews (a solution something
  reaches, or `--make-default`), `deactivate`, `tenant create`, `variables
  set` replacing a value, `variables delete`, `limits set`, `models
  set-limit`, `trigger identity`, `api` for an operation that is not
  read-only, `loop start` unless the trigger's solution is a draft, and
  `apply` of a preview that `show_to_person` marks (tenant-wide sections, an
  active solution, deletions, env/prod; a preview an older cavelon stored is
  held to the person too). Over MCP, once the agent confirms with the token,
  the client asks the person (MCP elicitation) to approve exactly that change,
  and waits up to 10 minutes; a no or no answer changes nothing
  (`confirm_declined`, exit 5), and `apply` sends the preview id to the
  instance only after the yes. A client that cannot ask, and a coding agent's
  shell, leave the confirm to the person's own terminal: the preview says
  `needs_person: "terminal"` and names the command, and a confirm with the
  token is refused (`confirm_needs_person`, exit 5). A preview says
  `needs_person` (`client` or `terminal`) wherever this applies. A draft's
  `apply` and `loop start`, `loop cancel`, `sandbox seed` and `kb upload
  --replace` are confirmed with the token as before, and nothing changes in a
  person's own terminal.
- The instance's binding of a confirmation to the request (#153). An instance that
  publishes `confirmations.enforced` in `/meta/capabilities` refuses a
  personal access token's change to an operation its OpenAPI marks
  `x-cavelon-confirmation` (the default route, activating a solution a channel
  or an active trigger reaches, deactivating an active one, an import that
  writes tenant-wide sections, deleting a variable, a trigger's execution
  identity) without a confirmation id that names exactly that change. Once the
  person approved, in their own terminal with `--confirm` or in the MCP
  client's dialog, and never before, `cavelon` asks the instance for one
  (`POST /api/v1/confirmations` with the method, path and body) and sends it
  with exactly that request; the kit never asks without the person's yes, and an API
  key, which the instance does not ask, never asks. Where the kit does not
  expect the operation to be guarded (`api` from a person's terminal, a
  change whose condition only the instance knows), it asks only once the
  instance answers `428 confirmation_required`, and sends the approved
  request once more. A refusal changes nothing and exits 5:
  `confirmation_required`, or `confirmation_invalid` with `details.reason`
  (`unknown`, `expired`, `used`, `other_change`), whose hint says to run the
  command again; `explain` knows both, with what `cavelon` does about them.
  `api describe` and an `api` preview name a marked operation and when the
  instance asks. On an instance that does not publish `confirmations`, or has
  it off, nothing is asked for. The contract snapshot comes from the
  instance's next build, which adds the route, the marks, the capabilities'
  `confirmations` and the four `confirmation` codes of its error catalog.

## [0.1.11] - 2026-10-06

Permissions and safeguards from a review of what a restricted credential may
do, and database query tools end to end:
- the kit offers, suggests and marks only what the credential may do;
- every changing command previews and asks for `--confirm` where it reaches
  live traffic or the whole tenant;
- an API key refuses another tenant than its own, and previews name the
  tenant, instance and mode;
- secrets are refused under every coding agent the kit sets up;
- caches are per token and tenant, and private;
- platform docs pages are marked when the token can read but not act on them;
- solutions can declare, validate, apply, test and trace saved database queries.

### Added

- The kit offers and suggests only what the credential may do (#133). It
  reads what a recent instance's `/meta/principal` publishes: the permissions
  its routes accept from the credential (an API key's too, and
  `harnesses.activate` for a token that may activate), `needs_a_person` (the
  operations a person runs instead) and the acting tenant's name and slug.
  `whoami` shows the permissions, an API key's scopes, the operations a
  person runs, and whether the credential may activate and set variables;
  `status` shows the permissions and scopes. The MCP server marks each tool
  whose operation the credential may not send ("Not for this credential: …",
  with who does it instead) and asks the client to list the tools again when
  `use_tenant` or `tenant_create` chooses another tenant. `api list`
  (`api_list`) marks each operation (`may_send`, `needs_a_person`, `needs`),
  and `--usable` (`usable`) leaves out those it may not send. Hints that
  would suggest `cavelon activate` (`apply`'s not-applied status, `status`'s
  default route, `harness default` of a draft, `chat` with a draft,
  `deactivate`) name who activates instead where the credential may not. On
  an older instance, which does not publish these, a person's token is read as
  before (`may_activate` for activation) and an API key's permissions are not
  guessed: nothing is marked, and the kit behaves as before. Which
  permissions an operation needs is published only in a refusal, so the kit's
  table of them only marks and hints; the instance still decides.

- `docs search` and `docs get` (`docs_search`, `docs_get`) mark a platform
  page that the token can read but not act on (#132). The instance lists the
  platform operators' pages to a person with a platform role whatever their
  token may do; where it says a page's audience (`(audience: platform)` at the
  end of its line in `llms.txt`, or the page's `X-Docs-Audience` header), and
  `/meta/principal` says the token cannot act in Platform mode (a tenant API
  key, a personal access token without Platform mode, or one whose ceiling
  leaves it no platform role), the page gets `audience` and a `mark` ("Platform
  page: the actions it describes need a personal access token with Platform
  mode; …"), in `--json` before the page's markdown and in the text under its
  title. An instance that does not say a page's audience gets no mark.

- Database query tools end to end (#140). A solution whose agents call saved
  database queries (`tool_type: database_query`) round-trips: `pull` writes
  each query into `package/tools.yaml`, and `fmt`, `validate` and `apply` keep
  it. `validate` checks a query's `:name` placeholders against its parameters
  and each parameter's type and constraints, with the instance's codes
  (`bind_mismatch`, `parameter_context_not_string`, …), and warns
  (`database_query_changed`) for each query tool whose query, name or
  description differs from the last pull or apply, which only a superadmin
  may change, and (`database_query_fields_ignored`) when a query tool's
  `params_json_schema` or `default_config` changed, which the instance
  ignores. `apply` reads `database_connector_enabled`, the dialects and
  `may_write_queries` from the capabilities and says before the preview that
  a token's query change stops the whole import and how to apply the rest; a
  blocked preview adds that hint under its blockers.
- `cavelon db connections`, `db queries [<query>]` and `db runs <query>` read
  the tenant's database connections, saved queries and a query's runs (no
  values, no rows); `db test <connection>` and `db test-run <query> --value
  name=value` run the tenant Owner's connection test and test run. Over MCP:
  `db_connections`, `db_queries`, `db_runs`, `db_test`, `db_test_run`.
- `trace` shows the code a failed database query call answered the model with
  (`error_code`, such as `identity_required`), suggests that span, and points
  to `cavelon explain`.
- The skills say how to declare a query tool and its identity parameters, the
  connection a person sets up in the Admin first, and how to test against a
  test database.
- The contract snapshot carries the database connector: the package schema's
  query tool, the connector's error codes, its capabilities and the routes the
  `db` commands call.

### Fixed

- A refused variable says who sets it (#133). `variables set` and
  `variables delete` turn the instance's 403 for a role that may not manage
  the tenant's settings (a Builder's) into `permission_missing`, naming the
  permissions and who sets it instead (a tenant Owner, in the Admin under
  Settings › Variables or with their own token), as a refused secret does;
  `apply` says so under "needs variables", and the skills no longer tell an
  agent it may set any variable.
- A 403 the instance sends without a hint names what the credential lacks,
  by its kind (#133): the permission the refusal names ("Missing
  permissions: …", "Missing one of permissions: …") or, where it names none,
  what `/meta/principal` and the operation say; a personal access token hears
  about its role and ceiling, an API key about its scopes (never a ceiling),
  with the scope a refusal names, and an operation the instance keeps for a
  person says so with the instance's reason. `details` carries `credential`
  and `permissions` or `scope`.

- Some commands changed state without a preview, while `deactivate` and
  `harness default` needed one. Now these preview what they would do, change
  nothing without `--confirm`, and take the preview's confirm token over MCP
  (`confirm`) and from a coding agent's shell (`--confirm <token>`), with the
  same rules as the others: `tenant create` (`tenant_create`), which names the
  tenant and plan it would create; `variables set` (`variables_set`) where it
  replaces another value, showing the old and the new one (a new variable is
  still set at once); `loop start` (`loop_start`), which names the trigger, its
  solution and the payload, since a run acts as the caller and spends budget;
  and `activate` of a solution that a channel or an active trigger already
  reaches (the solution's `channel_count`, the triggers bound to it), which
  names them. On an instance that does not publish `channel_count`, or whose
  triggers the token cannot list, `activate` previews too and says what it
  could not tell. A draft that nothing reaches activates at once, as before.
  With `--make-default`, one preview and one token cover the activation and
  the default route. `activate --confirm` is no longer refused without
  `--make-default`. The skills and the MCP server's instructions say which of
  these previews an agent shows the person: all of them, except a
  `loop start` for a trigger of a draft solution in a test environment.
  [Security](docs/security.md#every-changing-command-and-its-guard) now lists
  every changing command and its guard (#137).

- A tenant API key ignored the tenant a command named: with `CAVELON_TOKEN`
  holding a key for tenant A and `env/prod.yaml` naming tenant B,
  `cavelon apply --env prod` previewed and imported into A without a word,
  and `apply --confirm` skipped its other-tenant check for keys. The kit now
  asks the instance which tenant the key is in and refuses a command whose
  `--tenant`, `CAVELON_TENANT`, env file or `cavelon.yaml` names another, with
  `tenant_mismatch` (exit 2), naming both, before anything is sent there;
  `login` with a key checks `--tenant` the same way, and a confirm with a key
  of another tenant is refused with `preview_other_tenant`. Where the instance
  does not tell a key its tenant's slug or name, a tenant named by slug is not
  checked and the command warns; a tenant named by id always is (#136).
- Previews did not say where they act. Every preview (`apply`, `api`,
  `limits set`, `models set-limit`, `harness default`, `activate
  --make-default`, `deactivate`, `loop cancel`, `trigger identity`,
  `sandbox seed`, `kb upload --replace`, `variables delete`, `secrets delete`)
  now has an `acts on:` line and a `target` field: the instance, the tenant by
  name, slug and id, where the tenant was named, and the mode (in the tenant,
  or Platform mode outside any tenant, or no tenant at all). An agent's
  `tenant` argument, or a Platform-mode token with no tenant chosen, is now
  visible to the person who approves. `apply --confirm` names it too (#136).
- `use_tenant` over MCP rewrote the tenant stored for the person, so an
  agent's call moved where their later terminal commands went. It now chooses
  the tenant for that MCP session only and never writes the person's config;
  `clear` resets the session's choice, and `tenant_create` with `use` switches
  the session the same way. Commands printed for the person in that session
  carry the session's tenant (#136).
- The cache of resolved tenant slugs never expired: a renamed or reused slug
  kept pointing at the old tenant's id, also after a login with another token.
  Each cached slug now holds for the token that resolved it (stored as a
  fingerprint, never the token) and for a day. When the instance refuses a
  request in a cached tenant with 403 or 404, the slug is resolved again: a
  read goes to the tenant it names now, and a change is not sent again but
  refused with `tenant_moved` (exit 4). The old cache is no longer read (#136).
- `secrets set` and `secrets delete` had no agent check: in a coding agent's
  shell, `echo v | cavelon secrets set NAME` sent the value, while
  `cavelon api` refused the same call as for a person only. Both are now
  refused there with `operation_for_a_person` (exit 5), with or without
  `--confirm`, before a value is read or anything is sent (#135).
- `cavelon` did not recognise Kiro's shell, although `cavelon setup` sets
  Kiro up, so there a bare `--confirm` confirmed and `cavelon api` sent
  operations kept for a person. It now recognises the Kiro CLI
  (`AGENT_CONTEXT_OUT`, set only while its agent runs a command) and the Kiro
  IDE (`TERM_PROGRAM=kiro`, which the IDE sets in every terminal it opens, so
  each of them is guarded), as well as OpenCode (`OPENCODE`), Grok Build
  (`GROK_AGENT`) and Codex's `CODEX_CI`. Every agent `setup` supports is now
  recognised from what it sets itself, checked by a test for each (#135).
- A refusal under a coding agent named the variable that made `cavelon` take
  the shell for an agent's ("A person's own terminal is not guarded: it does
  not set CLAUDECODE"), which told the agent how to get past the guard.
  Refusals now say that a person runs the command in their own terminal, and
  `operation_for_a_person` no longer carries `agent_variable` (#135).

- The docs index the instance lists depends on who asks (a platform operator
  in Platform mode also gets the platform pages), but `cavelon` cached one copy
  per instance version for every token on the machine, so whichever token read
  it first decided what `docs search` and `docs get` (over MCP `docs_search`
  and `docs_get`) found: an operator missed the platform pages after a tenant
  token filled the cache, and a tenant member's agent saw their titles after an
  operator's. The index is now cached per audience, as `llms.<hash>.txt`, the
  hash a SHA-256 prefix of the token and the tenant it is sent with, never the
  token itself (#130).
- The capabilities carry one tenant's published limits, but `cavelon` cached
  them once per instance version, so offline `validate` checked tenant B's
  package against the limits of whichever tenant was read last (for example,
  `branches_run_in_sequence` for a tenant whose fan-outs run in parallel).
  They are now cached once per tenant, as `capabilities.<hash>.json`, the hash
  a SHA-256 prefix of the tenant (of the token's audience for a token that
  sends none), and `status --offline` reads the copy of its own tenant. The
  OpenAPI, error catalog and package schema are the same for every tenant and
  stay shared (#130).
- The contracts cache was readable to every user on the machine (files `0644`,
  folders `0755`) although it names the instance and its tenants and holds
  their limits. Every file is now written `0600` in `0700` folders, and a
  folder an earlier version left open is narrowed on the next write (#130).

## [0.1.10] - 2026-10-05

Fixes from an agent test against a live instance: every command `cavelon`
prints keeps the `--tenant` and `--env` it was given, and over MCP a next step
is the tool call rather than a CLI command. `init` writes a manifest,
a Builder is told who sets a secret, and previews show what actually changes.

### Added

- `cavelon init` writes a minimal `package/manifest.yaml` (the package format
  and the tenant's id and slug, from the fields the package schema requires),
  so `validate` passes before the first pull; the first `pull` replaces it.
  `init` in a folder without one writes it too, and `validate` and `explain
  package_schema_invalid` say where a missing manifest comes from (#121).
- `cavelon whoami` says whether the token may set secrets ("may set secrets",
  `may_set_secrets` in `--json`), where the instance publishes the token's
  permissions; it is advice, read from the permission names the instance's
  refusal gives today, and refuses nothing (#123).

### Changed

- A token whose role may not manage secrets (a Builder) is told who can:
  `secrets set` and `secrets delete` reword the instance's refusal
  (`permission_missing`) with who sets the secret instead; the instance
  decides, so a renamed permission never turns away someone who may.
  `activate` and `status` name a secret the readiness gate says is not set,
  and with such a token, that a tenant Owner sets it, in the Admin or with
  their own token (#123).
- `apply` reads the instance's `tenant_wide.would_import` and `left_out` where
  it sends them, and falls back to `applied` where it does not. The preview's
  `--json` reports `would_import` instead of `imported` and `applied: false`, as
  a preview applies nothing; after a confirm, `tenant_wide` comes from the
  import's result where the instance sends one (#124).
- `apply --include-tenant-wide` warns of a change for every solution only where
  the preview says a tenant-wide section changes; when the sections equal the
  instance's it says they are sent as the instance holds them (#122).

### Fixed

- Every command `cavelon` prints now carries the `--tenant`, `--env` and
  `--instance` it was given: the confirm lines of `deactivate`, `activate`'s
  default route and `harness default` dropped `--tenant`, so outside a
  solution folder a confirm run as printed acted in the tenant `cavelon use`
  stored (#119). The commands are built in one place now, which also covers
  the hints, `next` and `resume` fields and text of the other commands; a
  command that acts in no tenant (`docs`, `explain`, `use`) gets no
  `--tenant`, and `login` none of what it just stored.
- Over MCP, a next step is the tool call with its snake_case arguments, as
  JSON, never a `cavelon` command line: `activate`'s default route names
  `harness_default` (its confirm takes the preview's `confirm_token`),
  `operation_status` resumes with `operation_status`, and `init` names
  `harness_new` with the solution's slug and name, then `pull` (which brings
  the draft's own manifest), then `validate` and `apply`. A command only
  a person runs (`secrets set`, `login`) stays a command line. The tools' and
  arguments' descriptions name the arguments in snake_case (`make_default`,
  `include_tenant_wide`, `replace`) and other tools by name, and `init`'s
  `harness` no longer says the tool creates a missing solution (#120). The
  CLI's help and text output keep the CLI's spelling.
- Over MCP, the fixed hint texts name tool calls too, through the same
  builder as the printed commands: the kit's error catalog and code hints
  (`explain`'s `hint`, `cli_fix` and `kit_hint`, a refusal's `hint`),
  `validate`'s finding hints, a test-case status's next step, the trace's
  knowledge-outcome hints and the MCP server's instructions. A tool without
  arguments is named alone (`status`); a person's command (`login`,
  `secrets set`) stays a command line. In a terminal these hints keep the
  `--tenant`, `--env` and `--instance` the command was given (#126).
- Run by a coding agent, a confirm line printed before its preview exists
  (`activate`'s default route, a running loop's stop command, a hint) ends in
  `--confirm <confirm_token of its preview>` instead of a bare `--confirm` its
  shell refuses; a seed's resume line carries the token it confirmed with (#126).
- `init` from a terminal that creates the draft names `pull` before
  `validate`, since a new draft's own manifest comes from its export.
- A change in a long field (an agent's `system_prompt`) shows where the two
  values differ, with a little context, instead of the same cut-off start on
  both sides (#122).
- `kb upload --dry-run` gives a file identical to an active document the plan
  `identical` instead of `replaced_by_name`, and no longer counts it under
  "Would upload" (#122).
- `secrets list` names the secrets the folder's `package/required_secrets.yaml`
  declares before the first apply, instead of saying no package declared one (#122).
- `pull --include-tenant-wide` no longer names tenant-wide sections the export
  carries empty (#122).
- `cavelon explain token_mismatch` explains what a confirm with another
  change's token returns (#122).

## [0.1.9] - 2026-10-05

A developer who works only through a coding agent now hears of a new release:
the MCP server tells the agent when `cavelon`, the Cavelon plugin or the
folder's skills are behind, with the commands that update them.

### Added

- A developer who works only through a coding agent now hears of a new
  release: the MCP server looks up the latest release as a session starts
  (the terminal notice's lookup, daily cache and `CAVELON_NO_UPDATE_CHECK`) and
  adds one warning to the session's first tool result when something is
  behind, for the agent to pass on: `cavelon`, with the update command for the
  way it was installed; the Cavelon plugin, whose MCP entry now tells the
  server its version (`CAVELON_PLUGIN_VERSION`), with the update commands of
  the agent that started it (Claude Code or Codex); an installed plugin from
  before this change is read from its own manifest in the folder Claude Code
  names (`CLAUDE_PLUGIN_ROOT`), also when `cavelon` runs through `npx`; and the
  skills
  `cavelon init --agents` wrote in the solution folder, with
  `cavelon init --update`. It holds the first tool call at most 1.5 seconds,
  says nothing when the lookup fails, and never speaks for a build from a
  clone or in CI; for `npx` it speaks only of the plugin and the folder's
  skills. `docs/installation.md#updating` shows what an agent-only user sees.

## [0.1.8] - 2026-10-05

`apply` and `pull` take the instance's name for the tenant-wide flag,
`--include-tenant-wide`, and `apply` shows the instance's own report of the
tenant-wide sections it leaves out or the active solutions they reach. The MCP
server now refuses the CLI's spelling of a tool argument.

### Added

- `cavelon apply` shows the instance's own `tenant_wide` report from the
  preview: the tenant-wide sections a solution's import leaves out, or, with
  the flag, the active solutions they reach (`tenant-wide: … change for every
  solution of the tenant, reaching the active solutions …`, and
  `tenant_wide.reaches_active_solutions` in `--json`), and asks for a person
  naming them. `tenant_wide.reported_by` says whether the instance reported it
  or the kit read it from the package files, as on an instance that sends no
  report. A confirm that sent the flag says which sections it imported for
  the whole tenant.
- A finding in a tenant-wide file of a solution's folder (such as
  `model_endpoint_limit_without_base_url` on a Model Registry row) says that a
  solution's apply leaves that section out unless `--include-tenant-wide`; the
  endpoint limit checks name `cavelon models set-limit` for one row's limit.

### Changed

- **The MCP server refuses the CLI's spelling of a tool argument.** Since
  0.1.6 the tools spell their arguments in snake_case and took the CLI's
  spelling (`make-default`) with a warning; that grace period is over. A call
  with `make-default` now fails with `unknown_argument`, does nothing, and
  names `make_default`.
- `apply --tenant-wide` and `pull --tenant-wide` are now
  `--include-tenant-wide`, and the MCP tools' `tenant_wide` argument is
  `include_tenant_wide`, the instance's name for the flag. The 0.1.7 spellings
  are still taken, with a warning, and will be refused in a later release.
- The contract snapshot's package schema marks the six tenant-wide sections
  (`x-cavelon-scope: tenant`) as the instance publishes them, so tests cover
  `model_role_defaults`, `realtime_config`, `telephony_config` and `kb_orders`
  as well; an instance that marks none still falls back to `tenant_settings`
  and `model_registry`.

## [0.1.7] - 2026-10-05

Fixes from a second round of agent tests: hints keep the tenant you named,
`init --new` creates a solution next to a similarly named one, tenant-wide
sections are left out unless you ask for them, `kb upload --dry-run` says when
a file is identical, and docs, help and skills match what the commands do.

### Added

- `cavelon apply --tenant-wide` imports a solution package's tenant-wide
  sections (`tenant_settings`, `model_registry`, …) with it, through the
  instance's `include_tenant_wide`. Without it a solution's import leaves them
  out, as the instance now does, and the preview says which it left out. With
  it, the preview names them (`tenant-wide: … change for every solution of the
  tenant`, `tenant_wide` in `--json`) and says to show it to a person. On an
  instance that does not publish `include_tenant_wide`, which imports them with
  every solution's package, `apply` says so and asks for a person too.
- `cavelon init --harness <name> --new` creates the solution as a draft even
  when an existing solution's name is close to it, which `init` otherwise
  refuses as a likely typo. A name or slug the tenant already has is refused
  (`solution_exists`).
- `cavelon validate` warns about a tenant-wide section in a solution's folder
  (`tenant_wide_section`).
- `cavelon kb upload --dry-run` names each file whose bytes are those of an
  active document of the knowledge base, under any name: "identical to the
  active document …; nothing new would be created (deduplicated)", and in
  `--json` under `identical` with the document it matches. It compares the
  SHA-256 of each local file with the `file_sha256` the instance now publishes
  on its documents; a same-named document the file is identical to is no
  longer listed as replaced or deactivated. On an instance that does not
  publish the hash, the dry run stays as it was (`content_compared: false`).

### Changed

- `cavelon apply` remembers why a stored preview went, so its confirm says so
  (exit 4) instead of "No open preview" (exit 2): `preview_superseded` when
  another preview was imported after it (`details.superseded_by`),
  `preview_applied` when it was imported already, `preview_discarded` after
  `--discard`, and `preview_expired` also for one a newer preview removed. An
  id the folder never stored stays `preview_unknown` (exit 2).
- A preview that changes nothing (`changes: none`) says "Nothing to import",
  stores no preview and prints no confirm command (`nothing_to_import` in
  `--json`).
- `apply` for a solution that is not on the instance yet still exits 1
  (`solution_not_found`); the `cavelon harness new` command it names now
  carries the `--tenant` you gave, so the draft lands in that tenant.
- `cavelon fmt` names each file whose comments it drops (`comments_dropped`
  in `--json`; `--check` says so first) and points at `git diff` only when the
  files were committed.
- `cavelon schema` calls a list whose entries take several shapes so (a
  step's `evaluation_criteria`: "list of 9 shapes", not "list of string"), and
  never cuts a command in the table of fields with fields of their own.
- `cavelon status` and `whoami` say where the tenant came from in words:
  outside a solution folder, the tenant chosen with `cavelon use`, which holds
  for every folder without a `cavelon.yaml`. `status` counts the operations of
  other solutions it leaves out ("1 operation of other solutions not shown").
- `cavelon docs search` finds the agent graph's pages for "handoff" and
  "consult", and suggests English words only for a German question.
- `cavelon pull --tenant-wide` asks the export for the tenant-wide sections
  (`include_tenant_wide`), which a recent instance otherwise leaves out of a
  solution's export, so the flag wrote nothing. It says when the export
  carries none. A tenant-wide file a pull leaves alone is listed under `kept`.
- Help and `docs/commands.md` show a confirm flag as `--confirm [<token>]`
  with both forms: the bare flag in a person's terminal, and the token its
  preview printed from a coding agent's shell, which refuses the bare flag
  (exit 5). The examples show both.

### Fixed

- `cavelon kb upload` of a file whose content is already active says only
  that it was deduplicated: no "Both versions answer" note and no `cavelon
  wait` for the operation that ingested the document once (`operation_ids`
  leaves it out), and `--replace` never deactivates that document.
- A YAML file with a quote that is never closed is reported at the line where
  the quote opens, not at the end of the file.
- `cavelon validate` warns (`solution_slug_mismatch`) when a test suite's
  `harness_slug` names another solution than `cavelon.yaml`, also when the
  package has a `harnesses` section.
- The getting-started sample output matches the CLI: preview ids `pv1_…`,
  the operations' phases (`ready` for an upload, `completed` for a test run),
  `errors` in a test run's summary, the instance's readiness checks, and
  `init`'s next step for an existing solution.
- The commands `cavelon` prints carry the `--tenant` and `--instance` given on
  the command line: the closest solutions and `harness new` after a miss, and
  the `init` a command outside a solution folder names. Copied, they acted in
  the tenant `cavelon use` chose. `init` no longer says that `init --harness
  <name>` creates a solution it has just refused.
- `cavelon deactivate` and the docs say that a deactivated solution is
  `inactive`, not a draft again as 0.1.6 said. `deactivate` takes the
  preview's token in a coding agent's shell, like the other confirming
  commands; the lists of those commands now name it.
- `pull`, `apply` and the docs no longer say that `apply` sends a tenant-wide
  file for the whole tenant: a solution's import leaves it out unless
  `--tenant-wide`.
- A confirm refused as a stale preview names what changed since, where the
  instance says it (`changed` in its 409): "The target changed since preview
  `<id>`: agents of solution 'support'; nothing was imported.", and
  `details.changed` in `--json`. Without it the message stays as before.
- `cavelon schema` words a field without listed fields with the right article
  ("It is an object", "Each entry is an object", not "a object"), and a test
  covers that an object-or-null field lists its properties
  (`agents.model_settings_extra` shows `reasoning_effort` where the instance
  declares it).
- `cli/README.md` no longer says that `apply` creates a solution the tenant
  does not have: it stops with `solution_not_found` and names `cavelon harness
  new`, as since 0.1.6. It says that `init --from` creates the draft (the MCP
  tool names the command instead), and the command table lists `cavelon chat`.

## [0.1.6] - 2026-10-05

Safer and clearer for agents: confirmations over MCP are bound to the preview
that was shown, a stale preview no longer imports silently, and a preview never
creates a solution. Validation and the schema explain more before an import,
fmt and pull agree, trace shows each assertion and the answer, and new
`cavelon chat` and `cavelon deactivate` let you try a solution that is not the
default route and take one back to draft.

### Added

- `cavelon chat <message> --harness <solution>` sends one message to a
  solution and prints its answer, with the session to continue (`--session`)
  and the conversation to trace. It is the way to try an active solution that
  is not the tenant's default route; a draft answers a person's token as a
  Playground run. MCP tool `chat`.
- `cavelon deactivate` takes an active solution out of live traffic: it
  previews, and deactivates only with `--confirm` (over MCP, the preview's
  `confirm_token`). The tenant's default route is refused before anything is
  sent (`default_route_deactivate`, exit 5), and an instance that publishes no
  deactivate route is said so (`operation_unavailable`). MCP tool `deactivate`.
- `cavelon trace <test run>` names each case's knowledge outcomes from its
  result's `tool_calls` (`Knowledge: content_gap` under a case that did not
  pass, `knowledge_outcomes` per case in `--json`); `null` for a result from an
  older instance or run that records none.
- `cavelon apply --discard <preview-id>` (or `--discard all`) forgets stored
  previews, so none is left for a later agent to confirm. A stored preview
  expires after a day: its confirm exits 4 (`preview_expired`), `cavelon
  status` lists each open preview with when it expires, and a new preview
  removes the expired ones.
- `cavelon apply --confirm <id> --allow-stale` imports what a preview showed
  although the package files changed since.
- `cavelon schema` reaches nested types: by path (`cavelon schema
  agents.handoffs`, `cavelon schema test_suites.test_cases.steps`) or by type
  name (`cavelon schema PackageAgentHandoff`, which also says where it is
  used), with required fields, allowed values and a minimal entry. A section
  names the fields that have fields of their own, and adds an example with one
  entry of each nested list (a handoff; a test case with a step and its
  criteria). Where entries take several shapes, as a step's
  `evaluation_criteria`, each shape is listed with its fields; `--json` carries
  `nested`, `nested_example`, `shapes` and `used_in`.
- `cavelon validate --strict` fails (exit 3) on warnings too.
- `cavelon pull --tenant-wide` writes the tenant-wide sections of a solution's
  export, which `pull` now leaves out (see below).
- `cavelon validate` checks the names a test step's assertions point at:
  `answered_by` and `handoff_to` naming an agent the package lacks is an error,
  `tool_called`, `tool_not_called` and `min_results`' `tool` naming a tool that
  is neither in the package nor the tenant's a warning, each with "did you
  mean".
- `cavelon validate` warns when the package names another solution than
  `cavelon.yaml` (`solution_slug_mismatch`), as after copying an example under
  another name.
- **Test and trace results show each assertion and the answer.** `cavelon
  trace <test run>` lists under each step its assertions with pass or FAIL
  (expected and observed for a failed one), the judge's criteria with their
  scores, and the answer it judged, shortened (`assertions[]` and `answer` in
  `--json`, the whole answer with `--full`); `test run --wait` names a failed
  case's failed assertions and its answer.
- A knowledge search's retrieval span (`trace … --span <id>`) shows its query,
  `knowledge_outcome` and hits as a table (`retrieval` in `--json`), and its
  attributes as the object they hold where the instance sends them as a JSON
  string, even one encoded twice.
- `cavelon explain` knows the values of `knowledge_outcome`
  (`usable_evidence`, `content_gap`, `unusable_hits`, `retrieval_fault`,
  `deliberately_unanswerable`, and the agent's `no_usable_evidence`): from the
  instance's error catalog (area `knowledge_outcome`) where it lists them,
  else from its documented meaning. The cavelon-testing skill maps the value
  the agent records to the one the trace shows.
- `cavelon status` says whether the folder's solution is the tenant's default
  route and which one is, and names the tenant (`name`, `slug`).
- `cavelon setup --check --strict` fails for every agent found that is not set
  up.
- `cavelon api describe` shows whether the instance keeps an operation for a
  person (`person_only`) and which body fields are secret values
  (`secret_fields`).
- `cavelon kb upload` reads each document's `upload_outcome` (created,
  replaced, deduplicated) where the instance reports it, and on an older
  instance recognises a file whose content was already an active document:
  it says nothing new was created instead of "Uploaded".

### Changed

- `cavelon apply` no longer creates the solution an env file names when it is
  missing, so a preview changes nothing on the instance. It stops with
  `solution_not_found` and names the `cavelon harness new <slug> --name <name>`
  that creates the draft (the name only from a `harnesses.yaml` entry with
  that slug). `cavelon init --harness <name>` creates the draft instead, named
  as given with a slug from the name, and `init --from` creates the package's
  only solution; as MCP tools neither creates one, and `init` names the
  `harness new` call. A name close to an existing solution's is refused with
  the closest ones, so a typo creates nothing.
- `init`'s question lists the tenant's solutions as "This tenant has 1
  solution; choose it, or start a new one:", so the numbered "new" entry is no
  longer read as a second solution.
- `knowledge_base_without_search_tool` counts `list_documents` (and its older
  name `list_kb_docs`) as reaching a knowledge base, beside `search_documents`,
  also under a tenant tool whose `builtin_key` names it; validate no longer
  reports the built-in document tools (`list_documents`, `read_document`,
  `save_document`) as unknown tools.
- `package_duplicate_key` and `package_field_unknown` link to the instance's
  page on package import and export (`concepts/harnesses`).
- The getting-started guide and the skills match the CLI again: `init`'s
  output, `cavelon login` instead of `npx` in step 2, seven sections, the
  preview's warnings, copying the example under your own name (knowledge bases
  are matched by name across the tenant), picking the model with `cavelon
  models list`, `temperature` on reasoning models, trying and deactivating a
  solution, re-running the whole suite after a prompt change, and a neutral
  document id in the loop skill.
- The examples use `gpt-5.4-mini` with the instance's default temperature
  (0.4), and say to pick a model the tenant offers with `cavelon models list`.
- **Over MCP, a tool confirms only the change its preview showed.** `api`,
  `limits_set`, `models_set_limit`, `loop_cancel`, `sandbox_seed`,
  `trigger_identity`, `harness_default`, `activate` with `make_default`, and
  `kb_upload` where it would deactivate documents return a `confirm_token`
  with their preview, and change something only when `confirm` is that token:
  a hash of the change, the tool, the tenant and the instance. `confirm: true`
  is refused (`confirm_token_required`), since it let an agent skip the
  preview or send another body than it showed; a token of another change
  returns the new preview with `token_mismatch` and exit code 4. The `api`
  tool's token is the one `cavelon api` prints in an agent's shell for the
  same request. A client that sent `confirm: true` must preview first and pass
  the token.
- **In a coding agent's shell, `--confirm` takes the preview's token.** Run
  by a coding agent (`CLAUDECODE`, `CODEX_THREAD_ID`, … or `CAVELON_AGENT=1`),
  `limits set`, `models set-limit`, `loop cancel`, `sandbox seed`,
  `trigger identity`, `harness default`, `activate --make-default`,
  `kb upload --replace`, `variables delete` and `secrets delete` print their
  preview with the same `confirm_token` the MCP tool returns, and the command
  that confirms exactly that change (`--confirm <token>`). A bare `--confirm`
  changes nothing there and exits 5 (`activate` refuses it before it
  activates); a token of another change exits 4. A person's terminal keeps the
  plain flag, as before. `cavelon api` with a bare `--confirm` in an agent's
  shell now exits 5 as well (it exited 0 with the preview).
- **MCP tool arguments are spelled in snake_case**, as the server's
  instructions and the docs name them: `make_default`, `keep_both`,
  `dry_run`, `idempotency_key`. The CLI's spelling (`make-default`) is still
  taken in this release, with a warning. An argument a tool's schema does not
  list is refused (`unknown_argument`, exit 2), naming the closest one; it
  used to be dropped without a word, so `activate` with `make_default`
  activated without previewing the default route.
- `cavelon api` refuses an operation kept for a person
  (`operation_for_a_person`) and a secret body field
  (`secret_field_for_a_person`) with exit code 5, "needs a person", instead
  of 2.
- `cavelon harness default` refuses a draft (`solution_not_active`, exit 4)
  and names `cavelon activate --harness <slug> --make-default`; it used to
  preview and exit 0 with "or the instance may refuse".
- `cavelon tenant create` refuses before sending (`permission_missing`, exit
  7) when the token may enter Platform mode but its ceiling holds no platform
  role with `tenants.manage` (a tenant role such as `tenant_builder`).
- `cavelon setup --check` lists an agent found on the computer but never set
  up for Cavelon as `skip`, and no longer exits 1 because of it.
- `cavelon status` in a solution folder leaves out the running operations of
  another solution (a test run names its solution, a running loop's trigger
  run its trigger, which names it; an instance that names the solution on the
  run is read directly) and says how many; an
  active solution no longer reads "active, ready to activate".
- `whoami`, `status` and the MCP `whoami` name a tenant given by id
  (`cavelon.yaml`, `--tenant`) that is none of the token's memberships, as an
  operator's is, instead of showing `name: null`.
- `cavelon trace … --trace <id>` suggests the span to open first: the one
  that failed, else the last model call, else the knowledge search; it
  suggested the root span, which has no content.
- `cavelon kb upload` says "1 file", and with `--wait` reads the documents'
  statuses after the wait instead of repeating "pending".
- `cavelon api list --limit 0` lists every operation, as `api --limit 0`
  does.
- `cavelon pull` points at `git status --short` for new files before `git
  diff` (which shows nothing for an untracked file), and outside git at the
  files it listed.
- `cavelon docs search` finds the persona page for greetings, the widget for a
  website or embedding, the tool and secret pages for a tool's API key, and
  the Playground and traces for a wrong answer, in German and English; "agent"
  counts less, and "debugging" matches "debug".
- **A stale preview no longer imports.** `cavelon apply --confirm <id>` after
  the package files changed in what they hold (not formatting or comments)
  exits 4 with `preview_files_changed`, naming the files, and imports nothing;
  it used to warn and exit 0. `--allow-stale` keeps the old behaviour.
- After a confirmed import, `pull` compares with the package files as the
  instance now holds them. A file that changed after the preview counts as the
  instance's only when the instance's export holds the same content, so a
  comment or formatting change after the preview no longer makes the next
  `pull` refuse, and an edit the instance lacks is still protected.
- `fmt` and `pull` agree on the export's form. `fmt` also fills `[]` and `{}`
  for a list or object field that has a default the schema cannot show, and
  numbers the entries of a list that leave out an `…_order` field
  (`sort_order`, `display_order`, `step_order`) by their position, so test
  cases keep their written order instead of the instance's (by name). `pull`
  compares a file with the export as the instance reads both: a field the
  export spells out (`memory_config: {}`, `tags: []`, `max_output_tokens:
  null`, a default) and the file leaves out is no change, so the first pull
  after an apply rewrites only what changed on the instance.
- `pull` writes a test suite back to the file it was pulled into or applied
  from, whatever its name, instead of a file named after the suite; the
  mapping is kept in `.cavelon/pulled-files.json`.
- `pull` of a solution leaves the tenant-wide sections out of the solution's
  folder: those the package schema marks `x-cavelon-scope: tenant`, or on an
  instance that marks none, `tenant_settings` and `model_registry`. A file of
  one already there is kept, with a warning that `apply` sends it for the whole
  tenant. The tenant's full configuration (`pull` without a solution) keeps
  them.
- `cavelon validate` does not print "Valid" while a reference the import
  preview will block is left (`package_reference_unknown`,
  `package_model_unknown`): it says the preview will block it unless it exists
  on the instance by then (`blocking_count` in `--json`).
- `cavelon validate` reads a tenant's list the package needs (models, skills,
  tools, knowledge bases, solutions) when no pull or `models list` has read it
  yet, instead of skipping the check; with `--offline` it names each check it
  skipped (`Not checked: …`, `skipped` in `--json`).
- `cavelon validate` findings: a misspelt assertion `type` (`answerd_by`) is
  one finding with the closest type instead of one per criterion shape; an
  unknown field gets a suggestion that starts with it (`description` →
  `description_override`); a required field under another name points at the
  misspelt field's line; invalid YAML names the parser's line, and what names
  the entries of a file that cannot be read is not reported; a schema
  finding's hint is the CLI's (`cavelon schema agents.handoffs`), also where
  the instance's catalog has an API hint for the code.

- The contract snapshot is refreshed from an instance that publishes a test
  step's criterion shapes in its package schema (judge criteria as text or
  `{text, dimension}`, assertions by `type`), marks secret body fields
  (`x-cavelon-secret`), replaces a same-named document on upload
  (`replace_existing`, `replaced_document_ids`), and documents assertions and
  knowledge outcomes on its regression-testing page. The tests now check
  assertions against the published shapes instead of a hand-made fixture, and
  play an older instance by taking those additions out.
- `cli/scripts/scrub-contracts.mjs` also drops a sentence of the published
  texts that names an issue outside parentheses.

### Fixed

- `cavelon trace <test run>` shows a failed case's judge reasoning once when the instance recorded no error, instead of twice.

## [0.1.5] - 2026-10-04

Agents get further on their own: validate catches broken references, unknown
fields and models before an import, the preview says what will change and
what blocks it, re-uploading a file replaces it, the persona and the default
route are part of authoring, test steps can check routing, and `brew install`
works on macOS and Linux.

### Added

- Homebrew: `brew install goodguys-gmbh/cavelon/cavelon` on macOS and Linux;
  the release workflow updates the formula in goodguys-gmbh/homebrew-cavelon
  on every release, and `brew upgrade cavelon` updates.

- `cavelon harness default [solution]` (MCP tool `harness_default`) makes a
  solution the tenant's default route, the one its chat and widget answer with
  where no solution is named. Without `--confirm` it changes nothing and names
  the current default and the one that would replace it
  (`default → Default (default) now; would become Support (support)`).
- `cavelon activate` says when the solution is not the tenant's default route,
  and `--make-default` previews making it the default; with `--confirm` as
  well, it changes it (`default_route` in `--json`). An instance that does not
  mark the default says nothing of it.
- `cavelon harness list` marks the default route in a DEFAULT column; an
  instance that does not mark it leaves the column out (`is_default: null`).
- `cavelon fmt` (MCP tool `fmt`) brings hand-written package files into the
  form the instance's export gives them, from the package schema, offline:
  the defaults it fills in, its field order, block lists. The first `pull`
  after an apply then rewrites only what changed on the instance.
  `--check` writes nothing and exits 3 when a file would change.
- `pull` and `init` write `package/persona.yaml` with every field the
  instance's schema lists; a field that is not set is a comment with its
  default, so the persona's shape is visible. A file of placeholders only sets
  nothing and sends nothing.
- `cavelon validate` warns when the persona turns a greeting or fallback on
  (or leaves it on by default) with an empty text (`persona_message_empty`).
- `cavelon explain` knows `cavelon`'s own error codes (`operation_not_found`,
  `uncommitted_changes`, …), and adds the command that does what the instance's
  fix asks of an API route (for `package_schema_invalid`: `cavelon validate`
  and `cavelon schema`).
- `cavelon apply` shows the structured preview of recent instances: each
  blocker with its code, package file, line and path, hint and the `cavelon
  explain` command (`blocker_details`); each field it changes as
  `object.field: old → new` (`field_changes` in `--json` and the MCP result);
  and the fields it does not apply, with the command that sets each
  (`not applied: harnesses[0].is_default (set with cavelon harness default
  support)`; `not_applied`). An instance without them keeps today's output.
- The authoring skill has a Persona section (who the assistant is, as opposed
  to an agent's `system_prompt`; greeting and fallback in the content
  language), and the loop skill tells the agent to ask the person before
  making a solution the default route.
- `cavelon schema [section]` (MCP tool `package_schema`) shows the package
  schema the instance publishes: without a section, every section with the file
  it is kept in; with one, its fields (type, required, allowed values, default)
  and the smallest entry that has every required field, as YAML to copy into
  the file. It reads the schema as `validate` does, the cached copy first, and
  works with `--offline`.
- `cavelon whoami` says whether the token may enter Platform mode, with its
  ceiling (`platform mode: not allowed (ceiling tenant_builder)`), and which
  tenants it reaches (`reaches: every tenant (as operator; …)`);
  `credential.platform_mode_allowed` in `--json`.
- `cavelon status` shows the solution's state: draft or active, whether it is
  ready to activate (or the blockers), and its latest test run, from the
  readiness the instance publishes (`solution.state` in `--json`). An instance
  whose readiness does not name the latest run says so.
- `cavelon kb upload` names each file whose name matches an active document of
  the knowledge base, in `--dry-run` and after the upload:
  "bergbahn-faq.md exists (094e95e9…) and stays active". `--replace` replaces
  that document: through the instance's own replacement (`replace_doc_ids`),
  reading what was replaced from `replaced_document_ids` where the instance
  reports it; on an instance whose upload cannot replace, it uploads and then
  deactivates the old document, and only with `--confirm`. On an instance that
  replaces same-named documents by default, `--keep-both` keeps both.
  `--dry-run` now looks the knowledge base up, so it fails for one that does
  not exist. The cavelon-loop skill says how to update a document. `pull` writes
  `.cavelon/inventory.json` next to `inventory.md`, which now lists skills and
  models too.
- `cavelon validate` checks what the schema cannot, each with file and line:
  two entries with one slug (`package_duplicate_key`) and a handoff to an agent
  the package lacks (`package_reference_missing`) are errors; a skill, tool,
  knowledge base or solution that is neither in the package nor among what the
  tenant held at the last pull (`package_reference_unknown`), a field the
  package schema does not have (`package_field_unknown`, "did you mean
  temperature?"), and an agent's `llm_model` outside the tenant's model list as
  `pull` or `models list` last read it (`package_model_unknown`) are warnings.
  A finding carries the closest name as `suggestion`; a required field under
  another name is reported once, as the missing field, with the suggestion.
- `cavelon docs get index` prints the instance's whole docs index.
- `cavelon trace` shows what the agent recorded a knowledge search found:
  `knowledge_outcome` (`usable_evidence`, `content_gap`, `unusable_hits`,
  `retrieval_fault`, `deliberately_unanswerable`) on the search's tool span
  and its retrieval span, in a KNOWLEDGE_OUTCOME column and in `--json`. For a
  test run it names the agent that answered each step (AGENT, `agent` in
  `--json`), and a case that did not pass says `Answered by: <agent>`. An
  instance that records neither shows neither.
- The cavelon-testing skill teaches the step assertions `tool_called`,
  `tool_not_called`, `answered_by` and `handoff_to`, with an example for a
  solution with a handoff, so routing becomes part of the regression.
- `cavelon validate` warns `test_assertion_unchecked`, once per suite file,
  when a test step has assertions (criteria with a `type`) and the instance's
  package schema does not describe a step's criteria: it cannot check them,
  and an instance that does not know a type grades it as a judge criterion.
  Where the schema describes them, each assertion is checked like any other
  field.
- `cavelon apply --confirm` shows the structured blockers of an import its own
  check refuses, as a preview does: code, package file and line, path, hint
  and the `cavelon explain` command (`blocker_details` in `--json` and the MCP
  result), for a `409 package_requirements_changed` and for a 422 of an import
  blocked when it applies. An instance that sends only the `blockers`
  sentences keeps today's output.

### Changed

- `cavelon apply` looks at `ready` before the preview id: a blocked preview
  (which has no id on a recent instance) prints its blockers and no longer
  warns to update the instance.
- `cavelon explain` suggests, for a code it does not know, the codes a typo
  away or with the same start, never one that shares only a common word in the
  middle; `details.similar` in `--json`.
- `cavelon api describe` shows the item fields of a body field that is a list
  of objects, under `<field>[]` (`array of <Item>`).
- `cavelon api` sends the folder's solution as `harness_id` to the persona
  operations (`get_bot_persona`, `upsert_bot_persona`, …) when none is passed,
  and says so: without it they reach the tenant's default route.
- `pull` counts a field spelled `null` and one left out as the same, so a file
  keeps its bytes when only that differs.
- `cavelon tenant create` asks the instance first whether the token may enter
  Platform mode and, there, holds `tenants.manage`. When it does not, it stops
  with exit 7 before sending anything (`platform_mode_not_allowed`,
  `permission_missing`) and names the remedy: a token with **Allow Platform
  mode** and a platform ceiling, or the Admin. `--use` switches to the new
  tenant only once the instance confirms the token acts in it, and says so
  otherwise.
- A 403 from a platform route (the tenants, the platform's settings, the
  administration routes) no longer tells you to check the tenant: its hint says
  the route needs a token that allows Platform mode and points to
  `cavelon whoami`.
- `cavelon tenant list` with an operator's token that reaches every tenant
  says "No memberships of your own; …" with the `--search` to find any tenant,
  and its `--json` marks the list as the person's own memberships
  (`listed: "own_memberships"`, with a `note` on what `total` counts).
- `cavelon api` and `cavelon api describe` find an operation by a looser
  spelling (`createTenant` or `create-tenant` for `create_tenant`) and say
  which one they took; a near miss names the closest operations. A parameter
  passed as an option (`--harness_id x`) gets the hint to pass `harness_id=x`.
- `cavelon api` takes the request body with `--body`. `--json <body>` still
  sends it, with a warning, and will be removed in a later release; `--json`
  alone prints JSON as on every command.
- `pull` no longer refuses files as the last pull wrote them or the last
  confirmed `apply` imported them, in a git repository without a commit as
  outside git: `.cavelon/pulled-files.json` now holds the digests of both.
  Files git lists are matched in a solution that sits in a subfolder of the
  repository too.
- The MCP tool `operation_status` waits when given a `timeout`, until the
  operations settle or the time passes, at most 50 seconds (a longer timeout is
  cut there, with a warning); without one it returns the state at once.
  `wait` and `operation_status` report `timeout_ms` and `waited_ms`, and
  `timed_out` is true only when the whole timeout was waited, never for a
  state read once. The tool's description and the server's instructions say
  the same.
- The MCP descriptions of `init` and `pull` say that they change nothing on
  the instance (`pull` only reads it) and write files in the solution folder,
  instead of "Changes the instance; may delete or overwrite."
- `cavelon status` reads the instance's version now instead of from the
  cache, and offline marks the cached one with when it was read; `whoami`
  marks a cached version too. Its text shows the quotas it cannot read, and a
  403 on the quota usage says that the token's ceiling (named) does not read
  them and who does, instead of the raw refusal; `limits` says the same.
- `cavelon docs search` drops English and German stop words, matches whole
  words (in a simple base form, so "testing" finds "test" but "latest" does
  not), weighs rare words above common ones, looks German words for the core
  concepts up in English (Wissensbasis, testen, Standard, Bot), and lists only
  pages that match well, instead of every page that shares a letter sequence.
  When nothing matches, it says so, with the words it looked for, English
  words to try and `cavelon docs get index`. "Wie lade ich Dokumente in eine
  Wissensbasis hoch?", "Wie teste ich meinen Agenten?" and "Wie mache ich
  meinen Bot zur Standardantwort für alle Nutzer?" now find the concept page
  first.

- `cavelon login` and `cavelon setup` let an operator whose token reaches
  every tenant choose the tenant later: Enter at the question stores the token
  without a tenant, as `--token-stdin` does, and says how to choose one with
  `cavelon use`. The question now reads "Which tenant to start in? (type part
  of its name, or press Enter to choose later)", and the line above it says
  that the token works in every tenant, one at a time, switched with
  `cavelon use`, or chosen per command with `--tenant` and per solution folder
  with `tenant:` in `cavelon.yaml`. A token for a list of tenants still
  chooses one, with Enter taking the default the instance marks.

### Fixed

- `cavelon fmt` no longer adds a judge criterion's `dimension` to a test
  step's assertions (`{type: handoff_to, value: …}`) on an instance that
  describes a step's criteria; the instance refuses an assertion with a field
  it does not take. Where a value can take several shapes, `fmt` now picks the
  one whose `type` matches, and leaves a value that fits none as written.
- `cavelon validate` reports, where a value can take several shapes, only what
  the closest shape says (`missing required field "value"`) instead of every
  shape's complaint, and names a field that is not allowed (`field "agent" is
  not allowed here`).

## [0.1.4] - 2026-10-04

Agents keep to what is meant for them: `cavelon api` run by a coding agent
now applies the guards of the MCP tool, fields the instance marks as secret
are never sent from an agent, and every test-case status is explained.

### Added

- `cavelon explain` explains the test-case statuses that are neither pass nor
  fail: `calibration_required`, `pending_review`, `not_run`, `not_evaluated`
  and `skip`, with what each means and what to do next. They are no error
  codes, so the instance's error catalog does not list them.

### Changed

- `cavelon api` run by a coding agent applies the guards of the MCP `api`
  tool. `cavelon` sees an agent by the variable its shell tool sets
  (`CLAUDECODE`, `CODEX_THREAD_ID` or `CODEX_SANDBOX`, `CURSOR_AGENT`,
  `GEMINI_CLI`, `COPILOT_CLI`, `COPILOT_AGENT`, `AI_AGENT`), or by
  `CAVELON_AGENT=1`. There, it refuses an operation the instance keeps for a
  person, keeps its files in the solution folder, and for an operation that is
  not read-only prints the request with a token and sends exactly that request
  only when run again with `--confirm <token>`. A person's terminal is
  unaffected.
- The `api` tool, and `cavelon api` run by a coding agent, refuse a body that
  sets a field the instance marks as a secret value (`x-cavelon-secret`), in
  nested objects and arrays too, before sending anything
  (`secret_field_for_a_person`). An instance that marks no field behaves as
  before.
- `test run --wait` and `wait` print a short reason next to a count that waits
  for a person ("1 calibration required (a knowledge base or value the case
  needs was not ready)"), name the waiting cases with the reason the instance
  recorded, and say which `cavelon explain` to run. The cavelon-testing skill
  lists the statuses.
- The getting-started guide and the security page say which token ceiling to
  pick for which task (Observer, Builder, Tenant Owner, Platform mode only for
  platform operators) and to keep **May activate** off unless the token should
  put solutions live, and link the instance's page on personal access tokens.
- CI pins every action by commit, like the release workflow.

## [0.1.3] - 2026-10-04

The easy start: install with one line on macOS, Linux or Windows without
Node.js, `cavelon setup` sets up your coding agents and logs you in, and
tenants and solutions are chosen by name.

### Added

- `cavelon setup`: from "I have the kit" to "my coding agent can build a
  Cavelon solution" in one guided step. It finds Claude Code, Codex, Cursor,
  VS Code with GitHub Copilot, Gemini CLI and Kiro (their command on the `PATH`
  or their user settings folder), shows in plain words what it will change for
  each, asks once and does it: Claude Code and Codex get the Cavelon plugin
  through their own plugin commands; the others get the `cavelon` MCP server in
  their user MCP configuration and the skills in their user skills folder. The
  server starts as `cavelon mcp` when `cavelon` is installed, otherwise through
  `npx` (`cmd /c npx` on native Windows, where Claude Code and Codex also get
  the server next to the plugin). It changes only its own entries, leaves a
  `cavelon` server or skill file of yours alone, and records what it did, so a
  second run changes nothing. Then it logs in through `login`, choosing the
  tenant by name, and says the next step. `--check` reports each agent, starts
  the MCP server once and checks the login; `--remove` undoes exactly what
  setup did. `--agents`, `--instance` and `--yes` for use without a terminal;
  it is not an MCP tool.
- `cavelon` without Node.js: each release carries a standalone executable for
  macOS (Apple silicon and Intel), Linux (x64 and arm64) and Windows (x64),
  built with Bun from the tagged commit, with `checksums.txt` and a build
  provenance attestation per file (`gh attestation verify`). The executable
  keeps the token in the system's credential store, or in the user-only file
  where there is none, as the npm package does, and reads no `.env` or
  `bunfig.toml` from the folder it runs in.
- One-line install: `curl -fsSL https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.sh | sh`
  on macOS and Linux, `irm https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.ps1 | iex`
  in Windows PowerShell 5.1 or 7. The scripts pick the executable for the
  system, check its checksum, install it into the user's folder
  (`~/.local/bin`, `%LOCALAPPDATA%\Programs\cavelon`) without root, add that
  folder to the `PATH` once and say where, and print the next step. Running
  them again updates `cavelon`; `--version` (or `CAVELON_VERSION`) installs a
  given release. No telemetry.
- An update notice: when a newer release is out, `cavelon` says so after a
  command, at most once a day, with the one command that updates it the way
  it was installed (the install script again, into the same folder;
  `brew upgrade cavelon`; `winget upgrade goodguys.Cavelon`;
  `npm i -g @cavelon/cli`). It looks the release up on GitHub for the
  executables and on the npm registry for npm, anonymously, for at most 1.5
  seconds, and stays silent when that fails. Never with `--json`, in MCP mode,
  in CI, without a terminal or through `npx`; `CAVELON_NO_UPDATE_CHECK=1` turns
  it off.
- The release workflow builds, smoke-tests and attests the executables after
  staging the npm package, creates the GitHub release, and updates a Homebrew
  tap and writes a winget manifest once those are set up. macOS signing and
  notarisation and Windows signing run once their secrets are set
  (RELEASING.md); until then the executables are unsigned, and
  `docs/installation.md` says what macOS and Windows show for a file
  downloaded in a browser, and what to do.
- Choose a tenant and a solution from a list instead of typing a slug or id.
  `cavelon login` without `--tenant` reads which tenants the token reaches,
  where the instance lists them: it uses the only one and says so; with several
  it shows a numbered list on a terminal, and you type a number or part of a
  name; an operator's token that reaches every tenant asks for part of a name
  and searches. Without a terminal, `login` stores the token and prints one
  ready `cavelon use <tenant>` line per tenant (exit 2, `tenant_required`); a
  token that reaches no tenant is refused with `no_tenant_reached` (exit 7) and
  where to change it. An older instance that lists no tenants behaves as
  before.
- `cavelon use` without a tenant offers the same list; as the MCP tool
  `use_tenant` it returns the tenants as choices and changes nothing.
- `cavelon init` without `--harness`, on a terminal, offers the tenant's
  solutions or a new one by name, whose slug it derives and which it creates as
  a draft; without a terminal, the next steps list the tenant's solutions.
  Without `--tenant`, it asks for the tenant the way `login` does.
- `--tenant` takes a tenant's name, slug or id everywhere, resolved from the
  tenants the token reaches, and `--harness` a solution's name, slug or id. A
  miss names the closest tenants or solutions with the line to run for each.

### Changed

- `cavelon --version` adds how `cavelon` was installed and the command that
  updates it, on the lines after the version; the first line is still the
  version alone. `--version --json` adds `install` (`method`, `path`,
  `update`). The install scripts and the Homebrew formula's test read the first
  line.
- Docs: the README's first steps are now install, `cavelon setup`, and open a
  folder in your agent. Installation describes what `setup` changes for each
  agent and system, citing each agent's documentation; Building with a coding
  agent, Getting started, the MCP page, Security and the FAQ point to it.
- The plugin starts the `cavelon` on the `PATH` (`cavelon mcp`) when there is
  one, and `npx -y @cavelon/cli@0.1 mcp` otherwise, through `sh`. On native
  Windows, add the MCP server yourself as before, now simply
  `claude mcp add --scope user cavelon -- cavelon mcp` with the installed
  `cavelon.exe`.
- `cavelon init --update` keeps an MCP entry changed to start the installed
  `cavelon` (`cavelon mcp`) instead of `npx`, for a team without Node.js.
- Docs: the README's five-minute start begins with the one-line install per
  system, then the plugin, with `npx` and npm as the alternatives.
  Installation covers every way in (the one-line install with its options,
  checking the download, Homebrew and winget, npx and npm), updating and
  uninstalling each, and the proxy settings of the standalone `cavelon`.
- `tenant list` shows name, slug, role and id for every token, `whoami` shows
  the tenant's slug next to its name and id, and `init` writes `tenant: <slug>`
  into `cavelon.yaml` with a comment naming the tenant.
- The README, Getting started, Concepts, Troubleshooting, the FAQ, the
  examples' READMEs and the skills no longer ask for identifiers a person
  cannot find. The examples' READMEs said `cavelon whoami` shows the tenant's
  slug; `cavelon tenant list` does.

- Docs: the README's five-minute start, Installation, Getting started, the
  "before you start" part of Building with a coding agent and the FAQ start
  without a global install. With a coding agent, install the plugin, which runs
  `cavelon` through `npx` by itself; for the commands a person types, `login`
  first, run `npx -y @cavelon/cli <command>`. An alias (zsh, bash and a
  PowerShell function) or `npm i -g @cavelon/cli` is optional, with the
  `EACCES` fix for Node.js installed for the whole system. The docs say once
  that `cavelon` stands for `npx -y @cavelon/cli`, and the commands to type work
  as written in bash, zsh and Windows PowerShell 5.1 (no `&&` between
  commands; what to do when PowerShell refuses to run npm's scripts).

### Fixed

- `cavelon login` without `--tenant` no longer fails with "does not work in
  Platform mode" for a personal access token made for tenant work. It asks who
  the token is before anything else: a token the instance places in a tenant
  on its own (the one tenant it is limited to, or its owner's default) logs in
  and says which tenant it acts in. A token the instance cannot place is
  refused on every route without a tenant, so the instance names none of its
  tenants: `login` and `whoami` stop with `tenant_required` (exit 2) and ask
  for `--tenant <tenant-id>`, and any other command refused without a tenant
  says the same in its hint. A Platform-mode token logs in as before.
- `tenant_not_found` names your tenants by name and id (`details.tenants`
  with `--json`), so a slug the token cannot resolve leads straight to the
  name that works.

## [0.1.2] - 2026-10-04

A security release: upgrade if your coding agent uses `cavelon mcp`. It also
carries the fixes from a review of the whole CLI.

### Security

Upgrade to this version if your coding agent uses `cavelon mcp`.

- Over MCP, the `api` tool returns what it would send (method, path,
  parameters, body) and sends an operation that is not read-only only with
  `confirm: true`. It refuses, even with `confirm`, an operation that changes a
  secret, creates or revokes a credential (personal access tokens, API keys,
  sign-in) or decides an approval (`operation_for_a_person`). The CLI's
  `cavelon api` is unchanged. The server's instructions, `docs/mcp.md` and
  `docs/security.md` now say exactly which tools need `confirm` and which act
  at once.
- Over MCP, every path a tool takes (`api`'s `file` and `body` `@file`,
  `loop_start`'s `input` `@file`, `kb_upload`'s folder, `sandbox_seed`'s
  source, `artifacts_export`'s `out`, `init`'s `from`) must lead, after
  symlinks, into the solution folder (`path_outside_solution`), and never into
  `cavelon`'s config or cache directory (`path_in_kit_directory`). The CLI
  still takes any path.
- Every request URL is resolved before its origin is compared with the
  instance's (`foreign_url`), whatever its spelling, and a relative path
  outside the instance's base path is refused too.

### Added

- `cavelon validate --verbose` says which copy of the package schema it used:
  cached or read from the instance now, when, the instance version and the
  copy's hash; `--json` carries the same as `schema`.
- `docs/troubleshooting.md` has an Approvals section: the refusals of a
  decision by someone an approver rule does not name, and by the requester.

### Changed

- Over MCP, the `api` tool now refuses exactly the operations the instance
  marks for a person only in its OpenAPI (`x-cavelon-person-only`: setting or
  deleting a secret value, issuing, resetting or revoking a credential,
  deciding an approval), read-only or not, and the `operation_for_a_person`
  error carries the instance's reason (`x-cavelon-person-only-reason`, also in
  `details.reason`). On such an instance the words of the path no longer
  decide, so an operation the instance does not mark is previewed and sent
  with `confirm` like any other. An instance that marks no operation keeps the
  previous check by the words of the path. The contract snapshots are
  refreshed from a current instance.
- `examples/expense-approval/`: the approval says who may decide, by the
  policy's rule R8.1 and the amount (`approvers` in tiers: team leads, department
  heads, management), and that nobody decides their own request
  (`forbid_self_approval: true`). Its offline test checks both against the
  package schema.
- `docs/coding-agents.md`: the lesson "Enforce an approval rule through who may
  decide" now puts the rule on the Approval node (`approvers`,
  `forbid_self_approval`), tests that each tier reaches the approval, and lets
  a person decide once per branch; the example brief and the testing section
  say the same. The `cavelon-authoring` and `cavelon-testing` skills say it
  too.
- The contract snapshot is refreshed: the package schema types each node's,
  edge's and trigger's config and a test suite's settings, and the error
  catalog has the refusals of an approver rule
  (`approval_approver_rule_not_met`) and of self-approval
  (`approval_requester_cannot_decide`), which `cavelon explain` explains.

### Fixed

- A command run with `--env <name> --tenant <tenant>` acted in the `--tenant`
  tenant, but the commands it printed (the `--confirm` line of `limits set`,
  `models set-limit` and `apply`, `apply`'s `secrets set` and `variables set`
  lines, the `confirm` field in `--json` and over MCP) carried only `--env`, so
  running them acted in the env file's tenant, and an operator's one-tenant
  run cap became the platform's cap for every tenant. A printed command now
  keeps `--env`, `--tenant` and `--instance` as given.
- `--env <name>` without its `env/<name>.yaml` acted in `cavelon.yaml`'s tenant
  and reported success in every command but `apply` (`variables`, `secrets`,
  `models`, `limits set`, `activate`). Every command that takes `--env` now
  refuses it before anything is sent (exit 2) and names the env files the
  solution has.
- A member's personal access token could not use a tenant's slug when the
  tenant's name differed from it (`init --tenant acme`, `use acme`,
  `cavelon.yaml`'s `tenant: acme` failed with `tenant_not_found`): only the
  names in the memberships were compared. The slug is now read from the
  tenant's own detail (`GET /api/v1/tenants/{tenant_id}`), which a member who
  may view the tenant's settings reads; otherwise the error says to use the
  name or the id.
- `--instance` did not override an unusable `CAVELON_URL` or `cavelon.yaml`
  instance (plain http to a remote host, for example): every command,
  `login` and `logout` included, failed on the URL it was not going to use. A
  URL is now checked only where it is the one chosen.
- On an instance older than the `/api/v1/meta` routes, which answers them 404
  before it checks the caller, `login` stored a wrong API key as a successful
  login. It now checks such a key with one authenticated read and refuses it
  on a 401.
- The contract cache kept instances apart by host, port and path only, folded
  together: `host:8443` and `host/8443`, `/team/a` and `/team_a`, and http and
  https shared one cache, so one instance's OpenAPI could be used against the
  other. Each instance's folder now ends in a hash of its URL; the old folders
  are no longer read (the next online command fills the new one) and can be
  deleted.
- `cavelon wait`, `watch` and `test run --wait` passed a test run that measured
  nothing: they read only the failed and errored counts. They now read every
  count the run's summary carries. Steps or cases not run, technical errors,
  missing results, and a run the instance marks not comparable (or, on an older
  instance, one without a pass rate) exit 1 with the counts named; answers that
  wait for a manual verdict or a value a case needs exit 5. `failed_results`
  carries `counts`, `comparable`, `non_comparable_reasons` and `exit_code`.
- `cavelon loop start` sent no `Idempotency-Key`, so the retry its timeout
  asked for started a second run. It now always sends one
  (`--idempotency-key`, a new UUID by default; `--json`: `idempotency_key`),
  and an exit-8 error of `loop start`, `loop pause`, `loop resume`,
  `sandbox refresh` and `artifacts export` names the key to retry with.
- On an instance that does not serve its OpenAPI, `loop pause`, `loop resume`,
  `sandbox validate`, `sandbox refresh`, `sandbox seed` and `artifacts export`
  failed with exit 3: their `Idempotency-Key` and `If-Match` are now sent as
  headers.
- A response whose body stalled or broke off gave `internal_error` (exit 1);
  it is now `request_timeout` or `network_error` (exit 8), and `kb upload`
  reports the batches it had uploaded.
- `cavelon limits` (and the MCP tool) failed with exit 8 when only the quota
  use could not be read; it now shows the limits, with
  `tenant_quotas.unavailable` saying why the quotas are missing.
- `cavelon limits --json` on an instance older than the limits had no
  `quota_values`; it now has the same keys as on a current instance.
- `cavelon limits set monthly_processing_step_cap` with no cap set previewed
  `0 → none` and reported a change it did not make. It reads the published
  value, takes a cap of 0 as none, and says it is already none; `changed` now
  follows what the instance reports.
- `docs/limits.md` gave `request_invalid` (exit 3) for a value of the wrong
  kind; such a value is a usage error (exit 2), and only a value out of bounds
  is `request_invalid`.
- `cavelon trace <operation>` refused the operation `loop start` prints; it now
  reads the trigger run's traces.
- `pull` outside a git repository overwrote local edits and deleted test
  suites that were never applied, without a word: its check for uncommitted
  changes needs git. Outside git it now refuses (exit 4,
  `uncommitted_changes`) to overwrite or remove a package file that changed
  since the last pull, unless `--force`; a file no pull wrote counts as
  changed. `pull` records each file's digest in `.cavelon/` for this.
- A symlinked package or suite file was silently left out of `validate` and
  `apply` (with `--mode replace`, the import then deleted its section), and
  `pull` replaced the link with a file. A link inside the solution folder is
  now read as its file and `pull` writes through it; a link out of the
  solution folder is a `package_file_invalid` error, and `pull` and
  `init --from` refuse to write through one (`package_file_outside`).
- A package file saved with a UTF-8 byte-order mark (Windows PowerShell 5.1,
  older Notepad) failed `validate` and `apply` as invalid YAML or JSON. The
  mark is now ignored when the file is read, also by `init --from`.
- After `init`, `validate` and `apply` did not say that the solution has no
  package files yet (the empty `tests/` folder counted as one); `apply` failed
  with a schema error instead of exit 2 and the hint to `pull`. A folder of the
  layout now counts once it holds a package file, and an empty `tests/` no
  longer clashes with a `package/test_suites.yaml`.
- `init --hook` wrote into the folder a global `core.hooksPath` names, so
  every repository of the user ran the solution's check. It now leaves a
  hooks folder outside the repository alone and says why; one inside it (as
  husky sets) is used as before.
- On native Windows, the MCP entry `init --agents` writes started `npx`
  directly, which an agent that starts servers without a shell cannot run.
  Run on Windows, it now writes `cmd /c npx …`, and `init --update` keeps an
  entry written on another system. The installation guide shows how to add
  the server on Windows when the plugin's `npx` entry cannot start.
- On a development build of the instance, which keeps one version while its
  package schema changes, `cavelon validate` used the schema it cached first
  until the cache was removed. It now reads a development build's schema,
  error catalog and capabilities again once its copy is a minute old, checks
  a copy with the ETag the instance sent when there is one, and with
  `--offline` or an unreachable instance uses the old copy and says so. The
  other cached contracts of a development build (OpenAPI, docs index) follow
  the same minute; `CAVELON_CONTRACT_TTL_SECONDS` sets it. A release's copies
  are kept as before.
- `cavelon validate --json` reported `warnings` as the number of warning
  findings, but as the list of messages when a warning about the run fired
  (a stale or missing copy of the schema, for example), so a program could not
  rely on its type. `warnings` is now always a list of `{code, message}`
  objects: the warning findings, then the warnings about the run with `code`
  null. The count moved to the new `warning_count`, which counts both;
  `error_count` joins it, and `errors` keeps its number. The MCP tool
  `validate` returns the same. Every other command's `warnings` was already a
  list of messages; the command reference now says so.

## [0.1.1] - 2026-10-03

The first release built from the public repository: with provenance on npm,
and without source comments in the package.

### Added

- **User documentation** in `docs/`: installation, a getting-started tutorial,
  concepts, the command reference (generated from the commands' own help, and
  checked in CI), the MCP server, limits, troubleshooting, security and an FAQ.
  The README is now the landing page that links them.
- `CONTRIBUTING.md` for contributors.
- **Building a solution with a coding agent** (`docs/coding-agents.md`): what
  the agent does and what stays with you, briefing it with example briefs, the
  loop as the agent runs it, reviewing and testing its work, lessons from real
  runs, and prompts to copy. The README, installation, getting-started and FAQ
  pages link it.
- `cavelon activate` prints each readiness check with its result and every
  warning, in its text and in `--json` (`checks`, `warnings`).
- `cavelon trace <test run>` shows the judge's reasoning for every judged case,
  a pass included, when the instance returns it.
- `cavelon test run --wait` ends, when the wait runs out first, with one line
  that says how to resume, with the same `--timeout`.
- `cavelon validate` warns (`knowledge_base_without_search_tool`) when an agent
  is given knowledge bases, by a skill or on a tool assignment, but no search
  tool reaches it, so it cannot search them.
- `examples/expense-approval/`: a pipeline (chat, agent, router, policy check,
  decision memo, approval by a person, outcome) with a short fictional travel
  and expense policy and a test suite that reaches the approval.
- The `cavelon-testing` skill says how an approval is tested: a test run
  records that it was reached, with its title and instructions, and the judge
  grades that; the branches after a person's decision stay untested.

### Changed

- The contract snapshots live in `contracts/cavelon/`. The OpenAPI snapshot
  holds only the operations the kit uses (`contracts/kit-operations.json`), and
  `cli/scripts/trim-openapi.mjs` and `cli/scripts/scrub-contracts.mjs` keep it
  that way on every refresh.
- The published package carries no source comments.

### Fixed

- `cavelon trace` prints each drill-down command with the id its route needs,
  labelled (a case's conversation id, a trigger case's run id, the trace id),
  and a wrong id's 404 answers with a hint naming the id to use.
- The `support-faq` example's skill now carries the search tool
  (`search_documents`); before, its agent had a knowledge base but nothing to
  search it with.

## [0.1.0] - 2026-10-03

The first release: everything a developer needs on day one to build a
Cavelon solution from a repository with Claude Code or Codex.

### Added

- **The `cavelon` CLI**, on npm as `@cavelon/cli` (`npm i -g @cavelon/cli` or
  `npx -y @cavelon/cli`), with provenance:
  - session: `login` (the token from the terminal or stdin, never an argument,
    kept in the system's credential store), `logout`, `whoami`, `use`, `status`;
  - solution as code: `init`, `init --from <file>` (a package file into the
    solution's layout), `pull`, `validate`, `apply` (a preview with an id, then
    `apply --confirm <id>`; a draft it creates takes the package's harness
    name), `activate` through the readiness gate, `explain <code>`;
  - tenants and solutions: `tenant create|list`, `harness list|new|clone`;
  - seeding and testing: `kb upload`, `test run`, `wait`, `watch`, `trace`;
  - variables and secrets: `variables list|get|set|delete`,
    `secrets list|set|delete`;
  - limits and capacity: `limits`, `limits set`, `models list`,
    `models set-limit`, and "waiting for run capacity" on queued runs;
    `limits` shows the monthly Processing Step cap with this month's use
    and branch concurrency; `limits set`
    changes the cap (a Tenant Owner's), sends an operator's run cap change in
    Platform mode with the role it names, `--tenant` for one tenant's own cap
    and the tenant's flag behind concurrent branches, and refuses a credential whose published permissions lack the
    change's before sending; `validate` warns on a `max_concurrency`
    above the branch width and on fan-outs that run in sequence; `explain
    processing_step_cap` explains the refusal at the cap; `kb upload` reads
    archive uploads from their own switch, `kb_upload_archive_enabled`, and
    skips a limit whose `binds_when` entry is off; `limits` says which limits
    bind only while another is on; `limits set` changes the switch and the
    per-visitor rate limits; a value above a platform ceiling is refused as
    `limit_above_platform_ceiling`, which `explain` covers;
  - long-running work: `loop start|watch|iterations|pause|resume|cancel`,
    `trigger identity`, `sandbox …`, `artifacts export`;
  - knowledge: `docs search|get`, and `api` for every operation the instance
    publishes;
  - built for agents: `--json` everywhere, no prompts, bounded waits and output,
    documented exit codes, every command marked read-only or changing.
- **`cavelon mcp`**: the same commands as MCP tools over stdio, with read-only
  and destructive annotations.
- **The Cavelon plugin for Claude Code and Codex** in `plugin/`, with this
  repository as the marketplace of both: the skills `cavelon-loop`,
  `cavelon-authoring`, `cavelon-testing` and `cavelon-long-running`, and the
  `cavelon mcp` server, started as `npx -y @cavelon/cli@0.1 mcp`.
- **`cavelon init --agents <list>`**: the same skills and MCP entry written into
  a solution folder, for agents without a plugin system.
- **`examples/support-faq/`**: a small solution repository to copy and try.
- `README.md` with the five-minute start, `SECURITY.md`, `RELEASING.md` and
  this changelog.
- **A clear refusal when an instance has personal access tokens off:** the
  token is reported as `personal_access_tokens_disabled`, naming the
  operator's setting `PERSONAL_ACCESS_TOKENS_ENABLED`, instead of as expired
  or revoked. The README's step 2 says the
  instance needs personal access tokens and the operations API turned on.

[Unreleased]: https://github.com/goodguys-gmbh/cavelon-dev-kit/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/goodguys-gmbh/cavelon-dev-kit/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/goodguys-gmbh/cavelon-dev-kit/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/goodguys-gmbh/cavelon-dev-kit/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/goodguys-gmbh/cavelon-dev-kit/compare/v0.3.0...v0.3.1
