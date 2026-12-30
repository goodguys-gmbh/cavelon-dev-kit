# Cavelon dev-kit

Build, test and ship Cavelon solutions from a git repository, with your coding agent, instead of clicking
through the Admin.

- **`cavelon`** is a command-line tool and a local MCP server. It previews and
  imports solution packages, uploads knowledge, runs test suites, reads traces
  and activates solutions. It learns each instance's API, package schema, error
  codes and docs from what the instance publishes. On older instances, it
  uses the published contracts and reports unavailable operations.
- **Database limits**: `cavelon db instance` and `cavelon limits` show the
  tenant's connection/query caps and counts where published. An operator can
  set a tenant override in Platform mode; see [Database limits](docs/limits.md#database-connections-and-queries).
- **Database connector updates (0.2.4)**: test edited SQL before apply with
  `db test-run <slug> --draft`, manage saved queries with preview and personal
  approval, and configure public SSH/Kerberos/redirect settings. See
  [Connect a database](docs/connect-a-database.md) for supported instance contracts.
- **KB orders and profiles (0.3.0)** – use `cavelon kb-order` to track
  document preparation and preview [profile changes](docs/document-processing.md#configure-a-kb-order-profile)
  before confirming them.
- **The Cavelon plugin** adds four skills that teach the agent the development
  loop, and the `cavelon` MCP server. Claude Code and Codex install it from this
  repository, Gemini CLI as an extension, and each release carries it as a
  package for Cursor, VS Code with GitHub Copilot and Kiro. `cavelon setup`
  installs it for you, or gives those agents the same skills and server in
  their settings. [One install page per client](docs/install/README.md).

Your token stays with you. `cavelon` accepts it at a hidden prompt or on
standard input, and keeps it in your system's credential store or a private
local file when the store is unavailable. Your agent never sees it.
The kit also refuses token login from recognized agent shells before
reading input. Log in from your own terminal; see [the login guide](docs/getting-started.md#2-log-in).
Solution-owned files and directory links must stay inside the solution, separate
from the kit's login and cache; see [local file safety](docs/security.md#files-on-your-machine).

> [!NOTE]
> **Version 0.5.0** adds standalone and mixed Framework projects and aligns
> CLI and MCP with the ChatFlow 2026.12.10 source for the full feature set
> (`78498ad556c2e01fa2285d0e4f23e8cd34bda668`). See the
> [upgrade notes](CHANGELOG.md#upgrading-from-040) for changes to confirmation
> tokens, exit codes, JSON output and how `init` checks the existing target.
>
> **Updating an existing install?** Run the installer below again and answer
> **yes** to updating Cavelon plugins and skills. At the YOLO question, Enter
> keeps your current choice. Then restart your coding agent. If you update
> through Homebrew, npm or PyPI, run `cavelon setup --update` afterwards.
> Run it inside a solution to refresh that folder too; other solution folders
> need their own `cavelon init --update`.
>
> Still on 0.1? Use [Upgrading from 0.1 to 0.2](docs/upgrading-to-0.2.md).
> Earlier feature announcements are in the [changelog](CHANGELOG.md).
>
> **Coding-agent support:** [Cline](docs/install/cline.md), [Kilo](docs/install/kilo.md),
> [Goose](docs/install/goose.md), [OMP](docs/install/omp.md),
> [OpenCode](docs/install/opencode.md), [Pi](docs/install/pi.md) and
> [Qwen Code CLI](docs/install/qwen-code.md). Each gets native setup and all
> four skills. Guarded changes use a fresh client dialog where qualified,
> otherwise your own terminal. See the [qualification matrix](docs/coding-agent-qualification.md)
> for pinned versions, tested surfaces and limits.
> Linux person checks cover native dialogs in OpenCode, Pi, Kilo, Goose and OMP,
> and the person's own terminal for Qwen and Cline.
> All seven released CLI runtimes have [native platform workflow checks](CONTRIBUTING.md#released-coding-client-runtimes);
> these scripted fixtures leave human UI qualification separate.
> A [portable supervisor fixture](docs/person-approval-qualification.md) prepares
> actual-person checks on other hosts and exports separately labeled evidence.

## Framework API

The [Framework API guide](docs/framework-api.md) covers standalone
applications and projects that also use Solutions. The instance hosts the
API and controls access. The [offline handbook and examples](docs/framework-examples.zip)
are also included in the offline bundle. Extract the ZIP and open `index.html`.

Download the [Visual Guide (PDF)](docs/Cavelon-Framework-Visual-Guide.pdf?raw=1)
for an overview of the architecture or the
[Developer Guide (PDF)](docs/Cavelon-Framework-Developer-Guide.pdf?raw=1)
for integration instructions and examples.

With the 0.5.0 CLI installed, try ten synthetic invoices in an empty folder.
The standalone example runs offline and needs no login.

```sh
cavelon init --framework
cavelon validate --offline
cavelon framework test
```

The example writes only `framework/`. The standalone test compares ten
converted texts locally (B). To add a Solution later, sign in with
`cavelon login` and run `cavelon init --harness <slug>` in the same folder.
Choose an existing slug or deliberately create a draft with a new name.
In an existing Solution, run `cavelon init --framework` to add the example,
then `cavelon validate` and `cavelon framework test` to compare three paths
with 10, 0 and 6 simulated runs. The guide covers the ten operations,
scoped service credentials, MCP and calls from a Node.js application.

## Five-minute start

You need a Cavelon instance with personal access tokens turned on, and a coding
agent: Claude Code, Codex, Cursor, VS Code with GitHub Copilot, Gemini CLI,
Kiro, OpenCode, Pi, Qwen Code CLI, Cline, Kilo, Goose or OMP. Provision that
client, and the model it uses, first. The standalone
Cavelon tool needs no Node.js or administrator rights.

Three steps: **install `cavelon`** on your computer once, **connect your coding
agents** to it, then **build** in your agent.

### Step 1 · Install `cavelon` on your computer

> [!NOTE]
> **Once per computer.** This installs the `cavelon` tool itself, nothing in
> your coding agents yet; that is step 2. Pick one way: each installs the same
> `cavelon` into your own user folder, without administrator rights.

**One line, nothing else needed** (recommended). On macOS or Linux, in Terminal:

```bash
curl -fsSL https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest/download/install.ps1 | iex
```

The line downloads the `cavelon` built for your system from this repository's
latest release, checks it against the release's checksums, puts it into
`~/.local/bin` (on Windows, `%LOCALAPPDATA%\Programs\cavelon`), adds that folder
to your `PATH` if it is not there yet, and says what to do next. Open a new
terminal so it finds `cavelon`.

**With Homebrew** (macOS, Linux):

```bash
brew install goodguys-gmbh/cavelon/cavelon
```

**With Python** (macOS, Linux, Windows), through uv or pipx:

```bash
uv tool install cavelon      # or: pipx install cavelon
```

`uvx cavelon` runs it without installing anything, which suits CI and cloud
agents. Python is only needed for the install: `cavelon` itself runs without it.

**With Node.js** 20.3 or newer:

```bash
npm i -g @cavelon/cli
```

Or run it without installing: type `npx -y @cavelon/cli setup` in step 2, and wherever these docs write `cavelon`, write `npx -y @cavelon/cli`.

`cavelon --version` names the way you installed it and the command that
updates it. [Installation](docs/installation.md) has the details for each way,
and how to remove it. Where machines reach neither GitHub, npm nor PyPI,
install from the signed [offline bundle](docs/offline-bundle.md) each release
carries.

### Step 2 · Connect your coding agents

> [!NOTE]
> **Adds Cavelon to the agents installed on this computer, and logs you in.**
> Run it after step 1, and again whenever you install another coding agent.

**Before you run it, have two things ready**, since `setup` logs you in at
the end:

- **Your Cavelon address**: the URL you open Cavelon at in the browser.
  `https://cavelon.example.com` stands for it throughout these docs.
- **A personal access token**: in Cavelon, user menu → **Personal access
  tokens** → **Create token**, then copy it. Tick **May activate** only if this
  token may put solutions live. Use this token, not a tenant API key: it acts
  as you, while a key is meant for CI and stays within its own tenant and
  scopes.

Then run:

```bash
cavelon setup
```

`setup` finds the coding agents on your computer, shows what it will change
for each, and asks once; Enter means yes.

- Claude Code and Codex get the Cavelon plugin through their own plugin
  command, and Gemini CLI the Cavelon extension.
- Cursor, VS Code with GitHub Copilot and Kiro get the `cavelon` MCP server in
  their user settings and the Cavelon skills in their skills folder.

It changes nothing else in those files, and `cavelon setup --remove` undoes
what it did.

Then it logs you in. Enter your Cavelon address and `setup` shows the full
address of the token page before asking you to paste the token. The token
is hidden as you paste it and is kept in your system's
credential store or in a private local file when the store is unavailable.
If the token reaches several tenants, choose yours from the list by number or
name. `cavelon setup --check` shows what is set up and working.

> [!TIP]
> **Installed another coding agent later?** Run `setup` again. It finds the
> new agent and adds Cavelon to it; you are still logged in, so it does not ask
> for a token again. Then restart that agent.
>
> ```bash
> cavelon setup                    # every agent it finds; the ones already set up stay set up
> cavelon setup --agents cursor    # or only the ones you name: claude, codex, cursor, copilot, gemini, kiro,
>                                  #   opencode, pi, qwen, cline, kilo, goose, omp
> cavelon setup --check            # what is set up and working, for each agent
> ```

**Updating later.** Update `cavelon` the way you installed it
(`cavelon --version` names the command). The one-line installer also asks
whether to update your agents' Cavelon plugins and skills, and whether to
enable YOLO for new agent sessions. Answer yes to the first to update those
too; at the YOLO question, Enter keeps your current choice. Restart your agent
afterwards. Generated MCP entries update with the setup. For other installation
methods, run `cavelon setup --update` after updating the CLI. It also offers the
YOLO choice in your terminal. On first installation, `cavelon setup` offers it after
guided login. If run inside a solution,
this also refreshes its generated setup and copied skills; other repositories
need their own `cavelon init --update`. The 0.5 release uses a new MCP pin.
Update custom pins and CI ranges separately. See
[Moving to a new minor version](docs/installation.md#moving-to-a-new-minor-version).

Unattended installer updates need `--update-agents` (PowerShell: `-UpdateAgents`,
or `CAVELON_UPDATE_AGENTS=1` when piping to `iex`) to refresh agent files;
non-interactive runs keep choices you did not specify.

### Step 3 · Build your first solution

Open an empty folder in your agent and describe what you need, for example: *"Build a Cavelon solution that answers our customers' questions from
the FAQ pages in ./faq, and test it."* Restart the agent first if it was open
during step 2.

The agent creates the solution (`cavelon init`), writes the package and the
tests, previews and imports them into a test environment, and runs the tests.
It stops and asks you before anything reaches production or goes live.

### Doing it yourself

Everything `setup` does, you can do by hand, and every step of the loop is a
command you can type.

**Log in** in your own terminal (not in the agent's chat):

```bash
cavelon login --instance https://cavelon.example.com
cavelon whoami
```

`login` prints the address of the personal access token page
(`/account/access-tokens`) before asking you to paste the token. Sign in there
in your browser and create a token for the tenant you want to use. `login`
checks the token and finds the tenants it reaches. With one, it uses it and
says so. With several, it shows them as a numbered list:
type the number, or part of the tenant's name. An operator's token that reaches
every tenant asks for part of the name and searches. `--tenant` takes a name,
slug or id if you want to name it straight away:

```bash
cavelon login --instance https://cavelon.example.com --tenant "Acme Support"
```

Later, `cavelon use` lets you choose another tenant from the same list, and
`cavelon tenant list` shows each tenant's name, slug and id.
An older Cavelon instance does not tell a token which tenants it reaches; there
`login` asks for `--tenant <tenant-id>` when it needs one (an operator copies
the id in **Platform › Tenants**).

Where nothing can ask for it, in CI or for an agent that runs unattended, a
person pipes the token in from a secret store with `--token-stdin`; it is never
an argument:

```bash
op read op://dev/cavelon/token | cavelon login --instance https://cavelon.example.com --token-stdin
```

Without a terminal there is nobody to choose a tenant: a token for several
tenants is stored, and `login` prints one ready `cavelon use <tenant>` line per
tenant to run next (exit 2). Pass `--tenant` to choose up front.

In CI, setting `CAVELON_URL` and `CAVELON_TOKEN` from the CI system's secrets
works too ([Security](docs/security.md)).

**Set up an agent** with its own commands instead of `setup`
([Install the kit in your coding agent](docs/install/README.md): Claude Code,
Codex, Cursor, VS Code with GitHub Copilot, Kiro, Gemini CLI, cloud agents and
CI), or for one solution
only, in its folder, with `cavelon init --agents`
([Agents without a plugin](docs/installation.md#agents-without-a-plugin)).

**Start a solution** in an empty folder:

```bash
mkdir support-faq
cd support-faq
git init
cavelon init
```

`init` asks which of the tenant's solutions this folder holds, or the name of a
new one, and writes the tenant's and the solution's slugs into `cavelon.yaml`.
To answer up front, name them: `cavelon init --tenant "Acme Support" --harness
"Support FAQ"` (a name, slug or id each).

Then let your agent write the package files, bring an existing solution in
with `cavelon pull`, or copy `package/`, `tests/` and `seeds/` from an example:
[`examples/support-faq/`](examples/support-faq/) (one agent answering from a
knowledge base) or [`examples/expense-approval/`](examples/expense-approval/)
(a pipeline with a router and an approval by a person).

**Work in the loop**, yourself or through your agent:

```bash
cavelon validate                                # the files against the instance's package schema
cavelon apply --env test                        # a preview and its id; nothing changes yet
cavelon apply --env test --confirm <preview-id> # import exactly what was previewed
cavelon kb upload seeds/faq --kb "Support FAQ" --wait
cavelon test run --wait --timeout 5m
cavelon trace <run>                             # why a case passed or failed
cavelon trace <conversation-id> --kind conversation --trace <trace-id> --export trace.json  # original export + manifest
cavelon activate                                # through the readiness gate, never by force
```

An agent may preview and confirm an ordinary draft within your requested work
without asking again in chat. `cavelon --yolo apply --env test` also combines
those technical steps for an eligible draft. For agent tools, select YOLO in
the installer, or run `cavelon setup --mcp-mode yolo --yes`, then restart your
agent. It starts the tools automatically with your personal startup mode.
Critical changes still ask once. See
[Confirmations and YOLO mode](docs/confirmations.md) for scope and limits.

The [getting-started tutorial](docs/getting-started.md) walks through all of
this with the ready-made example in [`examples/support-faq/`](examples/support-faq/).

**Several solutions in one repository.** Keep each solution's
`cavelon.yaml`, `env/` and package in its own folder. An MCP session opened at
the repository root selects that folder with `solution_dir` on each tool call,
including preview and confirmation. `harness` names the solution on the
instance; it does not select local files. Guarded imports still ask for your
fresh answer. [MCP folder selection](docs/mcp.md#several-solutions-in-one-repository)
shows the calls; CLI commands run in the individual solution's folder.

**Next: [Building a solution with a coding agent](docs/coding-agents.md).** How
to brief the agent, what it shows you at each step, what it leaves to you, and
how to review and test its work.

## Documentation

| Page | What it covers |
|---|---|
| [Installation](docs/installation.md) | the one-line install, Homebrew, PyPI (uvx, uv, pipx, pip), npx and npm, `cavelon setup`, the plugin in Claude Code and Codex, other agents, updating, uninstalling, Windows/macOS/Linux, proxies |
| [Upgrading from 0.1 to 0.2](docs/upgrading-to-0.2.md) | the new release-line pin, what the version does not certify, and the steps for the CLI, agents, solution repositories, CI and offline machines |
| [Install pages](docs/install/README.md) | one page per client, including OpenCode, Pi, Qwen Code, Cline, Kilo, Goose and OMP; install, approval scope, updating, removal and plugin packages |
| [Qualification](docs/coding-agent-qualification.md) | which clients, versions and platforms were checked how: automated, simulated or by a person, and what remains open |
| [Customer pilot](docs/customer-pilot.md) | the checklist and report template for one customer's platforms, model and network decisions, offline install and databases |
| [Solution publication](docs/solution-publication.md) | review graph drafts, publish and roll back where the instance offers it |
| [Getting started](docs/getting-started.md) | a full tutorial from an empty folder to an active solution |
| [Building with a coding agent](docs/coding-agents.md) | briefing the agent, the loop as it runs it, what stays with you, reviewing and testing its work, prompts to copy |
| [Concepts](docs/concepts.md) | instance, tenant, solution, package, environments, preview and confirm, operations, tests, activation, Platform mode |
| [Command reference](docs/commands.md) | every command with its options and examples |
| [MCP server](docs/mcp.md) | `cavelon mcp`, its tools and how agents use them |
| [Limits](docs/limits.md) | reading and changing limits, and who may change what |
| [Troubleshooting](docs/troubleshooting.md) | exit codes and error codes, with what to do |
| [Security](docs/security.md) | where the token lives, what the agent sees, what is sent where |
| [Connect a database](docs/connect-a-database.md) | public connection settings, SSH/Kerberos, Admin credentials and CA, saved and draft queries, tests and write approval paths |
| [Document processing](docs/document-processing.md) | table workbooks, privacy and names-model settings, document files, held documents and human review |
| [KB orders](docs/document-processing.md#configure-a-kb-order-profile) | configuring profiles, tracking orders and document preparation, and controlling access to collections |
| [Offline bundle](docs/offline-bundle.md) | installing without internet access: the signed bundle each release carries, its format, verifying it with cosign |
| [FAQ](docs/faq.md) | common questions |

## Exit codes

Every command uses these, so scripts, CI and agents can branch on them:

| Code | Meaning |
|---|---|
| 0 | ok |
| 1 | anything else (not found, an operation failed, a test case failed) |
| 2 | usage: unknown command or option, a missing argument, no instance chosen |
| 3 | validation failed |
| 4 | conflict or stale preview |
| 5 | needs a person |
| 6 | timed out; the work goes on, `cavelon wait` resumes |
| 7 | not authorised |
| 8 | server or network error |

Details in [Troubleshooting](docs/troubleshooting.md#exit-codes).

## What is in this repository

| Path | What |
|---|---|
| [`cli/`](cli/) | the `cavelon` CLI and MCP server (TypeScript, Node.js 20.3+), published as `@cavelon/cli` and as standalone executables |
| [`install.sh`](install.sh), [`install.ps1`](install.ps1) | the one-line installers for macOS and Linux, and for Windows |
| [`packaging/`](packaging/) | the Homebrew formula and winget manifest the release workflow writes, the plugin packages it renders (`plugins.mjs`), the PyPI wheels (`pypi/`) and the offline bundle (`bundle/`) it builds, and the macOS signing entitlements |
| [`plugin/`](plugin/) | the Cavelon plugin, the one source of every client's package: the skills, the MCP entry, and a manifest each for Claude Code and Codex |
| `.claude-plugin/`, `.agents/plugins/` | the plugin marketplaces of Claude Code and Codex |
| [`examples/support-faq/`](examples/support-faq/) | a small solution to copy and try: one agent answering from a knowledge base |
| [`examples/expense-approval/`](examples/expense-approval/) | a pipeline to copy and try: chat, agents, routers, an approval by a person, and its test suite |
| [`examples/masterloop/`](examples/masterloop/) | a [portable Masterloop](docs/masterloop.md) with two solutions, a trigger test and no agent or Sandbox |
| [`docs/`](docs/) | the documentation |
| [`contracts/`](contracts/) | snapshots of what an instance publishes, which the tests run against, and the schema of the offline bundle's manifest |

## Contributing and support

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report a
bug or ask a question in [GitHub issues](https://github.com/goodguys-gmbh/cavelon-dev-kit/issues);
report a vulnerability privately, as [SECURITY.md](SECURITY.md) says. Changes
are listed in the [changelog](CHANGELOG.md).

Licensed under the [Apache License 2.0](LICENSE).
