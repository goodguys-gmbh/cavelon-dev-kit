# Chat User Authentication

> Sign Chat Users in with enterprise SSO, email OTP, or a personal cloud account, and bind their verified identity to conversations and knowledge access

For a host application around source-maintained corpora, see the
[Ordered corpus integration examples](/docs/tutorials/ordered-corpus-integration-examples) for signed-token, JWKS, readiness and conversation-history examples.

By default the chat widget is anonymous: every browser session is a fresh, identity-less thread with no per-user memory. For many public bots that is exactly right. Chat User authentication adds a verified identity on top — so you know who talked to the bot, can personalize and persist memory per person, can gate knowledge bases by group, and can honor a GDPR "right to be forgotten" against a real record instead of a UUID.

This is not the same as [API keys](/docs/administration/api-keys-and-auth). An API key authenticates the *widget* (the client) against the platform — it ships inside the embed snippet on your page, so it is public by design and identifies your application, never the person using it. The flows on this page put a verified person on top of that.

> [!NOTE]
> The fuller access model — Chat Users, access groups, effective-group resolution, and how groups gate knowledge-base retrieval — lives in [Chat Users and Groups](/docs/administration/chat-users-and-groups). This page covers how a visitor signs in; that page covers what their identity unlocks.

## Three methods

Pick by where your users already are. All three are independent switches on the same tab, all three can run at once, and all three produce the same kind of Chat User record.

