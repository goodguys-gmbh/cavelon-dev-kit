# Concepts

The ideas behind the kit, in the order you meet them. The
[tutorial](getting-started.md) shows them in use; the
[command reference](commands.md) has every option.

## Instance

An **instance** is one Cavelon deployment, reached at a URL such as
`https://cavelon.example.com`. Each instance publishes what it offers:

- its **OpenAPI** (every operation, with its parameters and schemas);
- **`/api/v1/meta/capabilities`**: its version, the features it has turned on,
  the package versions it accepts, and its limits;
- **`/api/v1/meta/error-catalog`**: every validation rule and API error code,
  with its meaning and how to fix it;
- the **package schema**: the JSON Schema of a solution package;
- its **docs** (`/llms.txt` and one Markdown file per page).

`cavelon` reads these and caches them per instance and version, so it knows no
entity type, field or error code of its own. The capabilities carry one
tenant's limits, so they are cached once per tenant, and offline `validate`
checks a package against its own tenant's limits. The docs index lists only the
pages the caller may read, so it is cached once per token and tenant. Both are
named by a hash, never by the tenant or the token. Only you can read the cache:
its files are `0600` in `0700` folders. A newer Cavelon on the server
works with the `cavelon` you have; `login` warns when an instance's contracts are newer
than your `cavelon` understands. `cavelon whoami` and `cavelon status` show the
instance's version.

`cavelon docs search <words>` and `cavelon docs get <page>` read the instance's
own documentation, which describes the version you are connected to. The
search ranks pages by the words of the question in their titles and summaries,
ignores stop words, looks German words for the core concepts up in English, and
lists only pages that match well; `cavelon docs get index` lists them all.

A person with a platform role reads the platform operators' pages with any of
their tokens, but only a personal access token in Platform mode may take the
actions those pages describe. Where the instance says a page is written for
the platform, and the token cannot act in Platform mode, `docs search` and
`docs get` mark the page: "Platform page: the actions it describes need a
personal access token with Platform mode; this token can read the page but
not act on it." An instance that does not say a page's audience gets no mark.

## Tenant

A **tenant** is one organisation's workspace in an instance: its solutions,
knowledge bases, tools, users, settings and limits. Everything `cavelon` does
happens in one tenant.

Which tenant, and which instance, a command uses is decided in this order,
highest first:

1. the options `--instance <url>` and `--tenant <name, slug or id>`;
2. the environment variables `CAVELON_URL` and `CAVELON_TENANT`;
3. the environment file of `--env <name>` (`env/<name>.yaml`, tenant only);
4. the nearest `cavelon.yaml`, from the working directory upwards;
5. over MCP, the tenant `use_tenant` chose for that MCP session;
6. your login, and the tenant you chose with `cavelon use`.

`cavelon login` finds the tenants your token reaches: it uses the only one, or
lets you choose from a numbered list by number or part of a name. `cavelon use`
offers the same list later. Without a terminal, both print one ready
`cavelon use <tenant>` line per tenant instead of asking, and as an MCP tool
`use_tenant` returns the tenants as choices. Over MCP, `use_tenant` chooses
the tenant for that session only and never changes the one you stored, so an
agent never moves where your own commands go. `cavelon whoami` says which
tenant a command would use and why.

`cavelon` resolves a tenant's name or slug to its id once and remembers it for
a day, for the token that resolved it: another token, or a day later, resolves
it again. When the instance refuses a request in the remembered tenant (403 or
404), `cavelon` resolves the slug again; a read then goes to the tenant the
slug names now, and a change is not sent again but refused with
`tenant_moved`, so you run it again and its preview names the new tenant.

A tenant and a solution can be named by name, slug or id wherever `cavelon`
asks for one. `cavelon tenant list` and `cavelon harness list` show all three.
A name that matches nothing is answered with the closest tenants or solutions
and the line to run for each.

An operator's token that may enter every tenant without a membership (a
personal access token without Platform mode and without a tenant allowlist)
works in any tenant you name: `login` and `use` ask for part of its name and
search, and `cavelon tenant list --search <text>` finds its slug.

An older instance does not tell a token which tenants it reaches, and it
refuses a token without Platform mode that it cannot place in a tenant on every
route without a tenant. There, name the tenant by its id:
`cavelon login --tenant <tenant-id>`, `cavelon use <tenant-id>` or
`CAVELON_TENANT`. A member's token there finds a slug only for a tenant whose
settings it may view (`settings.view`), and otherwise needs the name or the id.

A command that prints the next command to run (a `--confirm` line, the
`secrets set` lines of `apply`) prints it with the `--instance`, `--env` and
`--tenant` you gave, so it acts where the first one did.

## Solution (harness)

A **solution** is what answers your users: its agents and their prompts and
models, the skills and tools they use, the knowledge bases they search, its
triggers and its test suites. Cavelon's API calls it a **harness**, which is
why some commands and files say `harness`.

