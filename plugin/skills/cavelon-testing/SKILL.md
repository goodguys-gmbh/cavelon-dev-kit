---
name: cavelon-testing
description: Testing and optimizing a Cavelon solution - writing test suites in tests/, running them with cavelon test run, waiting for results, reading traces with cavelon trace, and improving prompts, tools and retrieval from what the traces show. Use when the user wants to test, evaluate, debug or improve the answers of a Cavelon solution, when a test run fails, or before activating a solution.
license: Apache-2.0
---

# Testing and optimizing a Cavelon solution

Readiness comes from the instance's published test gate and other checks;
package validation alone does not establish it. Test against a draft solution or a test tenant
(`--env test`), never by trying things on an active solution.

Before instance tests, follow cavelon-loop's connection readiness check:
discover the actual session's Cavelon tools and call `whoami`. Tell the
person immediately if discovery, login or instance access fails. Announce
CLI fallback and check its `whoami` too; never claim tests ran without their
successful instance results. Loaded skills alone do not prove connectivity.
An intentionally CLI-only setup checks `cavelon whoami --json` directly.

## Framework API

Use `cavelon framework test --json` or MCP `framework_test` for the
offline invoice comparison after `init --framework`. B expects ten correct
decisions with zero simulated Solution runs. In a mixed project A expects
ten runs and C six, including three missing amounts. Validate the package
separately. The simulation never executes project code or a real webhook.
Test the backend with mocked HTTP responses too. An ambiguous delivery
requires reconciliation under the original event ID before a retry.
For PDF and image invoices, test that missing, incomplete or inconsistent
page diagnostics cause manual review in B and C, even when the total matches.
A platform must support optional diagnostics to establish coverage. Verify
that conversion is attempted once and that genuine blank pages are accepted
when the other pages and the controlled invoice layout check out.

## Canvas debug readiness

For a newly authored ordinary chat/trigger solution, check its connected
Chat Start or Trigger Start as well as its suites. The Chat Start should
have a useful `config.demo_message`; a Trigger Start should bind the right
`config.trigger_slug` and save `config.demo_payload` matching that trigger's
payload contract. Check a realistic happy path and a relevant edge case in
the suites. The cavelon-authoring skill's Canvas entrypoints reference covers
the package shapes and exceptions for Masterloop iteration harnesses.

After apply, inspect the saved input and route in the draft's Canvas when
the UI is available (`cavelon docs get concepts/playground-and-debugging`).
**Run demo executes real tools**, including external writes. Check the test
tenant, bindings and effects before running it; no secret belongs in demo
input. If you cannot inspect the UI, report that check as outstanding rather
than claiming a Canvas run from package validation alone.

## Test suites

Suites live in `tests/`, one YAML file per suite, and `apply` imports them with
the package. Each suite has cases, and each case one or more steps (a user
message and what a good answer must contain or do). Copy the shape of an
existing suite from `cavelon pull`, or read `cavelon docs search regression
testing`.

Keep numeric IDs in case metadata as integers when the test requires a
number. A quoted ID is a string. Check the original digits in the test file
against the intended target if the preview reports possible rounding.
The check counts occurrences across the import, even after a case is
renamed, reordered or given another type. For another target, pull it
into a separate empty folder to check the digits. Correct just the
affected digits and preview again. If comparison failed,
restore export access before retrying an unattended import.

Write cases for:

- the questions the solution exists for, with the facts a good answer needs;
- edge cases: out of scope, ambiguous, a follow-up in the same conversation;
- the tools it must call, and the ones it must not (`tool_called`,
  `tool_not_called`, below);
- what it must refuse or hand over, and to which agent (`handoff_to`,
  `answered_by`);
- in a pipeline with an approval: the cases that must reach it, and the ones
  that must not.

