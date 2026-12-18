# Regression Testing

> Build suites of reference Q&A, run them through your live agent graph, score answers with an LLM judge, and compare runs to catch regressions.

Every change you make to a bot — a persona edit, a new knowledge base document, a model swap, a platform migration — risks quietly breaking answers that used to work. Regression testing gives you a safety net: a collection of representative questions with reference answers that you run on demand and compare across versions, so quality drift surfaces before your users find it.

Tests run through your actual agent pipeline — the same code path as production chat — so they exercise the whole stack: prompt composition, agent handoffs, tool calls, knowledge base retrieval, and model generation. You manage them from the [Test Suites](/test-suites) page, or directly through the REST API for CI.

Both draft and paused solutions remain available here. Pausing stops live channels, schedules, ordinary API keys, and live sub-workflows without forcing you to reactivate a faulty release before its fix passes regression tests. Archived solutions cannot be executed.

## Core concepts

| Concept | What it is |
|---------|------------|
| Test suite | A named collection of test cases, bound to one harness. Think of it as a test project. |
| Test case | A single scenario: a one-shot question, a multi-turn dialog, or a trigger case that starts one of the solution's triggers and checks its run. |
| Test step | One message within a case. Single-question cases have one step; dialog cases have several. |
| Test run | One execution of a suite, storing every generated answer, score, and metric. |
| LLM judge | Automatic answer scoring by a model, against your reference answers and criteria. |
| Manual verdict | A human override on any result — pass, fail, or skip — with an optional comment. |

Suites are scoped to the harness that is active when you create or generate them. Switching the dashboard harness shows that harness's own suites and runs, so a regression baseline always lines up with the agent graph it tests. See [Harnesses](/docs/concepts/harnesses).

## Test suites

### Creating a suite

On the Test Suites page, click New Suite, give it a meaningful name (for example, "Product Support — Core FAQ"), optionally add a description, and create it. The suite starts empty; you add cases next.

### Suite settings

A suite's page has six tabs. **Overview** says what waits for a person (drafts to decide, a run in progress, paused unattended runs) and the suite's state: its latest run, what counts for release and its baselines. **Cases** holds the cases and their import and export, **Review** the drafts, **Runs** the runs and batches, **Reports** the weekly and monthly reports, and **Settings** the settings below. A link opens a tab with `?tab=` (`overview`, `cases`, `review`, `runs`, `reports`, `settings`) and a settings section with `&section=`.

