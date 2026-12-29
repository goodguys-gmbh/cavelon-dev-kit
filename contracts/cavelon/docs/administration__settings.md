# Settings

> A section-by-section tour of tenant Settings — models and retrieval, memory and documents, limits and usage, and security and access

The Settings workspace is where you configure how your tenant behaves outside of any single agent: the models it answers with, its memory and document rules, conversation retention, backups, the limits it runs under, the credentials that let clients reach your bot, the secrets your tools use, and tenant security policy. It lives at [/settings](/settings), a row of the navigation's **Admin** group.

Settings is tenant-scoped and two levels deep: the page title on top, then the list of sections on the left and one open section beside it. There is no tab row, and nothing splits into sub-tabs. The sections are grouped by what changes for whom, and each group states its scope once, above the open section, instead of repeating it on every field. Which groups and sections you see depends on your permissions. Personal password and MFA controls are not tenant settings: every authenticated Platform User manages those from the user menu under [Account security](/account/security).

> [!NOTE]
> A few controls described as Settings tabs in older guides have moved. Agent rules, approvals, and runtime evidence are now first-class pages under **Governance**. Live service health and cache tuning are platform-operator surfaces, and dashboard RBAC is documented in [Access Control and RBAC](/docs/administration/access-control-rbac).

## The groups at a glance

Four groups, in page order, and the sections under them.

