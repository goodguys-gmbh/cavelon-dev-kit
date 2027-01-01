# MCP server

`cavelon mcp` serves the kit's commands as tools over the
[Model Context Protocol](https://modelcontextprotocol.io/), on standard input
and output. A coding agent that speaks MCP calls them as tools instead of
running shell commands. The tools run the same code as the commands, with the
same checks, against the instance and tenant you logged in to.

## Setting it up

**With `cavelon setup`**, there is nothing to do: it installs the Cavelon
plugin for Claude Code and Codex, which starts the server, and adds the server
to the user settings of Cursor, VS Code with GitHub Copilot, Gemini CLI and
Kiro. `cavelon setup --check` starts a separate server once and checks login;
it does not verify an existing coding-agent session (`session_connection` is
`not_checked`). Discover Cavelon's tools and call MCP `whoami` in that
session before instance work. See
[Set up your coding agents](installation.md#set-up-your-coding-agents).

Since 0.1.16, setup installs dependency-bundled native adapters for
[OpenCode](install/opencode.md) and [Pi](install/pi.md), which carry the
exact-change dialog through their client UI. It also writes Qwen Code's native settings and skills.
Its inspected MCP client does not advertise form elicitation: guarded previews
return the command for the person's own terminal. See [Qwen Code](install/qwen-code.md#approval).
[Cline](install/cline.md) support uses that same terminal route,
with native user settings and skills. Cline project init writes skills only;
run user setup for its MCP server. [Kilo](install/kilo.md) setup
installs native server/TUI plugins with a fresh CLI dialog. Its editor and
headless modes use the person’s own terminal; its effective merged Cavelon
entry is checked before tool dispatch.

**With the Cavelon plugin** installed by hand for Claude Code or Codex, the
plugin starts the server. See [Installation](installation.md#install-the-plugin).

**With `cavelon init --agents <list>`**, the entry is written into the
solution folder for Cursor, GitHub Copilot in VS Code, Gemini CLI, Kiro,
Claude Code and Qwen Code. OpenCode and Pi reuse verified user native setup
or receive project assets and references. See [Agents without a plugin](installation.md#agents-without-a-plugin).

**By hand**, add this server to your agent's MCP configuration:

```json
{
  "mcpServers": {
    "cavelon": { "command": "npx", "args": ["-y", "@cavelon/cli@0.6", "mcp"] }
  }
}
```

With `cavelon` installed (the one-line install, Homebrew or `npm i -g`),
`{ "command": "cavelon", "args": ["mcp"] }` works as well, without Node.js, and
`cavelon init --update` keeps an entry changed to it. In Claude Code:
`claude mcp add cavelon -- cavelon mcp`, or
`claude mcp add cavelon -- npx -y @cavelon/cli@0.6 mcp`. The plugin's entry
starts the installed `cavelon` when there is one, and `npx` otherwise.

The entry pins the kit's minor version (`@0.6`). A new minor version may
change behaviour. Update the plugin or run `cavelon setup` or
`cavelon init --update` to move generated entries. The server's first result
of a session says when an update is due ([Results and errors](#results-and-errors)).
`setup` and `init --update` move entries that match the kit's 0.1 through 0.5
forms to 0.6 and preserve customized entries. See
[Moving to a new minor version](installation.md#moving-to-a-new-minor-version).

## Before the agent starts

The server acts with the token stored by `cavelon login`, so a person logs in
once per instance, in a terminal:

```bash
cavelon login --instance https://cavelon.example.com
```

The agent never sees or passes the token, and there is no login tool. Without
a login, tools answer `not_logged_in` and tell the agent to ask you.
Repository tools (`init`, `pull`, `validate`, `framework_test`, `package_schema`, `apply`, `explain`, `activate`,
`sandbox_seed`, `artifacts_export`) work in the folder the agent started the
server in, and use its `cavelon.yaml`. Every tool also takes an optional
`solution_dir` to select a folder inside that workspace for one call.

## Several solutions in one repository

When your coding client starts at the repository root, pass `solution_dir`
to use a child solution's `cavelon.yaml`, `env/`, `package/`, tests and saved
previews. The path is relative to the server's startup folder; an absolute
path inside that workspace also works. Other concurrent calls keep their own
folder, and calls without the argument keep using the startup folder.

For a solution in `solutions/review/`, preview a replacement import with:

```text
apply {"solution_dir":"solutions/review","env":"test","mode":"replace"}
```

Then show the preview to the person and confirm its id in the same folder:

```text
apply {"solution_dir":"solutions/review","env":"test","confirm":"<preview_id>"}
```

The client asks the person before this deleting import. `harness` chooses a
solution on the instance; it does not locate that solution's files. Use the
same `solution_dir` for preview, confirmation and follow-up calls. A preview
stored in another folder is unavailable here; make a new preview rather than
copying it. Tool hints carry the selected folder. If the client cannot ask,
the own-terminal command includes the selected working directory.

Relative kit config/cache paths keep the same process-directory anchor across
all selected solutions; no child tool can read those private files.

Selection cannot leave the startup workspace, including through a symlink,
or enter the kit's credential/cache directories. File arguments are then
confined to the selected solution as usual.

## Tools

Each tool carries the MCP annotations `readOnlyHint` and `destructiveHint`, so
your agent can ask you before it calls a tool that changes or deletes
something. Most tools take an optional `tenant` argument as well. `init` and
`pull` are marked destructive because they may overwrite files in the solution
folder; their descriptions say that they change nothing on the instance (`pull`
only reads it).

| Tool | Command | Marked |
|---|---|---|
| `whoami` | `cavelon whoami` | read-only |
| `use_tenant` | `cavelon use` | changing |
| `status` | `cavelon status` | read-only |
| `limits` | `cavelon limits` | read-only |
| `limits_set` | `cavelon limits set` | destructive |
| `models_list` | `cavelon models list` | read-only |
| `models_set_limit` | `cavelon models set-limit` | destructive |
| `tenant_create` | `cavelon tenant create` | changing |
| `tenant_list` | `cavelon tenant list` | read-only |
| `harness_list` | `cavelon harness list` | read-only |
| `harness_new` | `cavelon harness new` | changing |
| `harness_clone` | `cavelon harness clone` | changing |
| `harness_default` | `cavelon harness default` | changing |
| `harness_publication` | `cavelon harness publication` | read-only |
| `solution_publish` | `cavelon publish` | changing |
| `harness_discard_draft` | `cavelon harness discard-draft` | changing |
| `harness_rollback` | `cavelon harness rollback` | changing |
| `activate` | `cavelon activate` | changing |
| `deactivate` | `cavelon deactivate` | destructive |
| `chat` | `cavelon chat` | changing |
| `init` | `cavelon init` | destructive (local files only) |
| `pull` | `cavelon pull` | destructive (local files only) |
| `framework_test` | `cavelon framework test` | read-only, simulated invoices |
| `validate` | `cavelon validate` | read-only |
| `fmt` | `cavelon fmt` | changing (local files only) |
| `package_schema` | `cavelon schema` | read-only |
| `apply` | `cavelon apply` | destructive |
| `explain` | `cavelon explain` | read-only |
| `engagement_preview` | `cavelon engagement preview` | read-only |
| `variables_list` | `cavelon variables list` | read-only |
| `variables_get` | `cavelon variables get` | read-only |
| `variables_set` | `cavelon variables set` | changing |
| `client_certificates_list` | `cavelon client-certificates list` | read-only |
| `client_certificates_get` | `cavelon client-certificates get` | read-only |
| `secrets_list` | `cavelon secrets list` | read-only |
| `api_list` | `cavelon api list` | read-only |
| `api_describe` | `cavelon api describe` | read-only |
| `api` | `cavelon api` | destructive |
| `docs_search` | `cavelon docs search` | read-only |
| `docs_get` | `cavelon docs get` | read-only |
| `operation_status` | `cavelon wait` | read-only |
| `kb_upload` | `cavelon kb upload` | changing |
| `kb_documents` | `cavelon kb documents` | read-only |
| `kb_files` | `cavelon kb files` | read-only |
| `kb_download` | `cavelon kb download` | changing (new local file) |
| `kb_order_profiles` | `cavelon kb-order profiles` | read-only |
| `kb_order_guide_preview` | `cavelon kb-order guide-preview` | read-only |
| `kb_order_collections` | `cavelon kb-order collections` | read-only |
| `kb_order_preparations` | `cavelon kb-order preparations` | read-only |
| `kb_order_reprepare` | `cavelon kb-order reprepare` | changing |
| `kb_order_reprepare_batch` | `cavelon kb-order reprepare-batch` | changing |
| `kb_order_cancel_batch` | `cavelon kb-order cancel-batch` | changing |
| `kb_order_affected_documents` | `cavelon kb-order affected-documents` | read-only |
| `kb_order_profile` | `cavelon kb-order profile` | changing (may replace a local snapshot) |
| `kb_order_orders` | `cavelon kb-order orders` | read-only |
| `kb_order_order` | `cavelon kb-order order` | read-only |
| `kb_order_status` | `cavelon kb-order status` | read-only |
| `kb_order_binding` | `cavelon kb-order binding` | read-only |
| `kb_order_preparation` | `cavelon kb-order preparation` | read-only |
| `kb_order_findings` | `cavelon kb-order findings` | read-only |
| `kb_order_judge` | `cavelon kb-order judge` | changing |
| `kb_order_reprepare_findings` | `cavelon kb-order reprepare-findings` | changing |
| `kb_order_profile_create` | `cavelon kb-order profile create` | changing |
| `kb_order_profile_save` | `cavelon kb-order profile save` | changing |
| `kb_order_profile_remove` | `cavelon kb-order profile remove` | destructive |
| `kb_order_profile_propagate_schema` | `cavelon kb-order profile propagate-schema` | changing |
| `kb_order_settings` | `cavelon kb-order settings show` | read-only |
| `kb_order_settings_set` | `cavelon kb-order settings set` | changing |
| `kb_order_gate_set` | `cavelon kb-order gate set` | changing |
| `kb_order_gate_off` | `cavelon kb-order gate off` | changing |
| `test_run` | `cavelon test run` | changing |
| `test_compare` | `cavelon test compare` | read-only |
| `test_report` | `cavelon test report` | changing, optional new local file only |
| `trace` | `cavelon trace` | changing (optional local export) |
| `db_instance` | `cavelon db instance` | read-only |
| `db_connections` | `cavelon db connections` | read-only |
| `db_connection_create` | `cavelon db connections create` | changing |
| `db_connection_update` | `cavelon db connections update` | changing |
| `db_connection_delete` | `cavelon db connections delete` | destructive |
| `db_connection_ca` | `cavelon db connections ca` | changing |
| `db_login_script` | `cavelon db login-script` | read-only |
| `db_schema` | `cavelon db schema` | read-only |
| `db_queries` | `cavelon db queries` | read-only |
| `db_runs` | `cavelon db runs` | read-only |
| `db_test` | `cavelon db test` | changing |
| `db_test_run` | `cavelon db test-run` | changing |
| `db_query_delete` | `cavelon db queries delete` | destructive; personal approval |
| `db_query_enable` | `cavelon db queries enable` | changing; personal approval |
| `db_query_disable` | `cavelon db queries disable` | changing; personal approval |
| `db_query_rename` | `cavelon db queries rename` | changing; personal approval |
| `loop_start` | `cavelon loop start` | changing |
| `loop_cancel` | `cavelon loop cancel` | destructive |
| `loop_iterations` | `cavelon loop iterations` | read-only |
| `loop_pause` | `cavelon loop pause` | changing |
| `loop_resume` | `cavelon loop resume` | changing |
| `trigger_identity` | `cavelon trigger identity` | destructive |
| `sandbox_list` | `cavelon sandbox list` | read-only |
| `sandbox_validate` | `cavelon sandbox validate` | changing |
| `sandbox_files` | `cavelon sandbox files` | read-only |
| `sandbox_cat` | `cavelon sandbox cat` | read-only |
| `sandbox_activity` | `cavelon sandbox activity` | read-only |
| `sandbox_logs` | `cavelon sandbox logs` | read-only |
| `sandbox_receipt` | `cavelon sandbox receipt` | read-only |
| `sandbox_seed` | `cavelon sandbox seed` | destructive |
| `sandbox_refresh` | `cavelon sandbox refresh` | changing |
| `artifacts_export` | `cavelon artifacts export` | changing |

Each tool's arguments are the command's arguments and options, as listed in the
[command reference](commands.md), spelled in snake_case: `--make-default` is
`make_default`, `--keep-both` is `keep_both`, `--dry-run` is `dry_run`.
Options marked "CLI only" there, such as `--wait`, are not offered to the
agent. A call with an argument the tool's schema does not list is refused
(`unknown_argument`, exit code 2) and nothing is done; the error names the
closest argument. The CLI's spelling of a multi-word option (`make-default`)
is refused the same way, naming its snake_case form (`make_default`). An
option's former name is still taken for a release, with a warning: `apply`'s
and `pull`'s `tenant_wide` (0.1.7) is now `include_tenant_wide`, the
instance's name for it.

### Next steps over MCP

What a tool returns for the agent to do next (a hint, `next`, `resume`, a
preview's `next_command` or `default_route`) names the tool call, never a
`cavelon` command line: the tool's name and its arguments as JSON, with the
`tenant` and `env` that apply to the call. `operation_status` resumes with
`operation_status {"operation":["op_…"]}`, and `activate` names how to preview
a separate default-route change

```text
harness_default {"solution":"support","tenant":"acme"}
```

A confirmable preview includes its actual token in `next_command` or
`person_command`. For a change that needs your yes, the client asks you,
or the preview names the command you run in your
own terminal (see [What needs your yes](#how-agents-use-it)). A command only a person runs
(`secrets set`, `login`) stays a command line for their terminal. The tools'
descriptions spell their arguments the same way (`make_default`, not
`--make-default`), and `init` as a tool names the `harness_new` call (with the
solution's slug and name) and then `pull` for a solution that is not on the
instance yet, since it creates none.

The fixed texts say it the same way: the hints of `explain` (its `hint`,
`cli_fix` and `kit_hint`) and of a refusal, the hints of `validate`'s
findings, a test-case status's next step, the trace's knowledge outcomes and
these server instructions name `trace {"run":"<test-run-id>"}` where the
terminal reads `cavelon trace <test-run-id>`, and a tool without arguments by
its name alone (`status`). A command an instance's error
catalog names that the kit does not have stays as the catalog wrote it.

### KB orders and profiles

Use the `kb_order_*` tools to manage tenant profiles, then inspect an order
placed by the source integration. In the Admin, profiles are under
**Settings › Memory & documents › KB Order**. Every write tool starts with
a preview. For a confirmed change, call the same tool with the same arguments
and the preview's `confirm_token` as `confirm`. The client asks the person to
approve, including in YOLO mode.

- `kb_order_profiles` returns the access mode, whether it was chosen, the
  version and `collection_count` in one request on current instances.
  Look for `earlier_profile_collections`, `first_changed_steps` and
  `open_findings` where available.
  `brief` skips version computation. On older instances the tool reads up to
  25 usable profile documents for access and version unless `brief` is set.
  The list requires `settings.manage` for a person or the `knowledge_base`
  API key scope. The older document reads require the `admin` key scope.
- `kb_order_profile` shows one profile's nine steps in the order of the
  **Steps** tab, from **Fetch** through **Indexes**, followed by **Use**.
  Step 7 (**Verify quotes**) is fixed. With `output` it writes the document,
  its version and the instance's limits to a `.yaml` or `.json` file inside
  the solution folder. Where available, `limits.list_sources` maps each
  list to its configured `source` and optional `reason`. Read `limits.warnings`
  for advisory codes, affected columns and messages. A create preview
  returns these under `result.limits`. An existing profile can load with
  `profile_index_list_not_read`. Its `columns` lists the unread sources,
  which add no rows to the affected indexes. Copying can carry the warning
  into the new profile. Older instances can omit this code.
  `profile_index_name_reserved` names a built-in register collision
  (`index` or `contradictions`). Rename the index, keep its sources, and
  preview the save again. For `profile_list_field_reserved`, `columns` names
  the list. Rename the field named at the end of the message, save, and
  prepare the collections again. Both warnings allow saving. Read the
  save preview and confirmed save's `profile_warnings` for these entries
  where reported.
  The file is a snapshot to read and compare: `apply` does not read it, and
  the tool replaces only a snapshot it wrote. Read a fresh snapshot after
  `profile_conflict` and reapply your edit.
- On instances publishing `profile_output_limit`, read `kb_order_profile`
  and check `limits.warnings`. The advisory has empty `columns`. It can
  reflect low settings or a visible open cut-off at any setting. If findings
  could not be checked, completeness is unknown. Existing profiles keep
  their limits. Reasoning and visible text share the limit. Around 4,096
  tokens a reasoning model can exhaust it before any visible answer.
  Raise the affected setting under `profile` if supported or choose a model
  with more room. Use `metadata.other.agent.max_output_tokens`,
  `reading.other.max_output_tokens`, `condensing.other.max_output_tokens`
  (including group and collection summaries) or `merging.other.max_output_tokens`.
  Edit the harness for a custom step. Preview with `kb_order_profile_save`,
  review impact and `profile_warnings`, then confirm. Saving leaves finished
  collections unchanged. Only prepare affected collections again on request
  with separate approval. It costs model calls.
  On instances with automatic limits, omit `max_output_tokens` on new
  managed steps. The instance picks a value that follows model switches.
  A number or `null` at creation disables tracking, as does changing the
  saved value later. Sending back the same value preserves tracking.
  Copies retain both the value and its tracking marker. Set a supported
  value explicitly if a self-hosted endpoint rejects the automatic choice
  because of an undeclared lower maximum.
  Older instances can omit this advice and use fixed settings.
- Where published, `profile.fetch.prefix_plain_numbers` is a boolean.
  Read it in the document and in the create result. A save reports the
  effective choice as `prefix_plain_numbers`. Omit the field from the
  snapshot to keep the stored value. Older profile schemas can omit it.
- Check the profile schema for `reading.search_pointers` (boolean, default
  false, omitted when off). Set it explicitly in the snapshot to change it.
  `kb_order_profile_save` reports the previous and requested choice in
  `search_pointers` with `packaged: false`. A switch-only edit affects
  `impact.changed_steps` at `indexes`. Review `kb_order_preparation` and
  separately preview `kb_order_reprepare` for older pinned collections.
  Read per-kind counts in `collection.preparation.search_pointers` or the
  order report's `completeness.search_pointers` when supplied.
  The package preview covers `config_overrides.max_pointer_results` on
  search tool bindings and agent or skill tool assignments where published.
  Check each schema independently. Newer instances accept integers from
  0 to 50 (default zero) and cap the effective limit at `max_results`.
  The `validate` result explains this in `pointer_limit_note`. A higher
  pointer cap within the published range still passes validation.
  A positive cap lets checked summaries and verified catch-all entries
  share the existing result budget. The local profile switch stays out of
  `apply`. The kit refuses unsupported fields before sending the change.
  When a chat answer or tool preview carries an explicit marker, look for
  `reading_pointer_note`. Open the original with `read_document` before
  citing it. In `trace`, check a retrieval span's `search_pointers` and
  `retrieval.search_pointers` in the detail for optional `ranked`, `shown`
  and `incomplete`. Missing counts are unknown. If `reading_pointer_note`
  reports that searching or ranking pointers timed out, retry the search.
  This diagnosis comes from a search tool header or `retrieval_warning`.
  In chat, check for `retrieval_incomplete` even with retrieval status `ok`.
- `kb_order_orders`, `kb_order_order` (with `manifest`, the body the order
  sent, its retrieval token replaced) and `kb_order_binding` read order
  history and bindings with `knowledge_bases.view` (API-key scope
  `knowledge_base`). `kb_order_status` reads the latest report for an
  external reference, including each item's reading state where the instance
  reports it. The by-reference status and preparation endpoints use
  `knowledge_bases.view` for a person and `knowledge_bases.order` for an API key.
  An optional `preparation_hold` reports a recorded preparation gap.
  `ingestion_budget_exceeded` can include zero identified current documents
  for an upper-level summary gap. Deliveries continue. Leave an absent
  field unknown and use `kb_order_findings` to investigate recorded gaps.
- A missing profile in the path returns 404 with `details.reason_code`
  `kb_order_profile_not_found`. Older instances return 422 with
  `kb_order_profile_unknown`. Both point to `kb_order_profiles`.
- A dedicated template knowledge base and managed preparation harnesses
  are hidden from `kb_*` tools and `harness_list` on a recent instance.
  Edit them through the profile. A `kb_*` tool given the dedicated template's
  name says which profile owns it. Harness details include
  `managed_by_profile_slug` when the caller can read profiles. A refusal with
  `kb_order_managed_harness` or `kb_order_managed_template` identifies the
  owning profile in `details.profile_slug`. A shared template stays visible and
  editable. Edit custom step harnesses in **Solutions**.
- `kb_order_profile_create` needs `access` (`source_system`, `tenant`, or
  `groups` with `groups`); `copy_of` copies a profile with group and collection
  summaries off. Where supported, the preview reads the source version or
  checks the exact `copy_of_version` you supply. **Use the preview's
  `confirm` call**. It includes `copy_of_version` and `idempotency_key`.
  Keep both values on retries, even if the source has since changed. A
  replay returns the original result. On `profile_copy_source_version_conflict`,
  review a fresh preview without the stale version, key or token. The check
  covers the source document. The instance decides which steps to clone
  and which providers to use at creation time. Older instances warn that
  the version is unchecked and refuse an explicit version with
  `operation_unavailable`. For any create, reuse the `idempotency_key`
  returned with a network error where the instance offers one.
- `kb_order_profile_save` sends a file that `kb_order_profile` wrote, edited,
  with the version it was read at. It checks the file against the instance's
  profile schema first (`profile_schema_invalid`). Where published, the
  instance's `dry_run` is the full pre-check and also validates rules such as
  case-insensitive uniqueness of outline headings and document type keys.
  Where enforced, an index source over an unread list causes HTTP 422 with
  `details.reason_code: profile_index_invalid` in both preview and save,
  even for an edit to another setting. The message names the source and the
  lists the profile reads. Correct or remove the source, or define and
  select the intended list in `reading.lists` and `reading.lists_read`.
  Review the projected list sources and profile warnings in the preview's
  `warnings` alongside the kit's preparation advice before seeking approval.
  Supply renamed columns, lists and fields with `rename`. Read the profile
  again if the save returns `profile_conflict`. `use.chat.harness_id` may name the
  answering solution by slug; a profile's managed step harness cannot answer.
  Saving starts no preparation. The preview samples open orders. Where
  available, check each reference with `kb_order_preparation` before confirming.
  - `collection.changed_steps` (even `[]`) marks a pin. Running and pending
    preparation keep those settings. For `profile_comparison: older`, preview
    with `kb_order_reprepare` where offered. For `stopped`, check whether to resume.
  - For legacy collections without a pin or when the pin cannot be verified,
    wait until reading finishes, even after order completion. Unpinned
    collections can mix earlier results with new settings and cannot be
    re-prepared in place. If mixed, consider a new reference with the current profile.
  - `older` alone does not prove mixed results. An empty `impact.changed_steps`
    means only that the compared steps are unchanged. Check `plan.older_collections`
    for collection IDs whose pins or, without pins, recorded evidence differ
    from the proposed profile. Differences can predate the edit.
- `kb_order_profile_remove` sends the versions it read; a profile in use or
  with a busy step is refused, and the result names the harnesses it kept.
- `kb_order_profile_propagate_schema` previews **Apply schema to existing
  corpora**. Confirming copies only the metadata schema to unpinned collections,
  reruns **Metadata** from cached text and queues a reading sweep after
  extraction completes. The sweep can re-read documents if the reading
  fingerprint changed.
- `kb_order_settings` shows retrieval sources, callback targets (whether each
  has a signing secret), the default profile, the fallback answering chat
  and the tenant sign-in gate (`chat_external_ref_claim`).
  `kb_order_settings_set` changes the sources, targets and defaults.
  A person sets a callback's write-only signing secret in **Settings › Memory
  & documents › KB Order** and supplies a retrieval token in the source
  integration.
- `kb_order_gate_set` and `kb_order_gate_off` switch the sign-in gate together
  with compatible access modes for every chosen profile in one write. For
  gate off, supply `access` and, for groups, `groups`, or use `profile` for
  per-profile choices such as `manuals=groups:readers`. The instance preview
  reports how many ordered collections switch. Gate tools use the access
  modes from the profile list when it publishes them.
- `kb_order_guide_preview` takes an answering agent UUID in `agent_id` and a
  solution-relative YAML or JSON `file` with `settings`, `bindings` and optional
  `profile`. The [draft example](concepts.md#research-guides-in-the-package-schema)
  shows the request. This tool requires a POST marked `x-cavelon-read-only`,
  `agents.view` (API key scope `admin`) and, for profile selection,
  `settings.manage`. It returns the guide, available profiles, selected
  `profile` (null for a neutral example), labels and two maps keyed by
  prepared collection or document tool. Compare `descriptions` (standard)
  with `effective_descriptions` (what the agent receives after binding
  additions or replacements). Hosted web search has no entry.
  For an unmarked POST, use `api` with operation
  `previewPreparedCollectionResearchGuide` and personal approval.
  If the response lacks `effective_descriptions`, `warnings` explains that
  binding edits are missing from the standard text.
- `kb_order_collections` takes a profile `slug`. Pass `card_for` with an external
  reference or an empty string for the initial collection. When available, the
  selected `card` appears at the top level even on another page. Its
  `not_read_completely` entries can include a model timeout. An absent
  card gives no evidence about the collection. Older instances reject the
  option in the kit before sending a request. The tool returns profile totals
  and a page of `collections` with external references, knowledge base IDs,
  document and page counts, profile comparison and finding counts.
  `open_findings` counts confirmed and possible losses. `findings.open`
  also counts open evidence checks. The instance may refresh and store
  derived findings for the whole profile during this read.
- Where offered, `kb_order_reprepare` requires `slug` and `knowledge_base_id`
  from `kb_order_collections`, with `settings.manage` or key scope `admin`.
  Preview without `confirm`. Show the person the current profile version,
  target, steps, documents, pages and historical usage. Resolve any
  `plan.refusal` before proceeding. Keep the same `idempotency_key` for retries.
  Follow `needs_person`. For `client`, pass `confirm_token` as `confirm` to ask
  the person. For `terminal`, hand them the printed command. If the preview
  changed or a conflict occurred, review again. Never retry a conflict automatically.
  On acceptance, match `operation_id` to `progress.id` in `kb_order_preparations`.
  If a different run has already replaced it, check the collection by
  reference. Its progress belongs to that new run.
  The tool returns immediately. A manual resume needs a new preview and approval
  for the original target. Older instances can return `operation_unavailable`.
- Where supported, preview `kb_order_reprepare_batch` with just `slug`.
  Show the target, steps, previous usage, document counts and blockers for
  every collection. Follow `next_cursor` with `cursor`. Obtain explicit selection
  with `all: true` or a `knowledge_base_id` array matching the full stale set.
  Use `kb_order_reprepare` individually for a subset. Approval covers all pages.
  Follow `needs_person`, keep the same `idempotency_key` for retries and review
  again if the selection, profile version or server confirmation changes.
  The tool returns immediately after one status read. Follow `batch_id` with
  `kb_order_preparations` using `slug` and `batch_id`. Check each `batch.status`
  and `batch.reason`. A refusal leaves other members eligible. Investigate
  a generic `preparation_failed` on older instances before previewing a resume.
- For single and batch previews, the server rejects changes to preparation
  inputs, first step or refusal when confirming. The kit also checks the
  profile version. Costs are estimates. Documents added after preview and
  present at start are included.
- Only where offered, `kb_order_cancel_batch` takes `slug` and `batch_id`.
  Preview and obtain a fresh person's approval via `needs_person`. Only queued
  members are cancelled. Running steps continue and completed work is kept.
  Both batch tools require `settings.manage` or API key scope `admin`.
  When the instance restricts this work to a credential that can act across
  the tenant, an API key restricted to individual solutions receives 403.
- `kb_order_preparations` takes the same `slug`. Filter by `operation_id` for a
  specific run while it is still visible. Its `items` include changed
  steps, run progress by step and batch status, including reasons for stops
  and refusals. Completed runs can appear even when no steps differ.
  Poll with this read after a start returns. An ordered preparation model call
  can take up to 60 minutes including transport retries on supporting
  instances, and the full preparation can take longer. Read
  `preparation_note` when present. After 45 minutes metadata extraction
  stops taking new calls. Supporting instances can continue automatically
  under the same running ID after progress or a capacity wait. Keep polling.
  Without progress or a capacity wait, the run can stop with `time_limit`.
  Check for `stopped` before previewing a resume from saved work.
  For `superseded_by_source_order`, follow the collection with
  `kb_order_preparation` by external reference. Automatic continuation
  after the order uses a new ID. Older instances require a manual resume.
  For `output_cut_off`, review the affected step with `kb_order_profile`.
  Older catalogs can mention only metadata. Check `explain` for the
  instance's `hint` and the kit's additional field paths in `kit_hint`.
  If the catalog omits `output_cut_off` or `profile_output_limit`, the
  tool returns `kind: platform_notice` and `explanation_source: dev_kit`.
  For `cleanup_incomplete` wait for cleanup storage. For
  `acl_reconciliation_pending` wait for permission updates to finish.
  Check `explain` for the instance's advice before a new approval.
- `kb_order_affected_documents` takes `slug` and `knowledge_base_id` and
  rechecks the documents blocking preparation on every page. Read
  `documents` and the full `count`. Other blockers can return a refusal.

  All four tools need `settings.manage` or API key scope `admin`. For the three lists, pass
  `next_cursor` as `cursor` to continue (default 25 rows, maximum 100).
  The kit pages the first two lists locally. Restart if the list changes.
  On `operation_unavailable`, the hint suggests `kb_order_preparation` only
  when the instance offers it. Otherwise the API provides no preparation
  information by external reference.
- `kb_order_preparation` reads reading and condensing evidence per document
  and index state at collection scope. It needs `knowledge_bases.view`
  or API key scope `knowledge_bases.order`. A `collection.changed_steps`
  array (even empty) indicates a pinned comparison. Check
  `first_changed_step` and `preparation` for the first difference and run
  progress. Pass `next_cursor` as `cursor`
  to continue. Start a new read if the order changes between pages.

  On instances that publish detail options, pass `include: ["documents"]`
  for progress and evidence on the requested page, `include: ["indexes"]`
  for reading-list entry counts and register coverage across the collection,
  or combine them. In `collection.index_details.lists[]`, look for `source`,
  optional `source_reason` and `counts_source` where published. With
  `reading_index`, zero indexed entries can coexist with values in the
  metadata record. Leave missing fields unknown.
  Where published, `"findings"` adds `open_findings` per
  document and collection plus the breakdown in `collection.findings`.
  Only published values are accepted. See **Preparation state by external reference** in
  `reference/kb-management-api` with `docs_get`.

- `kb_order_findings` takes `external_ref` and optional filters `state`
  (default `active`, also `open`, `unjudged`, `acknowledged`, `harmless`,
  `closed` or `all`), `kind` and `document` (manifest ID or stored document
  UUID). Keep the filters and pass `next_cursor` as `cursor` for the next
  page (`limit` defaults to 100, maximum 500). Each finding includes its
  ID, kind, category, location, lifecycle, judgement and `updated_at`.
  A timestamp in `unchecked_since` warns that the last known list may be
  incomplete. The instance retries automatically. Check `warnings` on
  `kb_order_judge` and `kb_order_reprepare_findings` previews too.
  If a findings check returns HTTP 503 `service_unavailable`, keep previous
  results, wait briefly and retry the same request. Completeness is unknown.
  No judgement was applied and no preparation was accepted.
  An `item_unavailable` finding can include `counts.parts_failed`,
  `counts.parts_total` and `place.stored_parts`. A deleted record can
  contribute to the count without a part ID. Metadata findings can
  identify a further part in `place.stored_part`. Judge and preparation
  previews include reported `place` and `counts`.
  [Repair a document with a missing stored part](document-processing.md#a-kb-order-document-has-a-missing-stored-part)

  Even after `completed`, check `kb_order_status` for `completeness` and
  read the findings. Check for `output_cut_off` in `detail.reason_code`
  for sections, list continuations and document summaries, `detail.reasons`
  for group and collection summaries, or `detail.reason` for metadata.
  Keep all causes. Both previews show these fields directly on selected rows.
  On newer instances hourly retries stop when every open failure at a
  summary level is a cut-off and inputs are unchanged. Where supported,
  a new preparation request gives that level one fresh attempt even on
  the current profile. Resuming the same operation preserves the attempt.

  Read `summary` for section timeouts in `reading_incomplete` and list
  continuation timeouts in `reading_list_cut`. The optional
  `detail.reason_code` identifies recorded causes such as an ingestion
  budget stop. Filter by a published `kind`
  such as `summary_incomplete` for missing or unfinished summaries or
  `search_chunks_lost` for missing search passages or pending or failed
  reading search pointers. Where reported, inspect `no_stored_text` on an
  unread indexed document and `reading_gaps` or `summary_missing` on an
  incomplete summary. A disabled summary reports `not_started` and any
  open summary finding closes on the next collection change. Use
  `state: "closed"` to review closed findings.
  The read requires `knowledge_bases.view` or key scope `knowledge_bases.order`.
  Reader permissions can narrow both the findings and the counts.
  The instance may refresh and store derived findings during this read.

  `total` counts matches across pages. `counts` covers the whole visible
  collection. `counts.open` includes `evidence_check`, while `open_findings`
  counts only confirmed and possible losses. An active `acknowledged`
  finding stays open. Harmless and closed findings do not count as open.
  If the read route or filter choices
  are missing, use `kb_order_preparation` without `"findings"` for earlier
  evidence only when the `operation_unavailable` hint suggests it.

- Where offered, `kb_order_judge` takes `external_ref`, an array `finding_id`
  of 1–500 distinct visible UUIDs and an `action` of `acknowledged`, `harmless`
  or `unjudged`. The first two allow a `note` of up to 1,000 characters after
  trimming. The last clears the judgement and note. A judgement returns
  updated findings and counts without starting a run.
- Use `kb_order_reprepare_findings` only on an explicit request for
  preparation without judgement. Supply the same `external_ref` and
  `finding_id` array. The server rechecks the findings and sets the scope
  at acceptance. The preview shows no work plan. For a new run with a
  current profile, targeted reading repair covers only matching open
  reading gaps in the selection. Where supported, `kb_order_reprepare_findings`
  can also retry a cut-off group or collection summary. Before approval,
  explain that selecting a group or collection summary can trigger extra
  model calls for unselected groups with cut-offs and for the collection
  summary. If that group or collection hit the budget, the run can also
  retry other budget-stopped groups and the collection. Check the step
  limit first.

  Some instances also support retries for reading and summaries stopped
  by the monthly ingestion budget. Raise the budget or wait for the reset first, then
  explicitly request preparation. The budget change alone schedules no work. An
  ineligible selection or an instance without targeted repair results in
  `collection_profile_current`. With a changed profile or when resuming a
  stopped run, preparation can cover the whole collection, including newly
  added documents. This can spend tenant model budget.

  Use `kb_order_reprepare` to preview resuming saved work. From findings,
  a stopped reading repair is replanned for the selected remaining gaps
  on its saved target. A different collection pin causes refusal. Other
  stopped runs resume on the saved target and reconcile the document set.
  There is no retry key. The tool checks the accepted `operation_id` once.
  If the run stops, review `kb_order_status` and `kb_order_findings`.
  If an older instance omits the ID, inspect `kb_order_preparations` with
  the returned `slug` and match the external reference before any further
  action. If `prepare_again` is unavailable, use `kb_order_reprepare` where offered.
- Both tools read up to ten pages of 500 findings. For later selections pass
  a `cursor` from `kb_order_findings` with `state: "all"`. Show the person
  the collection, IDs, timestamps and effect. The preparation preview
  includes the selected summaries and reason codes where reported. Both require read access and
  `settings.manage` or key scope `admin`. Follow `needs_person` even in YOLO
  mode. The confirmation covers the exact `expected_updated_at` per selected ID
  and any `unchecked_since` timestamp. If the warning appears, changes or
  clears, the tool returns a fresh preview with `exit_code: 4` before sending
  any change. Show it to the person for approval.
  After `finding_changed` or `finding_closed`, review the refreshed selection
  and request a new approval. Never retry automatically. Without the judgement
  route, use the available reads only.

- Where the instance publishes no preview (`dry_run`), the preview shows what
  would be sent; the kit never sends `dry_run` to an instance that did not
  promise it. The order settings change only on an instance that offers their
  own route (`order_settings` in `/api/v1/meta/capabilities`); an older one
  keeps them in the tenant's settings, which the kit only reads.

Use `api_describe` for the published `place_order` and `submit_order_item`
contracts. If a Framework upload returns 503 with
`error.details.order_code` set to `storage_unavailable`, wait at least
`error.details.retry_after_seconds` when present. This value comes only
from the `Retry-After` header. Check the target with `get_order_by_ref`
and the receipt with `get_order_preparation` before requesting another
upload. See [Framework deliveries](framework-api.md#reading-and-preparation).

Use `docs_get` for `concepts/kb-orders` (profile settings and
answering), `reference/kb-management-api` (administration and preparation
state), and `reference/kb-order-roundtrip` (source integration).
See [Ordering document revisions](document-processing.md#ordering-document-revisions)
for a trial and how to inspect its result.

### What is not a tool

- **`login` and `logout`**: a person runs them.
- **`secrets set` and `secrets delete`**: a secret's value comes from a person.
  `secrets_list` shows which secrets are set (never a value), and the agent
  tells you the exact `cavelon secrets set <name>` command to run in your
  terminal, or, where the instance lets no token set a secret, to set it in
  the Admin under Settings › Secrets.
- **`variables delete`**: run it yourself.
- **`watch` and `loop watch`**: they stream until the work ends, and a tool
  must not block. The agent polls `operation_status` and `loop_iterations`
  instead.
- **`commands` and `mcp`** themselves.

## How agents use it

The server tells the agent these rules when it connects, and the Cavelon skills
repeat them:

- **Nothing blocks for long.** Tools that start work (`kb_upload`, `test_run`,
  `loop_start`, `sandbox_seed`, `artifacts_export`) return operation ids at
  once; the agent reads them with `operation_status` and follows a loop with
  `loop_iterations`. `operation_status` returns the state at once, or, given a
  `timeout`, waits until the operations settle or the timeout passes, at most
  50 seconds (a longer timeout is cut there, with a warning). After a
  positive timeout, one final round checks open IDs and their verdicts
  for up to five extra seconds in total. Allow about 55 seconds at most.
  Each round checks up to five IDs at once. Results stay in input order.
  Optional details use time left after verdict checks. `waited_ms` includes
  the final round. `timed_out` is true when a positive timeout expires and
  checks or work remain pending after that round. The `pending` list and
  `resume` call include IDs the tool could not check. A succeeded test
  operation can have an unreadable verdict. In that case the tool sets
  `isError` and returns `exit_code` and `unknown_results` alongside the
  operations and any `failed_results`. Missing verdicts and contradictory
  evidence of success give exit 1. Reported or inferred failure counts
  take priority over rounded rates. With only a rate, a value below 1
  fails with `failed_cases: null`. A corrected verdict replaces a failure
  for the same run ID. A timeout or missing verdict preserves that failure.
  Retry pending IDs and follow each unknown result's hint.
- **What needs `confirm`.** `solution_publish`, `harness_discard_draft` and `harness_rollback` always preview and need the person's fresh approval. By default, `apply` returns a preview and imports
  only with `confirm` set to that preview's id. `tenant_create`, `variables_set` where
  it replaces another value, `loop_start`, `limits_set`, `models_set_limit`,
  `loop_cancel`, `sandbox_seed`, `trigger_identity`, `harness_default`, `db_connection_delete`,
  the `kb_order_*` tools that change the instance (`kb_order_judge`, `kb_order_reprepare_findings`,
  `kb_order_reprepare`, `kb_order_reprepare_batch`, `kb_order_cancel_batch`,
  `kb_order_profile_create`, `kb_order_profile_save`,
  `kb_order_profile_remove`, `kb_order_profile_propagate_schema`, `kb_order_settings_set`,
  `kb_order_gate_set`, `kb_order_gate_off`),
  `db_query_delete`, `db_query_enable`, `db_query_disable`, `db_query_rename`,
  `activate` of a solution a channel or an active trigger reaches, whose
  activation takes the default route or whose reach or route effect is
  unknown, or with `make_default`, `deactivate`, and `api`
  for any operation that is not
  read-only (anything but GET, HEAD and OPTIONS), return what they would do
  (for `api`: the method, path, parameters and body) and a `confirm_token`,
  and act only when called again with the same arguments and `confirm` set to
  that token. The token is a hash of the change the preview showed, the tool,
  the tenant and the instance: a different change (another body, value or
  target) needs a new preview, a token of another change returns the new
  preview with `token_mismatch` and exit code 4, and `confirm: true` is
  refused (`confirm_token_required`). `kb_upload` with `replace` needs it only
  on an instance whose upload cannot replace a document itself: there it
  returns the documents it would deactivate after the upload, and uploads
  nothing without its token. The agent reads routine previews and may confirm
  them within your requested work without an extra chat approval. Starting
  `cavelon mcp --yolo` combines these steps for eligible routine operations in
  one target scope; see [Confirmations and YOLO mode](confirmations.md).
  The installer or `cavelon setup --mcp-mode yolo --yes` can save the same
  startup choice for agent-managed launches; restart the agent to apply it.
  `--no-yolo` overrides the preference for one process. It is never an MCP
  tool argument, and a running session never rereads the preference.
- **Concurrent variable writes.** On instances that enforce write
  preconditions, `variables_set` creates only if the name is still absent
  and uses a strong ETag when the instance returns one for an existing
  variable. A `precondition_failed` result has `error.exit_code: 4`. Call
  `variables_set` again without `confirm` to review a fresh preview.
- **What needs your yes.** A preview token identifies a change, not your consent.
  A change that reaches live traffic, the whole tenant, or cannot be taken
  back also needs your own yes, which the agent cannot give: `tenant_create`,
  `variables_set` where it replaces a value (every solution of the tenant
  reads it), `variables_delete`, `loop_start` (a run acts as you and spends
  budget) except for a trigger of a draft solution, `limits_set`, `models_set_limit`,
  `trigger_identity`, `harness_default` (which solution the tenant's chat and
  widget answer with), the `kb_order_*` tools that change the instance (profiles, order
  settings and the sign-in gate are tenant-wide and live), `activate` where it previews (a channel or trigger
  reaches the solution, activation takes the default route, reach or route
  effect is unknown, or `make_default`), `deactivate` (it takes a solution
  out of live traffic), `api` outside its known routine operations, and
  `apply` where its preview needs a person: it changes the tenant-wide
  sections, reaches an active solution (or, on an instance whose preview does
  not follow them, changes shared rows such as skills, tool bindings or web
  sources), deletes (or `mode` `replace`), or goes
  to `env/prod`, or creates or changes a database query
  (`database_queries.would_write`). Query creation, changes and deletion through
  `api` need your yes too, even on a draft. Their previews say how in
  `needs_person`:
  - `"client"`: your agent client can ask you (MCP elicitation). When the
    agent calls the tool again with the token (for `apply`, the preview id),
    the client shows you the change, where it goes, and one question, **Make
    this change**. The agent does not ask for another yes in chat first.
    Yes makes exactly that change. An explicit No returns `confirm_declined`. A
    cancelled or unanswered dialog returns `confirm_needs_person` with the
    terminal route. Both exit 5 without changing the instance. For `apply`,
    the preview id goes to the instance only after your yes.
  - `"terminal"`: the client cannot ask you, so the preview's `person_command` is the
    command you run in your own terminal, such as
    `cavelon harness default support --confirm`.
    A call with the token is refused (`confirm_needs_person`, exit code 5,
    with the command in `details.person_command`).

  Asking you is the kit's responsibility alone. Where the instance publishes
  `confirmations.enforced`, a critical change waits for your yes before
  `cavelon` asks it for a confirmation id for exactly the request it sends
  (an operation the
  instance's OpenAPI marks `x-cavelon-confirmation`), and sends it with that
  request. The id is bound to the token, tenant, method, path and canonical
  body, usable once within 10 minutes, and audited. The same personal access
  token issues it and sends the change, so it does not prove you answered.
  The agent must wait for your answer to each critical change and never answer
  on your behalf. After your yes it makes the change directly; there is no
  extra Admin approval step. An `api` preview of such an operation says so in
  `instance_confirmation`. The instance refuses such a change without one
  (`confirmation_required`, exit code 5), and one that expired, was used or
  names another change (`confirmation_invalid`, `details.reason`): nothing
  changes, and a new preview and your yes get a new one.

  `apply` of a preview that needs no person (a draft outside `env/prod`, with
  no query writes or other person requirement), known routine `api` changes,
  `loop_start` of a draft's trigger, `loop_cancel`, `sandbox_seed` and
  `kb_upload` with `replace` confirm with the token alone: the fast loop on a
  draft in a test environment. `apply` with
  `include_tenant_wide` imports the package's tenant-wide sections
  (`tenant_settings`, `model_registry`, …) for every solution of the tenant,
  and its preview's `tenant_wide` names the sections the confirm would import
  (`would_import`) and the active solutions the change reaches
  (`reaches_active_solutions`). Without it, a solution's import leaves those
  sections out, and `tenant_wide.left_out` says which. A preview applies
  nothing, so its `tenant_wide.applied` is false; after the confirm,
  `tenant_wide.imported` says what the import took along. The preview it
  stores keeps the flag, so the confirm sends the same request. `pull` takes
  `include_tenant_wide` too, to write those sections into the folder.
- **Where a change goes.** Every preview carries `target`: the instance, the
  tenant (id, name and slug) and the mode it acts in (`tenant`, `platform` for
  Platform mode, `none` when no tenant is chosen and the instance places the
  token in none), and where the tenant was named (`tenant_from`: the `tenant`
  argument, `use_tenant` in this session, `cavelon.yaml`, …). Its text says the
  same in an `acts on:` line. The agent shows it to you with the change, so a
  tenant it passed, or a Platform-mode token with no tenant chosen, is
  visible before you say yes.
- **`use_tenant` is for the session.** Over MCP, `use_tenant` chooses the
  tenant for that MCP session only, until the session ends or `clear` resets
  it: it never changes the tenant you stored with `cavelon use`, so an
  agent's choice never moves where your own terminal commands go. A
  `tenant` argument, `CAVELON_TENANT` and the folder's `cavelon.yaml` still
  take precedence over it, as they do over `cavelon use`. `tenant_create`
  with `use` switches the session in the same way.
- **What changes without `confirm`.** `kb_download` and `trace` with `export`
  write new local files. `kb_order_profile` with `output` can replace a local
  snapshot the kit wrote. Without those options the latter two only read.
  The changing mark applies to the whole tool, so a client with its own
  approval rules may ask for permission even for a read.
  `init`, `pull` and `fmt` change nothing
  on the instance; they write files in the solution folder (`pull` refuses to
  replace a package file that is neither committed nor as the last pull or
  apply left it, unless `force`), and the other tools marked changing act at
  once:
  `use_tenant` (for the session only), `harness_new`, `harness_clone`, `activate`
  of a solution with known zero channels, no active triggers and readiness's
  explicit `takes_default_route: false` (through the readiness gate),
  `chat` (one turn of a conversation with the
  solution it names, the way to try one that is not the default route),
  `variables_set` of a new variable (or the same value), `kb_upload` (without
  `replace`, or where the instance replaces itself), `test_run`,
  `test_report` (creates a new local file only with `output`),
  `loop_pause`, `loop_resume`, `sandbox_validate`,
  `sandbox_refresh`, `artifacts_export`, `db_connection_create`,
  `db_connection_update`, `db_connection_ca` (only older instances that allow token uploads), and the tenant Owner's two database
  checks, `db_test` (a connection test, stored as the connection's last test)
  and `db_test_run` (one test of a saved query, or its validated unsaved package definition with `draft: true`; writes
  are dry runs that roll back, the rows come back once, and the instance
  keeps counts and write evidence only). Never retry an ambiguous write outcome.
  [Security](security.md#every-changing-command-and-its-guard) lists every
  changing command and its guard.
- **What no tool does, even with `confirm`.** `api` refuses an operation the
  instance keeps for a person (`operation_for_a_person`); a person does those
  in Cavelon or in their terminal. An instance marks them in its OpenAPI
  (`x-cavelon-person-only`, with the reason in
  `x-cavelon-person-only-reason`): setting or deleting a secret value,
  issuing, resetting or revoking a credential, and deciding an approval. `api`
  refuses exactly the operations marked, read-only or not, and the error
  carries the instance's reason. On an instance that marks none, `api` judges
  by the words of the path instead and refuses an operation that changes a
  secret, creates or revokes a credential (personal access tokens, API keys,
  sign-in) or decides an approval.
- **Targeting a solution in `api`.** In a solution folder, persona operations
  use the folder's solution unless you pass `harness_id` explicitly. For
  other operations, pass the target yourself. After a 404, the tool points out
  a missing `harness_id` where the published operation accepts it.
- **No secret value in a body.** `api` also refuses, even with `confirm`, a
  body that sets a field the instance marks as holding a secret value
  (`"x-cavelon-secret": true`, with `"writeOnly": true`), in nested objects
  and arrays too (`secret_field_for_a_person`). The error names the field and
  points to the Admin or a dedicated secret command where allowed; the agent can send the rest
  without the field. A field set to `null` passes, and an instance whose
  OpenAPI marks no field is checked as before. A secret typed into a free-form
  map, such as a headers or settings object, cannot be detected. Personal
  terminal API calls receive the same secret-field refusal. For KB orders,
  `retrieval.token` belongs in the source integration. Sending the retrieval
  descriptor without a token clears a previously bound credential.
- **Signed corpus selection.** The host application's end-user sign-in
  supplies `X-End-User-Token` for Chat and reader-scoped KB requests. CLI
  arguments and MCP tools refuse this parameter. API-key-only KB requests
  keep their existing route access without the reader's assignment. Exercise
  per-reader access in the signed-in host application.
  [Reader access on KB routes](document-processing.md#reader-access-on-kb-routes)
- **Prose and debug search.** On instances with reader-aware KB search, both
  use the resolved reader's groups and signed order selection. Under enforced
  sign-in, standalone search keeps key-only access within the key's scopes
  when the request sends no reader credential.
- **The same guards in the agent's shell.** When a coding agent runs
  `cavelon api` in its shell, the rules of the `api` tool hold there too: it
  refuses what the tool refuses, keeps its files in the solution folder, and
  for an operation that is not read-only prints the request and the command
  you run in your own terminal to send it; the agent cannot send it, with or
  without a token (`confirm_needs_person`).
  [Security](security.md#when-the-agent-runs-cavelon-in-its-shell) lists the
  variables and the limits of this guard.
- **Files stay in the solution folder.** Every path a tool takes (`api`'s
  `file` and `body` `@file`, `loop_start`'s `input` `@file`, `kb_upload`'s
  folder, `sandbox_seed`'s source, `artifacts_export`'s `out`, `init`'s
  `from`, `db_connection_ca`'s `file`) must lead, after symlinks, into the folder of `cavelon.yaml`, or the
  folder the server started in when there is none (`path_outside_solution`),
  and never into cavelon's own config or cache directory, which hold the
  stored token (`path_in_kit_directory`). In your terminal, `cavelon` takes
  any path you name; `cavelon api` run by a coding agent confines its paths as
  the tool does.
- **Limits are read, not changed.** The agent reads `limits` before planning a
  solution. It never changes a limit on its own: it proposes the old and new
  value and lets you decide; an operator's limit goes to the operator.
- **Secrets stay with people**, as above. The agent never asks for, reads or
  passes a secret value, and never decides an approval.
  Connection tools take only public settings, including SSH and Kerberos.
  Passwords, SSH private keys, keytabs, CA changes and weaker TLS are Admin
  actions. The CA tool refuses before reading its file when the instance
  publishes that restriction; older token-upload behavior remains compatible.
  `allows_writes` is output only;
  enabling writes stays in the dashboard. `db_schema` uses the instance's
  read-only catalog explorer under `database_connectors.manage`.
  See [Connect a database](connect-a-database.md).
- **Docs before guessing.** `docs_search` and `docs_get` read the instance's
  own documentation; `api_list`, `api_describe` and `api` reach any operation
  without its own tool. A platform page the token can read but not act on
  carries a `mark` (before its `markdown`): reading it is not leave to take
  the operator's actions it describes.

[Building a solution with a coding agent](coding-agents.md) shows what these
rules mean while you work with the agent.

## Results and errors

A tool returns the command's `--json` document, plus `warnings` when there are
any and `exit_code` when the command would have exited non-zero without
failing (a test run with failed cases, for example). `warnings` is always a
list: of messages, or for `validate` of `{code, message}` objects, as the
[command reference](commands.md) says. A failed call is an MCP
error whose text is `{"error": {"code", "message", "hint", "exit_code", …}}`,
the same shape as the CLI's `--json` errors; the codes are explained in
[Troubleshooting](troubleshooting.md).

Read the JSON from `content[0].text`. Tools return text only and declare no
`outputSchema`. Large integer literals remain JSON numbers with all digits.
Ordinary JavaScript `JSON.parse` can round them in your client. Use an
integer-preserving reader. Send the API `body` as JSON text and parameters
as `name=value` strings. An unsafe number already parsed by the MCP transport
is refused because its original digits are unavailable.

An unusable JSON success response returns `invalid_json_response` with
`isError` and exit code 8. For a changing operation, read the current state
before deciding whether to repeat it.

A failed `kb_upload` may include confirmed input paths (`confirmed_uploads`),
their returned documents and operation IDs with `isError`. A ZIP input can
return several documents. `unconfirmed_uploads` lists attempted files whose result could not
be verified, `rejected_uploads` lists files the instance refused and
`not_uploaded` lists files the kit did not send. Inspect the knowledge base
before retrying an unconfirmed batch.

The first result of a session, a failed one too, may carry one more warning:
that `cavelon`, the Cavelon plugin or the skills `cavelon init --agents` wrote
in the solution folder are behind, with the commands that update each, for the
agent to pass on to the person. The server looks the latest release up as it
starts, as the terminal's update notice does (once a day, from the same
cache), and holds that first call at most 1.5 seconds for it; a failed lookup
says nothing, and `CAVELON_NO_UPDATE_CHECK=1` turns it off.
[When you work only through a coding agent](installation.md#when-you-work-only-through-a-coding-agent)
shows the warning and what it names.

## Goose interactive forms

[Goose](install/goose.md) setup uses native YAML and skills. Goose
CLI 1.53.0 advertises form elicitation and requires a person's fresh answer in
an interactive session. Plain `goose run` cancels elicitation even when launched
from a terminal; use an interactive session or the person's own terminal route.
An automatic tool permission cannot answer Cavelon's separate form. Desktop
and ACP host qualification are separate from CLI and file checks.

### OMP

The OMP integration uses a separate bundled native extension and
profile. It registers Cavelon tools as essential native tools, and its TUI asks
the person afresh for each guarded change. Built-in MCP, print and RPC approval
do not substitute for that dialog. Missing UI returns a command for the person's
own terminal. See [OMP](install/omp.md).

## Solution publication

Where the instance advertises it, `harness_publication` reads the pending draft,
published versions, readiness and waiting-run impact. `solution_publish`,
`harness_discard_draft` and `harness_rollback` preview first and require the
person's fresh confirmation through MCP or their own terminal, even in YOLO.
They bind the reviewed versions and affected waiting-run set; conflicts need
a new preview. The kit never forces publication. See
[solution publication](solution-publication.md) for the full lifecycle and
rollback's pinned recovery snapshot.
