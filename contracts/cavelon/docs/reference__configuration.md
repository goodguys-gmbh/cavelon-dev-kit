# Configuration Reference

> Every environment variable the platform reads at startup, with defaults and tuning guidance, grouped by subsystem.

The platform is configured through environment variables, read once at process start. In development they typically live in a `.env` file at the project root; in containerized deployments they are set through the compose file's `environment:` block (or your orchestrator's equivalent). Variable names are case-insensitive, but the uppercase forms below are the convention. This page is the canonical reference: every default shown here is the built-in code default that applies when the variable is not set. To bring an instance up from zero — which files hold what and the minimum required values — see [Platform Setup & Configuration](/docs/administration/platform-setup).

Not everything is an environment variable. Tenant- and agent-level behavior — per-agent model choice, knowledge-base retrieval overrides, personas, governance policies, model registry entries, and per-tenant rate-limit overrides — is configured in the admin dashboard and stored in the database. Environment variables set the platform-wide baseline that those settings refine.

## How settings are loaded

Precedence, highest first:

1. **Process environment** — variables set on the process (including the compose `environment:` block) always win.
2. **The .env file** — loaded for any variable not already set in the process environment.
3. **Built-in defaults** — the values documented on this page.

Settings are read **once at startup** by each consuming service. To apply a normal backend change, restart the API server and Celery workers (or recreate their containers). `BRAND_*` values are also supplied to the Next.js server as its API-outage fallback, so recreate admin after a brand change as well; no admin image rebuild is needed for text/config only. The standalone embedding, reranker, and voice services read their own environment when they start and must be restarted separately.

