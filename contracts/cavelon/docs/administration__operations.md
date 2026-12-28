# Operations

> The platform-operator command center — health, incidents, signals, backups, cache, circuit breakers, rate limits, limits, and metrics, page by page

The Operations area is the command center for platform health, infrastructure monitoring, backup management, and incident response. It lives under the `/platform/operations` path in [Platform mode](/docs/administration/platform-mode). Maintenance endpoints require platform maintenance permission; Incident Response uses narrower incident capabilities so Platform Support can respond without tenant impersonation. **Operate** carries the health surfaces, while **Platform › Incidents** keeps unread shared response work visible.

The former tabbed screen is now a set of focused pages. **Operate** contains Health, Metrics, Backups, Ingestion, Rate Limits, Limits, Cache, and Circuit Breakers; **Platform** contains the cross-tenant Incident workspace. Alert and escalation pages are not parallel work queues or compatibility routes—the canonical destination is Incidents. This page walks each area, then covers common operational scenarios. Tenant-scoped repair tooling—re-running ingestion, rebuilding the vector index, clearing caches for one tenant—has its own page; see [Data Integrity](/docs/administration/data-integrity).

## Health

The Health page is a live view of every infrastructure component. Each service is probed independently every five minutes and reports one of three statuses:

- OK — responding normally with acceptable latency.
- Degraded — responding, but with elevated latency or partial errors.
- Unavailable — not responding, or failing with critical errors.

The platform probes these services:

| Service | What it checks |
|---------|----------------|
| API | The application process is reachable |
| PostgreSQL | Database connection and query execution |
| Valkey | Cache and rate-limiter connectivity |
| MongoDB | Document-store connectivity |
| Qdrant | Vector-database connectivity and collection access |
| Retrieval embedding | The deployment's embedding service (`EMBEDDING_SERVICE_URL`). When searches embed with another provider, its detail names that one |
| Reranker | The deployment's reranker service (`RERANKER_SERVICE_URL`, or `VLLM_RERANKER_URL`). When searches rerank with another provider first, for example a Cohere profile, its detail names that one |
| Retrieval configuration | Latest exact contract evidence of the stored retrieval profiles, and stalled embedding migrations |
| Document search providers | What the searches of the last 10 minutes met at each embedding and reranker profile they called, with or without a fallback. Degraded when at least half of at least 10 calls got no answer; the detail names the provider, model and last error. No call is spent for this check |
| LiteLLM | The LLM gateway is reachable |
| Background Workers | Task workers are responding, with queue coverage |
| Scheduler | Scheduled tasks are being dispatched |

Each row shows the current status, response latency, and a detail message. The overall platform status is reported as degraded if any single component is not OK.

The Health page also hosts a Recompute All Tenants action, which triggers a full recomputation of per-tenant anomaly scores and drift metrics. This runs automatically on the same five-minute cadence; trigger it manually after a configuration change or incident recovery when you want fresh numbers immediately.

The **Tenant deletion cleanup** card is platform-wide and does not use the tenant target picker. Permanent deletion commits a durable cleanup record before returning, including encrypted teardown work for active calendar and cloud-drive provider subscriptions. Background workers unsubscribe those providers and delete/verify the former tenant's MongoDB, Qdrant, object-store, and Valkey data, including inbound/staged files, invoice PDFs, OTP state, and tenant-mapped short-lived caches. Provider work retries until confirmation or natural expiry and then wipes its ciphertext. A clean record remains in a settling phase while repeated passes catch writes from work that was already in flight. A record in **Needs retry** identifies the failed target with a bounded error code; correct that dependency and use **Retry** to request an immediate audited pass. Pending, running, and settling records continue automatically.

The **Provider binding cleanup** card covers ordinary calendar/cloud-drive edits and deletion, tenant or delegated connection revocation, and Chat User deletion. The local change commits immediately with encrypted teardown work; workers unsubscribe first, then revoke RFC 7009 MCP tokens where supported, retrying provider outages automatically. Microsoft and Google local credentials are destroyed immediately; Cavelon does not use Microsoft's broad revoke-all-sessions operation or Google's project-wide grant revocation because either could affect unrelated sessions or tenant/principal connections. A **Needs retry** row is safe to retry from the card after the provider or network recovers. Completed or naturally expired work contains no retained teardown ciphertext.

> [!NOTE]
> The Health page is also where the tenant-scoped maintenance tools live — translation-cache clear, a MongoDB health check, and a full vector-index rebuild. These target a single tenant you pick on the card, without changing your global scope or leaving Platform mode. Both cleanup cards above them are platform-wide. Tenant-targeted repair behavior is documented in [Data Integrity](/docs/administration/data-integrity).

### Cavelon Hub link

The **Cavelon Hub** card lets a fleet console, the Cavelon Hub, read this installation's status: build and deploy, component health, queue depth, disk and memory, backup state, the number of tenants, how the installation is configured and the state of its license. It is read-only and carries no conversation text, address or credential. Only a Platform Owner or Platform Admin in Platform mode sees the card.

- **Create link key** shows a key once; enter it in the Hub. The installation keeps only the key's hash, and the key opens that one status document and nothing else. Creating a key again replaces the earlier one.
- **Include the tenant list (names and activity)** is off by default. Without it the Hub sees only how many tenants there are; with it the document lists up to 200 tenants with their name, creation date, last activity and conversations of the last 30 days. Changing the choice means creating a new key.
- **Remove link** ends the Hub's access within a few seconds. An installation without a link has no status document to read.