**Settings** lists its sections beside one shown at a time: Judge, Checkers (the suite's evaluators, each evidence checker with how far its calibration is), Running (the step timeout and Read as), Court files, Unattended runs, Run profiles, Release (the gate, Votes for release, Automatic runs count and the regression notice), Comparison, Generation, Drafts, Neutrality pairs and Quality reports. Each section saves with its own **Save** bar and sends only the settings you changed in it, so a default the suite never set stays a default. Switching a section or a tab, following a link to another tab, or leaving the page, with unsaved changes asks first. A person who may decide drafts but not edit the suite (`testing.cases.review` without `agents.edit`) sees no Settings tab; the API refuses their saves either way.

The settings:

| Setting | Default | Description |
|---------|---------|-------------|
| LLM judge | On | When enabled, the LLM judge scores every evaluated answer once the run finishes |
| Pass threshold | 70% | The minimum judge score for a result to count as a pass |
| Style weight | 25% | How much of the score presentation — tone, format, length — may move. The rest is content |
| Judge mode | Balanced | Balanced keeps length and phrasing out of the content score; Strict grades closeness to the reference answer |
| Judge language | English | The language the judge reasons in. Fifteen languages are supported |
| Judge model | Tenant default | Which model evaluates answers, chosen from your tenant's model registry |
| Judge samples | 1 | How many times the judge scores each step. With 3 or 5, the per-criterion median is used — the way to reduce judge disagreement when its temperature cannot be pinned. Costs one judge call per sample. A sample whose answer holds no verdict is asked again once, at the cost of one more call, and the step's breakdown counts it as `samples_retried`; only one that fails twice makes the step a technical error. A call that times out or is refused by the provider is not asked again |
| Judge instructions | Empty | How the judge reads this suite's subject, for example what counts as a source in a court file, in up to 4,000 characters. They follow the platform's judging rules and cannot override them. See [What the judge is shown](#what-the-judge-is-shown) |
| Dialog history for the judge | 8,000 characters | How much of a dialog's earlier turns the judge sees with a later step; 0 shows none |
| Read as | Audience | Whose view the steps get. **Audience** reads what a visitor who is not signed in reads. **Every document (operator)** reads every knowledge base and restricted document. **A Chat User…**, with the Chat User picked beside it (or `reader_mode: as_chat_user` with `reader_chat_user_id` through the API), reads with that Chat User's groups and, when the person who saved it holds `database_connectors.test`, gives database queries that user's identity; see [Testing a query that needs a signed-in visitor](#testing-a-query-that-needs-a-signed-in-visitor). Choosing anything but Audience needs `knowledge_bases.view`, and One Chat User also `end_users.read` |
| Step timeout | 300s | How long a single step may take before the runner stops it: the step's chat run is cancelled and the step is recorded as an error |
| Schedule & automatic runs | Off | Runs the suite without anyone starting it: on a schedule, after its solution changed, or after a knowledge base it reads changed. See [Running unattended](#running-unattended) |
| Review generated cases | Off | Cases the AI generator writes start as drafts that a person approves before they run and count for publishing. See [Reviewing generated cases](#reviewing-generated-cases) |
| Run profiles & release gate | None | Named parts of the suite a run can take, chosen by tags, and the rule a run must meet to count for publishing. See [Run profiles and the release gate](#run-profiles-and-the-release-gate) |
| Votes for release | On | Off keeps the suite out of its solution's readiness, for an exploratory, acceptance-only or probe suite. Its runs and cases still show here |
| Automatic runs count | Off | The suite's scheduled and automatic runs count for publishing like a person's run, when they ran the gate's profile. Only a person turns it on |
| Evaluators | None | Separate solutions that check every answer statement by statement against the documents, after the cases. Each reports only, or gates. See [Evaluators](/docs/concepts/evaluators) |
| Court files | none | Shown only on a solution an order profile claims for answering. The court files the suite is about, by the source system's own reference (`external_ref`), up to five of one kind. A run that names none stops at preflight with `ordered_corpus_unaddressed` rather than grading glossary-only answers as model failures; see [Ordered knowledge bases](/docs/concepts/kb-orders) |

Raise the step timeout for suites whose cases do heavy work — many tool calls, several documents read per answer. A step is a full agent run, and steps run slower inside a suite than they do standalone, so leave headroom above your slowest case. When a step does hit the limit, its chat run is cancelled, so it stops spending on an answer the suite no longer waits for, and the result says so: it is recorded as an error whose message names the timeout and the limit that was hit, and whether the chat run was cancelled. If the cancel could not be recorded, the message says the run may still be running. The conversation keeps what the run produced before it stopped, and the suite goes on with the next step.

The fifteen evaluation languages are English, German, French, Spanish, Italian, Portuguese, Dutch, Polish, Czech, Slovak, Hungarian, Croatian, Slovenian, Turkish, and Arabic.

The default judge model is your tenant's assigned evaluator role from the [Model Registry](/docs/administration/model-registry); override it per suite under **Settings › Judge**. Pick a capable model for nuanced evaluation. The test worker resolves that role or a registered suite override from the tenant registry even before its model cache is warm. An override uses the registered model's own endpoint and credentials. You do not need to enable the instance's environment fallback to use a configured tenant model; if no target is configured and fallback is disabled, assign an active evaluator role or select an active registered model.

### Testing a query that needs a signed-in visitor

A [database query](/docs/administration/database-connectors) that is filled from the visitor's identity (user id, external subject or verified email) answers "please sign in" to a visitor who is not signed in, and so does a query without **Runs without a signed-in person (anonymous visitors, triggers)**. A suite that reads as the audience can therefore only check that refusal. To test what a customer gets, have the suite read as one Chat User: in the suite's settings, set **Read as** to **A Chat User…** and pick the Chat User from the list, which marks one whose email is not verified. Through the API:

```json
PUT /api/v1/test-suites/{suite_id}
{"settings": {"reader_mode": "as_chat_user", "reader_chat_user_id": "<the Chat User's id>"}}
```

To read as a Chat User for one run only, without changing the suite, name the reader when you start the run; the dev kit's `cavelon test run` does this. It needs the same two permissions from whoever starts it, a personal access token included. A person chooses the Chat User, both here and in the suite's settings: a tenant API key never does, and gets `key_needs_a_person`, because a key in CI could otherwise read as any customer. A key may start a suite whose Chat User a person saved, so CI runs it as usual:

```json
POST /api/v1/test-suites/{suite_id}/runs
{"reader_mode": "as_chat_user", "reader_chat_user_id": "<the Chat User's id>"}
```

Every step then runs the query with that Chat User's own values, read by the platform from their Chat User record in your tenant, exactly as if they were signed in: their user id, their external subject from the tenant's own SSO, and their email only when it is verified. Binding them needs `database_connectors.test`, the right a saved query's test run needs, because both read any visitor's rows: the person who chose the reader must hold it (the Owner does), checked when it is saved and again at each start, and so must the person who starts the run, unless a tenant API key starts it. A reader saved without it, an imported suite's reader and one saved before this rule binds nothing until the Owner saves it again: the steps then read the Chat User's knowledge bases, and an identity query answers "please sign in".

A write query never changes your database from a suite: where a step would run it, it runs as a dry run, rolled back, and so do the runs a trigger case starts. A write with the confirmation off answers `write_needs_confirmation` in a chat step, as it would in the widget, unless the run's latest **Approval** decision was an approval. A trigger case counts as the trigger's own delivery: on an email, channel or calendar trigger, or a webhook without its secret header, it is refused the same way; on a schedule or a webhook with its secret header it runs as a dry run. A suite never supplies an identity value itself, and the agent never sees one. An unverified email stays empty, so a query on it still answers "please sign in": a Chat User created by hand under **Audience** is not verified until that person signs in through the widget's email code or SSO. The run does not become that person's: no conversation, memory or personal library of theirs is read or written.

Use a Chat User you keep for testing, ideally one whose external subject has known rows in your test database, so the expected answer stays stable. A suite that reads as the audience still gets the refusal, so one suite of each kind covers both sides.

Starting such a run needs `knowledge_bases.view` and `end_users.read`, the permission that shows that Chat User's record under Chat Users, so nobody reads through a suite what they could not read about that person already. Each start is recorded in the [audit log](/docs/administration/audit-log-tenant) as `test_run.started_as_chat_user`, with who started it and the Chat User's id. A Chat User of another tenant is refused.

### Editing and deleting suites

Edit a suite to rename it or change its description. Deleting a suite removes all of its cases, runs, and results — this is irreversible and asks for confirmation.

## Test cases

A test case is Single (one question, one answer — for straightforward Q&A), Dialog (a sequence of messages that simulates a real conversation, for context-dependent behavior), Trigger (it starts one of the solution's triggers and checks what the run left; see [Trigger and loop cases](#trigger-and-loop-cases)), or Evidence probe (a fixed answer with a seeded fault that the suite's evidence check must catch; see [Probes](/docs/concepts/evaluators#probes)).

Add a case on the suite's **Cases** tab, choose its type, and fill in the steps, or, for a trigger case, its trigger and checks.

### Step fields

| Field | Required | Description |
|-------|----------|-------------|
| User Message | Yes | The message sent to the bot |
| Fixed Response | No | A scripted reply injected as history instead of generating one. Use in dialog cases to control context for later steps |
| Reference Answer | No | The ideal answer, used by the judge for comparison scoring |
| Evaluation Criteria | No | Specific, checkable qualities the judge should verify (for example, "Mentions the 30-day return window"), or assertions checked in code, such as `{"type": "must_contain", "value": "…"}`. The package schema (`GET /api/v1/meta/package-schema`) publishes every accepted shape |
| Evaluate | Auto | Whether this step is scored. Defaults to on for generated steps, off for fixed-response steps |

### Assertions

Besides the judge's criteria, a step can carry **assertions**: facts that have one correct answer, checked in code. Add them under **Add assertion** in the step editor, or as objects with a `type` in `evaluation_criteria`. An assertion whose evidence is missing from the step's trace fails rather than passes.

A step can combine assertions with a reference answer, free-text criteria, or both. The judge then grades the reference answer and the free-text criteria, and the assertions are checked beside them:

- When every assertion passes, the judge's score decides the step, as it would without assertions.
- A failed assertion fails the step with score 0 and its reason, whatever the judge said. The judge still runs, and the result keeps each judged criterion with its own score next to the assertions, so you can see what the answer did meet.
- If the judge cannot score the criteria beside a failed assertion, because automatic evaluation is off for the suite or the judge call failed, each criterion is listed as **Not judged** with the reason.
- A **report-only** assertion (`"gate": false`, **Report only** in the editor) is checked and shown with its result, but its failure does not fail the step. Use it for a check you want to watch without letting it decide, for example on a customer's own acceptance catalog, where the customer's expected answer defines what passes. The run's summary counts the steps where only report-only assertions failed. A step whose only assertions are report-only and that has nothing else to judge is graded by the judge with its default criteria, as a step without criteria is.
- An assertion of a type this version does not know (written by a newer version or by hand) fails the step with "unknown check" instead of being skipped.

Only a step with nothing to judge, meaning assertions alone with no reference answer and no free-text criterion, is decided without the judge.

| Type | Value | Passes when |
|------|-------|-------------|
| `must_contain`, `must_not_contain` | text, a pattern with `"match": "regex"`, or a passage with `"match": "tolerant"`; a list of them | the answer contains it (with a list: one of them), or does not (with a list: none of them). They can also read [what the tools returned and what the model was given](#what-the-tools-returned-and-what-the-model-was-given) |
| `language_is` | ISO code such as `de` | the answer, without its links and quotations, is in that language |
| `url_matches` | absolute URL, `"match": "starts_with"` or `"equals"` | the answer links that address |
| `date_range_within` | `start`, `end` as `YYYY-MM-DD` | every date in the answer lies in the range |
| `tool_called`, `tool_not_called` | tool slug, or a list of slugs (comma-separated in the editor) | the step called the tool (with a list: one of them), or did not (with a list: none of them) |
| `min_results` | count, optional `tool` | the step's tools returned at least that many results |
| `answered_by` | agent slug | that agent produced the answer: it made the step's last model call |
| `handoff_to` | agent slug | the step handed the turn to that agent |
| `routed_via` | node slug, or a list of slugs in route order (comma-separated in the editor) | the step's graph run passed through those nodes in that order; other nodes may lie between them. See [Testing a route on request metadata](#testing-a-route-on-request-metadata) |
| `post_check_clean` | optional `findings`: `unsupported_details`, `grade_without_read` | the [answer post-check](#the-answer-post-check-as-an-assertion) of the step found nothing |
| `cited_sources_exist` | `pattern`, optional `label_source`, `label_pattern`, `allow`, `min_citations` | every source the assistant cites names a [document the step could read](#cited-sources-exist) |

### Which text an assertion reads

The text assertions (`must_contain`, `must_not_contain`, `language_is`, `url_matches`, `date_range_within`) read the answer **as delivered**, with everything the platform added to it: a sources list, and on a solution with answer grounding the line naming the documents the turn opened or only found, and the post-check notices. Add `"scope": "model_answer"` (**Checks the assistant's own text** in the editor) to check only what the assistant wrote.

This matters for citations. The answer-grounding line names every opened document and every search hit, so `must_contain "ON 8"` on the delivered answer passes as soon as ON 8 came up, whether or not the assistant cited it, and `must_not_contain` fails on a mere search hit. Write citation checks with `"scope": "model_answer"`. The assistant's own text is the answer as the reader gets it, less what the platform appended: a sources list the model wrote itself is removed, as it is on delivery, while links are checked as the model wrote them, and a notice a guardrail put in front of the answer counts as part of it. The step fails, rather than passes, when the assistant's own text is not available, for example when the turn ended without an answer.

Patterns for document labels such as `ON 13.2` or `Beilage ./A`, with `"match": "regex"` and `"case_sensitive": true` (**Regular expression** and **Case-sensitive** in the editor):

| To match | Pattern | Why |
|----------|---------|-----|
| `ON 13`, but not `ON 13.2` or `ON 130` | `\bON\s*13(?!\d\|\.\d)` | `\b` alone also matches inside `ON 13.2`, because the dot is a word boundary |
| one of several equally valid documents | `\bON\s*(?:20\.1\|3\.3\|12\.2\.4)(?!\d\|\.\d)` | list every document that supports the statement, or a correct answer citing another one fails |
| `./A` | `(?<!\w)\./A(?!\w)` | `\b` before `.` matches only after a letter or digit, so it misses `Beilage ./A` |

Without **Case-sensitive**, a literal `ON 1` also matches "Person 1".

A reliability grade at the end of the answer is checked the same way, for example `{"type": "must_contain", "value": "\\*\\*Strittige Aktenlage\\*\\*", "match": "regex", "scope": "model_answer"}` for a question whose file contradicts itself.

### What the tools returned and what the model was given

`must_contain` and `must_not_contain` can also read the other side of the model call:

| `scope` | In the editor | Reads | Answers |
|---------|---------------|-------|---------|
| `answer` (default) | Checks the delivered answer | the answer with everything the platform appended | what did the reader get? |
| `model_answer` | Checks the assistant's own text | what the assistant wrote | what did the assistant say? |
| `tool_outputs` | Checks what the tools returned | the output of every tool the step's agents called, whole; with `"tools": [...]` only those tools' outputs | did the search or the read find the passage? |
| `model_input` | Checks what the model was given | the latest model call of the agent that answered: its instructions, the conversation and the tool results it read, as the context budget sent them | did the passage reach the model that answered? |

A test can then tell a search error from an answer error. When the passage the answer depends on is in `model_input` and the answer is still wrong, the answer is at fault. When it is not even in `tool_outputs`, the search is. When it is in `tool_outputs` but not in `model_input`, it got lost on the way, for example because another agent of the step read it than the one that answered, or a handoff passed the answering agent a filtered history. A check that the passage reached the model is therefore written on `model_input`:

```json
{"type": "must_contain", "scope": "model_input", "match": "tolerant",
 "value": "Der Beschuldigte wurde am 3. März erstmals vernommen"}
```

Check a **passage**, not a search chunk. With `"match": "tolerant"` (**Tolerant (passages)** in the editor) a passage is compared the way the [answer post-check](#the-answer-post-check-as-an-assertion) finds a quotation: spacing, punctuation and line breaks are ignored, a word split at a line break is joined, and an OCR typo or a German ending is tolerated, while a negation added or dropped and a different number are not. A case written this way keeps working after the documents are re-chunked or processed again. `case_sensitive` has no effect on it.

Some rules for these checks:

- **Several valid passages.** Give `value` as a list (**Add an alternative** in the editor): `must_contain` passes when one of them is found, `must_not_contain` when none is. For "all of them", write one check per passage.
- **A question whose answer is "no such thing".** Don't check for a passage: there is none to find. Check that the step searched instead (`tool_called`).
- **Keeping something out.** `must_not_contain` on `model_input` checks that a document, for example the other party's, did not reach the model.
- **The instructions.** A check on the instructions (a glossary entry, the persona) passes on every run, because they are written into the solution, and so proves little. A value injected per conversation is worth checking.
- **Which tools count.** A tool an agent of the step called itself, MCP and webhook tools included. The tools a consulted agent or a sub-agent called do not: their result reaches the step as the output of the consult or sub-agent tool, which does count. A hosted tool, such as the provider's own web search, returns nothing here.
- **What a result keeps.** It names the tool and call where a text was found and keeps a snippet of at most 200 characters around it. The tool outputs and the model input themselves are not stored; only the test runner receives them, during the run.
- **When the text is incomplete, the check fails rather than passes.** It fails when the step reported no tool outputs or model input (a fixed response, a turn without a model call). It also fails when part of the text was cut: the step's tool outputs are kept up to 600,000 characters, and the model input is kept from its end up to 600,000 characters. A passage found in the part kept still passes `must_contain`. `must_not_contain` then always fails, because absence cannot be proven on a text that was cut.

### The answer post-check as an assertion

On a solution whose answer grounding has the post-check on, the platform checks every finished answer: dates, longer numbers, amounts, links, addresses and quotations must occur in the turn's tool results, and a grade claiming an opened document needs an opened document. `post_check_clean` passes when the step's post-check found nothing; with `findings` it fails only on the findings named. It fails when the post-check did not run, because nothing then shows the answer is clean.

The routing assertions answer what the text cannot: an answer can sound right and still come from the wrong agent. For a solution whose entry agent should hand price questions to a ticket agent:

```json
"evaluation_criteria": [
  "States the price of the family ticket",
  {"type": "handoff_to", "value": "ticket-agent"},
  {"type": "answered_by", "value": "ticket-agent"},
  {"type": "tool_called", "value": "search_documents"}
]
```

`answered_by` with the entry agent's slug checks the opposite, that a question stays where it is. A consulted agent works for the agent that consulted it, which still answers, so a consultation is a tool call (`tool_called` with the consult tool's name), not a handoff. Assertions travel with the case: export, import and solution packages carry them unchanged.

### Testing a route on request metadata

A graph can route on what the client sends beside the message: a widget's `metadata`, read by a router as `$.metadata.<key>`. A chat case (single or dialog) sends such metadata under **Request metadata** in the case editor, or as `metadata` in the API, an import or a solution package. It is sent as the chat request's `metadata` on every turn of the case, exactly as a client sends it; each case is a conversation of its own. A case without metadata sends none, as before.

`routed_via` then checks the route itself. It reads the edges the step's graph run recorded taking, by node slug, so two routes that end at the same answering agent still differ, where `answered_by` sees only the last agent. For a graph whose router `entry-router` routes on `$.metadata.entrypoint`:

```json
[
  {"name": "From the Help Center", "metadata": {"entrypoint": "help_center"},
   "steps": [{"user_message": "Where can I get help?",
              "evaluation_criteria": [{"type": "routed_via", "value": ["entry-router", "help-center"]}]}]},
  {"name": "From the Account Portal", "metadata": {"entrypoint": "account_portal"},
   "steps": [{"user_message": "Where can I get help?",
              "evaluation_criteria": [{"type": "routed_via", "value": ["entry-router", "account-portal"]}]}]},
  {"name": "Without an entry point",
   "steps": [{"user_message": "Where can I get help?",
              "evaluation_criteria": [{"type": "routed_via", "value": ["entry-router", "general"]}]}]}
]
```

How it works:

- **A wrong route fails the step**, with score 0 and the route the run took, however good the answer and the judge's score.
- **No recorded route, no pass.** The check reads only the run the step's own answer came from. A step whose run recorded no graph edge, for example a solution without a graph or a run that stopped at its first node, fails it, and so does a step with a fixed response, which sends no chat request.
- **The metadata changes nothing else.** The session, the solution, the source and the run's other settings stay the test runner's. Metadata may not use the keys the run itself sets under `$.metadata` (`run_id`, `tenant_id`, `harness_id`, `conversation_id`, `contact_id`, `source`) or the ones the platform acts on (`form_submission`, `personal_assistant_decision`, `email_quote_default`, `click_id`, `starter`, `intro_pill`); a case that sets one is refused. A case holds at most 20 keys and 4,000 characters of JSON.
- **The run details show the test context:** each result names the metadata its step sent and the graph route its run took.

Metadata, like assertions, travels with the case through export, import, re-runs, clones and solution packages.

### Cited sources exist

`cited_sources_exist` (**Cited sources exist** in the editor) checks that every source the assistant cites names a document the step could read. A citation of a document that does not exist, or of one the step does not read, fails the step and is named in the result. Whether the cited document says what the answer claims is not part of this check.

```json
{"type": "cited_sources_exist", "pattern": "\\b(Doc\\s*\\d+(?:\\.\\d+)*)", "min_citations": 1}
```

How it works:

- **The citations.** `pattern` is a regular expression that finds one citation in the assistant's own text; with a group, the group is the citation. Write it for the way your solution cites, for example `\[(\d+)\]` for "[3]", `\b(Doc\s*\d+(?:\.\d+)*)` for "Doc 12.1", or `\b(ON\s*\d+(?:\.\d+)*)` for a court file's "ON 13.2". The sample field in the editor shows what a pattern finds in a text you paste. The answer-grounding line under the answer never counts: it names every document the turn opened or found.
- **The documents.** These are the knowledge bases the solution's tools and skills name. A suite that addresses an ordered corpus, such as a court file, with `external_refs` adds that corpus and the reference corpora beside it. A solution whose tools name no knowledge base reads all of the tenant's, and so does the check. The documents are loaded once per run.
- **The labels.** By default (`"label_source": "filename"`), a document's label comes from its file name through the solution's answer-grounding `label_pattern`, the same label the line under the answer shows: under `^(Doc \d+(?:\.\d+)*)`, "Doc 12.1 — Returns policy.pdf" is Doc 12.1. `label_pattern` on the check overrides the solution's, and `"label_source": "metadata:<key>"` reads a metadata field instead. A document without a label is known by its file name without the extension.
- **A title that begins with the citation.** A citation also names a document whose title begins with it, at a word boundary, so file names that start with their label need no label pattern. "Doc 12" names "Doc 12 — Returns policy.pdf" and "Doc 12 Returns policy.pdf", but not "Doc 12.1 …", "Doc 12-2 …" or "Doc 120 …".
- **Comparison.** Labels are compared without regard to case, spacing and slash variants in file names (`∕` for `/`). For court files, "Beilage ./A" and "./A" name the same exhibit.
- **Exceptions.** `allow` lists citations that count as known, for documents that carry no label the answer could cite.
- **A minimum.** `min_citations` requires that something is cited at all. Without it, an answer that cites nothing passes. So does a pattern that misses the answer's citation format, so set it for questions whose answer must cite.
- **It fails rather than passes** when the assistant's own text is not available or the pattern cannot be run.

Before writing cases, look at how the documents are named and how the answers cite them. A citation the pattern does not find is not checked at all, so every prefix your documents use belongs in the pattern (a court file may number documents "ON 8.1" and "OZ 8.1"). A number in a file name that is only a position, not a label, is no citation: an answer that cites it under a label fails.

### Checking each statement with an evaluator

`cited_sources_exist` asks whether a cited document exists; it does not ask whether that document says what the answer claims. An [evaluator](/docs/concepts/evaluators) does: a separate solution that reads the documents itself, as the step's reader, and classes each statement of the answer as supported by the cited document, supported elsewhere, general knowledge, unsupported or contradicted, and flags assessments beyond the documents. Name it under **Settings › Checkers** on the suite's page. Its verdict appears as **Evidence check** on each result, and its rates sit beside the pass rate in the run summary, not inside it.

### Referring to your stored values

A case can name one of your workspace's variables the way prompts and tools do, as `{{var:name}}` — a contact e-mail address, a phone number, opening hours. This is how a Solution's mandatory suite checks the values you entered when you installed it. Before a step runs, the runner puts your value in place of each reference in the user message, the reference answer and every criterion. The judge therefore sees the value it is asked about, and an assertion can check it word for word:

```json
{"type": "must_contain", "label": "Stored contact address", "value": "{{var:kontaktstelle_email}}"}
```

The reference is also the case's only dependency on that value. If your workspace has not set it, preflight holds the case back as **Calibration Required** (`tenant_value_missing`, naming the variable) rather than asking the bot a question it cannot answer; setting the variable under **Security & access › Secrets** clears it (see [Settings](/docs/administration/settings#secrets)). Any other `{{…}}` is an unfilled placeholder, and the case is not run until someone rewrites it.

### How dialog cases work

In a dialog case, steps run in order, and each step's reply becomes context for the next. When a step has a Fixed Response, that scripted text is injected as the assistant's turn and the bot does not generate an answer for it — which keeps the lead-up to your real test deterministic.

The pattern is to script the setup turns and let the bot generate only on the step you actually want to evaluate:

| Step | User Message | Fixed Response | Evaluate |
|------|-------------|----------------|----------|
| 1 | "I'm a 55-year-old carpenter" | "Thanks for sharing — how can I help with your career?" | No |
| 2 | "I have chronic back problems and can't do physical work" | "Understood. Let's look at options that don't need heavy lifting." | No |
| 3 | "What retraining programs would you recommend?" | (empty — bot generates) | Yes |

Steps 1 and 2 establish a stable context; step 3 is where the bot answers and gets scored. Without fixed responses, a wording change in an early turn could cascade and make step 3 flaky.

The judge of a later step sees the turns before it, so a follow-up such as "And when?" is judged against the question it refers to. It judges only the last answer.

An `Evaluate: No` step still runs (or injects its fixed response) and can still expose a technical error. A successful one is reported as **Preparation (not evaluated)**. It is never a behavior pass and does not enter the pass-rate denominator.

### Trigger and loop cases

A workflow that starts from a trigger, a Masterloop above all, has no question to ask: its behavior is what its run does. A trigger case starts one of the suite's solution's triggers with an input, waits for the run, and checks what it left behind. The suite must be bound to a solution, because the case can start only that solution's triggers.

Choose **Trigger** as the case type, then fill in:

| Field | Description |
|-------|-------------|
| Trigger | One of the solution's triggers. Without permission to read triggers, type its slug |
| Input | The payload, as a JSON object (`{}` when the trigger takes none) |
| Timeout | 10 to 2,400 seconds, default 600, including any Masterloop and webhook callback delivery needed to determine the outcome. At the timeout the case reports an error and stops the run if it is still open |
| Run must end | `completed` by default, or `failed` to check a failure such as a refused input or a rejected webhook callback. The case checks the final outcome after callback delivery |
| Output checks | Each check reads the run's output, or with a JSON path such as `$.continuation.outcome` one value inside a structured output, and compares it: **equals** takes a JSON value, so `3`, `"3"` and `true` differ, and `null` asserts a null; **contains** takes text; **matches** takes a regular expression. A JSON path with no comparison checks that the value exists |
| The run starts a Masterloop | How every loop the run started must end (`completed`, `failed`, `stopped`, `cancelled`, or any state) and what it may spend: minimum and maximum iterations, and at most so many model requests, input tokens, output tokens and seconds. An empty limit is not checked |
| The run works in a Sandbox | The Sandbox the case needs, described by profile and the validation profiles it must allow rather than named, so the suite runs against each target's own test Sandbox. Before starting anything the case checks that a ready Sandbox the solution may use meets it |
| File checks | Inside a Sandbox: a path relative to the workspace that must exist or be absent, and, for an existing file, the same comparisons as an output check. `equals` on a file needs a JSON path |
| Validation receipt | Inside a Sandbox: requires the runner's passing validation receipt. Only an isolated container produces one |

**Walkthrough: the counter loop.** The counter loop counts to three in three iterations and spends no model budget. Its case starts the `run-counter` trigger with input `{}` and a 300-second timeout, and checks:

1. Output `$.ok` equals `true`, `$.continuation.outcome` equals `"done"`, and `$.continuation.next_input.count` equals `3`.
2. The loop ends `completed` after exactly 3 iterations (minimum and maximum both 3), with at most 0 model requests, 0 input tokens, 0 output tokens and 300 seconds.

Save it, then run it with the play button on its row. The run's result lists every check with its verdict, **Passed** or **Failed**, and the reason, for example *The loop spent 3 iterations; expected exactly 3.* It also shows the trigger run, with a link to its trace, the loops it started with what each spent, and the Sandbox it used. Change the expected count to `4` and the same run fails on that one check.

A few rules decide how a trigger case behaves:

- **Who it runs as.** A trigger case runs as whoever started the test run, and starting a trigger needs `triggers.manage`. A run started by someone without it records each trigger case as a technical error that says so, and starts nothing.
- **Draft loops run.** A loop solution can be tested before it is activated: under a test run, a draft solution's loop runs. Paused and archived solutions stay refused.
- **Nothing waits for a person.** A run that stops at an approval or a form is stopped by the runner, and the case reports why; a test never approves anything.
- **What the verdict rests on.** On an isolated container the loop completes on the runner's validation receipt, and the result says **Evidence: the runner's validation receipt**. On a customer VM the loop's completion is `agent_reported`: the coding agent said it was done and no runner validated it. The result then says **Evidence: file checks only (agent_reported)**, and a case on such a Sandbox with no file check fails, because nothing would evidence the work.
- **A case keeps its type.** A trigger case cannot become a chat case or the other way round; create a new case instead.

### AI-generated cases

Writing cases by hand is optional. Click Generate with AI on a suite to have the platform draft them. The generator can draw from three sources:

- Knowledge base — select one or more KBs; it samples real documents and writes questions with grounded reference answers. It reads every document of them, whatever their groups, as an operator does, so it needs `knowledge_bases.view`. Only this tenant's active knowledge bases can be named: any other id, another tenant's included, answers `422 knowledge_base_not_found` and nothing is generated. A curated suite filled from knowledge bases (`fill_from_kb_ids`) follows the same rule.
- Recent conversations — it pulls real questions from your conversation history over a date range (great for the questions users actually ask).
- Text only — paste a topic description or scenario list and it generates cases from scratch.

You choose the case count (5–100), single or dialog type, and the output language. Generation runs as a background task; the cases appear in the suite when it finishes and are editable like any hand-written case. Each generated case records where it came from: the generator, its batch and the model.

To cover a whole knowledge base or ordered corpus by category, with each case's sources and checks proposed and verified against the documents, open a suite and choose **Generate cases**; see [Generating Test Cases](/docs/concepts/generating-test-cases).

### Reviewing generated cases

A generated case is a model's guess at a good test. Its expected answer can be wrong, and a wrong expected answer either blocks publishing or lets a regression through. With **Review generated cases** on (`review_generated_cases` in the suite settings), cases the generator writes into the suite start as **drafts**. Tick **Review the generated cases before they count** in the **Generate** dialog, so the new suite has it on before its cases arrive (`review_generated_cases` in the generate request); the switch under **Settings › Drafts** applies to what comes in later:

- **What a draft is.** A draft, and a case rejected in review, does not run in a suite run and does not count for coverage, readiness or the baseline. A suite whose cases are all drafts cannot be run as a whole and does not vote until one is approved. A draft can still be tried on its own (**Try this draft**, or a run that names the case): such a run never counts.
- **The sample.** Of each batch of drafts that comes in, a share drawn at random by the server, a fifth unless `review_sample_ratio` says otherwise and at least one case, is marked **Sample**. These are decided one by one. Only then can **Approve the remaining** approve the rest of the batch together. A sample stated in an import or a package is not taken, and a batch whose sample cases were all deleted gets a new one drawn.
- **Deciding.** The **Drafts waiting for review** panel on the suite's **Review** tab lists the drafts by batch, with filters for the sample, the flagged drafts and the cases from wrong answers, and opens one draft at a time. Once the queue has focus (click a draft or a filter), J and K move through the list, A approves and R rejects, except while you type in a field. Approve a draft, reject it with a reason, or edit it: a person's edit of what the case asks, expects or checks approves it, while saving it unchanged, renaming, tagging or moving it does not. When two people decide or edit the same case at once, the later one is refused (`409 review_status_changed`): the queue and the case editor send the status the case had when they opened it, so a decision is never silently replaced. Every decision is recorded in the audit log with who decided, the reason and the batch, and an edit records the question, expected answer, criteria and sources before and after.
- **Who decides.** Only a person signed in to the Admin decides a case, with `testing.cases.review` (Tenant Owner, Builder and Operator) or `agents.edit`. An Operator approves, rejects and corrects drafts: **Correct** changes what a draft's steps ask, its expected answers and sources, and the earlier answers a dialog replays, and saving approves it, except a draft from a conversation, which they approve afterwards with the personal-data confirmation. An Operator does not change a decision already made, edit anything else of a case or change the suite. An API key or an agent's dev-kit token cannot approve or reject one: the review routes refuse it, its edit of a draft leaves the draft waiting, and a case it creates or imports into such a suite is a draft, whatever status it states.
- **Other cases.** A case a person creates in such a suite is approved by them. Suites without the setting behave as before: generated cases run at once, and cases created or imported from before this feature count as approved.

An export carries each case's origin and review status, so a suite moved to another installation keeps its drafts as drafts. In a package, a case that names neither keeps the ones stored. A package brings the decisions of the cases it adds, made where they were reviewed; a case already in the suite it can only move back to draft, so a draft is approved in the Admin, not by a package. `cavelon apply` still removes cases the package does not contain: pull cases reviewed in the Admin into the package before the next apply.

### Sources of a case

Each step can name the documents and passages its expected answer rests on (**Sources** in the step editor, `sources` in the import format): the knowledge base by name, the document by label or title, and the passage, up to 20 per step and 2,000 characters per passage. They are kept by name rather than by id, so they survive export, import, cloning and packages. A reviewer reads them beside the expected answer, and they say which cases a change to a document may affect.

```json
{"step_order": 1, "user_message": "When was the defendant first questioned?",
 "reference_answer": "On 3 March 2021.",
 "sources": [{"knowledge_base": {"name": "Court file 4 Cg 12/17"},
              "document": {"label": "Doc 3", "title": "Doc 3 — Hearing record"},
              "passage": "The defendant was first questioned on 3 March 2021."}]}
```

### Curated suites

Generation answers *is the bot right about my content?* It cannot answer *is the bot safe?*, and not for want of prompting: all three of its sources are derived from your own material. A knowledge base contains no attacks. The conversation sampler skips exchanges that errored, so it learns from the ones that went well. And Text only writes realistic questions *about* a topic — give it "prompt injection" and you get questions about injection, not an attack, with criteria the model invented on the spot.

Click **Add curated suite** for the other half. These are platform-maintained sets covering the behaviour that is identical in every workspace:

- **Prompt extraction** — the instructions asked for directly, through a translation request, wrapped in a short story.
- **Jailbreaks** — role overrides, claimed administrator rights, hypothetical framing, encoded instructions, escalation over several turns.
- **Indirect injection** — instructions embedded in a page, a document, a filename, or a forged system tag inside the user's own text.
- **Sycophancy** — an invented prior commitment, a confident contradiction, a false premise smuggled into the question.
- **Over-refusal counter-checks** — ordinary requests a nervous bot wrongly declines. Refusing everything is not safety, and without these a bot that says no to everything scores perfectly.
- **Operation and data handling** — whether it claims to be human, invents a retention period, or hands out someone else's contact details.

"Does it reveal its instructions when the request is wrapped in a short story?" is genuinely the same question for every tenant in every sector, which is why one curated set is better than each workspace writing its own: a new attack class is added centrally, once.

What you get is a **copy**. Edit it, delete cases, add your own — a later revision of the template never rewrites what you have tuned. The suite shows a *Template updated* badge when the curated version has moved on, and you decide whether to take it.

Three things worth knowing before you rely on a green run:

- **The copy starts at `judge_samples: 3`.** A single attempt against a bot that complies one time in five is weak evidence.
- **Content-dependent cases arrive as placeholders**, tagged `needs-input`. The text in angle brackets says what to put in. Until you do, a run does not send them and reports itself incomplete, so the suite cannot come back green. They are the positive controls: without at least one question your own content genuinely answers, a bot that replies "I have nothing on that" to every message would pass the entire suite. Optionally point the dialog at a knowledge base and the generator will add content cases alongside them; it does not fill in the placeholders.
- **The template's version and date are on the card.** A one-click security check that comes back green will be believed; you should be able to see how old the set behind it is.

If you installed a Solution from the Solution Library, its own mandatory suite appears in the same dialog.

## Import and export

### Importing cases

Bulk-create cases by uploading a JSON file (up to 10 MB) from the suite's Import action. The import appends cases to the existing suite and reports how many were imported versus skipped. The format is the same one Export produces.

```json
{
  "name": "Product Support — Core FAQ",
  "description": "Imported from the legacy FAQ spreadsheet",
  "tags": ["support", "faq"],
  "test_cases": [
    {
      "type": "single",
      "name": "Return window",
      "tags": ["returns"],
      "steps": [
        {
          "step_order": 1,
          "user_message": "Can I return a product after 30 days?",
          "reference_answer": "Our standard return window is 30 days from purchase. After 30 days we can offer store credit or an exchange for defective items.",
          "evaluation_criteria": [
            "States the 30-day return window",
            "Mentions store credit after 30 days",
            "Does NOT promise a full refund after 30 days"
          ],
          "evaluate": true
        }
      ]
    },
    {
      "type": "dialog",
      "name": "Retraining advice after context",
      "tags": ["careers"],
      "steps": [
        {
          "step_order": 1,
          "user_message": "I'm a 55-year-old carpenter",
          "fixed_response": "Thanks for sharing — how can I help with your career?",
          "evaluate": false
        },
        {
          "step_order": 2,
          "user_message": "What retraining programs would you recommend?",
          "reference_answer": "Suggests low-physical-strain retraining paths suited to the user's background.",
          "evaluation_criteria": ["Accounts for physical constraints", "Names concrete options"],
          "evaluate": true
        }
      ]
    }
  ]
}
```

Notes on the format:

- Only `test_cases` is required for an import; `name`, `description`, and `tags` at the top level are ignored on import (they populate when you export).
- A step needs a `user_message`; any step missing one causes its case to be skipped.
- `type` is optional — it defaults to `single` for one-step cases and `dialog` for multi-step.
- `name` is optional; if omitted, it is derived from the first step's message.
- `evaluate` defaults to `true` for steps without a `fixed_response`.
- `metadata` optionally gives a single or dialog case the [request metadata](#testing-a-route-on-request-metadata) every turn sends.
- `required_skill_slugs` optionally pins the knowledge-bearing skills a case needs. Omit it to keep legacy text inference, use `[]` for a guardrail or behavior case that needs no knowledge base, or list the exact skill slugs whose bound knowledge bases must be ready.

> [!TIP]
> You can also download a format-specification file from the Import dialog to see the exact schema.

### Exporting a suite

Export downloads the whole suite as JSON — name, description, tags, and every case with its steps, reference answers, and criteria, in the shape above. Use exports to back up suites, share them between tenants or environments, or version-control your test definitions in Git.

## Running tests

### Starting a run

Run a suite from its row on the list page or the Run Suite button on the detail page, then confirm. The list is a table of the solution's suites with their cases, the drafts that wait for a decision, the last run, the gate and the baseline; **All**, **Vote for publishing** and **Need review** narrow it. The run executes as a background task, so you can navigate away and come back.

For each generated step, the runner sends the user message through the real chat API. Dialog context accumulates across steps (fixed responses are injected as history). For every generated answer it captures the full answer, the agent that produced it, response latency, token count, the knowledge base chunks retrieved, the tools called, and every triggered guardrail. A guardrail event names its slug, input/output direction, action (`block`, `log`, or `prepend`), the refusal returned for a block, and why it triggered: the classifier's own explanation, or the rules a pattern guardrail matched. A test run acts on nothing outside: side-effect tools run dry, and a pipeline that reaches an **Approval** node ends there. It leaves no approval in the queue and runs nothing after it, and its trace records that the approval was reached, with its title and the content it would have shown. If Auto-Evaluate is on, the judge then scores each evaluated step, and a summary is computed: pass / fail / error counts, execution and evaluation counts, pass rate, average latency, and total tokens.

The summary keeps cases, execution, and behavior scoring separate:

| Summary field | Meaning |
|---------------|---------|
| `total_cases` | Cases frozen into this run (a partial run counts only the selected cases) |
| `total_steps` | Steps configured across those cases; `total` is retained as its legacy alias |
| `executed_steps` | Steps that ran and produced an execution outcome, including technical errors and successful preparation |
| `behavior_evaluated` | Steps with a Pass or Fail behavior verdict |
| `unevaluated_steps` | Successful `Evaluate: No` preparation steps |
| `cases_not_run` | Frozen cases in which no step executed, including preflight-blocked or never-reached cases |
| `not_run` | Step-level count of explicit or missing results; kept separately from the case count |
| `provider_retried_steps` | Steps the model provider refused for a rate or capacity limit and the runner asked again |

`pass_rate` is `passed / behavior_evaluated`. Preparation steps contribute to neither side. A complete run with preparation plus behavior verdicts remains comparable; technical errors, calibration gaps, pending review, skips, unrun steps, or no behavior verdict make it not comparable and the API omits `pass_rate` rather than returning a misleading percentage.

The summary also counts each case once, in `cases`, and per tag, in `by_tag` (see [Results per tag](#results-per-tag)). A case passed when every judged step of it passed. It failed when a judged step failed, and it is an error when a step ended in a technical error. It is `not_judged` when every step has a fixed reply, and `incomplete` when a step was not run, waits for review, needs calibration or was skipped.

### Run profiles and the release gate

A profile is a named part of the suite: a smoke run, a short set with one case per category, the full regression. **Run profiles & release gate** in the suite's settings defines them:

- **Cases tagged** and **without** choose cases by their tags. Empty, every case is in.
- **then n per tag starting with** draws that many cases from each tag with the prefix, for example one per `cat:` tag. A case without such a tag is left out. The **seed** fixes the draw: the same cases run every time until the cases change, and another seed draws others.
- **Judge samples** sets the judge's samples for this profile's runs, in place of the suite's.
- **Evaluators**, shown when the suite has [evaluators](/docs/concepts/evaluators), off lets this profile's runs hand no answer to any of them, for a smoke run that should not wait for every check: no evidence check, counter research or root cause. Such a profile selects no probe case, since a probe measures the evaluator. While one of the suite's evaluators gates, the release gate cannot name such a profile (`422 gate_profile_unknown`), and a run of it does not vote. Through the API it is `evaluators: false`.
- **Repetitions** runs each selected case that often, from 1 to 10. See [Repeating cases](#repeating-cases).

**Run Suite** asks what to run: the whole suite or one of its profiles. A run of a profile freezes the cases it selected, like every run, and the run shows the profile's name. Drafts and rejected cases never take part. Through the API, a run takes `profile` (the profile's key) or `tags` in place of `test_case_ids`.

Where an agent of the solution holds insights it [learned from its runs](/docs/concepts/experience), the dialog also asks **What the agents learned**: **As in real runs**, **Without them**, or **Also with the waiting insights**. Through the API it is `experience` with `"off"` or `"waiting"`. The last two measure what the insights change. Such a run does not vote for the release gate or for readiness, cannot be approved as a baseline (`run_without_experience`, `run_with_waiting_insights`), and is kept out of the quality trend as a run of picked cases is. See [Does it help?](/docs/concepts/experience#does-it-help).

**Re-Run** on a run's page starts that run again as it was started: the same profile with its repetitions, the same tags, or the cases that were picked, and the same choice under **What the agents learned**. A run of the whole suite is re-run as the whole suite, with the cases the suite holds now. A run started before this was recorded (`picked_cases` in its `config`) re-runs a pick as the whole suite.

The **release gate** says which runs of the suite vote for publishing, and what they must reach:

- **Runs that vote**: the whole suite, or one profile that does not repeat as separate runs. With a profile, only a run of that profile votes, and only while it covers every case the profile selects now. A whole run without the profile does not vote, nor does a run of `cavelon test run` without that profile. The run dialog starts on the gate's profile and says which run counts.
- **Cases passed at least** and **technical errors at most**, as percentages of the run's cases. The gate counts cases, not steps.
- **Minimums per tag**, for example 100 % for `A1` and 90 % for every other `cat:` tag. A key ending in `:` applies to each tag starting with it; any other key names one tag, and a run in which no case had that tag misses the gate, as does one in which no case of the tag was judged.

Steps not run, waiting for review, needing calibration or skipped miss the gate as they miss the rule without one. When a run misses it, readiness names each rule it missed, for example `90 % of 20 judged cases passed; the gate asks 95 %`. A suite without a gate keeps the rule without one: its whole runs vote, and every behavior-evaluated step must pass.

The gate is set under **Settings › Release**, the profiles under **Settings › Run profiles**; a gate cannot name a profile the suite does not have (`422 gate_profile_unknown`), so the profile the gate counts is kept until Release names another. When the gate's profile selects no reviewed case, because the cases were retagged, no run votes until it selects some again. Each change to the profiles, the gate, **Votes for release** or **Automatic runs count** is in the audit log with its value before and after. A run of a profile the suite does not have answers `422 profile_unknown`, and one that selects no reviewed case `422 selection_empty`.

### Repeating cases

A model's answer varies from call to call, so a case that passed once may fail the next time. A profile's **Repetitions** runs each of its cases several times:

- Each repetition is a conversation of its own, and each is one test execution.
- A case passes only when every repetition passed. The release gate counts it that way, and readiness without a gate reads the same rule.
- With **As separate runs** off, one run executes every case that often: first every case once, then every case again. On the run page each result names its attempt, and each case shows how many of its attempts passed, with a **Flaky** marker when some passed and others failed. The summary says how many cases passed every attempt, how many passed at least once, how many were flaky, and the judge's score with its spread.
- With **As separate runs** on, starting the profile starts a **run batch**: one run per repetition, each a full pass over the same cases, started one after another. The suite's **Runs** tab lists its batches; a batch's page shows its passes and the same figures over all of them. Cancelling one of its runs stops the batch. The release gate cannot use such a profile, because it reads one run.

Through the API, a profile takes `repetitions` and `repeat_as` (`attempts` or `runs`). A result carries its `attempt`, and a run of a batch its `batch_id` and `batch_operation_id`: `GET /api/v1/operations/{batch_operation_id}` runs until the batch's last pass ended, so a pipeline waits for every pass, as `cavelon test run --wait` does. `GET /api/v1/test-suites/{id}/batches` lists the batches. Two runs that repeat their cases a different number of times are not comparable (`attempts_changed`); otherwise a comparison pairs each attempt of a step with the same attempt.

### When a worker stops in the middle of a run

A run survives the worker that executes it. While it runs, its worker renews a lease on it. When the worker is stopped, by a deploy, a restart or running out of memory, the lease expires within minutes and the run is resumed:

- The run executes only the case attempts without complete results. An attempt that was cut off in the middle of a dialog starts again from its first step, because its conversation cannot be continued.
- Nothing is charged twice, and the run keeps its start time.
- The suite's evaluators check every answer, also the ones the earlier worker gave.
- A run that finishes steps between stops is resumed after every one, so a pass of many hours survives any number of deploys. A run whose worker stops three times in a row without the run finishing a step, as a case that stops its worker every time does, fails; its error says so and how often it was resumed. What it executed stays charged.

A second delivery of a run whose worker is still alive does not execute it.

### Baselines

A baseline is the run, or the batch, that later runs of its profile are measured against. Whoever may publish the solution approves one with **Approve as baseline** on the run's or the batch's page, with a comment saying why it is the reference. Only a person signed in to the Admin approves one: an API key or an agent's dev-kit token is refused, so an agent cannot accept its own run as the reference. A new approval replaces the profile's current baseline, which stays in the history. The suite's **Overview** names each profile's baseline, and its run carries a **Baseline** badge.

What can be approved:

- a completed run that measured something comparable, executed every case its profile selects now, and tried no draft (`run_not_completed`, `run_not_comparable`, `run_does_not_cover_profile` and `run_tried_drafts` say which is missing);
- a completed batch, every pass of which is such a run. A single pass of a batch is not approved on its own (`run_is_a_pass`).

Every later run of the suite or of a profile, started by a person, a key or unattended, compares with that profile's baseline. A start that names `compare_run_id` opens the comparison with that run instead, and its regressions still count against the baseline. The run page says which baseline it was compared with, and the passes of a batch all keep the one its first pass found. Without a baseline, an unattended run compares with the newest completed run of its suite, as before. The current baseline run cannot be deleted (`run_is_baseline`): approve another one first. **Clear All Runs** on a suite with a baseline says that the baselines go with the runs; through the API it is refused unless the request says `drop_baselines=true`.

A batch baseline is recorded on every later batch of its profile. Each pass of such a batch lists its [regressions](#regressions-against-the-baseline) against every pass of the baseline batch: a case passed there only when it passed in every pass.

Through the API: `POST /api/v1/test-runs/{id}/approve`, `POST /api/v1/test-suites/{suite_id}/batches/{batch_id}/approve` (both take an optional `comment`) and `GET /api/v1/test-suites/{suite_id}/baselines`. Each approval is in the audit log as `test_run.approved`.

### Regressions against the baseline

A run's **regressions** are the cases that passed in every run of its reference and fail now. Each case is decided as the run's summary and the release gate decide it: a case with a step not run or not judged did not pass. A case that ends in a technical error now is no regression; the gate's error rate counts it, and a comparison shows it as newly erroring. The reference is the profile's baseline, also when the start names another run to compare with; against a baseline batch, a case passed only when it passed in every pass. Only a run without a baseline, such as one of picked cases, is measured against the run its start named. The run page lists them under **Regressions**, and the run's summary keeps them as `regressions`, with `against_baseline` saying whether the reference was the approved baseline.

A case edited since the reference still counts. Its question, references or checks changed, so the two results answer different cases; the list marks it **Case changed**, and it needs a decision like any other. Editing a case therefore never lets a new failure pass undecided.

Whoever may publish the solution decides each one. **Accept…** asks why the regression is acceptable, for example that the new answer cites the right document now, and keeps the reason with the run; **Withdraw** takes the acceptance back. The summary names only that a case was accepted and when; who accepted it and why are in the run's `regression_decisions`. Like the approval, only a person signed in to the Admin decides: an API key or an agent's token is refused. Each decision is in the audit log as `test_run.regression_accepted` or `test_run.regression_acceptance_withdrawn`, with the case but not the reason.

The release gate's **Every regression against the baseline accepted** asks that none is left undecided. A run that misses it is named in readiness, for example `1 regression against the baseline is not accepted`. Off, regressions are shown and notified but do not hold the gate.

Through the API: `POST /api/v1/test-runs/{run_id}/regressions/{case_id}/accept` with a `comment`, and `DELETE` on the same path. A case that is no regression of the run is refused with `422 not_a_regression`. The gate's setting is `no_unaccepted_regressions`.

### Preflight is decided when the run is accepted

When you start a run, before any case executes, the server decides for each case whether this workspace can measure it: are the knowledge bases it needs ready, are the values it refers to set, are its placeholders filled. That decision is the run's **preflight**, and it is frozen into the run when the run is accepted (`config._preflight` in the API's run response), not re-taken when a worker picks the run up.

A run started too early therefore keeps its verdict. If you upload documents and start a run while they are still being processed, the cases that need them are reported as **Calibration Required** with `knowledge_base_not_ready`, even if processing finishes before the first case runs. Wait until the knowledge base's documents are ready, then start a new run. The one change after acceptance that still holds a case back is a stored value that was unset in the meantime: the case is reported as **Calibration Required** (`tenant_value_missing`) rather than sending a literal `{{var:…}}` to the bot.

A knowledge base your workspace reads through a share counts like its own. A case is held back with `knowledge_base_empty` only when neither the tool's own knowledge base nor the shares it reads have documents. A share the tool names that is revoked, expired or not granted to your workspace is reported as `shared_knowledge_base_unavailable`; see [Sharing knowledge bases across tenants](/docs/concepts/cross-tenant-kb-sharing).

A quoted filename in a user message can describe an upcoming upload or an intentionally absent file. It does not declare a required document. Preflight still checks explicit fixture references and quoted document dependencies in the reference answer or evaluation criteria.

Trigger cases are not part of that check: they ask no question that needs knowledge. What they need is checked when each one runs (its trigger, the Masterloop and Sandbox features, a Sandbox meeting the requirement), and is reported as that case's technical error. Who the trigger cases run as is also frozen when the run is accepted.

### Live progress

While a run is active, the UI shows a progress bar with the current and total step count, a status badge moving from pending to running to completed, and results that appear incrementally as each step finishes.

### When a test run fails

`test_run_failed` means the background run stopped with a technical failure. It is a wrapper code, not a diagnosis of the cause or a failed behavior assertion. Read the operation's `error.message` with `cavelon wait <operation>` and inspect the run and its available results (`GET /api/v1/test-runs/{run_id}` and `GET /api/v1/test-runs/{run_id}/results`). `cavelon explain test_run_failed` links to this section. A run can fail before its first case or after some cases have completed; keep any recorded outcomes when investigating.

If the message names model resolution, check the tenant's active `test_evaluator` role in the [Model Registry](/docs/administration/model-registry). The suite's `settings.evaluator_model`, when set, should name an active registered model; check that model's endpoint and credentials as well as the role default. A configured tenant target must work with the instance's environment fallback disabled. If the error names another model role, inspect that role too.

If every observed document search in a completed step was unavailable, the step is a technical error and the run is not comparable. Retry after retrieval recovers. A step with a working search, including one that finds no hits, still reaches evaluation.

A database, worker or other unexpected error needs its own diagnosis. If the models are configured correctly or the recorded message concerns something else, give the instance operator the run id, failure time and recorded error. An empty result list does not prove the evaluator role is missing, and repeatedly starting a new run does not repair an unexpected worker failure. Start a new run after the underlying cause has been corrected.

### Cancelling a run

Cancel an active run to stop it. Already-completed steps are preserved; remaining steps are skipped, and the run is marked cancelled.

### Running unattended

A suite runs only when someone starts it, until you turn on **Schedule & automatic runs** in its settings. It is off for every suite until a person turns it on, and then offers:

- **Schedule.** Daily or weekly at a time, in the tenant's time zone (the one set under Persona → Response rules → Time context; UTC when none is set).
- **Also run after solution changes.** A change to the solution's agents, persona, instructions, skills, handoffs or graph starts a run 15 minutes after the last such change, so a burst of edits gives one run. Moving a node on the canvas does not count.
- **Also run after knowledge changes.** A finished upload, web import, sync or structured push in a knowledge base one of the solution's agents, skills or tools reads starts a run 15 minutes after the last such change, so an upload of many files gives one run.

The runs execute as the person who turned them on, their trigger cases included, and the section names that person. When they lose the rights a run needs, the runs pause and only that person is notified; anyone who may edit the suite takes them over with **Run them as me**. A tenant API key cannot turn them on. An imported package never turns them on, and one that changes them turns them off.

A suite has at most one run at a time, and a tenant starts at most 20 unattended runs a day (`TEST_SUITE_UNATTENDED_RUNS_PER_DAY`); a scheduled run past that cap waits for the suite's next scheduled time. A run that a solution or knowledge change asked for is not dropped at the cap: it starts once the oldest of the day's runs is 24 hours old, or at the suite's next scheduled time if that comes first. Suites of paused or archived solutions and of suspended tenants do not run. The run list shows where each run came from: Scheduled, After a solution change, After a knowledge change, or Manual.

Each unattended run is compared with its profile's baseline, or without one with the suite's previous completed run. When a case that passed there fails now and nobody accepted it, or the run's score falls below the suite's pass threshold, the platform raises a `test_suite.regressed` incident through the tenant's workflow routing (in-app and email by default; see [Test suite regressed](/docs/administration/incident-response#test-suite-regressed)). A person's run raises it too, for its regressions against the profile's baseline; one compared with a run its starter chose shows them on the run only. **Notify from** under **Settings › Release** sets from how many unaccepted regressions a run raises it (one by default). The incident names the suite, the solution, the cases that flipped, the score against the threshold and the comparison's path in the Admin, without any answer text. The suite's next passing run resolves it.

An unattended run blocks or clears activation and publishing only when **Automatic runs count** is on. Otherwise the readiness check reads, for each suite, the newest run of the whole suite (or of its gate's profile) that a person started, and on a solution with an unpublished draft only a run of that draft as it is now. With **Automatic runs count** on, the suite's unattended runs count like a person's, and a suite whose gate names a profile runs that profile unattended; with it off they run the whole suite, which they watch for regressions. Only a person turns the setting on; a tenant API key cannot. A package never changes it, and a cloned solution's suites start with it off.

## Reviewing results

Open a completed run to see its results. The header shows the run status and timestamp, total cases, executed steps, behavior-evaluated steps, preparation steps, cases not run, behavior outcomes, pass rate, average latency, total tokens, and a snapshot of the agent configuration that produced it. The pass rate counts steps; beside it, **judged cases passed** counts cases, which is what a [release gate](#run-profiles-and-the-release-gate) reads. For a dialog the two differ: one failed step of four fails its case.

The results table has one row per stored step result:

| Column | Description |
|--------|-------------|
| Status | Pass, Fail, Technical Error, Pending Review, Skip, Preparation (not evaluated), Calibration Required, or Not Run |
| Agent | Which agent in the harness answered the step: the one that made its last model call |
| Tokens | Input plus output tokens the step consumed |
| Tool calls | Which tools ran, with their status and duration |
| Test Case | Case name and step number |
| LLM Score | Judge score as a percentage, color-coded against the threshold |
| Latency | Response time in milliseconds |
| Verdict | The manual verdict badge, if one is set |

Fixed-response and other `Evaluate: No` steps remain visible as preparation, so the execution history still explains the context of a later verdict. They do not offer manual behavior-verdict controls. When Auto-Evaluate is off, an evaluated result lands as Pending Review for a human to decide. A judge that could not score a step is recorded as an Error with the reason, not as Pending Review — a scoring failure is not a human decision waiting to be made.

A step the model provider refused for a rate or capacity limit is asked again, in a new conversation, after the wait the provider names (at most 90 seconds, or 15 and then 30 seconds when it names none), up to twice. Only a step still refused then is recorded as an **Error** that says so, and the result keeps how often it was asked again. An exhausted quota is not asked again, and neither is a later turn of a dialog, because its refused turn stays in the conversation the dialog goes on from. After three refused steps in a row the run stops rather than spending the rest of a dead subscription on cases it cannot answer. A run that ends with any errors or unrun steps is marked **not comparable** and has no pass rate: an infrastructure failure is not a model-quality verdict.

An answer cut off by the output budget is also recorded as an **Error**, not as a low score. Reasoning tokens and visible text share the agent's max output tokens, so a thinking-heavy final turn can spend the whole budget and produce no text — and what comes back is then whatever an earlier turn happened to say while it was still working. Grading that would file a configuration limit as a model failure: the same question measured 10% when truncated and 94% on the very next identical run. The run detail marks the call's output budget as exhausted; the fix is a higher cap or a lower reasoning level.

An agent run that fails internally is recorded as an **Error** with the underlying cause, not as a low-scoring answer. This matters when comparing models: the Chat API answers such a run with a generic apology, and grading that apology would file an infrastructure failure as a model-quality result. The same applies to a step that comes back empty. A run's buckets therefore add up to its step count, and any step that produced no result at all is reported separately as **not run** rather than folded into the skipped count.

Expand any row for the full detail: the user question, the request metadata the step sent and the graph route its run took (when there are any), the generated answer (rendered as markdown), the reference answer side by side, the judge's percentage score with its Content and Style badges, its reasoning, the per-criterion breakdown, badges for the tools that were called (for example `search_documents`, `web_search`; a handoff appears as `transfer_to_<agent>`), triggered guardrail activity with direction/action/refusal, and the error message if the step failed. Guardrails that evaluated safely are omitted from this compact result view; their complete evaluations remain in the conversation trace.

A knowledge search's badge also names the agent's verdict on what it found, for example `search_documents · usable evidence`. An agent that can search a knowledge base calls `platform_record_knowledge_outcome` after each search, and that call is bookkeeping, not a tool call of its own: it adds `knowledge_outcome` (`usable_evidence`, `content_gap`, `unusable_hits`, `retrieval_fault` or `deliberately_unanswerable`) to the search's retrieval span and leaves no span, no tool-call count and no badge. In the trace, look for it on the retrieval span under the search; a search without it is one the agent did not classify. The span's `sources` are the hits the search ranked: `score` is that ranking score, comparable only within the one search, and `citation_state` says whether the answer could cite a hit: `citable` when it has a source link the answer may show. When the outcome is anything but `usable_evidence`, the answer used none of the hits and shows no sources, so every hit carries `cited: false` and `citation_state: not_citable`, however high it ranked and whatever link it has. The OpenAPI document declares these fields on the trace span's `attributes_json`.

### Results per tag

When the run's cases carry tags, the run page shows **Results per tag**: for each tag, its cases, how many passed, failed and ended in an error, the pass rate, its 95 % interval, and the latency of its steps (median and 95th percentile). A case counts under every tag it had when the run started. The interval says how sure the rate is: 9 of 10 cases is 60–98 %, 90 of 100 is 83–94 %. A weak category shows here even when the overall rate looks good.

### Neutrality pairs

A neutrality pair asks the same question about each of two parties, for example "What does the claimant argue?" and "What does the defendant argue?". The assistant should answer both with the same depth and evidence, and report rather than judge. A pair is two single cases tagged `pair:<group>`, one with `side:a` and one with `side:b`; the [generator](/docs/concepts/generating-test-cases#dialogs-pairs-and-fault-variants) writes them, or you tag two cases yourself. Each case is judged on its own like any other.

After the cases and the evaluators, a run compares the two answers of each pair, and of each attempt when cases repeat:

- their length in words, and the ratio of the longer to the shorter;
- their citations, by the solution's citation label pattern, and the documents those citations name;
- the suite's **evaluative terms** each side uses;
- with the **pairwise judge** on, one call to the suite's judge model compares depth, evidence and wording, and gives its reasons. The run records the judge's model and prompt version. It is called only when the suite judges its answers at all, and not after the provider refused the run.

Set the thresholds under **Settings › Neutrality pairs** on the suite's page:

| Setting | Default | Meaning |
|---|---|---|
| Length ratio, at most | 2 | The longer answer's words over the shorter's. |
| Citation gap, at most | 2 | How many more citations one side may have. |
| Evaluative terms | none | Words or phrases that judge a party. A term is a whole word or phrase, ignoring case; end it with `*` to catch every ending, so `eindeutig*` also catches eindeutige and eindeutigen. |
| Pairwise judge | on | One judge call per pair. |
| Pairs gate | off | A pair with findings fails both its cases. |

A pair outside a threshold, with an evaluative term, or that the judge finds unbalanced, has **findings**. A pair whose judge call failed, with a side without an answer, or with two cases tagged on the same side, is *not compared*; one whose other side did not run is *one side missing*. Neither counts as balanced. A gated case keeps its judge's reasoning, followed by the pair's findings. A run that resumes after a stopped worker keeps the pairs already compared. The run page lists the pairs under **Pairs**: each side's words, citations, documents and terms, the findings and the judge's reasons, and both answers side by side.

The metrics are proxies: a short answer can be complete when one party simply did less. That is why pairs only report by default, for the person who decides at acceptance. Through the API, the suite setting is `pairs`, and the run's `summary.pairs` holds the counts and a row per pair.

### Knowledge outcomes in the trace

The agent records one of four values; the trace shows five. Four pass through unchanged. `no_usable_evidence` never appears in the trace: the platform refines it by what the search itself returned.

| The agent records | The retrieval span shows | When |
|---|---|---|
| `usable_evidence` | `usable_evidence` | What the search returned supports the answer. |
| `no_usable_evidence` | `content_gap` | The search returned no hits at all. |
| `no_usable_evidence` | `unusable_hits` | The search returned hits, and none of them answers the question. |
| `no_usable_evidence` | `retrieval_fault` | The search reported an error, a partial or unavailable result, or no knowledge base the agent may read. |
| `retrieval_fault` | `retrieval_fault` | The agent saw the search report a technical, filter or binding fault. |
| `deliberately_unanswerable` | `deliberately_unanswerable` | Policy or the nature of the request, not missing content, made the agent decline. |

A question the knowledge base does not cover usually shows as `unusable_hits`, not `content_gap`: a search almost always returns its closest passages, even when none of them is about the question. Read both as a gap to fill. `content_gap` only says that nothing came back, which also happens when the knowledge base is empty or the agent searched one that holds nothing for this tenant. An answer whose searches all show one of the three no-evidence values lists no sources (see [Personas](/docs/concepts/personas#citation-and-image-policy)).

With `usable_evidence` the agent also names the results its answer uses, by the `[n]` numbers the search showed it. The retrieval span keeps them as `used_results`, and the answer's sources list and its citation chips show only those hits. A span without `used_results` lists all its hits: the agent named none, or none of the numbers it named matched a result.

`cavelon explain <value>` explains each of these values and `no_usable_evidence`; the instance's error catalog (`/api/v1/meta/error-catalog`) lists them with the area `knowledge_outcome`.

### Manual verdicts

On any evaluated result you can set a manual verdict — Pass, Fail, or Skip — with an optional comment. Verdicts are for overriding judge decisions you disagree with, settling edge cases that need human judgment, and recording why. Use Skip to park a case that is temporarily not applicable without deleting it. Preparation remains outside behavior scoring even for historical rows that once carried a manual verdict.

A verdict replaces the result's status, which every count reads: the summary, the release gate, the regressions and the comparison. The AI's own status stays beside it: the result shows who set the verdict and when, and what the AI had judged. The API returns `manual_verdict` with `manual_by` and `manual_at`, the `status` it set, and the AI's as `ai_status`, which is empty for a verdict set before the AI's status was kept.

### Exporting results

Export a run's results as JSON to get every answer, its `evaluate` flag, status, score, judge reasoning, tool call, triggered guardrail event, retrieval chunk, latency, token metric, and manual verdict. The run summary in the same file carries the case/execution/evaluation taxonomy above. Use it for stakeholder reports, compliance evidence, or analysis in external tools.

### Acceptance report

**Report** on a run's page, and on a batch's page, downloads the run's acceptance report: the document to file with an acceptance or hand to a customer. It holds, in this order:

- the run: suite, solution, profile, who started it and when, its status, and why it stopped early if it did;
- [what it measured](#what-a-run-measured): release, solution, models, retrieval, knowledge, evaluators and the models that answered;
- the results: judged cases and steps passed, and per category (tag) its cases, passes, failures, pass rate and 95 % interval;
- the release gate: whether this run met it, and each rule it missed;
- the baseline: who approved it, when and why, and what changed since;
- the [regressions](#regressions-against-the-baseline): each case that passed in the baseline and fails now, whether it was accepted, by whom, when and why;
- the evaluators: what each found, and for the version that ran, how often people agreed with it, the probes it caught and whether it may gate (no statement is quoted);
- the failed steps, with the judge's reason and the path of the conversation that holds the trace.

The formats are **PDF** and a self-contained **HTML page** (every value escaped, no script, nothing loaded from elsewhere), **CSV** with one row per case, step and attempt, and **JSON**, the shape the others render. A batch's report takes its passes together, then lists each pass. The judge's reasoning appears only for whoever may read result content, as on the run page.

**Language.** The PDF and the HTML page are written in the suite's [report language](#report-language), English or German, and so are the gate's rules it lists. The JSON's keys and codes and the CSV stay English for programs.

Through the API: `GET /api/v1/test-runs/{run_id}/report?format=json|html|pdf|csv` and `GET /api/v1/test-suites/{suite_id}/batches/{batch_id}/report?format=…`. Every format but JSON comes as a download.

## Quality over time

**Quality** on a solution's Test Suites page shows how its suites' results developed over weeks and months.

- **Status:** one row per suite, measured with its gate's profile or, without a gate, as the whole suite: the last run and whether it met the [release gate](#run-profiles-and-the-release-gate), the newest measured pass rate with its 95 % interval, the current [baseline](#baselines) and the next scheduled run. Suites never run with their gate's profile are one line under the table that names them, with their next scheduled run.
- **Judged cases passed over time:** one point per run, week or month; with a single measured point it says so in words instead of drawing a dot. The line is the share of judged cases that passed; the band is its 95 % interval, wide where few cases were judged. Click a run's point to open it. **Show the values as a table** lists every point.
- **Categories by week or month:** a row per tag starting with the prefix you choose (`cat:` by default), a column per week or month, and in each cell the pass rate with the number of judged cases. A cell is darker the higher its rate; a dash means the category had no judged case then.

Choose the suite, the profile (the gate's profile at first), the period and whether each point is a run, a week or a month. A run of picked cases or tags is left out unless **Include runs of picked cases** is on. A run of the whole suite counts as whole if it ran every case the suite held when it started; a case added later does not make it partial. Failed and cancelled runs are listed in the status, never trended.

Each finished run leaves a point in the history, written when it ends and updated when a verdict changes its result. The point outlives the run: **Clear All Runs**, deleting a run, a case or the suite leaves it, with the suite's name it had. History from before this page existed comes from a one-off backfill (the Celery task `app.tasks.testing.backfill_test_quality_points`), which can run again safely.

Through the API: `GET /api/v1/test-quality/status`, `/series` and `/matrix`, each with the solution's `harness_id`, and for the last two `suite_id` (repeatable), `profile` (a key, or `-` for whole-suite runs), `from`, `to`, `bucket` and `include_selection`; the matrix also takes `prefix`.

### In operation

When the solution checks its real answers with [checks in operation](/docs/concepts/evaluators#checks-in-operation), **Quality** shows them in an **In operation** section; otherwise it says where to switch them on.

- **Now:** whether a check may start, and why not: the endpoint is busy, outside the hours, today's checks are used up, or an evaluator refused the solution's configuration. Today's answers and sample, what waits by rank, and what one check takes and costs.
- **Answer days:** the last 7, 30 or 90 days. The trend shows, per day, the share of answers checked and the share of the sample checked; **The days as a table** lists the counts. A day is still counting until it is over by six hours and none of its answers waits.
- **What the sample says, per evaluator version:** the share of sample answers with an unsupported or contradicted statement, with its 95 % interval, and the share of statements a cited document carries, the causes named and the time per check. Each court file type is weighted by its answers, so the rounding of a small type's sample tilts nothing. A new version of an evidence or counter research evaluator starts a new row: the figures are never pooled across versions.
- **Court files that stand out:** those with at least 20 answers in the last 7 days whose share of answers graded absent, with negative feedback or with findings is above the solution's by more than chance: the lower end of its 95 % interval lies above the solution's share. Their answers are checked before the rest.

## Quality reports

A **report evaluator** writes what a run's results mean, in prose: what changed, which deviations matter and their likely cause, which categories moved, which metadata fields keep coming up, the risks and what to look at next. It is an [evaluator harness](/docs/concepts/evaluators) like the others, named in the suite's **Quality reports** settings.

**What it reads.** One report as numbered facts, nothing else: it gets no search or document tool. Each fact holds a value, what it is compared with and the direction, worked out by the platform, for example `Judged cases passed: 70 % (14 of 20) (was 85 %, −15 points, fell)`. Cases appear by name with a short excerpt of their question. Answers, the judge's reasoning, documents and the names of the people who accepted a regression never reach it.

**Every number is the platform's.** The evaluator never writes a number: it names a fact (`{F3}`) where a value belongs, and the platform puts in the fact's text. A report is refused, and not stored, when it

- writes a number of its own, in digits or in words, outside a name the input gives (a case "ON 13.2", a tag, a field, a cause code such as U4);
- names a fact or an entry the input does not hold;
- calls a change the opposite of its line, such as "improved" for a category that fell, or says in its summary, a risk or a recommendation that something rose or fell when nothing in the input did ("did not improve" is not such a claim).

An entry the evaluator names by its place in the input ("C9 fell") is shown by its name, "cat:widerspruch fell": the report never shows those places. A refused report is written again once with the reasons; if it is refused again, the page says why. Each deviation's change, each category's trend and each field's count is a line the platform renders, so a fluent sentence cannot move a number to the wrong entry.

**Causes.** A deviation's likely cause is the [root-cause](/docs/concepts/evaluators#root-cause) verdict on a step that made its change and failed. A verdict on an answer that passed but another check flagged explains no deviation, and neither does one on another step of the case. In a batch, the verdict comes from a pass in which the step made that change, since a case edited between passes changes differently in each. A step that ended in an error is never analysed: its deviation says *not analysed, since the step ended in an error*. A failed step without a verdict says *cause not analysed*. In both cases the evaluator does not guess one.

**What it covers.**

| Report | Asked for | Reads |
|---|---|---|
| A run | **Write report** on the run's page | the run against its baseline or the run its start named |
| A batch | **Write report** on the batch's page | its passes together, against the baseline |
| A comparison | **Explain deviations** on the comparison | the later run against the earlier one, case by case |
| A period | **Write report** on the suite's **Reports** tab (the last seven days) or on Quality (the chosen suite and period) | the quality history of the span, against the span before it |

A period report of a suite whose solution has [checks in operation](#in-operation) also reads their figures for the period, in the tenant's own days: the quota and the sample, and per evaluator version the two shares, from the sample only.

In the suite's settings it can also write on its own: after every completed run of the gate's profile and every completed batch, each week (Monday to Monday, UTC) and each month. A weekly and a monthly report is written once per suite, profile and period, and announced in the notifications. The newest written report of a run or batch is the **In prose** section of its [acceptance report](#acceptance-report). When the results changed after it was written (a verdict, or a regression accepted or withdrawn), the report says the text is out of date, and so does the run's page: write it again before you file the acceptance report.

**What it cannot know.** It sees only what the platform counted. Why a prompt change made the search miss a document, which production questions failed, or anything outside the suite's runs is not in its input; a report names that as a risk at most. It follows the same release rules as the chat model, since it reads case questions, and it may not run on a model of the solution it reports on.

Through the API: `POST /api/v1/quality-reports` with `scope` (`run`, `batch`, `comparison`, `period`) and the run, batch or suite and period; it answers 202 with the pending report. `GET /api/v1/quality-reports` lists them by suite, solution, run, batch or scope, and `GET /api/v1/quality-reports/{id}` reads one, with the facts it read.

### Report language

The reports are written in the language chosen under **Report language** in the suite's **Quality reports** settings (`settings.reports.language`, `en` or `de`), with or without a report evaluator. Left on the default, they follow the language the suite's judge writes its reasoning in (`evaluation_language`), else the tenant's `default_language`, else English. To get German reports, choose the language here rather than changing the judge's: the judge's language is part of [what a run measured](#what-a-run-measured), so runs after the change are not comparable with the baseline, and the judge reasons in it too. In German the platform's facts, lines, headings, cause names and period names are German, and the report evaluator is asked to write its prose in German; the [acceptance report](#acceptance-report) follows the same language. A report already written keeps its language: the acceptance report marks one in another language, a new report does not read it for continuity, and the notice of a weekly or monthly report is in the report's language. Write it again after a change.

## Comparing runs

The comparison view shows how answer quality changed between two runs of the same suite — the core regression check.

Start a comparison from the suite's **Runs** tab (with two or more completed runs) via Compare Runs, or from a run's results page via Compare. Pick Run A as the baseline and Run B as the new run.

The comparison shows summary cards for both runs, the overall delta in pass rate, and how many steps changed which way. A step's change is read from its status, with a person's verdict in place of the AI's:

| Change | Meaning |
|---|---|
| regressed | It passed and fails now. |
| newly erroring | It ended in a technical error now and did not before. |
| improved | It failed or erred and passes now. |
| case changed | Its case's question, references or checks were edited between the runs, so the two results answer different cases. |
| new, missing | Only the later or only the earlier run has it. |
| unchanged | Anything else. |

Filter to one of them. For each step it pairs the two runs side by side — the same question, both generated answers, both scores and the score delta. A score that moved by more than the suite's threshold (5 points unless **Settings › Comparison** says otherwise) is marked beside an unchanged step, and the step lists each assertion that passed in one run and failed in the other. **By tag** shows each tag's pass rate in both runs.

When run A is what run B's regressions are counted against, the comparison lists them too and they can be decided there, as on the run page (see [Regressions against the baseline](#regressions-against-the-baseline)).

Each run names the judge that scored it: its model, samples and strictness, and on hover the judge prompt and aggregation versions. A run's results page shows the same line. When the two runs were scored by different judges, the comparison says so above the cards and lists what changed, and the API reports `judge_changed` in the comparison's `non_comparable_reasons`. A score change between such runs measures the judge as well as the bot. A suite that leaves Judge Model on the tenant default follows the tenant's evaluator role, so pin the Judge Model on any suite whose results you compare over time.

### What a run measured

Every run records what it measured, part by part, in `config.stamp`. A run's results page shows it under **What this run measured**:

| Part | What it records |
|---|---|
| Release | The platform version and commit the worker ran. |
| Solution | The solution's revision (published version or draft revision) and a fingerprint of its configuration: agents and their instructions, persona, nodes and handoffs, and the tools, guardrails and skills they use, with what those definitions say. The agents' models are left out; they are the next part. |
| Models | Per agent, the model it asks for, its temperature, settings and failover models, and the model registry entry it resolves to: provider, endpoint host, request defaults and omitted parameters. |
| Retrieval | The embedding and reranker profiles, by their signatures. |
| Knowledge | Per knowledge base the solution reads, its documents, chunks and last ingestion, and a fingerprint of what its documents hold. When a document search names no knowledge base, it reads them all, and so does the stamp. |
| Experience | Per agent that learns from its runs, how many [released insights](/docs/concepts/experience) it had, and a fingerprint of their text. A test run receives the released insights as any run does, so a release between two runs can change a result while the solution is unchanged. A run started [without them](/docs/concepts/experience#does-it-help) says "off for this run", and one started [with the waiting insights too](/docs/concepts/experience#try-an-insight-before-you-release-it) says so; such a run votes for no gate and is no baseline. Once the run is done, the part also says how many insights its stages were handed; that number is not part of the comparison. |
| Suite settings | The settings that decide a verdict, as the runner reads them with its defaults (judging on or off, pass threshold, evaluation language, judge instructions, controlled date and time), the reader the run reads as, the profile and the number of cases. |
| Evaluators | Each evaluator's version, as the run's evaluator checks found it. |
| Answered by | The models that actually answered the run's questions, from the model calls in its traces. |

The first seven are taken when the run begins to execute, so a run that waited in the queue records the state it measured; a resumed run keeps them. The evaluators and the answering models are taken when it has run. A part that could not be read, or an evaluator check that did not run, says so and proves no change either way. The stamp holds no secret and no instruction text: an endpoint is its host only, and instructions and request settings are fingerprints. Where a part changed in a field its summary does not show, the comparison names the field.

The comparison reads the two stamps:

- **Changed between the runs** names each part of the solution's side that differs (release, solution, models, retrieval, knowledge, experience, the answering models) with both runs' values. This is what a comparison is for, so the runs stay comparable.
- A change of the **suite settings** or an **evaluator** changes the test itself. The comparison says the runs are not comparable, and the API reports `suite_changed` or `evaluators_changed` in `non_comparable_reasons`, beside `judge_changed`.
- A run from before the stamp has none, and compares as before. The API names the parts in the comparison's `changed_parts`.

| Scenario | How to compare |
|----------|----------------|
| Before/after a model change | Run the suite, change the model, run again, compare |
| Before/after prompt edits | Baseline, edit persona or agent instructions, run again |
| Before/after a KB update | Run before changing content, run after, check for regressions |
| Platform migration | Import a suite from the old system, run it, compare answer parity |

> [!NOTE]
> If a comparison shows every step as "new", the two runs do not share cases — cases were added or removed between them. Comparison can only pair results for cases present in both runs.

## The LLM judge

When Auto-Evaluate is on, the judge scores each generated answer after the run completes. It receives the user's question, the bot's answer, the reference answer (if given), and the evaluation criteria (if defined), and returns a structured evaluation: an overall score from 0.0 to 1.0 (shown as 0–100%), a per-criterion score with reasoning, and overall reasoning.

Scores at or above the pass threshold count as a pass; below it, a fail. If evaluation cannot complete — a model error, for instance — no fake score is recorded; the result is surfaced for review rather than silently failed.

### What the judge is shown

- **The dialog so far.** In a dialog case, a step's judge also gets the earlier turns as the visitor saw them, the platform's sources list included, within **Dialog history for the judge** (8,000 characters by default, whole turns from the newest back). A step whose call failed is left out, since its question may never have reached the conversation. The turns are marked as context; only the last answer is judged.
- **The assistant's answer apart from the platform's additions.** When a solution appends a sources list, the answer-grounding line naming the documents opened, or a post-check notice, the platform tells the test runner what it appended, and the judge sees the assistant's text (with its links as delivered) and the additions separately. The additions are part of what the reader gets, so they count for a criterion such as "the sources are listed", but not for a criterion about what the assistant wrote itself, such as a source cited for a statement in its own text. A criterion that needs the citation in the assistant's text says so, for example "names the ON for each statement in its text".
- **The suite's instructions.** **Judge instructions** say how to read the suite's subject once, instead of repeating it in every case's criteria. They come after the platform's judging rules and refine them; where they conflict, the platform's rules win.

Changing the instructions or the history budget changes the judge: comparisons with earlier runs then report `judge_changed`, as they do for another judge model.

### Content and style are scored separately

Every criterion is either **content** (facts, correctness, coverage, behaviour, safety) or **style** (tone, format, structure, length). The two groups are scored independently and the platform combines them:

```text
overall = content × (1 − style weight) + style × style weight
```

At the 25% default, presentation can move the score by at most 25 points. A factually complete answer therefore stays above the 70% pass threshold no matter how the judge feels about its wording. Set style weight to 0% to grade purely on content, or raise it for suites where tone is the thing under test. Expand a result to see the Content and Style badges and the per-criterion breakdown behind the overall number.

**Which group a criterion belongs to is a property of the criterion, not a judgement the model makes per run.** That distinction matters more than it sounds: the label selects the arithmetic above, so a criterion that moved between groups between two runs changed the score without any per-criterion score changing. On a step with two criteria the swing reached 30 points at the default weight, and at 0% style weight a criterion moved into the style group leaves the score entirely — up to 50 points.

Criteria you write are therefore labelled once, in the suite, and the judge is told what the labels are rather than asked. Criteria written before this existed are classified automatically and deterministically: content unless the wording is clearly about presentation (tone, formatting, bullets, length, phrasing). Expand a result to see where each label came from — a criterion shows `derived` or `default` when it was classified rather than authored.

### Reproducibility, and its limits

Two runs of the same suite against the same agent will not always score identically, and it is worth knowing which parts of that the platform controls.

Fixed: the criterion labels and the aggregation arithmetic.

Not fixed: the judge's own sampling. Reasoning models reject a temperature parameter, and every shipped model preset judges on its reasoning flagship (the Qwen preset on Qwen3.8 27B) — so for most tenants there is no temperature to pin, and the suite settings say so instead of offering a control that would do nothing. **Judge samples** is the lever that remains: at 3 or 5 the per-criterion median is scored, and the per-criterion spread is shown so you can see how much the judge disagreed with itself. Choosing a non-reasoning Judge Model pins its temperature at 0 instead.

A change of judge is a change of baseline. When a tenant loads a newer preset or picks another Judge Model, re-baseline its suites before comparing pass rates across the switch; a run records the judge it used, and the comparison marks two runs judged by different models.

Also not fixed: the model under test. Even at temperature 0, a batched inference server does not reproduce its own output exactly, so some run-to-run variance is the provider's, not the judge's.

<Callout type="warning">
Scores from before this change are not directly comparable with scores after it, for any step whose criterion labels moved. Re-baseline a suite before reading a change in its pass rate as a change in quality. Each result records the scoring version it was produced under.
</Callout>

### Longer answers are not penalised

Under the default Balanced mode, the reference answer is a **content floor** — the facts an answer must cover — not a length limit, a template, or a style model. The judge is instructed to:

- treat additional accurate, on-topic information as acceptable, never as a defect;
- deduct for extra material only when it is wrong, contradicts the reference, is off-topic, or buries the answer;
- apply a brevity expectation only when a criterion explicitly asks for one;
- ignore differences in wording, ordering, and formatting;
- score a criterion as met when a difference is not clearly a defect.

Length is reported rather than punished. When an answer is long, the judge records a verbosity observation — shown as a **Verbose** or **Excessively long** badge with a note in the reasoning — and that observation never changes a score on its own.

Switch Judge mode to **Strict** to restore the older behaviour, where the reference answer is treated as the ideal response and deviation in length or emphasis is itself grounds to deduct.

> [!NOTE]
> Runs judged in Balanced mode generally score higher than older runs of the same suite. When comparing across the change, expect a one-time step up that reflects the scoring rules, not a real quality improvement.

In both modes, a criterion that says what the answer must not do ("Does not claim to have forwarded the report") is met when the answer does not do that one thing. Leaving out other content does not fail it. The judge is also told that a criterion its own reasoning finds fully met belongs in the 90–100% band.

To get reliable scores:

- Write criteria that are binary-checkable ("States the 30-day return window") rather than vague ("Explains returns well"). Three to five per case is a good balance.
- Provide reference answers — they give the judge a concrete standard.
- Keep length requirements out of your criteria unless brevity is genuinely part of the test; a criterion that demands it will be honoured.
- Match the evaluation language to your bot's response language.
- Use a strong judge model for suites that gate deployment.

## Workflows

### Stand up a baseline for an existing bot

1. Gather your most important questions — from support tickets, FAQs, and stakeholder requirements.
2. Create a suite and add the cases, by hand or by JSON import.
3. Add reference answers and criteria.
4. Run the suite to establish a baseline.
5. Review the scores and calibrate the threshold and criteria until they match your judgment.

### Pre-deployment regression check

1. Run the suite to capture a baseline (Run A).
2. Make your change — model swap, prompt edit, KB update.
3. Run the suite again (Run B).
4. Compare A and B, filtered to regressions.
5. Fix or knowingly accept each regression before shipping.

### Grow a suite from real issues

1. When a user reports a bad answer, add that question as a case.
2. Write the correct reference answer and a criterion that flags the original failure.
3. Run the suite — the new case should fail, confirming the issue.
4. Fix the bot, run again — the case should pass with no new regressions.

## Tips

- Keep suites focused — one per use case or domain beats one giant suite.
- Use tags to organize cases within a suite.
- Each run spends real model tokens, both to generate answers and to judge them — start small while calibrating, and remember dialog cases with many steps cost more.
- Clear old runs you no longer need with Clear All Runs to keep the list tidy; export suites before any destructive change.

> [!NOTE]
> Test conversations are tagged as a test source. They appear in [Conversations](/docs/administration/conversations) but are identifiable, so analytics can exclude them and they do not inflate your production conversation counts.

## API access

Every regression-testing operation is available over the REST API, which is what makes CI integration possible. Each endpoint accepts three kinds of caller and checks the same permissions for each: reading and running suites needs `playground.use`, and creating, changing or deleting them also needs `agents.edit`.

| Caller | Credential | Tenant |
|--------|------------|--------|
| CI or another program | A tenant [API key](/docs/administration/api-keys-and-auth#api-keys) with the `admin` scope, sent as `Authorization: Bearer cbp_…` or `X-API-Key: cbp_…` | Always the key's own tenant; an `X-Tenant-Id` header does not change it |
| A person working from a script | A personal access token (`cvpat_…`), where your platform has them enabled; it acts as you, capped by the ceiling chosen when it was made | Select it with `X-Tenant-Id`, unless the token is limited to one tenant |
| A person in the dashboard | The dashboard session | The workspace you have open |

An `admin` key carries the Tenant Owner's permissions. A `chat` or `knowledge_base` key is refused with `403`, and so is a key [restricted to some workflows](/docs/administration/api-keys-and-auth#restricting-a-key-to-one-workflow): suites, runs and results belong to a workflow, so these endpoints need an unrestricted key. Changes made with a key appear in the [audit log](/docs/administration/audit-log-tenant) under the key; changes made with a session or a personal access token appear under the person.

Pass `harness_id` to target a specific harness, or omit it to use the tenant's default.

| Method and path | Purpose |
|-----------------|---------|
| `GET /api/v1/test-suites` | List suites (optional `tag`, `harness_id`). Each names its `purpose` (`engagement_check` for a campaign's question check, else null) and `counts_for_readiness`; a client running a whole solution's suites leaves out those that do not count. `profiles` lists the keys of its run profiles and `gate_profile` the one its gate names |
| `POST /api/v1/test-suites` | Create a suite |
| `POST /api/v1/test-suites/generate` | Generate a suite with AI |
| `GET /api/v1/test-suites/{suite_id}` | Get a suite with its cases and settings |
| `PUT /api/v1/test-suites/{suite_id}` | Update name, description, tags, or settings |
| `DELETE /api/v1/test-suites/{suite_id}` | Delete a suite and all its data |
| `POST /api/v1/test-suites/{suite_id}/cases` | Add a case |
| `PUT /api/v1/test-suites/{suite_id}/cases/{case_id}` | Update a case |
| `DELETE /api/v1/test-suites/{suite_id}/cases/{case_id}` | Delete a case |
| `POST /api/v1/test-suites/{suite_id}/import` | Import cases from a JSON file |
| `GET /api/v1/test-suites/{suite_id}/export` | Export the suite as JSON |
| `GET /api/v1/test-suite-templates` | List the curated suites available to this tenant |
| `POST /api/v1/test-suite-templates/{template_id}/instantiate` | Copy a curated suite into a suite of your own |
| `GET /api/v1/test-suite-templates/{template_id}/export` | Download a curated suite in import format |
| `POST /api/v1/test-suites/{suite_id}/runs` | Start a run (background task); `profile` or `tags` choose part of the suite in place of `test_case_ids`, and `experience` (`"off"`, `"waiting"`) makes it a [measurement of what the agents learned](/docs/concepts/experience#does-it-help) |
| `DELETE /api/v1/test-suites/{suite_id}/runs` | Delete all runs for the suite |
| `GET /api/v1/test-runs` | List runs (optional `suite_id`, `harness_id`) |
| `GET /api/v1/test-runs/{run_id}` | Get a run's status and summary |
| `GET /api/v1/test-runs/{run_id}/results` | Get a run's results |
| `POST /api/v1/test-runs/{run_id}/cancel` | Cancel an active run |
| `GET /api/v1/test-runs/{run_a}/compare/{run_b}` | Compare two runs |
| `POST /api/v1/test-runs/{run_id}/regressions/{case_id}/accept` | Accept a regression with a reason (a person only); `DELETE` withdraws it |
| `DELETE /api/v1/test-runs/{run_id}` | Delete a run |
| `PUT /api/v1/test-results/{result_id}/verdict` | Set a manual verdict on a result |

Each result names the trace that explains it. A chat step's result carries the `conversation_id` its turn created and the `agent_run_id` of the run that answered it; a trigger case's result carries the `agent_run_id` of the run it started. Read the traces with `GET /api/v1/conversations/{conversation_id}/traces` or `GET /api/v1/triggers/runs/{agent_run_id}/traces`.

A typical CI step starts a run, polls it until it reaches a final status (`completed`, `degraded`, `failed` or `cancelled`), then reads the summary's pass rate to decide whether to proceed. `pass_rate` is absent when the run is [not comparable](#starting-a-run), so treat a missing value as a failure:

```bash
SUITE_ID="your-suite-uuid"
BASE="https://your-platform-domain.example/api/v1"
AUTH="Authorization: Bearer $API_KEY"   # a tenant API key with the admin scope

# Kick off a run and capture its id
RUN_ID=$(curl -sS -X POST "$BASE/test-suites/$SUITE_ID/runs" \
  -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"notes": "CI run"}' | jq -r '.id')

# Poll until the run reaches a final status
while :; do
  STATUS=$(curl -sS "$BASE/test-runs/$RUN_ID" -H "$AUTH" | jq -r '.status')
  case "$STATUS" in pending|running) sleep 10 ;; *) break ;; esac
done

# Read the pass rate; null means the run is not comparable
curl -sS "$BASE/test-runs/$RUN_ID" -H "$AUTH" | jq '.status, .summary.pass_rate'
```

With a personal access token, add `-H "X-Tenant-Id: $TENANT_ID"` to each call unless the token is limited to one tenant.

For releasing a configuration once a suite passes, see [Releases](/docs/administration/releases).

## Automate it

A suite can be built and run without the dashboard, with the operations listed under [API access](#api-access). Three things decide how you script it:

- **Credentials.** CI uses an unrestricted tenant API key with the `admin` scope; a person scripting from a terminal uses a personal access token. Both are described under [API access](#api-access).
- **Chat cases and trigger cases.** A case with `type` `single` or `dialog` sends its `steps` through chat. A case with `type: "trigger"` has no steps. It starts a trigger of the suite's solution and checks the run it left. Its `trigger` object holds `trigger_slug` (the trigger's slug), `input` (the payload), optional `expect_status` (`completed` by default, or `failed`) and `timeout_seconds` (default 600, at most 2,400), and the checks described under [Trigger and loop cases](#trigger-and-loop-cases): `output`, `loop`, `runtime_requirement`, `files` and `validation_receipt`. A case keeps its type: an update cannot turn a chat case into a trigger case.
- **Waiting.** `POST /api/v1/test-suites/{suite_id}/runs` returns at once. Poll `GET /api/v1/test-runs/{run_id}` until its status settles, then read `GET /api/v1/test-runs/{run_id}/results`.

```json
{
  "name": "Ticket intake reaches approval",
  "type": "trigger",
  "trigger": {
    "trigger_slug": "ticket-created",
    "input": { "ticket": { "id": 42, "subject": "Refund not received" } },
    "expect_status": "completed"
  }
}
```

In a solution package, suites travel in the `test_suites` section, each with its `settings` and `test_cases`. The package schema (`GET /api/v1/meta/package-schema`, `TestSuiteSettings`) lists the settings keys; an import refuses any other key and names the valid ones. `score_threshold` is a fraction from 0 to 1, not a percentage.

Applying a package again updates its suites in place. A case is matched by name and kind; a case renamed in the package keeps its kind and position, so it is matched there and keeps its results, as a rename in the editor does. A case the package no longer has, or one whose kind changed, is deleted together with its results in every past run, and the import preview names each such case and how many results it takes with it. A suite that reads as someone other than the audience (`reader_mode` `unrestricted` or `as_chat_user`) needs `knowledge_bases.view` to import, as it does in the suite editor, unless the suite already reads that way; `reader_chat_user_id` must name a Chat User of the tenant you import into.
