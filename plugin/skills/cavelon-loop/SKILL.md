---
name: cavelon-loop
description: Framework API projects, mixed projects and the development loop for a Cavelon solution kept in a repository - init or pull, edit, validate, apply (preview, then confirm), seed, wait, test, trace, fix. Use when the user wants to build, change, deploy or promote a Cavelon solution (harness, agents, tools, knowledge bases), when the folder has a cavelon.yaml, or when they mention the cavelon CLI.
license: Apache-2.0
---

# The Cavelon development loop

A Cavelon solution lives in two places: the **instance** runs it, and the
**repository** holds its blueprint (`cavelon.yaml`, `package/`, `tests/`,
`env/`). The `cavelon` CLI moves it between them. Every command takes `--json`;
use it when you parse the result.

## Framework API

Start a local project with `cavelon init --framework` (MCP `init` with
`framework: true`). Run `validate` and `framework_test` in the same folder.
This needs no instance. Only add a Solution when requested. A person using
`cavelon init --harness <slug>` can create a draft for an unknown name.
MCP init keeps draft creation separate.

For instance work, inspect `api_list` with tag `Framework` and `api_describe`
under the personal login. Use `api` with `framework: true` for service calls.
For doc2md and OCR, use `params: ["diagnostics=true"]` to request optional
page diagnostics when `api_describe` lists the parameter. Use a single
`file` multipart field. Older platforms may lack the option or the result.
A person stores each required scope and signed proof through `cavelon framework login`
in their own terminal. Never collect credentials or substitute another login.
Respect previews and personal approval. On 403 check the grant and proof.
On a missing route ask the operator about the published contract.
On HTTP 409 with `restored_work_review_required`, pause submissions and
contact the installation operator with the request ID. Wait for confirmation
that new work is admitted. The code is in `error.details.reason_code` for
doc2md and OCR and `error.details.order_code` for uploads.
After a Framework upload returns 503 with `storage_unavailable`, respect
the minimum delay in `error.details.retry_after_seconds` if supplied.
Reconcile the order and receipts before uploading after either refusal.
Read `work_hold` with `get_order_by_ref` and `documents[].receipt_hold` on
every page of `get_order_preparation`. If either reports `restored_work_held`
or an upload returns that `order_code`, leave receipts open and pause all
uploads for the order, even items with `received: false`. Ask the operator
how to proceed with this work and provide the available request ID, order
reference and item IDs. Admission of new work can leave the holds in place.
On `preparation_hold`, continue normal delivery. For
`ingestion_budget_exceeded`, report the preparation gap and use
`kb_order_findings` with a credential that can see the findings. After the
budget is raised or resets, obtain personal approval to prepare again where
supported. A reset alone does not restart preparation. Leave missing evidence
unknown.
If a Framework upload returns 409 with `tenant_capacity_exhausted` in
`error.details.order_code`, pause uploads and ask the installation operator
to resolve the tenant's storage quota. Include the request ID. Once capacity
is available, check the order with `get_order_by_ref` and the receipt with
`get_order_preparation` before deciding whether to resend.
If `place_order` returns 409 with `tenant_capacity_exhausted` in
`error.details.order_code`, do not resend until the installation operator
has resolved the tenant's capacity. Include the request ID.

## Before anything