The configuration part is a fixed list of settings, each with its value, its default and whether the two differ: the brand and instance mode, defaults for new tenants such as the monthly allocation, the names of the models and backends in use, limits, feature switches, log level, database pool sizes and backup retention. It never includes a secret, a URL, a host name, an e-mail address, a file path or a bucket name. A value that reads like one of these, or is longer than 200 characters, is left out. The Hub can read these settings; it cannot change them.

The license part says the installed license as this installation evaluates it, the same state its License page shows: unlicensed, invalid, not yet valid, valid, expiring soon, in its grace period or expired, and the installation's public instance ID. For a license that verifies it also carries the license ID and generation, the validity start, the expiry and the end of the grace period, and the signed operating profile: the operating model and form, the AI mode, the purpose, the update right with its end date and the party ID of the licensor. It never carries the license file, its signature, the customer name or contact on the license, its notes or why a license does not verify. An existing link key, and a report-only agent that reads the status with one, send this part from the first status read after the installation is updated to a version that has it; remove the link to stop it.

The card shows since when the installation is linked and when the Hub last read it. Creating and removing a link are written to the audit log (`platform.hub_link.created`, `platform.hub_link.removed`).

A link key starts with `chs_`. If GitHub's secret scanning finds one in a public place, the installation removes the link at once, records `secret_scanning.credential_revoked` and notifies the Platform Owners; create a new key to link the Hub again.

## Backups

The Backups page manages automated backups across the platform's data stores.

| Store | What is backed up |
|-------|-------------------|
| Relational database | All tables, users, and permissions (platform and LLM-gateway databases) |
| Document store | Documents, chunks, embeddings, and ground-truth data |
| Object storage | Uploaded files and document attachments |
| Vector index | Vector collections — disposable and rebuildable from ground truth |