A solution is a **draft** while you build it and **active** once it is live
(see [Readiness and activation](#readiness-and-activation)); one taken out of
service with `cavelon deactivate` is **inactive**, not a draft again: it keeps
its configuration and answers no live traffic until `cavelon activate` puts it
back through its readiness gate. `cavelon harness list` shows the tenant's
solutions with their status; `harness new` and `harness clone` create drafts.

On an instance with solution publication, an active solution can also have
unpublished graph edits. `apply` reports whether it wrote that draft;
`cavelon harness publication <solution>` inspects it and `cavelon publish`
reviews publication through readiness. Live traffic keeps the published graph
until publication. Shared tenant resources retain their existing behavior.
See [solution publication](solution-publication.md) for person confirmation,
waiting runs, discarding a draft and pinned-version rollback. Older instances
keep their existing editing behavior; never infer isolation from status alone.

### Persona

Each solution has a **persona**: who the assistant is, for every agent of the
solution. Its name (`bot_name`), its voice and boundaries (`persona_prompt`),
the greeting a conversation opens with, the fallback it gives when it has no
answer, its language and the widget's copy. An agent's `system_prompt` says
what that one agent does. The persona is `package/persona.yaml`: `pull` and
`init` write every field the instance's schema lists, an unset one as a
comment with its default. `cavelon validate` warns when a greeting or fallback
is on but its text is empty (`persona_message_empty`). The instance's page
`concepts/personas` (`cavelon docs get concepts/personas`) explains the rest.

#### Response rules by role and plain language

Every agent inherits the persona's response rules. An agent's optional
`response_rules` map overrides individual rules; an absent key or `inherit`
takes the persona's rule, and `off` disables it. `{}` inherits everything.
`skip_persona: true` turns every rule off and wins over the map: use it for
structured JSON and internal pipeline agents. Leave these settings unset
for the agent answering the person.

For a consulted agent that supplies evidence to that answering agent, keep
citations and turn the other response rules off:

```yaml
# Inside the consulted agent's entry in package/agents.yaml
response_rules:
  identity: off
  citations: inherit
  images: off
  action_buttons: off
  response_style: off
  language_hint: off
  plain_language: off
```

The persona's `plain_language` sets the level for agents inheriting it:

```yaml
# package/persona.yaml
plain_language: on_request
```

`off` (the default) keeps ordinary wording; `on_request` simplifies when
asked; `auto` judges the reader once from the first messages; `lay` explains
for general readers; `expert` keeps specialist terms in clear prose. The
instance supplies DIN 8581 plain-language instructions, ASD-STE100 guidance
for technical content and email layout guidance for emails. Simplify the
person's answer, keeping intermediate evidence and structured output intact.
An agent can also override `plain_language` with a level, `language_hint`
with a language code, or `response_style` with `{preset: concise}` (also
`balanced`, `detailed`, `conversational`, `formal`).

Check `cavelon schema persona` and `cavelon schema agents` first. On an older
instance, `validate` warns `package_field_unknown` and the apply preview
lists the fields as ignored. Omitting either field on import preserves the
instance's saved value; explicitly set `plain_language: off` to disable it
or `response_rules: {}` to reset overrides. The map's values are checked by
the instance's import preview; `config_invalid` names the agent's field.
The [support FAQ example](../examples/support-faq/README.md#optional-add-a-consulted-researcher)
shows a connected consultant. Check wording with a suite: use a style judge
criterion for clarity and a report-only (`gate: false`) long-sentence
assertion on `scope: model_answer`, as the
[authoring guide](../plugin/skills/cavelon-authoring/references/response-rules.md#check-the-wording-with-a-suite)
shows, then inspect the answer and reasoning in the trace.

#### Engagement rules and fields that take effect at once

The persona's `engagement_rules` hold what a website visitor is offered
before typing: page starter questions (`starters`) and the campaigns people
usually edit in the Admin's Engagement tab: door calendars (`calendar`),
banners (`banner`) and seasonal decorations (`decoration`). Each rule has an
`id` that stays the same for its whole life, because the instance counts a
rule's results by `rule_id`. Where the instance's package schema describes the
kinds, `validate` and `fmt` check and order them like any other field; an
older schema takes any rule. Left out, an import keeps the solution's rules,
while `engagement_rules: []` removes them: the two never count as the same.

`cavelon engagement preview --page <url> --at <time>` sends the folder's rules
to the instance's read-only preview and shows the starters, the calendar's open
doors, the banners and the decoration a visitor would get there. Nothing is
stored or counted.

On an active solution, the persona's widget fields reach visitors as soon as
an import writes them, not with the next publication. The instance marks them
`x-cavelon-live` in its package schema and lists the ones an import changes in
the preview's `publication.live_fields`. An instance that publishes neither is
read as its docs describe it: the engagement rules, the greeting and the
teasers. The apply preview names these fields instead of saying that live
traffic stays on the published version. It also asks for a person's review, and
lists the rules it adds, removes or changes by id, kind and name. It warns when
rules people made in the Admin would be removed or replaced.

#### Fields the folder does not manage

`cavelon.yaml` can leave fields to the Admin:

```yaml
unmanaged:                           # pull does not write these, apply does not send them
  - /persona/widget_title
managed_kinds:                       # of this list, the folder manages only these kinds
  /persona/engagement_rules: [starters]
```

Each entry is a JSON pointer to a field inside a section. With
`managed_kinds`, `pull` writes only the rules of those kinds, asking the export
for them where it takes `engagement_rules_kinds`. `apply` sends them with
`engagement_rules_kinds`, so the import replaces only those kinds and the
campaigns edited in the Admin stay. An instance that cannot import some kinds
only would replace the whole list, so there `apply` leaves the list out and
says so. `validate` warns about a field the folder sets that it does not manage
(`unmanaged_field_set`), a rule of a kind it does not manage
(`managed_kinds_left_out`), a list the instance can only replace whole
(`managed_kinds_unsupported`), and a pointer or kind the schema does not have
(`managed_setting_unknown`).

### Default route

A tenant answers where a conversation names no solution (its chat, its widget)
with one solution, its **default route**. A new tenant's default is an empty
`default` solution, so a solution built beside it answers nobody there until it
becomes the default. `cavelon harness list` marks it (DEFAULT); `cavelon
activate` says when the solution it activated is not the default, and
`cavelon harness default <solution>` (or `activate --make-default`) makes it the
default, showing the current one first and changing it only with `--confirm`.
That changes live traffic, so a person decides it. `is_default` in
`harnesses.yaml` is not applied by an import.

An active solution that is not the default still answers a conversation that
names it: `cavelon chat "<message>" --harness <solution>` sends one message to
it and prints the answer, with the session to continue and the conversation
to trace. `cavelon deactivate` takes an active solution out of live traffic
(its status becomes `inactive`); it previews first, changes nothing without
`--confirm`, and refuses the default route until another solution is the
default.

### Chat turns and the files they carry

`cavelon chat` sends one turn and waits for the whole answer. The first turn
carries a `session_id` the kit chose. By default, a turn that is not answered within
`--timeout` (45 s as the MCP tool, which then looks up the conversation within
its 50 s) is not lost: the instance runs it to the end and stores its answer,
so sending the message again would run it twice. The `chat_turn_timeout` error
(exit 6) names the conversation, or the session to find it by, and how to read
it (`GET /api/v1/conversations/{conversation_id}`, `cavelon api
get_conversation`). A recent instance reports how a turn ended (`status`):
`chat` shows `cancelled`, `waiting` or `blocked`, and a turn reported with
status `null` as not completed (it failed or was refused, by a limit for
example), with the instance's message and `limit_error`. A cancelled turn,
stored without an answer, and a `null` one exit 1. An older instance sends no
status at all, and then the turn was answered: a missing status is not `null`.

Chat prints notices separately unless the answer already contains them.
JSON and MCP preserve `notices` beside the original `response`. If a collection
is being prepared again or its status is unclear, check
`cavelon kb-order preparations <slug>` and `cavelon kb-order preparation <ref>`
before relying on the answer. Use `--sse` (`sse: true` over MCP) to request
server-sent events. Chat collects the notices and prints the final answer
once. A timeout or disconnect can cancel a streamed turn.

`cavelon chat --file <path>` uploads a file to the turn's conversation first
and names it in the message, as the widget does. A solution sets how long a
turn waits for such a file while it is still being read in
`settings.attached_documents` of `package/harnesses.yaml`:
`wait_until_readable` (only `false` turns the wait off) and `wait_seconds`
(within the bounds the package schema publishes, 0 to 120). The instance reads
it leniently, so `cavelon validate` warns about a value it would ignore
(`attached_documents_value_ignored`) or clamp
(`attached_documents_wait_clamped`) where the instance's package schema
describes the setting. This is not the tenant's `attached_documents`
context-source limit, which bounds how much of the files reaches the model
(the instance's page `concepts/context-budgets`). On an active solution a
change goes to the draft: visitors get the published value, the Playground and
test runs the draft's. `cavelon chat` answers with the published version, as
visitors get it: it sends `source: "api"`, so the turn counts as API traffic
(the tenant's API limits and processing-step cap apply) with a personal access
token too. `--draft` (`preview_draft`) answers with the pending draft as a
Playground run instead; it needs a personal access token whose role holds
`playground.use` and is refused before sending where the draft cannot be
reached. An instance that does not publish `source` on chat takes a person's
chat as a Playground run, which answers with the draft; `cavelon chat` warns
there.

### Reading a document citation

The answer keeps the link `download:<document_id>/<knowledge_base_id>`.
On instances with passage support, `cavelon chat` can also suggest reading
the stored conversation. The instance must publish the `admin` scope for an
API key or the `conversations.view` permission for a personal credential.
Withheld operations and unknown access leave the document link as the fallback.

In conversation detail, a message's `citations[].passage` can carry the cited
chunk's `content_hash`, PDF pages, printed page labels, margin numbers and section.
Streamed source chips can also carry `passage`. The completion event and
reader history can carry a `passages` list for links. Match both URL and label.

Conversation detail returns the oldest 100 messages by default. If
`message_total` exceeds the number returned, read the next page with
`-p message_offset=100` on the same `get_conversation` call. Continue by the
number of messages returned on each page until you reach the cited turn.

Use the published operation with the reader's existing download permission:

```sh
cavelon api document_passage_for_chat -p "doc_id=$DOCUMENT_ID" -p "kb_id=$KB_ID" -p "chunk=$CONTENT_HASH"
```

Use the 16-character lowercase hexadecimal hash supplied by the citation.
The response carries `content_hash` and a list of `parts`, each with a one-based
PDF `page` and its `lines`. A successful lookup in an unpaged document can
return the hash, its section and empty `parts`. For a redacted PDF whose
conversion was not redacted, the response can include pages with empty
`parts` and no section heading.
An older citation without a hash opens the document directly. If a hash
matches multiple passages or the cited text has changed, lookup returns
404 and the document link remains usable. Resolve the passage again when opening
the current document. The Chat widget handles page jumps and highlighting.

## Package

A **package** is a solution, or a whole tenant's configuration, as one
document in the instance's package format (currently `v3`). Exporting and
importing packages is how `cavelon` reads and writes solutions: `pull` exports,
`apply` imports.

Some sections hold what the whole tenant shares rather than one solution's:
the tenant's settings (`tenant_settings`), its model list (`model_registry`)
and the others the package schema marks `x-cavelon-scope: tenant`. A
solution's `pull` leaves them out of the folder and a solution's `apply` out of
the import, so changing one solution never changes the others by the way.
`pull --include-tenant-wide` writes them, and `apply --include-tenant-wide`
imports them, for every solution of the tenant: the preview then names the
active solutions the change reaches and says to show it to a person.
An instance that does not publish `include_tenant_wide` imports them with
every solution's package; `apply` says so when the folder holds one, and
`validate` warns about such a file in a solution's folder
(`tenant_wide_section`). The tenant's full configuration always carries them.
The instance does not apply `kb_orders` (the tenant's knowledge-base order
settings) in an import into one solution, also not with
`--include-tenant-wide`, so a solution's `apply` leaves it out and warns. An
import without a target solution applies it: `apply` in a folder without a
solution, or of a full-configuration package.

### Graph references

`cavelon schema registry_entities.orchestration_nodes` lists the node types
and aliases the instance publishes with a config schema. Follow the command
beside a type, for example `cavelon schema NodeConfig_trigger_start`. In JSON
and the MCP `package_schema` tool, each `node_types` entry pairs `node_type`
with its `config` type.

`cavelon validate` checks both ends of each active `graph_edges` row.
It looks up the slug within its kind (`agent` or `orchestration`), preferring
the edge's `harness_slug`. A unique match or an unscoped node can also
resolve the reference. If several solutions use the same slug, set
`harness_slug` explicitly. Each active Trigger Start needs a `config.trigger_slug`.
Use one active start per trigger in a solution. If starts in different
solutions select the same trigger slug, check the server's import preview
for conflicts. A missing trigger list leaves the binding unchecked. A
channel's trigger stays on the instance, and a copy to another solution may
need a new binding. A handoff needs an agent in the same solution. When
both agents specify a solution, a target only in another solution is an error.

A native solution pull records a digest of its orchestration node names in
`.cavelon/pull.json`. Older pulls without that digest leave a notice for an
unresolved endpoint. The node digest never authorizes overwriting files.
An unknown orchestration endpoint is a warning that fails `--strict` only
when the list still matches and the kit can verify the
same instance, tenant ID and solution slug. Switching tenants or using a
tenant name that cannot be resolved offline leaves a notice. Unresolved
agent references, ambiguous matches and incomplete lists also get notices.
These appear in `findings` with `severity: notice` and have their own
`notice_count`. They never fail validation. When `--limit` cuts the list
short, errors come first, followed by warnings and then notices.

Review the `cavelon apply` preview even after a successful strict check.
Only when an endpoint is unresolved does the kit read a target export to
check it. This read waits up to ten seconds or the shorter timeout set by
`CAVELON_HTTP_TIMEOUT_MS`. A solution export omits inactive agents. If the
export is unavailable or omits the relevant list, check the endpoint on the
target before confirming.

Check the warnings in both the preview and the import result. Newer instances
report skipped connections in `left_out_edges`, even when the preview is ready
or the import succeeds. JSON and MCP retain that list on the preview and in
`result.left_out_edges` after import, and include each message in `warnings`.
Check the source, target, type and solution, correct the package and preview
again. Older instances can skip an edge silently. An ambiguous reference may
still bind, so use `harness_slug` to distinguish nodes with the same slug.

With `--mode replace`, an endpoint found only in the export may disappear
when its list is replaced. Include the endpoint in the list or use
`--mode overwrite`. Omitting the entire list leaves it untouched.

In previews and automatic imports, a skipped connection that matches one
local endpoint notice includes the file and line. A spelling suggestion
requires a readable target export and a report from the instance that this
endpoint is missing. The preview lists remaining notices in `notices` and
`notice_count`. The target check leaves the preview ID unchanged.
`apply --confirm` shows only the instance's messages for skipped connections.
A separate safeguard may export
after import to verify files against the target. This includes edits made
before preview and comments added afterwards. With `--allow-stale`, the kit
imports the saved preview and still checks changed files.

### Research guides in the package schema

For an answering agent that needs to choose between an overview, index
lookup and reading original pages, start with the standard guide. Check
`cavelon schema agents.research_guide` on the target. In
`package/agents.yaml`, these fields belong inside the agent entry.

```yaml
research_guide:
  enabled: true
  collection_label: manual
  document_label: chapter
  small_pages: 300
  medium_pages: 2000
  addition: Check the revision date before comparing instructions.
tool_assignments:
  - tool_slug: lookup_index
    config_overrides:
      description_addition: Look up a chapter by number first.
```

A guide object defaults to enabled. Use `enabled: false` to turn it off.
Omission keeps the target setting and leaves a new agent without a guide.
An explicit `research_guide: null` resets the target setting.
The two integer thresholds default to 300 and 2000 pages. The first is at
least 1 and the second must be larger. An agent label accepts up to 64
characters. Null inherits a binding word and an empty string restores the
platform word. The guide's `addition` and `replacement` each take up to 8000
plain-text characters. A replacement bypasses the standard guide and the
addition. Reserve it for an exceptional workflow you can maintain and test.

Prepared tool bindings in `package/tool_bindings.yaml` and assignments on
agents or skills can carry `collection_label`, `document_label` and their
`_plural` forms in `config_overrides`. The two description fields each take
up to 4000 plain-text characters. `description_addition` follows the standard
description or, exceptionally, a `description_replacement`. The latter loses
future standard improvements and triggers a validation warning. The
instance checks plain text during preview. Leave `levels_enabled` and
`guide_page_thresholds` to the platform.

The presence of `research_guide` requires format level 11, including
`null` (clear) and `{}` (use defaults). Exports omit the key for an agent
without a guide. A level-10 importer can silently ignore this key when
the manifest declares a supported level, so the kit checks the content
before import. Nonempty description edits also require level 11. Empty
`description_addition` and `description_replacement` strings leave the
minimum unchanged.

`init`, `pull` and `fmt` keep the source marker. The target publishes the
highest level it can read. A hand edit can raise the minimum even if the manifest
still says 10. Upgrade the target or explicitly request a compatible
export with `pull --format-level 10` in the source folder. Review
`manifest.left_out`. The export drops the guide, agent-wide labels and
description edits but keeps words on individual bindings.

To preview the guide without saving it, create `guide.yaml` in the
solution folder outside `package/`. Copy the guide into `settings` and
supply the effective built-in keys and overrides.

```yaml
settings:
  enabled: true
  addition: Check the revision date before comparing instructions.
bindings:
  - key: collection_overview
  - key: lookup_index
    overrides: {collection_label: manual, document_label: chapter}
  - key: read_document
profile: manuals
```

Run `cavelon kb-order guide-preview <agent-id> guide.yaml`. Omit `profile`
to use the first available profile or a neutral example. Compare
`descriptions` (standard wording) with `effective_descriptions` (the text
the agent receives after binding additions or replacements). Both maps
cover prepared collection and document tool keys. Hosted web search has
no entry. An older response with only standard text cannot verify edits.
For an unmarked POST, follow the [approval guidance](security.md).
The preview omits a warning that can appear during a run if the instance
cannot check a collection's lists. Repeat the run before drawing conclusions
about missing lists. A replacement guide skips that check.
Use `cavelon kb-order collections manuals --card-for REF` to check size
and coverage. The card's `not_read_completely` entries can include a model
timeout or a recorded ingestion-budget stop. Only wholly readable
collections yield a card. Check `kb-order status REF` for any reported
`preparation_hold`. This field describes preparation gaps while deliveries
continue. Use `kb-order findings REF` to see which reading or summary gaps
have a recorded reason.

### Reading pointers in the package schema

Check `config_overrides.max_pointer_results` on each `search_documents`
binding or tool assignment. Run `cavelon schema tool_bindings.config_overrides`,
`cavelon schema agents.tool_assignments.config_overrides` or
`cavelon schema skills.tool_assignments.config_overrides`. The last path
checks `PackageSkillToolAssignment` in the instance's package schema.
An entry in any supported list can look like this

```yaml
- tool_slug: search_documents
  config_overrides:
    max_pointer_results: 2
```

The effective limit defaults to zero. A direct assignment can override an
inherited value. Zero disables pointers. Positive values reserve no extra
slots. The effective limit is capped by `max_results` on the same binding.
The current schema accepts integers from 0 to 50. Older schemas may omit
the bounds or the field itself. With an unbounded integer field, validation
warns that negative values disable pointers.

The package diff can show that limit. The profile side stays local even in a
tenant import. `PackageKbOrderProfile.x-local-settings.reading` describes
`search_pointers` (boolean, default false). Leave `reading` out of the
package. On the destination, edit a versioned `kb-order profile` snapshot
and preview `kb-order profile save`. Changing only this switch affects
`indexes`. Review and separately approve re-preparation of existing pinned
collections to refresh the index from retained reading. Older instances can
lack either setting. Check their published schemas before editing.

### Shared rows

Tools, knowledge bases, skills and guardrails are tenant rows too: a
solution's import that changes one changes it at once for every solution that
uses it, also when the import only adds a draft. The preview names them
(`changed_tools`, `changed_knowledge_bases`, `changed_skills`,
`changed_guardrails`) and lists each active solution they reach under
"reaches active", with the published workflow steps that name a changed tool
or knowledge base. What a solution's import (without
`--include-tenant-wide`) may write is narrower on a recent instance:

- **Web sources** only into a knowledge base its package carries
  (`web_source_kb_not_in_package` otherwise), and never into a knowledge base
  that is neither in the package nor on the instance (`reference_missing`).
- **Tool bindings** always apply to the platform tool of that slug, also
  where the tenant has a tool of its own by the same name. A binding for a
  platform builtin tool sets its configuration for every solution, so a
  solution's import refuses it; a whole-tenant import (or
  `--include-tenant-wide`) carries it, which restores a full export.

A solution's export leaves out the rehearsal suites the Admin's Harness
Architect leaves behind (tagged `rehearsal`), so `pull` returns fewer suites
for a solution the Architect has tried.

### Variables and secrets

A package never contains a secret's value. It names the **variables**
(`{{var:name}}`) and **secrets** (`{{secret:name}}`) the solution needs, in
`required_variables` and `required_secrets`, and `apply` lists which of them
the target tenant has not set yet. Setting a secret takes a role allowed to
manage secrets, such as the tenant's Owner: a Builder's token cannot, and
`cavelon whoami` says whether yours may ("may set secrets"). When it may not,
`secrets set`, `activate` and `status` name who sets it instead: a tenant Owner,
in the Admin under Settings › Secrets or with their own token.

An instance can let only a person signed in to the Admin set or delete a
secret, refusing every token and key there. It says so in what it publishes
about the credential (`/meta/principal` lists both operations in
`needs_a_person`). There `secrets set` and `secrets delete` refuse before they
read a value or send anything (`secret_needs_a_person`, exit 5), and `apply`,
`activate`, `status` and `secrets list` name the Admin page, Settings ›
Secrets, instead of the command. Setting a
variable takes the same permission ("may set variables"): with a Builder's
token `variables set` is refused and names who sets it, and `apply` says so
under "needs variables".

`cavelon variables set` and MCP `variables_set` send `If-None-Match: *`
when the variable is absent and `If-Match` when the read returns a strong
ETag. When the instance enforces these preconditions, a concurrent write
can cause a conflict (exit 4). Run again without confirmation to review
the current value.

A person's terminal or a script can pass a bare `--confirm`, which uses
the state read during that invocation. A preview token also checks the
previewed value and any ETag against that read. The ETag depends on the
value, so it cannot detect deletion followed by recreation with the same
value.

On older instances that ignore these preconditions, a concurrent writer
can create or change the variable between the final read and write. The
same window applies when replacing an existing value that came without a
strong ETag. The kit warns when it encounters a weak ETag before writing.

### Outbound client certificates

For an HTTPS destination that requires mutual TLS (mTLS), a person creates a
named identity in **Admin → Settings → Client certificates** in each destination
tenant. They supply its allowed hosts and either a PEM chain and matching key
or a PKCS#12 bundle and passphrase. Upload, rotation and removal require an
Admin session with `settings.secrets.manage` or `settings.manage`. Rotate under
the same name to keep package references valid.

Run `cavelon client-certificates list` to see names, allowed hosts and expiry.
Use `cavelon client-certificates get partner_register` for the subject, issuer,
serial number and SHA-256 fingerprint. Both reads take `settings.view` or
`tools.view` and warn about certificates that expire within 30 days.

Put only the name in the package, for example `client_certificate: partner_register`.
The configuration path depends on where the request originates.

| Outbound request | Field in the package |
|---|---|
| Webhook tool or remote MCP tool | `tools[].webhook_config.client_certificate` |
| Trigger callback | `registry_entities.triggers[].config.output.client_certificate` |
| Output node callback | `registry_entities.orchestration_nodes[].config.delivery.client_certificate` or `config.client_certificate` for flat configuration |

An output node with a `delivery` object reads its certificate there, even when
its flat configuration also names one.

The destination must be HTTPS and its host must be allowed for that certificate.
Remote MCP uses SSE or Streamable HTTP. MCP discovery and webhook schema
discovery take the name as `client_certificate` in the request. Configured MCP
discovery takes the saved tool's slug. Use `cavelon api list --search discover`
and `cavelon api list --search webhook_schema` to find the operations on your
instance. Discovery with a certificate requires the operation's published JSON
request schema to declare `client_certificate`. If an older instance omits
the field, the kit refuses the request before preview or send. Discovery
without a certificate remains available on that instance.

Certificate upload has no custom server CA field. The published
egress IP list is part of the database connector interface.

Online `validate` checks referenced names against this tenant's metadata.
A missing name produces a warning with the package location. The import preview
blocks on it and groups the reference paths under
`target_needs.client_certificates` with the Admin setup step. Provision the
name and allowed hosts, then preview again. Certificate authentication requires
package format level 6. An export that would drop that authentication returns
HTTP 422. Upgrade the destination before transferring that package.

### Reasoning defaults when moving models

A model registry row can supply the effort for an agent that leaves it unset.
In `package/model_registry.yaml`, set the optional Boolean on the model:

```yaml
- model_id: example
  display_name: Example
  provider: openai
  reasoning_config:
    param_format: openai_effort
    levels: [low, high]
    default_level: low
    default_when_unset: true
```

Only `openai_effort` accepts `true`. Omitting `param_format` selects that
format. Omitting the marker or setting it to `false` lets the provider choose
the effort when the agent supplies none. An agent's explicit effort wins,
including `model_settings_extra.reasoning_effort: "default"`, which selects
the provider default. A `reasoning` object containing only `summary` keeps
its summary and can still receive the row's default effort.

The tenant registry uses `reasoning.default_when_unset` on model reads,
creates and updates. `GET /api/v1/model-registry/reasoning` reports the
effective Boolean for each reasoning configuration. `cavelon models list`
and MCP `models_list` show the default when the instance reports it.
Platform preset model reads and writes use `reasoning_config.default_when_unset`.
Invalid registry and preset writes return HTTP 422. A package preview
identifies an invalid marker with `config_invalid` at
`model_registry[i].reasoning_config.default_when_unset`.

A row can report `reasoning: null` with a string in `reasoning_invalid`.
The registry list, available-model list and reasoning read return the
validation reason. `models list` shows it with a repair step. A null or
omitted indicator needs no repair. In Settings > Models, choose replacement
levels and save. An update that omits `reasoning` keeps the stored setting.

For new package and preset writes, provide 1–20 unique levels, a default
level among them, and tool-restricted levels drawn from the same list. The
package schema checks the required keys and bounds. The instance checks
membership when it imports. An invalid mapping blocks at
`model_registry[i].reasoning_config`. A target that already holds that mapping
for that model can warn and keep it. Replaying a stored version can also
warn and keep it. Local validation checks the authored shape. The apply
preview can distinguish an unchanged mapping on the target.

A held `default_when_unset` marker requires at least format level 7.
This includes a stored `true` paired with an incompatible `param_format`.
The exporter carries that legacy marker even though it supplies no effective
default. A Boolean `false` or an omitted marker adds no level requirement.
Validate and apply check the content even if the manifest understates the level.
On a scoped solution apply, a retained registry file adds no implicit level
requirement when the target skips tenant-wide sections. When compatibility
depends on skipping the registry, preview and confirmation each check that
the current package schema marks `model_registry` as tenant-wide and that
the receiving operation skips tenant-wide sections by default. If either
check is inconclusive, the held registry marker still requires level 7. Passing
`--include-tenant-wide` includes the registry in the check. An explicit
manifest requirement applies to the whole package. If the registry is
skipped and a solution field still needs a newer level, request the
downlevel export from the same solution's source folder.

To transfer the registry itself to a level-6 destination, request
`pull --format-level 6` from the source tenant's full-configuration folder (no harness).
Registry rows come from a full-configuration export, which requires an
authorized Admin session.
The exporter drops the held marker, reports the loss in `manifest.left_out`
and keeps named client certificate references. Give agents an explicit effort
when the destination should keep using the same level.
The minimum export level for a package with a named client certificate is 6.
Review-required link history needs at least level 5. Both projections from
level 7 report the loss of an enabled reasoning default.

### Numeric document metadata dates

A column in `knowledge_bases[].metadata_schema.document_types.<type>.columns`
can declare `date_format: yyyymmdd` on an `integer`, `number`, `float` or
`decimal`. For example, validity and recency read `20240229` as February 29,
2024. The stored value, numeric facet and range filters stay numeric.
Missing values, nulls, zero, fractions and impossible days are undated.
Ordinary numbers and structured table columns keep their existing meaning.

This declaration needs package format level 8, even without a date policy.
For a level-7 target, run `cavelon pull --format-level 7` on the source.
The exporter drops the declaration and any recency weighting or validity
boundary that reads it as a day. It retains an ISO date boundary on the
other side of the same validity period. If all boundaries depend on numeric
days, it omits the validity policy. Check the actual losses in
`manifest.left_out`. The resulting manifest states the level its remaining
content needs.

### Plain document number prefixes in KB order packages

An explicit `prefix_plain_numbers: false` under `kb_orders.profiles.<name>`
requires format level 12. A value of `true` or an omitted field adds no
format requirement. A package that declares level 12 still requires a
level-12 reader for a single-solution import, even though that import
leaves KB order settings out.

For a level-11 target, request `cavelon pull --format-level 11` from the
source tenant's full-configuration folder. The export drops the explicit
off setting and reports the loss in `manifest.left_out`. That older
target writes `ON ` before document numbers delivered as bare numbers.

On an instance with the setting, a package that leaves it out creates new
profiles with the prefix off, even if the source profile showed it.
Existing profiles keep their choice. To see `ON 5` instead of `5`,
add `"prefix_plain_numbers": true` to the profile in the package before
importing, or turn the setting on in the profile afterwards.

### Moving web sources between instances

A format level 5 export can carry discovery history on `web_sources[].source_urls[]`.
Any nonempty `discovery_context` needs at least level 5, including a title
recorded on an ordinary URL. When the history is descriptive only, request
`cavelon pull --format-level 4` from the source for a level-4 destination.
The exporter can omit that history and records its loss in `manifest.left_out`.
Review decisions describe the source instance. The destination keeps its own
decisions and reviews newly imported link targets locally. If an export for
an older target says the links require local review, upgrade the target to a
release that reads level 5 and pull again. The kit checks index-page URL rows
for this requirement even when the source understates the manifest level. A preview with
`duplicate_web_source_target` names both package paths. Rebind the entries to
distinct URLs or remove the duplicate before previewing again.

### Moving knowledge-base filing between workspaces

Check the target instance's package schema and its `concepts/agent-graph` docs
before moving a filing workflow. Format level 1 supports names in a trigger's
`config.document_handling.target_kb_names`, a Tool Call step's
`config.config_overrides.knowledge_base_names` and a Save Document step's
`config.kb_name`. Older instances can ignore names in open objects or reject
an unknown Save Document config key.
When preparing an apply preview, the CLI checks the package's declared format
level against the target contract it reads at preview time.

A local `kb_filing_target_closed` warning points to a Save Document step
that names a base declared with `accepts_email_attachments: false`.
If applied, this setting prevents promotion of documents generated or uploaded
in the run. Check the tenant's ingestion policy and effective settings in the
apply preview. A base held by another solution can keep its current settings.
If promotion is needed, choose an eligible target or enable filings on the
intended base and configure its readers. The preview also checks agent and
skill tool assignments and Tool Calls, whose tool identity depends on the
destination.

Review existing `skills[].tool_assignments[].config_overrides.knowledge_base_names`
before the next ordinary apply to an instance supporting level 2. A name
that used to be ignored now binds the skill's tool to that knowledge base.
If neither the package nor the target workspace has the named base, preview
blocks the import. Level 3 resolves
`realtime_config.tool_assignments[].config_overrides.knowledge_base_names` too. These voice
assignments are tenant-wide and travel in a full configuration or a
solution import that includes tenant-wide settings.

Where the target supports names, import resolves them to local IDs and gives
them precedence over exported IDs beside them. An ID-only package still works
in its original workspace while those knowledge bases exist. A target that
checks the IDs refuses a foreign ID with `reference_missing` because no
local knowledge base has that ID. Pull again from a source that exports names,
or identify the intended knowledge base in the target and use the name or ID
that its import supports.

## Database query tools

A **database query tool** lets an agent answer from a customer's live
database: the status of an order, the stock of an article. The agent never
writes SQL. A saved query, explicitly `kind: read` or `kind: write`, becomes one tool (`tool_type:
database_query`); the model calls it and fills only the parameters it is
given. A parameter whose `source` is `end_user.id`,
`end_user.external_subject` or `end_user.email` is filled by the instance from
the signed-in visitor, never by the model, so a visitor only reads their own
rows. A query without such a parameter answers visitors who are not signed in
only when it sets `allows_anonymous: true`.

The query travels in the package, on its tool in `package/tools.yaml`; its
connection travels by name and dialect only, never its host, user or password:

```yaml
- slug: order_status
  name: Order status
  description: Status and shipping date of one of the signed-in visitor's orders, by order number.
  tool_type: database_query
  scope: tenant_local
  database_query:
    connection: { name: shop-db, dialect: postgresql }
    sql_text: SELECT number, status, shipped_at FROM orders WHERE number = :order_no AND email = :email LIMIT 5
    parameters:
      - { name: order_no, type: string, description: Order number as printed on the confirmation, e.g. A-10023, max_length: 20 }
      - { name: email, source: end_user.email, type: string }
    max_rows: 5
```

**Author a query with the kit.** A personal access token whose principal
holds `database_connectors.manage` may apply query definitions: the tenant
Owner (or Admin) and a superadmin in Tenant mode hold that permission.
`cavelon whoami` shows the credential's permissions; the instance also
publishes `database_connector.may_write_queries`. The query needs a tested
connection of its name and dialect in the target tenant.

Edit the query in `package/tools.yaml`, run `cavelon validate`, then
`cavelon apply`. The SQL, parameters, limits, `allows_anonymous`, and the
tool's own `name` and `description` belong to the query. If the instance's
preview lists `database_queries.would_write`, the person approves the import
even on a draft solution: MCP asks in the client's dialog, and from an
agent's shell the person runs the printed `cavelon apply --confirm <id>` in
their own terminal. After approval, cavelon obtains and sends the instance's
confirmation for that exact import; you do not handle the confirmation id.
An unchanged definition needs no query confirmation; a no-op preview stores
nothing. `cavelon api` also follows person approval and the published
confirmation contract for query create, update and delete operations.

A credential without manage permission gets
`database_query_needs_superadmin`, which stops the whole import. Follow the
blocker's hint: older instances may still require a superadmin in the Admin.
An agent's or skill's override of the tool's name,
description or `max_calls` (`config_overrides` on the assignment) is no query
change. An apply whose queries match the instance's passes. So:

- `cavelon pull` writes the queries into the package; `validate` checks each
  one where the schema allows (every `:name` placeholder against the declared
  parameters, each parameter's type and constraints) and warns
  (`database_query_changed`) for each query tool that differs from the last
  pull or apply, and when a query tool's `params_json_schema` or
  `default_config` changed, which the instance derives from the query and
  ignores (`database_query_fields_ignored`).
- `apply` reads the instance's capabilities first and says, before it sends
  anything, when this credential may not write queries
  (`database_connector.may_write_queries`), when the connector is switched off,
  or when the instance does not run the query's dialect. A blocked preview
  names each query blocker with its file, line and next step.
- To apply the other changes first, leave the query as the instance holds it:
  restore the tool's entry as the last pull wrote it, or remove its
  `database_query` block (a query tool without one keeps the instance's
  query, name and description). The tenant Owner can apply the query with a
  permitted token or import it in the Admin; then `apply` passes while the
  definitions match.

**Write queries.** `kind: write` carries `max_affected_rows`,
`requires_confirmation` and `max_calls`. Keep the row cap small and chat
confirmation on. A person enables writes on the connection in the Admin;
`allows_writes`, passwords and privilege acknowledgment never travel in a
package. Validation warns only for an explicit `allows_writes: false`,
not an omitted flag. Test runs roll back and print only the returned write
evidence; unknown commit evidence stays unknown. Never retry
`write_outcome_unknown`. The [database walkthrough](connect-a-database.md#write-queries)
covers statement rules, refusals and the current direct-node budget boundary.

`cavelon db instance` says which dialects the instance runs (`postgresql`,
`mysql`, `mssql` for SQL Server, `oracle`) and the addresses it connects to databases
from, which a customer allows through their database's firewall. SQL Server
has no read-only transaction, so a connection whose login can write without
allowing write queries runs no read query (`write_privileges_unacknowledged`) until the login may only read or a
superadmin acknowledges its write privileges in the Admin.

**Read stored procedures (SQL Server).** On an `mssql` connection a read query may be
one call of a stored procedure instead of a `SELECT`, in exactly this form:

```yaml
    connection: { name: erp-db, dialect: mssql }
    sql_text: EXEC [inventory].[stock_level] @sku = :sku, @warehouse = :warehouse
```

An optional schema and the procedure, plain or in brackets, and every
argument `@name = :placeholder` with a declared parameter. A literal or
expression as an argument, `OUTPUT`, `DEFAULT`, an option such as `WITH
RECOMPILE`, a return-status variable (`EXEC @rc = …`), a name with a database
or server, dynamic SQL (`EXEC('…')`) and the system procedures that run SQL
text (`sp_executesql`, `xp_…`) are refused (`procedure_call_form`); on
PostgreSQL and MySQL any `EXEC` stays refused (`not_select`). `validate`
warns of both, with file and line. The model gets the procedure's first
result set; the result's note says how many followed it, or that there was
none.

The instance cannot see what a procedure does, so it checks the rest itself,
at every save, enable, test run and import:

- the connection's last test, of its current settings, found no write
  privileges: a superadmin's acknowledgement of write privileges, which lets
  `SELECT` queries run, does not count for a procedure
  (`write_privileges_block_procedure`; `database_connection_untested` without
  such a test);
- the procedure's definition, read through the connection's login (which
  needs `VIEW DEFINITION` on it), only reads: it changes nothing but temporary
  tables (`#name`) and table variables (`@name`), creates or drops nothing,
  does not commit or roll back, calls no other procedure or dynamic SQL, and
  reaches no other server or file (`procedure_definition_writes`); a
  procedure it cannot read, missing, invisible to the login or created `WITH
  ENCRYPTION`, is refused too (`procedure_definition_unreadable`).

A procedure that ends the connector's transaction at run time fails the call
(`query_failed`), its query is switched off automatically (the audit log
records `database_query.disabled_automatically`), and a test run's `notice`
says whether its writes may be committed. A passing connection test reads each
procedure again and lists the queries whose procedure no longer passes
(`procedure_findings`); they stay as they are until their procedure only
reads again. `db connections` names a connection where a procedure query
cannot be saved or run now (`procedure_call_refusal`), `db queries <query>`
says that a query calls a procedure, `db test` lists the findings and
`db test-run` shows the notice; their `--json` (and the MCP tools) carry the
instance's fields as it sends them. An instance older than stored-procedure
queries publishes none of these fields, and the kit says nothing of them there.

`cavelon db connections`, `db queries` and `db runs` read the connections
(with their CA certificates, warning of one that expires within 30 days, and
why a connection's queries cannot be enabled), the saved queries and each
query's runs (outcome, error code and row count; never a value or a row). The tenant Owner may also run `cavelon db test <connection>`
and `cavelon db test-run <query> --value name=value`, which fills the identity
parameters by hand to check what one customer would get. `trace` shows the
code a failed query call answered the model with, such as `identity_required`;
`cavelon explain <code>` says what it means. The instance's page
`cavelon docs get administration/database-connectors` describes the screens.

### Query nodes in workflows

A workflow `tool_call` node can call the same saved query by `tool_slug` and
`tool_type: database_query` where the instance's package schema supports it.
Its incoming payload is the query's arguments. Use a Transform beforehand to
emit only model-sourced parameter names; identity names and unknown names
answer `invalid_arguments` and run nothing. There is no per-node JSONPath
argument mapping, and `config_overrides` do not apply to a query node.

For the `order_status` query above, this fragment of
`package/registry_entities.yaml` maps an incoming order number, calls the
query and sends failures to an existing `query_failed` agent and successes
to an existing `show_order` agent. Connect the workflow's entry to
`query_arguments` and keep the nodes and edges in the same solution.

```yaml
orchestration_nodes:
  - slug: query_arguments
    node_type: transform
    config:
      mode: json_mapping
      mapping: { order_no: $.previous_output.order_number }
  - slug: lookup_order
    node_type: tool_call
    config:
      tool_slug: order_status
      tool_type: database_query
      input_schema:
        type: object
        properties: { order_no: { type: string, maxLength: 20 } }
        required: [order_no]
        additionalProperties: false
      output_format: auto
  - slug: query_result
    node_type: router
    config: { strategy: condition }
graph_edges:
  - from_node_ref: { kind: orchestration, slug: query_arguments }
    to_node_ref: { kind: orchestration, slug: lookup_order }
    edge_type: pipeline
  - from_node_ref: { kind: orchestration, slug: lookup_order }
    to_node_ref: { kind: orchestration, slug: query_result }
    edge_type: pipeline
  - from_node_ref: { kind: orchestration, slug: query_result }
    to_node_ref: { kind: agent, slug: query_failed }
    edge_type: condition
    config:
      branch_key: failed
      priority: 0
      condition: { source: previous_output, path: error, operator: exists }
  - from_node_ref: { kind: orchestration, slug: query_result }
    to_node_ref: { kind: agent, slug: show_order }
    edge_type: condition
    config: { branch_key: answered, default: true }
```

Success contains `columns`, `rows` (arrays of cells in column order),
`returned_rows`, `truncated`, an optional `note`, and the query's `source`.
Read a cell by position, for example `$.previous_output.rows[0][1]` when a
second column exists. Failure contains `{error, message}`; the message is
the code's fixed sentence, never a database driver's text. The node records
the failure code and preserves that output so the Router can branch on
`error`. The published shape is `x-cavelon-output.database_query` on the
Tool Call config schema.

`validate` checks statically visible argument names in `input_schema` and a
directly preceding Transform's flat JSON mapping. The query's parameters
decide the accepted arguments at runtime; an input schema is only a snapshot,
and dynamic payloads still need a test. A missing query is a warning with
`tool_call_database_query_missing` against the tenant's last tools list;
`--strict` fails, and the import preview resolves it again on the instance.

A conversation-bound run fills identity parameters from its signed-in Chat
User. Trigger, schedule and inbound-email runs have no Chat User; an
identity-bound query or one without `allows_anonymous: true` answers
`identity_required`. `validate` warns when a trigger path reaches such a
query. A trigger execution identity supplies no Chat User. For a trigger,
use only a public-data query without identity parameters that allows
anonymous calls. Older instances keep their own published schema rules;
the new local query checks run only where that schema supports query nodes.

## The solution folder

A solution lives in a folder with a `cavelon.yaml`, usually a git repository
of its own (a monorepo can hold several). `cavelon init` creates it:

```text
solution/
  cavelon.yaml      instance, tenant, solution, package format, layout; never a token
  package/          one file per top-level section of the package schema
  tests/            one file per test suite
  seeds/            your documents and seed data
  env/test.yaml     where `apply --env test` goes
  env/prod.yaml     where `apply --env prod` goes
  .cavelon/         local state (inventory, previews); ignored by git
  AGENTS.md         a short Cavelon block for coding agents, between markers
```

The package is split along the sections the instance's package schema
defines, so the folder layout follows the schema of the instance you work
with. `pull` writes a file only when its content changed, so `git diff` shows
exactly what changed on the instance. `validate` checks every file against the
schema, offline once the schema is cached.

`pull` checks the export manifest and requested scope before changing files.
These checks cannot establish whether the response contains all optional
sections or whether the reported source tenant is correct.
It preserves a single `package/test_suites.json` or YAML list even if the
layout names a `tests/` folder. Keep just one representation. Individual
JSON files stay JSON through both `fmt` and `pull`. Choose names that remain
distinct when the file system ignores case.

Before overwriting or removing a file, `pull` checks for a clean tracked
copy in git or matching bytes in `.cavelon/pulled-files.json`. This check
covers ignored tests too. A confirmed `apply` compares changed files with
the target export. Sections left out of the import keep their previous
digests. A pull that leaves equivalent values alone also leaves local
comments protected. If verification fails, [review each conflict](faq.md#what-happens-if-someone-changes-the-solution-in-the-admin-while-i-work). `--force` discards existing local changes.

Versions through 0.5.0 could record a digest for a file the import skipped.
The kit now records how it verified each file. On upgrade, `pull` can verify
an older file against the bytes it would generate from the export, keeping
the manifest's previous export time for comparison. On a first pull it can
also recognize the exact manifest and persona templates from `init`.
An older digest alone cannot authorize replacement. If you see a conflict, review the listed
files and commit them or move them to a backup before retrying with the
same scope without `--force`. JSON and MCP include all paths in
`error.details.files`. For a shortened text list, repeat the same scope
without `--force` and add `--json`.

Avoid saving files during a pull. The kit checks the plan after the export
and checks each target again just before replacing or removing it. A late
edit or a write failure can stop a partially completed pull. Review
`error.details.written` and `error.details.removed` in the JSON output,
preserve your edits and retry. These checks do not lock files against
other writers.

A package file may be a symlink to a file elsewhere in the solution folder:
`validate` and `apply` read the file it leads to, and `pull` writes through the
link. A link that leads out of the solution folder is an error, so a cloned
repository cannot have `apply` send a file from elsewhere on your machine.
Directory links follow the same rule, including when the destination file does
not exist yet. `.cavelon/`, `env/` and files generated by `init` must stay inside
the solution too; the kit's login and cache directories are excluded.
Files saved with a UTF-8 byte-order mark, as Windows PowerShell 5.1 writes
them, read like any other.

`cavelon init --from <file>` turns a package file you already have, such as an
export or a blueprint, into this layout. When the package holds one solution
that the tenant does not have yet, `init --from` run from a terminal or shell
creates it as a draft, named as in the package; as an MCP tool it names the
`cavelon harness new` command instead.

## Environments

An **environment file**, `env/<name>.yaml`, says where `--env <name>` sends the
package:

```yaml
tenant: acme-prod          # default: the tenant in cavelon.yaml
harness: countdown         # the parent solution must already exist
mode: overwrite            # or replace
runtime_bindings:          # the package's runtime requirement -> this tenant's resource id
  harness-1: 00000000-0000-4000-8000-000000000001
```

The sample UUID stands for the iteration solution in the target tenant.
The [Masterloop guide](masterloop.md) connects this binding to the node's
`{{runtime:harness-1}}` placeholder and `runtime_requirements.items`.
Omit `runtime_bindings` for a solution without runtime requirements.

`init` creates `env/test.yaml` and `env/prod.yaml`. A `--env <name>` without
its `env/<name>.yaml` is refused (exit 2) before anything is sent, by every
command that takes `--env`. `apply` never creates a solution: when the
solution an env file names is not on the instance, it stops before the preview
(`solution_not_found`) and names the `cavelon harness new` command that
creates the draft. `cavelon init --harness <name>` creates it when you set up
the folder; a name close to an existing solution's is refused as a likely
typo, and `--new` creates it anyway. A typical flow applies to
`test`, runs the tests, then applies the same files to `prod`. Environment
files never hold a token or a secret value; a secret is set in each tenant with
`cavelon secrets set`, or in the Admin where the instance lets no token set one.

## Preview and confirm

In default mode, changing a solution takes two technical steps. An agent may
perform both for an ordinary draft inside your request without asking you
again. [YOLO](confirmations.md) can combine them in one call; validation,
preview checks and critical approvals still apply:

1. **`cavelon apply`** validates the files and asks the instance for an import
   **preview**: what would be created, changed and deleted, which active
   solutions it reaches, and what the target still needs (secrets, variables,
   OAuth grants, runtime bindings, trigger identities). Nothing changes. The
   preview gets an id (such as `pv1_…`), and the exact request is stored in
   `.cavelon/previews/`.
2. **`cavelon apply --confirm <id>`** imports exactly that preview.

Every preview, this one and those of the other changing commands, names where
it acts in an `acts on:` line (`target` with `--json`): the instance, the
tenant by name, slug and id, where the tenant was named, and the mode (in the
tenant, or Platform mode outside any tenant). Check it before you confirm.

A recent instance's preview also lists each field it would change
(`object.field: old → new`), the fields an import does not apply (such as a
solution's `status` or `is_default`, each with the command that sets it), and,
when it is blocked, each blocker with its code, package file and path, and a
hint. An older instance's preview shows what it publishes.

A confirm imports nothing and exits 4 when the preview is **stale**:

- the target changed on the instance after the preview: the instance refuses
  the import (`import_preview_stale`);
- the package files changed after the preview, in what they hold rather than
  in formatting or comments (`preview_files_changed`, naming the files). Preview
  again; or, to import what the old preview showed anyway, add
  `--allow-stale` to the confirm;
- the preview is more than a day old (`preview_expired`);
- another preview was imported after it (`preview_superseded`), it was
  imported already (`preview_applied`), or it was discarded
  (`preview_discarded`). The kit remembers why each preview went, so the
  confirm says which.

A preview that changes nothing says "Nothing to import" and is not stored, so
there is nothing to confirm.

If the import's own check finds something the preview did not, it refuses with
its blockers (`package_requirements_changed`, exit 4).

`cavelon status` lists the open previews with when each expires;
`cavelon apply --discard <id>` (or `--discard all`) forgets stored previews, so
none is left for a later agent to confirm. After an import, `pull` takes the
package files as the instance now holds them as its base: a file that changed
after the preview stays a local change unless the instance's export holds the
same content.

`--mode overwrite` (the default) creates and updates; `--mode replace` also
deletes what the package does not hold. A preview that reaches an active
solution, deletes something, or goes to `env/prod` says to show it to a person
before confirming, and the Cavelon skills make the agent do so. On an instance
whose preview does not yet name `changed_skills` and `changed_guardrails`, an
empty "reaches active" says nothing about skills, guardrails, tools,
knowledge bases, tool bindings or web sources the import changes (an older
preview follows only agents' assignments), so such a preview needs a person
too.

Other commands that delete or overwrite follow the same pattern: `limits set`,
`models set-limit`, `variables delete`, `secrets delete`, `loop cancel`,
`sandbox seed`, `trigger identity`, `harness default`, `activate
--make-default` and `deactivate` show what they would do, and act only with
`--confirm`. In your terminal the flag alone confirms. Run by a coding agent,
the preview prints the confirm command with a token (`--confirm <token>`), and
a bare `--confirm` only shows the preview again (exit 5). Over MCP, their tools
return a `confirm_token` with the preview and act only when `confirm` is that
token, which confirms exactly the change shown.

A preview token identifies the change; it does not prove human consent. A change that reaches live
traffic, the whole tenant, or cannot be taken back (`limits set`, `models
set-limit`, `variables delete`, `trigger identity`, `harness default`,
`activate` where it previews, `deactivate`, `tenant create`, `variables set`
replacing a value, `loop start` unless the solution is a draft, `api` outside
its known routine operations, and an `apply` whose preview needs a person)
also needs the person's own yes, which an agent cannot give. Over
MCP, the agent's client asks the person in its own dialog when the agent
confirms with the token, without a preliminary chat approval, and changes
nothing without their yes. A client that
cannot ask, and an agent's shell, leave the confirm to the person's own
terminal: the preview's `needs_person` is `"terminal"`, and its `person_command` is
the command they run there.

## Operations and waiting

Work that takes time on the instance, such as ingesting a document or running a
test suite, is an **operation** with an id like `op_test_run_…`. Commands that
start such work (`kb upload`, `test run`, `loop start`, `artifacts export`)
return the operation ids at once.

- `--wait` on those commands, or **`cavelon wait <id>…`**, follows them until
  every one has finished or needs a person, or until the timeout (90 seconds by
  default, `--timeout 5m` for longer). After a positive timeout, all open
  IDs share one final check of up to five extra seconds.
- If work or checks remain pending, the command prints the `cavelon wait`
  command that resumes. Exit 6 means work remains. A known test failure
  keeps exit 1 even if another check times out.
- An operation that **needs a person** (an approval, a review) exits 5 with
  the reason and a link to the Admin.
- **`cavelon watch <id>`** streams each change as it happens.

Waiting needs the instance's operations API; without it, the commands still
start the work and print what they started.

A run that meets a full run cap waits in the queue until a slot is free. The
kit says **waiting for run capacity** instead of calling the run stuck, names
the caps and who raises them, and keeps waiting within the timeout. See
[Limits](limits.md#run-capacity).

A trigger run can finish `completed` after a step failed and execution
continued along an error edge. When a run has no traces, `cavelon trace`
shows the run status and the instance's `steps_with_error` count. Loop
commands also show the count when they report run details. Zero means the
instance counted no steps with errors. An omitted count means it is unknown.

## Tests

A **test suite** is a file in `tests/`: a name, the solution it tests, and its
cases. A case has one or more steps, each a user message with either a
`reference_answer` or a list of `evaluation_criteria`:

```yaml
name: Smoke
harness_slug: support-faq
test_cases:
  - name: Return window
    steps:
      - user_message: How long do I have to send something back?
        reference_answer: 30 days from delivery, unused and in its original packaging.
  - name: Not in the FAQ
    steps:
      - user_message: Can you write me a poem about shoes?
        evaluation_criteria:
          - Says that it can only help with questions about the shop.
```

Besides the judge's criteria, a step can carry **assertions**: objects with a
`type` in `evaluation_criteria`, checked in code before the judge runs. A
failed assertion fails the step whatever the judge would say. `tool_called` and
`tool_not_called` check the tools a step called; on a recent instance,
`answered_by` checks which agent answered and `handoff_to` that the step was
handed to an agent, both by agent slug:

```yaml
      - user_message: What does a family ticket cost?
        evaluation_criteria:
          - States the price of the family ticket.
          - {type: handoff_to, value: ticket-agent}
          - {type: answered_by, value: ticket-agent}
          - {type: tool_called, value: search_documents}
```

Where the instance's package schema describes a step's criteria, `validate`
checks each assertion like any other field; where it does not, `validate`
warns that it cannot (`test_assertion_unchecked`), and an instance that does
not know a type grades it as a judge criterion.

`apply` sends the suites with the rest of the package. `cavelon test run`
starts them on the instance, where a judge scores each answer. A suite can
define run profiles, named parts chosen by tags (a smoke run, a short set, the
full regression); `--profile <key>` runs one, and `--tags` the cases carrying
a tag. Where the suite's gate names a profile, only a run of that profile
counts for publishing, and the gate may ask less than 100 % or a minimum per
tag. With `--wait`,
a run whose cases failed exits 1 and names them. So does a run that measured
nothing comparable (steps not run, technical errors, no pass rate): it says
nothing about the solution. A run whose answers wait for a manual verdict
exits 5. `cavelon trace <run>` shows
each case with its score, the agent that answered it, each assertion with pass
or fail, the answer it judged, its error and the judge's reasoning (for a pass
too, when the instance sends it), and leads to the conversation behind it,
span by span, with each command carrying the id its route needs. A knowledge
search's span shows its query, its hits and what the agent recorded it found
(`knowledge_outcome`: `usable_evidence`, `content_gap`, `unusable_hits`,
`retrieval_fault` or `deliberately_unanswerable`), where the instance records
it; `cavelon explain <value>` says what each one means. The agent records
`no_usable_evidence`, which the trace shows as `content_gap`, `unusable_hits`
or `retrieval_fault`, by what the search returned. The package schema also allows cases
that start a trigger and check how its run ends.

After changing the solution, compare two run UUIDs from the same suite.
Use the earlier run as A and the new one as B.

```bash
cavelon test compare "$A" "$B"
cavelon test report "$B" --json
cavelon test report "$B" --output acceptance.json
cavelon test report "$B" --format pdf --output acceptance.pdf
```

The comparison counts step attempts, so a case can appear more than once.
`still_failing` is the subset of `unchanged` that failed both times.
The list includes `score_change` and `delta` even when only the score moved
enough to count. Read `provisional` first. If true, wait for both runs to
finish and compare again. Then check the kit's `comparable`. It is true
only for two completed runs with evaluated results and no reported blocker.
A blocker gives false, even during a provisional comparison. Otherwise
missing evidence gives `null` with a short `comparison_reason`. Check
`non_comparable_reasons` for blockers. The kit copies the instance's raw
`comparable` field to `server_comparable`, which can be true even for
two cancelled runs. Without results or matched attempts, `counts` and
`changes` are `null`.

The kit checks all returned steps for each run before paging the changes.
If the instance returns steps for that run, `has_evaluated_results` is true
when at least one passed or failed, and false otherwise. A running or
cancelled run may have returned only preparation steps. `evaluation_note`
flags a conflict with stored counts. Only when the instance returns no
steps for a run does the kit use its summary counts, for example after
case deletion. `evaluation_source` identifies `steps` or `summary`. With
neither source, both fields are `null`.

`a_is_b_reference` says whether B counts regressions against A.
`a_is_b_baseline` says whether A belonged to the approved baseline used
for B, which may have been a batch. A named reference alone proves no
approval. Unknown values stay `null`.

In the report, `run_evaluable` describes the run on its own. Check
`reference.compared_run_id`, `reference.comparable` and
`reference.non_comparable_reasons` separately. A report can show blockers
but cannot establish that the reference finished. With no blockers,
`reference.comparable` stays `null`. Use `reference.next_command` to compare
the reference and the reported run when the reference ID is known.
A run can meet its gate even when the judge changed or the run has no
release vote (`gate.applies` is false). Both commands exit 0 on a successful
read. Neither approves a run or decides readiness. Use `test run --wait` to
check outcomes.

The summaries omit answer text and reasoning. `content_included` describes
access to result details such as failure reasons. It does not guarantee
answer text. `--output` saves the original report with any omissions or
shortened text.
Use a new file inside the solution, with the matching `.json`, `.html`,
`.pdf` or `.csv` extension. Keep it private and out of version control.

To keep the instance's original conversation trace export, including its
integrity manifest, save it to a new file inside the solution:

```bash
cavelon trace <conversation-id> --kind conversation --trace <trace-id> --export trace.json
```

This needs `conversations.view` and `conversations.export`; an instance that
does not advertise the export operation reports it as unavailable. The same
option is available on the MCP `trace` tool. The file is never overwritten,
and the exported bytes are not shortened or reformatted. JSON output reports
`file_sha256` for the saved file and preserves the instance's `manifest`.
`manifest.trace_sha256` and a possible HMAC signature are supplied by the
instance; the kit does not verify that HMAC or request its signing secret.
An unsigned manifest (`signed: false`) is allowed. Treat the export as trace
data with the same access and sharing restrictions as the original trace.

A test run never waits for a person. A pipeline that reaches an approval ends
there: the run records that the approval was reached, with its title and
instructions, and the judge grades those; the branches after a person's
decision are not reached by a test. The
[`expense-approval` example](../examples/expense-approval/) has such a suite.

On an instance offering unattended regression schedules, a person enables and
manages them in the Admin under their recorded identity. Imports leave them
off. Before activation/publication, use the manual selection required by the
published readiness policy: its gate profile when configured, otherwise the
whole suite. Scheduled runs do not automatically replace that evidence. A
lost permission can pause a schedule.
A client-ended streamed chat is recorded as cancelled by recent instances;
`cavelon chat` defaults to a non-streamed request, which the instance runs to
the end even when the kit stops waiting (see
[Chat turns](#chat-turns-and-the-files-they-carry)). Failed or cancelled trigger
runs retain their documents for diagnosis on instances with that behavior.

## Readiness and activation

Every solution has a **readiness gate**: the checks the instance runs before a
solution may go live (its agents are complete, what it needs is set, and so
on). `cavelon harness list --readiness` shows each solution's state.

**`cavelon activate`** reads the gate and activates only when it passes; it
never forces. It prints each check with its result and every warning. A
solution that is not ready exits 3 with its blockers. A
personal access token must have been created with **May activate**; otherwise
`activate` is refused before anything is sent (exit 7), and a person activates
in the Admin. A solution that a channel or an active trigger already reaches
goes live for them the moment it is active, so for one of those (or on an
instance that does not say what reaches a solution) `activate` previews first
and needs the person's confirmation. So does an activation that takes the
default chat and widget route, even without `--make-default`, or whose route
effect is unknown. Only a solution with known zero channels, no active
triggers and explicit `takes_default_route: false` activates at once.

Readiness publishes `takes_default_route` and the previous route's slug
and display name (`takes_default_route_from`, `takes_default_route_from_name`).
True with null/null assigns an unassigned route; false with null/null means
no takeover. An omitted flag means unknown, regardless of its schema
default. The preview reserves no state: successful activation reports the
actual effect with `took_default_route` and the corresponding from/name
fields, which may differ from readiness. The kit uses only these published
effects to decide whether activation takes the route.

## Credentials

`cavelon` acts with one of two credentials:

- a **personal access token** (`cvpat_…`), created by a person on
  `/account/access-tokens`. It acts as that person, within the roles they have
  and the ceiling chosen for the token. Building and importing solutions needs
  one.
- a **tenant API key** (`cbp_…`), created by a tenant admin for one tenant. It
  suits automation inside that tenant; it cannot import packages, set or delete
  secrets, or create tenants. It always acts in its own tenant, so where
  `--tenant`, `CAVELON_TENANT`, an env file or `cavelon.yaml` names another,
  `cavelon` refuses with `tenant_mismatch` and names both, before anything is
  sent there. Where the instance does not tell the key its tenant's slug or
  name, a tenant named by slug cannot be checked and `cavelon` warns; name it
  by id to have it checked.

A person stores either with `cavelon login`. In CI, set `CAVELON_URL` and
`CAVELON_TOKEN` instead. See [Security](security.md).

`whoami` shows the instance's unconditional `needs_a_person` operations and
its optional `needs_a_person_when` conditions separately. `api list` and
`api describe` show each operation's condition too; `api list --usable`
keeps conditionally restricted operations available for ordinary requests
when the credential passes the unconditional access checks.
The kit displays the reason without interpreting its wording. Unknown
conditional operations are advisory, and generic API requests leave the
decision to the instance.

When the acting role withholds a surface, `/meta/principal` lists the
affected operations in `withheld_operations`. For each listed method and
path, `api list` reports `may_send: false` with the reason “withheld from
this role”. `api list --usable` leaves it out of both the operation list
and the tag counts. A surface name alone marks no routes.

MCP tool descriptions check their declared operations with the principal
for the current tenant or, for tenantless tools, the tenantless principal.
A tool that needs a withheld operation says “Not for this credential”.
For tools with alternative modes, the description identifies which mode
is unavailable. For workflows that resolve routes from arguments, switch
tenant or Platform mode, or can work from a cache, check the selected
operation with `api describe` in the acting context. An unmarked tool
description alone cannot establish access to every step.

When only package import is withheld, `apply` can still preview. Explicit
confirmation and automatic import both stop before sending the import request.
For `artifacts_export`, starting a job and retrieving an existing job use
different operations. The tool description names each unavailable mode.

Activation checks the changes the solution needs. An active solution can be
made default even when activation is withheld. If ownership and readiness show
that a draft requires a separate, withheld default change, the kit stops before
either mutation. When the instance leaves ownership or the route effect uncertain,
the preview explains that the solution may become active without becoming the
default. Confirmation permits that partial outcome. The result reports whether
activation completed and whether the instance identifies the solution as default.

`limits set` checks the principal that will send the change. Without OpenAPI,
a capability can name a partially filled path. A matching published operation
identifier and compatible template establish which route it uses. If that
identity is uncertain, the preview says so and the instance decides access.

When `needs_a_person_when` matches and no unconditional restriction applies,
`db test-run` refuses an API key on a query with `end_user.*` parameters,
and `test run --as-chat-user` refuses a key choosing that identity for one
run. Both exit 5 with `key_needs_a_person` before execution. A person chooses
the identity in the Admin or with their personal access token. A role-withheld
operation takes precedence and exits 7. Ordinary query tests, unrestricted
readers and a suite's saved reader remain usable in CI when the credential
may send the operation. Instances that omit conditional metadata decide
conditional access on the server.

## Platform mode

Some changes belong to the instance's operators, not to a tenant: creating
tenants, and limits that apply to every tenant, such as the run caps. They are
made in **Platform mode**: with a personal access token that was created with
**Platform mode** allowed, owned by someone with a global role (such as a
platform admin), and sent without a tenant.

`cavelon` uses Platform mode only where it is needed:

- `cavelon tenant create <slug>` creates a tenant (the role needs
  `tenants.manage`). It asks the instance first whether the token may enter
  Platform mode and, there, holds `tenants.manage`, and stops with exit 7
  before sending anything when it does not. It previews the tenant it would
  create and creates it only with `--confirm`. `--use` switches to the new tenant
  only once the instance confirms the token acts in it;
- `cavelon limits set <key> <value> --tenant <tenant>` sends an operator's
  limit change in Platform mode, after checking that the token's role is one
  the change names. See [Limits](limits.md#operators-changes).

A Platform-mode token reaches no tenant by default; choose one with
`cavelon use <name or slug>` before tenant commands. `cavelon whoami` shows
`tenant: none (Platform mode)` until you do. Its `platform mode` line says
whether the token may enter Platform mode at all, with its ceiling
(`not allowed (ceiling tenant_builder)`), and `reaches` says which tenants it
reaches (`every tenant (as operator)` for an operator's token without a tenant
allowlist). A 403 from a platform route never sends you to check the tenant:
it says that the route needs a token that allows Platform mode.

## Built for agents

Every command runs without a prompt (only `login` and `secrets set` read a value,
from a terminal or stdin), prints one JSON document with `--json`, bounds how
long it waits and how much it prints, uses documented
[exit codes](troubleshooting.md#exit-codes), and is marked read-only or
changing. `cavelon mcp` serves the same commands as MCP tools. See
[MCP server](mcp.md).