For a suite that answers from an ordered collection, see
[Answer and test](../cavelon-authoring/references/kb-orders.md#answer-and-test)
for `settings.external_refs`, `ordered_corpus_unaddressed` and signed-in Chat.

## Assertions: tools and routing

A step's `evaluation_criteria` can hold, besides the judge's criteria (plain
sentences), **assertions**: objects with a `type` and a `value`, checked in
code before the judge runs. A failed gating assertion fails the step whatever
the judge says, so use them for facts with one right answer. Where the schema
offers `gate: false`, a report-only assertion is evaluated and shown without
failing the step; the plain-language reference in cavelon-authoring has an
example. Check the criterion schema before using that field.

| Type | Value | Passes when |
|---|---|---|
| `tool_called` | tool slug | the step called the tool |
| `tool_not_called` | tool slug | the step did not call it |
| `answered_by` | agent slug | that agent produced the answer (it made the step's last model call) |
| `handoff_to` | agent slug | the step handed the turn to that agent |

The answer text cannot show which agent wrote it, so make routing part of the
regression wherever a solution has a handoff. For an entry agent that should
hand price questions to a ticket agent:

```yaml
test_cases:
  - name: Family ticket price goes to the ticket agent
    steps:
      - user_message: What does a family ticket cost?
        evaluation_criteria:
          - States the price of the family ticket.
          - {type: handoff_to, value: ticket-agent}
          - {type: answered_by, value: ticket-agent}
          - {type: tool_called, value: search_documents}
  - name: Opening hours stay with the front desk
    steps:
      - user_message: When are you open?
        evaluation_criteria:
          - States the opening hours.
          - {type: answered_by, value: front-desk}
```

`answered_by` with the entry agent's slug checks the opposite: that a question
stays where it is. A consulted agent is a tool call of the agent that consulted
it, which still answers, so check a consultation with `tool_called` and the
consult tool's name, not with `handoff_to`. Use the slugs from
`package/agents.yaml`.

`cavelon validate` checks the assertions against the instance's package
schema where the schema describes a step's criteria (`cavelon schema
test_suites.test_cases.steps.evaluation_criteria` lists each shape): a
misspelt `type` is one error with the closest type, an `answered_by` or
`handoff_to` naming an agent the package lacks is an error, and a
`tool_called` or `tool_not_called` naming a tool that is nowhere is a warning,
each with "did you mean". Cases and steps run in their written order once
`cavelon fmt` has numbered them (`sort_order`, `step_order`); left out, the
instance orders cases by name. Where the schema does not describe a step's criteria, it
warns `test_assertion_unchecked`: an instance that does not know a type grades
it as a judge criterion instead of checking it, so read `cavelon docs get
concepts/regression-testing` for the types the instance knows before relying on
`answered_by` or `handoff_to`.

## Trigger output checks

Inspect a completed trigger's output before choosing its assertions. A text
agent returns text directly; it has no implicit `answer` JSON field. Omit
`json_path` for text and check the output itself, for example:

```yaml
type: trigger
trigger:
  trigger_slug: stock-updated
  input: {item_id: DEMO-SKU-0, quantity: 0, active: false}
  expect_status: completed
  output:
    - contains: "quantity=0; active=false"
```

Use `json_path` only for structured JSON output and a path that the actual
output contains. Prefer `contains` or a bounded `matches` pattern when exact
punctuation is not part of the requirement. A completed run can still have
failed assertions; fix and rerun those before calling the suite passed.

## Testing an approval

A test run never waits for a person and never approves anything. A run that
reaches an Approval node ends there: its trace records that the approval was
reached (`test_approval_reached`), with the approval's title and instructions,
and the scored answer may instead show the preceding agent's structured output.
For a required approver, gate on the selected role in the answer's approver field
or memo row. Check the approval span for routing evidence. The branches after
the decision (approved, rejected, expired) are never reached by a test; a
person checks them on a draft solution by deciding a real approval, and you
never decide one.
Who may decide (`approvers`, `forbid_self_approval`) is enforced when a person
decides, not in a test: with tiers by amount, write one case per tier that
reaches the approval, and leave the refusals to the instance.
`examples/expense-approval` in the dev-kit repository has such a suite.

## Running

```bash
cavelon apply --env test            # preview, then --confirm <preview-id>
cavelon test run --suite <suite>    # returns operation ids at once
cavelon wait <operation-id> --timeout 90s
```

`wait` checks up to five IDs at once. After a positive timeout, open IDs
share one final round of up to five extra seconds. Leave room for it in
your shell timeout. `waited_ms` includes that round. Optional details use
only time left after verdict checks. `--timeout 0` checks once. Use
`resume` for pending IDs, including any it could not check. A running
batch is checked on the first poll and on progress. Use the latest valid
verdict for each pass ID. A correction replaces an earlier failure. A
timeout or missing verdict preserves it.
Even when the operation succeeded, `unknown_results` means the linked
test verdict could not be established. Missing verdicts and contradictory
evidence of success give exit 1. A positive `failed` count takes priority.
When absent, use `behavior_evaluated` minus `passed` if available. With
only a rate, 1 passes and lower values fail. A failure reported with
`failed_cases: null` has no exact count. A completed batch needs a
verdict for each planned pass. Without a plan it still needs at least
one run and a verdict for each listed run. Keep any known failures. Retry the indicated `wait` or MCP
`operation_status` before accepting the result.

`test run --wait --timeout 5m` does
both in one call where your client allows long commands; when its wait ends
first, its last line is the command that resumes, with the same timeout.
If the operation succeeded but its verdict timed out, `start_status` is
the earlier run state. Exit 1 can also mean a case failed. When available, the output names the
cases that did not pass and why, and `cavelon trace <run>` shows each one.
This case-result exit code is separate from the instance's readiness verdict,
which can use a configured pass threshold, tag minimums and gate profile. Exit
1 also means the run measured nothing comparable (steps not run, technical
errors, no pass rate): it is no evidence the solution works, so do not go on to
`activate`; find the cause and run again. Exit 5 means answers wait for a
person's verdict or a value a case needs: tell the person.

Besides `pass`, `fail` and `error`, a case's step can end in a status that is
no verdict; `cavelon explain <status>` says what it means and what to do next:

| Status | Means | Next |
|---|---|---|
| `calibration_required` | Not run: a knowledge base it needs had no ready documents, or a `{{var:…}}` value was not set, when the run started (exit 5) | Wait for the documents or set the value, then start a new run |
| `pending_review` | Ran; the answer waits for a person's verdict, because Auto-Evaluate is off (exit 5) | Tell the person |
| `not_run` | The step produced no result: the run stopped or was cancelled first (exit 1) | `cavelon trace <run>`, fix the cause, run again |
| `skip` | A person parked the case with a Skip verdict, or the run was cancelled before it (exit 1) | Run again, or leave it to the person |
| `not_evaluated` | A preparation step (`evaluate: false`): it ran and is not scored | Nothing |

The case's own reason (which knowledge base, which value) is in the output of
`test run --wait`, `wait` and `cavelon trace <run>`.

Without `--suite`, `test run` runs every suite of the solution except those
that never vote in readiness: a campaign's question check (tagged `engagement`
and `rule:<id>`, made by the Admin's Engagement editor, and never part of the
package), or a suite a person switched out of the vote. They are listed under
`skipped` and never change the exit code; a failed question there is a content
gap for the campaign's author. `--suite <name>` runs one when asked.

`--profile <key>` runs a suite's run profile (its `settings.profiles`, chosen
by tags) instead of the whole suite, for example a smoke profile before a
deploy; without `--suite`, every suite that has it, the others skipped as
`no_profile`. Where a suite's `gate.profile` names a profile, only a run of it
counts for publishing: run that one before asking for activation. `--tags`
runs the cases carrying one of the tags and never counts for publishing.

### Experience: what the agents learned

Where agents learn from finished runs (`experience_config`), a test run hands
their stages the released insights as any run does. `--experience off` runs
without them; `--experience waiting` adds the insights that still wait for a
person's review, to try one before a real run receives it. Either is a
measurement: it votes for no release gate or readiness and is no baseline, so
never take it as the run that lets a solution activate. No test run writes
or counts anything on an insight. `test run --wait` and `cavelon trace <run>`
show what the agents held and what the stages were handed; `handed 0` while
the agents hold insights usually means `scope_path` keeps them apart and the
cases' inputs carry other values than the real runs that filed them.

One run with and one without proves nothing, since a model varies from call to
call: compare a run profile with repetitions both ways. To check what an agent
proposes at an Approval, use a trigger case with `expect_status:
reaches_approval` and an output assertion on the proposal; no judge is needed.

## Database query tools

Test edited package SQL before apply with `cavelon db test-run <slug> --draft
--value <name>=<value>` (MCP `db_test_run` with `draft: true`). It runs local
validation, resolves the connection in this tenant and saves no query.
It needs the Owner's PAT with `database_connectors.manage` or the Admin;
an API key is refused. Use `db instance` and the connection test's published
SSH, engine, private-target and redirect evidence to check the actual setup.
Passwords, keytabs, SSH keys and CA/TLS decisions stay in the Admin.

For large integer IDs, keep every digit in `--value` or the MCP `value`
strings. Saved and draft tests preserve integer literals as JSON numbers.
Read the raw JSON or use an integer-preserving reader. Ordinary JavaScript
`JSON.parse` can round them. Use `--json` for cells shortened in a table.

Test a solution with database query tools against a test database, never the
customer's live one: the test tenant (`--env test`) has a connection of the
same name pointing at a test database with known rows, set up by a person in
the Admin. Then:

- A step can assert the agent calls the query (`tool_called` with the tool's
  slug), and the judge checks the answer against the known rows.
- For identity-scoped queries (`end_user.*`), choose a test Chat User of the
  acting tenant: `cavelon whoami` shows the tenant;
  `cavelon api list_chat_users -p tenant_id=<tenant_id> --json` lists its
  identities (`chat_users.view` is needed). Use
  `cavelon test run --suite <suite> --as-chat-user <id> --wait --timeout 5m`
  or `cavelon chat "<message>" --harness <solution> --as-chat-user <id>`.
  A personal access token needs `knowledge_bases.view` and `end_users.read`,
  besides permission to run the suite. Knowledge reads use that person's
  groups, and queries bind their identity. The override is on each run
  request: never edit a saved suite just to choose a test reader.
- A person chooses the test identity in the Admin or with their personal
  access token. When `needs_a_person_when` matches and no unconditional restriction applies, the kit
  refuses an API key on `test run --as-chat-user` and on `db test-run` for
  a query with `end_user.*` parameters before execution (`key_needs_a_person`,
  exit 5). Ordinary key query tests, unrestricted readers and a suite's
  reader already saved by a person remain usable in CI if the credential may
  send the operation. A role-withheld operation exits 7 before execution. `whoami` and
  `api describe` show the instance's condition. Do not parse its reason or
  refuse an unknown conditional operation; generic API calls and instances
  that omit the list leave authority to the server.
- For an `end_user.email` parameter, check the published `email_verified`
  flag. A manually created, unverified Chat User cannot prove the address:
  its query answers `identity_required` and asks for sign-in. Verification
  comes from the widget's email code or SSO. An older instance may omit the
  flag; do not infer verification from an email being present.
- Check one identity's known rows, another identity's different rows, and
  an audience run that asks for sign-in. Omit the option to use the suite's
  saved reader (audience by default); an audience run has no identity, so a
  query with an identity parameter or without `allows_anonymous` runs
  nothing. Assert the query tool was called and the answer contains only
  the chosen identity's rows. A deleted or cross-tenant reader must be
  refused, not fall back to audience. An older instance may not support a
  reader override, or may refuse a PAT on it even with reader fields:
  follow the command's actionable refusal and ask its operator for support.
- To check what an identity-scoped query returns for one customer, the tenant
  Owner runs it once with `cavelon db test-run <query> --value <name>=<value>`,
  identity parameters included; it shows what the model would see. A list
  parameter's value is a JSON array: `--value 'skus=["X-1","X-2"]'`. Never put
  a real customer's data into a test file.
- An Oracle query is test-run the same way. Save-time refusals of PL/SQL,
  `DBMS_*`/`UTL_*` packages, database links or a write's `RETURNING`
  (`forbidden_keyword`, `write_statement_refused`) come before any test run.
  `cavelon validate` warns of them in one recognizable read or write; a PL/SQL
  block or several statements are refused only by the instance, on save.
- A read stored-procedure query (SQL Server) is test-run the same way; the
  instance refuses the run while the connection's login can write or the
  procedure's definition writes or cannot be read, with a code
  `cavelon explain` explains. A run whose procedure committed or rolled back
  fails with `query_failed` and a `notice`: the query is switched off, and a
  person fixes the procedure. `cavelon db test <connection>` lists the
  procedure queries whose procedure no longer passes (`procedure_findings`).
- For a write query, `cavelon db test-run` is a dry run that rolls back,
  provided the connection permits writes. Check the returned `kind`,
  `dry_run`, `rolled_back`, `affected_rows` and `committed`; missing fields
  on older instances and null commit evidence are unknown, never proof of
  rollback. Check `writes_not_allowed`, `too_many_rows_affected` and
  save-time `write_statement_refused`/`write_procedure_definition_refused`
  with `cavelon explain`. Never retry `write_outcome_unknown`; a person
  checks the database before any repetition. Query-definition approval and
  `requires_confirmation` before executing a chat write are separate.
- A direct workflow Tool Call write with confirmation enabled answers
  `confirmation_unavailable`. Keep confirmation on for chat. A query without
  it writes only from a schedule, a webhook with a checked secret header, or
  Run now, or from a direct Tool Call after the latest approved Approval
  decision with no later agent stage. A later rejection revokes approval;
  an agent never uses that exception. Test rejected, bypass and intervening-agent
  paths for `write_needs_confirmation` and zero writes. Operator test surfaces
  (Playground/voice, suites, debug runs and dashboard/PAT chat) always dry-run
  writes; check `surface`, rollback and commit evidence, never infer it from
  missing fields. Retain model-only arguments and trigger identity checks.
  The shared `max_calls` budget counts across direct nodes,
  Agent stages, `for_each`, concurrent branches and resume; expect
  `tool_call_limit_reached` on the next call and `refused` run evidence.
  A direct node fails with that code; an Agent receives the tool's refusal.
  Test both mixed-call orders, repeated Agent stages, a fresh
  run's reset and a resumed run's restored count. Agent per-turn limits also
  apply. Read queries have no run cap, and ordinary chat limits are unchanged.
  Fake kit tests prove response handling, not this shared runtime budget or
  workflow acceptance.
- `cavelon db runs <query>` lists each run's outcome and error code (never a
  value or a row), and `cavelon trace` shows the code a failed call answered
  the model with on the tool's span (`error_code`); `cavelon explain <code>`
  says how to fix it.

Unattended schedules, where offered by the instance, are enabled by a person in
the Admin. A schedule or automatic run is useful regression evidence. Before
activation/publication, run the manual selection required by the instance's
published readiness policy: its gate profile when configured, otherwise the
whole suite. A whole-suite run does not substitute for a required gate profile.
Read the instance's current Graph Check errors and published catalog; fix the
named node/configuration before trying activation again.

On an instance with graph drafts, testing/Playground and live traffic may use
different graph versions. Read `cavelon harness publication <solution> --json`
and the instance's run/version metadata; a passing draft test does not put its
changes live. Review `cavelon publish --harness <solution>` only after fixing
readiness, and follow its person-confirmation instruction. Older instances
keep their existing execution behavior.

## Reading what happened

```bash
cavelon trace <test-run-id or operation-id>                                   # cases, assertions, answers, judge's reasoning
cavelon trace <conversation-id> --kind conversation                           # one case's traces
cavelon trace <conversation-id> --kind conversation --trace <trace-id>        # one trace's spans
cavelon trace <conversation-id> --kind conversation --trace <trace-id> --span <span-id>
```

Go down only as far as you need: the summary first, then the failing case's
trace, then the one span that went wrong (the model call, the tool call or the
retrieval). Output is bounded; run the command each level prints as printed: it
carries the id its route needs. A case's traces are under its
`conversation_id` (a trigger case's under its `run_id`, `--kind trigger`), not
under the test run's id; a wrong id answers with a hint naming the right one.
The spans list suggests the span to open first: the one that failed, else the
last model call, else the knowledge search.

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

Each step lists its assertions with pass or FAIL (`Assertions (1 of 2
passed)`, then one line each with the expected and observed value of a failed
one and the reasoning), the judge's criteria with their scores, and the
answer it judged, shortened (`assertions[]` and `answer` in `--json`; the
whole answer with `--full`). Read the assertions, not only the judge's
sentence: "meets the only criterion" can stand above a failed `answered_by`.
`test run --wait` names a failed case's failed assertions and its answer too.
Each step names the agent that answered it (AGENT, `agent` in `--json`), and a
case that did not pass says `Answered by: <agent>`: the first thing to check
when a routing assertion failed.

Before changing a prompt, check the chat answer for preparation notices.
`collection_preparation_incomplete` means a collection used for this answer
is being prepared again or preparation has stopped. Its indexes and summaries
may be incomplete. A failed status check goes to diagnostics on current
instances. Older instances can report it as `collection_preparation_status_unknown`.
Read `cavelon kb-order preparations <slug>` for the profile,
then `cavelon kb-order preparation <ref>` for the collection. Recheck the
answer once preparation finishes. Follow the same running ID across the
45-minute metadata admission limit. A stopped `time_limit` needs a resume
preview and approval. Check other reasons with `cavelon explain <code>`.
Prose can include a localized notice. For structured answers, read `notices`
alongside `response` in JSON or MCP and use the notice's `code` to identify it.

Preview a representative draft with `kb-order guide-preview` or
`kb_order_guide_preview`. Compare each prepared collection or document
tool's standard `descriptions` entry with its `effective_descriptions`
entry. Verify additions and replacements in the latter. Hosted web search
has no entry. If effective text is missing, report that limitation.
An unmarked preview POST requires personal approval through `api`.

If the assistant says lists could not be checked, the access check did
not finish. The collection may still contain lists. Repeat the run and
check the answer again. The guide preview cannot show this warning.
A replacement guide skips the check.

For prepared tools, check `collection_note` in chat when a result is visible
and in the trace tool span. Read the overview's `card` first. Compare page
counts, unknown pages, size and incomplete readings against
`cavelon kb-order collections <slug> --card-for <external-ref>` where offered.
Use the large-collection strategy for unknown size. A missing or truncated
card cannot prove coverage. Test a mixed lookup. Known documents should
still appear with `unknown_documents` listing unresolved references. An
all-unknown request should fail. Follow `next_cursor` (also under
`derived_summary`) as `cursor` on the same tool with the same filters in
that run. A short `pc_` cursor expires. Restart after a rebuild or an
unreadable cursor. Check originals before claiming completeness.

Compare `search_pointers.ranked`, `shown` and `incomplete` on the retrieval
span when available. Missing counts are unknown. Zero shown can coexist
with ranked leads. Check `reading_pointer_note` when the chat answer or the search tool span
shows a reading pointer. A `Reading pointer (kind)` block leads from a
checked summary or verified catch-all entry to a document and page range
or offset. Verify a subsequent `read_document` call and cite only the
opened original. A pointer has no citation number. A truncated tool preview
or the retrieval span alone can omit this evidence. An incomplete pointer
index can still return leads. Check preparation before interpreting a miss.
Compare broad questions with passage-only searches and exact quotes.

When searching or ranking reading pointers times out, `retrieval_incomplete`
can appear alongside `retrieval_status: ok`. Check the search tool span for
`reading_pointer_note` and the chat's retrieval warning. A quoted warning in
the answer is not evidence of a timeout. The retrieval view alone can miss it. Retry the
run before drawing conclusions about an empty collection or incomplete index.

A knowledge search's retrieval span (`--span <span-id>`) shows the query, its
`knowledge_outcome` and the hits as a table (rank, title, score, whether it
may be cited, document id); `retrieval` in `--json`. Its tool span shows the
outcome too; a search without one is one the agent did not classify, and an
instance that records none shows no such column. The agent records one of four
values, and the trace refines `no_usable_evidence` by what the search returned,
so the trace never shows that value itself (`cavelon explain <value>` says
more, from the instance's catalog where it lists them):

| The agent records | The retrieval span shows | When |
|---|---|---|
| `usable_evidence` | `usable_evidence` | The hits support the answer |
| `no_usable_evidence` | `content_gap` | The search returned no hits at all |
| `no_usable_evidence` | `unusable_hits` | It returned hits, and none answers the question |
| `no_usable_evidence` | `retrieval_fault` | The search failed, returned a partial result, or had no knowledge base it may read |
| `retrieval_fault` | `retrieval_fault` | The agent saw the search report a fault |
| `deliberately_unanswerable` | `deliberately_unanswerable` | Policy or the request, not missing content, made the agent decline |

A question the knowledge base does not cover usually shows as `unusable_hits`,
not `content_gap`: a search almost always returns its closest passages. Read
both as a gap to fill.

## Optimizing

Change one thing at a time, then run the whole suite again and compare, not
only the case that failed: a prompt change that fixes one case can break
another. In one solution, a line "just answer directly" made the agent answer
an off-topic question its persona forbade.

Use the previous and new **run UUIDs** from the same suite as A and B.
Run `cavelon test compare "$A" "$B"` (`test_compare`), then
`cavelon test report "$B" --json` (`test_report`). If `provisional` is true,
compare again after both runs finish. Then check the kit's `comparable`
and its reasons. `server_comparable` is the raw instance flag and can be
true for cancelled runs. Check each run's `has_evaluated_results` and any
`evaluation_note` about conflicting counts. Returned steps take precedence.
The kit uses counts only when that run has no returned steps. Review new
and continuing failures, improvements, score changes and changed cases.
In the report, check `reference.compared_run_id`, `reference.comparable`
and its reasons separately from `run_evaluable` and the gate. Follow
`reference.next_command` to check both runs when comparability is unknown.
Follow the cursor. A named regression reference can lack approval. Check
`a_is_b_baseline` separately. Exit 0 means the read succeeded. A run with
`gate.applies` false has no release vote, even if the gate was met.
Neither command approves a run. Save the original with `--output report.json`
only in a new private file. The instance may omit or shorten content.

With an older kit or instance, check `cavelon api describe compare_runs` and
`cavelon api describe get_run_report`. Where published, use
`cavelon api compare_runs -p run_id="$A" -p other_id="$B"` and
`cavelon api get_run_report -p run_id="$B" -p format=json`.

- **Wrong or missing facts:** check retrieval first. Under a case that did not
  pass, `cavelon trace <run>` shows a `Knowledge:` line with the outcomes of
  its knowledge searches (`knowledge_outcomes` per case in `--json`; `null`
  where the instance or the run recorded none), so a `content_gap` shows
  before you open the case's spans. Then read which chunks came back in
  the retrieval span, and its `knowledge_outcome`: `content_gap` means the
  knowledge base lacks the answer, `unusable_hits` that what came back did not
  answer it, `retrieval_fault` that the search failed). Fix the documents or
  the knowledge base's settings before the prompt.
- **Wrong agent answered:** the handoff instructions of the entry agent, and
  the target agent's description, decide where a question goes; fix those, and
  keep the `answered_by` and `handoff_to` assertions that caught it.
- **Wrong tool, or a tool called with bad arguments:** sharpen the tool's
  description and parameters, then the agent's instructions about when to use it.
- **Right facts, poor answer:** adjust the agent's instructions; keep them short
  and specific.
- **A limit that does not hold** (the agent writes the poem it should decline):
  a limit stated only in the persona's `persona_prompt` is weaker than a direct
  instruction in the agent's `system_prompt`, most of all on small models. Put
  the hard limit in the agent's `system_prompt` too, and keep a test case that
  checks it.
- **Too slow or too costly:** read the token counts and durations in the trace;
  a smaller model or fewer tool rounds often suffice for a step.

Record why a change helped in the commit message.

To try a question outside the suite, `cavelon chat "<message>" --harness
<solution>` (the `chat` tool over MCP) sends it to that solution and prints
the answer, the session to continue with `--session`, and the conversation to
trace. It reaches an active solution that is not the tenant's default route,
which the tenant's chat and widget never answer with; a draft answers only a
person's token, as a Playground run. `--file <path>` attaches a file (the
solution's wait for a file still being read is `settings.attached_documents`
in `harnesses.yaml`). An active solution answers with its published version,
as visitors get it, and the turn counts as API traffic (its limits and the
processing-step cap apply); `--draft` answers with its pending draft as a
Playground run instead (a personal access token holding `playground.use`;
never an API key). A `chat_turn_timeout` means the turn goes on and its answer is stored:
never send the message again (it would run twice); read the conversation the
error names. A `cancelled` status is a turn stored without an answer.
A provider cancellation can stop the run after earlier actions took effect.
Check the trace before starting another run. `cavelon api chat` with `harness_id` in
the body does the same, but needs the id and a confirm. `cavelon deactivate
--harness <solution>` takes an active solution out of live traffic again; it
previews first and is the person's decision: show the preview; over MCP the
client asks them when you confirm with its token, and from your shell they run
the confirm command in their own terminal. Do not add a separate chat approval
before that native dialog; an explicitly enabled YOLO mode still asks for this
critical change. Review test failures and run the readiness selection required
by the instance; when its published readiness checks pass,
`cavelon activate --harness <name or slug>` goes through the readiness gate; if the
token may not activate, a person activates in the Admin. A solution that a
channel or an active trigger reaches goes live for them at once, so its
activation previews first and needs the person's yes. So does activation
that takes the default route (including assigning an unassigned route), or
whose reach or route effect is unknown. It needs no confirm only when no
channel or active trigger reaches it and readiness explicitly says
`takes_default_route: false`. The preview reserves no route state; the
successful result's `took_default_route` fields report the actual effect.
Where the preview requires a person, show it and use that single native
approval or the person's own-terminal command.