Backups run on a daily schedule. Outside `APP_ENV=dev` or `test`, each run requires encryption and a complete S3 destination configuration. A protected full success includes all four stores, encrypted artifacts, checksum sidecars and successful S3 upload. A Run Backup Now action triggers an immediate full backup; progress streams into a protocol log with color-coded entries, and recent backup files and the last protected-success timestamp let you check completion. Tiered retention keeps recent daily, weekly and monthly sets. A configured destination or successful upload does not prove it is physically off-host; verify its failure domain separately. See [Backup, Restore & Disaster Recovery](/docs/administration/backup-and-restore#turn-it-on) for required secrets, setup and verification.

> [!TIP]
> This page is the read-only monitor for backups. To turn on **encryption-at-rest**, configure **offsite** copies, or actually **restore** a store (or recover from a disaster), see [Backup, Restore & Disaster Recovery](/docs/administration/backup-and-restore) — the operator runbook for the mechanics behind this page.

Backups and restores for agent **configuration** (as opposed to platform data stores) are a separate, tenant-level feature available in the tenant Settings — those let you snapshot and roll back an agent graph rather than the underlying databases.

## Record retention

Platform Owners can open **Admin → Configure platform → Deployment → Record retention** to inspect effective periods for conversations, completed traces/runs, usage, audit payloads and expired tokens. This is a read-only policy view: it shows eligibility, whether cleanup is active, holds and the evidence required before deletion. It does not activate pruning.

New record pruning is disabled by default; existing explicit finite conversation policies remain active unless held. Usage cleanup requires archive acknowledgement and preserved aggregates, audit cleanup requires durable archive evidence, and financial ledgers remain protected. A legal hold also keeps original emails, the files of conversations and the records of connection use, database queries and searches, which otherwise leave after their own periods. Storage use grows for as long as the hold lasts. The archive operator owns archive durability and lifetime. See [Configuration Reference](/docs/reference/configuration#storage-backups-and-retention) for operator settings and [conversation retention](/docs/administration/privacy-configuration#configure-conversation-retention) for the tenant workflow.

## Cache

The Cache page gives live visibility into the platform's in-memory caches and lets you tune them at runtime.

| Cache | Purpose | Tunable settings |
|-------|---------|------------------|
| Agent Graph Cache | Caches compiled agent graphs per tenant so chat requests do not rebuild them every time | TTL, max entries |
| MCP Connection Pool | Keeps persistent connections to MCP protocol servers | TTL, eviction interval |
| SQLite File Cache | Caches the SQLite files backing structured knowledge bases | TTL, max size |
| DB Connection Pool | The database connection pool (read-only view) | Pool size and overflow shown for reference |

Refresh Stats fetches current values; each cache shows utilization against its maximum, a per-tenant breakdown of what is cached and how old it is, and — for the MCP pool — transport type, active users, and drain status. The current process memory is shown as a badge so you can correlate cache size with actual memory use.

> [!WARNING]
> Changes made on the Cache page are **ephemeral**: they take effect immediately but reset to the configured defaults when the application restarts. To change a default permanently, set the corresponding environment variable and restart — see [Configuration Reference](/docs/reference/configuration). The DB connection pool size cannot be changed at runtime at all; it requires a restart.

Common tuning moves: raise max entries when utilization sits above 80 percent and you see evictions; lower TTL when stale data lingers after configuration changes; lower max size or TTL under memory pressure; and check for entries stuck "draining" in the MCP pool when MCP connections misbehave.

## Circuit Breakers

Circuit breakers protect the platform from cascading failures when an external dependency goes down. Rather than letting every request wait for a timeout — which piles up and exhausts resources — a breaker detects the failure pattern and fails fast.

Each breaker wraps one external dependency and sits in one of three states:

| State | Behavior |
|-------|----------|
| Closed (normal) | Requests pass through. Failures are counted in a sliding window. |
| Open (tripped) | Once failures exceed the threshold within the window, requests are rejected immediately without contacting the service. |
| Half-open (probing) | After the recovery timeout, one test request is allowed through. Success closes the breaker; failure re-opens it. |

The platform ships breakers for the dependencies most likely to hang under load, including retrieval embedding and reranking providers. When a tested reranker fallback is configured, an unavailable primary can use that fallback instead of failing. Paid public providers are not continuously pinged solely for the Health page; their last exact contract evidence and real request outcomes provide the status signal: **Document search providers** counts each search's calls per profile over 10 minutes. A tenant's own endpoint or API key does not turn the platform degraded; its outcomes show on that tenant's **Retrieval Models** page.

The page shows each breaker's current state, failure count, total calls, and—when open—a recovery countdown. When a breaker opens, a critical signal creates or updates an incident and the nav attention badge lights up. The breaker probes for recovery automatically; its close signal resolves the correlated incident. Use Reset only when you already know the dependency recovered and need an immediate probe.

The thresholds — failure count, window length, and recovery timeout — are set by environment variables; the defaults and variable names are in [Configuration Reference](/docs/reference/configuration).

## Rate Limits

Rate limiting prevents any single tenant or IP from overwhelming the platform. It is built in three layers, each serving a distinct purpose.

### Three-layer architecture

Layer 1 — Nginx, per-IP hard cutoff. The outermost defense, operating at the reverse proxy before requests reach the application. It is set very high — roughly 5x the application limits — so it only triggers under extreme abuse or a denial-of-service attempt. When nginx blocks a request, it returns a generic JSON error; no friendly message is possible because the request never reached the application.

Layer 2 — Application rate limiter, per tenant. The main defense. It uses a Valkey sliding-window counter per tenant and endpoint group, and returns a proper HTTP 429 with `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers so API clients can back off. Rejections emit deduplicated operational signals; actionable conditions correlate into incidents instead of producing one inbox item per request.

| Endpoint group | Default limit | Applies to |
|----------------|---------------|------------|
| Chat | 200 rpm | The chat endpoint |
| Read | 600 rpm | GET requests |
| Admin | 120 rpm | Write requests (POST, PUT, DELETE) |

Per-tenant overrides can be set in a tenant's Settings to raise or lower these for specific tenants.

Layer 3 — Run caps, per tenant and global. They limit how many agent runs execute at once: chat turns, triggered, channel and resumed runs. A chat request that finds no slot waits up to 30 seconds, then answers with a friendly, pre-translated message in the chat bubble — the only layer that produces a user-facing experience rather than a raw error. A run the worker executes waits in line instead and starts when a slot frees. The defaults are 20 runs per tenant and 200 platform-wide; change them in the **Run caps** card on this page, and give a tenant its own cap in its **Limits** section.

Model endpoints with **Max Concurrent Requests** add one more gate in front of the model itself: at most that many requests are in flight to the server, shared by chat, triggers and ingestion. See [Capacity and Concurrency](/docs/concepts/capacity-and-concurrency) for how the layers fit together.

### Reading the page

The page has these sections:

- **Run Concurrency** — runs executing now against the platform cap, with uptime and the number of runs served. When worker runs wait for a slot, it also shows how many, in total and per tenant; they start on their own as slots free.
- **Model Endpoints** — one entry per server with a **Max Concurrent Requests** limit (per server and API key, when models reach one server with different keys): its address, requests in use against the largest limit, how many are waiting, and the models that share the count with their own limits. A warning appears when those limits differ. Shown only when a model has a limit.
- **Per-Tenant Rate Limits** — live sliding-window usage with progress bars, for tenants currently using the API.
- **Configured Limits** — the rate limits and run caps in force, with a note about the nginx hard cutoffs.
- **Run caps** — edit runs per tenant, runs on the platform and the chat's wait for a slot. Each value shows where it comes from: set here, the deployment's environment, or the code default. A value set here wins over the environment and applies within a minute, without a restart; clearing a field returns to the environment's value.

### What a client sees at each layer

| Layer | HTTP status | Response | Client experience |
|-------|-------------|----------|-------------------|
| Nginx (Layer 1) | 429 | Generic JSON error | Sees a 429 with no friendly message |
| App (Layer 2) | 429 | JSON with rate-limit headers | Can read the headers and implement backoff |
| Run caps (Layer 3) | 200 (streamed) | Friendly message in the chat bubble | End user sees a polite "try again" message in their language; a triggered run waits and starts later |

> [!IMPORTANT]
> Always keep the application limits well below the nginx limits. If an application limit ever exceeds its nginx counterpart, nginx blocks first and the platform can no longer return a meaningful error before the request is dropped. The default limits and their environment variables are listed in [Configuration Reference](/docs/reference/configuration).

## Limits

**Operate › Limits** answers three questions about each limit it lists: what it is set to, where that value comes from, and what happens when it is reached. A level that you may change has a **Change** button; the others say where they are changed. It opens for the Platform Owner and Platform Admins, because it needs the permission to view limits. Rate Limits stays the place for live load.

### What the page lists

- **Applies in several processes** — limits that more than one process meets, such as run slots, separated into those for the whole installation and those for each tenant or inside a tenant. Opened, such a limit names the processes. The list starts closed, because each of its limits is listed again in its processes.
- **The processes, in groups** — for example a chat message up to its answer. Each process is a chain of steps in the order they happen, and each step shows the limits that apply there. A limit that applies in several processes appears in each of them. The processes start closed: the heading gives the number of limits and marks when one is capped, switched off or could not be read.

Each limit shows its value, the rule that picks the value, and what happens at the limit: work waits, is refused, is shortened, or stops, or a period ends when its time is up. A **Switch** is only on or off, and says what it does. A limit reads **No limit**, **Switched off**, **Not set** or **Could not be read** when there is no number; none of these means zero. Opened, a switched-off limit says why. Where the use is counted, the row also shows how full the limit is; see [How full a limit gets](#how-full-a-limit-gets). Where no use is shown, the opened limit says why. The use of licence limits is on the License page, and the use of contract allowances on the tenant's own Usage & Costs page; without a contract in force these are not counted.

### Choose what you see

- **View as tenant** shows the values that apply to one tenant. It changes this page only, not the tenant you work in. Without a tenant, a limit per tenant shows what a tenant without its own value gets, or **Depends on the tenant** where there is no common value.
- **Set for this tenant** appears once a tenant is chosen. It leaves only the limits with a value stored for that tenant: from its contract, its own, or one that is stored but does not count. Values every tenant gets when it is created, such as its quotas and monthly tokens, always pass, because they are stored in the same place as a chosen value. A limit that could not be read passes too.
- **Search** finds limits by words in their title or description and opens the lists and processes they are in. It looks only at the kinds chosen under **Show**.
- **Show** lists decisions only, meaning the limits somebody is meant to choose. Add **safety nets**, fixed protections that are not settings, or also **deployment values** such as memory and processor limits.
- **Use case** leaves the limits one way of using the platform meets, such as a file into a knowledge base or a phone call, and shows the processes on that way, each only with the steps the use case passes. The processes are listed roughly in the order they are reached; some lie inside others. They start closed too; open the ones you need. When **Show** hides safety nets or deployment values of the chosen use case, the page says how many. Limits that belong to none, such as the number of agents or seats, appear only without this filter.
- **Use cases of this tenant** appears once a tenant is chosen. It leaves the limits of the use cases the tenant has set up, read from what is stored for it: a knowledge base, an active trigger, a phone number, a step in a solution that is switched on and so on. Choose a use case to read what counts. Set up does not mean busy. Whether a tenant uses the web widget is **not known** when it had no conversation there in the last 30 days, because embedding the widget leaves no setting behind; its limits are then shown as well. If what is stored could not be read, the page says so and shows the limits of every use case.
- **Process group** narrows the page to one group.
- **Nearing a limit** leaves the limits that are yellow or red, and shows how many these are with your other choices. A closed process or list says beside its number of limits how many of them reached 80 or 95 percent. When the choice under **Show** hides such a limit, the page says so, also while the filter is not pressed. The filter does not list limits that cannot be compared, and says how many these are. For most this is normal: there is no count to compare, as with many time limits and sizes of single texts, no use was recorded, or the limit is switched off. For the others the use is not known here, for example because no tenant is chosen or part of the record is missing.

The address of the page keeps these choices and the limit opened last. Reloading shows the same view, and a copied address opens it for a colleague who may see the page. The words you search for are part of the address too, so they stand in the browser's history and in a link you share. After you follow a link to a connected limit, the browser's back button returns to the limit before.

### How full a limit gets

| Shown | What it means |
|-------|---------------|
| Now | The use at this moment. Run slots, the request rates per tenant, and the numbers Settings › Limits shows, such as agents, storage and monthly budgets, are counted when the page asks. Agents are counted as every place that creates agents counts them: of a solution with unpublished changes the agents in its draft, of every other solution the published ones. For every other limit it is the last report, shown with its time. For places taken such a report counts for two minutes; for a rate, one minute. A limit on the length or size of a single case, such as a deadline, has no "now". |
| Highest in 7 days | The peak: the highest value reported, with its time. It is never lower than a use now that is counted when the page asks. What was refused does not count as kept: a refused sixth agent leaves the peak at 5. It can be above the limit where it is what one single case asked for: a size or a duration, the nesting or compression of a file or an answer, the share of pages a website sync would remove, the branches one step wants at once, or a Masterloop's place in the queue. It can also be above it where work goes on past the limit: the stages of a run, which still finishes a loop over a list, the failed fetches of a mailbox, and the files waiting in orders or the tokens of a budget, where the last one let in may go beyond it. After a limit was lowered, it can be what was there before. Discarding a draft that had removed agents can also bring their number above the limit. The opened limit also shows 24 hours and 30 days. For a deadline or a size it is the largest single case. |
| Took effect | The hits: how often the limit refused, shortened or stopped something, or made it wait. Work that waits once counts once. |

A limit turns **yellow** from 80 percent and **red** from 95 percent of the limit that applies today. The use now and the highest use of 7 days are both compared with it, and the row shows both, so you can always read why a limit is marked. The mark on **Limits** in the navigation looks back 24 hours instead, except for a number that is kept and not counted live, such as seats: there it goes by 7 days as the page does. A short peak at night is still visible in the morning. If you raise or remove a limit, the mark goes at once; if you lower it, an old peak above the new limit can stay red until it is more than 7 days old. Where another limit applied when the peak was reported, the row says which. A limit that starts again each day or month, such as a monthly budget, goes by its use now. A limit that an agent, a solution, a knowledge base or a trigger can carry itself, such as the tokens of a conversation's history or the size of a file, is compared with the limit of that object, and the row says so. There the page goes by the last 24 hours, as the mark does, and the row says "in 24 hours": an old peak can stay red for up to a day after you raised the common value, and it is also red when it took effect in the last 24 hours. The opened limit still shows 7 and 30 days. The record keeps the highest value only: an object that is full at a smaller limit, but refused nothing yet, stays hidden behind a higher value of another object. A number that is kept and not counted live has no color when nothing was reported for 7 days, even if it is full. A limit marked as meant to take effect counts its hits and never warns.

The page asks for new recorded numbers every 30 seconds. It pauses while its tab is hidden and asks again when you come back. What it then gets is up to about 20 seconds old: the record is written every 10 seconds, and the server reads it at most every 10 seconds. Keep in mind:

- **The record starts with the update that brought it.** The highest use of 7 days covers 7 days only once the installation has recorded that long; until then it covers the time since the update.
- **Nothing recorded is not a use of 0.** It means that no report arrived in 30 days.
- **A process that dies loses at most 10 seconds** of what it counted.
- **Peaks and hits are lower bounds.** A short outage can lose reports without the page showing it. Where the page knows that part of the record is missing, the limit says so.
- **Recording can be switched off** for the installation. The page then says since when, and shows what was recorded before.
- **A "now" with a time can be too high,** because work that ends and what is deleted are mostly not reported: for up to two minutes for places taken, and until the next report for a number that is kept, such as documents or seats.
- **A limit that applies to each object,** such as documents in one knowledge base or messages of one visitor, or that each server process counts for itself, shows no "now", because the last report is only that of the one checked last. Its peak is that of the fullest one.

A tenant reads only its own use. For capacity that all tenants share it learns whether the platform is busy, meaning at least 95 percent in use, and no number. That is up to about 10 seconds old, and it is known also while recording is switched off. Without that sentence it can also be that nobody knows, such as when the count does not answer.

### How limits depend on each other

Opened, a limit names its use cases and the limits it is connected with. Each name leads to that limit and lifts the filters that hide it.

| Heading | What it means |
|---------|---------------|
| Counted together with | The same request or document counts for both limits. Which one is used up first depends on their current use, so the page does not say it. |
| Depends on, Affected by | The other limit decides whether or how this one takes effect. |
| Affects | This limit decides whether or how the other one takes effect. |

Only connections checked in the program code are listed. No connection on the page does not prove that there is none.

### Where a value comes from

Open a limit to see its levels, from the product default inwards to the tenant. The level marked **Decides** gives the value, by one of three rules:

| Rule | What applies |
|------|--------------|
| Nearest value applies | The last level in the list that has a valid value, even if it is higher than the levels above it. A ceiling can still lower it: a tenant can only lower its request rates, for example. |
| Smallest value applies | The smallest valid value. A replaced value, or a level without a limit, does not count. |
| One value | At most one level gives the value. It is marked **Decides**. |

A **ceiling** is separate from the levels. It is often another limit, and a value above it is lowered to it; the limit is then marked **capped**. Where several ceilings apply, the smallest counts and the others are listed after it. For example, a tenant with 300 run slots of its own gets 200 when the whole installation has 200.

Each level also says where it is changed, and names the setting, contract term or licence field behind it:

- **In the Admin Panel** — applies at once, or within a minute where other processes keep the old value that long. See [Change a value](#change-a-value).
- **In the Cavelon Hub**, or in the installation's configuration file — needs a restart.
- **Licence** and **contract** values come with those documents.

A stored value the platform does not accept is shown as ignored, so a typing mistake in a setting is visible here.

### Change a value

1. To change the value of one tenant, choose it first under **View as tenant**. A value of the platform needs no tenant.
2. Open the limit. Each level that you may change has a **Change** button. The platform's run slots, for example, are changed by the Platform Owner only.
3. Enter the new value. A number of seconds may have decimals, with a comma or a point. Before you save, the dialog says which value changes, from what to what, and for whom: one tenant, every tenant without a value of its own, or the whole installation. It also says what applies then. That can be another number than the one you enter, when a ceiling lowers it or the tenant's own value still decides.
4. Select **Save**. For a change that reaches every tenant, such as the run slots of the installation or the wait for a run slot, type `CHANGE` first.

A change after which more conversations are deleted also needs `CHANGE`: a shorter period, a period where there was none, a tenant's own period in place of the installation's, or a removal after which the installation's period applies. The conversations are deleted within minutes and cannot be restored. Under the installation's period, a conversation that has traces goes only once the youngest of them is older than the period for traces as well.

**Remove the value** takes back what is stored at a level, so the level above decides again. It appears only where a value is stored and can be removed. Some values can be changed but not removed. Limits that can be switched to none offer **No limit** in the dialog.

Some values can only be changed while you work in the tenant, such as its request rates. With a tenant chosen, the level then has a button that switches to the tenant and opens the limit there.

If a change is refused, the dialog says why and nothing is saved. If the server does not answer, it is not known whether the value was saved: the page loads the value again, so check it before you retry. Every saved change is in the audit log.

[Rate Limits](#rate-limits) and the tenant's Settings pages still change the same values.

### Hardware and operations

The section at the end of the page shows what the whole installation runs on, as it is now: memory, processors, disks, graphics cards, open database connections and waiting tasks. It exists only in Platform mode; no tenant role and no API key can read it. The numbers are up to 15 seconds old. Below them stands the **highest value in 7 days** with its time, read once a minute, so a shorter peak can be missing. A queue that is empty now but held tasks in these days keeps its row. Where nothing was recorded for a queue, as on a new installation, or the record cannot be read or is switched off, the section says that the past is not known, never that the queue was empty. The API container's own memory and processors and the temporary files have no highest value, and under Kubernetes neither have the server and its disks. The memory peak of the workers for agents, Masterloops, email and conversion can be far too low: they answer only between two tasks, so what they use while they work is not seen.

A number that cannot be read reliably says **Not available** and why. **Where these numbers come from**, at the end of the section, names the source of each number and what it covers in your kind of installation. The main differences:

| | Docker Compose | Kubernetes |
|---|---|---|
| Memory and processors | The API container that answered, each worker's container, and the whole server | The same containers, and the node the answering pod runs on |
| Backups and temporary files | The disks they are on | Not available: a pod cannot read the size limits of these volumes, and the backups are not mounted in it |
| Graphics cards | Where the graphics card monitoring runs | Only with a Prometheus of your own |

Three calculations compare what can add up with what there is:

- **Possible against allowed database connections** — every process counted here with full connection pools. Each worker reports its own number of processes and pool sizes. The platform does not know how many API containers run, so only the one that answered is counted.
- **Memory limits of the containers against the server's memory** — only when all of these containers run on the same server and each has a limit. Without a limit on some of them there is a result only if the others alone are already above.
- **Space for the next backup** — the size of the last complete, encrypted backup, and its largest part a second time while it is being encrypted, against the free space, because a new backup is written before old ones are deleted.

**Above** means that the sum is higher than what is available. That is no failure yet, but it can become one when everything is used at the same time. **Within, for what is counted** is no promise: each calculation lists what it leaves out. A worker that is busy with a long single task does not answer. When no worker answers for a queue, the queue is named there; when another worker serves the same queues, the missing one cannot be seen, and the sums are too low by it. While an update is running, workers of the old version are missing in the same way, and each of them logs an error about an unknown command; that ends with the update.

## Ingestion

The Ingestion page surfaces the health of the document-processing pipeline so you can spot uploads that are stuck rather than merely in progress. It reports queue depths for the ingestion workers, the distribution of documents by processing status, and a count of documents that have been in a transient state (converting or processing) longer than the staleness threshold — the "potentially stuck" figure.

A reaper job sweeps stuck work automatically on a schedule; a Reap Now action runs that sweep immediately when you need to clear a backlog without waiting. The page also reports trigger-run health in the same style — counts by state, plus potentially-stuck pending and running runs.

Scrape jobs get the same treatment on their own schedule, without a page control: every five minutes a background task fails scrape jobs that have sat pending for 30 minutes or running for six hours (the usual cause of the second is a worker killed by the OOM killer or a deploy). This one is not cosmetic — a scrape job stranded in a transient state blocks the sync scheduler for its knowledge base, so until it is reaped that KB gets no scheduled syncs at all. If a tenant reports that a knowledge base simply stopped syncing, check its **Quality › Jobs** section for a job stuck pending or running before looking anywhere else.

> [!TIP]
> If documents pile up in a transient state and the potentially-stuck count climbs, the most common cause is that the ingestion or agents worker is not running. Confirm the worker is healthy before reaping — reaping only re-queues the work, so it will stall again if there is nothing to process it.

## Incidents and operational signals

Operational monitoring has one work queue: **Platform › Incidents**. The Inbox contains correlated, actionable conditions; Insights groups causes and originating tenants; **Advanced diagnostics → Operational signal log** preserves raw event and recovery history. Platform operators with `platform.incidents.view` read this cross-tenant workspace directly—tenant impersonation is not required. Raw signals and routing configuration remain supporting evidence and setup, not separate work queues.

| Record | Purpose | Examples |
| --- | --- | --- |
| Signal | Immutable diagnostic evidence | Limit reached, breaker opened/closed, health anomaly, recovery |
| Incident | Shared response lifecycle | High error rate, missing model assignment, backup failure, restore failure |
| Notification | Ordinary message/delivery | Invite, approval request, trigger outcome, informational update |

Repeated signals about the same active condition increment its occurrence count. A recognized recovery signal resolves it. A later recurrence creates a new incident so the previous acknowledgement and resolution history remains intact.

### Incident delivery routes

Major incidents can use several independently recorded paths:

- **System Email** through Resend or SMTP.
- **Central verified responders** selected through purpose assignments, severity, and priority.
- **Optional tenant responders** before, alongside, or instead of central responders according to policy.
- **Independent central or tenant webhook fallback**, signed with HMAC.
- **Acknowledgement cascade** to the next eligible priority when the deadline passes.

Every provider/backend hop becomes delivery evidence. `provider_accepted` is not proof of human receipt; `delivered` requires local delivery or a signed provider callback. Configure ownership and policy under **Configure › Incident routing**. Work the resulting incidents under **Platform › Incidents**.

### System Email

**Configure › System Email** hosts the one whole-installation sender used for sign-in codes, invites, password resets, ordinary notifications, registered transactional messages, and incident email. It requires `platform.system_email.manage`; broad platform maintenance access does not grant sender credentials. Every settings change and test is audited. The settings model retains a Billing display-name slot for future registered producers, but the current v0.3 manual-bank MVP does not email documents, reminders, or dunning notices.

The page owns:

- **Provider and credentials** — Auto-detect, Resend, or SMTP, with the resolved backend shown explicitly.
- **Sender identity** — one verified address and optional display names for Notifications, the reserved Billing slot, and Incidents mail; login and general transactional mail use the base name.
- **Delivery confirmation** — the Resend callback signing state, or the explicit SMTP provider-acceptance limitation.
- **Tests** — a durable delivery/attempt row, saved status, last provider-accepted or delivered time, and last error retained as sender-readiness evidence.
- **Advanced source details** — whether the effective transport comes from runtime overrides or deployment environment.

Runtime values override the System Email backend, canonical sender address/display names, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, and `SMTP_*`. The deployment-only `NOTIFICATION_EMAIL_FROM` input is parsed into that same target sender model; it is not a second runtime header. Responder recipients, severity policy, and the signed independent fallback belong only to **Incident routing**.

An SMTP relay that takes no authentication, such as a host Postfix on port 25, is configured with both username and password empty; the test send accepts it. A username without a password, or a password without a username, stays incomplete. An SMTP password goes only to the server it was set for. The deployment's `SMTP_PASSWORD` is used only while the effective host and port are the deployment's `SMTP_HOST` and `SMTP_PORT`; an override that names another server needs its own password. A save that moves the SMTP server while a password is stored must name `smtp_password` again (the new server's, or `null` to save without one) and is refused with `422` otherwise; the page says so under **Password** and saves without one when the field stays empty.

> [!CAUTION]
> API keys, callback secrets, SMTP passwords, and incident-fallback signing secrets are production secrets. System Email and Incident routing secret fields are write-only and encrypted at rest.

> [!IMPORTANT]
> This is System Email. Tenant Microsoft 365 or Google connections and basic tenant mailboxes are Email Channels reserved for agent, harness, trigger, and workflow mail; their policy and availability never affect system-generated delivery. Follow [Set Up System Email and Incident Routing](/docs/tutorials/system-email-incident-routing) for the complete setup and test sequence, and [Triage and Resolve Incidents](/docs/tutorials/triage-and-resolve-incidents) for day-two response.

## Metrics

The Metrics page offers real-time infrastructure metrics in two views — a live dashboard for a quick read, and timeline charts for trends — plus a link out to Grafana for arbitrary time ranges and custom queries.

The live view shows stat cards for agent runs (completed and errored since the last restart, with an error rate), average run duration, concurrency against the global limit, the database pool against its size, and overall circuit-breaker status, each with its own warning and danger thresholds. A secondary row shows cumulative counters: rate-limit rejections split by nginx and application layer, alerts fired, total HTTP requests with a 5xx count, and concurrency timeouts.

Four timeline charts cover a selectable period (1 hour, 6 hours, 24 hours, or 7 days): request rate with 5xx errors overlaid, API p95 latency, agent runs with errors overlaid, and infrastructure (active concurrent runs and database connections). These query Prometheus through a backend proxy with predefined queries, so no direct Prometheus access is needed.

### Prometheus and Grafana

The platform exports metrics in Prometheus text format at an internal endpoint that Prometheus scrapes on the internal network; the endpoint is not reachable from outside. Auto-instrumented metrics cover request counts, latency histograms, in-progress requests, and response sizes for every HTTP request. Custom application metrics add agent-run counts and durations per tenant, LLM token usage by model, circuit-breaker state, database pool utilization, concurrency and timeouts, rate-limit rejections, and the alerts fired. The five-minute health-probe statuses are bridged in too. Cleanup, audit/notification outbox, and scheduler/admin-queue heartbeat gauges are read directly from PostgreSQL by the API metrics collector, so isolated Celery worker processes cannot leave Prometheus showing a false zero.

The Metrics page links out to a pre-built Grafana dashboard for deeper analysis with arbitrary time ranges and panel drill-down. Prometheus rules run independently of the in-app incident correlation pipeline and cover sustained high 5xx rate, high p99 latency, database-pool exhaustion, open circuit breakers, maximum concurrency, high agent-error rate, unhealthy probes, stalled tenant/provider cleanup, audit/notification outbox age, metrics-bridge freshness, Celery Beat, and the admin queue. Notification-specific gauges expose pending age, unacknowledged incidents, provider acceptance without confirmation, reconciliation lag, ordinary Notification unread items, and linked-responder Incident unread attention separately.

The two one-minute liveness pulses are intentionally end-to-end: `celery_beat` runs through the health queue, while `celery_admin_worker` runs through the admin queue used by tenant deletion and provider teardown. If Beat is stale, the admin alert is suppressed as a secondary symptom.

Production Prometheus routes alerts to a separate Alertmanager process, which emails the operations mailbox directly without using the Admin API, PostgreSQL, Valkey, Celery, or the in-app Incident pipeline. When the optional `deadman` deployment profile is enabled, a separate watchdog sends an external success heartbeat only while Prometheus is evaluating the permanent `Watchdog` rule and Alertmanager has received it. If the host, monitoring stack, or Prometheus-to-Alertmanager path disappears, missed heartbeats notify operations even though this page and Grafana may be unavailable. The watchdog alert itself is intentionally not emailed because its absence—not its normal firing state—is the signal. Without that profile, direct Alertmanager email remains active but whole-host loss has no external absence detector. Operators configure and test the external heartbeat receiver as part of production maintenance.

## Operational runbook

### A service goes down

Symptoms: a circuit breaker opens, a critical incident appears, and the nav badge shows attention.

1. Open Health to identify which service is unavailable.
2. Open Circuit Breakers to confirm which breaker tripped.
3. Open Incidents for the correlated response lifecycle; use Signal log for the raw open/close events.
4. Investigate and recover the underlying service.
5. The breaker probes and closes automatically once the service is back; use Reset to force immediate recovery if you already know it has recovered.

### A tenant is being rate limited

Symptoms: the tenant reports HTTP 429 errors and rate-limit signals or an incident appear in Incident Response.

1. Open Rate Limits to see which tenant and endpoint group is affected.
2. Decide whether the usage is legitimate or abusive.
3. For legitimate high usage, raise that tenant's per-tenant override in its Settings.
4. For abuse, consider revoking the offending API key — see [API Keys & Auth](/docs/administration/api-keys-and-auth).

### The platform is slow

Symptoms: users report slow responses and the latency chart is elevated.

1. Check Metrics — is concurrency near the limit, or the database pool exhausted?
2. Check Health — are all services OK, or is one showing elevated latency?
3. Check Cache — is the agent-graph cache full, and are MCP connections healthy?
4. Check the Metrics timeline — when did the slowdown begin, and does it line up with a traffic spike?
5. If the database pool is exhausted or concurrency is pinned at the limit, raise the relevant limit (a restart is required for pool sizing) — see [Configuration Reference](/docs/reference/configuration).
6. On **Rate Limits**, check **Model Endpoints**: a waiting count that stays above zero means a self-hosted model server is the bottleneck, not the platform. [Plan Capacity for a Self-Hosted Model](/docs/tutorials/plan-model-capacity) shows how to share it.

### An unexpected cost spike

Symptoms: a cost-spike anomaly appears in Analytics and, when actionable, in Incident Response.

1. Open the tenant [Analytics](/docs/administration/analytics) tokens-and-costs view for the breakdown by model and tenant.
2. Check the Metrics timeline — does the agent-run rate track the cost spike?
3. Identify the responsible tenant, then review its agent configuration: a misconfigured tool loop or a missing guardrail can drive runaway token consumption.
4. Consider setting a monthly token budget for that tenant in its Settings.

### A knowledge-base sync removed a lot of pages

Symptoms: a `kb_sync_mass_stale_removal` warning appears for a tenant. It fires once per job when a sync removes 20 or more URLs, and carries the knowledge base, the job, how many pages were removed, how many were active beforehand, and whether the caller opted in with `allow_mass_delete`.

1. Read the signal's details. A removal with `allow_mass_delete: true` was deliberate; one without it cleared the safety guards on its own and is worth a closer look.
2. Confirm with the tenant that the shrink was intended — the usual innocent cause is a site that genuinely retired a section.
3. If it was not intended, **do not restore a database backup**. The pages are soft-deleted and the tenant can put them back themselves from the KB's **Quality › Jobs** section (**Undo this run**) or its **Content › Sources** section (**Removed (restorable)** filter). See [Recovering removed pages](/docs/concepts/kb-ingestion#recovering-removed-pages).
4. Recovery is bounded: content is retained for `MONGODB_DELETED_TTL_DAYS` (default 30 days) after removal. Past that only a fresh scrape recovers the pages, so do not let the question sit.

### Standing up monitoring for a new deployment

1. Confirm Health shows every service OK.
2. Run the deployment smoke test (see [Deployment](/docs/administration/deployment)).
3. Configure alert notifications — a webhook for Slack or Teams as the primary channel, and email as a fallback — storing every secret through your secret workflow.
4. Open Grafana and confirm the dashboard has data.
5. Review Rate Limits against your expected usage patterns.
6. Verify delivery by deliberately tripping a rate limit and confirming the alert arrives.

## Related

- [Data Integrity](/docs/administration/data-integrity) — tenant-scoped repair tools (re-ingestion, vector rebuild, cache clears)
- [Configuration Reference](/docs/reference/configuration) — every operational environment variable, with defaults
- [Platform Mode](/docs/administration/platform-mode) — the platform-operator scope these pages live in
- [Deployment](/docs/administration/deployment) — production deployment and the smoke-test runbook
