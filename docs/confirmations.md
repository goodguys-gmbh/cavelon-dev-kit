# Confirmations and YOLO mode

The kit separates checking an exact change from asking a person to approve it.
Routine development inside the work you requested should continue without a
question at each step. Critical changes still need your own answer.

## Default behavior

An ordinary draft import has two technical steps: `apply` previews it, then
`apply --confirm <preview-id>` imports that exact preview. An agent may perform
both steps within your requested work when `show_to_person` is false and there
is no `needs_person` requirement. It reads the preview and reports the outcome;
it does not need an extra chat approval. Known routine `api` operations use the
same approach with their preview's `confirm_token`.

Pure POST searches need no confirmation when the instance marks the operation
`x-cavelon-read-only: true` in its OpenAPI. `api list`, `api describe` and actual
CLI/MCP calls use that same classification. Person-only and explicit instance
confirmation requirements take precedence. Older instances without the marker
keep the conservative POST confirmation behavior; a POST verb or a description
that mentions reading alone does not establish the operation's effects.

When a change needs you, the preview says `needs_person`:

- `client`: the agent confirms the exact preview and the client presents one
  native approval dialog with the change and its target. No separate chat yes
  is needed before that dialog.
- `terminal`: the client cannot ask you, so run `person_command` in your
  own terminal. The agent cannot run that command on your behalf.

In a preview that can be confirmed, `next_command` gives the CLI command or
the MCP tool call with its arguments. When `needs_person: "terminal"` is
present, copy `person_command` instead, which is the shell command for the
person. Shell handoffs bind the original folder, instance and tenant, and
preserve the effective options. They carry the actual confirmation value where
one is required. The existing `confirm` field keeps its original display
text for compatibility. Read `confirmation_hint` for manual steps, including
who reruns a command that used standard input, what data to supply again and
how to confirm. A blocked preview has no confirmation command. Running
`cavelon fmt` in the project folder formats all package files. Its
`--check` output only describes what would change at the time of the check.
Use PowerShell if `cmd.exe` would have to pass a percent sign or an
exclamation mark literally.

A refusal or unanswered dialog changes nothing. The agent must not retry to
obtain a different answer or treat an earlier approval as consent to another
critical change. An operation reserved for the Admin remains there.

If the client advertises approval dialogs but its form request fails, the kit
returns `confirm_needs_person`, with `details.needs_person: "terminal"` and
the exact command in `details.person_command` when it can be replayed safely.
A cancelled or unanswered form follows the same handoff.
After a failed form request, later previews on that MCP connection use the
terminal route; restarting the connection lets the client offer dialogs again.
An explicit No remains `confirm_declined` and is never retried automatically.