- **Verify the connection before instance work.** Discover this session's
  Cavelon tools (use the client's tool search if deferred), then call
  `whoami` for the selected solution folder. Loaded skills do not establish
  connectivity. Tell the person immediately if the tools are unavailable,
  login is missing or the instance cannot be reached, with a repair step.
  Announce CLI fallback explicitly and check its `whoami` too. See
  [connection readiness](references/connection-readiness.md) for diagnosis,
  recovery and when to repeat the check. An intentionally CLI-only client
  starts with `cavelon whoami --json` instead, without a missing-MCP warning.
  Local authoring may continue.
- **Select the local solution folder.** In a repository with several solutions,
  pass `solution_dir`, such as `solutions/review`, on MCP calls. It resolves
  inside the server's startup workspace and selects that folder's
  `cavelon.yaml`, `env/`, package, tests and saved previews. Use the same folder
  for preview, confirmation and follow-up calls; `harness` selects the solution
  on the instance and does not locate its files. Without `solution_dir`, tools
  keep using the startup folder. From a shell, run in the solution folder.
- `cavelon status` says which instance, tenant and solution this folder is
  bound to, the solution's state (draft, active, or inactive after a
  deactivate; whether it is ready to
  activate, its latest test run), the last pull and the open previews.
  `cavelon whoami` says who the token acts as, when it expires, whether it may
  enter Platform mode, which tenants it reaches, and what it may do there: its
  permissions (an API key's scopes too), whether it may activate and set
  variables, and the operations a person runs instead. It shows an API key's
  solution restrictions where published. On 404, check the selected tenant,
  the name or ID, and the key's visible solutions before suggesting a draft.
  Its optional `needs_a_person_when` lists conditional identity choices
  separately; `api list` and `api describe` show their reasons, and
  `api list --usable` keeps them only when unconditional access checks allow
  ordinary requests. A role-withheld operation stays unavailable. Never
  read a reason as authority or treat the conditional list as unconditional.
- **Offer only what the credential may do.** Over MCP, a tool whose
  description starts with "Not for this credential" is one the instance says
  this token or key may not use in this tenant; `api_list` marks such
  operations (`may_send: false`). Do not call them to find out: tell the
  person who does it (the description says who), as for a secret. Respect
  mode-specific restrictions. For workflows that select a route or change
  acting context, check that operation in the target context with `api_describe`.
  Where the instance does not say (an older one), try, and a refusal names
  what the credential lacks.
- **Never handle a token.** A missing, expired or revoked credential needs
  `cavelon login --instance <url>`, run by the person in their own terminal
  (or with a `!` prefix where the client offers one). Exit 7 can also mean a
  permission or tenant refusal: follow its role/target guidance rather than
  requesting another login. Never ask for a token or put one in a file or
  an argument.
- **Secrets are set by a person.** When a preview or `cavelon secrets list`
  names a secret that is not set, tell the person the exact command to run in
  their terminal, `cavelon secrets set <name>` (as `apply` prints it, with its
  `--env` and `--tenant`). Where the instance lets no token set a secret,
  `apply`, `activate`, `status` and `secrets list` name the Admin page
  (Settings › Secrets) instead: tell the person that, not the command. Never ask for the value, never pipe or pass one yourself; there is
  no MCP tool for it. Plain-text variables you may set with `cavelon variables
  set <name> <value>` when the value is not a credential and your role may
  manage the tenant's settings, as for a secret: a Builder's may not, and
  `cavelon whoami` then says "may set variables: no". Then tell the person
  that a tenant Owner sets it, in the Admin under Settings › Variables or with
  their own token. Use the preview's confirmation command for replacement.
  On exit 4, obtain a fresh preview before confirming. A concurrent change
  can go undetected on older instances or when a replacement receives no
  strong ETag.
- **Pass on an update warning.** The first MCP result of a session may warn
  that `cavelon`, the Cavelon plugin or this folder's skills are behind the
  latest release (`… is out; this is …`, `The Cavelon plugin is …`), with the
  commands that update them. Tell the person, with those commands, before you
  go on; they run them (an update takes effect in a new session), you do not.
- **Read the limits before you plan a solution:** `cavelon limits` (the
  `limits` tool over MCP). It shows published limits for the tenant
  (upload size and file types, agent turns, tool calls, timeouts, rate limits,
  the licence's solution cap, how many branches of a fan-out run at once and
  whether they run concurrently) and the tenant's quotas with their use, the
  monthly Processing Step cap among them. Other limits may apply. Split a document
  that is too large, keep a webhook under its timeout. Each limit names who can
  change it (a tenant admin, a Tenant Owner, or the operator) and the setting;
  when the plan needs more, propose `cavelon limits set` (without `--confirm`)
  or tell the person who to ask instead of working around it. `cavelon status`
  says when a quota is close to full.
- No `cavelon.yaml` here or above: for a new solution run
  `cavelon init --instance <url> --tenant <tenant> --harness <solution>`, where
  the tenant and the solution are each a name, slug or id; for an existing one
  add `cavelon pull` after it. From your shell, `init --harness "<name>"`
  creates a solution that does not exist yet as a draft; the MCP tool `init`
  never creates one and names the `cavelon harness new <slug> --name "<name>"`
  that does. A name close to an existing solution's is refused as a likely
  typo (`solution_not_found`, naming the closest ones, creating nothing): ask
  the person whether they meant that one, and only for a new solution run
  `cavelon init ... --harness "<name>" --new`. Until a `cavelon.yaml` exists,
  pass `--tenant` (and `--instance`) to every command, `harness new` and
  `pull` included: without it a command acts in the tenant `cavelon use`
  chose, which may be another one. The commands `cavelon` prints carry the
  `--tenant` (and `--env`) you gave, confirm lines included; run them as printed.
  Every preview names where it acts (`acts on:`, `target` in `--json`): the
  instance, the tenant and the mode; check it against the requested work.
  Include it whenever a change needs personal approval.
  Over MCP, `use_tenant` chooses the tenant for this session only and never
  changes the person's stored tenant. A tenant API key in `CAVELON_TOKEN` acts
  only in its own tenant: a command that names another is refused with
  `tenant_mismatch`; never work around it, tell the person which key fits. `apply` never creates a solution: when the one an env file names
  is missing it stops with `solution_not_found` and names that command. To start from a package file (a blueprint, an
  export from another instance), run
  `cavelon init --instance <url> --tenant <tenant> --from <file>` instead of
  splitting it by hand or importing it in the Admin; from your shell it creates
  the package's only solution as a draft when the tenant lacks it (the MCP tool
  names the `cavelon harness new` command instead). Never guess a tenant or a
  solution, and never ask the person for an id they would have to look up:
  `cavelon tenant list --json` and `cavelon harness list --json` list the
  names, slugs and ids to choose from, and the person names one by its name.
  In their own terminal, a plain `cavelon init` asks them. Ask for the instance
  URL if you do not know it.

