# API Keys and Authentication

> How the platform authenticates programmatic clients with scoped API keys and the admin dashboard with JWT cookies, plus tenant context and rate limits

The platform has two ways to prove who is calling it. Programmatic clients — chat widgets, ingestion pipelines, internal scripts — authenticate with **API keys**. The Admin Dashboard authenticates a Platform User with short-lived **JWT tokens** in httpOnly cookies. API keys always belong to one tenant. A dashboard session may instead be in Platform mode with no tenant, or in Tenant mode with one explicitly selected tenant.

Keep this layer separate from Chat User identity. API keys and Platform User JWTs answer "which integration or dashboard operator is allowed to use the platform." The person typing into a chat widget is identified by a different mechanism entirely — see [Chat User authentication](/docs/channels/end-user-auth). This page is about platform and tenant administration access.

A Platform User can also create a **personal access token** (`cvpat_…`) for their own scripts and the dev-kit. It acts as that person, capped by a ceiling, rather than as the tenant; see [Personal access tokens](/docs/administration/personal-access-tokens).

## API keys

API keys are the primary credential for chat clients and integrations. Each key belongs to one tenant and carries one or more scopes.

### Key format

A key looks like `cbp_` followed by a long random token, for example `cbp_PI9qcq2kj_dCzq8AbCdEf...`. The `cbp_` prefix makes keys easy to recognize and filter in logs and source scanners.

Three properties matter for security:

- Keys are stored only as a **SHA-256 hash** — the raw key is never written to the database and cannot be recovered.
- A short **prefix** (the first 12 characters) is stored alongside the hash so lookups stay fast without exposing the secret.
- The full key is shown **exactly once**, at creation.

### Scopes

Every key carries one or more scopes, and scope enforcement is strict: a request to an endpoint outside the key's granted scopes is rejected with `403 Forbidden`. There is no partial access or graceful degradation.

`admin` includes `knowledge_base` and `chat`, which are separate from each other: a `knowledge_base` key cannot chat, and a `chat` key cannot manage documents. `knowledge_base` in turn includes `knowledge_bases.read`. The table also lists the scopes that follow separate rules.