Provider credentials and secrets are set the same way but are intentionally not tabulated with values here. They include: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `COHERE_API_KEY`, `TAVILY_API_KEY`, `SMITHERY_API_KEY`, `RESEND_API_KEY`, `DEADMAN_PING_URL`, `SMTP_PASSWORD`, `HCAPTCHA_SECRET_KEY` (paired with the public `HCAPTCHA_SITE_KEY`), `MCP_RUNNER_SHARED_SECRET`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `DOCKER_MCP_CATALOG_GITHUB_TOKEN`, and the OAuth client pairs `MICROSOFT_OAUTH_CLIENT_ID`/`MICROSOFT_OAUTH_CLIENT_SECRET` and `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET`. Optional integrations remain unavailable until their credentials are set. Production deployment also enforces a required-secret manifest: `BACKUP_ENCRYPTION_PASSPHRASE`, `BACKUP_S3_ACCESS_KEY` and `BACKUP_S3_SECRET_KEY` must be supplied through SOPS before rendering, even on a production-profile test server. See [backup setup](/docs/administration/backup-and-restore#turn-it-on). Retired `STRIPE_*` compatibility fields are not v0.3 provider credentials: leave them unset and do not register a billing webhook. `PLATFORM_SECRET_KEY` signs authentication tokens and **must** be set to a strong random value in production. Provider API keys from the environment are also exported to the process environment at startup so third-party SDKs can find them.

> [!TIP]
> Unrecognized environment variables are silently ignored — a typo in a variable name does not raise an error, the built-in default simply stays in effect. When a tuning change seems to have no effect, check the spelling first.

> [!WARNING]
> Every API worker process and every Celery worker process holds its **own** database connection pool. Worst-case Postgres usage is the sum over all processes of `pool size + max overflow` — that is, `API processes × (DB_POOL_SIZE + DB_MAX_OVERFLOW) + Celery processes × (DB_SYNC_POOL_SIZE + DB_SYNC_MAX_OVERFLOW)`. When you scale out replicas or workers, re-check that this total stays comfortably under the Postgres `max_connections` limit, with headroom for migrations and monitoring — or lower the per-process pool sizes accordingly.

> [!TIP]
> For the full scaling playbook — the worker-count formula, re-budgeting connections as you add replicas, and the PgBouncer transition checklist — see [Scaling & Capacity](/docs/reference/scaling-and-capacity).

## Core environment and service endpoints

| Variable | Default | Description |
|----------|---------|-------------|
| `APP_ENV` | `dev` | Deployment environment label: `dev`, `staging`, or `prod` |
| `DEPLOYMENT_MODE` | `hosted` | RBAC operating model: `hosted` for Goodguys-operated SaaS, `customer_managed` for customer-operated cloud/on-prem instances. Controls role labels, vendor roles, and Break-glass support access (hidden in the Admin and refused by the API unless `customer_managed`) |
| `LOG_LEVEL` | `INFO` | Structured-log verbosity |
| `DATABASE_URL` | `postgresql+asyncpg://chatbot:chatbot@localhost:5432/chatbot_platform` | PostgreSQL connection string (async driver) |
| `REDIS_URL` | `redis://localhost:6379/0` | Valkey connection string (task queue, caches, rate limiting) |
| `QDRANT_URL` | `http://localhost:6333` | Qdrant vector database endpoint |
| `MONGODB_URL` | `mongodb://chatbot:chatbot@localhost:27017/chatbot_platform?authSource=admin` | MongoDB connection string (document ground truth) |
| `MONGODB_DATABASE` | `chatbot_platform` | MongoDB database name |
| `MONGODB_OPERATION_TIMEOUT_MS` | `60000` | Positive hard deadline in milliseconds for each MongoDB operation and socket read/write; maximum `3600000` (one hour). Connection setup, server selection, and pool waits use the same limit capped at 10 seconds. Coordinated retrieval-snapshot cutovers persist and drain this bounded value before changing schema or epoch |
| `EMBEDDING_SERVICE_URL` | `http://localhost:8001` | Self-hosted embedding service endpoint |
| `RERANKER_SERVICE_URL` | `http://localhost:8002` | Self-hosted reranker service endpoint |
| `LITELLM_SERVICE_URL` | `http://127.0.0.1:4000` | LiteLLM proxy endpoint used for custom model providers |
| `LITELLM_HEALTH_TIMEOUT` | `5.0` | LiteLLM proxy health-check timeout (seconds) |
| `PUBLIC_API_URL` | `http://localhost:8000` | Public base URL of the API (used in generated links, e.g. document image URLs) |
| `AI_GATE_OPERATION` | (empty) | How this installation is operated, reported to [AI-GATE](/docs/administration/ai-gate) with every reported solution: `eu-cloud`, `dediziert`, `eigenes-rz` or `offline`. Empty, or any other value, reports nothing. |
| `INTERNAL_API_URL` | `http://localhost:8000` | Base URL background workers use to call the API internally |

## Database and connection pooling

| Variable | Default | Description |
|----------|---------|-------------|
| `DB_POOL_SIZE` | `40` | Async (API) connection pool size per process |
| `DB_MAX_OVERFLOW` | `20` | Extra async connections beyond the pool size |
| `DB_POOL_TIMEOUT` | `30` | Seconds to wait for a free connection before failing |
| `DB_POOL_RECYCLE` | `1800` | Recycle connections older than this many seconds |
| `DB_SYNC_POOL_SIZE` | `5` | Sync (Celery) pool size per worker process |
| `DB_SYNC_MAX_OVERFLOW` | `5` | Extra sync connections beyond the pool size |

## HTTP client pool

The API maintains shared HTTP clients for outbound calls (webhooks, embedding, reranking, and other services).

| Variable | Default | Description |
|----------|---------|-------------|
| `HTTP_POOL_MAX_CONNECTIONS` | `100` | Maximum concurrent outbound HTTP connections |
| `HTTP_POOL_MAX_KEEPALIVE` | `20` | Connections kept alive for reuse |

## Agents and orchestration

The `AGENT_CONTEXT_*` variables below set only the platform defaults. What a given call may actually use is resolved per model from the operator-verified served limit, the shipped catalogs and these settings together — and then narrowed once more by the agent's own **working window**, which is set in **Node Workbench → Model → Context** rather than here. The effective figure is `min(what the model offers, the fleet limit, the node's working window)`. See [Context budgets](/docs/concepts/context-budgets).

Two of them — the fleet limit and the default working window — are **not** environment-only any more. A Platform Owner can store both as **Context defaults** on [Configure › Defaults](/platform/settings/defaults), and the variables here override what is stored: a number pinned in a deployment's own configuration describes *that box*, and a value typed into a shared admin screen must not silently overrule it. Setting either here therefore takes the control away from the dashboard, and the card says so rather than accepting an edit that will not apply.

| Variable | Default | Description |
|----------|---------|-------------|
| `AGENT_MAX_TURNS` | `25` | Maximum agent turns (one LLM round-trip = one turn) per request. Bounds hand-off / consult routing depth — **not** the number of tool calls (use `AGENT_MAX_TOOL_CALLS` for that). At least 1; with 0 the platform does not start. |
| `AGENT_CONTEXT_FALLBACK_TOKENS` | `32768` | Capacity assumed when nothing establishes a model's window — no operator-verified served limit and no catalog match. A model whose window *is* known uses its own. See [Context budgets](/docs/concepts/context-budgets) |
| `AGENT_CONTEXT_MAX_TOKENS` | _(unset)_ | Optional hard cap over every resolved capacity, including a verified larger one — one number for every model in the deployment. Unset **here** no longer means "no global cap": a Platform Owner can store one under Context defaults, and this variable overrides it. For "this agent stays small", use the per-node working window instead; a fleet-wide cap set low enough to matter for one small agent also cuts every large model that is genuinely large. This variable used to double as the fallback, which capped every model at 32,768; an explicitly configured value still caps exactly as configured |
| `AGENT_CONTEXT_DEFAULT_WORKING_WINDOW` | _(unset → built-in 120,000)_ | The working window a node gets when it names none itself. Same precedence as the cap above: set here it wins, unset the stored Context default applies, with neither the built-in 120,000 does. It only ever narrows, so a 32,768-token model is unaffected. The built-in was chosen against measurement — across 2,511 production calls the largest input was 78,979 tokens and none reached 120,000 — because the alternative was "whatever the model serves", which is not a decision anybody made. To give every model its whole window back, set this above the largest window in the fleet |
| `AGENT_CONTEXT_SERVED_LIMIT_MAX_AGE_DAYS` | `90` | Age past which an operator's served-limit record is reported stale. It still applies — it only ever narrows — but stops being presented as a recent verification |
| `AGENT_CONTEXT_OUTPUT_RESERVE` | `4096` | Default output reserve sent to the provider when no explicit output cap is configured, or a quarter of the window where that is smaller. An agent's own *Max output tokens* replaces it — bounded in turn by the model's output maximum and by three quarters of the working window, so the question always keeps room |
| `AGENT_CONTEXT_UNKNOWN_BYTES_PER_TOKEN` | `3.0` | UTF-8 bytes per estimated token for unknown tokenizers, followed by a 20% margin; finite range 1–8. This visible approximation may overestimate or underestimate and does not guarantee provider acceptance. It applies to models the daily sweep has **not** measured: once a model has 20 completed calls carrying both our byte count and the provider's own token count, the median of that ratio is stored on the model and used instead. Restart to apply. |
| `AGENT_MAX_TOOL_CALLS` | `0` | Global per-message cap on the number of function/webhook tool calls a run may make (`0` = unlimited). Independent of `AGENT_MAX_TURNS`. Per-tool overrides are set in the Node Workbench by expanding an assigned tool row and opening **Advanced limits → Max calls per message**. Hosted `web_search`, hand-offs/consults, and MCP tools are not counted. A limit per tool also holds for an MCP server, and for web search where the platform runs the search, not the model's provider |
| `AGENT_DYNAMIC_SUBAGENTS_ENABLED` | `true` | Allow agents to spawn dynamic sub-agents at run time |
| `ORCHESTRATION_MAX_STAGES` | `500` | Hard ceiling on pipeline stages per run — a backstop against unbounded condition-edge cycles |
| `ORCHESTRATION_PARALLEL_FANOUT_ENABLED` | `true` | Platform switch for concurrent fan-out branches and Map loops; each tenant's feature flag **Concurrent parallel fanout** must be on as well. Off runs them one after another with the same result |
| `ORCHESTRATION_MAX_BRANCH_CONCURRENCY` | `8` | Branches of one fan-out, or items of one Map loop, running at once; a node's **Max concurrency** can lower it, not raise it. See [Branch concurrency](/docs/concepts/capacity-and-concurrency#branch-concurrency) |
| `ORCHESTRATION_PROCESS_MAX_BRANCH_INFLIGHT` | `32` | Branch slots shared by all runs in one worker or API process |
| `ORCHESTRATION_HARNESS_CALL_MAX_DEPTH` | `5` | How deep `harness_call` may nest solutions (A→B→C…); a cycle is refused regardless of this value |
| `AGENT_GRAPH_CACHE_TTL_SECONDS` | `60` | How long compiled agent-graph blueprints are cached per tenant |
| `AGENT_GRAPH_CACHE_MAX_SIZE` | `200` | Maximum number of cached blueprints |
| `AGENT_TRACING_OPENAI_EXPORT` | `false` | Export agent run traces to the OpenAI traces dashboard; off by default, so no trace data leaves the instance unless explicitly enabled (see [Third-Party Data Flows](/docs/administration/third-party-data-flows)) |
| `DEFAULT_LLM_MODEL` | `gpt-5.5` | Default model assigned to new tenants and agents |
| `DEFAULT_TEMPERATURE` | `0.4` | Default sampling temperature for new agents |
| `DEFAULT_MAX_OUTPUT_TOKENS` | `4096` | Default output token limit for new agents |
| `API_REQUEST_DEFAULT_TIMEOUT_SECONDS` | `30` | Default timeout for the API Request orchestration node |
| `API_REQUEST_MAX_TIMEOUT_SECONDS` | `120` | Ceiling a builder-configured API Request timeout may not exceed |
| `API_REQUEST_MAX_RESPONSE_BYTES` | `1048576` | Maximum response body size (bytes) an API Request node accepts |
| `API_REQUEST_MAX_TOTAL_SECONDS` | `600.0` | Longest an API Request node may take over all its attempts, retries and backoff included |
| `LLM_REQUEST_TIMEOUT_SECONDS` | `180.0` | Default HTTP request timeout for model calls, including interactive chat. [Ordered collection preparation](/docs/reference/limits-and-quotas#preparation-reading-condensing-and-register-limits) uses its own 3,600-second total deadline per call |
| `API_REQUEST_PRIVATE_ALLOWLIST` | (empty) | Comma-separated exact ASCII/punycode hosts, IP literals, or canonical IPv4/IPv6 CIDRs that may admit otherwise-private API Request, webhook, and remote MCP targets and a custom mailbox's IMAP or SMTP host, each optionally limited to a port or an inclusive port range (`192.168.9.1:8790`, `records.corp.example:8000-8100`, `[fd00::1]:8443`). No schemes, paths, wildcard hosts, or CIDRs with host bits. See [Reaching a service in a private network](#reaching-a-service-in-a-private-network). DNS answers and the connected peer are checked independently; the peer check blocks response consumption but cannot recall request bytes already sent, so network egress policy remains the hard boundary for blind side effects (the residual documented in issue #2031). Entries apply platform-wide, so keep them narrow. |
| `API_REQUEST_ALLOW_PRIVATE_NETWORKS` | `false` | Deprecated one-release compatibility alias for `0.0.0.0/0,::/0`. It opens private egress for every tenant-controlled outbound call and logs a startup warning; migrate to `API_REQUEST_PRIVATE_ALLOWLIST`. |

### Reaching a service in a private network

**Why the platform refuses private addresses.** Webhook tools, API Request nodes and remote MCP servers call a URL that whoever builds a solution types in. The call leaves from the platform's own servers, which sit next to services no tenant should reach: the platform's database, cache and search index, its internal APIs, a cloud provider's metadata endpoint (`169.254.169.254`, which hands out the machine's credentials), and every other service on the same network. Without the check, anyone who may edit a solution could make the platform call those services on their behalf and read the answers (server-side request forgery). So by default every outbound call to a loopback, private, link-local or otherwise non-public address is refused, after DNS resolution and again for the address the connection actually reached.

**Admitting the services you mean.** When an integration genuinely runs in your own network, an on-premises records system or a model gateway for example, name exactly that service in `API_REQUEST_PRIVATE_ALLOWLIST`:

```bash
# one service on one port: the narrowest entry, and the one to prefer
API_REQUEST_PRIVATE_ALLOWLIST=192.168.9.1:8790
# a host name, an inclusive port range, an IPv6 address (in brackets when it has a port)
API_REQUEST_PRIVATE_ALLOWLIST=records.corp.example:8443,gateway.corp.example:8000-8100,[fd00::1]:8443
```

- Prefer `host:port` to a bare host, and a bare host to a CIDR. A bare host or CIDR admits every port on it, including SSH, databases and admin consoles that happen to listen there.
- A port in an entry is enforced: a URL on another port, or the scheme's default port (`443` for `https`, `80` for `http`) when the URL names none, is refused.
- A host name entry admits that exact name only, not its subdomains, and every DNS answer for it is still checked. A CIDR entry admits the addresses in it, whatever name the URL uses.
- A tenant's custom mailbox follows the same rule: its IMAP and SMTP host must be public or listed here with the port it is reached on (`mail.corp.example:993`, `mail.corp.example:587`). An unlisted internal mail server is refused when the mailbox is saved, and a mailbox saved before the rule applied to SMTP stops sending until its host is listed. The installation's own System Email relay is your configuration and is not checked.
- Website crawling follows the same rule, for every connection the crawler's browser opens: the page, each redirect, and every image, script or frame it loads. A website knowledge base on an intranet host crawls once that host is listed with its port (`intranet.corp.example:443`); a public page that pulls a resource from an internal address loads without it.
- The setting is read at startup: restart the API **and** the Celery workers, because agent runs execute on the workers and check the address there.
- The list applies to every tenant on the instance. On a shared instance, list only services that every tenant may call, and keep the service's own authentication in place: the allowlist decides where the platform may connect, not who may use the service.

**Don't work around the check.** Do not make an internal service reachable from the internet, through a port forward, a public reverse proxy or a tunnel, just so the platform sees a public address. The call is no safer that way: the service is now open to everyone on the internet, and the platform's check protects nothing. The same goes for a public DNS name that points at a private address (the answer is checked and refused), a proxy that relays to the internal network, and the deprecated `API_REQUEST_ALLOW_PRIVATE_NETWORKS`, which opens every address to every tenant. A narrow allowlist entry is the supported way, and network egress rules on the host remain the outer boundary.

### Framework access to an internal identity provider

Verify HTTPS connectivity from the API to the identity provider's signing key endpoint (JWKS) and the dashboard token endpoint. For private endpoints, list only the required hosts and ports in `API_REQUEST_PRIVATE_ALLOWLIST`. Check the impact on every tenant before changing this installation-wide setting.

For an internal certificate authority, set `OUTBOUND_CA_BUNDLE` to the path of a PEM bundle readable by the services. The bundle replaces the default trust roots for clients using this setting. Include all required roots, keep private keys out of the bundle and retest other outbound integrations after restarting. The example client's `PILOT_CA_FILE` applies only to its own connection to the API.

Test dashboard sign-in and the [Framework reader checks](/docs/reference/framework-overview#connect-an-internal-identity-provider) with a test identity. Verify access again after the group is withdrawn.

## Chat and history

| Variable | Default | Description |
|----------|---------|-------------|
| `HISTORY_TOKEN_BUDGET` | `8000` | Token budget for conversation history loaded into a run |
| `HISTORY_MAX_MESSAGES` | `50` | Maximum prior messages loaded for history |
| `CHAT_MESSAGE_MAX_LENGTH` | `32000` | Maximum length (characters) of a single user message |
| `STATUS_HINTS_MODEL` | `gpt-6-luna` | OpenAI fallback for utility calls, including live status hints and follow-up suggestions |
| `SUGGESTIONS_MODEL` | `gpt-6-luna` | Legacy setting. Follow-up suggestions use the `utility_fast` role |

## Concurrency, rate limits, and circuit breaker

Rate limits are per tenant and deliberately generous — they exist to catch abuse and runaway integrations, not normal traffic. Tenant-specific overrides are set in the dashboard and may lower platform ceilings. Verified JWT, cookie and API-key requests share the selected tenant's limits. Platform mode without a selected tenant has no tenant bucket.

Chat keeps its friendly conversational refusal with HTTP 200 and machine-readable `limit_error` data plus retry headers. Verified Chat Users (then Platform Users) receive distinct visitor buckets; anonymous visitors on the same school/company network share the IP fallback. Session IDs and contact IDs cannot create new rate-limit identities. Monthly ingestion budget refusals use HTTP 429 with `INGESTION_BUDGET_EXCEEDED`, usage/budget/reset data and `Retry-After`.

| Variable | Default | Description |
|----------|---------|-------------|
| `RATE_LIMIT_ENABLED` | `true` | Master switch for app-level per-tenant rate limiting |
| `RATE_LIMIT_CHAT_RPM` | `200` | Chat endpoint requests per minute per tenant |
| `RATE_LIMIT_CHAT_VISITOR_RPM` | `60` | Chat requests per verified user or anonymous browser IP; `0` disables this additional bucket |
| `RATE_LIMIT_READ_RPM` | `600` | Read endpoint requests per minute per tenant |
| `RATE_LIMIT_ADMIN_RPM` | `120` | Admin write endpoint requests per minute per tenant |
| `RATE_LIMIT_WEBHOOK_RPM` | `120` | Public trigger-webhook requests per minute per tenant |
| `RATE_LIMIT_WIDGET_RPM` | `120` | Public widget write requests per minute per tenant |
| `MAX_CONCURRENT_AGENT_RUNS_PER_TENANT` | `20` | Simultaneous agent runs per tenant across API and worker processes; a value set in the Admin's Run caps, or a tenant's own cap, wins over it |
| `MAX_CONCURRENT_AGENT_RUNS_GLOBAL` | `200` | Simultaneous agent runs across all API and worker processes; a value set in the Admin's Run caps wins over it |
| `AGENT_RUN_SEMAPHORE_TIMEOUT` | `30.0` | Seconds a chat request waits for a run slot before giving up; a run started by a trigger or channel waits for a free slot instead. A value set in the Admin's Run caps wins over it |
| `MODEL_ENDPOINT_SLOT_WAIT_SECONDS` | `120.0` | Seconds a request to a model endpoint with *Max concurrent requests* waits in line for a free slot before it fails with `model_endpoint_busy` |
| `CB_FAILURE_THRESHOLD` | `5` | Failures within the window that trip the circuit breaker |
| `CB_WINDOW_SECONDS` | `60.0` | Sliding failure window (seconds) |
| `CB_RECOVERY_TIMEOUT` | `30.0` | Seconds the breaker stays open before probing |
| `CB_HALF_OPEN_MAX_CALLS` | `1` | Probe calls allowed while half-open |

## Retrieval and reranking

Deployment bootstrap defaults for the retrieval pipeline; the effective embedding and reranker providers are shown and overridden in [Retrieval Models](/docs/administration/retrieval-models). Individual knowledge bases can still override retrieval thresholds and counts in the dashboard; one without a value of its own follows these variables, also when they change.

| Variable | Default | Description |
|----------|---------|-------------|
| `RETRIEVAL_DEFAULT_TOP_K` | `100` | Candidates fetched from the vector store per query |
| `RETRIEVAL_DEFAULT_RERANK_CANDIDATES` | `100` | Candidates passed to the reranker |
| `RETRIEVAL_DEFAULT_RERANK_TOP_K` | `15` | Final results kept after reranking |
| `RETRIEVAL_DEFAULT_SCORE_THRESHOLD` | `0.0` | Minimum retrieval score (0 disables filtering) |
| `RETRIEVAL_DEFAULT_RERANK_SCORE_THRESHOLD` | `0.0` | Minimum rerank score (0 disables filtering) |
| `RERANKER_BACKEND` | `self_hosted` | Reranker mode: see below |
| `RERANKER_TIMEOUT` | `120.0` | Rerank request timeout (seconds) |
| `RERANKER_HEALTH_TIMEOUT` | `5.0` | Reranker health-check timeout (seconds) |
| `RERANKER_MAX_PARALLEL` | `1` | Maximum concurrent HTTP shards for the deployment-default TEI/vLLM reranker |
| `READ_DOCUMENT_MAX_CHARS` | `20000` | Most body characters `read_document` returns from one document; a tool binding or the model's request may lower it, never raise it |
| `COHERE_RERANK_MODEL` | `rerank-v4.0-pro` | Cohere rerank model name |

The bundled reranker service uses its own `MAX_LENGTH` setting (1024 in the
provided Compose configuration). It measures the fully rendered prompt with
the model tokenizer and shortens only the document when that token limit would
otherwise be exceeded. External vLLM and Cohere services receive complete
documents and enforce their operator-configured limits.

`RERANKER_BACKEND` modes:

| Mode | Behavior |
|------|----------|
| `self_hosted` | Use the self-hosted reranker service only |
| `vllm` | Use an externally operated vLLM rerank endpoint only |
| `cohere` | Use the Cohere rerank API only (requires `COHERE_API_KEY`) |
| `cohere_fallback` | Use Cohere first, automatically falling back to the self-hosted reranker on rate limits (requires `COHERE_API_KEY`) |

## Embedding service

Timeouts and batch sizing for the deployment-default self-hosted embedding service. Cohere and external vLLM embedding profiles carry their exact tested endpoint, credential, batch, dimension, and timeout in the Retrieval Models database configuration.

| Variable | Default | Description |
|----------|---------|-------------|
| `EMBEDDING_QUERY_TIMEOUT` | `30.0` | Timeout for embedding a single query (seconds) |
| `EMBEDDING_BATCH_TIMEOUT` | `300.0` | Timeout for batch embedding during ingestion (seconds) |
| `EMBEDDING_HEALTH_TIMEOUT` | `8.0` | Embedding health-check timeout (seconds) |
| `EMBEDDING_BATCH_SIZE` | `32` | Chunks per embedding request during ingestion |

The standalone embedding and reranker services additionally read their own micro-batching variables (set on those services, not the API):

| Variable | Default | Description |
|----------|---------|-------------|
| `BATCH_MAX_SIZE` | `64` | Maximum requests merged into one inference batch |
| `BATCH_MAX_WAIT_MS` | `50` | Milliseconds to wait while filling a batch |
| `BATCH_QUEUE_SIZE` | `1024` | Maximum queued requests before rejecting |
| `MAX_LENGTH` | `8192` (embedding) | The most model tokens per text. The embedding service embeds a longer text without its tail, counts it and logs it; the reranker has its own value |

## Chunking and ingestion

| Variable | Default | Description |
|----------|---------|-------------|
| `CHUNKING_TARGET_TOKENS` | `512` | Target chunk size (tokens) of a knowledge base created from then on (held to 128–1024); an existing one keeps its own value unless it stores none |
| `CHUNKING_OVERLAP_TOKENS` | `64` | Overlap between adjacent chunks (tokens) of a knowledge base created from then on (held to 0–128) |
| `CHUNKING_MIN_TOKENS` | `50` | Minimum chunk size (tokens) |
| `CHUNKING_MAX_TOKENS` | `1024` | Maximum chunk size (tokens) |
| `DEDUP_SIMILARITY_THRESHOLD` | `0.8` | Similarity from which near-duplicate chunks are dropped. From 0 to 1.0; at 1.0 only identical chunks are dropped (spacing does not count, letter case and punctuation do). Any number outside 0 to 1 counts as the default 0.8, with a warning in the log. |
| `CONTEXTUAL_PREFIX_MAX_CONCURRENCY` | `1` | Concurrent prefix calls per document batch; integer 1–16. No change to embedding concurrency. |
| `CONTEXTUAL_PREFIX_RETRY_ROUNDS` | `3` | Rounds in which prefix calls that failed transiently (throttled, timed out, server error, dropped connection) are retried after the document's first pass; integer 0–10, `0` keeps the single attempt. |
| `CONTEXTUAL_PREFIX_RETRY_BUDGET_SECONDS` | `180` | Total seconds one document may wait between those rounds; 0–900. The provider's `Retry-After` is honoured, and one beyond what is left ends the retries. |
| `CONTEXTUAL_PREFIX_MAX_TOKENS` | `256` | Maximum length of the LLM-generated context prefix per chunk |
| `CONTEXTUAL_PREFIX_MAX_DOC_CHARS` | `50000` | Document truncation when generating context prefixes |
| `QDRANT_UPSERT_BATCH_SIZE` | `100` | Vectors per Qdrant upsert batch |
| `DOCUMENT_SHARD_THRESHOLD_BYTES` | `4194304` | Converted documents larger than this (bytes) are split into shards |
| `DOCUMENT_SHARD_TARGET_BYTES` | `1048576` | Target size per document shard (bytes) |
| `HTTP_UPLOAD_MAX_SIZE_MB` | `100` | Installation-wide HTTP upload ceiling in MB (1–2048); sets nginx `client_max_body_size` on `/api/` and internal error/429 routes and caps tenant upload limits and ordered-corpus items |
| `UPLOAD_MAX_FILE_SIZE_MB` | `25` | Maximum upload size for documents (MB) |
| `OFFICE_DOCUMENT_MAX_EXPANDED_MB` | `1024` | Total unpacked size (MB) the entries of a ZIP-based Office document may declare before it is converted; a larger one is refused |
| `UPLOAD_ALLOWED_EXTENSIONS` | see below | Comma-separated allowlist of upload file extensions |
| `OFFICE_CONVERTER_URL` | *(empty)* | The sandboxed LibreOffice converter. Set, uploads also accept `.doc`, `.rtf`, `.odt`, `.xls`, `.ods`, `.ppt` and `.odp` wherever their current format is allowed |
| `OFFICE_CONVERTER_TIMEOUT_SECONDS` | `180.0` | How long a conversion worker waits for the converter's answer |
| `SCRAPE_TENANT_CONCURRENCY_LIMIT` | `2` | Concurrent scrape tasks per tenant (0 disables the limit) |
| `SCRAPE_TENANT_LOCK_TTL_SECONDS` | `900` | TTL for per-tenant scrape locks (prevents stuck slots) |
| `SYNC_MAX_STALE_RATIO` | `0.5` | KB sync safety net: abort a reconciliation that would deactivate this fraction of the active URL corpus or more (inclusive). Override per run with `allow_mass_delete` on `POST /sync`; an empty ground truth always aborts and is never overridable |
| `SYNC_STALE_RATIO_MIN_CORPUS` | `10` | Minimum active-URL corpus before the ratio guard applies. Smaller knowledge bases skip the ratio check but are still blocked from losing every page |
| `SCRAPE_TENANT_RETRY_SECONDS` | `5` | Retry delay when a tenant is at its scrape concurrency limit |
| `SCRAPING_LLM_TIMEOUT_SECONDS` | `120.0` | Per-request bound on the model call the `llm` scraping engine makes for a page. Unset, the provider SDK applies its own 600-second read timeout with retries — up to 30 minutes on one URL, holding a worker slot and the tenant's scrape lease throughout. Generous next to the 45-second page fetch because the prompt carries the page's full HTML |
| `SCRAPING_LLM_MAX_RETRIES` | `1` | Total attempts (not retries) for that call. `1` means a single try — the scrape task already retries the whole URL, so SDK-level retries multiply against that rather than adding resilience |

Default `UPLOAD_ALLOWED_EXTENSIONS`:

```text
.pdf,.docx,.dotx,.docm,.dotm,.pptx,.potx,.ppsx,.pptm,.potm,.ppsm,.xlsx,.xlsm,.csv,.html,.htm,.xhtml,.md,.adoc,.asciidoc,.asc,.jpg,.jpeg,.png,.tif,.tiff,.bmp,.webp,.txt,.json
```

Older Office and OpenDocument files (`.doc`, `.rtf`, `.odt`, `.xls`, `.ods`, `.ppt`, `.odp`) are accepted wherever their current format is (`.docx`, `.xlsx`, `.pptx`), provided the installation runs the sandboxed LibreOffice converter (`OFFICE_CONVERTER_URL`). They are converted to the current format first and then read like it, speaker notes, footnotes and cell formats included. An installation without the converter refuses them and asks for the file to be re-saved.

## Structured knowledge bases

| Variable | Default | Description |
|----------|---------|-------------|
| `STRUCTURED_KB_CACHE_MAX_MB` | `500` | In-memory cache budget for loaded structured datasets (MB) |
| `STRUCTURED_KB_CACHE_TTL_SECONDS` | `1800` | Cache lifetime for loaded structured datasets |
| `STRUCTURED_KB_MAX_FILE_SIZE_MB` | `100` | Maximum structured data file size (MB) |
| `STRUCTURED_KB_WRITE_MAX_RECORDS` | `500` | Maximum records accepted by one synchronous `structured_save` node run |
| `STRUCTURED_KB_WRITE_MAX_PAYLOAD_BYTES` | `2097152` | Maximum UTF-8 JSON payload size accepted by one `structured_save` node run |
| `STRUCTURED_WRITE_LOCK_WAIT_SECONDS` | `60` | How long a `structured_save` write waits for another index operation of the same tenant before failing with `structured_index_busy` |
| `STRUCTURED_RETIREMENT_GRACE_SECONDS` | `300` | How long a superseded snapshot and its search-index version stay readable before they are deleted |
| `STRUCTURED_KB_CATEGORICAL_MAX_DISTINCT` | `200` | Distinct-value ceiling for treating a column as categorical |

## Webhook tools

| Variable | Default | Description |
|----------|---------|-------------|
| `WEBHOOK_DEFAULT_TIMEOUT_SECONDS` | `30` | Default timeout for tenant webhook tools |
| `WEBHOOK_MAX_TIMEOUT_SECONDS` | `120` | Ceiling a builder-configured webhook timeout may not exceed |

## Live database connector

The live database connector lets agents query, and with the tenant's consent write into, a customer's own database ([Live Database Connections](/docs/concepts/database-connections)). Every setting is read at startup. The per-tenant fields, their defaults and bounds are in the [Database Connector Reference](/docs/reference/database-connector-settings).

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_CONNECTOR_ENABLED` | `false` | Switches the whole feature on. While off, every `/api/v1/database-connectors` route answers 404, no agent or workflow gets a database tool, a running conversation's database tool answers `unavailable`, and the Databases section and the connector's docs pages are hidden |
| `DATABASE_CONNECTOR_DB2_ENABLED` | `false` | Offers IBM Db2 (LUW). While off, Db2 is not offered; creating a Db2 connection, changing one to Db2 or importing a package whose query needs one answers `dialect_not_enabled`; an existing one answers `unavailable` |
| `DATABASE_CONNECTOR_STATEMENT_TIMEOUT_MS_MAX` | `30000` | Largest statement timeout of a connection (at least 100), also for one saved with more |
| `DATABASE_CONNECTOR_MAX_ROWS_MAX` | `500` | Largest rows a query may pass to the model (at least 1), also for one saved with more |
| `DATABASE_CONNECTOR_MAX_RESULT_CHARS_MAX` | `20000` | Largest result a query may pass to the model, in characters (at least 500), also for one saved with more |
| `DATABASE_CONNECTOR_CONNECT_TIMEOUT_SECONDS` | `5` | Seconds for TCP, TLS and login of one new connection to a customer database (2-60) |
| `DATABASE_CONNECTOR_MAX_FETCH_BYTES` | `1048576` | Bytes read per call before fetching stops and the model is told more rows matched (at least 65,536) |
| `DATABASE_CONNECTOR_POOL_SIZE` | `2` | Pooled connections per database connection per process (1-20). A call that waits more than 2 seconds for one answers `busy` |
| `DATABASE_CONNECTOR_MAX_THREADS` | `8` | Threads per process that run customer queries (1-64), apart from the default thread pool |
| `DATABASE_CONNECTOR_MAX_THREADS_PER_TENANT` | `0` | How many of those threads one tenant's calls hold at once (0-64); `0` is a quarter of `DATABASE_CONNECTOR_MAX_THREADS`, at least 1 |
| `DATABASE_CONNECTOR_MAX_CONNECTIONS_PER_TENANT` | `10` | Connections one tenant may hold (1-1,000). A tenant's own limit is set under Settings › Limits, or as `max_database_connections` on `PATCH /api/v1/tenants/{tenant_id}/limits` |
| `DATABASE_CONNECTOR_MAX_QUERIES_PER_TENANT` | `200` | Queries one tenant may hold (1-10,000); `max_database_queries` on the same route |
| `DATABASE_CONNECTOR_RUN_RETENTION_DAYS` | `90` | Days the run evidence of queries is kept; `0` keeps it forever |
| `DATABASE_CONNECTOR_EGRESS_IPS` | (empty) | The outbound IP addresses customers allowlist, comma-separated IP literals. Display only: the connection form shows them; nothing routes by them |
| `DATABASE_CONNECTOR_PRIVATE_TARGETS` | `[]` | JSON list of `{"tenant_id", "cidr", "ports"}`: read-only private targets beside the ranges a Platform Owner opens in the Admin. Ports 1024-65535, plus 22 for an SSH bastion and 88 for a Kerberos domain controller where listed. Startup fails on a forbidden or overlapping entry |
| `DATABASE_CONNECTOR_PRIVATE_TARGET_WIDEST_IPV4_PREFIX` | `16` | The widest IPv4 range a private target may name (16-32); it can only narrow /16 |
| `DATABASE_CONNECTOR_PRIVATE_TARGET_WIDEST_IPV6_PREFIX` | `48` | The same for IPv6 (48-128) |
| `DATABASE_CONNECTOR_PRIVATE_TARGETS_CACHE_SECONDS` | `5` | A fallback re-read of a tenant's ranges (0-60); every add or removal takes effect at once in every process anyway |
| `REALTIME_TOOL_SESSION_CALL_CEILING_FACTOR` | `10` | In voice, a capped tool, a database query among them, runs at most its cap times this factor per session; `0` turns the ceiling off |