| Group | Section | What it holds |
|-------|---------|---------------|
| Models & retrieval | Model roles | The generative and voice model registry, and which model each system role resolves to |
| Models & retrieval | Retrieval | The embedding model, the reranker, and the retrieval pipeline this tenant searches with |
| Memory & documents | Memory | The agent memory system — extraction, limits, episodes, retention |
| Memory & documents | Experience | Whether agents in a workflow learn from the runs a person corrected, the limits for it, and which model reads those runs |
| Memory & documents | Documents | Default upload and document-processing behavior for new knowledge bases |
| Memory & documents | Conversations | Conversation retention, [client-metadata privacy](/docs/administration/privacy-configuration#control-client-metadata-capture), and answer-link attribution |
| Memory & documents | Backups | Point-in-time snapshots of the tenant configuration, and the way back to one |
| Memory & documents | KB Order | Lets a source system declare what a knowledge base holds and keep it in step. Three parts on one page: the connection to the source system (allowed retrieval sources, signed callback targets with write-only secrets, and API-key readiness), the tenant's sign-in gate and profile list (create an empty profile with the preset `key_statements` catch-all list or copy an existing one, set the default profile and fallback chat), and the selected profile editor with three tabs (**Steps** for the nine fixed preparation steps and **Use** block, **JSON** for the synced profile document, and **Data and tools** for storage and tool reference) plus **Apply schema to existing corpora**. See [Ordered knowledge bases](/docs/concepts/kb-orders) |
| Limits & usage | Limits | The quotas this tenant runs under, and the usage measured against them |
| Security & access | API Keys | Keys that let programmatic clients act as this tenant, with their scopes |
| Security & access | Secrets | Encrypted secrets and plain tenant variables that prompts, tools and webhooks reference |
| Security & access | Databases | Live database connections and the queries agents call as tools, read queries and, where the tenant allows them, write queries; set up by the tenant Owner, readable by the Builder and Observer roles. Only on instances where the database connector is switched on. See [Database Connectors](/docs/administration/database-connectors) |
| Security & access | Support access | Time-boxed vendor access to this tenant — customer-managed deployments only |
| Security & access | Sign-in & security | How members sign in to the selected tenant (password, company account, email link), the company account's connection, and the MFA enforcement policy with its enrollment coverage |
| Security & access | Usage dashboards | Who sees which Usage dashboard, which opens first for each role, and the tabs someone with a role sees; for whoever arranges solutions' pages for everyone (Owner, Builder). See [Usage dashboard](/docs/concepts/usage-mode#who-sees-which-dashboard) |

Each group states its scope once, above the open section, and these are the sentences the page prints:

- **Models & retrieval** — whole tenant; every solution answers with these models. The embedding model and the reranker follow the platform's choice until this tenant overrides them.
- **Memory & documents** — whole tenant; one memory, one set of document rules and one retention period for every solution.
- **Limits & usage** — whole tenant. This tenant sets its own spending limits; the platform or the plan sets the rest.
- **Security & access** — whole tenant. Personal sign-in and MFA enrollment follow the Platform User, under Account security.

Opening a section changes `?tab=` and nothing else, so older bookmarks still land where they meant to. Two of them leave the page: `?tab=team` goes to [People](/people) and `?tab=account` to [Account security](/account/security). Chat User sign-in is a third — Enterprise SSO and Email OTP are no longer configured here at all, and the complete workflow lives on **Library › Audience**, under its **Sign-in** tab.

## API keys

API keys authenticate programmatic and embedded clients — the chat widget, voice, server-to-server calls, and knowledge-base automation. You manage them in **Security & access › API Keys**. Each key is created with one or more scopes that bound what it can do:

| Scope | Grants |
|-------|--------|
| `chat` | Chat, widget, voice, and conversations |
| `knowledge_base` | Knowledge-base and document management, scraping |
| `admin` | Full tenant access — includes chat, knowledge base, and all configuration |

Keys are shown in full only once, at creation. Store the value immediately; afterward only a masked prefix is displayed. For the full authentication model — key hashing, scope enforcement, JWT for the dashboard, and admin roles — see [API keys and authentication](/docs/administration/api-keys-and-auth).

> [!TIP]
> Ready-to-use integration guides with copy-paste examples are available in [Chat API](/docs/channels/chat-api) and [KB Management API](/docs/reference/kb-management-api).

## Governance moved out of Settings

Open **Action permissions** to control what agents may *do* in connected systems. **Policy approvals** is the work queue for held actions, and the **Action log** is the runtime evidence feed. These jobs have their own pages and move into the current role's workflow group, so consequential decisions and evidence are not hidden among general tenant settings.

This is distinct from dashboard RBAC, which controls which admin members can see or change dashboard and API administration surfaces. For dashboard roles, see [Access Control and RBAC](/docs/administration/access-control-rbac). For the full action-governance model — targets, the principal axis (everyone, a group, or an end user), and how approvals behave — see [Governance and action permissions](/docs/administration/governance).

## Backups and export

**Memory & documents › Backups** captures point-in-time snapshots of your tenant *configuration*. A snapshot includes your harnesses, agents, pipeline nodes, triggers, tools, skills, guardrails, persona, document settings, model registry, voice, and telephony — everything that defines how your tenant behaves. It does **not** include knowledge-base content (documents and embeddings); those are ground truth elsewhere and are rebuilt, not snapshotted.

You can:

- Create a labeled snapshot (for example, "Pre-launch config" or "Before tool refactor").
- Browse snapshot history with per-snapshot scope, source action, and agent/tool counts.
- Download any snapshot as JSON for offline storage or transfer to another tenant.
- Download the live configuration directly as JSON without first creating a snapshot — useful for moving a tenant between environments.
- Restore a snapshot to roll configuration back.
- Delete snapshots you no longer need.

> [!IMPORTANT]
> Secrets are stripped from every download. An exported snapshot never contains your stored secret values, so you must re-enter secrets after restoring into a different tenant or environment.

> [!WARNING]
> Restoring a full-configuration snapshot replaces all configuration for the tenant — every harness, plus persona, tools, guardrails, model registry, telephony, and more. Take a fresh snapshot first if you want a known-good fallback.

Cross-tenant restore and the operational, infrastructure-level *database* backups (automated daily schedules with retention) are separate concerns. For tenant configuration management and cross-tenant moves, see [Tenants](/docs/administration/tenants); for database backups, encryption, and restores, see [Backup, Restore & Disaster Recovery](/docs/administration/backup-and-restore).

## Limits, usage, and support access

**Limits & usage › Limits** shows every limit with this month's usage beside it, in four groups: **Your spending limits** (monthly AI tokens and Processing Steps, which a Tenant Owner sets with `settings.manage` and which count the workspace's own model keys too), **Platform allocation** (tokens the platform pays for, shown only where the platform hands one out), **Capacity** (knowledge bases, documents, storage, agents and tools, read-only with **Set by your plan** under Processing-Step terms) and **Throughput**, collapsed (concurrent runs, parallel metadata extractions, database connections and queries). Each monthly limit is an explicit choice of **No limit** or **Limit**. Users with `usage.view` or `limits.view` can read the current state. Changing the platform limits requires `limits.manage`, which is a platform administration permission. The one exception is the platform's AI token allocation: a Tenant Owner changes it with `limits.inference_budget.manage`, up to what the operator gave. Tenant Owners see the other platform limits read-only. See [Limits and Quotas](/docs/reference/limits-and-quotas#monthly-token-budgets). Builders and Analysts see all of them read-only: a Builder plans a solution within the tenant's quotas, and the dev-kit reads them with the Builder's token. More limits that apply to the tenant are on the page [Limits](/docs/reference/limits-and-quotas#the-limits-page), where your role can also change what it may.

