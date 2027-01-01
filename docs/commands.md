# Command reference

<!-- Generated from the commands' own help by cli/test/commands-doc.test.ts. Do not edit by hand: run `npm run docs:commands` in cli/. -->

Every command prints text for a person, or one JSON document with `--json`. Every command runs without a prompt
(only `login` and `secrets set` read a value, from a terminal or stdin), and is marked **read-only** (changes
nothing) or **changing**; a changing command that may delete or overwrite something is **destructive**. The same
commands are tools of the [MCP server](mcp.md), named in each section. `cavelon <command> --help` prints the same
help in the terminal.

In a `--json` document, `warnings` is always a list, never a count, and carries the warnings printed on stderr:
messages, or for `validate` objects with `code` and `message`.

## Global options

Every command takes these:

| Option | Description |
|---|---|
| `--json` | Print one JSON document instead of text. |
| `--yolo` | Automatically apply eligible routine changes in this process's selected target; critical changes still need a person. |
| `--no-yolo` | Use standard mode for this process, overriding the personal MCP startup mode. |
| `--instance <url>` | The instance URL (overrides CAVELON_URL and cavelon.yaml). |
| `--tenant <tenant>` | Tenant slug, name or id (overrides CAVELON_TENANT and cavelon.yaml). |
| `-h, --help` | Show help for the command. |

