# Limits and Quotas

> Consolidated reference for upload, file size, chunking, message, history, rate, timeout, and image limits across every scope

This page collects every numeric limit and quota the platform enforces into one place: how much you can upload, how large a file or message may be, how content is chunked, how fast you may call the API, and how long the platform waits on external calls. Use it to size integrations and to interpret the limit errors users see.

Limits fall into two kinds. Some are **tenant-configurable** — their defaults ship in code, but an administrator can raise or lower them per tenant (upload quotas, rate limits). Others are **platform defaults** set through the environment and applied uniformly; the configurable ones note this in their table, and the full environment-variable reference lives in [Configuration](/docs/reference/configuration). Each section below is one group with one table.

> [!NOTE]
> The numbers here are the built-in defaults that apply out of the box. Your deployment may set different platform values, and individual tenants may carry adjusted upload or rate-limit quotas. Treat these as the baseline.

## The Limits page

[Limits](/limits) in the navigation's **Admin** group shows the values that apply to your tenant now, where the tables on this page give the built-in defaults. It needs the permission `limits.view`, which Tenant Owners, Builders and Analysts have. Which values you can change there depends on your role.

- **Applies in several processes** lists the limits that more than one process meets, such as run slots.
- **The processes, in groups**, for example a chat message up to its answer, are chains of steps in the order they happen. Each step shows the limits that apply there. They start closed; the heading gives the number of limits and marks when one is capped, switched off or could not be read.

Open a limit to see what happens when it is reached and where its value comes from:

| Shown | What it means |
|-------|---------------|
| Platform default | What applies while your tenant has no value of its own, or while a single object, such as an agent, a model or a knowledge base, sets none. |
| Platform limit | What the platform sets for every tenant. Nothing your tenant enters takes its place. Where the platform has another value for some cases, such as a shorter time for an agent with fallback models, or a single object can have a lower one beside it, the description of the limit says so. |
| For you | The value set for your tenant, by you, by the platform operator or by your contract. "You" is the whole tenant, not one person. The line is missing where nothing is set for your tenant and you cannot set anything here. |
| Decides | The mark on the line that gives the value. |
| Ceiling | The most the value can be. A higher value is lowered to it, and the limit is marked **capped**. |
| Stored, not used | A value stored for your tenant that does not count, with the reason. |
| Connected limits | Limits that count together with this one, or that decide whether or how it takes effect. |

**To change a value**, open the limit and select **Change** beside **For you**. The button is there only when your role may change this value. Enter the new value and read what the dialog says before you save: from what to what the value changes, that it is for your whole tenant, and what applies then. A ceiling can lower the value you enter. **Remove the value** takes your own value back, so the platform default applies again; it is there only where a value is stored and can be removed. If a change is refused, the dialog says why and nothing is saved. A value above the platform's ceiling, for example, is refused for request rates, and only the platform operator can raise the ceiling. If the server does not answer, the page loads the value again: check it before you retry.

**How long conversations are kept** is different: with a shorter period, or a first one, older conversations are deleted within minutes and cannot be restored. The dialog warns you and asks you to type `CHANGE`. The same can happen when you remove your own value and the platform's period applies again.

The same values can still be changed under [Settings › Limits](/settings?tab=limits) and [Settings › Documents](/settings?tab=documents). The numbers for agent memory and for learning from runs link to [Settings › Memory](/settings?tab=memory) and [Settings › Experience](/settings?tab=experience), where they can be changed while the feature is switched on.

A limit without a button or a link is not always fixed. Your role may lack the permission, a change may have no effect now, or the page does not know the place: the answer length when facts are picked out for memory, and the four values for continuing a conversation in a new one, have no control in the Admin and are part of the tenant settings in the API.

**Use case** leaves the limits one way of using the platform meets, such as a file into a knowledge base. **Set for you** leaves the limits with a value stored for your tenant; values every tenant gets when it is created are among them. **Search** looks in titles and descriptions, and **Process group** narrows the page to one group. The address keeps these choices, so a colleague in the same tenant who may see the page can open the same view from a link.

**Set on single objects**, below the list, shows the limits each agent, tool, knowledge base, mailbox or trigger carries itself: how many set a value, from the smallest to the largest, and what the others get. It names no object and leads to the page they are edited on. You see the kinds of object whose page you may open; without any, the section is not there.