- **Connect a database, leaving the password with a person.** A database query tool
  can be edited and tested before apply with `db test-run <slug> --draft`;
  validate, test the unsaved query, then preview apply and obtain the person's
  approval. Draft tests need the Owner's PAT with `database_connectors.manage`.
  SSH keys, Kerberos keytabs, CA changes and weaker TLS are Admin steps too.
  The query needs a connection of the name and dialect its package names, tested
  successfully, in every tenant it is applied to. A personal access token
  holding `database_connectors.manage` (the tenant Owner, legacy Admin, or a
  superadmin in Tenant mode) may run `cavelon db connections create|update|delete`
  using public settings. A person changes the CA or weakens TLS in the Admin;
  `db connections ca` retains public-file uploads only on older instances
  that do not publish the restriction.
  Create sends no password and prints the Admin step from `needs_a_person`;
  a person enters it in Settings › Security & access › Databases. Never take
  a password as an argument, environment value, stdin, file or tool input.
  Private keys are refused by CA upload. Test with `cavelon db test <connection>`.
  Use the same connection name in every tenant and environment
  (`env/test.yaml`, `env/prod.yaml`), each pointing at that environment's
  database, so one package serves them all. `cavelon db instance` says which
  dialects this instance runs and the addresses it connects from, which the
  customer allows through their database's firewall; tell the person both
  before setting up a connection. `cavelon db login-script <dialect>` or
  `cavelon db login-script --connection <connection>` returns the script this
  build actually publishes (currently `read_only`), never an invented write
  script. The DBA replaces its password placeholder locally. Explore only
  the catalog with `cavelon db schema <connection> [schema]`, a read-only
  operation requiring `database_connectors.manage`. The instance tutorial is
  `cavelon docs get administration/database-connector-setup`.
  Keep connection settings outside packages: the query names only name and
  dialect. `allows_writes`, when published, is read-only kit output;
  enabling it and acknowledging write privileges stay in the dashboard.
  A password-bearing target's host, port or dialect change needs a person
  in the Admin; preserve `credential_required_for_target_change`.
  Older instances may lack these routes or keep management person-only;
  follow their published gate and direct a person to their dashboard.
  The dialects are `postgresql`, `mysql`,
  `mssql` (SQL Server) and `oracle`; an instance accepts those its OpenAPI
  publishes. A SQL Server login that can write keeps the
  connection's queries from running (`write_privileges_unacknowledged`) until
  it may only read or the Owner acknowledges it in the Admin, so ask for a
  read-only login. A stored-procedure query (`EXEC`, SQL Server only) needs
  one without any write privileges, acknowledged or not
  (`write_privileges_block_procedure`), and a procedure that only reads.
  `cavelon db connections` shows which exist, whether their
  last test passed, when their CA certificates expire and why a connection's
  queries, or its stored-procedure queries, cannot be enabled. A pull writes each query's SQL into
  `package/tools.yaml`, so the repository holds it: review it like code.

## The loop

When the instance advertises solution publication, an active solution's scoped
graph apply writes an unpublished draft. Read the explicit `publication`
report; older instances keep their previous behavior. Inspect it with
`cavelon harness publication <solution> --json`, run tests and fix readiness,
then review `cavelon publish --harness <solution>`. Show the person the pending
edits, blockers, remaining warnings, readiness checks and affected waiting runs
before requesting publication. Blockers must be fixed; the person's single
publish form can accept remaining warnings and live-traffic effects. Call
`solution_publish` with the preview's token to open that form, without asking
for an extra chat yes. A client without a usable form returns an own-terminal
command. Changed findings need a fresh review, including changes while the
form was open. Publication changes live traffic and always needs the person's
fresh MCP/own-terminal confirmation,
including in YOLO. Never force it from the kit. Conflicting versions, revisions
or affected waiting runs require a fresh review. Shared tenant resources keep
their existing behavior and are not isolated by the graph draft.
`cavelon harness discard-draft --harness <solution>` reviews removal of the
pending draft; `cavelon harness rollback --harness <solution>` reviews an earlier
pinned version as a new publication. Rollback first retains unpublished edits
in a pinned recovery snapshot and clears the draft when the confirmed request
succeeds. The instance may reject a confirmed rollback on solution scope.
Report the confirmed result and its warnings.