| Scope | Grants access to |
|-------|------------------|
| framework.search.read | [Search selected knowledge bases](/docs/reference/framework-search) with a dedicated expiring key and a signed reader token. |
| framework.tools.doc2md, framework.tools.ocr | [Convert a document or scan](/docs/reference/framework-tools). Each tool requires its own expiring key. |
| framework.orders.write | [Submit and inspect deliveries](/docs/reference/framework-orders) for the bound service, source, order profile and external references. The tenant must offer knowledge base orders. |
| framework.runs.read | [Read existing Solution runs and published artifacts](/docs/reference/framework-runs) with an expiring key bound to the Solution and a signed Solution user assertion. |
| chat | Chat and widget endpoints, voice tokens and sessions, and conversation management (`/api/v1/chat`, `/api/v1/widget`, `/api/v1/conversations`, `/api/v1/voice/*`, `/api/v1/realtime/*`, and the end-user self-service routes) |
| knowledge_base | Knowledge base and document management, and scraping (`/api/v1/knowledge-bases`, `/api/v1/scraping`) |
| knowledge_bases.read | Read access to the supported `GET` endpoints under `/api/v1/knowledge-bases` and `POST /api/v1/knowledge-bases/{kb_id}/search`. Every upload, edit, re-index, release and delete there is refused with `403`, and so is every other surface ([details](#a-key-that-only-reads-knowledge-bases)) |
| admin | Everything else — agents, tools, guardrails, skills, persona, model registry, memory, realtime config — and, as a superset, all of the above |
| knowledge_bases.order | Knowledge base orders only (`/api/v1/knowledge-bases/by-ref/{external_ref}/order`, `/items`, and `/preparation`; not `/privacy-register`). Deliberately **not** part of the hierarchy above: a source system that sets the target state of a corpus has no business reading documents out of one, and `knowledge_base` does not grant it either. `admin` does |
| approvals.decide | Deciding and cancelling approvals: `POST /api/v1/triggers/runs/{run_id}/approval` (and `/resume` with an `approval_decision`), `POST /api/v1/governance/approvals/{id}/decide` and `/cancel`. For a system you trust to decide, such as a ticketing integration or your own approval console. Deliberately **not** included in `admin`: an automation that holds an admin key, a coding agent included, cannot approve its own pending action, and is answered `403` with code `approval_needs_a_person` |
| limits.view | Reading the workspace's limits: `GET /api/v1/limits`, with the value that applies, the platform's default, the workspace's own value and the ceiling, and `GET /api/v1/limits/usage`, with the workspace's own use of them. It changes nothing, and `admin` includes it |
| privacy_registers.read | Reading the privacy register of a pseudonymized ordered corpus: `GET /api/v1/knowledge-bases/by-ref/{external_ref}/privacy-register`, the names behind its placeholders. Works **by itself** on an API key (does not require `knowledge_bases.order`, though both scopes can be placed on one key). Deliberately **not** included in `admin`, so no key issued before gains the names; issuing it needs `settings.manage`, and every read is written to the audit log ([details](/docs/reference/kb-order-roundtrip#reading-the-register)) |

An `admin` key carries the Tenant Owner's permissions, but it is not a person: an approval decision, and every operation only a person runs, such as issuing a key, setting a secret value, importing an agent graph, listing the workspace's keys or members, or the notification center, refuse it. Nor does any key force a solution live past its readiness checks: it activates a solution whose checks pass, and forcing (`"force": true`) is refused with `403` and code `person_only_operation`, as for a personal access token. Only a person signed in to the Admin with `harnesses.force_activate` forces an activation; a key is never issued with that permission. A `knowledge_base` key reaches only knowledge-base endpoints and a `chat` key only chat-class endpoints, so an integration that both chats and manages documents needs a key with both scopes. Any path not explicitly mapped to a lighter scope requires `admin`. `GET /api/v1/meta/principal` lists, for the key that calls it, its `permissions` and, in `needs_a_person`, each operation they would allow that the key still cannot run ([details](/docs/reference/api-endpoints#authentication-and-scopes)).

A `knowledge_base` key reads documents through the knowledge base's access groups, so it cannot change them either: changing a knowledge base's access groups, default groups or who may read filed documents, applying the default groups to existing documents, and turning a cloud-drive source's per-user access on or off need an `admin` key and are refused with `403` otherwise. Saving a knowledge base with these fields unchanged still works with a `knowledge_base` key.

`knowledge_bases.order` grants one resource and nothing else. It is also not delegable — a tenant member with the API-key permission alone cannot mint one, because it reaches a source system's credentials; issuing it needs `settings.manage`. The **Create API Key** dialog offers it as **knowledge base orders**: tick it alone for the source system that places orders, instead of giving that system an `admin` key.

`approvals.decide` is the other exception: a person decides an approval as themselves, signed in to the dashboard, and a key decides only when the tenant owner ticked **decide approvals** while issuing it. A personal access token never decides. Issuing it needs `settings.manage`. A key with only this scope decides and does nothing else; an approval console that also reads the queue holds `admin` and `approvals.decide`. The audit log records each decision with the key and the person who issued it.

The documentation, `GET /llms.txt` and `GET /api/v1/docs/<section>/<page>.md`, is read with a `knowledge_base` or `admin` key, as are `/api/v1/meta` and `/api/v1/openapi.json`, or with a personal access token. A `chat` key ships in browser code, and a key for one job — `knowledge_bases.read`, `knowledge_bases.order`, `approvals.decide` or a permission such as `sandboxes.view` — does that job only, so both are refused with `403`.

A scope is one of these surfaces or a permission a tenant role can hold, such as `triggers.manage` or `sandboxes.read`. A key is never issued with a platform permission such as `limits.manage` or `tenants.view`: the request is refused with `422`, and a key stored with one before grants nothing through it.

> [!TIP]
> Grant the **minimum scope** an integration needs. A website widget needs only `chat`; a flow that fetches documents needs only `knowledge_bases.read`; a content-ingestion job needs only `knowledge_base`. Reserve `admin` keys for trusted server-side automation that genuinely needs full control.

For a complete, copy-paste client walkthrough using a `chat` key — streaming, sessions, and worked examples — see the [chat API](/docs/channels/chat-api) guide. For programmatic KB search with a `knowledge_base` key, see the [KB search API](/docs/channels/kb-search-api).

### A key that only reads knowledge bases

`knowledge_bases.read` grants read access to knowledge-base content and configuration. Give it to a flow or an integration that fetches documents: with `knowledge_base` the same key could also upload, re-index and delete. The **Create API Key** dialog offers it as **read knowledge bases**; issuing it needs `settings.manage`.

Under `/api/v1/knowledge-bases` the key reaches the endpoints called with `GET` (the list, a knowledge base, its documents, a document's text, metadata, files and download, its text and FAQ entries, its structured configuration and records, and its sources) and the one `POST` the OpenAPI document marks `x-cavelon-read-only`, the prose search `POST /api/v1/knowledge-bases/{kb_id}/search`. Every other `POST` and every `PUT`, `PATCH` and `DELETE` is refused with `403` before anything runs. That includes four endpoints that read with `POST` and carry no such mark: `debug-search`, `structured/search`, `structured/query-test` and `metadata-schema/distinct-values` need `knowledge_base`.

Requests still count toward rate limits and key usage. Search can incur model usage and record metering. With a verified SSO token, a read uses the token’s current groups and any manual groups already assigned to the same issuer and subject. A token that omits its directory groups because of a group overage grants no directory groups on this path. The read does not create, link or refresh a Chat User.

Listing web sources returns the sources already configured for that knowledge base. A new knowledge base can return an empty list.

The read key follows the same document access groups as a `knowledge_base` key. Those groups also govern the list of converted files and downloads such as the redacted PDF and the tables workbook. A privacy hold also withholds the document’s converted text and files, including its shard outputs, until a document manager releases it. Both keys are scoped to their tenant. The following `GET` endpoints keep their existing scope requirements.

| Endpoint | Why |
|---|---|
| `/knowledge-bases/by-ref/…` | The order resource has its own scopes, `knowledge_bases.order` and `privacy_registers.read` |
| `/knowledge-bases/orders`, `/orders/{order_id}`, `/orders/{order_id}/manifest`, `/{kb_id}/order-binding` | Order administration: what a source system ordered, with its external and case references |
| `/knowledge-bases/order-profiles` | A tenant setting; a person needs `settings.manage` (accepts a `knowledge_base` or `admin` API key) |
| `/knowledge-bases/order-profiles/schema`, `/knowledge-bases/order-profiles/{slug}/document`, `/knowledge-bases/order-settings` | Order profile schema, full profile document (including prompts), and tenant order settings; a person needs `settings.manage` and an API key needs `admin` |
| `/{kb_id}/cloud-drive-sources/browse` and `/estimate` | They call the cloud provider with the tenant's connection; a person needs `knowledge_bases.manage_scraping` |
| `/{kb_id}/web-sources/{source_id}/primary-language-preview` and `/scope-preview` | They preview a crawl setting; a person needs `knowledge_bases.manage_scraping` |

The scope opens nothing else: not `/api/v1/operations`, `/api/v1/meta`, the OpenAPI document or this documentation, which `knowledge_base` opens. A client that discovers the API through them, such as the Cavelon CLI, needs a `knowledge_base` key or a personal access token for that; calling the endpoints above directly needs neither.

### A key bound to a trigger lends no rights

A trigger's execution identity — **Runs as**, in its **Security** step — is a key whose permissions its unattended runs use, the Sandbox ones included. The key's rights stay with the people who hold them: binding a key needs every permission it carries, and so do changing what a bound trigger runs and starting a run of it by hand. A Builder who may edit triggers can therefore bind a key with the permissions a Builder holds, but not an `admin` key, which carries the Tenant Owner's. See [A trigger's execution identity lends no rights](/docs/concepts/triggers#a-triggers-execution-identity-lends-no-rights).

Editing the solution a bound trigger runs is not checked against the key: everyone who may edit it (`agents.edit`) steers what the key's runs do. Binding the key trusts them, and the trigger's identity section and the agent editor say so, naming what the key may do beyond them. Bind a key that carries no more than they should steer. See [Who steers a bound trigger's runs](/docs/concepts/triggers#who-steers-a-bound-triggers-runs).

### Restricting a key to one workflow

Scopes bound *which endpoints* a key may call. They say nothing about *which workflow* it may talk to, and a `chat` key is public by design — it ships inside the embed snippet on your page, with the harness id right next to it. Without a restriction, anyone who can read that snippet can change one attribute and converse with every other active workflow in the workspace, an internal assistant included.

The create form therefore has a **Workflows** selector. Pick the one workflow a public embed serves; a request for any other workflow is refused with `404 Harness not found` — the same answer as a workflow that does not exist, so a public key cannot enumerate your workspace.

Leaving it on **All workflows** keeps the historical behaviour, which is what every key created before this option existed carries. That is the right choice for trusted server-side automation, and the wrong one for a snippet on a public page.

The restriction binds an `admin` key the same way. Such a key reads and changes only its workflows' conversations (with their traces, ratings and run state), triggers (with their execution identity) and runs; a conversation, trigger or run of another workflow answers `404`. Conversation lists, statistics and the CSV export count only its workflows. A conversation recorded without a workflow belongs to none of them, so only an unrestricted key reaches it. `GET /api/v1/agents` lists only the agents of its workflows: name one with `harness_id`; another workflow, or a default workflow outside the restriction when none is named, answers `404`.

The same holds for everything a workflow is made of: its agents with their tools, skills, handoffs and guardrails, its graph (steps, connections, notes, versions, export and import preview), its persona, its state models and its figures under `/api/v1/stats`. Reading, changing, deleting and creating them in another workflow answers `404 Harness not found`, the answer for an id that does not exist. Without `harness_id`, a call that would use the default workflow answers `404` when the default is not among the key's workflows, and a call that would cover every workflow (the statistics, the version list, checking the whole graph) always does: name one. What cannot be limited to some workflows answers `403` and needs an unrestricted key: copies of the whole workspace, moving agents to another model, changing knowledge base order profiles or order settings, starting or cancelling the preparation of an order profile's collections, the audit log, and everything under `/api/v1/admin/uploads`. Tools, skills, guardrails and knowledge bases belong to the workspace, not to one workflow, so the restriction does not cover them: a restricted `admin` key can change them, and a change acts in every workflow that uses them, also in those outside its list.

A file, a received mail or a calendar event belongs to the workflow whose conversation, run or trigger it came with: the key reads, lists and deletes only its workflows' ones, and another's answers `404`. The lists of sent mails and of bookings show only those of its workflows, too. A file that came with no conversation and no run, such as one in a person's own library, belongs to no workflow and stays reachable.

Such a key cannot make a step that runs another workflow: a call step (`harness_call`) or a Masterloop step whose target is outside its list answers `404`, and so does applying an entry of the Solution Library that brings such a step. It cannot put its own package into the Library (`403`; it creates an entry from one of its workflows). A target that is already set stays, whoever set it: the key can edit the rest of the step, and the step keeps running, also in runs the key starts. A target that was removed does not come back: restoring or rolling back to a version that holds it answers `404`. The same holds for the workflows named in a workflow's settings, the evaluators of the checks in operation and of the error cases, and for the test suite error cases go to: the key cannot set one of another workflow, and one that is set stays. As a trigger's execution identity, such a key can choose only a key limited to the same workflows or fewer.

A Sandbox serves the workflows in its list. A restricted key sees a Sandbox, and works in it as far as its scopes allow, when it serves at least one of the key's workflows; the answer then names all workflows it serves. A Sandbox that serves several workflows has one workspace, so a key for one of them reads all files in it, also those the other workflows wrote. Only when every one of them is in the key's list can the key change, disable or delete it, and it can add or create one only for its own workflows. Any other Sandbox answers `404`, the answer for one that does not exist. A Sandbox that serves no workflow yet, such as a virtual machine just connected, needs an unrestricted key or a person.

Test suites and test runs need an unrestricted key (`403`), also where they appear among the operations under `/api/v1/operations`.

A restricted key granted `approvals.decide` lists, approves, rejects and cancels only the paused tool calls of its workflows' runs; another workflow's approval answers `404`, and an approval without a run belongs to no workflow, so only an unrestricted key reaches it. The Processing-Step run list shows only its workflows' runs. The Processing-Step summary and the monthly and audit exports cover the whole workspace and reconcile with the invoice, so a restricted key gets `403` there and needs a key without that limit. The current period, the terms and the Standard Cloud allowances carry no workflow's data and stay readable.

### Who can create a key

Two permissions can mint a key, and they are not equivalent:

| Permission | Held by | May issue |
|---|---|---|
| `settings.manage` | Tenant Owner | Any scope, including `admin` |
| `settings.api_keys.manage` | Tenant Owner, Tenant Builder | `chat` and `knowledge_base` only |

The delegated permission exists so a **Builder can finish a launch without an owner**. A Builder can install a solution, load the knowledge base, write the persona and guardrails, run the tests and activate the workflow — but the embed snippet is useless without a `chat` key, so that last step used to need someone else.

It deliberately stops short of `admin`. Because scopes are nested, an `admin` key can call every endpoint in the tenant, so issuing one is equivalent to granting full tenant administration; a request for it from the delegated permission alone is refused with `403`. The **Create API Key** dialog offers such a user only `chat` and `knowledge_base`. Revoking works under either permission — a Builder who mints a key can also clean it up, and every create and revoke is written to the [audit log](/docs/administration/audit-log-tenant).

### Creating a key

From the dashboard, open **Settings › Security & access › API Keys**, click Create API Key, give it a descriptive name, select scopes, choose the workflows it may reach, and create it. Copy the key immediately — you will not see it again.

Issuing one key counts once against that tenant's limit for changes, including in Platform mode. At the limit the request returns `429`. A suspended or inactive tenant cannot receive a new key. A single issuance returns `409` with `tenant_suspended` or `tenant_inactive`. In a batch, check each row's status and refusal reason.

A signed-in dashboard session can also create a key through the API. The request takes a name, a list of scopes, and optionally the workflows the key is restricted to; the response returns the full key once:

```http
POST /api/v1/tenants/{tenant_id}/api-keys
Authorization: Bearer <admin_credential>
Content-Type: application/json

{
  "name": "Production Website Widget",
  "scopes": ["chat"],
  "harness_ids": ["9a8b7c6d-5e4f-3210-fedc-ba9876543210"]
}
```

```json
{
  "id": "1f2e3d4c-5b6a-7890-abcd-ef0123456789",
  "name": "Production Website Widget",
  "key": "cbp_PI9qcq2kj_dCzq8AbCdEfGhIjKlMnOpQrStUvWxYz012345",
  "key_prefix": "cbp_PI9qcq2",
  "harness_ids": ["9a8b7c6d-5e4f-3210-fedc-ba9876543210"],
  "created_at": "2026-06-12T10:30:00Z"
}
```

Omit `harness_ids` (or send an empty list) for an unrestricted key. An id that is not a workflow of the tenant is rejected with `422` rather than dropped, so a typo cannot silently leave the key reaching everything.

The `key` field is the only time the raw key is returned. Store it in your secret manager right away.

### Using a key

Send the key as a bearer token in the `Authorization` header on every request:

```bash
curl -X POST https://your-platform.example.com/api/v1/chat \
  -H "Authorization: Bearer cbp_PI9qcq2kj_dCzq8AbCdEfGhIjKlMnOpQrStUvWxYz012345" \
  -H "Content-Type: application/json" \
  -d '{"message": "Hello", "stream": false}'
```

A key always acts in its own tenant; an `X-Tenant-Id` header does not change that. An `admin` key can read its tenant's detail (`GET /api/v1/tenants/{tenant_id}`) and quota usage (`GET /api/v1/tenants/current/quota-usage`), but creating, listing and changing tenants and issuing keys stay a person's steps in the dashboard and refuse every key.

### Lifecycle and good practice

- **Rotate by overlap** — create a new key, deploy it, then revoke the old one, so there is no downtime window.
- **One key per integration and per environment** — separate website, mobile, and internal-tool keys, and separate dev, staging, and production. A leak then has a small, named blast radius.
- **Name keys descriptively** — "Production Website Widget" beats "API Key 1" when you need to revoke under pressure.
- **Never ship an admin key to a browser** — anything in client-side JavaScript can be extracted.

To revoke a key, find it by name in the **API Keys** section and delete it. Revocation takes effect immediately: the next request with that key is rejected. A key deactivated outside this list (an Academy reseed replaces a learner's keys this way) stays listed with an **Inactive** badge and no longer authenticates.

Set **Expires** in local time when creating a key to limit its lifetime. The key list shows the expiry in your time zone. At that instant the server refuses new requests with `401 API key expired`. Delete a key to revoke it earlier.

Single-key and widget batch requests accept `expires_at` as a future timestamp with a time zone. A widget batch applies the same deadline to each issued chat key. Omitting the field keeps the existing behavior for these keys, with no expiry.

> [!NOTE]
> Pair API keys with the tenant's **allowed origins** as defense in depth. When a tenant configures allowed origins, browser requests from other origins are blocked even with a valid key — the key remains the primary control, the origin check is a second gate. Configure allowed origins in tenant settings; see [tenants](/docs/administration/tenants#tenant-settings).

## Admin dashboard authentication (JWT)

The admin dashboard does not use API keys. It authenticates the signed-in operator with JSON Web Tokens stored in httpOnly cookies, so the tokens are never exposed to dashboard JavaScript. In production the cookies also carry the `__Host-` prefix — a browser-enforced guarantee that they are HTTPS-only and cannot be set or overwritten by another subdomain.

How a session works:

1. The user submits email and password to the login endpoint. If the account has two-factor enabled, a second step verifies the code before any session is opened — see [two-factor authentication](/docs/administration/two-factor-auth).
2. On success the server sets two cookies: a short-lived **access token** (15 minutes) and a longer-lived **refresh token** (7 days).
3. When the access token expires, the dashboard silently exchanges the refresh token for a fresh pair. Rotating the refresh token preserves the original 7-day session deadline rather than extending it on every refresh.
4. Logging out clears both cookies and invalidates **all** of that user's sessions server-side — every device, not just the current browser.
5. After **30 minutes without activity** in a browser, the dashboard signs that browser out. A dialog warns a minute beforehand, and **Stay signed in** (or any other activity) keeps the session. This idle sign-out ends only the session of that browser: other browsers and devices stay signed in. Activity in one tab counts for every tab of the same browser.

A few behaviors worth knowing:

- The access token expires 15 minutes after it is **issued**, not after 15 minutes of inactivity; the refresh cycle keeps the session alive transparently up to the 7-day window, unless the browser is idle for 30 minutes (step 5).
- If the refresh token expires or is revoked, the user is returned to the login screen.
- Cookies are browser-wide, so multiple tabs share one session.
- Each refresh **rotates** the refresh token (the old one stops working). Logging out, changing a password, or completing a password reset invalidates **all** of that user's sessions at once — both the refresh tokens *and* the live (up-to-15-minute) access tokens, across every device — so a stolen token stops working immediately rather than lingering until it expires.
- [Personal access tokens](/docs/administration/personal-access-tokens#when-a-token-ends) are not sessions, and signing out, also after idle time, leaves them working. Changing or resetting a password, an operator's password reset, turning two-factor on, replacing or turning it off, an operator's two-factor reset, and suspending, deactivating or erasing the account revoke every one of that person's tokens as well.
- A dashboard link opened without a session, such as an incident or approval link from an email, leads to the sign-in form, and signing in opens that link.
- While the server cannot be reached, usually during a deploy, a reload does not sign anyone out: the page says the server is not answering and loads once it is back.
- Signing out needs the server. If it cannot be reached, the dashboard shows **Sign-out failed, try again** and stays where it is, because the browser is still signed in until the server ends the session.

### Password policy

New passwords — at first-run setup, invite acceptance, a self-service change, or an admin reset — must be at least **12 characters**, are rejected if they are an obviously common password or contain the account's own email address, and (when the optional HaveIBeenPwned breach check is enabled) are rejected if they appear in a known breach corpus. The rules apply only when a password is set or changed; existing passwords are never invalidated.

When an authorized platform operator resets a Platform User's password, the person receives a one-time temporary value and is **forced to choose a new password on their next login** before using the dashboard. This security action lives under **Platform → Platform Users**, never tenant membership management.

### One-time sign-in and recovery links

Several admin flows issue a link or token that is **single-use, signed, and time-boxed**. The request endpoints for the email-based ones always return a generic success regardless of whether the address belongs to a real account, so they cannot be used to discover who has an account; a reused or expired link returns a clear `410`.

| Flow | Lifetime | Notes |
|------|----------|-------|
| Dashboard invitation | 7 days | A global-role or Tenant Membership invitation. A new person enters the code mailed to the invited address, then sets a password; an existing Platform User signs in with the invited email; a `no_access` identity verifies its existing password and is reactivated only after acceptance |
| Email sign-in link | 15 minutes | On by default for each tenant and switched under **Settings › Sign-in & security**. Offered on the login screen (**Email me a sign-in link**) only when the installation can send email; without email the request is answered with `503 login_link_unavailable`, never with a false "sent". For an account in several tenants the link signs into the first one that has it on. If the account has 2FA, the code is still required after the link — the link is one factor, not a bypass |
| Password reset | 1 hour | Request from the login screen; completing a reset revokes existing sessions |

Consuming any of these marks it used immediately, so a link works exactly once.

## The dual-auth system

The same endpoints can accept either credential. When a request arrives, the platform tries the admin JWT first (from the cookie or a bearer JWT), and falls back to API-key authentication from the `Authorization` header. A bearer token that starts with `cbp_` is always treated as an API key, so a widget served from the dashboard's own origin can present an API key and have it honored even when the admin cookie is also present.

Roles versus scopes is the key distinction:

- **API keys use scopes** (`chat` / `knowledge_base` / `admin`) to bound which endpoints a programmatic caller may reach.
- **Admin JWTs use roles** to bound what an operator may do, with per-tenant role resolution.

The deployment modes, role templates, permission keys, legacy aliases, and role-assignment rules are owned by [Access Control and RBAC](/docs/administration/access-control-rbac). This page does not repeat them.

## First-run setup

On a brand-new installation with no Platform Users, the login page shows a one-time setup form instead of the sign-in form. Submitting an email, password, and display name creates the first **Platform Owner** account. The stored compatibility slug is `superadmin`; the user-facing label is deployment- and brand-independent. The setup flow is permanently disabled the moment any Platform User exists, so it can only ever be used once.

## Explicit platform-operator tenant context

A Platform User with a global role is not bound to a default tenant. Platform mode always has `tenant_id = null`. To act inside a tenant, the operator must explicitly select it through **Open as tenant**; tenant APIs also carry that tenant in their canonical `/tenants/{tenant_id}/…` path. The compatibility `X-Tenant-Id` header remains available for older tenant-scoped APIs during the migration release:

```bash
curl https://your-platform.example.com/api/v1/agents \
  -H "Authorization: Bearer <admin_jwt>" \
  -H "X-Tenant-Id: 7a3b9c1d-2e4f-5a6b-8c0d-1e2f3a4b5c6d"
```

The header value must be a valid UUID; a malformed value returns `400 Bad Request`. A tenant's ID is shown with a copy button in its **Settings**, under the page title, in the tenant switcher and in **Platform › Tenants**; [where IDs and slugs are](/docs/administration/dev-kit#where-ids-and-slugs-are) lists every place. A tenant-only user supplying a tenant without an active membership is rejected with `403`. Global authority never creates a Tenant Membership implicitly, and every global-operator tenant action is audited. For the operator-mode model around this — banner, audit tagging, and entry points — see [platform mode](/docs/administration/platform-mode).

## Rate limiting

API requests are rate-limited per tenant. When a tenant exceeds a limit, the API returns `429 Too Many Requests` with headers describing the ceiling, the remaining budget, and when the window resets:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 60
X-RateLimit-Limit: 200
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1749720600
```

Limits are grouped by endpoint class, with these per-tenant defaults:

| Endpoint class | Default limit |
|----------------|---------------|
| Chat | 200 requests/minute |
| Read | 600 requests/minute |
| Admin writes | 120 requests/minute |

A platform operator can raise or lower these per tenant in tenant settings, under the Limits tab.

Chat additionally has a **concurrency** limit — 20 simultaneous agent runs per tenant. When that ceiling is hit, the chatbot replies with a brief, friendly message in the user's language instead of returning a raw HTTP error, so a momentary spike never surfaces as a broken widget. For the full multi-layer rate-limiting architecture and tuning, see [operations](/docs/administration/operations).

## Where this connects

Governed agent actions (what your agents may *do* in connected systems) are a separate control layer from authentication — see [governance](/docs/administration/governance). And the per-tenant resources these credentials unlock are described in [tenants](/docs/administration/tenants).