## MCP servers

| Variable | Default | Description |
|----------|---------|-------------|
| `MCP_POOL_TTL_SECONDS` | `300` | Idle lifetime of pooled MCP server connections |
| `MCP_POOL_EVICTION_INTERVAL` | `60` | How often the MCP pool evicts expired connections (seconds) |
| `MCP_HEALTH_CHECK_TIMEOUT` | `5.0` | MCP pool health-check timeout (seconds) |
| `MCP_DISCOVERY_TIMEOUT` | `10.0` | Timeout for MCP tool discovery (seconds) |
| `MCP_MAX_TOOL_COUNT` | `512` | Most tools accepted from one MCP server's discovery response |
| `MCP_MAX_TOOL_RESULT_BYTES` | `4194304` | Largest serialized result of one MCP tool call; a larger one is refused, never cut |
| `MCP_STDIO_ALLOWED_COMMANDS` | `npx,uvx,node,python,python3` | Commands a stdio MCP server definition may launch; the bundled runner accepts only exact `npx`/`uvx` launchers |
| `MCP_STDIO_ENABLE_DOCKER_RUNNER` | `false` | Enable Docker/OCI catalog entries only with a separately isolated external runner; the bundled runner never accepts OCI or a Docker socket |
| `MCP_USE_RUNNER` | `true` | Route stdio MCP transports through the runner sidecar instead of spawning in-process |
| `MCP_RUNNER_URL` | `http://mcp-runner:9090` | MCP runner sidecar endpoint (requires `MCP_RUNNER_SHARED_SECRET`) |
| `MCP_RUNNER_REQUEST_TIMEOUT` | `180.0` | Timeout for requests proxied through the runner (seconds) |
| `DOCKER_MCP_CATALOG_CACHE_TTL` | `3600` | MCP catalog cache TTL (seconds, shared across catalog providers) |
| `DOCKER_MCP_CONTAINER_MEMORY` | `512m` | Memory limit for containerized MCP servers |
| `DOCKER_MCP_CONTAINER_CPUS` | `1.0` | CPU limit for containerized MCP servers |
| `DOCKER_MCP_CONTAINER_PIDS_LIMIT` | `256` | Process limit for containerized MCP servers |
| `DOCKER_MCP_CONTAINER_HARDEN` | `true` | Apply no-new-privileges and capability-drop hardening to MCP containers |
| `SMITHERY_CATALOG_MAX_PAGES` | `100` | Maximum catalog pages fetched from the Smithery registry (requires `SMITHERY_API_KEY`) |
| `OFFICIAL_MCP_PROBE_TTL` | `604800` | Re-probe interval for Official Registry source URLs (seconds; default 7 days) |