1. **Pull** the instance's editable package with `cavelon pull`. It protects
   local edits, including ignored tests and sections omitted by `apply`.
   Digests from 0.5.0 and earlier can include omitted edits. On upgrade,
   update the CLI and MCP server together and restart old processes. If
   0.5.0 writes to this folder again, the new protection does not apply.
   Read all paths from `error.details.files` in JSON or MCP. For a shortened
   text list, repeat `pull` with the same scope without `--force` and add
   `--json`. Review conflicts and commit the listed files. Without Git, move
   them outside the solution as a backup, pull with the same scope without
   `--force` and compare.
   If a concurrent edit or write error stops a pull, review completed writes
   and removals before retrying.
   `git diff` then shows what someone changed in the Admin. A test
   suite goes back to the file it came from, whatever its name. A solution's
   pull leaves the tenant-wide sections (the tenant's settings, its model
   list) out of the folder, and `apply` leaves them out of the solution's
   import. `pull --include-tenant-wide` writes them; `apply
   --include-tenant-wide` (the MCP tool's `include_tenant_wide`) imports them,
   for every solution of the tenant, so only with the person's say-so; its
   preview names the sections the confirm would import (`would_import`) and
   the active solutions the change reaches, and warns of a change only where
   one of those sections differs from the instance's.
   `validate` warns about a tenant-wide file in the folder
   (`tenant_wide_section`); on an instance that does not publish
   `include_tenant_wide`, `apply` imports such a file anyway and says so:
   remove it unless the person wants it. The instance does not apply
   `kb_orders` in an import into one solution: a solution's `apply` leaves it
   out and warns, also with `--include-tenant-wide`; `apply` in a folder
   without a solution applies it. When reviewing the diff for
   `search_documents`, distinguish the packaged `max_pointer_results`
   (default 0) from `reading.search_pointers` (default false). Check the
   local profile on each destination before recommending a positive cap.
   For an answering agent choosing between overview, lookup and originals,
   compare a level-11 standard research guide with the baseline. Prefer
   `addition` and `description_addition` to keep platform improvements.
   Reserve replacements for exceptions. Check the guide preview and
   coverage gaps before recommending a change.
2. **Edit** the files in `package/` (one file per schema section) and `tests/`
   (one file per test suite). See the cavelon-authoring skill.
   For a new ordinary chat/trigger solution, also author the connected Chat
   Start or Trigger Start with realistic saved demo input; an entrypoint
   agent alone leaves the Canvas debug entry incomplete. Follow the
   authoring skill's Canvas entrypoints reference, including its Masterloop
   iteration exceptions. This does not activate a trigger or run its demo.
3. **Validate** the package: `cavelon validate`. Use `--offline` when the
   instance must not be contacted; it uses cached metadata and reports checks
   it cannot make. Fix every error; `cavelon explain
   <code>` says what a code means and how to fix it. Besides the schema it
   finds duplicate slugs, handoffs and test assertions naming an agent the
   package lacks, fields the schema does not have (with "did you mean"), and
   skills, tools, knowledge bases, solutions and models the tenant does not
   hold (warnings: `cavelon pull` or `cavelon models list` refreshes that
   list; validate reads a list no command has read yet). The preview blocks
   those names, so validate does not say "Valid" while one is left;
   `cavelon validate --strict` fails on every warning. A line `Not checked:`
   names a check it could not make (offline, no list). After writing files by
   hand, run `cavelon fmt`: it fills in the defaults the export writes and
   numbers test cases in their written order, so the first `pull` after the
   apply rewrites only what changed on the instance. It drops comments, as
   pull does, and names each file whose comments it drops (`cavelon fmt
   --check` says so first): keep notes the person needs elsewhere.
4. **Preview**: `cavelon apply --env test` (or `--harness <name or slug>`). Nothing is
   imported yet. Read the preview: what is created, updated or deleted, which
   active solutions it reaches, what the target still needs (variables and
   secrets with the command that sets each, OAuth grants, runtime bindings,
   trigger identities), loop budgets, and what the instance ignores. A recent
   instance also lists each field it changes (`field changes`, `object.field:
   old → new`) and the fields it does not apply ("not applied", with the
   command that sets each). A blocked preview names each blocker with its
   code, package file and path, and hint; `cavelon explain <code>` says more.
   A preview that changes nothing says "Nothing to import" and stores no
   preview: there is nothing to confirm.
   **Database query changes need manage permission and the person's yes.**
   A PAT holding `database_connectors.manage` (the tenant Owner or a
   superadmin in Tenant mode) may apply them. A nonempty
   `database_queries.would_write` in the instance's preview needs person
   approval even on a draft: over MCP the client asks; from an agent's shell
   the person runs the printed confirm. A credential without that permission
   gets `database_query_needs_superadmin`, which stops the whole import;
   the blocker's hint names who this instance permits. To apply the other
   changes now, leave the query as the instance holds it
   (restore the tool's entry as the last pull wrote it, or remove its
   `database_query` block) and preview again. Matching definitions need no
   query confirmation, and a no-op preview stores nothing.
5. **Confirm** exactly that preview: `cavelon apply --confirm <preview-id>`
   (the line `apply` printed, with the same `--env` and `--tenant`). Exit 4
   means the preview is stale and nothing was imported: the target changed on
   the instance (`import_preview_stale`; a recent instance names what changed), the package files changed since
   (`preview_files_changed`, naming them), the preview is more than a day
   old (`preview_expired`), another preview was imported after it
   (`preview_superseded`), it was imported already (`preview_applied`), or it
   was discarded (`preview_discarded`). Preview again, show the new preview when the rules
   below say so, and confirm the new id. Use `--allow-stale` only when the
   person wants exactly the old preview imported. When the error lists
   `blockers`, the import's own check found them as it applied: fix what each
   names (the hint says how for a code the kit knows), then preview again.
   Discard a preview you will not confirm (`cavelon apply --discard <id>`, or
   `--discard all`), so no later agent confirms it; `cavelon status` lists the
   open ones with when each expires.
6. **Seed** knowledge when needed: `cavelon kb upload <dir> --kb <kb>`. It
   refuses before sending when a file is larger than the instance allows or of
   a type it does not accept, and a `.zip` unless the tenant has archive
   uploads on (`kb_upload_archive_enabled`) and it stays within their file
   count, unpacked size and compression ratio (exit 3, naming the limit and who
   changes it).
   Inspect status with `cavelon kb documents --kb <kb>` (`kb_documents` over
   MCP). A `held` document is not indexed or readable: ask a person with
   `knowledge_bases.manage_documents` to review and release it in the Admin.
   Neither release route accepts tokens, even from a person's terminal or in
   YOLO. Never call it or retry ingestion to get around privacy review.
   `kb files <document-id> --kb <kb>` lists conversion file ids and a privacy
   summary. `kb download <document-id> --kb <kb> --file <file-id> --output <new-path>`
   saves a readable PDF/workbook inside the solution; omit `--file` for the
   instance's normal (redacted where configured) download. Both download routes
   save the response bytes unchanged. The vault and
   conversion report stay with a dashboard person.
   For ordered collections, follow the
   [KB order profile workflow](../cavelon-authoring/references/kb-orders.md)
   to edit a profile snapshot, try an order and inspect preparation.
   **Updating a document**: upload the new version under the same file name.
   `kb upload` names each file that matches an active document of the
   knowledge base, and what happens to it depends on the instance (try it with
   `--dry-run` first):
   - Name-based replacement depends on the source. Order and sync documents
     can share the filename. A dry run reports `may_replace_by_name` when the
     list cannot establish eligibility. Check `replaced_document_ids` after
     uploading. `--keep-both` keeps both.
   - On an older instance the old version stays active next to the new one,
     and both answer: "faq.md exists (0f3c…) and stays active". Upload with
     `--replace`: where the instance's upload can replace by id, the old
     document is replaced once the new file is verified; where it cannot,
     `--replace` shows the documents it would deactivate after the upload and
     needs `--confirm <token>` even in the person's own terminal. If a file
     changes after the preview, get a new token before sending it.
   - A file whose content is already an active document is not uploaded
     again: "identical to the active document …; nothing new was created
     (deduplicated)", with nothing to wait for and nothing replaced. Where the
     instance publishes its documents' file hashes, `--dry-run` says it first
     ("nothing new would be created"; `--json`: `identical`, and
     `content_compared` false where it cannot tell).
   A test Sandbox gets its files with `cavelon sandbox seed <sandbox> <folder>`
   (isolated container) or `cavelon sandbox refresh <sandbox>` after the files
   were put on the VM (customer VM).
7. **Test**: `cavelon test run --suite <suite>`, then `cavelon wait <operation>`.
   See the cavelon-testing skill. A solution with a Masterloop node is run with
   `cavelon loop start <trigger>` (it previews; run the confirm command it
   prints) and followed with `cavelon loop watch <run>`;
   see the cavelon-long-running skill.
8. **Fix** what the results and traces show, and go back to step 2. Commit
   when a step works.

## The default route

A tenant answers its chat and widget, where a conversation names no solution,
with one solution: its **default route**. A fresh tenant's default is an empty
`default` solution, so a new solution built beside it answers nobody there.
`cavelon harness list` marks the default (DEFAULT), and `cavelon activate`
says when the solution it activated is not the default.

Activation can also take this route without `--make-default`. Read its
published preview: `takes_default_route: true` needs the person's yes,
including when `takes_default_route_from` and `_from_name` are both null
(assigning an unassigned route). False with null/null means no takeover.
An omitted flag is unknown, even if the schema declares a false default,
and still needs the person. Never infer the effect from instructions, a
default slug or other configuration. The preview reserves no state; the
successful activation's `took_default_route` and corresponding from/name
fields report the actual effect, which may differ. `status` shows the
preview too.

- Make the solution the default only when the user's request calls for it.
  If the intended routing is unclear, ask; it changes live traffic.
- `cavelon activate --make-default` (or `cavelon harness default <solution>`)
  previews the change, naming the current default. For a requested route
  change, proceed directly to its approval step without another chat yes.
  You cannot approve it yourself: over MCP the client asks the person when you
  call the tool with the preview's token; from your shell the person runs the
  confirm command it printed in their own terminal. `harness default` refuses a draft
  (`solution_not_active`, exit 4): only an active solution can be the
  default, so use `cavelon activate --make-default`.
- `is_default` in `harnesses.yaml` is not applied by `apply`; the preview
  lists it under "not applied".
- To try an active solution that is not the default, talk to it by name:
  `cavelon chat "<message>" --harness <solution>` (the `chat` tool over MCP)
  prints its answer, the session to continue with `--session`, and the
  conversation to trace. A draft answers only a person's token, as a
  Playground run. An active solution answers with its published version, as
  visitors get it; `--draft` tries its unpublished draft instead. On
  `chat_turn_timeout` the turn goes on and its answer is stored: read the
  conversation the error names instead of sending the message again.
- `cavelon deactivate --harness <solution>` takes an active solution out of
  live traffic: it previews, and only the confirm command it prints
  deactivates. Its status becomes `inactive`, not `draft`: it keeps its
  configuration, answers no live traffic, and `cavelon activate` puts it back
  through its readiness gate. It is the person's decision, like the default
  route; the default route itself is refused until another solution is the
  default.

## Confirm routine work; ask once for critical changes

A technical preview is not a request for a chat approval. Within the user's
requested work, read and confirm a preview that needs no person without
asking them again or showing every intermediate preview. For `apply`, check
`show_to_person: false` and no `needs_person` requirement. This includes
`apply` to a draft solution, or an active solution's explicitly reported isolated graph draft, in a test environment (no query
writes or other reason to show it to a person), `loop start` of a trigger
of a draft solution, `loop cancel` and `sandbox seed` of a test run or Sandbox
you started, `kb upload --replace`, and known routine `api` operations.
Summarize the outcome with the work. A preview needs the person's decision
when:

