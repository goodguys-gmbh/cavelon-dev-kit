# The Dev-Kit

> Install the dev-kit, choose a tenant and build a Solution, a Framework API application or a combination of both.

Use the Cavelon dev-kit to develop a Solution, work with the [Framework API](#framework-api) in your own application, or combine the two. The CLI and local MCP server expose the instance's operations. The plugin guides your coding agent. See the [dev-kit README](https://github.com/goodguys-gmbh/cavelon-dev-kit#readme) for installation options.

## Installing cavelon

One line installs `cavelon` as a standalone program, without Node.js:

```bash
# macOS and Linux
curl -fsSL https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.sh | sh
```

```powershell
# Windows, in PowerShell
irm https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.ps1 | iex
```

With Node.js 20.3 or newer you can skip the install: put `npx -y @cavelon/cli` in place of `cavelon` in every command on this page, for example `npx -y @cavelon/cli whoami`.

## Installing from this instance

An instance can serve the dev-kit itself, at `/dev-kit/` on its own address, for machines that reach neither GitHub nor npm. Whether yours does is up to its operator. When it does:

- the **Personal access tokens** page shows **Install the dev-kit from this instance**, and the **Use with the dev-kit** panels install from the instance instead of GitHub;
- `https://cavelon.example.com/dev-kit/` (with your instance's address) lists the releases it serves. The one marked latest is the newest that fits this instance's version.

The installer takes `cavelon` from the instance when `CAVELON_DOWNLOAD_URL` names the release's `bin` folder, and checks it against `checksums.txt` from the same folder, as it does from GitHub:

```bash
# macOS and Linux
curl -fsSL https://cavelon.example.com/dev-kit/latest/bin/install.sh | CAVELON_DOWNLOAD_URL=https://cavelon.example.com/dev-kit/latest/bin sh
```

```powershell
# Windows, in PowerShell
$env:CAVELON_DOWNLOAD_URL = 'https://cavelon.example.com/dev-kit/latest/bin'; irm https://cavelon.example.com/dev-kit/latest/bin/install.ps1 | iex
```

Each release there is also the kit's signed offline bundle, `cavelon-bundle-<version>.tar.gz`, beside its Sigstore signature. It carries the plugin for Claude Code and Codex, the skills for other agents, and an MCP entry that starts the installed `cavelon` instead of `npx`. Without GitHub, install the plugin from it, then let `setup` find it:

```bash
curl -fsSLO https://cavelon.example.com/dev-kit/0.1.13/cavelon-bundle-0.1.13.tar.gz
tar -xzf cavelon-bundle-0.1.13.tar.gz
claude plugin marketplace add "$PWD/cavelon-bundle-0.1.13"
claude plugin install cavelon@cavelon-dev-kit
cavelon setup --instance https://cavelon.example.com
```

Keep the unpacked folder: the coding agent reads the marketplace from there. The kit's [offline bundle guide](https://github.com/goodguys-gmbh/cavelon-dev-kit/blob/main/docs/offline-bundle.md) explains verifying the signature yourself and installing in Codex and the other agents. The instance checked the signature, and every file against the bundle's manifest, before it served them.

## Logging in

The kit signs in with a [personal access token](/docs/administration/personal-access-tokens), never with your password:

1. Open the user menu, choose **Personal access tokens**, then **Create token**. **Builder** is preselected, the least that covers building and testing a solution; [Which ceiling?](/docs/administration/personal-access-tokens#which-ceiling) explains the others. Tick **May activate** only if this token may put solutions live.
2. After **Create token**, the dialog shows the token once and, under **Use with the dev-kit**, the commands for this instance, each with a copy button: the installer lines above, then

   ```bash
   cavelon setup --instance https://cavelon.example.com
   cavelon login --instance https://cavelon.example.com
   cavelon whoami
   ```

   and the first of them with `npx -y @cavelon/cli` in place of `cavelon`, for people who have Node.js and don't want to install anything.

3. Run them in your own terminal, not in the coding agent's chat. `setup` finds your coding agents (Claude Code, Codex, Cursor, VS Code with GitHub Copilot, Gemini CLI, Kiro), shows what it will change, sets them up for Cavelon and logs you in. `login` alone only logs in, and `whoami` checks the login. Both ask for the token; paste it there. The kit keeps it in your system's credential store, and your coding agent never sees it.

The dialog fills in this instance's address. For a token limited to one tenant, the `login` line adds `--tenant` with that tenant's slug, and for a platform operator's token the slug of the tenant you have open.

## Framework API

[Download the Framework examples](/api/v1/docs/framework-examples.zip) for this server version. Extract the ZIP into an empty folder, open `index.html` and run `python3 -I -B -S verify.py` with Python 3.11 or newer. The first check works offline. The archive includes the API reference and Python examples. Install the CLI separately. [Developer guide (PDF)](/api/v1/docs/framework-guides/Cavelon-Framework-Developer-Guide.pdf) [Visual guide (PDF)](/api/v1/docs/framework-guides/Cavelon-Framework-Visual-Guide.pdf)

The Framework API lets your backend use individual Cavelon services over HTTP. Your application decides which steps to run, when to call a Solution and where the result goes. Start with a test tenant and synthetic data.

| What you want to build | Where to start |
| --- | --- |
| Framework only | Use your own application folder. Try one document conversion. You do not need a Solution, webhook or Solution package. |
| Framework with a Solution | Start with the same conversion. Delegate the steps that need a shared workflow to a Solution. Keep both sets of tests in the same repository. |
| Solution only | Use the [existing Solution workflow](#bringing-a-solution-into-a-repository). No Framework key is required. |

### 1. Start locally

[Install the kit](#installing-cavelon). In a closed network, [install from this instance](#installing-from-this-instance). Check `cavelon init --help` for `--framework`. If it is missing, skip the project commands below and use the HTTP examples in steps 2 and 3. Your installed kit and the instance can have different capabilities.

With Framework project support, start in an empty application folder. These commands work offline.

```bash
cavelon init --framework
cavelon validate
cavelon framework test --json
```

Look for `framework/app.mjs`, `framework/invoices.json` and `framework/cavelon-invoices.json`. The example works in integer cents. Expect ten correct decisions for B and zero Solution runs. The result is marked `simulated`. This checks the fixtures and comparison rules. It does not execute your application, convert a file or contact a Solution.

### 2. Check the target

[Sign in](#logging-in) with your personal access token. Check the tenant before trying a call.

```bash
cavelon whoami
cavelon api list --tag Framework
cavelon api describe framework_doc2md
```

Look for the conversion operation, its file input and the required scope. If the list is empty, describe the operation by name. An older catalogue can lack the tag. See [tenant checks and MCP equivalents](/docs/reference/framework-overview) to check availability, limits and model settings.

### 3. Make a first conversion

Ask a settings manager for an expiring **Framework · Document to Markdown** key with scope `framework.tools.doc2md`. Store it in the application backend. Follow [the conversion example](/docs/reference/framework-tools) with a sample PDF or DOCX. Check for HTTP 200, readable text and the expected invoice number and total. On HTTP 415, check the file type. A scan sent directly to the OCR endpoint uses a separate OCR key.

If `cavelon api --help` lists `--framework`, you can also try the call from the kit. Put a synthetic DOCX named `invoice.docx` in the project folder. Run these commands in your own terminal. Enter the service key only at the hidden prompt. Look for the invoice number and total in the returned text.

To store Framework service keys and signed proofs with the kit, you need an available, unlocked system keyring. The kit has no file fallback for these credentials. If the kit reports that the keyring is unavailable, start or unlock the keyring and unset `CAVELON_CREDENTIAL_STORE=file`. Direct HTTP calls use the credentials supplied by your application and work independently of the kit's keyring.

```bash
cavelon framework login framework.tools.doc2md
cavelon api --framework framework_doc2md --file file=invoice.docx
cavelon framework logout framework.tools.doc2md
```

The last command removes the local grant for this account and tenant. It does not revoke the key on the server. With dev-kit 0.2.20, use the personal login for discovery and the HTTP example for execution. Using a service key for personal login can return HTTP 403 while the kit reads instance information. Keep keys, webhook secrets and signed user tokens out of commands, prompts and source files.

For MCP, use `init` with `framework: true`, then `validate` and `framework_test` in the same folder. After a person sets up local access, use `api` with `framework: true` and the operation name. Review the target, file and operation before confirming a preview. An agent's terminal may only show a preview and ask you to run the call yourself.

### 4. Choose the next operation

| Task | What to provide |
| --- | --- |
| [Search and open a passage](/docs/reference/framework-search) | A search key bound to the collection and a signed reader token for each request. Reopen the returned version and compare the text. |
| [Deliver a collection](/docs/reference/framework-orders) | An enabled tenant, a delivery key bound to your source and profile, and the complete source data. Read the accepted order before retrying. |
| [Read a Solution result or attachment](/docs/reference/framework-runs) | A run key bound to the Solution and a signed assertion for the person. The run ID alone grants no access. |

### Combining a Solution with Framework calls

With Framework project support, keep the same folder. Check the tenant and find the existing Solution in `cavelon harness list`. Replace `invoice-pilot` with its exact slug. An unknown name can create a new draft.

```bash
cavelon init --harness invoice-pilot
cavelon pull
cavelon validate
cavelon framework test --json
```

Expect simulated run counts of 10 for A, 0 for B and 6 for C. To start from an existing Solution checkout instead, run `cavelon init --framework` there. Keep application code outside `package/`. Older kits can use the [Solution workflow](#bringing-a-solution-into-a-repository) in a separate subfolder.

Test the actual Solution in a test tenant. Configure a synchronous response and use a separate webhook secret. Keep the application key for conversion. Run the application with real test documents and compare its decisions with the recorded Solution runs.

For example, compare invoice and order amounts in integer cents. Close matching invoices locally. For a known order, send only the reference, a stable event ID and the signed difference to the Solution. A missing total also needs review. Send `null` for the difference and keep an unknown order reference for manual review. Configure webhook idempotency using the event ID. After a lost response, reconcile the original event before retrying.

In the ten-invoice example, expect four local matches, three differences and three missing totals. The combined path starts six Solution runs. A repeat of the same event must not start another run.

### Look up all ten operations

```bash
cavelon api describe framework_doc2md
cavelon api describe framework_ocr
cavelon api describe search_knowledge_base
cavelon api describe open_framework_passage
cavelon api describe place_order
cavelon api describe get_order_by_ref
cavelon api describe submit_order_item
cavelon api describe get_order_preparation
cavelon api describe framework_read_run
cavelon api describe framework_read_artifact
```

## Bringing a solution into a repository

On the **Solutions** page, the selected solution's card has **Use with the dev-kit**. It shows the installer lines, then the commands for this instance, the tenant and that solution, each with a copy button, and the `npx` alternative:

```bash
cavelon setup --instance https://cavelon.example.com
cavelon login --instance https://cavelon.example.com
cavelon init --instance https://cavelon.example.com --tenant alpen-desk --harness expense-approval
cavelon pull
```

`setup` or `login` is needed once per instance. Run `init` and `pull` in an empty folder: `init` records the instance, tenant and solution in `cavelon.yaml`, and `pull` writes the solution's package into the folder. The tenant goes by its slug, which the kit resolves for every kind of token; the panel shows the tenant's ID beside it, to copy for an older kit.

The import preview counts canvas-note additions, edits and removals, including a change that touches only `package/canvas_notes.yaml`. Notes are replaced within the target solution or the solutions declared by the package, in both import modes. An explicit `canvas_notes: []` removes notes in that scope; omitting the section keeps them. An empty graph fragment that names no solution does not clear the tenant's notes. An explicitly empty section in a full-configuration restore does. Reordering unchanged notes produces no changes.

### Configuring citations for an answer

With **Source citations** enabled, write your citation prompt for references in the answer text. The platform writes the sources list from the retrieved evidence. For numbered inline citations, ask the agent to copy the `[n]` from each document search result it uses. The platform renumbers the references and list together in order of first use. Check the completed answer with synthetic fixtures that include two pages with the same title and a page found by more than one search. [Persona citation policy](/docs/concepts/personas#citation-and-image-policy)

## Changes you confirm

A change that reaches live traffic or the whole tenant waits for your yes, also when your coding agent runs the kit: making a solution the default route, activating one that a channel or trigger reaches, deactivating one, an import with `--include-tenant-wide`, deleting a variable, binding or changing a trigger's execution identity, and creating, changing or deleting a database query, an import that creates or changes one included. The kit shows you what would change and asks you, in your coding agent's dialog or in your own terminal; the kit does not let your agent answer for you. The instance binds the confirmation as well: such a change from a personal access token carries a confirmation that names exactly this change and lasts 10 minutes. The instance does not see your answer, so the kit is what asks you ([how it works](/docs/reference/api-endpoints#changes-a-person-confirms)). If a change is refused with `confirmation_required`, update the kit, or make the change yourself in the Admin. Working on a draft that nothing reaches needs no confirmation.

## Choosing an agent's model

An agent's `llm_model` must be an active model in the target tenant's model registry. A package written elsewhere, an example package included, can name a model this instance's tenants don't have, and its import preview then blocks with `model_not_in_registry`. `cavelon models list` shows the models the tenant has; put one of those in `llm_model`, or add the model under **Settings › Models** ([Model Registry](/docs/administration/model-registry#registered-models)).

When testing an agent or workflow against a Responses model, check the run status before using its output. A provider cancellation ends the run as `cancelled`, including in a nested agent, a decision tool or the final answer written at the turn limit. A standalone decision evaluation returns `outcome: cancelled` with no answers. A tool request in the cancelled response does not execute. Earlier actions can already have taken effect, so check the run trace before starting a new run. An output limit (`max_output_tokens`) can still yield a cut-off answer.

If a Chat Completions provider drops long answers in workflow agent steps, enable **Always stream** on the target tenant's model under **Advanced request settings**, or set `always_stream: true` through the Model Registry API. The step waits for the full answer, and its timeout includes the wait for response headers and the full stream. Solution packages reference the tenant's model by ID. Full-configuration packages carry `always_stream` in `model_registry`, and an older package that omits it keeps the destination setting. [Model Registry guidance](/docs/administration/model-registry#long-answers-that-the-provider-drops)

In the Harness Architect's system tenant, `cavelon models list` still shows the
installed models. Registry writes return HTTP 409 with
`architect_model_follows_owner_choice`, including before the first platform model
choice. A package preview reports that code if the import would write its
`model_registry` or `model_role_defaults` sections. Omit those sections to
apply other changes. A Platform Owner can select the Architect's model under
[Configure › Defaults](/docs/administration/platform-defaults#harness-architect-model).

`temperature` is optional. A reasoning model on OpenAI, Azure or Anthropic receives no temperature at all. Set the reasoning level instead: `model_settings_extra.reasoning_effort`, `low`, `medium` or `high` (or another level the model's registry entry declares). It is the agent's **Reasoning effort** in the editor. The package schema describes `reasoning_effort` under `model_settings_extra`, which also passes a provider's own settings through. A level the model's registry entry does not declare blocks the import preview with `reasoning_level_not_declared`, which names the levels the model declares.

## How the kit picks the tenant

A personal access token can reach several tenants, and the kit picks the one to work in by itself where it can:

- A token limited to one tenant (**Tenants** on the token form) acts there. No `--tenant` is needed, though the dialog names it anyway.
- A token that reaches several tenants: `setup` and `login` list them, and you choose by number or name. Without a terminal, `login` stores the token and prints one `cavelon use <tenant>` line per tenant; in CI set `CAVELON_TENANT`.
- A platform operator's token works in any tenant you name, one at a time, and in none you don't: without a tenant it is in Platform mode, which it may enter only with **Allow Platform mode**. `setup` and `login` ask for part of the tenant's name.
- `--tenant` and `cavelon use` take a tenant's name, slug or ID. Switch the tenant later with `cavelon use`.

A tenant API key (`cbp_…`) belongs to one tenant and never needs a tenant.

## Where IDs and slugs are

The kit and the API name a tenant by its ID or slug and a solution by its slug or ID. Each is shown with a copy button:

| What | Where |
|---|---|
| The open tenant's ID and slug | The tenant switcher in the header: open it, and the bottom of the menu shows both |
| The tenant's ID and slug | **Settings**, under the page title |
| The tenants of a token, each with its slug (or its ID where the slug is not known yet) | **Personal access tokens**, in the token's row |
| Any tenant's ID and slug (operators) | **Platform › Tenants**: in each row, without opening it, and in the tenant's detail panel |
| A solution's slug and ID | **Solutions**: on the selected solution's card, in each row of **All solutions**, and the slug in the solution's **Edit** panel |

A solution's slug is what `cavelon pull --harness <slug>` takes; it also appears in the address bar as `/solutions/<slug>/…`.

### When publication reports unknown setup

Review the draft's [solution setup check](/docs/concepts/harnesses#solution-setup-check) and look for the package or catalog version that supplied it. Installing a library solution creates a separate solution with its own setup check. The Dev Kit uses a personal access token, so publication through the kit requires resolving blockers. If a reviewed legacy solution still has an unknown source, a Platform Owner or tenant owner with override permission can use **Publish despite unmet checks** in the Admin and record a reason for that release.