For [solution publication](solution-publication.md#publish-from-your-coding-agent),
the form names the publication and asks you to accept the displayed readiness
warnings and effects on live traffic and waiting runs. The kit shows blockers,
warnings and check results first, binds the review to the preview, and checks
it again after the MCP form's approval. This is one personal approval step;
readiness blockers cannot be acknowledged away.

## Opt in to YOLO for routine work

A person can enable YOLO in the one-line installer's second question. This
also works on updates. Restart the coding agent afterwards: it starts Cavelon
automatically and the new MCP process reads the personal choice. There is no
need to start MCP by hand or edit the agent's configuration.

To change just that choice later:

```bash
cavelon setup --mcp-mode yolo --yes       # enable for new agent MCP sessions
cavelon setup --mcp-mode standard --yes   # disable for new agent MCP sessions
```

It is stored in `automation.json` in the personal Cavelon config directory,
alongside the login settings, never in a solution or plugin cache. A running
MCP session keeps its startup choice. Invalid settings start MCP in standard
mode with a warning; setup refuses to overwrite them. This preference applies
only to MCP, not ordinary CLI invocations. A custom MCP launcher using another
account or `CAVELON_CONFIG_DIR` has its own preference; an older CLI cannot read
it and must be updated first.

For scripts or a custom launcher, explicit process options override it:

```bash
cavelon --yolo apply --env test
cavelon mcp --yolo
cavelon mcp --no-yolo  # standard mode even if the personal preference is YOLO
# Bind MCP automation to the environment your tools will use:
cavelon mcp --yolo --env test
```

YOLO performs the technical preview and confirmation internally for eligible
routine changes. An ordinary draft import therefore needs one call instead
of two. Validation, target checks, the instance's preview and stale-request
checks still run. If that preview reveals a critical effect, the command
returns the normal approval step instead of importing automatically.

The allowance belongs to that process's original target: instance, resolved
tenant, credential, local solution folder, selected solution, environment and
its bindings. Each eligible action checks that scope. A different MCP target
uses normal confirmation policy; returning to the original scope may use its
original allowance again. To enable YOLO for another scope, start a process
with that target explicitly selected. YOLO is not an MCP tool argument or a
`cavelon.yaml` option, and a repository cannot silently enable it. Select
standard in setup or use `--no-yolo` to use standard behavior. Every new MCP
process binds its allowance to its own original target; the personal preference
does not grant standing permission for other targets.

| Operation | Default | With YOLO in the same scope |
|---|---|---|
| Read, validate, inspect traces, ordinary tests | Runs without a kit approval dialog | Same |
| Ordinary draft import with no shared or live effects | Preview, then the agent confirms its id | Internal preview, then import |
| Known routine generic API change | Preview, then the agent confirms its token | Internal preview, then send |
| Start a trigger of the selected draft solution | Preview, then the agent confirms its token | Internal preview, then start within existing tenant budgets |
| Critical change | One personal approval step | Same |
| Unknown API mutation or unclear effects | Personal approval required | Same |
| Person-only operation, secret or credential handling | Existing refusal or Admin route | Same |

An active solution's graph draft qualifies like an ordinary draft import only
when the instance explicitly reports a matching harness, published version and
draft revision, and known scope without shared/live/query effects. Missing or
partial metadata keeps the existing critical confirmation. Publish remains a
separate person-reviewed step.

Not every token-only command is eligible for automatic execution. In
particular, replacing knowledge-base documents, replacing a Sandbox workspace,
cancelling runs and deleting connections retain their preview and confirmation
steps. A draft label alone does not make every operation routine.

When KB replacement includes separate deactivation, confirm with the exact
preview token, including in your own terminal. The token covers the file
contents and the deactivation timing. Copy the printed command with its
`--wait` and `--timeout` if shown. With `--wait`, the kit waits for verified
ingestion before deactivating old documents separately. When the instance
performs the replacement itself, it retires the old documents when it accepts
the upload. Get a fresh preview after changing a file or the wait policy.

The kit separately deactivates an old document only when the upload confirms
its replacement. A matching file hash in the response confirms the input.
A name match can also confirm it when the input name is unique across the
upload, no ZIP archive is included, and exactly one new document has that
name. The preview flags when a hash is required. After uploading, check any
skipped deactivation with `cavelon kb documents --kb <kb>`.

After confirmation, the kit checks every file before the first upload and
checks each batch again just before sending it. If a check fails, the kit
reports what the instance already confirmed, stops sending and applying
separate deactivations, and asks for a fresh preview.
A file can still change in the small window between its last check and transmission.

## What still needs your decision

The existing critical gates remain: live routing and activation effects,
changes to active published graphs (or unknown isolation), publication and
rollback, draft removal, tenant-wide settings, deletion or replacement
imports, production imports, limits and budgets, trigger identities, and
unknown API changes. Creation, modification and deletion of saved database
queries remain critical even when the selected solution is a draft: their
SQL definitions can affect other agents in the tenant.

Permissions, person-only operations, secret handling, credential changes and
the instance's TLS restrictions remain in force. YOLO does not change a
saved write query's `requires_confirmation` setting or the end user's
approval of an actual database write. Tests and runs still consume their
normal budgets; YOLO grants no extra quota.

The instance's one-use confirmation id still binds the credential, tenant and
exact request. It is a technical request check, separate from the kit's
choice of when to ask you. A native approval is never fabricated to execute a
routine operation.

Your coding client's shell or tool permissions are separate. Cavelon's
`--yolo` cannot disable those dialogs, and a host's automatic-approval mode
cannot answer a critical Cavelon dialog for you.

See [Security](security.md#every-changing-command-and-its-guard) for each
command's guard and [MCP](mcp.md#how-agents-use-it) for the tool protocol.