- the preview lists an active solution under "reaches active", or the target
  solution is active without explicit isolated-draft metadata;
- the preview says it changes skills, guardrails, tools, knowledge bases,
  tool bindings or web sources "that other solutions may use": an older
  instance's preview does not say which active solutions they reach;
- the environment is `prod` (`--env prod`), or the preview deletes anything
  (`--mode replace`);
- the preview changes tenant-wide sections (`tenant-wide: … change for every
  solution of the tenant, reaching the active solutions …`, after
  `--include-tenant-wide` or on an instance that imports them anyway): every
  solution of the tenant sees the change;
- the instance's preview lists query writes under
  `database_queries.would_write`: its SQL changes what agents may read from
  the tenant's database, even on a draft;
- the preview lists target needs (secrets, grants, identities): only a person
  can provide them, with `cavelon secrets set <name>` or in the Admin, as the
  preview names it.

**The person's yes is theirs to give.** For these, and for `tenant create` (a
new tenant on the platform), `variables set` that replaces a value (every
solution of the tenant reads it) and `variables delete`, `loop start` of a
trigger whose solution is not a draft (a run acts as the person and spends
budget), `limits set`, `models set-limit`, `trigger identity` (standing
authority for a trigger), `harness default`, `activate --make-default`,
`activate` of a solution its preview says a channel or trigger reaches,
whose activation takes the default route, or whose reach or route effect is unknown,
`deactivate` (they move live traffic), and `api` outside its known routine
operations, `cavelon` does not take your confirm as theirs. Their preview
says how in `needs_person`:

- `"client"` (over MCP, where your client can ask the person): call the tool
  again with the same arguments and `confirm` set
  to its token (for `apply`, the preview id). The client presents the preview
  and asks the person to approve exactly that change. Do not first ask for a
  separate chat yes. Nothing changes without their answer. A no,
  or no answer within 10 minutes, returns `confirm_declined` (exit code 5):
  ask the person what they want instead of trying again.
- `"terminal"` (your shell, or a client that cannot ask): the preview's
  `person_command` is the command the person runs in their own terminal, not with `!`
  in your session. Give them that command and wait; never run it yourself. A
  token is refused (`confirm_needs_person`, exit code 5).

A new variable needs no confirm. A solution needs none only when no channel
or active trigger reaches it and readiness explicitly publishes
`takes_default_route: false`. If the single read leaves `channel_count`
null, the kit reads the matching list row; an unreadable list, missing row
or missing count keeps reach unknown and needs the person.

Asking the person is the kit's responsibility alone. Use one personal approval
for each critical change; never answer on their behalf or reuse a previous
yes for a different change. This includes creating, changing or deleting a database
query and imports that create or change one, even on a draft.

Where the instance publishes `confirmations.enforced`, after the person's
yes `cavelon` asks it for an id bound to the token, tenant and exact request
(method, path and canonical body) and sends it along; you never handle it.
It is audited, usable once and lasts 10 minutes. The same personal access
token can issue it and send the change, so the instance cannot verify that
the person answered. After their yes, make the change directly: there is no
extra Admin approval step. Database passwords and **Allow write queries**
remain person-only, set in the Admin. `confirmation_required`
or `confirmation_invalid` (exit code 5) means the instance changed nothing:
show the person the preview again and let them confirm it (in the client's
dialog or their own terminal), never retry on your own.