## Web search

Used by the built-in web search tool when the selected model endpoint has no native search.

| Variable | Default | Description |
|----------|---------|-------------|
| `WEB_SEARCH_BACKEND` | `duckduckgo` | Search backend: `duckduckgo` or `tavily` (Tavily requires `TAVILY_API_KEY`) |
| `WEB_SEARCH_MAX_RESULTS` | `5` | Results returned per search |

## Voice and telephony

| Variable | Default | Description |
|----------|---------|-------------|
| `ASR_SERVICE_URL` | `http://localhost:8005` | Self-hosted speech-to-text service endpoint |
| `ASR_MODEL` | `mlx-community/Qwen3-ASR-0.6B-8bit` | Speech-to-text model identifier |
| `ASR_LANGUAGE` | `auto` | Transcription language (`auto` or a language name) |
| `ASR_TIMEOUT` | `120.0` | Transcription timeout (seconds; generous for first-time model download) |
| `TTS_BACKEND` | `openai` | Text-to-speech backend: `openai` (cloud) or `self_hosted` |
| `TTS_OPENAI_MODEL` | `gpt-realtime-2.1-mini` | OpenAI Realtime model used for speech generation |
| `TTS_OPENAI_VOICE` | `cedar` | OpenAI TTS voice |
| `TTS_OPENAI_SPEED` | `1.0` | Playback speed multiplier (0.25–1.5 for OpenAI Realtime) |
| `TTS_SERVICE_URL` | `http://localhost:8005` | Self-hosted TTS service endpoint |
| `TTS_SELF_HOSTED_MODEL` | `mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit` | Self-hosted TTS model identifier |
| `TTS_SELF_HOSTED_VOICE` | `Serena` | Self-hosted TTS voice |
| `TTS_SELF_HOSTED_LANGUAGE` | `German` | Self-hosted TTS language (`Auto` or a language name) |
| `TTS_TIMEOUT` | `120.0` | TTS request timeout (seconds) |
| `NOISE_SUPPRESSION_ENABLED` | `false` | Apply spectral-gating noise suppression before voice activity detection and transcription |
| `TELEPHONY_LOCAL_VAD_ENABLED` | `true` | Local voice-activity detection for mid-response barge-in on calls |
| `TELEPHONY_MAX_CALL_DURATION` | `3600` | Maximum phone call duration (seconds) |
| `TELEPHONY_UNSIGNED_WEBHOOKS_LOCAL_DEVELOPMENT` | `false` | Local development only: with `APP_ENV=dev` set explicitly, on an API reachable only privately, a FreeSWITCH or Vonage line without a signing secret takes unsigned call webhooks. No effect anywhere else, and never on a customer-managed or packaged installation; see [Telephony](/docs/channels/telephony#provider-and-credentials) |
| `TELEPHONY_AUDIO_DUMP_DIR` | (empty) | Diagnostic: dump per-call PCM streams to this directory (leave empty in production) |
| `TELEPHONY_PACER_VERBOSE_LOGGING` | `false` | Diagnostic: per-chunk audio pacing logs |
| `VOICE_PUBLIC_SESSIONS_PER_IP_PER_DAY` | `5` | Public voice demo: sessions allowed per IP per day; `0` switches the demo off |

## Agent memory

| Variable | Default | Description |
|----------|---------|-------------|
| `MEMORY_EXTRACTION_ENABLED` | `true` | Global switch for memory extraction from conversations |
| `MEMORY_EXTRACTION_MODEL` | `gpt-5-mini` | Model used for memory extraction |
| `MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS` | (unset) | Optional output cap for the extraction model |
| `MEMORY_FACT_TOKEN_BUDGET` | `800` | Token budget for recalled facts injected into a run |
| `MEMORY_EPISODE_TOKEN_BUDGET` | `400` | Token budget for recalled episodes injected into a run |
| `MEMORY_SESSION_TTL_HOURS` | `2` | Session window before memories are extracted. At least 1; with 0 the platform does not start. |
| `MEMORY_QDRANT_SCORE_THRESHOLD` | `0.3` | Minimum similarity for memory recall |

## Email and connections

Platform-level switches for the enterprise email service. The OAuth client credentials for Microsoft and Google connections (listed under secrets above) must be configured before connection flows work.

| Variable | Default | Description |
|----------|---------|-------------|
| `EMAIL_POLL_INTERVAL_SECONDS` | `15` | How often the scheduler looks for mailboxes due for a poll (seconds). Each mailbox has its own poll interval; it is never polled more often than this |
| `EMAIL_INBOUND_EML_TTL_DAYS` | `90` | Retention for stored inbound raw messages (days) |
| `EMAIL_MAX_ATTACHMENT_MB` | `25` | Fallback outbound attachment total and generated-attachment staging limit (MB) |
| `EMAIL_INBOUND_MAX_MB` | `50` | Maximum inbound message size (MB) |
| `EMAIL_INBOUND_MAX_PARTS` | `100` | Maximum MIME nodes per inbound message |
| `EMAIL_INBOUND_MAX_DECODED_MB` | `25` | Maximum combined decoded MIME payload size (MB) |
| `EMAIL_INBOUND_BODY_MAX_CHARS` | `32000` | Maximum retained characters per inbound body field |
| `EMAIL_DAILY_CAP_DEFAULT` | `1000` | Outbound email recipients per tenant per UTC day, where neither the sending mailbox nor the tenant sets a cap |
| `EMAIL_DMARC_DEFAULT_POLICY` | `drop_fail` | Default handling for inbound mail failing DMARC |
| `EMAIL_STAGING_GRACE_HOURS` | `24` | Grace period for staged attachments (hours) |
| `EMAIL_STAGING_ORPHAN_DAYS` | `14` | Cleanup age for orphaned staged attachments (days) |
| `MAIL_MESSAGE_ID_DOMAIN` | `cavelon.invalid` | Message-ID domain of a mailbox whose from address has no usable domain; every other send uses its from address's own domain |

## Authentication, sessions, and CORS

| Variable | Default | Description |
|----------|---------|-------------|
| `JWT_ACCESS_EXPIRE_MINUTES` | `15` | Admin access token lifetime |
| `JWT_REFRESH_EXPIRE_DAYS` | `7` | Admin refresh token lifetime |
| `END_USER_COOKIE_NAME` | `__chatflow_eu` | End-user session cookie name |
| `END_USER_COOKIE_MAX_AGE_DAYS` | `30` | End-user session lifetime (days) |
| `END_USER_COOKIE_SAME_SITE` | `none` | SameSite attribute (`none` required for cross-origin embeds) |
| `END_USER_COOKIE_SECURE` | `true` | Mark the end-user cookie Secure |
| `END_USER_EMBED_SESSION_TTL_SECONDS` | `3600` | Lifetime of the in-memory session a cross-site embed uses when the browser blocks third-party cookies (Safari) |
| `OTP_CODE_TTL_SECONDS` | `600` | Validity window for end-user sign-in codes |
| `OTP_DEV_LOG_CODES` | `false` | Log OTP codes (development only — never enable in production) |
| `TRUSTED_PROXY_HOPS` | `0` | Trusted reverse proxies for client IP resolution; 0 ignores X-Forwarded-For entirely. The chosen entry counts only as an IP address: a port is dropped, anything else falls back to the peer |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed origins |
| `CORS_METHODS` | `GET,POST,PUT,PATCH,DELETE,OPTIONS` | Comma-separated allowed methods |
| `CORS_HEADERS` | `Content-Type,Authorization,X-API-Key,X-Tenant-Id,X-Request-ID,X-End-User-Token,X-Record-Token,X-Chat-Session,X-End-User-Session,If-Match,Idempotency-Key` | Comma-separated allowed request headers |

End-user self-registration optionally verifies a captcha. It needs **both** `HCAPTCHA_SITE_KEY` (public — shipped to the widget so it can draw the challenge) and `HCAPTCHA_SECRET_KEY` (private — verifies the answer). With both empty, the default, no captcha is shown or required. With only one of the two set, the captcha is skipped and a warning is logged: a half-configured anti-abuse measure must not be able to take sign-in down, which is what setting the secret alone used to do.

## Storage, backups, and retention

| Variable | Default | Description |
|----------|---------|-------------|
| `OBJECT_STORAGE_ENDPOINT` | `localhost:3900` | S3-compatible object storage endpoint, the bundled Garage node in dev (credentials via `OBJECT_STORAGE_ACCESS_KEY`/`OBJECT_STORAGE_SECRET_KEY`; the historical `MINIO_*` names remain accepted aliases) |
| `OBJECT_STORAGE_BUCKET` | `chatbot-platform` | Object storage bucket |
| `OBJECT_STORAGE_SECURE` | `false` | Use TLS for object storage |
| `BACKUP_DIR` | `./backups` | Local directory for backup archives |
| `BACKUP_RETAIN_DAILY` | `7` | Daily backups retained |
| `BACKUP_RETAIN_WEEKLY` | `4` | Weekly backups retained |
| `BACKUP_RETAIN_MONTHLY` | `3` | Monthly backups retained |
| `BACKUP_TIMEOUT_SECONDS` | `14400` | How long one store's dump may run before the backup fails; a dump that writes nothing for 30 minutes is stopped regardless |
| `BACKUP_ENCRYPTION_PASSPHRASE` | (empty) | Required by the production Compose manifest and by backups outside dev/test, together with complete S3 configuration. Encrypts artifacts with AES-256-CBC/PBKDF2; preserve existing values on upgrades and keep separately for recovery. See [Backup, Restore & Disaster Recovery](/docs/administration/backup-and-restore). |
| `BACKUP_S3_BUCKET` | (empty) | S3 bucket required outside development/test; verify its failure domain separately |
| `BACKUP_S3_ENDPOINT` | (empty) | Required S3 host and optional port, without a scheme |
| `BACKUP_S3_ACCESS_KEY` | (empty) | Required by the production Compose secret manifest; dedicated backup access key, set via SOPS before rendering |
| `BACKUP_S3_SECRET_KEY` | (empty) | Required by the production Compose secret manifest; dedicated backup secret key, set via SOPS before rendering |
| `BACKUP_S3_SECURE` | `true` | Use TLS for off-host backup upload; `false` is only for an isolated S3 test fixture |
| `BACKUP_WEBHOOK_URL` | (empty) | Webhook notified about backup results |
| `CONVERSATION_RETENTION_DEFAULT_DAYS` | (unset) | Installation default for tenants that set no conversation period: positive days switch deletion on for them; `0` or unset leaves it off and conversations are kept. A tenant's own switch wins. |
| `MONGODB_DELETED_TTL_DAYS` | `30` | Days before soft-deleted documents are hard-deleted (0 disables cleanup). This is also the window in which a removed knowledge-base page can be restored without re-scraping. Lowering it, or going from `0` back to a number, deletes everything already older than the new period soon after the restart, for good. |
| `RECORD_RETENTION_ENABLED` | `false` | Activate newly introduced Postgres pruning. Existing explicit finite conversation policies remain active unless held. |
| `RETENTION_GLOBAL_LEGAL_HOLD` | `false` | Block Postgres record pruning, including legacy conversations, global audit and platform-user tokens. Also keeps original emails, the files of conversations and the records of connection use, database queries and searches. The MongoDB TTL of soft-deleted documents is unchanged. |
| `RETENTION_TRACE_DAYS` | `90` | Completed trace-tree eligibility after completion; active runs/spans and starred conversations are excluded. A tenant's own shorter conversation period applies to its conversation traces instead. |
| `RETENTION_AGENT_RUN_DAYS` | `90` | Terminal-run eligibility after completion; preserve live state, idempotency keys, pending delivery/storage and raw usage references. |
| `RETENTION_USAGE_DAYS` | `90` | Raw usage eligibility, 32–36500 days; archive acknowledgement and durable aggregates are required; current billing month is always retained. |
| `RETENTION_AUDIT_DAYS` | `365` | Audit event eligibility after creation; durable content-digest acknowledgement is required. |
| `RETENTION_AUDIT_OUTBOX_DAYS` | `30` | Delivered payload eligibility after acknowledgement; keep pending events and receipt dependencies until the corresponding audit row is pruned. |
| `RETENTION_EXPIRED_TOKEN_DAYS` | `7` | Grace period after token expiry, not revocation/consumption. Unexpired replay evidence remains. |
| `RETENTION_VISITOR_OFFER_DAYS` | `90` | Eligibility of the citation chips, offered files and guide cards the chat widget showed, after they were shown, 31–36500 days. Analytics counts what visitors used from these rows, so a longer Analytics window shows at most this period. |
| `RETENTION_BATCH_SIZE` | `100` | Maximum selected roots per data-class batch, 1–1000; invocation budgets can lower this. |
| `RETENTION_TENANTS_PER_SWEEP` | `10` | Maximum tenants visited per invocation, 1–100; the durable cursor advances across held/failed tenants. |
| `RETENTION_ARCHIVE_WEBHOOK_URL` | (empty) | HTTPS receiver for signed raw-record archives; matching digest and durable archive reference acknowledgement required before deletion. |
| `RETENTION_ARCHIVE_WEBHOOK_SECRET` | (empty) | **Secret** — HMAC-SHA256 signing key for raw-record archive requests. |

These periods define eligibility; they do not determine the legally required retention period. New Postgres pruning is disabled by default; the hosted platform has run with `RECORD_RETENTION_ENABLED=true` since 2026-09-13, which activates completed traces, terminal runs, expired tokens and (since #3427) the widget's visitor-offer counts, while raw usage and the audit log stay in place until an archive receiver is configured. Platform Owners can inspect effective periods, activation and holds under **Admin → Configure platform → Deployment → Record retention**. Conversations are deleted only where a tenant switched on deletion after its own period (Settings → Conversations, off by default) or the operator set `CONVERSATION_RETENTION_DEFAULT_DAYS`; otherwise they are kept. Financial ledgers and billing evidence remain protected, and the Postgres hold does not change the independent MongoDB TTL. Before activation, the data owner must choose the applicable periods and the external archive’s durability and lifetime. Keep archive credentials in the dedicated signing-secret field, never in the endpoint URL.

## Observability and alerting

| Variable | Default | Description |
|----------|---------|-------------|
| `PROMETHEUS_ENABLED` | `true` | Expose the Prometheus metrics endpoint |
| `PROMETHEUS_URL` | `http://prometheus:9090` | Prometheus server used by the dashboard's time-series views |
| `SENTRY_TRACES_SAMPLE_RATE` | `0.1` | Sentry performance trace sampling rate (`SENTRY_DSN` empty disables Sentry) |
| `SENTRY_ENVIRONMENT` | `development` | Environment tag on Sentry events |
| `NOTIFICATION_DEDUP_SECONDS` | `3600` | Suppress duplicate alerts within this window |
| `NOTIFICATION_EMAIL_FROM` | (empty) | Deployment input parsed into the canonical System Email sender address/base-name model (brand-derived when empty) |
| `NOTIFICATION_EMAIL_BACKEND` | (empty) | System Email backend: `resend` or `smtp`; empty auto-detects from configured credentials |
| `RESEND_WEBHOOK_SECRET` | (empty) | Secret used to authenticate Resend delivery/bounce callbacks |
| `SMTP_HOST` | (empty) | SMTP server for System Email |
| `SMTP_PORT` | `587` | SMTP port (587 STARTTLS, 465 SSL) |
| `SMTP_USER` | (empty) | SMTP username (password via `SMTP_PASSWORD`); leave both empty for a relay without authentication |
| `SMTP_USE_TLS` | `true` | Use STARTTLS for SMTP |
| `ALERTMANAGER_EMAIL_TO` | required in production Compose | External operations mailbox for direct warning/critical and resolved alerts. `none` for an installation that is to send no alert mail: alerts stay visible in Grafana |
| `ALERTMANAGER_EMAIL_FROM` | required in production Compose | Verified direct-alert sender address |
| `ALERTMANAGER_SMTP_SMARTHOST` | `smtp.resend.com:587` | Direct Alertmanager SMTP endpoint in `host:port` form |
| `ALERTMANAGER_SMTP_HELLO` | `localhost` | SMTP EHLO hostname; production should use the installation hostname |
| `ALERTMANAGER_SMTP_USERNAME` | `resend` | Direct Alertmanager SMTP username; `none` for a relay without authentication |
| `ALERTMANAGER_SMTP_REQUIRE_TLS` | `true` | Require TLS for direct Alertmanager mail |
| `DEADMAN_PING_URL` | empty; required only with the `deadman` Compose profile | Secret HTTPS success-ping URL for an externally hosted heartbeat receiver; must resolve only to public IPs and accept POST with a 2xx response |
| `DEADMAN_INTERVAL_SECONDS` | `60` | Monitoring-pipeline check and successful ping cadence (30–300 seconds) |
| `DEADMAN_TIMEOUT_SECONDS` | `10` | Per-call timeout for Prometheus, Alertmanager, and the external receiver (2–30 seconds) |
| `DEADMAN_MAX_AGE_SECONDS` | `180` | Age after which the last successful external ping makes the watchdog unhealthy (60–900 seconds) |

> [!NOTE]
> `NOTIFICATION_EMAIL_BACKEND`, `NOTIFICATION_EMAIL_FROM`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, and `SMTP_*` are System Email environment inputs. The From header is parsed into the one-address/per-class-name target model; there is no runtime single-header compatibility field. An administrator with `platform.system_email.manage` can override the sender at runtime under **Configure › System Email**—no redeploy. The page shows the effective environment-versus-runtime source under Advanced. Responder recipients, severity thresholds, and signed fallback endpoints are database-owned Incident routing configuration, not environment settings. Tenant Email Channels are separate agent/workflow transports and never override System Email. Follow [Set Up System Email and Incident Routing](/docs/tutorials/system-email-incident-routing).

> [!IMPORTANT]
> The `ALERTMANAGER_*` and `DEADMAN_*` values are deployment-only production Compose inputs, not Admin API settings. Alertmanager reuses `RESEND_API_KEY` as its SMTP password but otherwise bypasses System Email and the in-app Incident pipeline. The secret render derives a read-only, mode-`0444` Alertmanager-only file inside the mode-`0700` runtime directory instead of exposing the complete runtime secret environment. The external dead-man service is off unless the active deployment profile includes `deadman`; a non-empty SOPS-held URL derives its own scoped file, while an absent value removes that file. After changing either receiver, recreate the monitoring services and run the operator `make monitoring-health` check.

## Branding and white-labeling

One variable rebrands the product; the rest refine details. The dashboard reads brand settings at runtime, so no image rebuild is needed for text/config changes. Restart/recreate API, Celery, and admin so the live endpoint and the admin's API-outage fallback agree. Static logo/favicon files baked into the admin image still require a new image.

| Variable | Default | Description |
|----------|---------|-------------|
| `BRAND_NAME` | `Cavelon` | Product name shown across the UI and emails |
| `BRAND_LEGAL_NAME` | (empty) | Legal entity for footers and imprint; falls back to the brand name |
| `BRAND_LEGAL_ADDRESS` | (empty) | Public legal/imprint address for a white-label instance |
| `BRAND_LEGAL_EMAIL` | (empty) | Public legal contact; falls back to the support address |
| `BRAND_SUPPORT_EMAIL` | (empty) | Support address shown in the UI and emails |
| `BRAND_SUPPORT_COMPANY_NAME` | (empty) | Support operator label; falls back to the legal/company name |
| `BRAND_EMAIL_DOMAIN` | `chatflow.app` | Domain for default from-addresses |
| `BRAND_PRIMARY_COLOR` | `#FF6247` | UI accent color |
| `BRAND_LOGO_DIR` | `/brand` | Public path prefix for logo assets |
| `BRAND_LOGO_BASENAME` | `graphcommand` | Base filename for the logo asset set |
| `BRAND_FAVICON_PATH` | `/favicon.ico` | Favicon path |
| `BRAND_TAGLINE` | `Multi-agent AI platform` | Meta description and marketing tagline |
| `BRAND_ACADEMY_NAME` | (empty) | Academy display name; defaults to `Cavelon Academy` |
| `BRAND_PLATFORM_PUBLISHER_NAME` | (empty) | Publisher label for platform-owned catalog entries |
| `BRAND_OAUTH_CLIENT_NAME` | (empty) | Display name used for dynamic OAuth client registration |
| `BRAND_DOCUMENTATION_NAME` | (empty) | In-app documentation title |
| `BRAND_DOWNLOAD_SLUG` | (derived) | Filesystem-safe prefix for generated downloads |
| `BRAND_VENDOR_NAME` | `Goodguys` | Contractual/licensing vendor identity, separate from the instance brand |
| `BRAND_INSTANCE_MODE` | `auto` | `vendor`, `white_label`, or automatic mode based on `BRAND_NAME` |
| `UTM_SOURCE` | `chatflow` | Campaign source slug used only when a tenant explicitly enables answer-link attribution; citations/source URLs and existing `utm_source` values are never changed |

## Billing and canaries

`BILLING_V03_ENABLED` ships `true` as the deployment emergency mutation ceiling for the manual snapshot-backed document MVP. It does not activate Billing: the instance-wide `disabled|preview|live` runtime posture is stored in Postgres, starts `disabled`, and is managed under **Platform Defaults → Billing runtime**. When the emergency ceiling is changed to `false`, configured `preview` or `live` resolves to read-only `preview`; configured `disabled` resolves to fully disabled only while no issued document exists. Processing-Step metering, Usage & Costs, Runs, audit exports, and an existing legal archive remain available as applicable. `BILLING_V03_STRIPE_ENABLED` is reserved and fixed to `false` because no adapter exists.

| Variable | Default | Description |
|----------|---------|-------------|
| `BILLING_V03_ENABLED` | `true` | Shipped-on emergency ceiling for v0.3 financial mutations. Runtime still starts `disabled`; use `false` only as the archive-safe deployment emergency stop. |
| `BILLING_V03_STRIPE_ENABLED` | `false` | Reserved and structurally fixed to `false`; no v0.3 Stripe adapter exists. |
| `NEW_TENANT_MONTHLY_ALLOCATION` | `100000000` | The platform's monthly token allocation a new tenant gets, for inference and for ingestion alike; `0` gives none. It counts only tokens the platform pays for, never those on a tenant's own model keys. The installer sets `0` on a customer-run instance, and an update adds `0` only where the key is missing, never over your value. Existing tenants keep theirs; change one under Settings › Limits. |
| `E2E_CANARY_ENABLED` | `false` | Enable superadmin-only canary endpoints, restricted to isolated test tenants |
| `ACADEMY_SELF_ENROLL_ENABLED` | `true` | Compatibility switch for the learner's **Start the course** action. An active direct Academy grant is always required. |
| `ACADEMY_RESTRICTED` | `false` | Deprecated compatibility setting. Academy access is now always controlled by direct grants under **Platform → Academy learners**. |
| `ACADEMY_EVERGREEN_ACCESS` | `false` | Deprecated; ignored for new grants. New learners receive a direct, cohort-free enrollment. |
| `ACADEMY_ALPENDESK_BASE_URL` | `http://localhost:8090` | AlpenDesk mock base URL (Modules 1–2 and later). Hosted and shared instances require a public HTTPS endpoint that passes the SSRF guard; localhost requires `ACADEMY_ALPENDESK_ALLOW_PRIVATE_ROUTE=true` (preferred for this one route) or an exact `API_REQUEST_PRIVATE_ALLOWLIST` host on an isolated development instance. |
| `ACADEMY_ALPENDESK_ALLOW_PRIVATE_ROUTE` | `false` | Permit the configured AlpenDesk URL to resolve to a private reverse-proxy peer, but only for Academy sandbox webhook calls under that exact base path. This does not enable global private-network egress. It is also the switch that lets an automated test-suite run really call that one URL: suite runs otherwise make every webhook tool inert, which left Academy Challenge 3 ungradeable. Nothing else is excepted — other hosts, other tenants, other tool types and other run kinds stay suppressed. |
| `ACADEMY_MCP_URL_TEMPLATE` | (empty) | Optional Module 6 MCP endpoint template with `{learner}` or `{tenant_slug}`. Use a public HTTPS tunnel/router for hosted and shared instances. |
| `ACADEMY_DEFAULT_COHORT_SLUG` | (empty) | Deprecated compatibility setting for historical cohort API calls; not used by new direct enrollments. |

## Licensing

These apply only to customer-managed instances (`DEPLOYMENT_MODE=customer_managed`); in hosted mode they are inert. See [License & Usage Statements](/docs/administration/license) for the state model and what the license does and does not enforce.

| Variable | Default | Description |
|----------|---------|-------------|
| `LICENSE_FILE_PATH` | (empty) | Optional path to a vendor-issued `license.json` imported at startup. Only replaces the installed license when it verifies and carries a newer issue date, so it is safe to leave configured permanently; uploading in the admin UI is the other install path |
| `LICENSE_VENDOR_PUBLIC_KEYS` | (empty) | Comma-separated extra vendor Ed25519 public keys (base64) accepted for license signatures, extending the keys built into the release; used for vendor key rotation |
| `LICENSE_EXPIRY_WARN_DAYS` | `30` | Days before license expiry at which the license state becomes `expiring_soon` and the dashboard starts warning |

## Source-declared knowledge bases

A corpus an external system keeps in step is configured per tenant, not per
environment — the values below live in tenant settings, so two tenants can point
at different systems on one installation. Manage them in **Settings › Memory &
documents › KB Order** or through the dedicated
`GET`/`PATCH /api/v1/knowledge-bases/order-settings` and profile-document
routes ([Order profile and tool API](/docs/reference/kb-management-api#order-profile-and-tool-api)).
See [Keep a knowledge base in step with a source system](/docs/tutorials/keep-a-knowledge-base-in-step-with-a-source-system)
for the end-to-end flow and
[Knowledge-base order limits](/docs/reference/limits-and-quotas#knowledge-base-order-limits)
for the installation environment variables (`KB_ORDER_*`, `METADATA_*`,
`AKT_REGISTER_BUSY_INTERVAL_SECONDS`) that bound orders and preparation.

| Setting | Shape | What it does |
|---|---|---|
| `kb_orders.default_profile` | Configured order-profile slug | Used when the first full order names no `profile`. Creating a collection without either choice returns `422 profile_required`. An existing collection uses its stored profile |
| `kb_orders.retrieval_sources` | name → `https://…` | Where documents may be fetched from. An order selects one of these; it can never supply its own |
| `kb_orders.callback_targets` | name → `https://…` | Where terminal notifications may be delivered. An order names the **key**, never a URL |
| `callback_secrets` (stored in `webhook_secrets["kb_order_callback:<target>"]`) | write-only plain string on `PATCH /order-settings` (encrypted at rest) | The HMAC-SHA256 secret for that target (`GET /order-settings` reports only boolean `callback_secrets_set`). Without it nothing is delivered (`outcome="unroutable"`) — an unsigned notification is one the receiver cannot tell from a forged one |
| `rate_limits.kb_orders` | requests per minute | Optional, and only lowers: the order resource is also charged to the tenant's admin write limit, so this holds it below that limit and never above. Without it the admin write limit applies. To raise order throughput, raise the admin write limit. Set it with `PATCH /api/v1/tenants/current/rate-limits` |

Both destination maps are allowlists, and that is their whole purpose. An order
free to name its own retrieval host would decide where this installation
connects; a callback free to name its own URL would turn a signed notification
into an open relay carrying your own HMAC.

The **Knowledge base orders** flag is resolved per tenant and defaults to off.
An otherwise admissible request to a by-reference order, handover,
preparation, or privacy-register endpoint gets `404` if it reaches the
disabled flag check. Order history, profile CRUD/schema/settings routes, and
`/api/v1/meta/capabilities`
remain available even while the flag is off.

## Related

- [Model registry](/docs/administration/model-registry) — per-tenant model and provider configuration that builds on these platform defaults.
- [Knowledge bases](/docs/concepts/knowledge-bases) — how the retrieval, chunking, and ingestion settings above shape answers.