Where the use is recorded, the row shows how full the limit is **now**, the **highest use in 7 days**, and how often it **took effect**: something was refused, shortened, stopped or made to wait. It turns yellow from 80 percent and red from 95 percent. **Nearing a limit** leaves only those two and shows how many they are, and a closed process says it beside its number of limits. It compares the use with the limit that applies today. Where an agent, a solution, a knowledge base or a trigger can have a limit of its own, the row goes by the last **24 hours** instead of 7 days, and it is also red when that limit took effect in them; one that is full and refused nothing yet can stay hidden behind a higher value of another. The use now of agents, tools, knowledge bases, storage and monthly budgets is the count [Settings › Limits](/settings?tab=limits) shows, and run slots and request rates are counted when the page asks. [Tenant resource quotas](#tenant-resource-quotas) says which agents count. For the other limits it is the last report, shown with its time, which can be too high, because work that ends and what is deleted are mostly not reported. The page asks for new numbers every 30 seconds while its tab is shown, and again when you come back to it. What it then gets is up to about 20 seconds old. [How full a limit gets](#how-full-a-limit-gets) says what each number means.

You do not have to open the page to see this: **Limits** in the navigation carries a number on every page while limits are at 80 percent or more, red when at least one of them is red and amber otherwise. It counts refusals and high use of the last 24 hours and what may still be that full, such as seats, while the page looks back 7 days at most limits, so that one refusal does not mark the navigation for a week. For seats and the like both look back 7 days, and for a limit that an agent or another object can have for itself both look back 24 hours. A limit by day or month goes by its use now, in both. The number can therefore differ from the one at **Nearing a limit**. Away from the Limits page the use behind the number can be five minutes old, and a limit that somebody else changed can take half an hour to count. A question mark means that it could not be loaded.

For capacity all tenants share, the page only says when the platform is busy, and shows no number. Two allowances of a contract, **Indexing units per month** and **Test executions per month**, show their use to roles that may open [Usage & Costs](/usage). Other limits show no use, and the opened limit says why. Some limits have one value for the whole installation. Fixed protections and the installation's own hardware settings are the platform operator's and are not listed.

## Upload and storage quotas

Document uploads are validated against a waterfall of per-scope quotas. The three upload scopes — knowledge-base, conversation (ephemeral), and user library — each have their own counts and size caps, and all three draw against one shared tenant-wide storage pool. Every value here is a default that an administrator can override per tenant in the upload settings.

| Scope | Limit | Default | Configurable |
|-------|-------|---------|--------------|
| Tenant (shared) | Total storage across all scopes | 5,000 MiB | Yes (per tenant) |
| Tenant (shared) | Maximum file size ceiling | 25 MiB | Yes (per tenant) |
| KB upload | Files per contact | 20 | Yes (per KB) |
| KB upload | Total files per KB | 500 | Yes (per KB) |
| KB upload | Maximum file size | 25 MiB | Yes (per KB) |
| Conversation | Files per conversation; files past their retention do not count | 5 | Yes (per tenant) |
| Conversation | Maximum file size | 10 MiB | Yes (per tenant) |
| Conversation | Retention (TTL); a legal hold keeps the files longer | 24 hours | Yes (per tenant) |
| User library | Files per user | 50 | Yes (per tenant) |
| User library | Storage per user | 500 MiB | Yes (per tenant) |
| User library | Maximum file size | 25 MiB | Yes (per tenant) |

> [!IMPORTANT]
> A file's effective size cap is the **smaller** of the scope limit and the tenant-wide 25 MiB ceiling. Raising a scope's per-file limit above the tenant ceiling has no effect until the ceiling is also raised. Every upload also counts against the shared 5,000 MiB tenant storage pool, so per-scope storage limits and the tenant total both apply. Files kept by a legal hold count as well: once the total is full, uploads are refused, and email attachments and files sent to a webhook are skipped. The operator raises the total storage for the time of the hold.

How much of an attached file reaches the agent directly is set by the attached document context cap (Settings → Documents → Model Context, 8,000 tokens by default, shared by all files uploaded in the conversation, because earlier uploads come back with every message): files that fit are passed in full, a larger one as an excerpt, and the agent reads or searches the rest. Every file is indexed for search either way. Conversation uploads are ephemeral and expire after their 24-hour TTL. See [Uploads and images](/docs/channels/uploads-and-images) for how each scope behaves end to end and [Knowledge base ingestion](/docs/concepts/kb-ingestion) for what happens to a KB upload after it lands.

### Archive uploads

A `.zip` uploaded to a knowledge base is expanded into its files when the tenant turns archive uploads on in the upload settings (`upload_defaults.archive_uploads.enabled`); while they are off, a `.zip` is refused. Each file in the archive is then checked like a single upload: its type against the accepted file types, its size against the maximum file size. The archive types are fixed by the platform (`upload_defaults.archive_uploads.formats`, currently ZIP only).

The API publishes the switch as `kb_upload_archive_enabled` and its three caps whether or not archive uploads are on, so a cap can be set before they are turned on; each cap says `binds_when: kb_upload_archive_enabled`.

| Limit | Default | Configurable |
|-------|---------|--------------|
| Archive uploads | Off | Yes (per tenant) |
| Files per archive | 50 | Yes (per tenant) |
| Unpacked size of an archive | 100 MiB | Yes (per tenant) |
| Unpacked-to-packed size ratio | 100 | Yes (per tenant) |

### Accepted file types

The platform-wide upload allowlist (`UPLOAD_ALLOWED_EXTENSIONS`) is an environment default; individual scopes accept the intersection of this allowlist and their own configured extensions. The shipped allowlist is:

```text
.pdf,.docx,.dotx,.docm,.dotm,.pptx,.potx,.ppsx,.pptm,.potm,.ppsm,.xlsx,.xlsm,.csv,.html,.htm,.xhtml,.md,.adoc,.asciidoc,.asc,.jpg,.jpeg,.png,.tif,.tiff,.bmp,.webp,.txt,.json
```

Older Office and OpenDocument files (`.doc`, `.rtf`, `.odt`, `.xls`, `.ods`, `.ppt`, `.odp`) are accepted wherever their current format is (`.docx`, `.xlsx`, `.pptx`), provided the installation runs the sandboxed LibreOffice converter (`OFFICE_CONVERTER_URL`). They are converted to the current format first and then read like it, speaker notes, footnotes and cell formats included. An installation without the converter refuses them and asks for the file to be re-saved.

### Structured data uploads

Structured knowledge bases ingest a tabular file (CSV or SQLite) rather than documents, so they have a separate size cap: a structured upload may not exceed **100 MiB** (`STRUCTURED_KB_MAX_FILE_SIZE_MB`, a platform environment default). An oversize structured upload is rejected with HTTP 400 before processing. See [Structured knowledge bases](/docs/concepts/structured-kbs).

Runtime `structured_save` nodes accept at most **500 records** and **2 MiB of UTF-8 JSON** per run by default (`STRUCTURED_KB_WRITE_MAX_RECORDS` and `STRUCTURED_KB_WRITE_MAX_PAYLOAD_BYTES`). These synchronous limits keep the new snapshot immediately readable by downstream nodes; use the normal upload/indexing workflow for bulk data loads. A `replace_snapshot` write is one such batch, so a table replaced by the node holds at most 500 rows afterwards — there is no multi-batch replace.

## Tenant resource quotas

Each tenant has hard ceilings on how many core objects it may create. The default ships in code as a per-tenant value a platform operator can raise or lower under **Capacity** in Settings → Limits, where each one shows how much is in use. Each is either **No limit** or **Limit** with a number, and a limit of `0` allows none. On `PATCH /api/v1/tenants/{tenant_id}/limits` (`max_knowledge_bases`, `max_documents_per_kb`, `max_storage_bytes`, `max_agents`, `max_tools`) an explicit `null` is **No limit**, a field left out stays as it is, and the tenant's detail returns `null` for a limit it does not have. A new tenant starts with the defaults below. Under Processing-Step terms the plan sets them, and the page shows them read-only with the badge **Set by your plan**. Creating an object once the cap is reached is rejected with HTTP 400 and a message naming the current count and the limit.

Agents are counted as you edit them, wherever agents are created: when you add one, import a package, copy a solution, set up a Masterloop iteration solution, or copy an order profile or add a step to one. The same count is compared when a contract with a smaller number is signed. Of a solution with unpublished changes, the agents in its draft count: a new agent takes its place before you publish it, and one you delete in the draft frees its place at once, although the published solution still runs it until you publish. Of every other solution, its agents count, whether it is active, paused or not yet activated. Discarding a draft brings the published agents back into the count, which can then be above the limit; nothing is deleted, and creating agents is refused in all these places until there is room. For an order profile the refusal is HTTP 409 `tenant_capacity_exhausted`, and nothing of the save or copy is kept.

If a contract with a smaller number is already signed and starts later, that number counts from today for agents, tools, knowledge bases and storage, also while no contract is in force yet. The tenant can then not grow beyond what the coming contract allows. The page keeps showing the limit in force, measures the use against the smaller number, and says when that contract starts. In `GET /api/v1/tenants/current/quota-usage`, `limit` is the number in force, `applied_limit` the one that is checked today, and `applied_limit_contract_starts_at` the start of the contract behind it (`null` while the limit in force applies). Both are left out if a later contract cannot be read; `limit` then still names the number in force. A larger signed contract counts only from its start.

| Resource | Default | Configurable | Effect |
|----------|---------|--------------|--------|
| Agents per tenant | 20 | Yes (per tenant) | Creating an agent at or above the cap returns HTTP 400 |
| Tools per tenant | 50 | Yes (per tenant) | Webhook and MCP tools combined; creating one at the cap returns HTTP 400 |
| Knowledge bases per tenant | 10 | Yes (per tenant) | Active ordered collections count toward this quota; dedicated empty KB-order profile templates and emptied ordered collections do not. Creating an ordinary KB at the cap returns HTTP 400; creating or refilling an ordered collection at the cap returns HTTP `409 tenant_capacity_exhausted` |
| Documents per knowledge base | 2,000 | Yes (per tenant) | An upload that would push a single KB past the cap returns HTTP 400 naming the current count and the limit. A scrape or cloud drive sync adds pages and files up to the cap, keeps refreshing the ones already there, and says on the page or the drive source what was not added; a drive file that found no room is shown as **Waiting**, and a later sync adds it once there is room. A file added from a chat or the library and a document an agent or a workflow files are refused with the same reason. Attachments a trigger files by itself and pages restored after a deletion are still added |
| Database connections per tenant | 10 | Yes (per tenant, by the instance operator) | Only while the database connector is on. Creating one at the cap returns HTTP 409 `database_connection_limit_reached`; existing connections over a lowered cap keep working. See [Limits per tenant](/docs/concepts/database-connections#limits-per-tenant) |
| Database queries per tenant | 200 | Yes (per tenant, by the instance operator) | Only while the database connector is on; each query is one agent tool. Creating one at the cap, a package import's included, returns HTTP 409 `database_query_limit_reached`. A query's own limits (rows, characters, parameters, calls) are in the [Database Connector Reference](/docs/reference/database-connector-settings#query-settings) |
| Knowledge-base storage | 5 GiB | Yes (per tenant) | The combined byte size of every document across **all** of the tenant's knowledge bases; an ingestion that would exceed it returns HTTP 400 naming the MiB used and the MiB allowed |

> [!NOTE]
> These two knowledge-base quotas are **tenant-resource** ceilings checked when a document is ingested into a KB — they are distinct from the per-request widget, conversation, and structured-upload limits in [Upload and storage quotas](#upload-and-storage-quotas), which gate a single upload call. In particular the KB storage ceiling here (the tenant's `max_storage_bytes`, summed across every KB) is a different pool from the shared upload-storage total in that section; don't conflate the two.

## Experience limits

They apply once [Experience](/docs/concepts/experience) is on for the tenant and for an agent.

| Limit | Default | Set by | Effect |
|-------|---------|--------|--------|
| Corrected runs read per agent and day | 50 (1 to 1,000) | The tenant, under Settings → Experience | Each read costs one model call. Past the limit a run is counted and its lesson is not written. Runs that only needed a second attempt use at most a fifth of it |
| Runs behind an insight before it is shown | 1 (1 to 5) | The tenant, under Settings → Experience | With 2, a lesson reaches the waiting list only once a second run shows it |
| Released insights per agent and level | 40 | The instance operator (`EXPERIENCE_MAX_ACTIVE_PER_POOL`) | A level is one **Keep apart by** value, or all runs. A release into a full level is refused; retire an insight first |
| Insights a stage receives | 1,200 tokens | The instance operator (`EXPERIENCE_TOKEN_BUDGET`) | Insights from a correction come first; what does not fit is left out, and the trace says how many |
| Length of an insight | 300 characters for each of its two sentences | Fixed | A longer text is refused when a person rewords it |
| **Keep apart by** path, and the agent's focus | 200 and 500 characters | Fixed | The path must start with `$.run_state.` or `$.trigger_payload.` |

## Knowledge-base removal and sync safety

Removing pages from a knowledge base is bounded and reversible, and a reconciling sync will refuse a diff that looks like a broken fetch rather than a real change.

| Limit | Default | Configurable | Effect |
|-------|---------|--------------|--------|
| Removed-content retention | 30 days | Platform env (`MONGODB_DELETED_TTL_DAYS`) | How long a removed page's content stays restorable. Inside the window the page is re-indexed from stored content with no re-fetch; after it, the content is hard-deleted and only a fresh scrape recovers the page. `0` disables cleanup entirely |
| Sync stale-removal ratio | 0.5 | Platform env (`SYNC_MAX_STALE_RATIO`) | A discovery sync that would remove this fraction of the active URLs **or more** is aborted with nothing deleted, unless the caller passes `allow_mass_delete` |
| Ratio-guard minimum corpus | 10 URLs | Platform env (`SYNC_STALE_RATIO_MIN_CORPUS`) | Knowledge bases below this many active URLs skip the ratio check — removing "most" of five pages is normal — but are still blocked from losing every page |
| Mass-removal alert | 20 URLs | Not configurable | A sync that removes this many URLs or more raises an operator signal, whether or not it was deliberate |

An empty resolved ground truth always aborts and is never overridable. See [Recovering removed pages](/docs/concepts/kb-ingestion#recovering-removed-pages).

## Knowledge-base order limits

Knowledge-base orders and order-profile preparation enforce explicit ceilings,
thresholds, and timers at request validation, configuration, fetch, extraction,
reading, condensing, register lookup, and chat selection. Every number below
reflects the executing defaults on this build; an administrator can inspect the
exposed subset of active installation and tenant limits in the `limits` block
of `GET /api/v1/knowledge-bases/order-profiles/{slug}/document` or in Step 1
(**Fetch**) of **Settings › KB Order**, and inspect every profile-field bound
directly in `GET /api/v1/knowledge-bases/order-profiles/schema`.

### Order submission, configuration, fetch, and callback limits

| Limit | Default / bound | Kind / configurable | Effect when exceeded |
|---|---|---|---|
| Order request body size | 8 MiB (`8 * 1024 * 1024` bytes) | Fixed handler check | Checked via `Content-Length` after FastAPI parses the body (`413 payload_too_large`). Without a `Content-Length` header, an over-8 MiB body is not refused by that handler and instead skips storing the raw `request_body` snapshot |
| Manifest `items` / `removed` per request | 5,000 each | Fixed request bound (plus the effective document limit on resulting target size) | `items` or `removed` over 5,000 returns `400 malformed_request`. The subscription's document entitlement, or `max_documents_per_kb` for tenants without subscription terms, caps the resulting target manifest size (including after an increment), returning `409 tenant_capacity_exhausted` (it does not separately bound `removed`) |
| Reference KB declarations (`references`) | 20 KBs per order, 2,000 `document_ids` each | Fixed request bound | Schema validation refusal (`400 malformed_request`) |
| Order identifiers and source paths | `external_ref` & `case_reference`: 1–120 chars (`external_ref`: ASCII `A-Za-z0-9_-`); `document_id`: 1–120; `version` & `ordnungsnummer`: 1–40; `retrieval.base_url` & item `path`: 1–2,048; `retrieval.versioned_source` & `callback.target`: 1–120 | Fixed request bounds | Refused on request validation (`400 malformed_request`) |
| Order-settings destinations and secrets | Destination names (`retrieval_sources`, `callback_targets`): 1–120 chars; destination URLs: `https://`, max 2,048 chars; callback secret value: 1–16,384 chars | Fixed config bounds | `PATCH /order-settings` returns `422 order_settings_invalid` with a reason code for invalid values. Legacy tenant settings writes use their own error envelope |
| Profile document schema bounds | Profile `slug`: 1–120; `name`: 1–255; named reader groups (`use.access.groups`): 1–100 unique non-reserved names (1–255 chars each); all per-step ranges published in `GET /order-profiles/schema` | Fixed schema bounds | Refused with `422` (`profile_invalid` + `reason_code`) |
| Open-order queued items per tenant | 50,000 (`0` = off) | Admission threshold (`KB_ORDER_QUEUE_CEILING_ITEMS`) | Sums manifest item counts of already-open (`accepted`/`in_progress`) orders *before* admitting the next order (so an accepted order can push the running sum past 50,000). At or above the threshold, full and increment requests return `503 not_accepting` with `Retry-After` (default 300 s, `KB_ORDER_NOT_ACCEPTING_RETRY_SECONDS`) |
| Order rate limit (`POST …/order` and `POST …/items`) | Tenant admin write limit (120 rpm default) | Tenant override (`rate_limits.kb_orders`, lowers only) | Order limiter returns `429 rate_limited` with `Retry-After: 60` (nothing accepted); the ordinary tenant auth rate limiter can refuse earlier with `RATE_LIMIT_EXCEEDED` |
| No-progress order timer | 24 hours | Timer (`KB_ORDER_NO_PROGRESS_HOURS`) | The sweep first tries to settle what is already complete and fails only an otherwise unfinishable open target past the threshold |
| Declared pages per document (pre-fetch) | 500 pages (`0` = off) | Platform env (`KB_ORDER_MAX_ITEM_PAGES`) | Applies to source fetch only (not `POST …/items`) and checks only the manifest's declared `pages` integer (not actual PDF page count). Over-cap items are recorded in `failed_items` as permanent `too_large` |
| Per-document file size | Smaller of profile `fetch.max_file_mb` (1–100 MiB), tenant upload limit (default 25 MiB), and hard 100 MiB cap (`1024 * 1024` bytes per MiB) | Profile / tenant / fixed 100 MiB ceiling | Streamed download aborts as permanent `too_large` (or `413 payload_too_large` on direct handover `POST …/items`) |
| Source fetch timeout and retries | 120 s HTTP client timeout; 6 attempts, local exponential backoff 30 s to 15 min (or longer if source sends `Retry-After`) | Fixed timer & retry budget | After 6 failed attempts on transient `429`/`5xx`, item becomes permanent `unreachable` (`404` is immediately permanent). The 120 s value is an HTTP client timeout, not a hard total transfer deadline; an expired retrieval credential and platform errors use up none of the 6 attempts, also when the source fails afterwards. The `attempts` of a fetch counts them as well, so it can be higher than 6. An order whose source has no address yet does use them up. A file that arrives but cannot be converted is fetched at most 6 more times within one order, counted separately from the 6 attempts. A Platform Owner finds both numbers on the Limits page as **Attempts to fetch a file of an order** and **Repeats of a file that cannot be converted** |
| Findings check | 2 s allowed per check; one request can need several | Fixed timer | Reading or judging findings, the preparation report, and the profile list and collections return `503` with "Findings could not be checked. Completeness is uncertain."; try again. An assistant can continue; its tool result carries the same sentence. A Platform Owner finds the number on the Limits page as **Time to check the findings of a collection** |
| Fetch record retention | 90 days (`0` = forever) | Timer (`KB_ORDER_FETCH_RECORD_RETENTION_DAYS`) | Successful fetch records older than the window are pruned during convergence; failed items are never pruned while still reported |
| Callback delivery timeout and retries | 10 s HTTP client timeout; first attempt due immediately + **8 retry intervals** starting at **2 min** (2 min, 10 min, 30 min, 1 h, 2 h, 4 h, 8 h, 8 h — **9 total attempts** over **23 h 42 min** of scheduled waits) | Fixed timer & retry schedule | Abandoned after the last attempt (`outcome="abandoned"`); missing target or signing secret is recorded as `outcome="unroutable"` with no retries. Polling remains authoritative |
| Order list / preparation page size | Orders: default 50, max 200; Preparation: default 100, max 500 | Query parameter `limit` | Bounded page with `next_cursor` |
| Profile `Idempotency-Key` | 1–200 printable ASCII chars; kept 24 hours (15 min pending lease) | Fixed bound & timers | Invalid key returns `400 idempotency_key_invalid`; different body returns `409 idempotency_conflict`; concurrent run returns `409 idempotency_request_in_progress` |

### Preparation, reading, condensing, and register limits

Each background preparation call for an ordered collection has a **60-minute (3,600-second) total deadline**. It covers metadata extraction, document reading and quote retries, document condensing, group and collection summary levels, person matching, and batches that embed reading search pointers. Model retries and streams that keep sending data count toward the same deadline. Providers and embedding clients can return an error sooner. Interactive chat keeps its existing timeout settings.

Summary level and person matching workers stop admitting new units at the end of their time slice. Admitted units can finish, and later slices resume from saved progress. When a timeout leaves a section unread or a list continuation unfinished, its finding names the timeout.

| Limit | Default / bound | Kind / configurable | Effect when exceeded |
|---|---|---|---|
| Metadata schema size | At most 50 document types, 200 columns per type, 500 `distinct_values` (500 chars each), 16 KiB per JSON column `items`/`schema` | Fixed schema bounds | Schema save refused (`422`) |
| JSON metadata per document (Step 5) | 1 MiB (configurable 1 KiB–4 MiB) | Platform env (`METADATA_JSON_MAX_BYTES`) | Leading entries that fit are kept; cut lists are recorded in metadata `extra` and reported in `list_documents` coverage |
| Metadata extraction sections and call timeout (Step 5) | Up to 256 sections (1–1,024), up to 2 half-splits (`SPLIT_DEPTH = 2`), 3 attempts per section. Each attempt has the 3,600 s preparation deadline. Ordinary metadata extraction defaults to 120 s per attempt | Fixed deadline for orders. Platform env for section cap, ordinary extraction timeout, and parallelism | Hitting the section cap enlarges sections and samples only oversized sections (partial coverage). Admission closes at 45 minutes and each admitted call can finish within its deadline. Shared metadata worker watchdogs are 106 minutes (soft) and 111 minutes (hard). A list still full after half-splitting is marked cut in metadata `extra` |
| Reading section size and context (Step 6) | ~16,000 chars per section (unsampled traversal of available stored text), 6,000 chars of preceding context | Fixed | A document indexed without its stored text is reported as not read; sections can fail or stay unread, and a list can be incomplete even in a read section |
| Reading retries, half-splitting, and continuation (Step 6) | 3 attempts per section/part; up to 2 half-splits; up to 8 continuation calls (`MORE_CALLS = 8`) per full list in a smallest split part (failures retried separately) | Fixed (`max_entries_per_call`: 1–1,000 per list; preset catch-all default: 10; catch-all `statement` 200-char limit is a model instruction, not a schema `maxLength`) | A section that still fails or hits the continuation cap records a visible gap and marks the reading `incomplete`; if no section produces usable output, the reading ends `failed` |
| Reading token threshold and parallelism (Step 6) | `reading.max_tokens`: 1 to 1,000,000,000 (unset = no profile threshold; tenant ingestion budget still applies); `reading.parallelism`: 1–64 (unset = tenant extraction parallelism) | Per profile threshold / default | Checked *before* each call against spend recorded so far (so in-flight calls and the crossing call can overshoot); once reached, further sections stop with a budget gap and the reading ends `incomplete` (or `failed` if nothing usable completed) |
| Proposed quote length (Step 7) | 300 characters on the proposed quote before lookup | Fixed | Cut at a word boundary (or hard-cut if no space) before lookup; the matched source span may differ in length. Missed nonblank quotes from the ordinary section result get one retry per section when budget permits (blank quotes and entries from a coarser split are not retried); still-missed entries stay marked unverified without quote text |
| Condensing grouping and stages (Step 8) | Target 12 sections / ~120,000 chars per call, at most 5 stages | Fixed | An oversized part still enters a group, and the final call can exceed 120,000 chars after the 5-stage or no-shrink stop. Sentences flagged by the cross-read heuristic get one repair attempt (which can fail) and are dropped if still flagged, which can leave a form empty |
| Group and collection summary staging (Step 8, levels on) | Targets of 20 input parts or 120,000 estimated characters per batch, at most 5 stages | Fixed | A large group for one field value is processed in stages within that group. A single oversized part can enter a batch. The final call can still exceed the target after a stage limit or no shrink. Failures or missing input can leave reported coverage gaps. |
| Group and collection summary forms (Step 8, levels on) | Single sentence up to 600 characters. Paragraph up to 8 sentences and 3,200 characters. Structured form up to 16 nonempty headings, 8 sentences per heading and 12,000 characters for headings and sentence text | Fixed | Each oversized form gets a rewrite attempt. Forms still over the bounds are dropped, and the result can be partial. These bounds apply to group and collection output, independently of the configured outline length. |
| Summary level response pages | Up to 20 items per freshness or gap list and up to 25 document IDs within a gap page | Fixed ceilings, reduced with smaller response budgets | Follow the tool's continuation. Bigger summary forms or individual section text can be omitted to fit the budget. |
| Register rebuild delay and busy interval (Step 9) | 60 s normal queue delay (`BUILD_DELAY_SECONDS`); 900 s (15 min) busy interval (`AKT_REGISTER_BUSY_INTERVAL_SECONDS`) | Fixed delay / platform env interval | While readings are `in_progress` or `not_started`, throttles rebuilds to the busy interval so cursors stay usable; once reading settles, rebuilds bypass the busy interval and queue with the normal 60 s countdown |
| Person matching calls and retries (Step 9) | `merging.max_calls`: default 100 (1–10,000) **per run**; at most 3 failed attempts per pair | Per profile / fixed retries | Unprocessed pairs remain `undecided` and later runs can continue deciding them; pairs failing 3 times are marked `failed` (never joined) |
| Register lookup pages, quotes, and named gaps (`lookup_index` / `collection_overview`) | `limit`: max 500 (default 500 compact, 100 quoted); `quotes`: 0–5 per row (default 0 listing, 2 with `match`/`row`); `collection_overview`, `reading_state`, and `register_state` each name up to 200 incomplete documents | Tool parameters / fixed caps | Page ends at `limit` or size budget and returns `next_cursor`; oversized rows truncate places with `places_left_out` and `read_on` (truncation does not bound every first result) |
| Register output per chat turn | Half the model's working window (estimated at 2.5 bytes/token) | Fixed pre-call threshold | Checked *before* the next register call, so a preceding result can exceed half the window. Once reached, further calls in that turn return a one-line cap notice; the tool cannot force the model to disclose unread rows |
| Ordered collections per chat turn (`external_refs`) | At most 5 collections (same profile; 1 when tenant sign-in gate is on) | Fixed | Refused with `422 too_many_akte` (or `403 chat_corpus_binding_required` under the sign-in gate) |

## Monthly token budgets

Settings → Limits groups the monthly limits by who sets them. Each one is either **No limit** or **Limit** with a number, and shows this month's usage next to it. **No limit** is stored as `0`, which the API reads and writes as before. Usage is summed from the tenant's metered records for the current month (UTC for tokens), so each limit resets automatically at the start of the next month — there is no stored counter to clear.

| Section | Limit | Counts | Who sets it |
|---------|-------|--------|-------------|
| **Your spending limits** | Monthly AI tokens (`settings.monthly_inference_token_cap`) | Every inference token: chat, workflow runs, Masterloops and voice, on any model key, the workspace's own keys included | A Tenant Owner (`settings.manage`); default **No limit** |
| **Your spending limits** | Monthly Processing Steps | Net Processing Steps, as Usage & Costs shows them; see [below](#your-monthly-processing-step-cap) | A Tenant Owner (`settings.manage`); default **No limit** |
| **Platform allocation** | AI tokens on platform models (`monthly_inference_token_budget`) | Only tokens the platform pays for. Tokens on the workspace's own model keys never count | A platform operator; a Tenant Owner (`limits.inference_budget.manage`) up to what the operator gave |
| **Platform allocation** | Ingestion tokens (`monthly_ingestion_token_budget`) | Only knowledge-base ingestion tokens the platform pays for (context prefixes, page extraction, image descriptions, metadata, and the reading, matching and condensing of [knowledge base orders](/docs/concepts/kb-orders)) | A platform operator (`limits.manage`) |

The platform allocation exists where the platform pays for model calls. On the hosted platform a new tenant gets 100,000,000 tokens of each. On an instance a customer runs itself, the platform pays for nothing, so a new tenant gets none and the section is not shown; an instance operator chooses the allocation for new tenants with `NEW_TENANT_MONTHLY_ALLOCATION`. Changing it leaves existing tenants as they are. Under Processing-Step terms the token allocation does not apply and is not shown.

These limits are enforced independently of the [Billing runtime mode](/docs/administration/billing-modes) and the emergency mutation ceiling. They remain the primary spend guardrail while runtime is `disabled` or `preview`, and when `BILLING_V03_ENABLED=false` pauses live financial writes.

| Budget | What it gates |
|--------|---------------|
| Monthly AI tokens (your limit or the platform allocation) | Chat, workflow runs, Masterloop iterations **and voice**. When the month's usage reaches either limit, each measured against what it counts, a new run is refused before the agent starts, and a Masterloop pauses before its next iteration. Text chat answers with a friendly "budget reached" message in the conversation; voice refuses the session with HTTP 429 and `code: INFERENCE_BUDGET_EXCEEDED`, before any provider session is negotiated; a triggered run (webhook, schedule, channel message, email) is skipped, see below |
| Ingestion tokens (the platform allocation) | Knowledge-base ingestion. When reached, an upload or scrape submission is refused with HTTP 429; a scheduled website sync stops and marks its job failed rather than spending past the budget. A scheduled cloud drive sync reads no file, still removes files deleted from the drive, and shows on the source how many files are waiting; the first sync after the budget resets or is raised reads them. Reading, matching and condensing the documents of [knowledge base orders](/docs/concepts/kb-orders) stop as well: sections stay unread and summaries stay missing, shown as gaps. Matching tries again by itself, about every 15 minutes. Reading and condensing do not start again when the budget resets or is raised; a later order for the collection reads the unread sections, or an administrator confirms **Prepare again** |

> [!NOTE]
> Voice counts against the same limits as text, and has done since 2026-08-13. Before that the check lived only in the text-chat handler, so a workspace that had been stopped in the widget could keep talking on the phone — on the channel that costs several times more per minute.

### When the inference budget runs low or out

- **At 80 %** Home shows a notice with the tokens left and the reset date, and the workspace's owners get a notification in the Inbox and by email (where System Email is configured), once per month and budget.
- **When it is used up** a red banner stays across the whole Admin for everyone who can see usage or limits: what stopped, since when, the reset date and a button to **Settings → Limits**. It tells a Tenant Owner to raise the budget there and everyone else to ask the workspace owner. The platform allocation can be raised there only up to what the platform operator gave; beyond that, ask the operator. It goes away when the budget resets or is raised; raising it above this month's usage also resolves the incident below. The owners also get the "Automations paused" incident in the Inbox and by email, whether or not the workspace has set up escalation contacts.
- **In the Masterloop editor** a note appears when the node's input and output token budgets together exceed what is left this month, for example "This loop may use up to 15.1 M tokens; 3.2 M are left this month."

### Triggered and channel runs over the budget

A webhook, a schedule, a messenger message or an inbound email that arrives after the month's budget is spent does not start its agent. The run ends with the status **Skipped: budget** and the reason in the run list, and it sends nothing: a customer who wrote on WhatsApp or by email gets no automatic reply, and a webhook callback or channel reply is not dispatched. The workspace gets **one** incident per month, "Automations paused: monthly inference allowance used", routed like any other incident and sent to the workspace's owners; later skips in the same month add to its occurrence count instead of raising new ones. Runs start again when the budget resets at the start of the next UTC month or is raised. Workbench test runs are not skipped.

A run that already started is not skipped either. When it continues past the budget, for example a workflow resuming toward its Approval node after its Masterloop finished, it waits with the reason and the reset date and is checked again every few minutes, so it continues within about five minutes of a raise. A Masterloop itself pauses before its next iteration, and **Resume loop** is refused until the budget is raised or resets; see [Masterloop](/docs/reference/nodes-and-edges#masterloop).

### Who raises the platform allocation

A **Tenant Owner** may change **AI tokens on platform models** under **Platform allocation** in Settings → Limits (`limits.inference_budget.manage`): lower it, and raise it again up to what the platform operator gave. More than that, or **No limit**, is refused with `403`; only the operator gives it. Where the operator set no limit, the owner may choose any number. An operator sets the number in Platform mode or in a dashboard session; an operator's personal access token used inside a workspace acts as a role of that workspace, so a number it lowers counts as the owner's choice. The ingestion allocation and the capacity limits need `limits.manage`, which only platform operators hold. The change is recorded in the audit log as `tenant.limits_updated`, keeps the same bounds for the operator (a whole number from 0, where 0 is **No limit**), and raising it above this month's usage resolves the "Automations paused" incident. Builders, Operators, Analysts and Members see it read-only and are told to ask the workspace owner.

### Your own monthly AI token limit

**Monthly AI tokens** under **Your spending limits** is the workspace's own limit on its inference spend (chat, workflow runs and Masterloops), which a Tenant Owner (`settings.manage`) sets. It counts every token, those on the workspace's own model keys included, while the platform allocation counts only the platform-paid ones. Each is measured against what it counts, and whichever is reached first stops new runs. So when runs stop, a Tenant Owner raises the one the banner and the page name. Choose **No limit** for none.

### Your monthly Processing Step cap

**Monthly Processing Steps** under **Your spending limits** in Settings → Limits lets a Tenant Owner (`settings.manage`) stop new work automatically before usage goes further, for example a cap of 39,950 PS under an included allowance of 40,000 PS. It counts the same net Processing Steps as Usage & Costs: the same billing month in the plan's billing time zone (UTC without a plan), credits subtracted. Choose **No limit** for none (stored as 0); the change is recorded in the audit log as `tenant.updated`. The API publishes the cap and this month's use in `limits.tenant_quotas.values` and changes it with `PATCH /api/v1/tenants/current/processing-step-cap` (see [Change a limit](#change-a-limit)).

- **New tasks stop at the cap.** Once this month's recorded Processing Steps are at or above the cap, a new chat turn, a triggered run (webhook, schedule, messenger message, email, manual run), a voice session or a phone call is refused before any agent starts. Chat answers with a short fixed message and the code `PROCESSING_STEP_CAP_REACHED`, which the API's error catalog (`GET /api/v1/meta/error-catalog`) explains; a refused automation ends as **Skipped: budget** with the reason in the run list and sends nothing. A run that was queued below the cap but has not started yet is checked again right before it starts.
- **Started tasks finish.** A task that already started runs to its end, including its child runs, branches, waits, approvals, resumptions and Masterloop iterations, also after a worker restart. Its Processing Steps are still recorded, so the month can end above both the cap and the included allowance. The cap is a threshold for starting work, not a reservation.
- **Who hears of it.** The workspace's owners get one notification per billing month and cap in the Inbox and by email. Settings → Limits and the Overview of Usage & Costs show the included allowance, the cap, the usage, what is left and when the month resets.
- **When work starts again.** New tasks are admitted again as soon as the cap is raised above the usage, a credit brings the usage below it, or the next billing month begins. The Admin, the cap and Usage & Costs stay available while new work is refused.

## Chunking limits

When a document is ingested it is split into searchable chunks. These bounds shape chunk size and overlap; they are platform environment defaults. A knowledge base stores the target size and the overlap when it is created, so a changed default reaches new knowledge bases. An existing one keeps its own value unless it stores none, as after some package imports; change it in its settings and reprocess its documents. See [Knowledge base ingestion](/docs/concepts/kb-ingestion) for the full chunking model.

| Parameter | Default | Configurable | Effect |
|-----------|---------|--------------|--------|
| `CHUNKING_TARGET_TOKENS` | 512 | Env | Target chunk size |
| `CHUNKING_OVERLAP_TOKENS` | 64 | Env | Overlap between adjacent chunks |
| `CHUNKING_MIN_TOKENS` | 50 | Env | Chunks below this are merged with neighbors |
| `CHUNKING_MAX_TOKENS` | 1024 | Env | Chunks above this are force-split |
| `DEDUP_SIMILARITY_THRESHOLD` | 0.8 | Env | Similarity from which near-duplicate chunks are dropped. From 0 to 1.0; at 1.0 only identical chunks are dropped (spacing does not count, letter case and punctuation do). Any number outside 0 to 1 counts as the default 0.8, with a warning in the log. |

## Message and history limits

These bound a single chat turn and how much prior conversation is replayed into a run. They are platform environment defaults.

| Limit | Default | Configurable | Effect |
|-------|---------|--------------|--------|
| `CHAT_MESSAGE_MAX_LENGTH` | 32,000 characters | Env | Maximum length of a single user message. Note the unit: this one bounds **characters**, while the context budget works in tokens — roughly 8,000–11,000 of them for a maximum-length message, depending on the language |
| `HISTORY_TOKEN_BUDGET` | 8,000 tokens | Env, tenant, **agent** | Token budget for conversation history loaded into a run. The agent's own value wins, then the tenant's, then this default. Set it per agent in **Node Workbench → Model → Context**; `0` there means no history at all |
| `HISTORY_MAX_MESSAGES` | 50 messages | Env, tenant | How many prior messages are *fetched*. A second, coarser bound than the token budget: what is never fetched cannot enter the context however much budget is left. `0` fetches none; the agent then only gets the conversation's summary. One exception with a number above 0: after the limit was lowered, messages the conversation summary does not cover yet are still fetched, up to the installation's value, until the summary has caught up |

### Model-facing source caps

These values are ceilings on separate sources, not reserved shares that add up to the model window.

| Source | Resolution | Zero / empty behavior | Admin path |
|-------|------------|-----------------------|------------|
| History | Agent → tenant → deployment default | `0` disables; empty inherits | Node Workbench → Model → Context; tenant Execution Settings |
| Fact memory | Agent → tenant → deployment default | Agent empty inherits; explicit **Unbounded** overrides a tenant cap; tenant `0` is unbounded | Node Workbench → Model → Context |
| Episode memory | Agent → tenant → deployment default | Same as fact memory | Node Workbench → Model → Context |
| Attached documents | Tenant → built-in 8,000 | Empty inherits the built-in value; zero is rejected | Settings → Documents → Model Context |
| Retrieval | Per knowledge base | Empty is Auto; zero is normalized to Auto and is not stored | Knowledge base retrieval settings |

The agent Context view shows both the local choice and the effective mode, value, provenance, and persisted path. This distinction matters when a local control says **Inherit** but the inherited tenant value disables or unbounds a source.

## Image attachment limits

A chat message may carry image attachments inline as base64 data URLs. These bounds are enforced on the chat request itself.

| Limit | Value | Effect |
|-------|-------|--------|
| Images per message | 3 | Maximum image attachments on one chat turn |
| Size per image | ~5 MB | Maximum base64 data-URL length per image |
| Formats | PNG, JPEG, GIF, WebP | Accepted image MIME types |
| Detail | `auto` (default), `low`, `high` | Vision detail hint per image |
| File references per message | 50 | Maximum uploaded-file IDs referenced in one turn |

See [Uploads and images](/docs/channels/uploads-and-images) for how images and file references travel through a chat turn.

## Email size limits

Outbound and inbound email carry their own size gates, enforced by the [email channel](/docs/channels/email) guardrails. Outbound limits refuse a send before any provider is called; the inbound limit is checked as a message is parsed.

| Limit | Default | Configurable | Effect |
|-------|---------|--------------|--------|
| Outbound body size | 10 MiB | No | Combined `body_text` + `body_html`; over-limit send rejected (`body_too_large`) |
| Outbound attachment total | 25 MiB per message | Yes (per mailbox) | The combined size of all attachments may not exceed the mailbox limit; over-limit message rejected (`attachment_too_large`) |
| Inbound message size | 50 MiB | Env (`EMAIL_INBOUND_MAX_MB`) | The full raw message as it arrives, including all attachments, which grow by about a third when an email is sent; an oversize inbound message is skipped before parsing. With the defaults the decoded payload below stops large attachments first |
| Inbound MIME nodes | 100 | Env (`EMAIL_INBOUND_MAX_PARTS`) | Deeply nested or high-part-count messages are rejected before any object is written |
| Inbound decoded MIME payload | 25 MiB combined | Env (`EMAIL_INBOUND_MAX_DECODED_MB`) | The combined decoded bodies and attachments, so what the files really hold. A message above it is refused before any object is written, also when it is within the inbound message size: with the defaults, attachments of more than 25 MiB together, which arrive as a message of about 34 MiB |
| Inbound body field | 32,000 characters | Env (`EMAIL_INBOUND_BODY_MAX_CHARS`) | Text, full text, and HTML are capped independently; original lengths are recorded in truncation metadata |

The outbound daily send cap (which counts recipients per UTC day) and the other send guardrails are described in [Email → Sending email from agents](/docs/channels/email#sending-email-from-agents).

## Rate limits

App-level rate limiting is per tenant and deliberately generous — it exists to catch abuse and runaway integrations, not normal end-user traffic. Each endpoint group has its own per-minute budget, and a tenant override may **lower** any of them; it cannot raise one above the platform default, since the roles that can write tenant settings are among the ones these limits bound.

| Group | Default (requests/min, per tenant) | Applies to |
|-------|-------------------------------------|------------|
| `chat` | 200 | Chat endpoints |
| `read` | 600 | Read endpoints |
| `admin` | 120 | Admin write endpoints |
| `webhook` | 120 | Public trigger-webhook endpoints |
| `widget` | 120 | Public widget write endpoints |

A workspace lowers a group, or clears its own value with `null`, through `PATCH /api/v1/tenants/current/rate-limits`; a value above the platform default is refused there, naming the setting an operator changes instead. See [Change a limit](#change-a-limit).

### Per-visitor chat limit

The tenant budget alone would let a single visitor of an embedded widget consume the whole workspace's chat allowance — and, one request at a time, its monthly inference budget. A second, narrower bucket therefore caps each visitor at **60 requests/min** (`RATE_LIMIT_CHAT_VISITOR_RPM`, `0` disables it) inside the tenant limit. Both apply: a visitor is refused at whichever ceiling it reaches first.

The bucket is keyed on the client address, because a session id or a signed-in identity is chosen by the caller and rotates for free. It applies to browser traffic only — a request with no `Origin` header is a server-to-server integration calling on behalf of many users, so it keeps the tenant bucket alone. A tenant override may lower the per-visitor allowance (`rate_limits.chat_per_visitor`) but never raise it, and it is never larger than the tenant's own chat limit.

### Messaging channel limits

A messaging channel's webhook is public: one phone number, chat account or GitHub commenter could otherwise start any number of agent runs billed to the workspace. Each message that would start a run is therefore charged to two buckets of its connection:

| Limit | Default (messages/min) | Setting | Tenant override |
|-------|------------------------|---------|-----------------|
| One sender on one connection | 20 | `RATE_LIMIT_CHANNEL_SENDER_RPM` | `rate_limits.channel_per_sender` |
| One connection, all senders together | 300 | `RATE_LIMIT_CHANNEL_BINDING_RPM` | `rate_limits.channel_per_binding` |

A message over either limit is not answered. The provider is still acknowledged, so it does not deliver the message again, and the connection's *Messages … were not answered* incident counts it, without its text or sender. A provider's redelivery of a message that already started a run costs nothing. As with the other groups, a workspace may only lower these limits; `0` on the platform setting switches a bucket off.

Rate limiting is governed by a master switch (`RATE_LIMIT_ENABLED`, default on). When a tenant exceeds a group's budget, further requests in that group are throttled until the window rolls over; the chat endpoint surfaces this as an in-stream, user-friendly message rather than a hard error.

### Response headers

Rate-limited API responses report the current budget so a client can self-throttle before it is rejected. On a successful call you get the remaining allowance; on a throttled `429` you also get `Retry-After`.

| Header | On | Meaning |
|--------|-----|---------|
| `X-RateLimit-Limit` | Rate-limited responses | The group's per-minute budget for this tenant |
| `X-RateLimit-Remaining` | Rate-limited responses | Requests left in the current 60-second window |
| `X-RateLimit-Reset` | Rate-limited responses | Unix timestamp (seconds) when the window rolls over |
| `Retry-After` | `429` responses | Seconds to wait before retrying |

Read `X-RateLimit-Remaining` to back off proactively, and honor `Retry-After` when you are throttled — retry with exponential backoff rather than hammering the window. The `chat` group is the one exception: rather than a header-bearing `429`, the chat endpoint surfaces a throttle as the in-stream, user-friendly message described above, so a custom client should treat that message like a `429` and back off the same way.

### Login and credential limits

Authentication endpoints are exempt from the per-tenant API rate limits above and instead carry dedicated brute-force limiters. They share the `RATE_LIMIT_ENABLED` master switch but have their own per-attempt budgets.

| Limiter | Limit | Scope | On exceed |
|---------|-------|-------|-----------|
| Admin login | 10 attempts / 5 min | Per IP, and per email from one IP | HTTP 429 with `Retry-After: 300`. A successful login clears the buckets |
| Admin login per account | 10 attempts / 5 min | Per email, from any IP | Never refused, so failures sent from elsewhere cannot lock the owner out. Past it, every attempt is answered "We sent you an email to finish signing in", with no session and the same answer for a right or a wrong password; only a right password mails a single-use sign-in link, which still asks for the second factor. The MFA step is bounded by its own failure streak |
| Magic link and password reset requests | 20 / hour per IP, 5 / hour per account | Platform-wide | HTTP 429. The account is the address as typed, so `name+tag@` that matches no account mails nothing and spends nothing of `name@`'s requests. A request refused for its account does not count against the IP |
| End-user OTP request | 5 / hour per email, 20 / hour per IP | Per tenant (configurable) | Per IP: HTTP 429. Per email: never refused. While a code the address can use is still out, no new one is sent and the widget asks for the newest code in the inbox; when none is, a new one goes out. Plus-addressing shares the email bucket. A Chat User invitation counts per invitation, not per address, and answers HTTP 429. Its code is its own: a widget request or wrong guesses at the address neither replace nor burn it, and a widget code does not accept the invitation |
| End-user OTP verification | 5 wrong codes | Per issued six-digit code | The code is burned and a new one must be requested. A long code is never burned |
| End-user OTP wrong codes per IP | 30 wrong codes / 10 min | Per tenant and IP | HTTP 429; correct codes are not counted, so sign-ins behind one network address never are |
| End-user OTP wrong codes per address | 20 / 24 hours | Per tenant and address (platform default, not configurable, independent of the per-email request limit) | Codes are still sent, as long codes: ten characters (about 50 bits) that a wrong guess does not burn, the newest three valid together. The next code tells the address, once a day, that codes are being guessed. The captcha still applies where one is configured |
| Responder verification, dashboard and Chat User invitations | 1 / minute and 5 / hour per address | Per tenant, or the central platform | The responder or invitation is saved and its email is held back ("suppressed", with a detail that says so); resend later. **Resend verification** answers HTTP 429 |
| Any of the three above, across workspaces | 20 / hour per address | Platform-wide | The email is held back, also on **Resend verification**, which then keeps the previous link valid. Never HTTP 429: a workspace is not refused because of other workspaces' mail |
| System Email test | 20 / hour per recipient | Platform | HTTP 429 |

Only an admitted attempt counts: a refused one does not extend the window, so retrying does not keep anyone out longer. Mail cooldowns and the end-user OTP buckets treat `name+tag@` as the mailbox `name@`; login, magic link and password reset treat it as its own account.

The admin login, magic link, reset, cooldown and per-IP OTP verification limiters fail open: if the Valkey backing store is unreachable they allow the request rather than locking everyone out. The OTP request and code limiters fail closed: without Valkey no code is sent or checked.

### Concurrency limits

Separate from per-minute rate limits, the platform caps how many agent runs execute at once (the run caps), how many requests reach a self-hosted model server (the endpoint limit), and how many branches one run executes at once (branch concurrency). A platform operator sets the three caps under **Platform › Operations › Rate limits › Run caps**; every process applies a change within a minute, without a restart. A value set there wins over the environment variable, which stays the installation's baseline: clearing a field returns to it. A tenant can get its own per-tenant cap in its **Limits** section (**Concurrent Agent Runs**); the global cap still binds on top. A run started by a trigger or a channel waits in line for a free slot rather than failing. All replicas and worker queues share Valkey reservations. For a single-tenant installation, the lower tenant/global ceiling is the capacity. Valkey admission failures block new runs; lost renewal cancels active runs. A crashed worker releases capacity through lease expiry (30 seconds). Already sent provider requests cannot be retracted by cancellation.

| Limit | Default | Effect |
|-------|---------|--------|
| `MAX_CONCURRENT_AGENT_RUNS_PER_TENANT` | 20 | Simultaneous agent runs per tenant across API and worker processes |
| `MAX_CONCURRENT_AGENT_RUNS_GLOBAL` | 200 | Simultaneous agent runs across all API and worker processes |
| `AGENT_RUN_SEMAPHORE_TIMEOUT` | 30.0 seconds | How long a chat request waits for a free run slot before giving up; a triggered or channel run waits in line instead |
| Max Concurrent Requests (per model) | none | Requests in flight to one self-hosted model server, shared by chat, triggers and ingestion; set on the model in [Model roles](/docs/administration/model-registry#limiting-concurrent-requests-to-an-endpoint) |
| `MODEL_ENDPOINT_SLOT_WAIT_SECONDS` | 120 seconds | How long a request waits for a free endpoint slot before it fails with `model_endpoint_busy` |
| `ORCHESTRATION_MAX_BRANCH_CONCURRENCY` | 8 | Branches of one fan-out, or items of one Map loop, running at once; a node's **Max concurrency** can lower it, not raise it |
| `ORCHESTRATION_PROCESS_MAX_BRANCH_INFLIGHT` | 32 | Branch slots shared by all runs in one worker or API process |
| `AGENT_MAX_TURNS` | 25 | Maximum model/tool round-trips per agent run; a tenant may set its own under [Runtime defaults](/docs/administration/settings#runtime-defaults) |
| `ORCHESTRATION_MAX_STAGES` | 500 | Hard ceiling on pipeline stages per run (cycle backstop) |

How these limits fit together, and how to plan them for a model server of your own: [Capacity and Concurrency](/docs/concepts/capacity-and-concurrency) and [Plan Capacity for a Self-Hosted Model](/docs/tutorials/plan-model-capacity).

### Limits of the servers

The servers the platform runs on have limits of their own, which no tenant setting changes: open files, memory maps and connections. When one is reached, that server refuses work for every tenant. A Platform Owner or Platform Admin sees how full the most important ones are in Platform mode under **Operate › Limits**, in [Hardware and operations](/docs/administration/operations#hardware-and-operations).

| Limit | What the platform needs |
|---|---|
| Open files of a server (Qdrant, the databases, nginx, the API, the workers, the model gateway) | 65,536 |
| Memory maps, `vm.max_map_count` of the server Qdrant runs on | At least 262,144; 1,048,576 with many tenants |

### Tool binding rate limits

A tool binding's optional requests-per-minute value applies across all agents, users, runs and replicas using that tenant binding. Function tools, subagent copies, MCP server tools and deterministic Tool Call / MCP Tool Call nodes share the same rolling 60-second Valkey budget. MCP tools on one bound server share its budget. A bound web-search builtin with a positive RPM cap uses function-based search so each invocation can be admitted before dispatch. Renaming a tool or overriding node arguments does not create another budget.

Blank or `0` disables this binding limit. Positive values count admitted attempts, including calls that fail or are cancelled after admission; rejected attempts do not extend the window. An exhausted budget returns a structured tool refusal with a retry delay, and the model is told to stop retrying in the current run. Valkey failure blocks a limited tool before dispatch. This binding limit is independent of `RATE_LIMIT_ENABLED`, endpoint RPM and per-message tool-call caps.

## Webhook and MCP timeouts

Outbound integration calls are time-bounded so a slow or hung external service cannot stall a run. These are platform environment defaults; builder-configured timeouts on individual webhook tools are capped at the maximum below.

| Limit | Default | Effect |
|-------|---------|--------|
| `WEBHOOK_DEFAULT_TIMEOUT_SECONDS` | 30 | Default timeout for a tenant webhook tool |
| `WEBHOOK_MAX_TIMEOUT_SECONDS` | 120 | Ceiling a builder-configured webhook timeout may not exceed |
| `MCP_DISCOVERY_TIMEOUT` | 10.0 | Timeout for discovering an MCP server's tools |
| `MCP_HEALTH_CHECK_TIMEOUT` | 10.0 | MCP connection-pool health-check timeout |
| `MCP_POOL_TTL_SECONDS` | 300 | Idle lifetime of a pooled MCP server connection |
| `MCP_RUNNER_REQUEST_TIMEOUT` | 180.0 | Timeout for an MCP call proxied through the runner sidecar |

The API Request orchestration node has its own bounds in the same spirit — a 30-second default timeout (`API_REQUEST_DEFAULT_TIMEOUT_SECONDS`), a 120-second ceiling, and a 1 MiB response-body cap (`API_REQUEST_MAX_RESPONSE_BYTES`). See [Configuration](/docs/reference/configuration#agents-and-orchestration) for those and [Operations](/docs/administration/operations) for monitoring throttles and timeouts in production.

## Public voice demo limits

The public, unauthenticated voice demo on the marketing site is rate-limited per visitor so it cannot be abused. These apply only to that demo — voice sessions of a signed-in dashboard user and voice usage in other workspaces are governed by the normal run and concurrency limits above.

| Limit | Default | Configurable | Effect |
|-------|---------|--------------|--------|
| Demo sessions per IP per day | 5 | Env (`VOICE_PUBLIC_SESSIONS_PER_IP_PER_DAY`) | A further session from the same network within a UTC day is refused with HTTP 429 (`VOICE_RATE_LIMIT`) and a `Retry-After`; set to 0 to disable the demo: every session is then refused with HTTP 403 (`VOICE_DEMO_DISABLED`) |
| Demo session length | 180 seconds | No | A demo session auto-ends at three minutes |

## How full a limit gets

`GET /api/v1/limits/usage` returns how much of each recorded limit your workspace uses. It needs the permission `limits.view`, as `GET /api/v1/limits` does, and names the limits by the same ids. The numbers are up to about 20 seconds old, so asking more often than every 10 seconds tells you nothing new.

| Field | What it means |
|---|---|
| `now` | The use at this moment. Where `live` is true, it was counted for this answer: run slots and the request rates of your workspace. Otherwise it is the last report. It is empty when the last report is too old to say, when a live count did not answer, and always for a limit on a single case, such as a deadline or a file size, and for a limit that applies to each object, such as documents in one knowledge base. The peak of such a limit is that of the fullest one. |
| `last_24_hours`, `last_7_days`, `last_30_days` | `peak` is the highest value reported, with its time and the limit at that time. A refused request for something that is kept or counted does not raise it: a refused sixth agent leaves it at 5. It can be above the limit where it is what one single case asked for: a size or a duration, the nesting or compression of a file or an answer, the share of pages a website sync would remove, the branches one step wants at once, or a Masterloop's place in the queue. It can also be above it where work goes on past the limit: the stages of a run, which still finishes a loop over a list, the failed fetches of a mailbox, and the files waiting in orders or the tokens of a budget, where the last one let in may go beyond it. After a limit was lowered, it can be what was there before. `hits` counts how often the limit refused, shortened or stopped something, or made it wait. A `peak` can be below `now`: `now` can be counted for this answer, while the peak knows only what was reported and written before. The page shows the higher of the two. |
| `own_limits` | Whether an agent, a solution, a knowledge base or a trigger can carry a limit of its own here. Then compare the peak with the limit reported beside it, and not with the common one. |
| `state` | `nothing` means that no report arrived in 30 days, which is not a use of 0. `incomplete` means that part of the record could not be read or recording is switched off, so the real numbers can be higher. |
| `platform_busy` | For capacity all tenants share: whether at least 95 percent of it is in use, up to about 10 seconds ago. `false` also means that it is not known, such as when the count does not answer. You read no number of it, because it would tell something about other tenants. |

The record starts when your installation is updated to the version that brought it, so the peak of 7 days covers 7 days only after a week. A process that dies loses at most 10 seconds of what it counted. Peaks and hits are lower bounds: a short outage can lose reports without the page showing it.

## Read the effective limits

The numbers on this page are defaults. What applies to your workspace on a given instance is published in the `limits` section of `GET /api/v1/meta/capabilities`, which any API key or personal access token of the workspace can read. Read it before you plan a solution, and check an upload or a tool's timeout against it before sending, rather than learning the limit from a failed request.

```json
{
  "key": "kb_upload_max_file_size_mb",
  "value": 25,
  "unit": "megabytes",
  "source": "platform",
  "changeable_by": "tenant_admin",
  "setting": "upload_defaults.max_file_size_mb",
  "docs": "/docs/reference/limits-and-quotas#upload-and-storage-quotas",
  "scope": "tenant",
  "description": "Largest file a knowledge base accepts; a knowledge base may set a lower one.",
  "change": {
    "operation": "update_upload_defaults_api_v1_tenants_current_upload_defaults_patch",
    "method": "PATCH",
    "path": "/api/v1/tenants/current/upload-defaults",
    "field": "max_file_size_mb",
    "permissions": ["settings.uploads.manage", "settings.manage"],
    "minimum": 0,
    "maximum": 100
  }
}
```

| Field | Meaning |
|-------|---------|
| `value`, `unit` | The value in force now. A list for the accepted file types, `true` or `false` for a `boolean` switch; otherwise a number in `megabytes`, `bytes`, `characters`, `seconds`, `count` or `requests_per_minute` |
| `source` | Where the value comes from: `platform` (the instance's configuration), `tenant` (your workspace's own settings) or `licence` |
| `origin` | Only on the run caps: where a `platform` value comes from, `platform_setting` (set in the Admin), `environment` or `default` |
| `changeable_by`, `setting` | Who can change it and what they change. For `operator`, an environment variable from the [Configuration reference](/docs/reference/configuration), changed by configuration and a deploy; only the run caps and the workspace's concurrent-branches flag also change at runtime. For `tenant_admin`, a key of the workspace settings |
| `change` | On every `tenant_admin` limit, on the run caps and on `orchestration_parallel_branches`: the API operation that changes it. See [Change a limit](#change-a-limit) and [An operator changes a run cap](#an-operator-changes-a-run-cap) |
| `tenant_change` | Only on `max_concurrent_agent_runs_per_tenant`: the operation that sets one workspace's own run cap |
| `switches` | Only on `orchestration_parallel_branches`: the platform switch and the workspace's feature flag it needs, each with `enabled`. `setting` names the one that decides, so with branches off it names the switch that turned them off |
| `docs` | The docs section that describes it; `GET /api/v1/docs/<section>/<page>.md` returns that page as markdown |
| `scope` | `tenant` for your workspace's own budget, `instance` for one all workspaces of the instance share |

The list is chosen: it holds the upload and ingestion cut-offs, the structured knowledge base sizes, run and branch concurrency, rate limits, tool and HTTP timeouts and the licence entitlements that bind a workspace, not every setting an instance has. A limit that does not bind, such as a rate limit while rate limiting is off or a cap of `0` that means unlimited, is left out. A knowledge base may narrow the upload size and file types further; its own `upload_config` says by how much.

Your workspace's quotas and their use — agents, tools, knowledge bases, storage, monthly tokens and Processing Steps — are not copied into this list. `limits.tenant_quotas.path` points to `GET /api/v1/tenants/current/quota-usage`, which serves them; see [Tenant resource quotas](#tenant-resource-quotas).

The one quota that page does not serve, your [monthly Processing Step cap](#your-monthly-processing-step-cap), is in `limits.tenant_quotas.values`:

```json
{
  "key": "monthly_processing_step_cap",
  "value": 39950,
  "unit": "processing_steps",
  "used": 31200,
  "state": "ok",
  "period": {"key": "2026-10", "start": "2026-10-01T00:00:00Z", "resets_at": "2026-11-01T00:00:00Z"},
  "source": "tenant",
  "changeable_by": "tenant_owner",
  "setting": "monthly_processing_step_cap",
  "docs": "/docs/reference/limits-and-quotas#your-monthly-processing-step-cap",
  "change": {"operation": "update_processing_step_cap_api_v1_tenants_current_processing_step_cap_patch", "method": "PATCH", "path": "/api/v1/tenants/current/processing-step-cap", "field": "monthly_processing_step_cap", "permissions": ["settings.manage"], "minimum": 0}
}
```

`value` is `null` without a cap. `used` is this billing month's net Processing Steps as Usage & Costs counts them, and `state` is `none` (no cap), `ok`, `reached` (new work is refused) or `unavailable` (the terms name no single billing month; `used` is then `null`).

### Change a limit

Each `tenant_admin` limit names the operation that changes it in `change`: the OpenAPI `operation` with its `method` and `path`, the `field` of the request body that carries the value (dotted for a nested one, so `archive_uploads.max_entries` is sent as `{"archive_uploads": {"max_entries": 20}}`), the `permissions` of which the caller needs one, and the `minimum` and `maximum` the operation accepts where the value is a number.

| Operation | Changes | Permission |
|-----------|---------|------------|
| `PATCH /api/v1/tenants/current/upload-defaults` | the upload size, the accepted file types and the archive rules | `settings.uploads.manage` or `settings.manage` |
| `PATCH /api/v1/tenants/current/agent-defaults` | `agent_max_turns` | `agents.edit` or `settings.manage`, as on the agents page |
| `PATCH /api/v1/tenants/current/rate-limits` | the rate limits, the per-visitor shares `chat_per_visitor` and `widget_per_visitor`, the messaging channel limits `channel_per_sender` and `channel_per_binding`, and the knowledge-base order limit `kb_orders` (held below the tenant's admin limit), only below the platform default named in `maximum_setting` | `settings.manage`, which only a Tenant Owner holds: a lower limit throttles the whole workspace |
| `PATCH /api/v1/tenants/{tenant_id}/limits` | `monthly_inference_token_budget`, listed in `limits.tenant_quotas.changes` | `limits.inference_budget.manage` |
| `PATCH /api/v1/tenants/current/processing-step-cap` | `monthly_processing_step_cap`, listed in `limits.tenant_quotas.changes`; `0` or `null` removes it | `settings.manage`, which only a Tenant Owner holds |
| `PATCH /api/v1/tenants/{tenant_id}/limits` | the [capacity limits](#tenant-resource-quotas) `max_knowledge_bases`, `max_documents_per_kb`, `max_storage_bytes`, `max_agents` and `max_tools` of one tenant, listed in `limits.tenant_quotas.changes` while the tenant is not on Processing-Step terms. Each has `null_means: no_limit`: an explicit `null` is **No limit**, and `0` allows none | `limits.manage` with a personal access token in Platform mode of a `platform_admin` or `superadmin` (`requires_role`, `mode: platform`) |

Each operation asks for its settings what the generic settings update asks for the same keys, so no route lets a role change a setting the other refuses it.

They accept a dashboard session, a personal access token and an `admin` API key of the workspace, and refuse what the editor in the Admin refuses, with the same bounds. A field you leave out keeps its value; `null` removes the workspace's own value, so the platform's applies again. The answer lists each changed setting with its old and new value and the affected limits as they now stand, and the audit log records the same change (`tenant.upload_defaults_updated`, `tenant.agent_defaults_updated`, `tenant.rate_limits_updated`, `tenant.processing_step_cap_updated`). A refusal carries a stable `code`: `forbidden` without the permission, `request_invalid` for a value out of bounds, and `limit_above_platform_ceiling` for a rate limit above the platform's ceiling, with `setting`, `value`, `maximum` and the `maximum_setting` an operator raises.

To check before you send, read `GET /api/v1/meta/principal`: its `permissions` lists what your credential may do in the workspace it acts in, the same names `change.permissions` uses. For a person that is their role in this workspace, capped by a personal access token's ceiling; for an API key, what its scopes grant. A change is allowed when the two lists share a name and `needs_a_person` does not list its operation ([what a credential may do](/docs/reference/api-endpoints#authentication-and-scopes)). In `GET /api/v1/tenants/current/quota-usage`, a quota you can change names its change in `change`: the `key` of `limits.tenant_quotas.changes` and the `field` of that row holding the current value (`platform_budget` on `monthly_inference_tokens`, `cap` on `monthly_processing_steps`, `limit` on the capacity rows and `limit_per_kb` on `documents_per_kb`). Under Processing-Step terms the token allocation does not apply and the plan sets the capacity, so neither those rows nor `monthly_inference_tokens` name a change there, and `limits.tenant_quotas.changes` lists only `monthly_processing_step_cap`. Each capacity row (`knowledge_bases`, `documents_per_kb`, `storage_bytes`, `agents`, `tools`) carries `zero_means: none_allowed`: a limit of `0` allows none and `null` is no limit, while on the monthly token rows `0` caps nothing. In `monthly_inference_tokens`, `current` is what the binding limit counts (`binding`), `all_keys_current` every token and `platform_paid_current` the platform-paid ones; `monthly_ingestion_tokens` carries the same two, and its `current` is platform-paid. `platform_allocation` says whether the platform allocation `applies` to the tenant and the `instance_default` a new tenant gets.

An `operator` limit other than the run caps and `orchestration_parallel_branches` has no `change`: environment settings, platform settings, the other feature flags and the licence stay with the instance operator; they are changed in the Admin or the installation's configuration, not through a `change`. A model endpoint's concurrency limit is changed on its Model Registry row (`PATCH /api/v1/model-registry/{model_registry_id}`, field `max_concurrent_requests`).

### An operator changes a run cap

The run caps and the workspace's concurrent-branches flag are `operator` limits that change at runtime, so they carry a `change` too. The per-tenant run cap and the database connector's `database_connections_per_tenant` and `database_queries_per_tenant` carry a `tenant_change` instead or as well: it sets one workspace's own value on `PATCH /api/v1/tenants/{tenant_id}/limits` (`max_concurrent_agent_runs`, `max_database_connections`, `max_database_queries`; `null` returns to the platform's). It adds `requires_role`, the global roles of which the caller needs one, and `mode: platform`: only a platform operator sends it, in Platform mode. A workspace's token, an operator's token in Tenant mode and an API key are refused, so ask your platform operator when the workspace needs a higher cap. The platform switch `ORCHESTRATION_PARALLEL_FANOUT_ENABLED` is configuration and has no `change`; while it is off, the workspace's flag changes nothing until it is on.

### Licence entitlements

On a customer-managed instance with a valid licence, the entitlements that cap a workspace's own work appear with `source: licence`. Today that is `licence_max_harnesses`: the active solutions (harnesses) the licence allows across the whole instance, so its `scope` is `instance`. Creating a solution past it is refused; archiving an unused one frees capacity. An entitlement the licence leaves at `0` or out caps nothing and is not listed, and a hosted instance lists none. Once the licence and its grace period have ended, no new solution can be created and existing ones keep working: `licence_max_harnesses` is then `0` in Platform mode and, in a workspace, for a caller who may create solutions there (a person whose role grants `harnesses.manage`, or an `admin` API key that is not restricted to certain solutions). Every other caller in the workspace does not see the entry then. Only the instance operator can change it, by installing a renewed licence.

## Related

- [Configuration](/docs/reference/configuration) — every environment variable behind these defaults, with loading rules.
- [Knowledge base ingestion](/docs/concepts/kb-ingestion) — chunking, deduplication, and context-prefix generation in depth.
- [Uploads and images](/docs/channels/uploads-and-images) — how each upload scope and image attachment behaves.
- [Operations](/docs/administration/operations) — observing rate limits, concurrency, and timeouts in a running deployment.