**YOLO is explicitly enabled by the person.** A CLI invocation may start with
`cavelon --yolo …`, or enable MCP YOLO through the installer or their personal
`cavelon setup --mcp-mode yolo --yes` setting and restart the coding agent.
An MCP launch may also use `cavelon mcp --yolo`; `--no-yolo` overrides a saved
preference for that process. Never change this personal preference yourself.
Eligible
routine work then previews and executes internally; do not add a question
of your own. It is not a tool argument or repository setting, and you must
not enable it to work around a refusal. Its allowance is bound to the
process's original instance, resolved tenant, credential, local solution
folder, selected solution, environment and bindings. A different MCP target
uses normal policy; returning to the original scope may use its allowance
again. Eligible work includes ordinary draft imports, known routine API
operations and starting a trigger of the selected draft solution. Existing
tenant budgets still apply. Critical changes still ask once. Saved database queries, live or shared changes,
production and deleting imports stay critical. YOLO does not automatically
confirm Sandbox replacement, document replacement, run cancellation or
connection deletion. Permissions, secret handling, person-only operations,
server request binding and end-user database write consent remain unchanged.
Your host's own shell/tool approvals are separate.

**Over MCP, confirm with the preview's token.** `api`, `tenant_create`,
`variables_set` where it replaces a value, `loop_start`, `limits_set`,
`models_set_limit`, `loop_cancel`, `sandbox_seed`, `trigger_identity`,
`harness_default`, `deactivate`, `activate` of a solution a channel or
trigger reaches, whose activation takes the default route or whose reach or
route effect is unknown, or with `make_default`, and
`kb_upload` where it would deactivate documents return a `confirm_token` with
their preview. Read
the preview, then call the tool again with the same arguments and `confirm`
set to that token; it makes exactly the change shown, after the person's yes
where the preview says `needs_person`. `confirm: true` is
refused (`confirm_token_required`), and a token of another change returns the
new preview with `token_mismatch` (exit code 4): review that one instead. Tool
arguments are spelled in snake_case (`make_default`, `keep_both`, `dry_run`);
an argument a tool does not list is refused (`unknown_argument`) with the
closest one named. Over MCP the next steps a tool returns (hints, `next`,
`resume`, `next_command`) are tool calls, `harness_default {"solution":"support"}`:
make the call as written, filling a value in angle brackets (a
`confirm_token` comes from that tool's preview).

Use the preview's `next_command` when it is present. If the preview gives
`person_command`, show that shell command to the person for their own terminal.
Treat `confirm` as display text. If both command fields are absent, follow the
`confirmation_hint` when present. Input from stdin must be supplied again.

**From your shell, `--confirm` takes the same token, where you may confirm.**
Run by a coding agent, `loop start` of a draft's trigger, `loop cancel`,
`sandbox seed` and `kb upload --replace` print their preview with a confirm
token and the command that confirms it (`… --confirm <token>`). Read the
preview, then run exactly that command within the authorized work. Keep
`--wait` and `--timeout` when a KB replacement preview shows them. Request a
fresh preview if either the files or the wait policy changes. A stopped
replacement can report already confirmed paths in `confirmed_uploads`. Check
the knowledge base before retrying any path in `unconfirmed_uploads`. Changes
that need the person's yes put the confirmation value in the command the
person runs in their own terminal. A bare `--confirm`, as the docs show it for
a person's terminal, changes nothing
from your shell and exits 5; a token of another change exits 4 with the new
preview. A line printed before its preview exists ends in
`--confirm <confirm_token of its preview>`: run the command without
`--confirm` first for the preview and its token.

**`cavelon api` from your shell has the guards of the MCP `api` tool**, since
`cavelon` sees that a coding agent runs it:

- Known routine mutations print a preview and token you may confirm within
  the requested work without a separate chat approval. Critical or unknown
  mutations instead name the person's own-terminal command; you cannot send
  those yourself with a token (`confirm_needs_person`). Over MCP they require
  the person's answer in the native dialog.
- It refuses an operation the instance keeps for a person
  (`operation_for_a_person`) and a body that sets a field the instance marks as
  a secret value (`secret_field_for_a_person`), with or without `--confirm`,
  with exit code 5 (needs a person). `cavelon api describe <operation>` shows
  both marks up front.
  Tell the person what the error's hint says; for a secret field, send the rest
  without it and let the person enter the value (`cavelon secrets set <name>`
  or the Admin). Never work around a refusal in any way.
- Its `@file` body, `--file` and `--output` stay inside the solution folder.

`cavelon secrets set` and `cavelon secrets delete` are refused from your shell
(`operation_for_a_person`, exit 5), with or without `--confirm`, before a value
is read or anything is sent: give the person the command from the error's hint
to run in their own terminal.

`activate` goes through the readiness gate only, and only with a token that
may activate. It never forces: activating without the evidence stays a person's
decision in the Admin, so do not ask for it as a shortcut.

## A Masterloop parent and its iteration solution

A parent whose Masterloop node runs another solution (its iteration solution)
and that iteration solution are two solutions, applied and activated one at a
time. The iteration has no test of its own: the parent's loop suite is its
evidence. Keep this order; it needs no override:

1. **Apply the iteration solution** (`cavelon apply`, then `--confirm`). It
   stays a draft.
2. **Apply the parent**, with the iteration solution's id under
   `runtime_bindings` in its `env/<name>.yaml`. A draft parent binds a draft
   iteration; an active or paused parent refuses one
   (`runtime_draft_iteration_needs_draft_parent`), so apply the pair into a
   draft parent.
3. **Run the parent's loop suite** (`cavelon test run --suite <loop-suite>
   --wait`), with a trigger case whose loop runs through the iteration solution.
4. **Activate the iteration solution**: `cavelon activate --harness <iteration>`.
5. **Activate the parent**: `cavelon activate --harness <parent>`.

When `apply` or `activate` meets a step out of order, its `hint` says which
step and repeats the order (`cavelon explain <code>` too). Do not work around it.

## Long-running work

`kb upload`, `test run`, `loop start`, `sandbox seed` and `artifacts export`
return operation ids at once. `cavelon wait <ids> --timeout 90s` polls for
up to 90 seconds. Over MCP, `operation_status` checks once by default and
caps a requested timeout at 50 seconds. After a positive timeout, both
allow up to five extra seconds for a final check shared by all open IDs.
Include that time in your shell limit. `waited_ms` includes the final
check. Use `resume` for pending work or checks (exit 6). Exit 5 means a person must act (an approval, a paused
loop): tell them, with the link `wait` prints.

**Never approve anything.** An approval is decided by a person, or by an API
key an owner granted the explicit scope `approvals.decide`; never by you, and
not through `cavelon api` either, even when the token could reach the route.

Loops, Sandboxes and execution identities have their own skill:
cavelon-long-running.

## Exit codes

0 ok · 1 other error · 2 usage · 3 validation failed · 4 conflict or stale
preview · 5 needs a person · 6 timed out (still running) · 7 not authorised ·
8 server or network error.

For `invalid_json_response` on a changing operation, read the current instance
state before trying again. A success status with unreadable JSON may follow a
change that took effect.

## Where to read more

- `cavelon docs search <query>` and `cavelon docs get <page>`: the instance's
  own docs, for its version. They are in English; a German question works for
  the core concepts, English words for the rest. `cavelon docs get index`
  lists every page. A page marked "Platform page" (`mark` in `--json`)
  describes an operator's actions this token cannot take: tell the person who
  can, never ask for a Platform-mode token.
- `.cavelon/inventory.md`: the tenant's solutions, knowledge bases, tools,
  skills, models, test suites and sandboxes from the last pull; `cavelon sandbox list` for their
  current state and mode.
- `cavelon api list --search <word>` and `cavelon api <operation>`: any API
  operation the workflow commands do not cover.