The instance, tenant and token can also come from the environment (`CAVELON_URL`, `CAVELON_TENANT`,
`CAVELON_TOKEN`) or from the solution's `cavelon.yaml` and `env/<name>.yaml`; an option wins over the environment,
the environment over the files. The exit codes are listed in [Troubleshooting](troubleshooting.md#exit-codes).

## Contents

- **Session:** [`setup`](#cavelon-setup), [`login`](#cavelon-login), [`logout`](#cavelon-logout), [`whoami`](#cavelon-whoami), [`use`](#cavelon-use), [`status`](#cavelon-status)
- **Framework API:** [`framework login`](#cavelon-framework-login), [`framework logout`](#cavelon-framework-logout), [`framework test`](#cavelon-framework-test)
- **Solution as code:** [`init`](#cavelon-init), [`pull`](#cavelon-pull), [`validate`](#cavelon-validate), [`fmt`](#cavelon-fmt), [`schema`](#cavelon-schema), [`apply`](#cavelon-apply), [`activate`](#cavelon-activate), [`publish`](#cavelon-publish), [`explain`](#cavelon-explain)
- **Tenants and solutions:** [`tenant create`](#cavelon-tenant-create), [`tenant list`](#cavelon-tenant-list), [`harness list`](#cavelon-harness-list), [`harness new`](#cavelon-harness-new), [`harness clone`](#cavelon-harness-clone), [`harness default`](#cavelon-harness-default), [`harness publication`](#cavelon-harness-publication), [`harness discard-draft`](#cavelon-harness-discard-draft), [`harness rollback`](#cavelon-harness-rollback)
- **Knowledge, tests and traces:** [`kb upload`](#cavelon-kb-upload), [`kb documents`](#cavelon-kb-documents), [`kb files`](#cavelon-kb-files), [`kb download`](#cavelon-kb-download), [`test run`](#cavelon-test-run), [`test compare`](#cavelon-test-compare), [`test report`](#cavelon-test-report), [`wait`](#cavelon-wait), [`watch`](#cavelon-watch), [`trace`](#cavelon-trace)
- **Database connections and queries:** [`db instance`](#cavelon-db-instance), [`db connections`](#cavelon-db-connections), [`db connections create`](#cavelon-db-connections-create), [`db connections update`](#cavelon-db-connections-update), [`db connections delete`](#cavelon-db-connections-delete), [`db connections ca`](#cavelon-db-connections-ca), [`db login-script`](#cavelon-db-login-script), [`db schema`](#cavelon-db-schema), [`db queries`](#cavelon-db-queries), [`db queries delete`](#cavelon-db-queries-delete), [`db queries enable`](#cavelon-db-queries-enable), [`db queries disable`](#cavelon-db-queries-disable), [`db queries rename`](#cavelon-db-queries-rename), [`db runs`](#cavelon-db-runs), [`db test`](#cavelon-db-test), [`db test-run`](#cavelon-db-test-run)
- **Variables and secrets:** [`variables list`](#cavelon-variables-list), [`variables get`](#cavelon-variables-get), [`variables set`](#cavelon-variables-set), [`variables delete`](#cavelon-variables-delete), [`secrets list`](#cavelon-secrets-list), [`secrets set`](#cavelon-secrets-set), [`secrets delete`](#cavelon-secrets-delete)
- **Limits and capacity:** [`limits`](#cavelon-limits), [`limits set`](#cavelon-limits-set), [`models list`](#cavelon-models-list), [`models set-limit`](#cavelon-models-set-limit)
- **Loops and triggers:** [`loop start`](#cavelon-loop-start), [`loop watch`](#cavelon-loop-watch), [`loop iterations`](#cavelon-loop-iterations), [`loop pause`](#cavelon-loop-pause), [`loop resume`](#cavelon-loop-resume), [`loop cancel`](#cavelon-loop-cancel), [`trigger identity`](#cavelon-trigger-identity)
- **Sandboxes:** [`sandbox list`](#cavelon-sandbox-list), [`sandbox validate`](#cavelon-sandbox-validate), [`sandbox files`](#cavelon-sandbox-files), [`sandbox cat`](#cavelon-sandbox-cat), [`sandbox activity`](#cavelon-sandbox-activity), [`sandbox logs`](#cavelon-sandbox-logs), [`sandbox receipt`](#cavelon-sandbox-receipt), [`sandbox seed`](#cavelon-sandbox-seed), [`sandbox refresh`](#cavelon-sandbox-refresh), [`artifacts export`](#cavelon-artifacts-export)
- **API and docs:** [`api list`](#cavelon-api-list), [`api describe`](#cavelon-api-describe), [`api`](#cavelon-api), [`docs search`](#cavelon-docs-search), [`docs get`](#cavelon-docs-get)
- **For agents:** [`commands`](#cavelon-commands), [`mcp`](#cavelon-mcp)
- **Other commands:** [`deactivate`](#cavelon-deactivate), [`chat`](#cavelon-chat), [`engagement preview`](#cavelon-engagement-preview), [`client-certificates list`](#cavelon-client-certificates-list), [`client-certificates get`](#cavelon-client-certificates-get), [`kb-order profiles`](#cavelon-kb-order-profiles), [`kb-order collections`](#cavelon-kb-order-collections), [`kb-order preparations`](#cavelon-kb-order-preparations), [`kb-order reprepare`](#cavelon-kb-order-reprepare), [`kb-order reprepare-batch`](#cavelon-kb-order-reprepare-batch), [`kb-order cancel-batch`](#cavelon-kb-order-cancel-batch), [`kb-order affected-documents`](#cavelon-kb-order-affected-documents), [`kb-order profile`](#cavelon-kb-order-profile), [`kb-order orders`](#cavelon-kb-order-orders), [`kb-order order`](#cavelon-kb-order-order), [`kb-order status`](#cavelon-kb-order-status), [`kb-order binding`](#cavelon-kb-order-binding), [`kb-order preparation`](#cavelon-kb-order-preparation), [`kb-order findings`](#cavelon-kb-order-findings), [`kb-order judge`](#cavelon-kb-order-judge), [`kb-order reprepare-findings`](#cavelon-kb-order-reprepare-findings), [`kb-order guide-preview`](#cavelon-kb-order-guide-preview), [`kb-order profile create`](#cavelon-kb-order-profile-create), [`kb-order profile save`](#cavelon-kb-order-profile-save), [`kb-order profile remove`](#cavelon-kb-order-profile-remove), [`kb-order profile propagate-schema`](#cavelon-kb-order-profile-propagate-schema), [`kb-order settings show`](#cavelon-kb-order-settings-show), [`kb-order settings set`](#cavelon-kb-order-settings-set), [`kb-order gate set`](#cavelon-kb-order-gate-set), [`kb-order gate off`](#cavelon-kb-order-gate-off)

## Session

Set up your coding agents, log in, choose a tenant, and see where you are.

### cavelon setup

Set up your coding agents for Cavelon and log in, in one guided step.

**changing (destructive)** · MCP tool: none (run it in a terminal)

```text
cavelon setup [options]
```

Finds Claude Code, Codex, Cursor, VS Code with GitHub Copilot, Gemini CLI, Kiro, OpenCode, Pi, Qwen, Cline, Kilo, Goose and OMP, shows what it will change for each, asks once and does it: Claude Code and Codex get the Cavelon plugin through their own plugin command, Gemini CLI the extension of this release (or the files, when the release has none); the others get the `cavelon` MCP server in their user MCP configuration and the skills in their user skills folder. It touches nothing else in those files and records what it did, so --remove undoes exactly that. Then it logs in if needed, choosing the tenant by name as `login` does. The server starts as `cavelon mcp` when cavelon is installed, otherwise through npx. --check reports what is set up and working: each agent's entry, a separately started MCP server, and the login. It does not verify the current agent session's connection. An agent found but never set up for Cavelon is reported and skipped (exit 0 when the rest works); --strict, or naming it with --agents, counts it. --update refreshes plugins and owned skills, including the current solution's generated setup, and keeps your login. --mcp-mode saves a personal startup choice; restart your coding agent to apply it. Critical changes still need approval. Interactive setup and --update also offer the YOLO choice; Enter preserves it. --yes keeps it unless --mcp-mode is given. Without a terminal it changes nothing unless --yes, or explicit --installer update/mode choices are given.

| Option | Description |
|---|---|
| `--update` | Refresh agent plugins, owned skills and the current solution's generated setup; keep your login. |
| `--mcp-mode <standard|yolo>` | Save the personal mode for new MCP sessions, without editing agent launch commands. Critical changes still need approval. |
| `--installer` | Installer follow-up: ask separately about agent updates and YOLO. Without a terminal, keep both unless explicitly selected. |
| `--skip-update` | With --installer: skip the agent update question and leave plugins and skills unchanged. |
| `--non-interactive` | Never ask questions. Installer choices must be passed explicitly; other changes still require --yes. |
| `--agents <list>` | Only these agents: claude, codex, cursor, copilot, gemini, kiro, opencode, pi, qwen, cline, kilo, goose, omp, or all (comma-separated). Default: every agent found. Repeatable. |
| `-y, --yes` | Make the changes without asking. |
| `--check` | Report what is set up and working; change nothing. |
| `--strict` | With --check: fail for every agent found that is not set up, not only the ones setup set up. |
| `--remove` | Undo what setup did (your login stays). |

Examples:

```bash
cavelon setup
cavelon setup --agents claude,codex --instance https://cavelon.example.com --yes
cavelon setup --check
cavelon setup --update
cavelon setup --mcp-mode yolo --yes
cavelon setup --remove
```

### cavelon login

Store a token for an instance (a person runs this, never the agent).

**changing** · MCP tool: none (run it in a terminal)

```text
cavelon login [options]
```

Shows the instance's token page before asking for the token without echoing it, or reads it from standard input with --token-stdin. It is never an argument. A coding agent's shell is refused before reading input or contacting the instance; log in from your own terminal. Create a personal access token (cvpat_…) on /account/access-tokens; a tenant API key (cbp_…) also works. The token is kept in the operating system's credential store, or in a file only you can read. Without --tenant, login finds the tenants the token reaches: one is used; from several, a person chooses on a terminal by number or name; without a terminal the token is stored and login prints one `cavelon use` line per tenant (exit 2). An operator's token that reaches every tenant asks for part of the tenant's name to start in; Enter leaves the choice for later (`cavelon use`). --tenant takes the tenant's name, slug or id. An older instance that lists no tenants places the token itself, or needs --tenant &lt;tenant-id&gt;.

| Option | Description |
|---|---|
| `--token-stdin` | Read the token from standard input. |

Examples:

```bash
cavelon login --instance https://cavelon.example.com
cavelon login --instance https://cavelon.example.com --tenant "Acme Support"
op read op://dev/cavelon/token | cavelon login --token-stdin --tenant acme-support
```

### cavelon logout

Delete the stored token for an instance. A failed removal keeps the instance listed for retry.

**changing (destructive)** · MCP tool: none (run it in a terminal)

```text
cavelon logout [options]
```

| Option | Description |
|---|---|
| `--all` | Log out of every instance. |

### cavelon whoami

Show who the token acts as, in which tenant, and where the token came from.

**read-only** · MCP tool: `whoami`

```text
cavelon whoami
```

Shows API key solution restrictions where published. In JSON, credential.harness_ids is a list of IDs, null for unrestricted, or omitted when unknown. Shows needs_a_person and the optional needs_a_person_when separately. Conditional identity guidance applies where ordinary requests are otherwise allowed. An omitted list stays unknown.

### cavelon use

Choose the tenant this instance's commands act in.

**changing** · MCP tool: `use_tenant`

```text
cavelon use [tenant] [options]
```

Stored per instance for your user. CAVELON_TENANT, --tenant and a cavelon.yaml tenant take precedence over it. Without a tenant, it lists the tenants the token reaches: a person chooses one on a terminal by number or part of its name; without a terminal it prints one `cavelon use` line per tenant, and as an MCP tool it returns them as choices and changes nothing. As an MCP tool it never changes the tenant stored for your user: it chooses the tenant for that MCP session only, until the session ends or it is cleared, so an agent's choice never moves where your own commands go.

| Argument | Description |
|---|---|
| `tenant` | The tenant's name, slug or id; leave it out to choose from a list. |

| Option | Description | MCP |
|---|---|---|
| `--clear` | Forget the chosen tenant. | yes |

Examples:

```bash
cavelon use
cavelon use acme-support
cavelon use "Acme Support"
```

### cavelon status

Show the instance, tenant, solution, running operations and quotas close to full for this directory.

**read-only** · MCP tool: `status`

```text
cavelon status [options]
```

For the folder's solution, shows readiness and whether activation would take the default chat and widget route. An omitted route flag is unknown. Readiness reserves no route state; activation reports the actual effect.

| Option | Description | MCP |
|---|---|---|
| `--offline` | Do not contact the instance. | yes |

## Framework API

Start with `init --framework`, check local invoices and use scoped access for `api --framework`. See [Framework API](framework-api.md).

### cavelon framework login

Store one scoped service key or signed proof for your user and tenant.

**changing** · MCP tool: none (run it in a terminal)

```text
cavelon framework login <scope> [options]
```

Requires an unlocked system keyring. A person runs this after cavelon login. Use a hidden prompt or pipe from a password manager. Never enter a credential as an argument.

| Argument | Description |
|---|---|
| `scope` | Use one service scope or signed proof name from framework.tools.doc2md, framework.tools.ocr, framework.search.read, X-End-User-Token, framework.orders.write, framework.runs.read, X-Solution-User-Token. Required. |

| Option | Description |
|---|---|
| `--token-stdin` | Read a credential from a pipe instead of prompting. |

### cavelon framework logout

Remove one local Framework credential for your user and tenant.

**changing** · MCP tool: none (run it in a terminal)

```text
cavelon framework logout <scope>
```

| Argument | Description |
|---|---|
| `scope` | Use one service scope or signed proof name from framework.tools.doc2md, framework.tools.ocr, framework.search.read, X-End-User-Token, framework.orders.write, framework.runs.read, X-Solution-User-Token. Required. |

### cavelon framework test

Check synthetic invoices offline with simulated conversion and Solution runs.

**read-only** · MCP tool: `framework_test`

```text
cavelon framework test
```

Runs the built-in comparison against framework/invoices.json. B uses application logic. With a Solution, A delegates every case and C only exceptions. No project code runs. Page coverage does not guarantee text or digit accuracy. The example never pays or approves invoices.

## Solution as code

Turn a folder into a solution, check it, preview it, import it and activate it.

### cavelon init

Set up a Solution, a local Framework API example, or both.

**changing (destructive)** · MCP tool: `init`

```text
cavelon init [options]
```

Framework API --framework alone writes only framework/ offline. Add --harness for the usual Solution setup too. In an existing folder, explicit harness and tenant selections must match its binding. For an unbound folder, init names the exact pull that binds it. Never overwrites a file it did not create. AGENTS.md, .gitignore and an existing CLAUDE.md get at most a block between cavelon:begin and cavelon:end markers. --agents also writes the skills to .agents/skills/ and .claude/skills/ and each named agent's `cavelon mcp` entry, for agents without the Cavelon plugin. --update changes only those marked blocks and the fallback files a previous init wrote. --from writes an existing package file (JSON or YAML export) into package/ and tests/ as `pull` writes an export, so validate and apply take it from there; it refuses to change or remove a package file that holds something else unless --force, and names the sections the instance's schema does not know. Without --from, a folder without package/manifest.yaml gets a minimal one (package format and tenant), which the first pull replaces.

| Option | Description | MCP |
|---|---|---|
| `--framework` | Create a standalone application example, README and local invoice fixtures. Without --harness, skip Solution setup entirely. | yes |
| `--harness <harness>` | The solution (harness) this folder holds, by name, slug or id; its slug goes into cavelon.yaml. With complete visibility, a missing name is created as a draft unless a similar solution is found. Use --new to ask for a new solution explicitly. Without --harness, init asks on a terminal. | yes |
| `--new` | Create the solution --harness names as a new draft, even when an existing solution has a similar name (refused when one has that very name or slug). | yes |
| `--agents <list>` | Write the fallback for these agents: claude, codex, cursor, copilot, gemini, kiro, omp, goose, kilo, opencode, pi, qwen, cline, other or all (comma-separated). Repeatable. | yes |
| `--hook` | Register this solution for `cavelon validate` in a shell pre-commit hook inside the repository. Other interpreters require manual setup. | yes |
| `--update` | Only bring the marked blocks and fallback files to this version. | yes |
| `--from <file>` | Write this package file (a JSON or YAML export) into package/ and tests/. | yes |
| `--force` | With --from: replace package files that hold something else. | yes |

Examples:

```bash
cavelon init
cavelon init --framework
cavelon init --framework --harness support
cavelon init --instance https://cavelon.example.com --tenant "Acme Support" --harness "Support FAQ"
cavelon init --tenant acme --harness "Support FAQ v2" --new
cavelon init --agents codex,cursor --hook
cavelon init --update
cavelon init --instance https://cavelon.example.com --tenant acme --from ./blueprint.json
```

### cavelon pull

Write the instance's package into package/ (split along the schema's sections) and the inventory into .cavelon/.

**changing (destructive)** · MCP tool: `pull`

```text
cavelon pull [options]
```

With a solution (--harness, or cavelon.yaml's harness), exports that solution; without one, the tenant's full configuration. A file whose content did not change keeps its bytes, so `git diff` shows what changed on the instance; a field the export spells out that the file leaves out (an empty list, a default) is no change. A test suite goes back to the file it was pulled into or applied from, whatever its name. Files of sections the schema does not know are kept byte for byte. A solution's pull leaves the tenant-wide sections (the tenant's settings, its model list) out of the folder, unless --include-tenant-wide. Pull checks the manifest and scope, and keeps an existing single file of test suites. Before replacing or removing a file, pull checks for a clean tracked copy or a digest verified by pull or apply. This includes ignored files. Digests from 0.5.0 or earlier need verification. --force discards existing edits. Changes during the export or write can stop the pull. Review completed writes and removals before retrying.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution to export, by name, slug or id; its slug is recorded in cavelon.yaml when it names none. | yes |
| `--force` | Overwrite package files that have uncommitted changes since the last pull or apply. | yes |
| `--format-level <n>` | Ask the exporter to write for a target that reads up to this package format level (0 or higher). Omit for a full-fidelity export. Pull reports what the exporter left out. | yes |
| `--include-tenant-wide` | With a solution, also write the tenant-wide sections (tenant_settings, model_registry, …): asked of the export where the instance takes include_tenant_wide. Only `apply --include-tenant-wide` sends them back, for the whole tenant. Formerly `--tenant-wide`, still taken with a warning. | yes |

Examples:

```bash
cavelon pull --harness support
cavelon pull --include-tenant-wide
cavelon pull && git status --short -- package tests
```

### cavelon validate

Check local Framework fixtures and any Solution package against its published schema.

**read-only** · MCP tool: `validate`

```text
cavelon validate [options]
```

Checks published max_pointer_results bounds on bindings and agent and skill tool assignments. The effective limit is capped by max_results on the same binding. reading.search_pointers is local to the profile. Uses the schema and error catalog cached by init, pull or apply; fetches them only when none is cached or a development build's copy is past its time-to-live, and never with --offline. A development build keeps one version while its schema changes, so its copy is read again after a minute (CAVELON_CONTRACT_TTL_SECONDS), or checked with the ETag the instance sent with it; --verbose says which copy was used. Warns (never fails) when a fan-out or Map loop's max_concurrency is above the instance's branch width, and when the tenant runs fan-outs and Map loops in sequence, from the limits the instance last published for the tenant. References to skills, tools, knowledge bases, solutions and models outside the package are checked against the tenant's lists in .cavelon/inventory.json (pull, models list); a list no command has read yet is read now, unless --offline, and a check that cannot be made is named (`skipped` in --json). A reference that is in neither is a warning, as it may be created on the instance before the import; the import preview blocks it otherwise, so validate does not say "Valid" then, and --strict fails on every warning (exit 3). Even --strict cannot prove that every edge resolves. The apply preview checks open endpoints against the target export. Checks outbound client certificate names against tenant metadata unless --offline. A missing name identifies the Admin setup step. For write queries, reads connections now unless --offline and warns only on explicit allows_writes: false; an omitted flag or unreadable list stays unknown. Warns when a direct query node requires confirmation it cannot collect. Each finding carries a code: `cavelon explain <code>` says more. The import preview checks everything again on the server.

With --json, `warnings` is always a list of `{code, message}` objects: the warning findings (at most --limit), then the warnings about the run, such as a stale copy of the schema, with code null. `warning_count` counts them all and `error_count` the errors (`errors` is the same number); `findings` has each finding's file, line and hint; `blocking_count` counts the warnings the import preview blocks on. notice_count counts advisory findings that never fail validation.

| Option | Description | MCP |
|---|---|---|
| `--offline` | Never contact the instance, even when nothing is cached. | yes |
| `--limit <n>` | Print at most n findings (default 50). When truncated, show errors first, then warnings and notices. | yes |
| `--verbose` | Also say which copy of the package schema was used: cached or read now, when, and its hash. | yes |
| `--strict` | Fail (exit 3) on warnings too, such as a reference the import preview will block unless it exists by then. | yes |

### cavelon fmt

Bring the package files into the export's form (field order and defaults from the package schema), offline.

**changing** · MCP tool: `fmt`

```text
cavelon fmt [options]
```

A file whose value the export would spell differently is rewritten: each field in the schema's order, and each field it leaves out set to what the instance gives it, as the export writes it: the schema's default, an empty list or object for a list or object field without one. The instance applies the same values, so nothing changes in what apply sends but the spelling, with one exception: an entry of a list that leaves out an `..._order` field (sort_order, display_order, step_order) gets its position, so the instance keeps the written order instead of ordering entries that all carry the default its own way (test cases by name). Lists become block lists; the persona file shows every field, the unset ones as comments. Comments in a rewritten file are not kept, as pull does not keep them: fmt names each file whose comments it drops (with --check, would drop), so keep notes you need elsewhere first. A file already in that form keeps its bytes, and so do the files of sections the schema does not know. Run it after writing package files by hand and before `apply`, so the next `pull` shows only what changed on the instance. --check writes nothing and exits 3 when a file would change. Uses the cached package schema (as validate does); --offline never contacts the instance.

| Option | Description | MCP |
|---|---|---|
| `--check` | Write nothing; exit 3 when a file would change. | yes |
| `--offline` | Never contact the instance, even when no schema is cached. | yes |

Examples:

```bash
cavelon fmt
cavelon fmt --check
```

### cavelon schema

Show the package schema the instance publishes: its sections, or the fields of a section or a nested type, with a minimal example.

**read-only** · MCP tool: `package_schema`

```text
cavelon schema [section] [options]
```

Without an argument, lists the sections with the file each is kept in. With a section, lists its fields (type, required, allowed values, default) and prints the smallest entry that has every required field, ready to copy into the file, and an example with one entry of each nested list. A field whose entries have fields of their own is reached by its path (`agents.handoffs`, `test_suites.test_cases.steps`) or by its type's name (`PackageAgentHandoff`); the section's output names them. Where entries take one of several shapes (a step's evaluation_criteria: a text, a judge criterion, an assertion by type), each shape is listed with its fields. Placeholders are written &lt;field&gt;. Reads the schema as `validate` does: the cached copy first, the instance otherwise.

| Argument | Description |
|---|---|
| `section` | A section of the package (agents), a path to a nested field (agents.handoffs, test_suites.test_cases.steps), or a type name (PackageAgentHandoff). |

| Option | Description | MCP |
|---|---|---|
| `--offline` | Use only the cached schema; never contact the instance. | yes |

Examples:

```bash
cavelon schema
cavelon schema agents
cavelon schema agents.handoffs
cavelon schema test_suites.test_cases.steps.evaluation_criteria --json
```

### cavelon apply

Preview the package files against the instance and print a preview id; --confirm &lt;id&gt; imports exactly that preview.

**changing (destructive)** · MCP tool: `apply`

```text
cavelon apply [options]
```

Without --confirm, shows a preview. With --yolo, an eligible routine draft is previewed and imported in one call. For unresolved graph edges, the preview reads the target export once. Review any notices before confirming. An active solution qualifies only where the instance explicitly reports an isolated graph draft; publish stays a separate person-reviewed step. The preview shows what changes, which active solutions it reaches, what the target still needs (secrets and variables with the command that sets each, client certificates with their Admin setup step, grants, runtime bindings, trigger identities), loop budgets and ignored sections, and is stored in .cavelon/. A preview needs an existing, accessible solution. When the credential can see every solution, the kit can suggest creating a draft for a missing configured solution. A person sets the secrets (`cavelon secrets set <name>`, or in the Admin where the instance lets no token set one), never the agent. Where the instance says this credential cannot import (needs_a_person), it still previews but prints no confirm command: a person imports in the Admin or with their own personal access token. --confirm refuses before sending (exit 5). A role-withheld import stays previewable. Manual and automatic import refuse it before sending (exit 7). Follow the preview's show_to_person and needs_person requirements. Routine isolated-draft previews may be confirmed within the requested work. Tenant-wide changes, active effects without explicit draft isolation, deletions, env/prod and database query writes need a person. Over MCP the client asks the person; from an agent's shell the person runs the confirm in their own terminal. A stale preview exits 4 and imports nothing: one whose target changed on the instance since, one whose package files changed since (what they hold, not their formatting; --allow-stale imports what the preview showed anyway), and one older than a day. So does an import its own check refuses when it applies, naming each blocker. --discard &lt;id\|all&gt; forgets stored previews; `cavelon status` lists them with when each expires. A solution's import leaves the package's tenant-wide sections (tenant_settings, model_registry, …) out; --include-tenant-wide imports them, for every solution of the tenant. An instance that does not publish include_tenant_wide imports them with every solution's package, and apply says so. The instance does not apply kb_orders in an import into one solution: a solution's apply leaves it out, also with --include-tenant-wide, and says so. The package diff can show max_pointer_results on search tool bindings. reading.search_pointers stays on the destination profile. Use kb-order profile save separately to change it.

| Option | Description | MCP |
|---|---|---|
| `--env <name>` | Use env/&lt;name&gt;.yaml: its tenant, solution and runtime bindings. | yes |
| `--harness <harness>` | The solution (harness): its name, slug or id; default: env file, then cavelon.yaml. | yes |
| `--confirm <preview-id>` | Import exactly this stored preview. | yes |
| `--allow-stale` | With --confirm: import what the preview showed although the package files changed since it. | yes |
| `--discard <preview-id|all>` | Forget this stored preview, or all of them; changes nothing on the instance. | yes |
| `--mode <mode>` | overwrite (default) or replace (deletes what the package does not hold). | yes |
| `--include-tenant-wide` | With a solution, also import the package's tenant-wide sections (tenant_settings, model_registry, …): they change for every solution of the tenant, so a person sees the preview first. Formerly `--tenant-wide`, still taken with a warning. | yes |

Examples:

```bash
cavelon apply --env test
cavelon apply --confirm <preview-id>
cavelon apply --env test --include-tenant-wide
cavelon apply --env prod --json
cavelon apply --discard all
```

### cavelon activate

Activate a solution through the readiness gate (never by force); says whether it is the tenant's default route.

**changing** · MCP tool: `activate`

```text
cavelon activate [options]
```

Only when every readiness check passes, and with a personal access token only when it was created with "may activate". Activating without the evidence stays a person's decision in the Admin. A solution that a channel or an active trigger reaches goes live for them at once, so its activation previews first and only the person's --confirm activates it. Activation that takes the default chat and widget route also needs their yes, including assigning an unassigned route. Unknown reach or route effects need their confirmation too. A solution nothing reaches activates without --confirm only when readiness explicitly says takes_default_route=false. Readiness previews the route effect without reserving state; the activation result reports what actually happened. Afterwards it says whether the solution is the tenant's default route (the one the tenant's chat and widget answer with where no solution is named). --make-default previews making it the default; with --confirm as well, it changes it. That changes live traffic: show the preview to a person and confirm only with their yes. `cavelon harness default` does the same for an active solution. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution (harness): its name, slug or id; default: env file, then cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml: its tenant, solution and runtime bindings. | yes |
| `--make-default` | Also make it the tenant's default route: previews the change; with --confirm, makes it. | yes |
| `--confirm [<token>]` | With --make-default: the person's yes to change the default route; otherwise, to activate when reach or the activation's route effect is true or unknown. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon activate
cavelon activate --confirm
cavelon activate --make-default
cavelon activate --make-default --confirm
cavelon activate --make-default --confirm <token>
```

### cavelon publish

Review and publish a solution's draft through its readiness gate.

**changing** · MCP tool: `solution_publish`

```text
cavelon publish [options]
```

Previews first. Publishing and rollback change live traffic; discarding removes unpublished work. Each needs a person's fresh confirmation, including in YOLO mode. No force option is offered. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | Solution name, slug or id; default: selected environment or cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml's tenant and solution. | yes |
| `--confirm [<token>]` | After review, ask the person to confirm exactly this change. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

### cavelon explain

Look a code up in the instance's error catalog: what it means and how to fix it.

**read-only** · MCP tool: `explain`

```text
cavelon explain <code>
```

Rule codes come from the package and graph checks, API error codes from failed requests; cavelon's own codes (validate's findings, and errors the CLI raises itself, such as operation_not_found or uncommitted_changes) are known too. Uses the cached catalog first. Where the instance's fix names an API route, the command that does the same is added. An unknown code gets the closest known ones (a typo away, the same start). Also explains the test-case statuses that are neither pass nor fail: calibration_required, pending_review, not_run, not_evaluated, skip; and the values of a retrieval span's knowledge_outcome (usable_evidence, content_gap, unusable_hits, retrieval_fault, deliberately_unanswerable, no_usable_evidence), from the instance's catalog (area knowledge_outcome) where it lists them.

| Argument | Description |
|---|---|
| `code` | The code, e.g. from `cavelon validate` or an error's code, or a test-case status. Required. |

## Tenants and solutions

Create and list tenants and solutions (harnesses).

### cavelon tenant create

Create a tenant (personal access token in Platform mode with tenants.manage); previews first, --confirm creates it.

**changing** · MCP tool: `tenant_create`

```text
cavelon tenant create <slug> [options]
```

A tenant API key never can. Before sending, the token is checked: one that may not enter Platform mode, or enters it without tenants.manage, is refused with exit 7 and nothing is sent. Without --confirm nothing is created: the preview names the tenant, its plan and the instance it would be created on. A tenant is a platform change, so show the preview to a person and confirm only with their yes. With --use, the new tenant is chosen only once the instance confirms the token acts in it. Inviting people and assigning roles stay in the Admin. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | Lower-case letters, digits and dashes. Required. |

| Option | Description | MCP |
|---|---|---|
| `--name <name>` | Display name (default: the slug). | yes |
| `--plan <plan>` | Licence plan, when the instance knows several. | yes |
| `--use` | Switch to the new tenant afterwards (`cavelon use`), once the token is known to act in it. | yes |
| `--idempotency-key <key>` | Send an Idempotency-Key, so a retry does not create a second one. | yes |
| `--confirm [<token>]` | Create the tenant (after a person saw the preview). In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon tenant create newco --name NewCo
cavelon tenant create newco --name NewCo --confirm
```

### cavelon tenant list

List the tenants this token can see, with name, slug and id.

**read-only** · MCP tool: `tenant_list`

```text
cavelon tenant list [options]
```

A personal access token in Platform mode sees every tenant; any other sees the tenants it reaches. An operator's token that reaches every tenant lists the person's own and finds any other with --search.

| Option | Description | MCP |
|---|---|---|
| `--search <text>` | Only tenants whose name or slug contains the text. | yes |
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

### cavelon harness list

List the solutions (harnesses) visible to this credential, marking the default route when shown.

**read-only** · MCP tool: `harness_list`

```text
cavelon harness list [options]
```

DEFAULT marks the tenant's default route: the solution that answers where a conversation names none (the tenant's chat and widget). An instance that does not say which one it is leaves the column out; `is_default` in --json is null then. The step harnesses a KB order profile manages are not listed on a recent instance: they change only through their profile (`cavelon kb-order profile <slug>` shows each step's harness id).

| Option | Description | MCP |
|---|---|---|
| `--readiness` | Include whether each one is ready to activate (slower). | yes |
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

### cavelon harness new

Create an empty draft solution (harness).

**changing** · MCP tool: `harness_new`

```text
cavelon harness new <slug> [options]
```

| Argument | Description |
|---|---|
| `slug` | The new solution's slug. Required. |

| Option | Description | MCP |
|---|---|---|
| `--name <name>` | Display name (default: the slug). | yes |
| `--description <text>` | What the solution is for. | yes |
| `--idempotency-key <key>` | Send an Idempotency-Key, so a retry does not create a second one. | yes |

### cavelon harness clone

Copy a solution into a new draft solution.

**changing** · MCP tool: `harness_clone`

```text
cavelon harness clone <source> [options]
```

| Argument | Description |
|---|---|
| `source` | Name, slug or id of the solution to copy. Required. |

| Option | Description | MCP |
|---|---|---|
| `--slug <slug>` | The copy's slug. | yes |
| `--name <name>` | The copy's display name. | yes |
| `--description <text>` | The copy's description. | yes |
| `--suffix <suffix>` | Appended to the slugs of copied elements. | yes |
| `--no-tests` | Do not copy the test suites. | yes |
| `--no-triggers` | Do not copy the triggers. | yes |
| `--idempotency-key <key>` | Send an Idempotency-Key, so a retry does not create a second one. | yes |

### cavelon harness default

Make a solution the tenant's default route; previews first, --confirm changes it.

**changing** · MCP tool: `harness_default`

```text
cavelon harness default [solution] [options]
```

The default route is the solution that answers where a conversation names none: the tenant's chat and widget. A new tenant's default is an empty `default` solution, so a solution built beside it answers nobody there until it becomes the default. Without --confirm nothing changes: the preview names the current default and the one that would replace it. This changes live traffic, so show the preview to a person and confirm only with their yes. `is_default` in harnesses.yaml is not applied by `apply`; this is the way to set it. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `solution` | Name, slug or id of the solution; default: cavelon.yaml's harness. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Change the default route (after a person saw the preview). In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon harness default support
cavelon harness default support --confirm
```

### cavelon harness publication

Read published version, pending draft, readiness, waiting runs and rollback snapshots.

**read-only** · MCP tool: `harness_publication`

```text
cavelon harness publication [solution] [options]
```

| Argument | Description |
|---|---|
| `solution` | Solution name, slug or id; default: environment or cavelon.yaml. |

| Option | Description | MCP |
|---|---|---|
| `--env <name>` | Use env/&lt;name&gt;.yaml's tenant and solution. | yes |

### cavelon harness discard-draft

Review and discard a solution's unpublished draft.

**changing (destructive)** · MCP tool: `harness_discard_draft`

```text
cavelon harness discard-draft [options]
```

Previews first. Publishing and rollback change live traffic; discarding removes unpublished work. Each needs a person's fresh confirmation, including in YOLO mode. No force option is offered. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | Solution name, slug or id; default: selected environment or cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml's tenant and solution. | yes |
| `--confirm [<token>]` | After review, ask the person to confirm exactly this change. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

### cavelon harness rollback

Review and restore a pinned published version as a new publication.

**changing** · MCP tool: `harness_rollback`

```text
cavelon harness rollback [options]
```

Previews first. Publishing and rollback change live traffic; discarding removes unpublished work. Each needs a person's fresh confirmation, including in YOLO mode. No force option is offered. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | Solution name, slug or id; default: selected environment or cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml's tenant and solution. | yes |
| `--confirm [<token>]` | After review, ask the person to confirm exactly this change. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |
| `--snapshot <id>` | Pinned published snapshot id; default: the previous published version. | yes |

## Knowledge, tests and traces

Seed knowledge bases, run test suites, wait for the work and read what happened.

### cavelon kb upload

Upload a folder's documents into a knowledge base; returns operation ids.

**changing** · MCP tool: `kb_upload`

```text
cavelon kb upload <dir> [options]
```

Hidden files are skipped. Ingestion runs on the instance; `cavelon wait` follows it. Files are checked against the instance's published upload limits first. A .zip goes only to a tenant that expands archives, and only within its caps on file count, unpacked size and compression ratio. The dry run lists same-named documents. Name-based replacement depends on document origin. Where the list cannot establish eligibility, it reports a possible match. --keep-both keeps both. With --replace, the instance's own replacement retires the old document when the upload is accepted. If the kit must deactivate it separately, the upload response must confirm the new file. --wait delays that step until successful processing. Separate deactivation needs the exact preview token with --confirm, even in your own terminal. If files or the wait policy change, get a fresh preview. --dry-run also names each file identical to an active document, which the upload would not create again, where the instance publishes its documents' file hashes.

| Argument | Description |
|---|---|
| `dir` | Folder (or single file) to upload. Required. |

| Option | Description | MCP |
|---|---|---|
| `--kb <kb>` | Knowledge base name or id (required). | yes |
| `-r, --recursive` | Include subfolders. | yes |
| `--ext <ext>` | Only these file extensions (pdf, md, …). Repeatable. | yes |
| `--replace` | Replace active documents with the same file name. | yes |
| `--keep-both` | Keep active documents with the same file name next to the new ones. | yes |
| `--confirm [<token>]` | With --replace, deactivate the old documents the instance does not replace itself; without confirmation nothing is sent. When confirmation is needed, pass its preview token with `--confirm <token>`, including in your own terminal. | yes |
| `--dry-run` | List what would be uploaded, replaced and found identical; upload nothing. | yes |
| `--wait` | Wait for the work to finish (see `cavelon wait`). | CLI only |
| `--timeout <duration>` | Stop waiting after this long (90s, 5m; default 90s). The work goes on; run wait again to resume. | yes |

Examples:

```bash
cavelon kb upload ./docs --kb FAQ
cavelon kb upload ./docs/bergbahn-faq.md --kb FAQ --replace --dry-run
cavelon kb upload ./manuals --kb FAQ -r --ext pdf --wait --timeout 5m
```

### cavelon kb documents

List documents and their status, including those held for privacy review.

**read-only** · MCP tool: `kb_documents`

```text
cavelon kb documents [options]
```

| Option | Description | MCP |
|---|---|---|
| `--kb <name-or-id>` | The knowledge base's name or id. | yes |
| `--limit <n>` | Show at most n documents (default 50, at most 200). | yes |

Examples:

```bash
cavelon kb documents --kb Records --json
```

### cavelon kb files

List a document's conversion file ids, access flags and privacy summary.

**read-only** · MCP tool: `kb_files`

```text
cavelon kb files <document> [options]
```

The list contains metadata only. Restricted reports and privacy vaults remain dashboard-only; a held document cannot be read or downloaded.

| Argument | Description |
|---|---|
| `document` | Document id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--kb <name-or-id>` | The knowledge base's name or id. | yes |

Examples:

```bash
cavelon kb files <document-id> --kb Records --json
```

### cavelon kb download

Save the original response bytes of a document or readable conversion file to a new local file.

**changing** · MCP tool: `kb_download`

```text
cavelon kb download <document> [options]
```

Without --file, the instance serves the redacted PDF where privacy_document is on. --file takes an id from kb files, never a filename or URL. Both modes save the response bytes unchanged. Reports and vaults require a dashboard person. Output from an agent stays inside the solution folder.

| Argument | Description |
|---|---|
| `document` | Document id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--kb <name-or-id>` | The knowledge base's name or id. | yes |
| `--file <file-id>` | Id of an agent-readable conversion file from kb files. | yes |
| `--output <path>` | New local file to write; required. | yes |

Examples:

```bash
cavelon kb download <document-id> --kb Records --output record.pdf
cavelon kb download <document-id> --kb Records --file <file-id> --output tables.xlsx
```

### cavelon test run

Start test-suite runs; returns operation ids.

**changing** · MCP tool: `test_run`

```text
cavelon test run [options]
```

Without --suite, runs every suite of the solution (--harness, or cavelon.yaml's harness), except suites that never vote in readiness, such as a campaign's question checks: they are listed as skipped, and --suite runs one. --profile runs one of each suite's run profiles, by its key, in place of the whole suite: without --suite, every suite that has it, the others listed as skipped. Where a suite's gate names a profile, only a run of that profile counts for publishing. --tags runs the cases carrying one of the tags. An instance older than run profiles refuses both before anything is sent. An unavailable request schema also refuses both; whole-suite runs keep their fallback. --experience off runs the cases without what the solution's agents learned from earlier runs (Experience); --experience waiting hands them the insights that wait for review too. Such a run is a measurement: it votes for no release gate or readiness and is no baseline. --experience on (the default) sends nothing. An instance older than Experience refuses off and waiting before anything is sent. A waited run's result says what the agents held and what the run's stages were handed. With --wait, exits 1 when a case failed or a run measured nothing comparable (cases not run, technical errors), 5 when answers wait for a manual verdict or a value a case needs. A profile that repeats its cases as separate runs starts a batch: --wait judges each finished pass. A known failure exits 1 even if the timeout leaves a later pass running. Resume with the batch operation id. A corrected verdict replaces an earlier failure for that pass. Failure counts take priority over rounded pass rates. A rate below 1 alone means failure with no exact count. Missing verdicts and contradictory evidence of success give an unknown verdict (exit 1). After a positive timeout, allow up to 5 s extra for one final check across all open IDs. If the wait expires reading a succeeded operation's verdict, unknown_results records exit 6 and start_status shows the earlier state. Optional case and Experience reads use only time left after verdict checks. --as-chat-user chooses a Chat User reader for these runs only, for knowledge and identity-bound database queries; it never edits a saved suite. Without the option, uses each suite's saved reader. Choose an id with `cavelon api list_chat_users -p tenant_id=<tenant_id>`; check email_verified for email-bound queries. Where the instance publishes the matching needs_a_person_when restriction, an API key cannot choose this reader (exit 5, nothing sent): a person chooses it in the Admin or with their personal access token. A key with access to the run operation can use a suite whose reader a person saved. Older instances that omit the restriction leave the decision to the server. Chat and dialogue suites use the internal runner. Test signed corpus selection through the host application's end-user sign-in.

| Option | Description | MCP |
|---|---|---|
| `--suite <suite>` | Suite name or id. Repeatable. | yes |
| `--harness <harness>` | The solution to run against: its name, slug or id. | yes |
| `--as-chat-user <id>` | Read knowledge and identity-bound queries as this tenant's Chat User; needs knowledge_bases.view and end_users.read. | yes |
| `--profile <profile>` | Run this run profile of each suite (its key), in place of the whole suite. | yes |
| `--tags <tag>` | Run only the cases carrying one of these tags. Repeatable. | yes |
| `--experience <mode>` | on (default), off (without what the agents learned) or waiting (with the insights that wait for review too); off and waiting measure, no gate vote. | yes |
| `--wait` | Wait for the work to finish (see `cavelon wait`). | CLI only |
| `--timeout <duration>` | Stop waiting after this long (90s, 5m; default 90s). The work goes on; run wait again to resume. | yes |
| `--idempotency-key <key>` | Send an Idempotency-Key with each start. | yes |

Examples:

```bash
cavelon test run --suite smoke --wait --timeout 10m
cavelon test run --harness support --json
cavelon test run --profile s0 --wait
cavelon test run --profile s2 --experience off --wait
```

### cavelon test compare

Compare two runs of the same suite, earlier run first.

**read-only** · MCP tool: `test_compare`

```text
cavelon test compare <run> <other-run> [options]
```

Check provisional first, then the kit's comparable. Only two completed runs with evaluated results can be comparable. server_comparable is the instance's raw comparable field. Missing results can leave counts and changes unknown. A regression reference can be a named run or part of an approved baseline. Missing evidence stays unknown. Wait for both runs to finish before interpreting a provisional comparison. Score changes can occur without a status change. Unchanged failures are listed as still_failing. Answers and prompts are omitted. No release verdict. Exit 0 means the read succeeded.

| Argument | Description |
|---|---|
| `run` | Test run UUID. Required. |
| `other-run` | Later test run UUID. Required. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Changes per page (1–100, default 20). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon test compare <run> <other-run> --json
```

### cavelon test report

Read a run's acceptance report or save the instance's original file.

**changing** · MCP tool: `test_report`

```text
cavelon test report <run> [options]
```

Returns a bounded JSON or text summary. Use --output for the full report with the content your access allows. The report cannot verify the reference run's status. Use test compare with the reference first to check both runs. Run evaluation, comparison with the reference and the gate are separate. A run can meet the gate without a release vote. No release verdict. Exit 0 means the read succeeded.

| Argument | Description |
|---|---|
| `run` | Test run UUID. Required. |

| Option | Description | MCP |
|---|---|---|
| `--format <format>` | json (default), html, pdf or csv where offered. Non-JSON formats require --output. | yes |
| `--output <file>` | New file inside the solution with the matching extension. Existing files are refused. | yes |

Examples:

```bash
cavelon test report <run> --json
cavelon test report <run> --format pdf --output acceptance.pdf
```

### cavelon wait

Wait until operations finish, need a person, or the timeout passes.

**read-only** · MCP tool: `operation_status`

```text
cavelon wait <operation...> [options]
```

Exit 0 when all succeeded, 1 when one failed or was cancelled, 5 when one needs a person, 6 when work or checks remain pending. A positive timeout limits polling for all IDs together. Then one final round checks open IDs, up to five at once, with up to 5 s extra shared across all IDs. Optional details use time left after all verdict checks. --timeout 0 reads each state once. A test run with failed cases counts as failed. Case details appear when available. A failed pass exits 1 even while the batch is running. The resume command includes pending and unchecked IDs. An unreadable linked test verdict appears in unknown_results and exits with the read error code. Missing verdicts and contradictory evidence of success also appear there and exit 1. The latest valid verdict for each pass counts. A rounded pass rate cannot erase a known failure. waited_ms includes the final round. A second `wait` resumes. As the MCP tool operation_status it returns the state at once unless given a timeout, and waits at most 50 s plus the final round.

| Argument | Description |
|---|---|
| `operation` | Operation ids (op_…). Required. One or more. |

| Option | Description | MCP |
|---|---|---|
| `--timeout <duration>` | Stop waiting after this long (90s, 5m; default 90s). The work goes on; run wait again to resume. MCP checks once by default and caps the timeout at 50s. Allow up to 5s extra for the final check. | yes |

Examples:

```bash
cavelon wait op_test_run_0f…
cavelon wait op_a op_b --timeout 5m --json
```

### cavelon watch

Stream an operation's changes until it ends (server-sent events).

**read-only** · MCP tool: none (run it in a terminal)

```text
cavelon watch <operation> [options]
```

Prints one line per change (one JSON object per line with --json). A needs_action state is shown and the stream goes on. An unreadable test verdict ends the stream with an unknown result and the read error code. A succeeded batch missing a planned verdict ends with an unknown result and exits 1.

| Argument | Description |
|---|---|
| `operation` | Operation id (op_…). Required. |

| Option | Description |
|---|---|
| `--timeout <duration>` | Stop watching after this long (default 10m). |

### cavelon trace

Summarise the traces of a run, with a command for each span's detail.

**changing** · MCP tool: `trace`

```text
cavelon trace <run> [options]
```

&lt;run&gt; is a trigger run id, a test run id, a conversation id or an operation id (op_…). A test run batch operation lists its passes with a trace command for each. Without --kind, checks the possible ID types. A forbidden type probe does not prevent finding an accessible trace or test result. Retrieval spans show ranked and shown reading pointer counts and incomplete status when recorded. A visible reading pointer in a tool preview leads to the original. Check read_document before citing it. Without --trace: one line per trace (or per test result). With --trace: its spans. With --span: one span in full. With --kind conversation --trace &lt;id&gt; --export &lt;file&gt;: save the instance's original JSON export and integrity manifest inside the solution. Needs conversations.view and conversations.export. Signatures remain unverified locally.

| Argument | Description |
|---|---|
| `run` | Run, conversation or operation id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--kind <kind>` | trigger, test or conversation (default: found out). | yes |
| `--trace <trace_id>` | Show this trace's spans. | yes |
| `--span <span_id>` | Show one span's input, output and error (needs --trace). | yes |
| `--full` | Do not shorten span input and output. | yes |
| `--export <file>` | Save the original trace export to a new file inside the solution (needs --kind conversation and --trace; excludes --span and --full). | yes |
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon trace op_test_run_…
cavelon trace <run> --trace <trace_id>
cavelon trace <run> --trace <trace_id> --span <span_id>
```

## Database connections and queries

Read the instance's database offer, manage public connection settings and preview saved-query changes. Test package SQL before apply with --draft. Credentials and person-only connection changes stay in the Admin.

### cavelon db instance

Database dialects, firewall addresses, write-query support and the tenant's caps and counts where published.

**read-only** · MCP tool: `db_instance`

```text
cavelon db instance
```

Read it before a database connection is set up: a connection of a dialect the instance does not run can be saved, but its test and queries answer unavailable, and the customer's database must let the instance's egress addresses in. An instance older than this route says only its dialects, in its capabilities. Published limits show current connection/query counts, effective caps, their source and the platform default; missing counts stay missing.

Examples:

```bash
cavelon db instance
cavelon db instance --json
```

### cavelon db connections

The tenant's database connections: dialect, target, TLS mode, CA certificates, last test and query count; never a password.

**read-only** · MCP tool: `db_connections`

```text
cavelon db connections [options]
```

A token holding database_connectors.manage creates and changes connections; a person sets the password in the Admin. allows_writes, when published, is read-only here: enabling writes remains a dashboard action. A package names a connection by name and dialect, so the same name serves in every tenant and environment. A query tool is ready for agents only while its connection is enabled and its last test passed; the tenant Owner runs the test with `cavelon db test <connection>`. It warns of a CA certificate that has expired or expires within 30 days.

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n connections (default 50). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon db connections
cavelon db connections --json
```

### cavelon db connections create

Create a connection without a password (database_connectors.manage); print the Admin password step.

**changing** · MCP tool: `db_connection_create`

```text
cavelon db connections create <name> [options]
```

The tenant Owner (legacy Admin), or a superadmin in Tenant mode, creates it with a personal access token. Fields and defaults come from this instance's OpenAPI. No password argument, environment value, stdin or file is read. A person sets the password in Settings › Security & access › Databases before testing. Connections stay outside packages.

| Argument | Description |
|---|---|
| `name` | Connection name, the same in every environment that uses the package. Required. |

| Option | Description | MCP |
|---|---|---|
| `--dialect <dialect>` | Database type, checked against this instance's published create/update schema. | yes |
| `--host <host>` | One DNS name or IP address, without port, path or user. | yes |
| `--port <port>` | Database port; required on create (the instance validates its bounds). | yes |
| `--database-name <name>` | Database name on this server. | yes |
| `--username <name>` | Database login name; its password is set only in the Admin. | yes |
| `--tls-mode <mode>` | TLS mode, checked against the published schema; omitted on create uses the instance's default. | yes |
| `--statement-timeout-ms <ms>` | Statement timeout in milliseconds, within the instance's bounds. | yes |
| `--enabled <true|false>` | Enable or disable the connection (true or false); omitted leaves the instance's default or current value. | yes |
| `--follows-redirects <true|false>` | Follow checked listener redirects (Oracle or SQL Server); cannot combine with an SSH tunnel. | yes |
| `--auth-method <method>` | Sign-in method from the published schema (password or kerberos); credentials stay in the Admin. | yes |
| `--kerberos-realm <realm>` | Kerberos realm, for example CORP.EXAMPLE.COM. | yes |
| `--kerberos-principal <principal>` | Kerberos account name without the realm. | yes |
| `--kerberos-kdc <host>` | KDC host on port 88; repeat for multiple KDCs. Use --kerberos-kdcs for explicit ports. Repeatable. | yes |
| `--kerberos-kdcs <json>` | Public KDC JSON array, for example [{"host":"kdc.example.com","port":88}]; null clears it. | yes |
| `--ssh-host <host>` | SSH bastion host. Also give --ssh-username and --ssh-host-key-fingerprint. | yes |
| `--ssh-port <port>` | Bastion port (default 22); the instance checks private target permissions. | yes |
| `--ssh-username <username>` | SSH forwarding account; a person enters its private key in the Admin. | yes |
| `--ssh-host-key-fingerprint <SHA256:...>` | Required SHA256 bastion host-key fingerprint; no trust on first use. | yes |
| `--remove-ssh-tunnel` | Remove the SSH tunnel; a credential-bearing connection may require the Admin. | yes |

Examples:

```bash
cavelon db connections create shop-db --dialect postgresql --host db.example.com --port 5432 --database-name shop --username cavelon_reader
```

### cavelon db connections update

Change only given public connection fields (database_connectors.manage); never a password or allows_writes.

**changing** · MCP tool: `db_connection_update`

```text
cavelon db connections update <connection> [options]
```

A person must move a password-bearing connection to another host, port or dialect in the Admin with its password. The instance refuses that change from the kit; an uncredentialed connection moves freely. Test again after changing it. Enabling writes and acknowledging write privileges remain dashboard actions and never enter a package.

| Argument | Description |
|---|---|
| `connection` | Connection name or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--name <name>` | New connection name. | yes |
| `--dialect <dialect>` | Database type, checked against this instance's published create/update schema. | yes |
| `--host <host>` | One DNS name or IP address, without port, path or user. | yes |
| `--port <port>` | Database port; required on create (the instance validates its bounds). | yes |
| `--database-name <name>` | Database name on this server. | yes |
| `--username <name>` | Database login name; its password is set only in the Admin. | yes |
| `--tls-mode <mode>` | TLS mode, checked against the published schema; omitted on create uses the instance's default. | yes |
| `--statement-timeout-ms <ms>` | Statement timeout in milliseconds, within the instance's bounds. | yes |
| `--enabled <true|false>` | Enable or disable the connection (true or false); omitted leaves the instance's default or current value. | yes |
| `--follows-redirects <true|false>` | Follow checked listener redirects (Oracle or SQL Server); cannot combine with an SSH tunnel. | yes |
| `--auth-method <method>` | Sign-in method from the published schema (password or kerberos); credentials stay in the Admin. | yes |
| `--kerberos-realm <realm>` | Kerberos realm, for example CORP.EXAMPLE.COM. | yes |
| `--kerberos-principal <principal>` | Kerberos account name without the realm. | yes |
| `--kerberos-kdc <host>` | KDC host on port 88; repeat for multiple KDCs. Use --kerberos-kdcs for explicit ports. Repeatable. | yes |
| `--kerberos-kdcs <json>` | Public KDC JSON array, for example [{"host":"kdc.example.com","port":88}]; null clears it. | yes |
| `--ssh-host <host>` | SSH bastion host. Also give --ssh-username and --ssh-host-key-fingerprint. | yes |
| `--ssh-port <port>` | Bastion port (default 22); the instance checks private target permissions. | yes |
| `--ssh-username <username>` | SSH forwarding account; a person enters its private key in the Admin. | yes |
| `--ssh-host-key-fingerprint <SHA256:...>` | Required SHA256 bastion host-key fingerprint; no trust on first use. | yes |
| `--remove-ssh-tunnel` | Remove the SSH tunnel; a credential-bearing connection may require the Admin. | yes |

Examples:

```bash
cavelon db connections update shop-db --statement-timeout-ms 3000
cavelon db connections update shop-db --enabled false
```

### cavelon db connections delete

Delete an unused connection (database_connectors.manage); previews first, --confirm deletes it.

**changing (destructive)** · MCP tool: `db_connection_delete`

```text
cavelon db connections delete <connection> [options]
```

Without --confirm nothing is deleted. The instance refuses deletion while queries still use the connection.

| Argument | Description |
|---|---|
| `connection` | Connection name or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Delete the previewed connection. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon db connections delete unused-db
cavelon db connections delete unused-db --confirm
```

### cavelon db connections ca

Show the person-only Admin CA step where published; older instances may accept a public certificate upload.

**changing** · MCP tool: `db_connection_ca`

```text
cavelon db connections ca <connection> <file>
```

A current instance keeps every CA change for a person in the Admin; the kit refuses before reading the file. On an older instance without that published restriction, the file must contain only valid PEM CERTIFICATE blocks. It is bounded by the instance's published CA limit. The output keeps certificate metadata and fingerprints, never the PEM. Test the connection again after uploading it.

| Argument | Description |
|---|---|
| `connection` | Connection name or id. Required. |
| `file` | Public PEM certificate file, never a private key. Required. |

Examples:

```bash
cavelon db connections ca shop-db ./public-ca.pem
```

### cavelon db login-script

Print the instance's published read-only login SQL for a dialect or saved connection; no database is contacted.

**read-only** · MCP tool: `db_login_script`

```text
cavelon db login-script [dialect] [options]
```

Needs database_connectors.view. The DBA replaces the script's password placeholder locally, outside the kit. Only variants this instance publishes are offered; this build publishes read_only. Omitted inputs use its defaults. For SQL Server, connection_limit_enforced is false; --schema scopes SELECT instead of granting db_datareader. For Oracle, --schema names the one schema READ covers (omitted: the placeholder YOUR_SCHEMA); a profile sets the limit.

| Argument | Description |
|---|---|
| `dialect` | Database dialect; omit only with --connection. |

| Option | Description | MCP |
|---|---|---|
| `--dialect <dialect>` | Database dialect, as the dialect argument; give one of the two. | CLI only |
| `--connection <connection>` | Use dialect, database, user and TLS from this saved connection (name or id). | yes |
| `--database-name <name>` | Database the login may read (without --connection). | yes |
| `--username <name>` | Database login name (without --connection). | yes |
| `--schema <name>` | Schema the read grants cover. | yes |
| `--egress-ip <ip>` | Outbound IP address; omitted uses the instance's configured addresses. Repeatable. | yes |
| `--connection-limit <n>` | Connections to allow; omitted uses the instance's pool size times four. | yes |
| `--require-tls <true|false>` | MySQL REQUIRE SSL (true or false, without --connection). | yes |

Examples:

```bash
cavelon db login-script postgresql --database-name shop --username cavelon_reader
cavelon db login-script --dialect oracle --database-name SHOPPDB --username cavelon_ro --schema SHOP
cavelon db login-script --connection shop-db --schema public
```

### cavelon db schema

Explore readable schemas or one schema's tables and columns (database_connectors.manage); read-only.

**read-only** · MCP tool: `db_schema`

```text
cavelon db schema <connection> [schema] [options]
```

Reads only the database catalog, under the connection's timeout and read-only boundary. The instance records counts in its audit log. It caps schemas/tables at 500 and columns at 2,000; truncated flags say what was cut. Only the tenant Owner (legacy Admin) or a superadmin in Tenant mode may explore, using a session or personal access token.

| Argument | Description |
|---|---|
| `connection` | Connection name or id. Required. |
| `schema` | Schema to inspect; omitted lists schemas. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n schemas or tables (default 50, maximum 500). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon db schema shop-db
cavelon db schema shop-db public --json
```

### cavelon db queries

The tenant's saved database queries by tool slug; with a query, its SQL, parameters and limits.

**read-only** · MCP tool: `db_queries`

```text
cavelon db queries [query] [options]
```

Each saved query is one agent tool (tool_type database_query). The tenant Owner or a superadmin in Tenant mode writes it with database_connectors.manage: in the Admin or through apply with a personal access token and the person's approval. `cavelon pull` writes its definition into the package's tools. A parameter filled by end_user.* comes from the signed-in visitor, never from the model. Where published, kind is read or write; write settings are max_affected_rows, requires_confirmation and max_calls. Without a query: one line per query. With one (its tool's slug or the query's id): the whole query.

| Argument | Description |
|---|---|
| `query` | A query's tool slug or id: show it in full. |

| Option | Description | MCP |
|---|---|---|
| `--connection <connection>` | Only the queries of this connection (name or id). | yes |
| `--limit <n>` | Return at most n queries (default 50). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon db queries
cavelon db queries --connection shop-db
cavelon db queries order_status --json
```

### cavelon db queries delete

Delete a saved database query; preview first, then the person confirms.

**changing (destructive)** · MCP tool: `db_query_delete`

```text
cavelon db queries delete <query> [options]
```

Needs database_connectors.manage. Each preview is bound to this query's version and the exact change. Rechecks the query after approval; a changed query needs a fresh preview. Deleting also removes its agent and skill assignments; the result lists what the instance removed. Run cavelon pull afterwards so the package follows the saved query. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `query` | Saved query's slug or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Send the exact previewed change after the person's approval. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon db queries delete order_status
```

### cavelon db queries enable

Enable a saved database query; preview first, then the person confirms.

**changing** · MCP tool: `db_query_enable`

```text
cavelon db queries enable <query> [options]
```

Needs database_connectors.manage. Each preview is bound to this query's version and the exact change. Rechecks the query after approval; a changed query needs a fresh preview. Deleting also removes its agent and skill assignments; the result lists what the instance removed. Run cavelon pull afterwards so the package follows the saved query. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `query` | Saved query's slug or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Send the exact previewed change after the person's approval. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon db queries enable order_status
```

### cavelon db queries disable

Disable a saved database query; preview first, then the person confirms.

**changing** · MCP tool: `db_query_disable`

```text
cavelon db queries disable <query> [options]
```

Needs database_connectors.manage. Each preview is bound to this query's version and the exact change. Rechecks the query after approval; a changed query needs a fresh preview. Deleting also removes its agent and skill assignments; the result lists what the instance removed. Run cavelon pull afterwards so the package follows the saved query. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `query` | Saved query's slug or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Send the exact previewed change after the person's approval. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon db queries disable order_status
```

### cavelon db queries rename

Rename a saved database query; preview first, then the person confirms.

**changing** · MCP tool: `db_query_rename`

```text
cavelon db queries rename <query> <new-slug> [options]
```

Needs database_connectors.manage. Each preview is bound to this query's version and the exact change. Rechecks the query after approval; a changed query needs a fresh preview. Deleting also removes its agent and skill assignments; the result lists what the instance removed. Run cavelon pull afterwards so the package follows the saved query. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `query` | Saved query's slug or id. Required. |
| `new-slug` | New tool slug, checked against the instance's schema. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Send the exact previewed change after the person's approval. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon db queries rename order_status order_lookup
```

### cavelon db runs

A saved query's runs: outcome, counts and published write evidence (kind, affected_rows, committed, dry_run); never values or rows.

**read-only** · MCP tool: `db_runs`

```text
cavelon db runs <query> [options]
```

Every run leaves this evidence, an agent's call and a test run alike; the instance keeps no parameter value, row or SQL. `cavelon explain <code>` says what an error code means and how to fix it.

| Argument | Description |
|---|---|
| `query` | The query's tool slug or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n runs (default 20, at most 200). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon db runs order_status
cavelon db runs order_status --limit 50 --json
```

### cavelon db test

Test a database connection step by step (DNS, policy, TCP, TLS, login, SELECT 1, version, write privileges); exit 3 when a step fails.

**changing** · MCP tool: `db_test`

```text
cavelon db test <connection>
```

Needs the tenant Owner's permission (database_connectors.test). The result becomes the connection's last test: a query tool is ready for agents only while it passed, and a package's query needs a tested connection of its name to import. A failed step names its code; `cavelon explain <code>` says how to fix it. A finding under write_privileges means the database user can write: ask the database administrator for a read-only user. On SQL Server, which has no read-only transaction, the connection's queries then do not run (write_privileges_unacknowledged) until its login may only read or a superadmin acknowledges the write privileges in the Admin; a stored-procedure query (EXEC) runs only on a login the test found without write privileges, acknowledged or not. A passing test on SQL Server also reads again the procedure each stored-procedure query calls, and lists those that no longer pass the instance's check (procedure_findings); they stay as they are, and their next save or enable is refused until the procedure only reads again.

| Argument | Description |
|---|---|
| `connection` | The connection's name or id. Required. |

Examples:

```bash
cavelon db test shop-db
cavelon db test shop-db --json
```

### cavelon db test-run

Test a saved query, or validate and test unsaved package SQL with --draft; show model output and rows.

**changing** · MCP tool: `db_test_run`

```text
cavelon db test-run <query> [options]
```

With --draft, reads the tool slug from package/, validates first and tests without saving or applying. Needs database_connectors.manage with the Owner's personal access token or the Admin; an API key cannot run a draft. Needs the tenant Owner's permission (database_connectors.test); it reads the customer's own data. Give each parameter with --value name=value, those the platform fills from the signed-in visitor (end_user.*) too: that is how an identity-scoped query is checked for one customer. A list parameter takes a JSON array (--value 'skus=["X-1","X-2"]'), one to max_items items of its type; the instance checks each item and names a refused one by position, never its value. The instance records the run (counts only; a list by its item count) and audits it with your name. Where the instance publishes the matching needs_a_person_when restriction, the kit refuses an API key on an end_user.* query before sending (exit 5): a person tests it in the Admin or with their personal access token. Ordinary queries can use an API key that has access to the test operation. On an older instance that omits the restriction, the server decides. The rows come back once and are never stored. A failed run names its code; `cavelon explain <code>` says more. A write query's test is a dry run that rolls back; it still needs the connection to allow writes. The result reports kind, dry_run, rolled_back, affected_rows and committed only where published; an omitted value stays unknown. Never retry an ambiguous write outcome. A read stored-procedure query (SQL Server) shows the procedure's first result set; the instance refuses its run (exit 4) while the connection's last test found write privileges or the procedure's definition writes or cannot be read, and a run whose procedure ended the connector's transaction comes back with a notice saying so and whether the query was switched off.

| Argument | Description |
|---|---|
| `query` | The query's tool slug or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--draft` | Validate package/ and test its unsaved query definition before apply (database_connectors.manage). | yes |
| `--value <name=value>` | One parameter's value, typed as the parameter's type; a list parameter's is a JSON array. Repeatable. | yes |
| `--rows <n>` | Show at most n rows in the text (default 20); --json carries what the instance returned. | yes |

Examples:

```bash
cavelon db test-run order_status --draft --value order_no=A-10023 --value email=ada@example.com
cavelon db test-run order_status --value order_no=A-10023 --value email=ada@example.com
cavelon db test-run stock --value sku=4711 --json
cavelon db test-run stock_of_skus --value 'skus=["X-1","X-2"]'
```

## Variables and secrets

Tenant values a package refers to as `{{var:…}}` and `{{secret:…}}`. A secret's value is set by a person, never by the agent.

### cavelon variables list

List the tenant's variables ({{var:…}}) with their values.

**read-only** · MCP tool: `variables_list`

```text
cavelon variables list [options]
```

Variables are plain text: anyone who may view the tenant's settings reads them. A credential belongs in a secret. A value longer than 200 characters is cut here; `cavelon variables get <name>` returns it whole.

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

Examples:

```bash
cavelon variables list
cavelon variables list --env prod --json
```

### cavelon variables get

Show one tenant variable with its whole value.

**read-only** · MCP tool: `variables_get`

```text
cavelon variables get <name> [options]
```

| Argument | Description |
|---|---|
| `name` | The variable's name, as {{var:&lt;name&gt;}} uses it. Required. |

| Option | Description | MCP |
|---|---|---|
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

### cavelon variables set

Create a tenant variable, or preview and confirm a replacement.

**changing** · MCP tool: `variables_set`

```text
cavelon variables set <name> [value] [options]
```

The value is plain text that anyone who may view the tenant's settings reads; never put a credential into a variable, use `cavelon secrets set` (a person runs it). --stdin reads the value from standard input instead of the argument. To set an empty value, pass an explicit quoted empty string as the value. Empty standard input is refused. A new variable is created at once. To replace another value, review the old and new values in the preview and use its confirmation command. A variable is tenant-wide: every solution that names it, active ones included, reads the new value. On instances that enforce write preconditions, a concurrent change can cause a conflict (exit 4). For an existing variable, the write needs a strong ETag to detect it. Run without --confirm to preview again after a conflict. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `name` | The variable's name, as {{var:&lt;name&gt;}} uses it. Required. |
| `value` | The value (plain text, not a credential). |

| Option | Description | MCP |
|---|---|---|
| `--stdin` | Read the value from standard input. | CLI only |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |
| `--confirm [<token>]` | Confirm the previewed replacement. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon variables set crm_base_url https://crm.example.com
cavelon variables set greeting --stdin < greeting.txt
cavelon variables set crm_base_url https://crm2.example.com --confirm
cavelon variables set crm_base_url https://crm2.example.com --confirm <token>
```

### cavelon variables delete

Delete a tenant variable (needs --confirm).

**changing (destructive)** · MCP tool: none (run it in a terminal)

```text
cavelon variables delete <name> [options]
```

Without --confirm, shows the variable and deletes nothing. A prompt or tool that names it gets no value afterwards.

| Argument | Description |
|---|---|
| `name` | The variable's name. Required. |

| Option | Description |
|---|---|
| `--confirm [<token>]` | Delete it; without this nothing is deleted. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. |

Examples:

```bash
cavelon variables delete old_url
cavelon variables delete old_url --confirm
```

### cavelon secrets list

List the tenant's secret names ({{secret:…}}) with whether each is set; never a value.

**read-only** · MCP tool: `secrets_list`

```text
cavelon secrets list [options]
```

Lists every secret that has a value or that an imported package declared, and in a solution folder the ones its package declares that the tenant does not know yet. A person sets a missing one with `cavelon secrets set <name>`, or in the Admin under Settings › Secrets where the instance lets no token set one; an agent never sets or reads a secret value.

| Option | Description | MCP |
|---|---|---|
| `--missing` | Only the secrets that are not set. | yes |
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

Examples:

```bash
cavelon secrets list
cavelon secrets list --missing --json
```

### cavelon secrets set

Set a secret's value (a person runs this, never the agent).

**changing** · MCP tool: none (run it in a terminal)

```text
cavelon secrets set <name> [options]
```

Asks for the value without echoing it, or reads it from standard input when that is piped (one trailing line break is dropped). The value is never an argument, never printed and never read back. A tenant API key cannot set a secret, nor can a role the instance does not allow to manage secrets (a Builder): its refusal then names who can, a tenant Owner. An instance that lets only a person signed in to the Admin set a secret (its /meta/principal lists the operation in needs_a_person) refuses every token; there it is refused before it reads a value, naming the Admin page. Run by a coding agent in its shell, it is refused before it reads a value (operation_for_a_person).

| Argument | Description |
|---|---|
| `name` | The secret's name, as {{secret:&lt;name&gt;}} uses it. Required. |

| Option | Description |
|---|---|
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. |

Examples:

```bash
cavelon secrets set crm_api_token
op read op://dev/crm/token | cavelon secrets set crm_api_token
```

### cavelon secrets delete

Delete a secret's value (needs --confirm; a person runs this).

**changing (destructive)** · MCP tool: none (run it in a terminal)

```text
cavelon secrets delete <name> [options]
```

Without --confirm, shows the secret's status and deletes nothing. A tool or prompt that names it fails until a person sets it again. A tenant API key cannot delete a secret, nor can any token on an instance that lets only a person signed in to the Admin do it (secret_needs_a_person). Run by a coding agent in its shell, it is refused, with or without --confirm (operation_for_a_person).

| Argument | Description |
|---|---|
| `name` | The secret's name. Required. |

| Option | Description |
|---|---|
| `--confirm [<token>]` | Delete it; without this nothing is deleted. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. |

Examples:

```bash
cavelon secrets delete old_token
cavelon secrets delete old_token --confirm
cavelon secrets delete old_token --confirm <token>
```

## Limits and capacity

Read the instance's limits and change those you may change. See [Limits](limits.md).

### cavelon limits

Show the instance's limits for this tenant, who can change each, and the tenant's quotas with their use.

**read-only** · MCP tool: `limits`

```text
cavelon limits [options]
```

Read them before planning a solution: upload sizes and file types, run and tool limits, timeouts, rate limits, licence caps. Grouped by source (tenant, platform, licence); each names who changes it (a tenant admin or the operator) and the setting. A run cap also names its origin when the instance says: a platform setting (the Admin), the environment or the default. A limit that binds only while another is on says so (the archive caps apply while archive uploads are on). Branch concurrency: the width per node, the ceiling per process, and whether branches run concurrently (and which switch is off). The tenant quotas include the monthly Processing Step cap with this billing month's use, where the instance publishes it. Database connection/query limits include current counts from the connector where published, including counts above a lowered cap. Masterloop instance caps and defaults appear separately. Use schema Limits for package bounds. The instance may still enforce limits it does not publish here.

| Option | Description | MCP |
|---|---|---|
| `--key <key>` | Only these limits (e.g. kb_upload_max_file_size_mb). Repeatable. | yes |
| `--source <source>` | Only limits from this source: tenant, platform or licence. | yes |

Examples:

```bash
cavelon limits
cavelon limits --key kb_upload_max_file_size_mb --json
cavelon limits --source tenant
```

### cavelon limits set

Change a limit through the operation the instance names: a tenant's, or an operator's in Platform mode (needs --confirm).

**changing (destructive)** · MCP tool: `limits_set`

```text
cavelon limits set <key> <value> [options]
```

Reads the limit's published change (operation, body field, bounds, permissions, roles) and checks the value against it before sending. Without --confirm, shows the old and new value, the operation and who may run it, and changes nothing. Also changes the tenant quotas in tenant_quotas.changes (the inference budget, the monthly Processing Step cap). An operator sets a tenant's capacity limits (max_agents, max_tools, max_knowledge_bases, max_documents_per_kb, max_storage_bytes) where the instance publishes them: none lifts one (no limit), 0 allows none. An operator's change (a run cap) is sent only with a personal access token in Platform mode of a role it names, without X-Tenant-Id; --tenant &lt;id\|slug&gt; then sets one tenant's override, including database connection/query caps. An environment or licence limit, a value out of bounds, an instance that does not publish how to change the limit, and a credential without the permission or the role are refused before anything is sent. Propose the change to the person; never raise a limit on your own. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `key` | The limit's key, as `cavelon limits` lists it (e.g. kb_upload_max_file_size_mb). Required. |
| `value` | The new value in the limit's unit (50 or 50MB), a comma-separated list of file types, true/false, or none to clear the tenant's own value (on a capacity limit, none is no limit and 0 allows none). Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Change it; without this nothing is changed. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

Examples:

```bash
cavelon limits set kb_upload_max_file_size_mb 50
cavelon limits set kb_upload_max_file_size_mb 50 --confirm
cavelon limits set rate_limit_chat_rpm none --confirm
cavelon limits set monthly_inference_token_budget 2000000
cavelon limits set monthly_processing_step_cap none --confirm
cavelon limits set max_concurrent_agent_runs_global 150 --confirm
cavelon limits set max_concurrent_agent_runs_per_tenant 6 --tenant acme --confirm
cavelon limits set max_agents none --tenant acme --confirm
```

### cavelon models list

List the tenant's Model Registry rows with their endpoint and max_concurrent_requests; never a key.

**read-only** · MCP tool: `models_list`

```text
cavelon models list [options]
```

Each row's endpoint (scheme, host, port, path of its base_url) and how many requests it may send there at once (max_concurrent_requests; none means no limit). Rows with the same base_url share that count. A row without a base_url reaches its provider through the platform's routes and takes no limit. Keys are never shown, only their kind. When the registry reports default_when_unset, effort_when_unset shows the row's default level or (provider). An unreadable reasoning setting shows the instance's reason and how to replace it.

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

Examples:

```bash
cavelon models list
cavelon models list --json
```

### cavelon models set-limit

Set or clear how many requests a Model Registry row's endpoint gets at once (needs --confirm).

**changing (destructive)** · MCP tool: `models_set_limit`

```text
cavelon models set-limit <model> <limit> [options]
```

Sets the row's max_concurrent_requests to &lt;n&gt;, or clears it with none. Without --confirm, shows the old and new value and changes nothing. A row without a base_url is refused before anything is sent: it reaches its provider through the platform's routes, which have their own limits. Every row with the same base_url shares the count. Propose a value to the person and let them decide; the instance's capacity tutorial says how to find it. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `model` | The row's model_id, id or display name (`cavelon models list`). Required. |
| `limit` | Requests the endpoint serves at once (a whole number), or none to clear the limit. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Change it; without this nothing is changed. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

Examples:

```bash
cavelon models set-limit llama-70b 8
cavelon models set-limit llama-70b 8 --confirm
cavelon models set-limit llama-70b none --confirm
```

## Loops and triggers

Start, follow and control long-running loops, and the identity a trigger's unattended runs act as.

### cavelon loop start

Start a loop through its trigger, as you; previews first, --confirm starts it and returns the run and operation ids.

**changing** · MCP tool: `loop_start`

```text
cavelon loop start <trigger> [options]
```

Calls the trigger's run-now route. The run (and its loop) acts as the caller: with a personal access token, the person. It runs on its own and spends the tenant's model budget. The preview names the trigger, its solution and the payload. --yolo starts a draft's run at once only for the solution selected at startup; existing budget limits still apply. For a trigger of a draft solution an agent confirms with the preview's token (--confirm &lt;token&gt;, or confirm over MCP); for any other, a coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal. Follow the run with `loop watch <run>`, or `wait <operation>`; `loop cancel <run>` stops it.

| Argument | Description |
|---|---|
| `trigger` | Trigger slug, name or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--input <json|@file|->` | The run's payload: JSON, @file.json or - for stdin. | yes |
| `--wait` | Wait for the run to finish (see `cavelon wait`). | CLI only |
| `--timeout <duration>` | Stop waiting after this long (90s, 5m; default 90s). The work goes on; run wait again to resume. | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |
| `--confirm [<token>]` | Start the previewed run; a non-draft run also needs the person's approval. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon loop start counter
cavelon loop start counter --confirm
cavelon loop start counter --confirm <token>
cavelon loop start orders --input @orders-request.json --confirm --json
```

### cavelon loop watch

Follow a loop: one line per decided iteration and per state change, then the loop's outcome.

**read-only** · MCP tool: none (run it in a terminal)

```text
cavelon loop watch <run> [options]
```

Prints each iteration once the loop accepted it, rejected it or its child failed, with its outcome and usage (one JSON object per line with --json), and the loop's outcome when it ends or pauses. Exit 0 when the loop completed, 1 when it failed or was cancelled, 5 at once when it pauses (a person reviews and resumes it), 6 when the timeout passed first.

| Argument | Description |
|---|---|
| `run` | The trigger run id. Required. |

| Option | Description |
|---|---|
| `--loop <loop_id>` | The loop, when the run has more than one. |
| `--timeout <duration>` | Stop watching after this long (default 10m). |

Examples:

```bash
cavelon loop watch <run>
cavelon loop watch <run> --json --timeout 5m
```

### cavelon loop iterations

A loop's state, budget and iterations, a page at a time.

**read-only** · MCP tool: `loop_iterations`

```text
cavelon loop iterations <run> [options]
```

Each iteration's verdict: accepted, rejected or failed (the child failed), ended (not yet accepted) or running; the outcome of its accepted result (continue, wait, done, blocked), and its usage once the instance reports it.

| Argument | Description |
|---|---|
| `run` | The trigger run id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--loop <loop_id>` | The loop, when the run has more than one. | yes |
| `--limit <n>` | Return at most n iterations (at most 20). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon loop iterations <run>
cavelon loop iterations <run> --cursor 20 --json
```

### cavelon loop pause

Ask a loop to pause at its next safe point.

**changing** · MCP tool: `loop_pause`

```text
cavelon loop pause <run> [options]
```

The current iteration finishes first. A paused loop waits for `loop resume`; `wait` on its run exits 5 meanwhile.

| Argument | Description |
|---|---|
| `run` | The trigger run id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--loop <loop_id>` | The loop, when the run has more than one. | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |

Examples:

```bash
cavelon loop pause <run>
cavelon loop pause <run> --loop <loop_id>
```

### cavelon loop resume

Resume a paused loop.

**changing** · MCP tool: `loop_resume`

```text
cavelon loop resume <run> [options]
```

The instance checks the loop's budget, deadline and Sandbox again before it goes on. A pause that is a verdict on the task needs --reason with the pause reason a person reviewed, exactly as the loop names it (`loop watch` prints the command); any other pause resumes without it. A pause that cannot be resumed is refused with what to do instead.

| Argument | Description |
|---|---|
| `run` | The trigger run id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--loop <loop_id>` | The loop, when the run has more than one. | yes |
| `--reason <pause_reason>` | The pause reason a person reviewed, exactly as the loop names it (task_blocked, not free text); only a verdict on the task needs it. | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |

Examples:

```bash
cavelon loop resume <run>
cavelon loop resume <run> --loop <loop_id> --reason task_blocked
```

### cavelon loop cancel

Stop a trigger run and its loops (needs --confirm).

**changing (destructive)** · MCP tool: `loop_cancel`

```text
cavelon loop cancel <run> [options]
```

Without --confirm, shows what would stop and stops nothing. Stopping the run stops every loop of it.

| Argument | Description |
|---|---|
| `run` | The trigger run id (from `loop start`). Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Stop the run; without it nothing is stopped. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon loop cancel <run>
cavelon loop cancel <run> --confirm
cavelon loop cancel <run> --confirm <token>
```

### cavelon trigger identity

Show, bind or clear the API key a trigger's unattended runs act as (binding needs --confirm).

**changing (destructive)** · MCP tool: `trigger_identity`

```text
cavelon trigger identity <trigger> [key] [options]
```

Without &lt;key&gt; or --clear, shows the binding. Binding gives the trigger standing authority, so it is never part of `apply`: show the person, then run it with --confirm. It needs settings.manage and triggers.manage. Creating keys and Sandbox Access stay in the Admin. A personal access token is never an execution identity. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `trigger` | Trigger slug, name or id. Required. |
| `key` | The API key's name or id (never its value). |

| Option | Description | MCP |
|---|---|---|
| `--clear` | Remove the binding; scheduled and webhook runs then cannot start. | yes |
| `--confirm [<token>]` | Make the change; without it nothing changes. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon trigger identity orders
cavelon trigger identity orders loop-runner --confirm
cavelon trigger identity orders --clear --confirm
```

## Sandboxes

Inspect and prepare the Sandboxes a solution runs code in.

### cavelon sandbox list

The tenant's Sandboxes: mode, state, revision, and what each mode offers.

**read-only** · MCP tool: `sandbox_list`

```text
cavelon sandbox list [options]
```

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n Sandboxes (at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon sandbox list
cavelon sandbox list --json
```

### cavelon sandbox validate

Run the Sandbox's readiness checks on its runner; exit 3 when one fails.

**changing** · MCP tool: `sandbox_validate`

```text
cavelon sandbox validate <sandbox>
```

Needs sandboxes.manage. A Sandbox that is not ready refuses loops and seeds.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |

Examples:

```bash
cavelon sandbox validate orders-test
```

### cavelon sandbox files

List a folder of the Sandbox's workspace.

**read-only** · MCP tool: `sandbox_files`

```text
cavelon sandbox files <sandbox> [path] [options]
```

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |
| `path` | Folder in the workspace (default: its root). |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |
| `--limit <n>` | Return at most n entries (at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon sandbox files orders-test
cavelon sandbox files orders-test output --json
```

### cavelon sandbox cat

Print a file of the Sandbox's workspace, a page at a time.

**read-only** · MCP tool: `sandbox_cat`

```text
cavelon sandbox cat <sandbox> <path> [options]
```

At most 32 KiB per call; --offset reads on. --base64 for a binary file.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |
| `path` | File in the workspace. Required. |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |
| `--offset <bytes>` | Start at this byte. | yes |
| `--length <bytes>` | Read at most this many bytes (at most 32768). | yes |
| `--base64` | Return the bytes as base64. | yes |

Examples:

```bash
cavelon sandbox cat orders-test output/summary.json
cavelon sandbox cat orders-test data.bin --base64 --json
```

### cavelon sandbox activity

What ran in the Sandbox for a solution: commands, transfers, validations; or one of them.

**read-only** · MCP tool: `sandbox_activity`

```text
cavelon sandbox activity <sandbox> [activity] [options]
```

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |
| `activity` | One activity's id, for its detail. |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |
| `--limit <n>` | Return at most n entries (at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon sandbox activity orders-test
cavelon sandbox activity orders-test <activity_id> --json
```

### cavelon sandbox logs

One activity's log output, a page at a time.

**read-only** · MCP tool: `sandbox_logs`

```text
cavelon sandbox logs <sandbox> <activity> [options]
```

The runner keeps a bounded tail; the next page needs the same --snapshot, which each page prints.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |
| `activity` | The activity id (from `sandbox activity`). Required. |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |
| `--offset <bytes>` | Start at this byte. | yes |
| `--length <bytes>` | Read at most this many bytes (at most 32768). | yes |
| `--snapshot <digest>` | The snapshot digest of the first page, to read on. | yes |

Examples:

```bash
cavelon sandbox logs orders-test <activity_id>
```

### cavelon sandbox receipt

The runner's validation receipt of one activity (isolated container only).

**read-only** · MCP tool: `sandbox_receipt`

```text
cavelon sandbox receipt <sandbox> <activity> [options]
```

A trusted receipt exists only on an isolated container; a customer VM reports agent_reported completion.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |
| `activity` | The activity id (from `sandbox activity`). Required. |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |

Examples:

```bash
cavelon sandbox receipt orders-test <activity_id> --json
```

### cavelon sandbox seed

Replace an isolated container's workspace with a folder or tar archive (needs --confirm).

**changing (destructive)** · MCP tool: `sandbox_seed`

```text
cavelon sandbox seed <sandbox> <source> [options]
```

Isolated container only; on a customer VM, put the files on the VM and run `sandbox refresh`. The folder is sent as an uncompressed tar (files and folders only); a .tar is sent as it is; any other file lands under its own name. The archive becomes the workspace. Without --confirm, shows what would be sent. Running the same seed again resumes it.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |
| `source` | A folder, an uncompressed .tar, or one file. Required. |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |
| `--revision <revision>` | The workspace revision the job expects (default: the current one). | yes |
| `--confirm [<token>]` | Send it; without it nothing changes. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |
| `--wait` | Wait for the job to finish (see `cavelon wait`). | CLI only |
| `--timeout <duration>` | Stop waiting after this long (90s, 5m; default 90s). The work goes on; run wait again to resume. | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |

Examples:

```bash
cavelon sandbox seed orders-test seeds/orders
cavelon sandbox seed orders-test seeds/orders --confirm --wait
cavelon sandbox seed orders-test seeds/orders --confirm <token> --wait
```

### cavelon sandbox refresh

Accept a customer VM's workspace as it is now, after files were put on the VM (customer VM only).

**changing** · MCP tool: `sandbox_refresh`

```text
cavelon sandbox refresh <sandbox> [options]
```

Edits on the VM outside Cavelon are legitimate; refresh makes the current files the new baseline revision.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |

Examples:

```bash
cavelon sandbox refresh spec-vm
```

### cavelon artifacts export

Take files out of an isolated container as a tar archive (isolated container only).

**changing** · MCP tool: `artifacts_export`

```text
cavelon artifacts export <sandbox> [options]
```

Starts an export job and returns its operation id; with --wait (or later with --job &lt;id&gt;) the tar is written to --out (default sandbox-&lt;job&gt;.tar), never over an existing file. On a customer VM, read results with `sandbox cat`.

| Argument | Description |
|---|---|
| `sandbox` | Sandbox name or id. Required. |

| Option | Description | MCP |
|---|---|---|
| `--path <path>` | Export only these workspace paths (repeatable; default: all). Repeatable. | yes |
| `--out <file>` | Where to write the tar (default: sandbox-&lt;job&gt;.tar). | yes |
| `--job <job_id>` | Download a job started earlier, instead of starting one. | yes |
| `--harness <harness>` | The solution the Sandbox is read for, by name, slug or id (default: cavelon.yaml's, or the Sandbox's only allowed one). | yes |
| `--revision <revision>` | The workspace revision the job expects (default: the current one). | yes |
| `--wait` | Wait for the job to finish (see `cavelon wait`). | CLI only |
| `--timeout <duration>` | Stop waiting after this long (90s, 5m; default 90s). The work goes on; run wait again to resume. | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |

Examples:

```bash
cavelon artifacts export orders-test --path output --wait
cavelon artifacts export orders-test --job <job_id> --out results.tar
```

## API and docs

Call any operation the instance publishes, and read the instance's documentation.

### cavelon api list

List the operations the instance publishes.

**read-only** · MCP tool: `api_list`

```text
cavelon api list [options]
```

Shows conditional identity guidance from needs_a_person_when. --usable excludes operations with an unconditional restriction, including in --tags counts.

| Option | Description | MCP |
|---|---|---|
| `--tag <tag>` | Only operations with this OpenAPI tag. | yes |
| `--search <text>` | Only operations whose name, path or summary contains the text. | yes |
| `--method <method>` | Only this HTTP method (GET, POST, …). | yes |
| `--tags` | List the tags with their operation counts instead. | yes |
| `--limit <n>` | Return at most n operations (default 50, 0 for all). | yes |
| `--usable` | Leave out the operations the instance says this credential may not send. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

### cavelon api describe

Show one operation's parameters, body and responses.

**read-only** · MCP tool: `api_describe`

```text
cavelon api describe <operation>
```

Shows published fields, including optional page diagnostics for doc2md and OCR on platforms that offer them. Shows the credential's published needs_a_person_when as advisory guidance. Its reason describes the condition. An unconditional restriction still takes precedence.

| Argument | Description |
|---|---|
| `operation` | operationId or its short name. Required. |

### cavelon api

Call any operation the instance publishes in its OpenAPI.

**changing (destructive)** · MCP tool: `api`

```text
cavelon api <operation> [params...] [options]
```

Framework API Use --framework to send the scoped service key and any signed proof from your credential store. Use cavelon login for the catalog and cavelon framework login for each required credential. For doc2md and OCR, pass diagnostics=true to request optional page diagnostics when api describe lists the parameter. On restored_work_review_required, pause submissions and contact the installation operator with the request ID. Wait for confirmation that new work is admitted, then reconcile the order and receipts before uploading. If an upload, work_hold or receipt_hold reports restored_work_held, leave open receipts as they are and pause uploads for the order. Ask the installation operator how to proceed with the held work. Include the request ID, order reference and affected item IDs. If an upload returns 409 with tenant_capacity_exhausted, pause uploads and ask the installation operator to resolve the tenant's storage quota. Include the request ID. Once capacity is available, check the order with get_order_by_ref and the receipt with get_order_preparation before deciding whether to resend. If place_order returns 409 with tenant_capacity_exhausted, do not resend until the installation operator has resolved the tenant's capacity. Include the request ID. The operation is its operationId or the short name before FastAPI's path suffix (list_harnesses). Parameters: -p name=value or name=value (not --name). Body: --body '&lt;json&gt;', --body @file.json or --body - (stdin); --json &lt;body&gt; still works for now but is deprecated: --json alone prints JSON, as on every command. The body is checked against the operation's schema before it is sent. Use apply to check the package format level against the target before import, since cavelon api and the MCP api tool send package bodies without that check. As an MCP tool, or run by a coding agent (CLAUDECODE, CODEX_THREAD_ID, CODEX_CI, CODEX_SANDBOX, CURSOR_AGENT, GEMINI_CLI, QWEN_CODE, COPILOT_CLI, COPILOT_AGENT, AGENT_CONTEXT_OUT, TERM_PROGRAM=kiro, OPENCODE, PI_SESSION_ID, AGENT_SESSION_ID, GROK_AGENT, AI_AGENT or CAVELON_AGENT=1 is set), an operation that changes something returns what it would send and a confirm token, and sends it with that token. Known draft creation and cloning need no personal approval; explicit --yolo also skips their token round trip within its bound scope. Known import previews and database catalog reads send at once. Other changes still need the person's yes: the MCP client asks them, or they send it from their own terminal. A changed request needs a new preview; confirm: true is refused. Instance confirmation requirements always win. Run by an agent, one the instance marks for a person only (x-cavelon-person-only) is refused, as is a body that sends a file outside the solution folder. Secret body fields (x-cavelon-secret) are refused in every mode, including a person's terminal; enter passwords, keys and keytabs in the Admin. On an instance that marks no operation, one that changes a secret, creates or revokes a credential or decides an approval is refused. A person's own terminal sends ordinary requests directly unless a preview token is given. Releasing held documents needs a dashboard person; no kit credential sends either release operation, including with YOLO. In a solution folder, the persona operations (get_bot_persona, upsert_bot_persona, …) get the folder's solution as harness_id when none is passed, since without it they reach the tenant's default route. After a 404, the kit points out a missing harness_id where the instance's contract accepts one.

| Argument | Description |
|---|---|
| `operation` | operationId or its short name. Required. |
| `params` | Parameters as name=value. One or more. |

| Option | Description | MCP |
|---|---|---|
| `--framework` | Use local Framework access for a published Framework operation. Never pass credentials as parameters. | yes |
| `-p, --param <name=value>` | A path, query or header parameter. Repeatable. | yes |
| `--body <json|@file|->` | The request body: JSON, @file.json or - for stdin (--json &lt;body&gt; is a deprecated alias). | yes |
| `--file <field=path>` | Attach a file to a multipart body. Repeatable. | yes |
| `--file-sha256 <hex>` | Require the previewed SHA-256 before sending. Supply one digest per --file, in the same order. Repeatable. | CLI only |
| `--output <file>` | Write the response to a new file in an existing writable directory. An unsuitable destination is refused before sending. | CLI only |
| `--confirm <token>` | Send a previewed operation: run by a coding agent or as an MCP tool, the token its preview returned. Known routine changes need no person; other changes require personal approval. A person's terminal sends directly unless a preview token is given. | yes |
| `--limit <n>` | Show at most n items of a list response (default 50, 0 for all). | yes |

Examples:

```bash
cavelon api list_harnesses
cavelon api get_harness_by_slug slug=support
cavelon api create_knowledge_base --body '{"name": "FAQ"}'
```

### cavelon docs search

Search this instance's docs (titles and summaries).

**read-only** · MCP tool: `docs_search`

```text
cavelon docs search <query...> [options]
```

Ranks the pages of the instance's docs index by the words of the question in their titles, addresses and summaries, rare words counting more than common ones. Stop words (English and German) are ignored, words match whole ("test" finds "testing", not "latest"), and German words for the core concepts are looked up in English (Wissensbasis: knowledge base). Only pages that match well are listed.

| Argument | Description |
|---|---|
| `query` | What to look for. Required. One or more. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n pages (default 10). | yes |

### cavelon docs get

Print one docs page as markdown.

**read-only** · MCP tool: `docs_get`

```text
cavelon docs get <page> [options]
```

| Argument | Description |
|---|---|
| `page` | section/slug from `docs search`, a title, the page URL, or `index` for the list of all pages. Required. |

| Option | Description | MCP |
|---|---|---|
| `--max-chars <n>` | Print at most n characters (default 40000). | yes |
| `--cursor <offset>` | Continue a long page where the previous output stopped. | yes |

## For agents

The command list and the MCP server. See [MCP server](mcp.md).

### cavelon commands

List every command, whether it is read-only, and its MCP tool.

**read-only** · MCP tool: none (run it in a terminal)

```text
cavelon commands
```

### cavelon mcp

Serve the commands as MCP tools on stdio (for coding agents).

**changing** · MCP tool: none (run it in a terminal)

```text
cavelon mcp [options]
```

Started by the agent's plugin (`cavelon mcp`); it does not return until the agent disconnects.

| Option | Description |
|---|---|
| `--env <name>` | Start with env/&lt;name&gt;.yaml's tenant, solution and runtime bindings; --yolo stays bound to this environment. |

## Other commands

### cavelon deactivate

Take an active solution out of service (status inactive); previews first, --confirm deactivates.

**changing (destructive)** · MCP tool: `deactivate`

```text
cavelon deactivate [options]
```

An active solution answers live traffic: the conversations, channels and API keys that name it. Deactivating sets its status to inactive, not back to draft (a draft has not been activated yet; an inactive solution was taken out of service). It keeps its configuration and answers no live traffic until it is activated again (`cavelon activate`, through its readiness gate). Without --confirm nothing changes: the preview says what would stop. Show it to a person and confirm only with their yes. The tenant's default route is refused before anything is sent: make another solution the default first (`cavelon harness default <solution>`). An instance that publishes no deactivate route is said so; a person deactivates in the Admin there. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution (harness): its name, slug or id; default: env file, then cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml: its tenant and solution. | yes |
| `--confirm [<token>]` | Deactivate it (after a person saw the preview). In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon deactivate --harness support-faq
cavelon deactivate --harness support-faq --confirm
cavelon deactivate --harness support-faq --confirm <token>
```

### cavelon chat

Send one message to a solution and print its answer, with the session to continue and the conversation to trace.

**changing** · MCP tool: `chat`

```text
cavelon chat <message> [options]
```

The tenant's chat and widget answer only with the default route; this names the solution, so an active solution that is not the default, or a draft, can be tried before it answers anyone. A draft answers a person's token as a Playground run (counted as testing), never a tenant API key. Without --harness: the env file's or cavelon.yaml's solution, else the tenant's default route. Each call is one turn; --session continues a conversation. Waits for the whole answer, at most --timeout (default 2m; 45 s as an MCP tool, which then looks up a turn not answered in time within its 50 s). If the answer includes a reading pointer, verify the original with read_document before citing it. --as-chat-user reads knowledge and binds database query identity as that Chat User, with a personal access token. Choose an id with `cavelon api list_chat_users -p tenant_id=<tenant_id>`; email_verified says whether an email-bound query can bind that address. Without the option, keeps the usual reader. Tenants that require signed corpus selection need the host application's end-user sign-in for every turn. --file uploads a file to the turn's conversation first (POST /api/v1/chat/files) and names it in file_ids, so the solution's wait for a file still being read (settings.attached_documents) can be tried. An active solution answers with its published version, as visitors get it: the kit sends source api, so the turn counts as API traffic (the tenant's API limits and processing-step cap apply), with a personal access token too. --draft (preview_draft) answers with the active solution's pending draft as a Playground run instead (counted as testing; needs playground.use, never a tenant API key) and is refused before sending where the draft cannot be reached. A solution that is not active has no published version and answers a person's token as a Playground run. An instance that does not publish source on chat takes a person's chat as a Playground run, which answers with a pending draft; the kit warns about that. The first turn carries a session_id the kit chose. With --sse a timeout can cancel the turn. By default the instance finishes the turn even after a timeout and stores its answer. The error says how to read the conversation. Sending the message again would run it twice. A status the instance reports (cancelled, waiting, blocked) is shown. A cancelled turn, and one a recent instance reports with status null (failed or refused, such as by a limit), exits 1; an older instance sends no status for an answered turn.

| Argument | Description |
|---|---|
| `message` | What the user says. Required. |

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution (harness): its name, slug or id; default: env file, then cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml: its tenant and solution. | yes |
| `--session <session_id>` | Continue this conversation (the session_id a previous chat printed). | yes |
| `--as-chat-user <id>` | Read knowledge and identity-bound queries as this tenant's Chat User; needs knowledge_bases.view and end_users.read. | yes |
| `--file <path>` | Attach this file to the message (uploaded to the conversation first). Repeatable. | yes |
| `--draft` | Answer with the active solution's pending draft as a Playground run, not the published version; needs playground.use. | yes |
| `--sse` | Request server-sent events and print the final answer with its notices. A disconnect can cancel the turn. | yes |
| `--timeout <duration>` | Wait at most this long for the answer (90s, 5m; default 2m). | yes |

Examples:

```bash
cavelon chat "When are you open?" --harness support-faq
cavelon chat "And on Saturdays?" --session <session_id>
cavelon chat "What does this invoice say?" --file invoice.pdf --draft
cavelon chat "Hello" --json
```

### cavelon engagement preview

Show what a visitor gets on a page at a moment: starters, open doors, banners, decoration. Stores and counts nothing.

**read-only** · MCP tool: `engagement_preview`

```text
cavelon engagement preview [options]
```

Sends the solution folder's engagement rules (persona.engagement_rules) to the instance's preview for one page and one moment, and shows what the widget would offer there: the starter questions, the door calendar's open doors, the banners and the decoration. The instance matches the rules on its clock as it does for a visitor and checks them as a save would; nothing is stored, translated or counted. With managed_kinds in cavelon.yaml, the solution's rules of the other kinds join the folder's, as an import keeps them. Without a solution folder, or with --stored, the rules the solution holds are previewed. The instance must mark the preview read-only (x-cavelon-read-only); an older one is refused before anything is sent.

| Option | Description | MCP |
|---|---|---|
| `--harness <harness>` | The solution: its name, slug or id; default: env file, then cavelon.yaml. | yes |
| `--env <name>` | Use env/&lt;name&gt;.yaml: its tenant and solution. | yes |
| `--page <url|path>` | The page: its URL (https://www.example.at/tarife/winter) or a path (/tarife/winter); default /, on any host. | yes |
| `--at <time>` | The moment, as ISO 8601 with an offset (2026-12-14T09:00:00+01:00); without one, UTC. Default: now. | yes |
| `--stored` | Preview the rules the solution holds on the instance, not the folder's. | yes |

Examples:

```bash
cavelon engagement preview --page https://www.example.at/tarife/winter --at 2026-12-14T09:00:00+01:00
cavelon engagement preview --page /kontakt --stored --json
```

### cavelon client-certificates list

List outbound mTLS certificate names, allowed hosts and expiry in this tenant.

**read-only** · MCP tool: `client_certificates_list`

```text
cavelon client-certificates list [options]
```

Requires settings.view or tools.view. Warns when a listed certificate expires within 30 days or has expired. A person manages certificates in Admin → Settings → Client certificates.

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Return at most n items. | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

### cavelon client-certificates get

Read a client certificate's public metadata, including subject, issuer, serial number and SHA-256 fingerprint.

**read-only** · MCP tool: `client_certificates_get`

```text
cavelon client-certificates get <name> [options]
```

| Argument | Description |
|---|---|
| `name` | Tenant certificate name. Required. |

| Option | Description | MCP |
|---|---|---|
| `--env <name>` | Act in the tenant that env/&lt;name&gt;.yaml names. | yes |

### cavelon kb-order profiles

List the tenant's KB order profiles with access mode, version and whether each is usable.

**read-only** · MCP tool: `kb_order_profiles`

```text
cavelon kb-order profiles [options]
```

Shows access mode, whether it was chosen, the document version and the collection count when the list publishes them. Where available, includes earlier collections, counts by first changed step and open findings. On older instances, reads up to 25 usable profile documents for access and version unless --brief is set. The list needs settings.manage (API key scope knowledge_base). Reading older profile documents needs the admin key scope. A profile's own template knowledge base and the step harnesses it manages are hidden from `kb` and `harness list` on a recent instance and changed only through the profile.

| Option | Description | MCP |
|---|---|---|
| `--brief` | Use one list request without computing versions or fetching profile documents. | yes |

Examples:

```bash
cavelon kb-order profiles
cavelon kb-order profiles --brief --json
```

### cavelon kb-order collections

List a profile's collections with document and page counts, profile comparison and finding counts.

**read-only** · MCP tool: `kb_order_collections`

```text
cavelon kb-order collections <slug> [options]
```

Totals cover the whole profile. The instance may refresh and store derived findings during this read. Check run status separately with kb-order preparations. Where supported, kb-order reprepare previews one start or resume. The instance returns the whole list. The kit pages it locally. Continue with --cursor. Requires settings.manage (API key scope admin).

| Argument | Description |
|---|---|
| `slug` | The profile slug from kb-order profiles. Required. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Collections per page (default 25, at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--card-for <external-ref>` | Include the overview card for a wholly readable collection. An empty string selects the initial collection. | yes |

Examples:

```bash
cavelon kb-order collections court-files --limit 10
```

### cavelon kb-order preparations

List profile differences, preparation runs, batches and reasons for stops or refusals.

**read-only** · MCP tool: `kb_order_preparations`

```text
cavelon kb-order preparations <slug> [options]
```

Includes collections with run or batch history even when no steps differ. Follow running metadata extraction under the same ID across automatic continuations. Where supported, kb-order reprepare previews one start or resume. The instance returns the whole list. The kit pages it locally. Continue with --cursor. Requires settings.manage (API key scope admin).

| Argument | Description |
|---|---|
| `slug` | The profile slug from kb-order profiles. Required. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Collections per page (default 25, at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--batch-id <uuid>` | Show only members still visible for this batch ID. | yes |
| `--operation-id <uuid>` | Show only the accepted run with this ID if still visible. | yes |

Examples:

```bash
cavelon kb-order preparations court-files --json
```

### cavelon kb-order reprepare

Preview, start or resume preparation of one ordered collection (a person confirms).

**changing** · MCP tool: `kb_order_reprepare`

```text
cavelon kb-order reprepare <slug> <knowledge-base-id> [options]
```

Use the profile slug and collection UUID from kb-order collections. A stopped run keeps its accepted target. Review the steps and historical costs. Reuse the preview token and Idempotency-Key for this exact change. A bare --confirm cannot start work. A changed plan requires a fresh review. Check progress with kb-order preparations. The change is tenant-wide and can spend model budget. A person confirms even in YOLO mode. Requires settings.manage (API key scope admin). A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The profile slug from kb-order profiles. Required. |
| `knowledge-base-id` | The collection UUID from kb-order collections. Required. |

| Option | Description | MCP |
|---|---|---|
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |
| `--confirm <token>` | Confirm the exact preview with its token, including in a personal terminal. | yes |
| `--wait` | Poll this run until completion, stop or timeout. | CLI only |
| `--timeout <duration>` | Limit local polling (default 90s, maximum 1h). The server keeps working. Follow the accepted ID with kb-order preparations. | CLI only |

Examples:

```bash
cavelon kb-order reprepare court-files 12345678-1234-4123-8123-123456789abc --json
```

### cavelon kb-order reprepare-batch

Preview all stale collections of a profile and start a batch with explicit selection and a person's approval.

**changing** · MCP tool: `kb_order_reprepare_batch`

```text
cavelon kb-order reprepare-batch <slug> [options]
```

Without selection this only previews. Review every page. Select --all or repeat --knowledge-base-id for the complete set. For a subset, use kb-order reprepare separately. Blocked members can be refused while other members proceed. Exit 5 if all members were cancelled or refused. Counts cover every page. Approval covers the whole batch, including other pages. It can spend tenant model budget. Reuse the key on retry. Check the accepted batch with kb-order preparations --batch-id. Requires settings.manage (API key scope admin). A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The profile slug from kb-order profiles. Required. |

| Option | Description | MCP |
|---|---|---|
| `--all` | Select all stale collections of this profile explicitly. | yes |
| `--knowledge-base-id <uuid>` | Require this exact set of stale collection UUIDs instead of --all. Repeatable. | yes |
| `--limit <n>` | Collections per page (default 25, at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |
| `--confirm <token>` | Confirm the exact preview with its token, including in a personal terminal. | yes |
| `--wait` | Poll this batch until all members finish or the wait times out. | CLI only |
| `--timeout <duration>` | Limit local polling (default 90s, maximum 1h). The server keeps working. Follow the accepted ID with kb-order preparations. | CLI only |

Examples:

```bash
cavelon kb-order reprepare-batch court-files
cavelon kb-order reprepare-batch court-files --all --json
```

### cavelon kb-order cancel-batch

Cancel waiting collections in a preparation batch with separate approval from a person.

**changing** · MCP tool: `kb_order_cancel_batch`

```text
cavelon kb-order cancel-batch <slug> <batch-id> [options]
```

Only collections still queued at cancellation are removed from the queue. Running steps continue. Completed work is kept. Use the batch UUID from kb-order preparations. Requires settings.manage (API key scope admin). A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The profile slug from kb-order profiles. Required. |
| `batch-id` | The batch UUID returned at acceptance. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm <token>` | Confirm the exact preview with its token, including in a personal terminal. | yes |

Examples:

```bash
cavelon kb-order cancel-batch court-files 12345678-1234-4123-8123-123456789abc
```

### cavelon kb-order affected-documents

Recheck which documents block preparation of one collection.

**read-only** · MCP tool: `kb_order_affected_documents`

```text
cavelon kb-order affected-documents <slug> <knowledge-base-id> [options]
```

Each page checks current inputs again. Continue with --cursor. Review blockers in Admin. Requires settings.manage (API key scope admin).

| Argument | Description |
|---|---|
| `slug` | The profile slug from kb-order profiles. Required. |
| `knowledge-base-id` | The collection UUID from kb-order collections. Required. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Documents per page (default 25, at most 100). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon kb-order affected-documents court-files 12345678-1234-4123-8123-123456789abc
```

### cavelon kb-order profile

Read a KB order profile: its nine steps and use, or save it as a snapshot file in the solution folder.

**changing (destructive)** · MCP tool: `kb_order_profile`

```text
cavelon kb-order profile <slug> [options]
```

Without --output it shows each step in the profile page's order (1 Fetch … 9 Indexes, then Use) with what is set; --json returns the document, its version and the instance's limits. --output writes them to a .yaml or .json file inside the solution folder: a snapshot to read and compare, not a file `apply` reads. It replaces only a snapshot the kit wrote. Check limits.list_sources for each list's source and reason, and limits.warnings for advice where published. For profile_output_limit, review the named step. Reasoning and visible text share its limit. If findings could not be checked, completeness is uncertain. Needs settings.manage (an API key: the admin scope). Before saving, check each reference with `cavelon kb-order preparation` if available. Saving starts no preparation. collection.changed_steps (even []) marks a pin. Running and pending preparation keep the pinned settings. For a pin with profile_comparison set to older, review re-preparation. For stopped, check whether to resume. An older profile alone does not prove mixed results. An empty save impact covers only the compared steps. Pins can still differ. For legacy collections without a pin, wait until reading finishes even if the order is completed. Reading that starts after the save can use the new settings. Previously completed reading keeps its results. If results are mixed, consider a new reference with the current profile. Unpinned collections cannot be re-prepared in place. If you cannot verify the pin, wait for reading to finish.

| Argument | Description |
|---|---|
| `slug` | The profile's slug (kb-order profiles lists them). Required. |

| Option | Description | MCP |
|---|---|---|
| `--output <file>` | Write the document to this .yaml or .json file in the solution folder. | yes |

Examples:

```bash
cavelon kb-order profile court-files
cavelon kb-order profile court-files --output kb-orders/court-files.yaml
```

### cavelon kb-order orders

List the tenant's KB orders, newest first, with state and progress.

**read-only** · MCP tool: `kb_order_orders`

```text
cavelon kb-order orders [options]
```

Needs knowledge_bases.view (an API key: the knowledge_base scope).

| Option | Description | MCP |
|---|---|---|
| `--state <state>` | Only orders in this state: accepted, in_progress, completed, incomplete, failed or superseded. | yes |
| `--ref <external-ref>` | Only orders of this external reference. | yes |
| `--ref-contains <text>` | Only orders whose external reference contains this text. | yes |
| `--limit <n>` | Return at most n orders (default 50, at most 200). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon kb-order orders --state failed
cavelon kb-order orders --ref AZ-2026-17 --json
```

### cavelon kb-order order

Read one KB order: its report, items, fetch attempts and callbacks; --manifest adds what the order sent.

**read-only** · MCP tool: `kb_order_order`

```text
cavelon kb-order order <order> [options]
```

The manifest is the body the order arrived with, its retrieval token replaced, or for an older order one the instance reconstructs; its caveats say which. Needs knowledge_bases.view (an API key: the knowledge_base scope).

| Argument | Description |
|---|---|
| `order` | The order's id (kb-order orders lists them). Required. |

| Option | Description | MCP |
|---|---|---|
| `--manifest` | Also read the order's manifest. | yes |

Examples:

```bash
cavelon kb-order order <order-id>
cavelon kb-order order <order-id> --manifest --json
```

### cavelon kb-order status

Read the latest order report of an ordered collection by its external reference, reading state included.

**read-only** · MCP tool: `kb_order_status`

```text
cavelon kb-order status <external-ref>
```

The report the source system polls: state, progress, difference, failed items, completeness and, where the instance reports it, reading and summary progress. A preparation_hold reports gaps in the published collection while deliveries continue. Even after completed, check completeness and use kb-order findings to inspect gaps. On a 404, check the external reference first. If the reason is order_resource_disabled, also check the tenant's Knowledge base orders setting. Needs knowledge_bases.view (API key scope knowledge_bases.order).

| Argument | Description |
|---|---|
| `external-ref` | The collection's external reference. Required. |

Examples:

```bash
cavelon kb-order status AZ-2026-17
```

### cavelon kb-order binding

Whether a knowledge base is an ordered collection or a profile's template, and how far its order is.

**read-only** · MCP tool: `kb_order_binding`

```text
cavelon kb-order binding <kb>
```

Needs knowledge_bases.view. A profile's own template knowledge base and the step harnesses it manages are hidden from `kb` and `harness list` on a recent instance and changed only through the profile.

| Argument | Description |
|---|---|
| `kb` | The knowledge base's name or id; a profile's hidden template by its name too. Required. |

Examples:

```bash
cavelon kb-order binding Records
```

### cavelon kb-order preparation

Read preparation evidence: reading and condensing per document, and indexes for the collection.

**read-only** · MCP tool: `kb_order_preparation`

```text
cavelon kb-order preparation <external-ref> [options]
```

One page of the accepted order's documents (in document_id order) with reading and condensing states and reasons where recorded. The summary compares the pin or, for unpinned collections, recorded results with the current profile. With --include documents, request document progress and reading evidence for this page. With --include indexes, request entry counts and register coverage for the collection. Repeat --include for multiple parts. Use --json for details. Where published, source and source_reason describe the list producer. counts_source identifies what was counted. Where offered, --include findings adds finding counts. Review changed steps and any stopped run. Continue with --cursor. If the order changes between pages, start again. Needs knowledge_bases.view (API key scope knowledge_bases.order). Use kb-order order for fetch attempts and kb documents for document status. The instance's documentation explains profiles and orders: `cavelon docs search "KB order"`.

| Argument | Description |
|---|---|
| `external-ref` | The collection's external reference. Required. |

| Option | Description | MCP |
|---|---|---|
| `--limit <n>` | Documents per page (default 100, at most 500). | yes |
| `--cursor <cursor>` | The next_cursor of the previous page. | yes |
| `--include <part>` | Request a published part (documents, indexes or findings where offered). Repeatable. | yes |

Examples:

```bash
cavelon kb-order preparation AZ-2026-17
cavelon kb-order preparation AZ-2026-17 --include documents --include indexes --json
```

### cavelon kb-order findings

Read a page of preparation findings for an ordered collection by external reference.

**read-only** · MCP tool: `kb_order_findings`

```text
cavelon kb-order findings <external-ref> [options]
```

Counts cover the visible collection. Total counts matches across all pages. Continue with --cursor. Check detail.reason_code, detail.reason and detail.reasons. For output_cut_off, review the profile's step limit before retrying. The instance closes findings when the underlying gap is resolved. Use --state closed to see them. counts.open includes evidence_check. open_findings counts only confirmed and possible losses. Acknowledged findings stay open. Harmless and closed findings do not count as open. Reader permissions can limit findings and counts. The instance may refresh and store derived findings during this read. Requires knowledge_bases.view (API key scope knowledge_bases.order).

| Argument | Description |
|---|---|
| `external-ref` | The collection's external reference. Required. |

| Option | Description | MCP |
|---|---|---|
| `--state <state>` | active (default, includes harmless), open, unjudged, acknowledged, harmless, closed or all. | yes |
| `--kind <kind>` | A finding kind published by the instance, for example reading_incomplete. | yes |
| `--document <id>` | Manifest document_id or stored_document_id UUID. | yes |
| `--limit <n>` | Findings per page (default 100, at most 500). | yes |
| `--cursor <cursor>` | Continue after the previous page (its next_cursor). | yes |

Examples:

```bash
cavelon kb-order findings AZ-2026-17 --state open --limit 25
cavelon kb-order findings AZ-2026-17 --document doc-1 --json
```

### cavelon kb-order judge

Preview and confirm a tenant-wide judgement of selected findings. Starts no preparation.

**changing** · MCP tool: `kb_order_judge`

```text
cavelon kb-order judge <external-ref> <action> [options]
```

Acknowledged findings stay open. Harmless findings leave the open count. Unjudged clears the judgement. The preview reads up to ten pages of 500 findings. A person confirms the selected IDs, updated_at values and any unchecked_since timestamp. Review again if a finding changes or the warning appears, changes or clears. Reading requires knowledge_bases.view (API key scope knowledge_bases.order). Requires settings.manage (API key scope admin). A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `external-ref` | The collection's external reference. Required. |
| `action` | acknowledged, harmless or unjudged. Required. |

| Option | Description | MCP |
|---|---|---|
| `--finding-id <uuid>` | Visible finding UUID from kb-order findings. Repeat for 1 to 500 distinct findings. Repeatable. | yes |
| `--cursor <cursor>` | Start selection at this cursor from kb-order findings --state all. | yes |
| `--confirm <token>` | Confirm the exact preview with its token, including in a personal terminal. | yes |
| `--note <text>` | Administrator note for acknowledged or harmless, up to 1,000 characters after trimming. | yes |

Examples:

```bash
cavelon kb-order judge AZ-2026-17 acknowledged --finding-id 12345678-1234-4123-8123-123456789abc --note Reviewed
```

### cavelon kb-order reprepare-findings

Preview and confirm a preparation request from selected findings.

**changing** · MCP tool: `kb_order_reprepare_findings`

```text
cavelon kb-order reprepare-findings <external-ref> [options]
```

Available where the instance offers prepare_again. The server sets the scope of preparation without judgement at acceptance, and the preview shows no work plan. On a current profile, targeted reading repair retries only matching open reading gaps from the selection. Where supported, a cut-off group or collection summary can get one fresh attempt. Check the step limit first. Selecting a group or collection summary can also retry cut-off summaries for unselected groups and the collection, costing extra model calls. If a selected group or collection hit the budget, the run can also retry other budget-stopped groups and the collection. Where supported, a new run can retry reading and summaries stopped by the monthly ingestion budget. For a budget stop, first raise the budget or wait for its reset, then explicitly prepare again. With a changed profile or when resuming a stopped run, preparation can cover the whole collection, including newly added documents. This can spend tenant model budget. Matching gaps include failed reading sections and timed-out list windows still open in ready documents. Confirmed results are kept. A new run on a current profile is refused with collection_profile_current if any selected finding is ineligible or the instance lacks targeted repair. Use kb-order reprepare to preview resuming saved work. From findings, a stopped reading repair is replanned for the selected remaining gaps on its saved target. The server refuses if the collection pin differs from that target. Other stopped runs resume on the saved target and reconcile the document set. There is no retry key. Check kb-order preparations before retrying. The preview reads up to ten pages of 500 findings. A person confirms the selected IDs, updated_at values and any unchecked_since timestamp. Review again if a finding changes or the warning appears, changes or clears. Reading requires knowledge_bases.view (API key scope knowledge_bases.order). Requires settings.manage (API key scope admin). A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `external-ref` | The collection's external reference. Required. |

| Option | Description | MCP |
|---|---|---|
| `--finding-id <uuid>` | Visible finding UUID from kb-order findings. Repeat for 1 to 500 distinct findings. Repeatable. | yes |
| `--cursor <cursor>` | Start selection at this cursor from kb-order findings --state all. | yes |
| `--confirm <token>` | Confirm the exact preview with its token, including in a personal terminal. | yes |
| `--wait` | Poll this run until completion, stop or timeout. | CLI only |
| `--timeout <duration>` | Limit local polling (default 90s, maximum 1h). The server keeps working. Follow the accepted ID with kb-order preparations. | CLI only |

Examples:

```bash
cavelon kb-order reprepare-findings AZ-2026-17 --finding-id 12345678-1234-4123-8123-123456789abc
```

### cavelon kb-order guide-preview

Preview the research guide for an answering agent without saving the draft.

**read-only** · MCP tool: `kb_order_guide_preview`

```text
cavelon kb-order guide-preview <agent-id> <file>
```

Supply settings (the research_guide object), bindings (a list of built-in key and optional overrides), and optionally profile. The instance chooses an available profile or a neutral example. Requires agents.view (API key scope admin). Profile previews also need settings.manage. Compare standard descriptions with effective_descriptions, the text the agent receives. Without effective_descriptions, binding additions and replacements are missing. Use --json for the full response. Requires a read-only POST. For an unmarked preview, use api previewPreparedCollectionResearchGuide with personal approval.

| Argument | Description |
|---|---|
| `agent-id` | The answering agent's UUID. Required. |
| `file` | A YAML or JSON draft inside the solution folder. Required. |

Examples:

```bash
cavelon kb-order guide-preview 38a3f07b-823d-470e-a211-02f573112713 guide.yaml
```

### cavelon kb-order profile create

Create a KB order profile, empty or as a copy, with its access mode (preview first; a person confirms).

**changing** · MCP tool: `kb_order_profile_create`

```text
cavelon kb-order profile create <slug> [options]
```

An empty profile starts on the platform's defaults with reading off and the catch-all list key_statements (on an instance that has it). --copy-of copies a profile with group and collection summaries off, cloning only its managed steps. Review list sources and warnings in the preview's result.limits where available. Where supported, the preview reads the source version. Keep --copy-of-version and --idempotency-key from the preview for confirmation and retries. If the source changes, review a fresh preview. Older instances warn instead. Choose access for new collections: source_system (the source system's signed claim, with the KB order sign-in gate), tenant (everyone in the tenant) or groups (named reader groups). Existing collections keep their stored groups. On instances with reader assignment on KB routes, key-only reads retain the route's key access. With --confirm a retry after a timeout sends the same Idempotency-Key where the instance offers it, so the profile is not created twice. Then edit it with kb-order profile &lt;slug&gt; --output &lt;file&gt; and kb-order profile save. Before saving, check each reference with `cavelon kb-order preparation` if available. Saving starts no preparation. collection.changed_steps (even []) marks a pin. Running and pending preparation keep the pinned settings. For a pin with profile_comparison set to older, review re-preparation. For stopped, check whether to resume. An older profile alone does not prove mixed results. An empty save impact covers only the compared steps. Pins can still differ. For legacy collections without a pin, wait until reading finishes even if the order is completed. Reading that starts after the save can use the new settings. Previously completed reading keeps its results. If results are mixed, consider a new reference with the current profile. Unpinned collections cannot be re-prepared in place. If you cannot verify the pin, wait for reading to finish. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The new profile's slug: letters, digits, - and _, starting with a letter or digit. Required. |

| Option | Description | MCP |
|---|---|---|
| `--access <mode>` | Who reads its collections: source_system, tenant or groups (required). | yes |
| `--groups <a,b>` | The reader groups for --access groups, comma-separated. | yes |
| `--name <name>` | The profile's name, which its template knowledge base takes (default: the slug). | yes |
| `--copy-of <slug>` | Copy this profile instead of starting empty. | yes |
| `--copy-of-version <v>` | Require this exact source version with --copy-of. Refused if the instance cannot check it. | yes |
| `--idempotency-key <uuid>` | The Idempotency-Key to send (a UUID), so a retry of the same call does nothing twice. | yes |
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order profile create manuals --access tenant
cavelon kb-order profile create court-files-2 --copy-of court-files --access groups --groups judges --name "Court files 2"
```

### cavelon kb-order profile save

Save a KB order profile from a file, with the version it was read at (preview first; a person confirms).

**changing** · MCP tool: `kb_order_profile_save`

```text
cavelon kb-order profile save <slug> <file> [options]
```

The file is what kb-order profile &lt;slug&gt; --output wrote, edited: the whole document under profile, with its version (or --version). When available, the kit checks the document shape against the instance's profile schema. The instance's dry run performs full save validation and previews changes to steps, harnesses and collections. On older instances, a local preview only shows what would be sent. Where enforced, an index source must name a list the profile reads. Both preview and save refuse an unread list with reason profile_index_invalid, even when the edit is to another setting. The refusal names the lists the profile reads. reading.search_pointers (default false) stays local to the profile. A switch-only change affects indexes. Review projected list sources and warnings where offered. Check plan.older_collections even when impact.changed_steps is empty. Collection pins can differ from the proposed profile even when the compared steps match. A renamed column, list or a list's field needs --rename old=new, or it counts as removed and added. At most one reading list is the catch-all (catch_all: true, a list, not a single field): it takes what no other list does. A profile changed since the file was read is refused; read it again. use.chat.harness_id may name the answering solution by its slug. A successful save updates the snapshot only if the local file is unchanged. On a local conflict, file_updated is false. Read the saved version into a new file to compare before editing again. When saving through a link, the target file's extension determines the snapshot format. Where readable, the preview checks preparation for one example per open order state. This sample can miss collections. Before saving, check each reference with `cavelon kb-order preparation` if available. Saving starts no preparation. collection.changed_steps (even []) marks a pin. Running and pending preparation keep the pinned settings. For a pin with profile_comparison set to older, review re-preparation. For stopped, check whether to resume. An older profile alone does not prove mixed results. An empty save impact covers only the compared steps. Pins can still differ. For legacy collections without a pin, wait until reading finishes even if the order is completed. Reading that starts after the save can use the new settings. Previously completed reading keeps its results. If results are mixed, consider a new reference with the current profile. Unpinned collections cannot be re-prepared in place. If you cannot verify the pin, wait for reading to finish. A profile's template knowledge base and its step harnesses change only through the profile, never in Solutions. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The profile's slug. Required. |
| `file` | The .yaml, .yml or .json file inside the solution folder. Required. |

| Option | Description | MCP |
|---|---|---|
| `--version <version>` | The version the file's edit started from, where the file does not carry it. | yes |
| `--rename <old=new>` | A renamed column or list (old=new), or a list's field (&lt;list&gt;.&lt;old&gt;=&lt;new&gt;); columns: or lists: before old where both have it. Repeatable. | yes |
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order profile save court-files kb-orders/court-files.yaml
cavelon kb-order profile save court-files kb-orders/court-files.yaml --rename az=aktenzeichen --rename parties.role=part
```

### cavelon kb-order profile remove

Remove a KB order profile no collection or open order uses (preview first; a person confirms).

**changing (destructive)** · MCP tool: `kb_order_profile_remove`

```text
cavelon kb-order profile remove <slug> [options]
```

Sends the profile's version and the order settings' version from the moment it read them, so a change made meanwhile is refused instead of removed. A profile in use (an ordered collection, an unfinished order) is refused, as is one whose step still runs. Check collections with `cavelon kb-order preparation` if available. Its own template knowledge base is deleted with it; step harnesses used elsewhere are kept and released to Solutions, and the result names them. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The profile's slug. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order profile remove old-manuals
cavelon kb-order profile remove old-manuals --confirm
```

### cavelon kb-order profile propagate-schema

Copy a profile's metadata schema to unpinned collections (preview first, a person confirms).

**changing** · MCP tool: `kb_order_profile_propagate_schema`

```text
cavelon kb-order profile propagate-schema <slug> [options]
```

Only legacy collections without a preparation snapshot are eligible. Pinned collections are skipped. Only metadata settings (columns, document types, extractor) are copied. Extraction runs again using the tenant's model budget and can trigger another read. Needs settings.manage and knowledge_bases.manage. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `slug` | The profile's slug. Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order profile propagate-schema court-files
```

### cavelon kb-order settings show

Show the KB order settings: retrieval sources, callback targets, defaults and the sign-in gate.

**read-only** · MCP tool: `kb_order_settings`

```text
cavelon kb-order settings show
```

Callback targets say whether their signing secret is set, never the secret. Needs settings.manage (an API key: the admin scope). An instance without the settings' own route shows them from the tenant's settings.

Examples:

```bash
cavelon kb-order settings show
cavelon kb-order settings show --json
```

### cavelon kb-order settings set

Change the KB order settings: retrieval sources, callback targets and defaults (preview first; a person confirms).

**changing** · MCP tool: `kb_order_settings_set`

```text
cavelon kb-order settings set [options]
```

Changes only what is named and keeps the rest; sends the version the settings were read at, so a change made meanwhile is refused. A person sets a callback target's signing secret in the Admin and supplies retrieval.token in the source integration. --default-answer names a chat solution by slug; a profile's managed step harness cannot answer. The sign-in gate changes with kb-order gate. Needs a recent instance (order_settings in its capabilities); an older one keeps these settings in the tenant's, which the kit does not change. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--retrieval-source <name>=<url>` | Add or change a source the instance fetches ordered documents from. Repeatable. | yes |
| `--remove-retrieval-source <name>` | Remove a retrieval source. Repeatable. | yes |
| `--callback-target <name>=<url>` | Add or change a target the instance reports orders to. Repeatable. | yes |
| `--remove-callback-target <name>` | Remove a callback target. Repeatable. | yes |
| `--default-profile <slug|none>` | The profile an order without one uses; none clears it. | yes |
| `--default-answer <solution|none>` | The solution that answers a profile without its own; none: the tenant's default. | yes |
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order settings set --retrieval-source dms=https://dms.example.com/files/
cavelon kb-order settings set --default-profile court-files --default-answer court-chat
```

### cavelon kb-order gate set

Switch the KB order sign-in gate on with a claim path; chosen profiles move to source_system (preview first; a person confirms).

**changing** · MCP tool: `kb_order_gate_set`

```text
cavelon kb-order gate set <claim> [options]
```

The tenant-wide gate selects the ordered collection from the source system's signed claim. It applies to Chat and, on instances with reader assignment on KB routes, to signed readers of those routes. Key-only reads retain the route's key access. Tenant end-user sign-in enforcement is a separate setting. The kit sends the gate and compatible access modes for chosen profiles in one write. The preview says how many ordered collections switch. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Argument | Description |
|---|---|
| `claim` | Where the signed sign-in carries the collection's external reference (a claim path). Required. |

| Option | Description | MCP |
|---|---|---|
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order gate set external_refs
```

### cavelon kb-order gate off

Switch the KB order sign-in gate off; profiles on source_system take the access you name (preview first; a person confirms).

**changing** · MCP tool: `kb_order_gate_off`

```text
cavelon kb-order gate off [options]
```

The tenant-wide gate selects the ordered collection from the source system's signed claim. It applies to Chat and, on instances with reader assignment on KB routes, to signed readers of those routes. Key-only reads retain the route's key access. Tenant end-user sign-in enforcement is a separate setting. The kit sends the gate and compatible access modes for chosen profiles in one write. The preview says how many ordered collections switch. The change is tenant-wide and live, so a person confirms it, in YOLO mode too. A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the confirm in their own terminal.

| Option | Description | MCP |
|---|---|---|
| `--access <mode>` | The access chosen profiles take: tenant or groups. | yes |
| `--groups <a,b>` | The reader groups for --access groups. | yes |
| `--profile <slug>=<mode>` | One profile's access: &lt;slug&gt;=tenant or &lt;slug&gt;=groups:&lt;a,b&gt;. Repeatable. | yes |
| `--confirm [<token>]` | Make the change; without it the command previews it and changes nothing. In a person's terminal the flag alone confirms; run by a coding agent, `--confirm <token>` with the token its preview printed (the bare flag only shows the preview there, exit 5). | yes |

Examples:

```bash
cavelon kb-order gate off --access tenant
cavelon kb-order gate off --profile court-files=groups:judges --access tenant
```