| | [Enterprise SSO](#enterprise-sso-oidc-passthrough) | [Email OTP](#email-otp-self-registration) | [Personal cloud login](#personal-cloud-login) |
|---|---|---|---|
| Best for | Internal tools behind a corporate IdP | Public websites, self-service, external customers | Personal-assistant widgets |
| User has an account already? | Yes, in your IdP | No — created on first sign-in | Yes, their own Microsoft or Google account |
| Host-page work | Must supply a fresh JWT to the widget | None | None |
| What the visitor does | Nothing — sign-in is invisible | Types an email, then a 6-digit code | Clicks one "Sign in with…" button and consents |
| Groups | From JWT claims | Assigned in the dashboard | From the `groups` claim if the provider emits one |
| Also authorizes the agent to act as them | No | No | Yes — mail, calendar, files, contacts, tasks |
| Needs, beyond its own switch | A reachable JWKS endpoint | [System Email](#otp-requirements) | A server-side OAuth client |

**Any of the three satisfies enforcement.** Despite its legacy name, the *Mode* selector governs sign-in as a whole, not SSO specifically: with Mode set to Enforced, a valid OTP cookie or a completed cloud login counts exactly as a valid SSO token does. See [Modes](#modes).

Configure all three under Audience, on the Sign-in tab at [/audience](/audience). (The setting previously lived under Settings; that location now shows a notice linking here, so the whole identity flow — users, groups, KB access, and sign-in — is managed in one place.)

### Is it ready?

Each method depends on something configured outside this page, and the failure of that dependency does not show up here — it shows up to your visitor, as a code that never arrives or a consent popup that answers 503. The Sign-in tab therefore opens with a **readiness panel** that checks the live server configuration of whatever you have switched on:

| It says | Meaning |
|---|---|
| **Sign-in is ready** | Every prerequisite of every switched-on method is in place. |
| **Sign-in works, with caveats** | Something is looser than you probably intended — a captcha configured by half, or codes going to the server log instead of a mailbox. |
| **Sign-in cannot work yet** | A visitor cannot complete it at all. Each row names the fix. |
| **No sign-in configured** | Deliberate for a public bot. The panel still reports what applies to every tenant. |

Rows come in four tones. **Blocked** and **caveat** rows are the ones to act on. An **info** row is true and not urgent — the origin allow-list on a tenant with no sign-in is the usual example: worth knowing, not worth a rollout.

Check it after any change, and again after a deployment that touches platform settings — most of what it reads lives in the server environment, not in this tenant.

### What it checks

| Row | Appears when | Says |
|---|---|---|
| Verification codes | Email OTP is on | Whether System Email is configured, or codes only reach the server log |
| Captcha | Either hCaptcha key is set | Whether the pair is complete, or configured by half and therefore skipped |
| Cloud OAuth client | Personal cloud login is on | Whether the provider's client exists server-side, or the consent popup will answer 503 |
| Identity providers | At least one is configured | A reminder to use *Test a token* before your users do |
| Origins | **Always** | Who may embed this widget. A warning when a session cookie exists to protect; information only when the tenant is anonymous |
| Memory | Memory is on with no sign-in | That memory stores and recalls nothing, because it keys on a verified identity |

> [!NOTE]
> The origins row is reported for every tenant, including those with no sign-in at all. It used to be gated behind having a sign-in method, which meant the tenants most likely to have an empty list were the ones told nothing — and this page promised the opposite. An empty list is not automatically wrong: it filters *browser* origins, so it stops another website from driving your widget, and does nothing about a server-side caller. Set it where the widget runs on a known set of hosts.

## Enterprise SSO (OIDC passthrough)

Cavelon acts purely as an OIDC relying party: it *consumes* JWTs that your identity provider issues. It never runs the OIDC flow itself — there is no redirect to an authorize endpoint, no client secret, and no refresh token on the platform side.

Your host page is already authenticated against your IdP. It hands a fresh JWT to the widget, which forwards it as the `X-End-User-Token` header on every chat request. The backend selects the matching provider by the token's `iss`, verifies the signature against that provider's published JWKS, validates the claims, and binds the conversation to a Chat User.

```mermaid
sequenceDiagram
    participant IdP as Identity Provider
    participant Host as Your Host Page
    participant Widget
    participant API as Cavelon API
    Host->>IdP: Authenticate user
    IdP-->>Host: Issue JWT
    Host->>Widget: Provide fresh JWT
    Widget->>API: Chat request + X-End-User-Token
    API->>IdP: Fetch JWKS (cached)
    API->>API: Verify signature, aud, exp, iss
    API-->>Widget: Response bound to Chat User
```

### Requirements

- Your IdP publishes a standard OIDC discovery document at `/.well-known/openid-configuration`. Virtually every modern IdP does.
- The token is a real JWT (not opaque) signed with an asymmetric algorithm. The accepted set is RS256/384/512, ES256/384/512, PS256/384/512, and EdDSA. HS256 and `none` are always rejected — symmetric and unsigned tokens are an algorithm-confusion risk on this path.
- Your host page can serve a fresh token to the widget. How your application mints that token is your decision, usually by asking your IdP for one with the right audience.

### Admin setup

Setup is the same for every IdP — only the issuer URL and any claim-mapping tweaks differ.

1. Go to [/audience](/audience) and open the Sign-in tab.
2. Choose a mode (see [Modes](#modes) below). Start with Optional during rollout.
3. Click Add provider.
4. In the discovery field, paste your IdP's issuer URL and click Discover. The JWKS URL and supported algorithms auto-fill from the discovery document.
5. Set the Audience to the client id your ID tokens are issued for (their `aud` value). A new provider cannot be saved without one, because without it an ID token the issuer made for any other application would sign in here. A provider stored without an audience before this rule keeps working, and the readiness check flags it until you add one.
6. Optionally adjust the claim mapping if your IdP uses non-standard claim names. The defaults are `sub`, `email`, `name`, and `groups`. Mappings support dot paths (`realm_access.roles`) and bracketed namespaced paths (`['https://example.com/groups']`).
7. Save.
8. Use Test a token to paste a real JWT from your IdP. You see exactly which provider matched and which mapped claims resolved — before any user tries to sign in.

### Chat User invitation sign-in URL

An invitation proves that one email address is eligible for the tenant audience, but it never bypasses authentication. When email OTP is enabled, the invitation page can send and verify the code directly. An SSO-only tenant instead needs a tenant-owned page where the person can complete your normal corporate sign-in.

1. On **Audience → Sign-in**, set **Chat invitation sign-in URL** to an absolute HTTPS URL in your application, such as `https://app.example.com/chat/sign-in`. HTTP is refused, `localhost` included.
2. Embed `<chatbot-widget>` on that page and configure the normal SSO token provider described below.
3. The platform invitation page displays the destination hostname and waits for the recipient to choose **Continue**. It then appends `#chatflow_invitation=<signed-token>`; the token is never placed in a query string or sent as a referrer.
4. The widget removes the fragment from browser history and submits the invitation token together with the verified `X-End-User-Token` identity. The verified email must match the invitation.

Listen for `chatflow-invitation-accepted` to show success or `chatflow-invitation-error` to finish interactive sign-in and retry. The error event includes the invitation token because the widget has already removed it from the URL. See [Widget Reference](/docs/reference/widget-reference#chat-user-invitation-handoff) for the exact method and event payloads.

> [!IMPORTANT]
> The public invitation page never redirects automatically. It shows the destination hostname before leaving, and the backend refuses new SSO-only invitations until this URL is configured.

> [!TIP]
> Discovery is hardened against SSRF: it accepts HTTPS only, refuses to follow redirects, and blocks issuer hosts that resolve to private, loopback, or cloud-metadata addresses. If the JWKS host differs from the issuer host (legitimate for Google), the UI flags it so you can confirm it is expected. If Discover reports an invalid host (`400`), check the issuer you entered and the provider’s published `jwks_uri`. Network diagnostics identify the host and omit URL paths and query strings.

### Modes

The Mode selector controls how strictly a sign-in is required. It is named after SSO for historical reasons and governs all three methods.

| Mode | Behavior |
|------|----------|
| Disabled | SSO is off. Any token a widget sends is ignored. This is the default. Email OTP and Personal cloud login keep working on their own switches — a visitor who signs in with either is recognized. |
| Optional | Accept a valid sign-in if present; fall back to anonymous otherwise. Use this during rollout. |
| Enforced | Refuse any chat request without a valid sign-in. For hardened deployments. |

**Enforced enforces any configured method.** A valid OTP cookie or a completed Personal cloud login satisfies it exactly as a valid SSO token does. To require login on a tenant with no IdP — a research study that needs stable participant IDs, say — set Mode to Enforced, switch on Email OTP or Personal cloud login, and leave the providers list empty; the chat endpoint then refuses anonymous requests until the visitor signs in.

The dashboard refuses to save Enforced unless at least one method is configured, so you cannot lock every visitor out by accident. If it ever happens anyway — for example a provider entry that no longer parses — the request is refused rather than silently downgraded to anonymous, and the server log carries `end_user_auth_misconfigured`.

> [!NOTE]
> The three methods, the save gate, the chat endpoint and the widget all read the same server-side answer to "which methods does this tenant have". They used to work it out separately, which is how a tenant could switch on Personal cloud login alone and get a sign-in that completed and then counted for nothing. If you are on a build older than 2026-08-13 and use Personal cloud login without OTP or SSO, upgrade.

### Token refresh

The widget asks the host page for a token before each chat request, so your implementation decides whether to cache, refresh, or re-fetch. An expired token returns 401 and the widget prompts the user to sign in again. Keep the lookup fast and handle failures gracefully. Because groups are re-read from the token on every request, a group change in your IdP takes effect as soon as the host page supplies a refreshed token.

> [!NOTE]
> Verification **fails closed**. An *invalid* token (bad signature, wrong audience, unknown issuer, expired) is a 401. But if the IdP's JWKS endpoint is temporarily *unreachable*, the request is rejected with a 503 — it is never silently downgraded to an anonymous session, even in Optional mode. This is a deliberate defense against an attacker blackholing the key endpoint to strip authentication. The IdP's key set is cached for 10 minutes and fetched at most once a minute, so tokens with unknown key ids cannot flood your IdP. If a refresh fails, the last key set that loaded keeps verifying for up to an hour, so brief IdP outages don't block sign-in. A key you remove from your IdP stops verifying within 10 minutes.

### Widget embed

Open the widget's Quick Start tab at [/widget](/widget) and set the Auth selector to SSO passthrough. The embed snippet updates to wire a token provider — a function your host page implements that returns the raw JWT string (not a wrapped object). Nothing else changes about the embed.

## IdP recipes

Every recipe shares the discover-then-save flow above. Only the issuer URL and optional claim tweaks vary.

> [!WARNING]
> For Microsoft Entra ID, the OIDC discovery URL ends in `/v2.0` — for example `https://login.microsoftonline.com/<tenant-id>/v2.0`. A path ending in anything else will not resolve a v2 discovery document.

### Microsoft Entra ID (Azure AD)

1. In the Entra portal, register an application (App Registrations, New registration). The redirect URI is for *your* login, not Cavelon's — the platform never redirects.
2. Note the Application (client) ID and the Directory (tenant) ID.
3. Under Token configuration, add the optional claims `email`, `family_name`, and `given_name`, and enable the groups claim for Security groups so memberships arrive as a `groups` claim.
4. In Cavelon:
   - Issuer to discover: `https://login.microsoftonline.com/<directory-tenant-id>/v2.0`
   - Audience: your Application (client) ID
   - Claim mapping, if needed: map `sub` to `oid` (Entra's `sub` is per-application; `oid` is the stable user-object ID), and use `preferred_username` for email if `email` is not emitted.

> [!NOTE]
> Group overage: if a user belongs to more than ~200 groups, Entra omits the `groups` claim and emits a pointer to Microsoft Graph instead. To resolve it, add a Microsoft 365 connection under [Connections](/connections) with an account of the same directory and the capability **Read SSO users' group memberships (Graph · admin consent)**. Its permission `GroupMember.Read.All` needs a directory administrator's consent. The platform then reads such a user's current groups from Graph at sign-in and re-reads them every ten minutes while the user chats. Without that connection, or while Graph is unreachable, the user keeps the groups stored from their last token that listed them.

### Okta

1. In Okta, create an OIDC Single-Page Application and note the Client ID and the Issuer URI.
2. Issuer to discover: `https://<your-okta-domain>/oauth2/default` (or your custom authorization-server URI).
3. Audience: typically `api://default` for the default authorization server, or whatever you configured for a custom one.
4. Groups: under Authorization Servers, add a `groups` claim of type Groups with an "includes" rule so memberships appear in the token.

### Keycloak

1. Create a public client (client authentication off). The valid redirect URIs are for your host page.
2. Issuer to discover: `https://<keycloak-host>/realms/<realm-name>` — Keycloak serves the discovery document under that path.
3. Audience: your client ID.
4. Keycloak nests roles, so map groups with a dot path — for example map `groups` to `realm_access.roles` (or `resource_access.<client>.roles`).

### Auth0

1. Create a Single Page Application in Auth0.
2. Issuer to discover: `https://<your-tenant>.auth0.com/` (the trailing slash is part of Auth0's issuer — match it exactly).
3. Audience: the API identifier you configured, or the SPA client ID.
4. Auth0 namespaces custom claims, so if you add a `groups` action under a custom namespace, map it with bracket notation — for example map `groups` to `['https://example.com/groups']`.

### Google Workspace

1. Issuer to discover: `https://accounts.google.com`
2. Audience: your OAuth 2.0 Client ID from the Google Cloud console.
3. Google tokens carry `email` and `name` but no groups claim by default, so you can audit who is talking to the bot but Google-only sign-in works best with public knowledge bases.

### Any other OIDC provider

If the IdP publishes `/.well-known/openid-configuration` with `issuer`, `jwks_uri`, and `id_token_signing_alg_values_supported`, Discover works. Paste the issuer URL, save, and test with a real token.

## Email OTP self-registration

No IdP needed. The user types their email into the widget, receives a 6-digit code, enters it, and is signed in. The same entry point serves new and returning users — a new email creates an account, a known email signs in — so there is no separate registration step. Because every valid email is accepted and emailed a code, the request never reveals whether an address was seen before, so it cannot be used to enumerate your users. The session persists in an `HttpOnly`, `Secure` cookie for 30 days.

The session cookie is bound to a single tenant: a cookie issued by one tenant's widget is rejected by any other tenant, and it is a distinct identity from an admin dashboard session — it can never be used as an admin token, even though both are signed with the same platform key.

A browser that blocks third-party cookies outright — Safari's default when the widget is embedded on another site than the platform's — cannot keep that cookie. There the widget keeps the sign-in in its memory instead, for up to an hour (`END_USER_EMBED_SESSION_TTL_SECONDS`), bound to the page it was made on; reloading or leaving the page signs the visitor out, and they sign in again. It requires the page to be on your **Allowed origins**.

### OTP requirements

In production you must configure System Email so codes actually get delivered. OTP always uses the installation-wide sender configured under **Configure › System Email**; it never resolves a tenant Email Channel. Tenant mailbox caps, allowed-domain rules, send windows, and Microsoft 365 or Google connection state therefore cannot delay a security code. Without a backend, the code is written to server logs only when the explicit development option is enabled, and nothing is mailed. Follow [Set Up System Email and Incident Routing](/docs/tutorials/system-email-incident-routing) and test delivery before enabling OTP in production.

For public widgets, an hCaptcha challenge on the code-request form is recommended. It needs **both** keys set on the server — `HCAPTCHA_SITE_KEY` (public, shipped to the widget so it can draw the challenge) and `HCAPTCHA_SECRET_KEY` (private, used to verify the answer). With both set, the widget renders the challenge above the Send code button and the backend refuses any request without a valid token.

Set both or neither. With only one of the two the captcha is skipped and the Sign-in tab shows a warning: an anti-abuse measure must never be able to take sign-in down, and a half-configured pair once did exactly that — the backend demanded a token the widget had no key to produce, so every visitor got `400 Captcha required.`

The challenge loads `js.hcaptcha.com` from the browser. If your host page sets a Content-Security-Policy, allow that origin under `script-src` and `frame-src`; without it the widget shows "Verification could not be loaded" rather than letting people submit a request that would be refused.

> [!NOTE]
> Invitation-bound OTP is deliberately different from public widget self-registration. The standalone invitation page does not render the general widget hCaptcha: possession of an unexpired signed invitation is the anti-abuse proof, the recipient address is fixed by that invitation, and the same per-email and per-IP rate limits still apply. A legacy `captcha_token` field remains accepted but ignored on the invitation OTP request for one compatibility release. This exception cannot be used to request a code for an address chosen by the caller.

### OTP admin setup

1. Go to [/audience](/audience), open the Sign-in tab, and find Email OTP self-registration.
2. Toggle it on.
3. Optionally set the consent text shown above the email field. Markdown is rendered, so `[Privacy notice](https://example.com/privacy)` becomes a real link — the usual thing a legal team asks for. Links open in a new tab, and clicking one does not tick the consent box. The copy is sanitized, so scripts and unsafe URLs are stripped.
4. Optionally adjust the rate limits. The defaults are 5 codes per email per hour and 20 per IP per hour, which are reasonable; loosen them only if you have other abuse controls.
5. Save.

Codes are single-use and expire after 10 minutes.

### How the user sees it

A Sign in affordance appears in the chat panel. Opening it shows a localized "Continue with email" form (12 languages) with an email field, a consent checkbox, and a Send code button. After submitting, the user enters the 6-digit code; on success the affordance shows the signed-in email with a log-out option, and that state survives page reloads. A conversation started *before* sign-in inherits the new identity on first verify, so users keep their recent history when they authenticate mid-chat.

No host-page changes are needed. Once OTP is enabled, the widget picks it up from its config and renders the sign-in UI automatically; use the default embed snippet.

## Personal cloud login

Personal cloud login is a third sign-in method on the same Sign-in tab, aimed at personal-assistant widgets. Where SSO and OTP only establish *who* the user is, Personal cloud login does both at once: a single "Sign in with Microsoft" (or Google) button signs the user in **and** authorizes their own cloud account, so the agent can act on their behalf — their mail, calendar, files, contacts, and tasks, with *their* permissions — from the first message.

This is the front door to per-user delegated OAuth. The deeper mechanics of acting as the end user live in [Connections](/docs/concepts/connections#per-user-delegated-oauth); this section covers how the sign-in is configured here.

### Admin setup

1. Go to [/audience](/audience) and open the Sign-in tab.
2. Find Personal cloud login and turn it on.
3. Choose the Cloud provider — Microsoft (Entra / Microsoft 365) or Google Workspace.
4. Under Grant the assistant access to, tick the capabilities the assistant may use on each user's behalf: mail read/write/send, calendar read/write, files read/write, contacts read, and tasks read/write. These become the OAuth scopes each user consents to at sign-in.
5. Save, and read the readiness panel.

The provider's OAuth client must be configured server-side. Without it the sign-in returns a clear "provider not configured" error (HTTP 503) rather than a broken consent screen — and the readiness panel says so before any visitor finds out.

This method stands on its own: it needs neither Email OTP nor an SSO provider, and it works with Mode left at Disabled. A visitor who completes it is a recognized Chat User for everything that follows — history, connected accounts, per-user memory, and the `my_*` Personal Assistant tools. Set Mode to Enforced if you want it to be the *only* way in.

### How the user sees it

The widget shows a single "Sign in with Microsoft / Google" button. Approving consent in the popup both creates the Chat User (and the end-user session) *and* stores that user's connection in one step — there is no separate "Connect your account" card, because the account is already connected at sign-in.

The popup hands its result back only to the page that opened it, and only if that page is on your **Allowed origins** (Widget → Integration); the widget then completes the sign-in itself. Without a matching entry the button refuses to start rather than send the visitor through a consent that could never finish. The same holds for the "Connect your account" card of delegated connections.

When the signed-in user chats with an agent that has [Personal Assistant Access](/docs/tutorials/personal-assistant), the widget can show a **Personal Assistant mode** session bar. Turning fast actions on applies only to that signed-in user and conversation. It can skip repeated confirmation prompts for allowed operation families, but never bypasses provider scopes, user permissions, governance deny/approval policies, destructive-action confirmation, or audit logging.

> [!NOTE]
> **Trust model.** During the popup's sign-in, the platform establishes the user's identity by reading claims from the provider's `id_token` **without verifying its signature**. That is deliberate and safe on this path: the token is read only inside the platform's own server-side code exchange, fetched directly from the provider's token endpoint over TLS — no token supplied by a browser or any client is ever accepted here. This contrasts with the [SSO passthrough](#enterprise-sso-oidc-passthrough) path, where the host page hands the platform a token, so the platform *must* verify it against the IdP's published keys (JWKS) and [fails closed](#token-refresh) if it cannot. Both paths trust only a key they control: SSO trusts the verified JWKS signature; Personal cloud login trusts the direct TLS channel to the token endpoint.

### The same question, asked of every tenant

The readiness card answers *"can somebody sign in here"* for the tenant you have open. The platform-wide [sign-in readiness page](/platform/operations/sign-in) asks it of every active tenant at once, and lists only those that need attention. It belongs to **Operate** but has no row of its own yet, so reach it by this link or by URL.

| Tile | Means |
|---|---|
| cannot sign anyone in | At least one blocked row — a visitor cannot complete sign-in at all |
| work with caveats | At least one warning |
| only an informational remark | Counted, deliberately **not** listed. An anonymous public bot without an origin allow-list belongs here; a page that lights up for every tenant stops being read |
| fully in order | Nothing to report |

It needs platform mode and `tenants.view`. A Tenant Owner sees their own readiness on the Sign-in tab and never another tenant's.

> [!NOTE]
> This view exists because its absence had a cost. Every finding in the 2026-08 sign-in review was individually queryable and none of it was *visible*: an operator would have had to switch tenant twenty-three times and remember to look. Nobody did, for the length of the beta.

## Every setting on the Sign-in tab

The complete list, with what each one actually does. Anything not listed here is not a setting.

| Setting | What it does | Notes |
|---|---|---|
| **Mode** | `disabled` / `optional` / `enforced` — how strictly a sign-in is required | Governs all three methods, not only SSO. See [Modes](#modes). |
| **Enterprise SSO providers** | One entry per identity provider: display name, issuer, JWKS URL, audiences, algorithms, clock leeway, claim mapping | Duplicate issuers are refused on save. A provider that fails to parse is skipped with a log line rather than locking the others out. |
| **Chat invitation sign-in URL** | Where an invited person completes your corporate sign-in | Required while invitations rely on SSO. Absolute HTTPS, no embedded credentials. |
| **Email OTP self-registration** | On/off for the built-in email-code sign-in | Needs [System Email](#otp-requirements). |
| **Consent text** | Copy shown above the email field | Markdown is rendered and sanitized. Blank falls back to a localized default. |
| **Rate limit — per email / hour** | Codes one address is sent | Default 5, range 1–100. Plus-addressing (`you+1@…`) shares one bucket. It protects the inbox only: past it no new code is sent while one is still valid, and the visitor is asked to use the newest; nobody is refused. Independently of it, an address that took 20 wrong codes in 24 hours gets long codes (ten characters, never burned by a wrong guess) for the rest of the day, so raising this limit does not make codes easier to guess. |
| **Rate limit — per IP / hour** | Code requests one network may make | Default 20, range 1–500. |
| **Personal cloud login** | On/off, cloud provider, and the capabilities the assistant may use on each user's behalf | Needs a server-side OAuth client for the chosen provider. Capabilities become the OAuth scopes each user consents to. |

Two things behave like settings but live elsewhere:

- **Allowed origins** — Widget → Integration. The list of pages that may drive the widget with your public chat key. **Empty means every origin is accepted**, which is the default and is almost never what a production tenant wants; the readiness panel flags it.
- **hCaptcha keys** — server environment (`HCAPTCHA_SITE_KEY`, `HCAPTCHA_SECRET_KEY`), installation-wide. See [OTP requirements](#otp-requirements).

### Delivery channel

Codes go out by email. The API carries an `otp_channel` field for future use and accepts only `email`; `sms` is refused on save, because no SMS sender exists — it used to be accepted, stored, and quietly delivered by email anyway.

## Where the sign-in is checked

Worth knowing when you build your own client rather than embedding the widget.

| Check | What it is | Where it applies |
|---|---|---|
| API key scope | The key must carry `chat` | Every chat, widget, conversation and end-user route |
| Origin allow-list | The browser `Origin` must match your list | Every route the widget calls by XHR. Not the OAuth callbacks (a provider redirect carries no `Origin`) and not the platform-hosted invitation page. |
| Chat User identity | A verified SSO token, OTP cookie, or cloud-login session | Everything that reads or writes something belonging to a person |
| Workflow allow-list | A key issued for one workflow may not reach another | Every route that takes a `harness_id` |

Two properties follow from this and are worth stating plainly:

- **A `contact_id` you send is not an identity.** It is profile metadata. Anyone holding the public chat key can set it to anything, so it never grants access to another person's conversations, uploads, or memory. Only a verified sign-in does.
- **Verification fails closed.** An invalid token is a 401; an *unreachable* JWKS endpoint is a 503, never a silent downgrade to anonymous. Otherwise blackholing your IdP would be a way to strip a user's group restrictions.

## How identity flows to KB access

Once a user is signed in, you can restrict individual knowledge bases to specific groups. This works for both flavors: SSO users carry groups from their JWT claims, and OTP users get groups assigned to them in the dashboard. Group names are opaque strings matched exactly and case-sensitively, so Entra GUIDs, Okta display names, and Keycloak role paths all work as-is.

At query time, a knowledge base whose allowed-groups list does not intersect the user's groups is silently dropped from retrieval — the user gets no results from that source and no "permission denied" error, so they cannot even tell the source exists. A knowledge base with no allowed groups is public to the tenant.

This page is deliberately brief on the access model. For how groups are created and assigned, how effective groups are resolved, and the precedence rules, see [Chat Users and Groups](/docs/administration/chat-users-and-groups).

## Right to be forgotten

A signed-in Chat User can erase themselves. This is meant to be wired to a "Delete my account" control your host page renders. The request is answered for whoever the widget's other `/end-user/me` routes recognize: the session cookie this platform issued at sign-in or, on SSO passthrough, the host page's token in `X-End-User-Token`. The compatibility API path retains `end-user` in its URL for this release.

```http
DELETE /api/v1/end-user/me HTTP/1.1
Host: your-chatflow-host
Cookie: __chatflow_eu=<session-cookie>
Origin: https://your-site.example.com
```

A `204 No Content` confirms that a record was erased. A request that names nobody gets `401`, so a "your data was deleted" message is never shown for a deletion that did not happen. A `503` means the erasure did not complete; part of the data may already be gone, and a retry finishes it. The effect:

- The Chat User record is removed, and with it what the assistant remembers about the person.
- Their conversations stay in your statistics with their counts, token usage, channel, agent and ratings, but the text of every message (theirs and the assistant's), attachments, contact-form fields and feedback comments is erased and cannot be restored. Such a conversation shows *Erased at the person's request* (see [Erased conversations](/docs/administration/conversations#erased-conversations)).

The same erasure is available server to server, for a data-subject request your team handles. Delete the Chat User on the [Audience](/audience) page, or call `DELETE /api/v1/end-users/{end_user_id}` (or `POST /api/v1/end-users/batch-delete` with a list of `ids`) with an `admin`-scoped API key or the personal access token of a member who may manage Chat Users. These routes erase exactly what the self-service request erases.

The companion routes the widget uses are `GET /api/v1/end-user/me` (read the current identity) and `POST /api/v1/end-user/logout` (clear the cookie without deleting the record). The widget routes validate the request origin against your widget's allowed origins.

## Admin visibility

Once users sign in, you can see them in two places without leaving the dashboard.

- Conversations list — a User column shows the email with a shield icon for SSO or a mail icon for OTP, and a tooltip with the sign-in method and group count. Anonymous conversations show an italic "anonymous".
- Conversation detail — the meta panel surfaces the email, display name, sign-in method, assigned groups, and the stable user ID (handy for support tickets).

The Audience area at [/audience](/audience) lists every user across both methods, their sign-in source, and the groups that gate their KB access.

## Troubleshooting

Invalid Chat User token despite a valid-looking JWT — use Test a token on the Sign-in tab with the actual token; the error is precise ("wrong audience", "unknown issuer", and so on). Confirm the token's `iss` matches the saved issuer exactly, including any trailing slash (Auth0 is slash-sensitive). `X-End-User-Token` remains the compatibility wire-header name.

Widget sends no token — confirm the embed uses SSO passthrough mode and that the host-page token provider returns the raw JWT string, not a wrapped object. Inspect a chat request in the browser network panel and check that the `X-End-User-Token` header is present.

CORS errors on test pages — `X-End-User-Token` is whitelisted in the CORS preflight out of the box. If you still see CORS errors, a reverse proxy is likely stripping the header; check your proxy or CDN configuration.

OTP email does not arrive — start with the readiness panel on the Sign-in tab; "Verification codes cannot be delivered" means no System Email backend is configured, and the code-request endpoint still answers 204, so nothing else would have told you. If readiness is green, check the server logs: a send-failure event means SMTP or Resend returned an error worth inspecting. Also check spam, and set the from-address to one that passes SPF and DKIM for your domain.

Nobody can get past the captcha — if only one of `HCAPTCHA_SITE_KEY` / `HCAPTCHA_SECRET_KEY` is set, the challenge is skipped and readiness shows a warning. If both are set and the widget shows "Verification could not be loaded", your host page's Content-Security-Policy is blocking `js.hcaptcha.com`.

Signed in with a cloud account but the widget still shows a sign-in button — that was a real defect before 2026-08-13 on tenants using Personal cloud login without OTP or SSO. Upgrade; there is no configuration workaround.

Signed in but responses do not personalize — the agent's persona has to actually use the identity. Per-user memory and personalized greetings depend on the persona referencing the user; see [Personas](/docs/concepts/personas).

Groups changed in the IdP but the bot sees the old ones — groups are re-read from the JWT on every request, so force a token refresh in the host page. If the user is in Entra group overage, their groups come from Microsoft Graph when a connection can read them (see the note under Microsoft Entra ID), and are otherwise the ones stored from their last token that listed them.

## Related

- [Chat Users and Groups](/docs/administration/chat-users-and-groups) — the full identity and access model
- [GDPR](/docs/administration/gdpr) — the broader compliance picture
- [Embeddable widget](/docs/channels/widget) — anonymous embed and streaming setup
- [Connections](/docs/concepts/connections) — OAuth connections, including per-user delegated sign-in for agent actions