In customer-managed deployments, **Security & access** carries a further row, **Support access**. This is the Break-glass UI. Vendor Support requests access from **Configure › Support access** in Platform mode with a reason, a scope and an access window, and a Tenant Owner approves a request for their own tenant (an instance request needs a Platform Owner); the window starts at approval. A Tenant Owner can also create a time-boxed grant for their own tenant directly, optionally restrict allowed API paths, and revoke a request or grant early. Only a Platform Owner can choose instance scope. Hosted deployments do not show this row because Goodguys is already the platform operator there. See [Access Control and RBAC](/docs/administration/access-control-rbac#break-glass-support-access).

## Secrets

**Security & access › Secrets** stores the credentials your webhook tools and registered models reference without ever embedding the raw value in a tool definition. Two kinds of values live here:

- **Secrets** are encrypted at rest and referenced with `{{secret:key_name}}`. Existing values stay encrypted unless you replace them — enter a new value to rotate.
- **Variables** are plain (non-secret) configuration referenced with `{{var:name}}`.

The platform resolves these references server-side when it builds the tool for a run, so the secret value never appears in the tool config, in snapshots, or in exports.

```json
{
  "method": "POST",
  "url": "https://api.example.com/v1/bookings",
  "headers": {
    "Authorization": "Bearer {{secret:booking_api_key}}",
    "X-Region": "{{var:default_region}}"
  }
}
```

To wire one up: add the key and value in **Security & access › Secrets**, then reference it from the webhook tool's URL, header values, request body, or query values. See [Webhook definition](/docs/reference/webhook-definition) for the full set of template placeholders, and [Connections](/docs/concepts/connections) for OAuth-based service access that does not use static secrets.

### Through the API

Scripts and coding agents reach the same values one name at a time. Each route accepts a dashboard session, a personal access token or a tenant API key with the `admin` scope, and acts in that caller's tenant.

| Route | What it does |
|---|---|
| `GET /api/v1/variables`, `GET /api/v1/variables/{name}` | Lists or reads variables with their values |
| `PUT /api/v1/variables/{name}` with `{"value": "…"}` | Creates or replaces a variable |
| `DELETE /api/v1/variables/{name}` | Removes a variable |
| `GET /api/v1/secrets`, `GET /api/v1/secrets/{name}` | Lists secret names with their `status` (`set` or `not_set`) and `changed_at`; never a value |
| `PUT /api/v1/secrets/{name}` with `{"value": "…"}` | Sets or replaces a secret value; the response carries only its status |
| `DELETE /api/v1/secrets/{name}` | Removes a secret value |

`GET /api/v1/variables/{name}` and `PUT` answer with an `ETag` for the variable's value. A `PUT` may name the state it expects with a standard precondition, checked while the tenant's settings are locked:

- `If-None-Match: *` creates only: when the variable already exists, nothing is written.
- `If-Match: <ETag>` replaces only the value that `ETag` was read with; `If-Match: *` replaces only an existing variable.

A failed precondition is refused with `412` and the code `precondition_failed`: read the variable again and decide on its current value. A `PUT` without these headers creates or replaces as before.

Setting or deleting a secret needs a person, signed in to the Settings panel. A personal access token or a tenant API key may list the names but is refused with `403` and the code `secret_needs_a_person`. Responses, logs and the audit entry carry the secret's name, never its value; the audit entry names the person.

A solution package names what it needs in `required_secrets` and `required_variables`, each a list of `{"name": "…", "description": "…"}`. The [import preview](/docs/concepts/agent-graph) lists every declared or referenced name the target has not set, and after the import the secrets list shows each declared secret as `not_set` until someone sets it. An export carries the declarations on, never a value: an export of the whole tenant carries all of them, and an export of one solution carries those its package declared plus every stored declaration the solution names as `{{secret:…}}` or `{{var:…}}`, so pulling a solution and applying it elsewhere keeps them.

## Databases

**Security & access › Databases** lists the live database connections of this tenant and the queries agents run against them. The tenant Owner sets both up, sets the passwords and runs tests; the other roles that see tools read them, SQL included, and Builders assign the query tools to agents. Each query is a tool on the [Tools](/tools) page. The whole workflow is in [Database Connectors](/docs/administration/database-connectors).

## Client certificates

When a partner requires a client certificate for its entire HTTPS host, upload the tenant's identity before discovering its schema or MCP tools.

1. Select the tenant in Admin. Under **Settings → Security & access → Secrets**, open **Client certificates**. You can also [open Client certificates directly](/settings/client-certificates).
2. Choose a stable name such as `partner_register`. Names accept 1–128 ASCII letters, digits, underscores, dots or hyphens. Enter each allowed destination host, separated by a comma or whitespace. For `https://register.example.org/v1`, enter `register.example.org`. Use exact hosts and write internationalized domains in punycode.
3. Choose **PEM chain and private key** and upload the leaf certificate first, followed by its issuing chain, with the matching private key in a separate file. Enter the passphrase for an encrypted key. For **PKCS#12 bundle**, upload the bundle and enter its passphrase.
4. Select **Save certificate**. Open the saved name and compare its SHA-256 fingerprint with the one supplied by the partner. The detail also shows the subject, issuer and serial number.

Enter the saved name in **Client certificate name (optional)** for each consumer. In a solution package the references have these paths.

| Consumer | Package field | When the identity is used |
|---|---|---|
| Webhook tool | `tools[].webhook_config.client_certificate` | Schema discovery and calls to the configured endpoint |
| Remote MCP connection | `tools[].webhook_config.client_certificate` | Tool discovery and calls over SSE or Streamable HTTP |
| Trigger webhook callback | `registry_entities.triggers[].config.output.client_certificate` | Delivery to the configured callback URL |

An orchestration **Output** node in webhook callback mode uses the same sender. Its package field is `registry_entities.orchestration_nodes[].config.delivery.client_certificate`. If the callback URL is set directly on `config`, use `registry_entities.orchestration_nodes[].config.client_certificate` alongside it.

Use a literal name in each field. Every request must use HTTPS and an allowed destination host, including each redirect the client follows. The instance's network restrictions also apply. If the partner requires an HTTP credential as well, keep its existing callback or tool authentication configuration.

The list shows **Expires within 30 days** as the earliest expiry in the supplied chain approaches. Select **Rotate certificate**, verify the allowed hosts, upload the replacement under the same name and save. New requests use the replacement. Run discovery or a callback and compare the saved fingerprint to confirm the rotation.

Upload and rotation require a signed-in person with permission to manage secrets or settings. Platform operators must select the tenant in Admin. Suspended and inactive tenants must be reactivated before a certificate can be uploaded or rotated. The private key is write-only. Packages carry the identity name and require package format level 6. When importing into another tenant, preview lists a missing identity under `target_needs.client_certificates`. Upload it in the target tenant and preview again.

## Runtime defaults

Several knobs govern retrieval, agent execution, and conversation history. These are **platform-wide defaults** set through environment variables, not per-tenant Settings fields — but they are the baseline that per-knowledge-base and per-agent overrides refine, so it helps to know the shape of them.

Retrieval defaults (overridable per knowledge base in its **Setup › Settings** section):

| Setting | Default | Meaning |
|---------|---------|---------|
| Top K | 100 | Chunks pulled from hybrid search |
| Rerank candidates | 100 | Candidates sent to the reranker |
| Rerank top K | 15 | Final chunks placed in agent context |
| Score threshold | 0.0 | Minimum hybrid-search score |
| Rerank score threshold | 0.0 | Minimum reranker score |

Agent execution defaults (overridable per agent):

| Setting | Default | Meaning |
|---------|---------|---------|
| Max turns | 25 (the platform's `AGENT_MAX_TURNS`) | Reasoning loops per request |
| Max output tokens | per the model's registry entry | Response length ceiling |
| New-agent model | the model registry's Agent Default role | Model assigned to a freshly created agent |

Conversation-history defaults:

| Setting | Default | Meaning |
|---------|---------|---------|
| History token budget | 8000 | Tokens of history loaded into context |
| History max messages | 50 | Messages loaded for context |
| Chat message max length | 32000 | Characters allowed in one user message |

A per-agent history budget overrides the tenant default, which overrides the global default. When a conversation outgrows its budget, older turns are folded into a rolling summary rather than dropped, so long sessions keep their high-level context. The summary is generated by the registry's utility model after each response, so it adds no user-visible latency.

> [!NOTE]
> The new-agent model and the history-summary model resolve through the model registry by role, not a hardcoded model name. To change which model is used, reassign the role in **Models & retrieval › Model roles** — see [Model registry](/docs/administration/model-registry).

For the exact variable names, defaults, and tuning guidance behind every value above, see [Configuration reference](/docs/reference/configuration). Retrieval-specific tuning has its own page at [Retrieval parameters](/docs/reference/retrieval-parameters).

## Cache management

The platform keeps several in-memory caches so it does not rebuild work on every request. The most relevant tenant-facing cache is the **agent-graph cache**: it holds your compiled agent graph (agents, tools, handoffs) so chat requests do not recompile it each time.

You rarely need to touch it. Saving an agent, tool, or persona change invalidates the cache automatically, and it expires on its own a short while after the last change, so edits take effect without manual action.

> [!NOTE]
> Live cache utilization, manual invalidation, and runtime tuning of the agent-graph, MCP-connection, and structured-knowledge-base caches are platform-operator surfaces (Operations → Cache), not tenant Settings sections. Runtime cache tuning there is ephemeral — it resets on restart. To persist cache sizing, change the corresponding environment variables. See [Operations](/docs/administration/operations) and the cache section of [Configuration reference](/docs/reference/configuration).

## Agent memory

**Memory & documents › Memory** configures the agent memory system for your tenant — the facts and conversation episodes your agents remember about a contact across sessions. Memory is off by default; this section is the master switch and the place to tune extraction, capacity, and retention.

Core controls include the enable toggle, the extraction mode (auto, conservative, or manual), and the extraction model. Capacity and context budgets cap how many facts and episodes are kept per contact and how many tokens of each are injected into agent context. Retention sets how long entries live before they are auto-archived (30, 90, 180, 365 days, or never). The extraction model defaults to the registry's utility model when you leave it unset.

Per-agent memory scope (full, facts-only, or none) and category filtering are configured on each agent, not here. For the full memory model — what gets extracted, how episodes form, per-agent scope, and the Memory Explorer — see [Memory](/docs/concepts/memory).

## Experience

**Memory & documents › Experience** decides whether this tenant's agents may learn from their finished runs. It is off by default. With **Agents may learn from their runs** on, an agent whose own switch is on (**Learn from earlier runs** on its **Memory** tab) turns a run a person corrected into a proposed insight. Nothing reaches an agent before a person has released it.

The section holds two limits: **Corrected runs read per agent and day** (50 by default; each costs one model call) and **Show an insight after** (1 by default; with 2, a lesson appears only once a second run shows it). It also names the model that reads the corrected runs, which is the tenant's **Utility (Smart)** role. For what becomes an insight, who releases it and what protects personal data, see [Experience](/docs/concepts/experience).

## Sign-in & security and personal account security

**Security & access › Sign-in & security** holds the selected tenant's sign-in methods and its multi-factor-authentication policy. Password, company account and email link each have a switch; **Company account only** turns the other two off. The page refuses a change that leaves no working way in, or none for you, and says so before you save; see [Dashboard Single Sign-On](/docs/administration/dashboard-sso#choose-how-members-sign-in). The MFA policy controls whether MFA is optional, required for privileged tenant roles, or required for everyone with tenant access. Its coverage action opens [People](/people?filter=mfa_off), where the list is scoped to the selected tenant.

Your own password and MFA enrollment follow your Platform User across every tenant. Open the user menu and choose **Account security**, or go directly to [/account/security](/account/security). Older links to `/settings?tab=account` redirect there.

Managing *other* dashboard identities is also not in Settings. Global roles, lifecycle, password/MFA recovery, and Academy grants live under **Platform → Platform Users** or **Platform → Academy learners**. Tenant roles and invitations live under [People](/people).

For multi-factor enrollment and policy detail see [Two-factor authentication](/docs/administration/two-factor-auth); for the audit trail see [Audit log](/docs/administration/audit-log).

## Retrieval models

**Models & retrieval › Retrieval** holds the effective **retrieval embedding** and
**reranker** policy. It is a section of its own now, beside **Model roles** rather
than stacked above the registry on one screen. Both can inherit the Platform
default or use a tested tenant override. The supported providers are
Cavelon self-hosted, Cohere, and external vLLM.

Reranker changes become active after a provider contract test. Embedding changes
create a candidate and require a verified shadow-index migration before the
query model and active Qdrant generation switch together. See [Retrieval
Models](/docs/administration/retrieval-models) for the complete workflow.

## Related pages

- [Configuration reference](/docs/reference/configuration) — every environment variable, with defaults
- [Model registry](/docs/administration/model-registry) — registering generative and voice models and assigning their roles
- [Retrieval models](/docs/administration/retrieval-models) — embedding, reranker, inheritance, migration, and rollback
- [API keys and authentication](/docs/administration/api-keys-and-auth) — the full auth model and admin roles
- [Memory](/docs/concepts/memory) — the agent memory system in depth
- [Governance and action permissions](/docs/administration/governance) — action rules, policy approvals, and runtime evidence
