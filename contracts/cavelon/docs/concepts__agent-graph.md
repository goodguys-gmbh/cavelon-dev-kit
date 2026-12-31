# The Agent Graph

> How Cavelon runs a graph of specialized agents in one conversation — the execution loop, handoffs, consults, and proven topology patterns.

Every [harness](/docs/concepts/harnesses) in Cavelon contains an agent graph: one or more LLM-powered agents connected by directed edges that define how a conversation can move between them. Instead of one mega-prompt that tries to do everything, you build a team of specialists — each with its own model, instructions, tools, and knowledge bases — and let the graph decide who handles what.

This page covers the conceptual and runtime half of the graph: what it is, how the execution loop walks it, and how agent-to-agent connections (handoffs, consults, dynamic sub-agents) actually behave. The same canvas also hosts deterministic orchestration nodes and pipeline edges; that side — Hybrid orchestration — is covered separately, as is the durable case file those workflows share, [Run State](/docs/concepts/run-state).

## The Agents workspace

The [Agents](/agents) page keeps the graph in view. Its header separates the published version from the configuration you are editing: **Editing draft** means saved edits have not been published. **Not activated yet**, **Paused**, and **Archived** describe different lifecycle states. A **Published with exception** warning refers to the published version; open it for the unmet checks, the person, date and recorded reason.

Use the toolbar above the canvas:

- **Element** opens a searchable list of agents, optional Chat/Trigger Start nodes, flow controls, data steps, integrations, outputs, building blocks and notes. Choose a group or search for a node by name.
- **Architect** opens the Harness Architect (Beta) to help design or improve this solution.
- **Test** opens a start node's inputs, or takes you to the Playground or test suites when permitted. Choosing a start does not run it. In its panel, review the inputs and the **Live / Dry run** setting before starting: Live can send, write and generate for real.
- **Checks** opens graph errors and warnings. Choose an item to locate it or **Open** to edit it. **Graph checks passed** does not mean the publication readiness checks have passed.
- The **gear** opens **Workspace execution settings**: maximum turns, history token budget and history message count. These settings apply to every solution in this workspace.
- The **book** opens this documentation. **More actions** holds snapshots, history/restore, import/export, keyboard shortcuts, activation/readiness and Dev-Kit setup, according to your permissions.

**Review** shows unpublished changes and refreshes publication readiness before publishing. Its adjacent **Publication actions** menu offers discard and rollback where allowed. Those actions still require their own review; overrides and affected waiting runs keep their confirmations. Other solution pages continue to show an unpublished-changes notice.

When machine-key triggers run this solution, a visible expandable notice explains whose permissions those runs use and how edits affect them. Workspace and service restrictions remain visible separately.

A run started on the canvas appears in the dock below it. The dock says **Live run** or **Dry run**, shows progress, waiting or failure, and offers **Stop**, **Workbench** and an expandable **Trace**. Zoom, fit-view and full-screen controls sit at the bottom left; the bottom-right map button shows or hides the mini-map. Full screen retains the workspace tools and status.

The Dev-Kit introduction links to the [latest GitHub download](https://github.com/goodguys-gmbh/cavelon-dev-kit/releases/latest). Dismiss it with **×** to remember that choice for your account in this browser across solutions. **More actions → Dev-Kit setup…** remains available, and **Show Dev-Kit introduction** brings the introduction back. Setup gives you commands for this instance and the selected solution; no credentials are included in the teaser.

## What the agent graph is

The agent graph is the topology of agents plus the edges that connect them. A run starts at the harness entry point — a Chat Start node (or legacy entrypoint agent) for chat, widget, [Playground](/playground), and API requests, or a Trigger Start node for scheduled, webhook, and email starts. From there, the conversation flows through the graph until an agent produces a final response.

> [!NOTE]
> **Streaming and deterministic stages.** A chat turn streams word by word when it runs on a single agent — including a Chat Start node that leads straight to one agent, which is the shape a published Solution requires. Add a deterministic stage after that agent and the turn runs through the orchestration engine instead, which delivers each stage's answer in one piece: the reader waits, then sees the whole reply at once. It is a real trade — worth making deliberately when a pipeline earns it, and worth knowing about when a bot suddenly stops streaming.

```mermaid
flowchart TB
    User([User message]) --> Entry[Entrypoint agent]
    Entry --> Decision{Reasoning}
    Decision -->|Can handle| Direct[Handle directly]
    Decision -->|Needs specialist| Handoff[Hand off]
    Handoff --> Specialist[Specialist agent]
    Direct --> Tools[Tools and knowledge bases]
    Specialist --> Tools
    Tools --> Response([Response to user])
```

### Two kinds of edges

Two edge families coexist on the same canvas:

- **Agentic edges** (handoff, consult) — the LLM decides what comes next. The model reasons about the conversation and chooses whether to transfer control or query a colleague.
- **Deterministic edges** (pipeline, condition, error) — the platform runtime decides. The source node cannot decline; output flows to the target automatically.

This page focuses on the agentic edges. Most production graphs end up hybrid: an agent extracts intent, deterministic nodes route and persist facts, and specialists do the domain work.

### The graph is a state machine

Each agent is a state. Each handoff is a transition. The runtime walks the graph by switching the active agent based on LLM decisions. There is always exactly one active agent at any point — but a single request may pass through several agents before a response is returned.

### Transparent to the caller

From the outside there is one chat endpoint. The caller never needs to know which agent handled the request. Internally the conversation may traverse triage, a specialist, and several tool calls — the client simply receives a stream of events, including `agent_handoff` markers for observability.

## Why multiple agents instead of one

A single agent with every tool and a long system prompt works fine for simple use cases. As complexity grows, splitting into specialized agents gives you precise control over each role:

- **Different models per role** — Use a cheap, fast model for a triage agent that only classifies intent. Use a powerful model for specialists that orchestrate complex tool calls. Cut costs without sacrificing quality.
- **Scoped tools and knowledge** — Each agent only sees its own tools and [knowledge bases](/docs/concepts/knowledge-bases). Fewer tools per agent means better tool-calling accuracy.
- **Focused system prompts** — Each agent gets a short, focused prompt for its specific role instead of one prompt full of competing instructions.
- **Independent guardrails** — Assign different safety filters per agent, matched to what each agent actually does.

## Shared conversation context

When one agent hands off to another, the full conversation history travels with it. All agents in a request share a single conversation context that also carries memory context, retrieval metadata, execution events, guardrail results, and UI directives. A specialist never starts blind: it sees everything the user and previous agents said.

## The execution loop

Under the hood, the platform runs a deterministic loop that repeats until completion:

```mermaid
flowchart TB
    Start([Request received]) --> Resolve[Resolve the entry agent]
    Resolve --> Model[Call active agent LLM with context]
    Model --> Decision{Model output}
    Decision -->|Final answer| Done([Return response to user])
    Decision -->|Tool calls| Exec[Execute tool calls and collect results]
    Exec --> Append[Append tool results to context]
    Append --> TurnCheck{Max turns reached?}
    TurnCheck -->|No| Model
    TurnCheck -->|Yes| Done
    Decision -->|Handoff| Switch[Switch active agent to handoff target]
    Switch --> Model
```

Each model call has three possible outcomes:

1. **Final output — stop.** The model produces a text response with no tool calls or handoffs. The loop ends and the response streams to the user.
2. **Tool calls — execute and loop.** The model requests one or more tool calls. The runtime executes them, appends the results to the context, and calls the model again.
3. **Handoff — switch agent and loop.** The model invokes a handoff. The runtime switches the active agent and continues the loop with the new agent's instructions and tools.

**What "turn" means on this page.** A turn is **one LLM round-trip** — one call to the model and the response that comes back. That is the unit `AGENT_MAX_TURNS` counts and the unit the loop above walks. It is not the same as a **run** — one inbound message answered end to end, which normally contains several turns — and it is not the same as a conversational exchange. [Anatomy of a run](/docs/concepts/anatomy-of-a-run) is the page about runs; this one counts round-trips.

The loop is bounded by a **max turns** limit (`AGENT_MAX_TURNS`, default: 25, configurable). Each model call counts as one turn, so a request can never spin indefinitely on tool calls or circular handoffs. Because a single turn can fire several (parallel) tool calls, max turns governs hand-off / consult routing depth rather than the raw number of tool calls — a retrieval-heavy agent routinely spends 7–11 tool calls inside far fewer turns.

To bound tool usage directly, set a **tool-call limit** independent of turns. Click the agent on the [Agents](/agents) canvas to open its **Node Workbench**, go to the **Tools** tab, expand the assigned tool row, and use **Advanced limits → Max calls per message**. A configured limit appears as a small **Max N** chip on the tool row; tools with no cap remain unlimited. A global backstop also applies via `AGENT_MAX_TOOL_CALLS` (default: 0 = unlimited). When a tool reaches its cap the runtime returns a "limit reached" result to the model — so it stops calling that tool and finishes with what it has — instead of hard-stopping. Caps reset every user message. The global backstop counts only external-action built-ins and webhooks (the same scope governance controls); it never counts internal orchestration tools (Run State read/update, `show_form`, sub-agent spawning), so an exhausted budget can't drop a Run State write or break the graph. The global backstop does not stop hosted `web_search`, hand-offs/consults or MCP tools. A **Max calls per message** limit does hold for an MCP server, whose tools share it; its calls do not count towards the global backstop. For web search the limit holds where the platform runs the search. Searches run by the model's provider cannot be counted, so there the limit is not held. In a realtime voice call each user turn counts as a message: the caps reset when the caller has finished speaking. A capped tool also has a ceiling for the whole call, its cap times `REALTIME_TOOL_SESSION_CALL_CEILING_FACTOR` (default 10), which no new turn resets.

When the limit is hit, the platform does not hard-stop and dump the last partial output. Instead it makes one final, graceful **synthesis** call: it feeds the conversation so far and asks for the best possible final answer from whatever the agent gathered — so the user gets a coherent response (or a clear "I couldn't finish, here's what I found") rather than a raw error. The agent's own model writes that answer under the agent's own instructions, so its answer rules (citations, what it must not assess) still apply; it gets no tools and, on a reasoning model, the lowest reasoning level the model declares. Only when that call fails or writes nothing does the tenant's fast utility model write it, and when that fails too, the user gets a short notice that the answer could not be finished. The same synthesis answers a turn whose model stopped with nothing but its reasoning. The synthesis is schema-aware: for a structured-output agent (one whose output mode is `structured_json`), it generates against the agent's output schema and validates the result the same way the SDK would.

> [!NOTE]
> Structured-output agents have a known edge here. If the schema-constrained synthesis can't produce output that validates against the agent's schema, the platform falls back to surfacing the plain max-turns error for that turn rather than returning invalid structured data. If you see this on a `structured_json` agent, the usual fix is to raise its max turns or simplify the work it does per turn.

> [!TIP]
> The compiled graph is cached briefly for performance. After you edit agents, edges, or tools, changes take effect on new requests within about a minute.

### Conversation history management

On each request, the platform loads recent messages up to the configured history token budget (default: 8,000 tokens, overridable per agent). When a conversation outgrows that budget, older messages are compressed into a rolling summary by a fast utility model and prepended to the context — so the model retains awareness of the early conversation even in very long sessions. The summary is generated asynchronously after the response is streamed, so it adds no latency; it is used on the next turn. This is separate from the Memory system, which stores persistent facts about a contact across sessions.

## Conversation flow

Here is a typical request walking through a multi-agent graph:

```mermaid
sequenceDiagram
    participant U as User
    participant E as Entrypoint agent
    participant S as Specialist agent
    participant KB as search_kb
    participant WH as Webhook tool

    U->>E: "I need to return an order"
    E->>E: Reasoning: this is a returns question
    E->>S: Handoff to Returns agent
    S->>KB: search_kb("return policy")
    KB-->>S: Relevant policy chunks
    S->>WH: create_return_request(order_id)
    WH-->>S: Return label and confirmation
    S-->>U: "I have initiated your return..."
```

One request, one loop, one shared context — the user sees a single coherent conversation even though two agents and two tools were involved.

## Handoffs

A handoff transfers the conversation to another agent. The source agent's model decides to invoke it; the runtime moves the shared context to the target, and from that point the target agent speaks directly to the user.

```mermaid
sequenceDiagram
    participant U as User
    participant SA as Source agent
    participant RT as Runtime
    participant TA as Target agent

    U->>SA: Message
    SA->>SA: Reasoning: user needs specialist help
    SA->>RT: Invoke handoff to target agent
    RT->>RT: Transfer conversation context
    RT->>TA: Run target agent
    TA->>TA: Tool calls as needed
    TA-->>U: Response streamed to user
```

Handoffs are directed: agent A can hand off to agent B without B necessarily being able to hand back. You create them in the graph editor on the [Agents](/agents) page by dragging from one agent to another, or from the agent's **Calls** tab.

Each handoff is exposed to the source agent's model as a function with a description. That description is the routing contract — it tells the model when to transfer. Write it like a routing rule: "Use this handoff when the customer wants to check availability or make a reservation." If you set no override, the target agent's default handoff description is used.

> [!WARNING]
> The most common handoff mistakes are: circular handoffs with no exit condition (A hands to B, B hands straight back), and vague triggers ("hand off when appropriate" gives the model nothing to act on). No return edge is needed: every new message starts at the entry agent again, which routes it afresh. Be specific about when to transfer — and when not to.

### Typed handoff inputs

By default a handoff carries nothing but the conversation — the target agent picks up the shared context and continues. Sometimes you want the *routing* agent to do a little structured work before it lets go: pull the order number out of the message, classify the intent, flag urgency. A **typed handoff input** lets you declare those parameters on the handoff edge, and the platform turns them into arguments the source agent's model must fill in on the handoff function it calls.

Think of it as giving the handoff a small form. With no fields declared, the handoff the source agent sees is a bare "transfer to Returns agent" button. Declare fields and it becomes "transfer to Returns agent, and while you're at it fill in `order_id`, `return_reason`, and whether this is `urgent`." The extraction happens once, at the moment of transfer, by the agent best positioned to do it — instead of the target agent re-asking the user for details that were already on screen.

Each field has a **name**, a **type** (`string`, `number`, `integer`, `boolean`, or `array`), an optional **description** (shown to the source agent's model to guide what to put there), and a **required** flag (on by default). You declare them on the connection's card in the Node Workbench. On the [Agents](/agents) canvas, click the pill at the middle of the handoff line — or click the source agent node and pick the **Calls** tab — then find that connection under **Outgoing call edges**. The card's **Instruction payload** block is where the fields live: **Add field**, name it, choose the type, leave **req** on or switch it off, and write the description the source agent's model will read. **Save connection** commits them. A handoff may declare up to eight fields.

**array** is a list of text entries — use it when the source agent should pass several of something (every requirement the guest named, each symptom the customer listed) rather than one sentence the target has to take apart again. It is deliberately the only collection type: there is no list of numbers, no list of objects and no nesting. In the field editor you pick `array (list of text)` from the same type dropdown; what travels on the wire is a real list, so the target agent receives typed entries instead of a string it must split.

When the source agent invokes the handoff, the runtime captures the filled payload and, by default, injects it into the target agent's input as a system message — so the target opens its turn with the structured parameters already in hand:

```text
Instruction from triage (handoff payload):
{
  "order_id": "A-1001",
  "return_reason": "wrong size",
  "symptoms": ["seam split", "colour ran"],
  "urgent": false
}
```

The **Inject as target system message** switch on the same card (`inject_as_system_message`, on by default — it appears once the connection has at least one field) controls that final step. Keep it on: with it off, the source model is still forced to fill the fields, but the target never receives them — the graph editor flags this as almost always a bug. Only turn it off if you have a deliberate reason to force the extraction without surfacing it to the target.

> [!NOTE]
> Typed handoff inputs are optional and additive. A handoff with no declared fields behaves exactly as before: control transfers and the target reads the shared conversation. Reach for them only when forcing structured extraction at the transfer point earns its keep — for example, when the target needs an identifier or a classification to start work immediately.

## Consults

A consult is a different kind of agent-to-agent connection. Instead of transferring control, the calling agent silently queries a specialist: the consulted agent runs in the background — including its own tool calls and knowledge base searches — and its answer comes back to the caller as a tool result. The calling agent then synthesizes the final response in its own voice.

```mermaid
sequenceDiagram
    participant CA as Calling agent
    participant CT as Consult tool
    participant SA as Specialist agent
    participant T as Tools

    CA->>CA: Reasoning: I need specialist input
    CA->>CT: consult_specialist(question)
    CT->>SA: Run specialist with question
    SA->>T: Use assigned tools (KB search, etc.)
    T-->>SA: Tool results
    SA-->>CT: Specialist answer
    CT-->>CA: Answer as tool result
    CA->>CA: Synthesize final response
```

The platform creates a `consult_<slug>` tool on the calling agent for each consult edge. In the graph editor, consults render as dashed arrows; handoffs are solid.

Because the caller writes the answer, a consulted agent should not shape it for the reader. Set its **Response rules** (Identity tab) to keep **Citations** on Inherit, so the caller gets the sources, and to turn the other rules off: its voice and style are the caller's to set. Plain language never reaches a consulted agent: the consult drops that layer, so only the caller simplifies. See [Recommended rules by role](/docs/concepts/prompt-composition#recommended-rules-by-role).

### Handoff vs consult

| | Handoff | Consult |
|---|---------|---------|
| **Control** | Transfers to the target agent — the target speaks to the user | Calling agent stays in control |
| **User sees** | The target agent's response, streamed directly | Only the calling agent's synthesized response |
| **Latency** | Lower — one generation | Higher — the specialist generates, then the caller rephrases |
| **Multi-specialist** | One specialist per handoff | Can consult multiple specialists in one turn |
| **Graph editor** | Solid arrow | Dashed arrow |
| **Best for** | Clear domain routing ("handle this for me") | Gathering expertise ("tell me about this so I can answer") |

### Parallel consultations

When an agent has consult edges to multiple specialists, the model can call several consult tools in parallel — if **Parallel Tool Calls** is enabled on the agent. This lets an orchestrator gather input from several domains simultaneously and combine the answers into one response. Not all models parallelize reliably: advanced models do, while some serialize the calls across turns regardless of configuration.

If the consulted agent uses structured output, the calling agent receives the validated JSON (serialized as a string) as the tool result — useful when one agent classifies or extracts data for another to act on.

### Choosing between them

Use a **consult** when:

- The orchestrator needs input from multiple specialists to compose one answer
- The orchestrator should enrich its response with specialist knowledge while keeping its own voice
- The calling agent should filter or combine specialist answers before presenting them

Use a **handoff** when:

- The question clearly belongs to one domain — handoff is faster, with no double generation
- The specialist should speak directly to the user in its own voice
- Latency matters — handoff avoids the orchestrator rephrasing the answer

## Dynamic sub-agents

> [!NOTE]
> Dynamic sub-agents are **experimental**. Behavior and limits may change.

`spawn_subagents` is a built-in tool you assign to a normal parent agent. It is not a graph edge and creates no saved agents. During a turn, the parent can decide that independent subtasks would be faster in parallel, then call the tool with runtime worker specifications — per-worker role, system prompt, objective, data and context, constraints, output mode, and an optional JSON schema.

```mermaid
sequenceDiagram
    participant P as Parent agent
    participant ST as spawn_subagents tool
    participant W1 as Worker A
    participant W2 as Worker B
    participant T as Read-only tools

    P->>P: Reasoning: work can be split
    P->>ST: Worker specs (role, prompt, objective, output mode)
    par Worker A
        ST->>W1: Run ephemeral agent
        W1->>T: Optional KB, document, or web search
        T-->>W1: Evidence
        W1-->>ST: Compact result
    and Worker B
        ST->>W2: Run ephemeral agent
        W2->>T: Optional KB, document, or web search
        T-->>W2: Evidence
        W2-->>ST: Compact result
    end
    ST-->>P: Ordered worker results
    P->>P: Synthesize final answer
```

Use `spawn_subagents` when the subtasks are independent, the worker roles depend on the user's prompt rather than fixed design, and the parent should receive capped summaries instead of bloating its own context — for example, the same analysis run across several topics, parallel research, or document-by-document extraction. Use consult edges instead when the specialists are stable, reusable roles that deserve persistent prompt, tool, and model configuration as first-class graph nodes.

Current boundaries: workers are read-only — they cannot write [Run State](/docs/concepts/run-state) or use mutating tools (email, KB indexing, webhooks, MCP mutations) — and they cannot recursively spawn their own workers. The worker model is set once on the tool assignment: **Inherit** stores none and takes the model the tool or the tenant's binding names, else the parent's; **Use parent model** stores `worker_model: null` and always runs on the parent agent's model. A worker model that is not active in the tenant runs on the parent's model too. The worker's reasoning level is set there too: **Automatic** stores none on the assignment and inherits the level the tool or the tenant's binding supplies, or, where neither does, the worker model's nearest level to `low`. A level the worker model does not offer — chosen on the assignment or inherited — blocks saving the assignment, because every run would fail to build; choose one of the model's levels for that agent. The save is judged on the agent's whole sub-agent configuration: its skills, its own assignments and the tool's configuration together, as the build merges them. An active assignment can keep an unchanged legacy error while you repair another setting. Switching an assignment back on checks its stored worker settings again. The check follows the build's own order. At equal positions, the build and save check order skills and skill tools by target slug, then tenant before platform, then target ID. When a package creates multiple sub-agent tools directly on an agent, their new assignment IDs determine the order. The preview checks the possible outcomes and refuses an unresolved order above ten such links or 256 distinct worker states. The same goes for any other change that moves an agent's workers onto such a level, judged as the build sets the worker up: a model whose levels are only `none` is sent no level, a level nobody states is mapped onto the model's own, and a level the worker model's own request defaults add counts like a stated one. The changes judged are editing a skill's tools, switching a skill off or deleting it, giving an agent a skill or changing its skill, changing an agent's model or switching an agent back on, adding, editing, switching off or deleting a model in the registry (its levels, provider, endpoint or request defaults), loading a preset without **Replace**, a bulk model migration and its rollback (the preview lists each agent the apply would stop as a blocker, judged on exactly the rows the apply rewrites; a rollback that would stop one is refused with `422`), importing a solution package, editing or deleting your own copy of the tool, and editing, enabling, disabling or removing the tool's tenant configuration. A solution's published agents and the agents of its unpublished draft are both judged. A tool configuration that names both a worker model and a level is judged on that pair as soon as it is saved, before any agent uses it. The change is refused and names each agent and its solution. A platform skill is shared by every tenant: an edit of its tools, switching it on or off and deleting it are judged in each tenant whose agents hold it, with that tenant's own models and configuration, and the refusal names only your own agents and gives just a count for each other tenant; an agent that takes the skill at the same time waits for that edit and is judged on its result. Where a restore inside a rollback meets such an edit, it is refused as `import_preview_stale` (or, for a rollback, `publication_changed`): review it again and repeat it. A package import is judged on the models, tools and configuration it writes, for the agents it brings and for every agent it keeps, published or in a draft; where two links it writes share a position, every combination they can give is judged, and the stored result is judged once more before the import is saved. Changes are judged one at a time per tenant, each on the state the previous one left. A change that leaves an already broken worker as it was, removes an agent's last worker, or touches nothing a worker depends on (a model's name, a setting other than the worker model, level and tool name) goes through, and an assignment's or the tool configuration's stored error that the edit leaves as it was does not block an edit that repairs another part of it, or an edit of something else. Loading a preset with **Replace** and deleting all models are not judged: they deactivate the models agents run on by design. Playground and run traces expose dedicated sub-agent spans for live inspection.

## Guardrail direction

Guardrails are assigned per agent, and each assignment has a direction that controls where in the loop it runs:

| Direction | When it runs | Use case |
|-----------|--------------|----------|
| Input | Before the agent processes the message | Block prompt injection, hate speech, off-topic requests |
| Output | After the agent generates a response | Filter PII, enforce brand voice, block unsupported claims |
| Both | On both input and output | General content policy enforcement |

Because guardrails attach at the agent level, different agents in the same graph can enforce different policies. But where each direction actually fires depends on the agent's position in the run: **input** guardrails run once per run, on the agent that starts it, and **output** guardrails run only on the agent that produces the final response. A handoff transfers control inside a run that is already under way, so an input guardrail on an agent reachable *only by handoff* never fires — while consult targets and pipeline stages each start their own run and do fire. The graph check reports the handoff-only case as a warning. Put input screening on the entry agent, and output screening on whichever agents can answer the user last. See [Where guardrails run in a multi-agent graph](/docs/concepts/guardrails#where-guardrails-run-in-a-multi-agent-graph) for the full picture.

## Graph topology patterns

A few shapes cover almost every production graph:

```mermaid
flowchart TB
    subgraph single["Single agent"]
        A1([User]) --> B1[Agent]
    end

    subgraph hub["Hub and spoke"]
        A2([User]) --> B2[Triage]
        B2 --> C2a[Specialist A]
        B2 --> C2b[Specialist B]
        B2 --> C2c[Specialist C]
    end

    subgraph chain["Chain"]
        A3([User]) --> B3[Step 1]
        B3 --> C3[Step 2]
        C3 --> D3[Step 3]
    end

    subgraph fallback["Fallback"]
        A4([User]) --> B4[Specialist]
        B4 -.->|cannot handle| C4[General agent]
    end
```

- **Single agent** — One agent handles everything. Good for simple Q&A bots with one domain.
- **Hub and spoke** — The most common pattern. A triage agent routes to specialists via handoffs; specialists can hand back to triage when the topic shifts.
- **Chain** — Sequential handoffs where each agent performs one step, such as intake, qualification, then booking.
- **Fallback** — A specialist tries first; a general-purpose agent handles whatever falls outside its scope.
- **Consultation** — An orchestrator consults specialists silently (dashed edges) and synthesizes a combined response. Best when one answer needs input from multiple domains.
- **Dynamic sub-agents (experimental)** — The orchestrator spawns temporary workers for the current task. Best when parallel workers should be invented from the prompt rather than designed as permanent graph agents.
- **Hybrid workflow** — An agent extracts intent into structured JSON, deterministic nodes persist facts to [Run State](/docs/concepts/run-state) and branch, parallel specialists are joined, and an output step delivers the result. Combines agent flexibility with pipeline auditability; see Hybrid orchestration. This is the recommended default for production workflows.

## Worked example: e-commerce support

A retail support bot using the hub-and-spoke pattern:

```mermaid
flowchart TB
    User([Customer]) --> Triage[Triage agent<br/>gpt-5-nano]
    Triage -->|product questions| Product[Product specialist<br/>gpt-6-luna]
    Triage -->|order issues| Order[Order support<br/>gpt-6-luna]
    Triage -->|returns and refunds| Returns[Returns agent<br/>gpt-6-luna]
    Product --> KB1[search_kb<br/>Product catalog]
    Order --> WH1[webhook<br/>Order API]
    Returns --> WH2[webhook<br/>Returns API]
    Returns --> KB2[search_kb<br/>Return policy]
```

The triage agent runs a small, fast model — its only job is to classify intent and pick a handoff, so it needs no tools and a short prompt. Each specialist runs a mid-tier model and sees only what it needs: the product specialist searches the catalog [knowledge base](/docs/concepts/knowledge-bases), order support calls the order API via a webhook tool, and the returns agent combines a policy knowledge base with a returns webhook. A customer asking "where is my order?" is classified by triage, handed to order support, answered from the live API — and never notices that three configurations were involved.

The same shape adapts to other domains by swapping the specialists: billing, technical support, and onboarding for SaaS; scheduling, insurance, and FAQ for clinics; benefits, IT, and policy for internal HR bots.

## Prompt composition

Every agent's final system prompt is composed at runtime from layered parts: the tenant-wide **Persona** (who the assistant is — voice, brand, global rules), the **agent's own instructions** (what this specific agent does — scope, routing, tool usage), and **runtime sections** the platform injects as needed — memory context for the current contact, knowledge base guidance and citation rules when retrieval is attached, skill overlays, and language or formatting directives. You write the persona once and the per-agent instructions per role; the platform assembles the rest. Each agent inherits the persona's response rules, and its own **Response rules** (Identity tab) can turn single rules off or give response style, language or plain language a value of its own.

> [!NOTE]
> See [Prompt composition](/docs/concepts/prompt-composition) for every layer, its ordering, and how to inspect the assembled prompt.

## Reuse a building block on the canvas

The **Element → Building blocks** menu entry above the canvas opens a focused visual picker for approved [Solution Library building blocks](/docs/concepts/workflow-catalog#add-a-building-block-from-the-canvas). Search by outcome or capability, compare the structural portraits, and insert the chosen block directly into the current harness.

The picker deliberately excludes complete solution blueprints. It inserts the block's agents, nodes, and connections as an unwired fragment below the existing graph; you then connect or replace its entrypoint, validate the result, and test the affected paths. The whole insertion is one Undo step.

Use **Explore full library** when you want editorial discovery, complete listing details, installed-version history, or a standalone solution blueprint.

## Selecting nodes on the canvas

A plain click on an agent or node opens its **Node Workbench** — single click and double click both do, there is no separate side panel. A click on the pill at the middle of an agent-to-agent connection opens the *source* agent's Workbench on its **Calls** tab, where that connection has a card under **Outgoing call edges**; a click on the connection's line opens the **Connection** dialog, where its type can be changed. To *select* nodes without opening them — so you can move or delete several at once — hold the platform modifier:

- **⌘/Ctrl + click** toggles a node into the selection, one at a time.
- **⌘/Ctrl + drag** on empty canvas draws a dotted selection box; every node the box touches is selected. Release to keep the selection.
- **Double-click and drag** on empty canvas draws the same box without a key: click twice, keep the button down on the second click, and drag. A double click with no drag still zooms in.

With several nodes selected you can drag them together to reposition the group, or press **Delete/Backspace** to remove them (deletions still go through the usual confirmation dialog). A plain drag on empty canvas still pans the view, and plain drag on a node moves just that node. The modifier is ⌘ on macOS and Ctrl elsewhere — the hint chip at the bottom of the canvas shows which applies to you.

Notes sit behind the nodes and their connections, so a note can frame a group of nodes without covering them. A line that starts with `#`, `##` or `###` shows as a heading, each one size smaller than the one before (a single `#` needs a space after it, so a tag such as `#billing` stays text), and a line that starts with `- ` as a list item. Inside a line, `**bold**`, `*italic*` and `~~struck~~` show as such. Click the note to edit its text; while you edit, the **B** and *I* buttons at its top, or ⌘/Ctrl+B and ⌘/Ctrl+I, put the marks around the selected text.

## Editing safety net: undo, redo, and snapshots

Every change you make on the canvas — creating or deleting agents and nodes, rewiring edges, editing tool assignments, moving nodes, and editing sticky notes — is captured as an automatic snapshot of the harness. **Cmd+Z / Cmd+Shift+Z** (or the toolbar arrows) walk backward and forward through that history. Undo history is per harness, kept for the last 50 edits or 24 hours (whichever preserves more), and survives page reloads.

Three things are worth knowing:

- **Undo is harness-local.** Restoring an earlier canvas state never rewrites tenant-wide assets — a webhook tool, guardrail, or knowledge base you edited on its own page keeps its current configuration. Only entities that were deleted entirely are recreated from the snapshot so agent references keep resolving.
- **Big operations are one undo step.** Inserting a Solution Library building block, importing a graph package, or letting the Harness Architect rebuild the graph each lands on the history as a before/after pair — one Cmd+Z reverts the whole operation, one Cmd+Shift+Z re-applies it.
- **Named save points.** *Save snapshot…* (Agents **More actions** menu) creates a labeled snapshot you can restore any time from *History & snapshots…*; pin a snapshot to exempt it from retention pruning. Restoring is itself undoable.

Undo history is shared per harness, but each browser tab tracks its own position in it — two operators undoing on the same harness simultaneously can surprise each other. For tenant-wide recovery (all harnesses plus shared assets), use [Backup & Restore](/docs/administration/backup-and-restore) instead.

## Automate it

The graph on this page can be built with an `admin`-scoped API key, agent by agent and edge by edge:

| Method and path | What it does |
|---|---|
| `POST /api/v1/agents` | Create an agent in a harness |
| `PATCH /api/v1/agents/{agent_id}` | Change an agent's instructions, model or output settings |
| `POST /api/v1/agents/{agent_id}/handoffs` | Connect two agents: `to_agent_id` and `edge_type` (`handoff`, `consult` or `pipeline`) |
| `POST /api/v1/agents/{agent_id}/tools` | Assign a tool, with optional `config_overrides` |
| `POST /api/v1/agents/{agent_id}/skills` | Assign a skill |
| `POST /api/v1/agents/{agent_id}/guardrails` | Assign a guardrail |
| `POST /api/v1/agent-graph/edges` | Connect agents and workflow nodes by node reference, see [Automate it](/docs/reference/nodes-and-edges#automate-it) |
| `POST /api/v1/agent-graph/validate?harness_id={harness_id}` | Run Graph Check, optionally with a proposed edge, without saving it |
| `POST /api/v1/agent-graph/import/runtime-options?requirement_key={key}` | List possible destinations for one runtime requirement. Preview checks compatibility |
| `GET /api/v1/agent-graph/export?harness_id={harness_id}` | Export the harness as a solution package; `include_tenant_wide=true` adds the [tenant-wide sections](#what-a-solutions-package-may-change); `format_level=<n>` writes it for [an instance on an older version](#moving-a-package-to-an-instance-on-another-version) |
| `POST /api/v1/agent-graph/import/preview` | Check a package against this tenant without writing |
| `POST /api/v1/agent-graph/import` | Install a package. Needs a dashboard session or a personal access token; a tenant API key is refused with `403` |

Graph Check and the runtime options query declare `x-cavelon-read-only: true` in OpenAPI.
Both accept structured input by POST. Neither saves a connection or starts a run.

A preview that is `ready` returns a `preview_id`. Send it as `preview_id` with the import to install exactly
what the preview showed: if the tenant's configuration changed in between, the import is refused
with `409` and the code `import_preview_stale`, and nothing is written. The refusal's `changed`
names what changed since the preview: a section of the configuration (`tools`, `knowledge_bases`),
a solution's rows of one (`agents of solution 'support'`), `what solution '<slug>' uses` (the tools
and knowledge bases its agents use), or `the package or the import options` when the confirm sends
another package than the preview had. `changed` is absent once the instance no longer knows what the
preview was made over (after 24 hours, or without Valkey). An import into one solution reads no other
solution's agents, canvas notes or test suites, so editing those does not make its preview stale; a
change to a shared tool, skill or knowledge base, or to what another solution uses, does. A preview
with blockers returns `preview_id: null`: there is nothing to confirm until they are fixed.

The import's result lists every warning the preview listed, then any the import itself found, and
its `summary.warnings` counts that list.

Check `left_out_edges` even when the preview is ready or the import succeeded. When an import skips
a connection, this separate list gives its position in `registry_entities.graph_edges`, source,
target, edge type, reason and suggested fix. It adds nothing to `summary.warnings` and is absent
when no edge was skipped. Check both endpoint kinds and slugs, add missing nodes or remove stale
connections. Set `harness_slug` when several solutions use the same slug. An ambiguous reference
can still bind to a node during import even if Graph Check could not resolve it in the package.

`blockers` lists each blocker as a sentence. `blocker_details` lists the same blockers, in the same
order, as `{code, message, path, hint}`: `path` points into the package as `ignored.fields` does
(`agents[0].handoffs[1].to_agent_slug`), and `GET /api/v1/meta/error-catalog` explains each `code`.
The codes besides Graph Check's are `model_not_in_registry`, `reasoning_level_not_declared`, `model_role_not_configured`,
`reference_missing`, `duplicate_in_package`, `handoff_target_inactive`, `package_limit_exceeded`,
`config_invalid`, `kb_filing_access_invalid`, `web_source_kb_not_in_package`, and `import_blocked` for the rest. A handoff to an agent the package does not have is reported once, at
the handoff, and not again as Graph Check's `endpoint_missing`.

A tool, skill or guardrail the package declares with `scope: platform_builtin` is the platform's row of
that slug. On an instance without that platform row the import is refused with `reference_missing`,
even where the workspace has a row of its own under the same slug: that row may do something else
entirely, so it does not stand in. This holds for a declaration nothing in the package assigns as
well: the preview names it at `tools[n].slug`, `skills[n].slug` or `guardrails[n].slug`. An entry the
package declares `tenant_local` is the workspace's row (or the one the import creates), and a slug the
package does not declare is the workspace's row before the platform's. A workspace tool that shares
the slug of a retired platform tool is that tool, and is not renamed to the retired tool's successor.

A Tool Call or MCP Tool Call step keeps that choice: the import records the scope of the tool it bound
the step to, and the step runs only that tool. When it is gone, the run fails and names it rather than
using a same-named tool of the other scope. Saving the step checks it with the same lookup, the
Workbench shows that tool, and the MCP step's discovery lists that server's tools; picking another
tool or server binds the step to the scope of the new one. The recorded scope is the workspace's
record, not part of the package format: an export leaves it out, the package schema does not list it,
and a package that carries it is refused as any unknown key is. The preview lists an assignment, a
tool's or a guardrail's, that moves from a workspace row to the platform's under the same slug as a
change, with `(workspace)` and `(platform)` after the slug, and keeps no stored credential across that
move. Its credential list names a realtime agent's tool assignment that would keep the export
placeholder as it names an agent's. An MCP Tool Call step on a template MCP server is judged by the
binding the import leaves: the package's, enabled or not, unless a preserving import keeps the
workspace's own. An import that finds, inside its own transaction, a tool, skill, guardrail or default
guardrail it cannot resolve any more writes nothing.

An export carries each step's and each assignment's tool by the identity it is bound to: a step bound
to the platform's tool declares the platform's tool even where the workspace has one of that slug, and
a realtime agent's tools are declared like an agent's. A package names a tool, skill or guardrail by
its slug alone, so it cannot carry the platform's and the workspace's of one slug side by side. An
export that would need both is refused, and names the slug: rename the workspace's one, or point every
reference at one of them. A snapshot, taken on every edit, is not refused, so editing goes on; it
carries one of the two and is marked: the version history lists its `ambiguous_references` and shows it
as *Can't be restored*, and restoring or downloading it is refused with the reason. A version saved
after the slug is resolved restores as usual. A saved step whose selected tool or server can no longer
be resolved also marks the version. Backups and published version summaries name the affected
references. Restore, rollback, undo, redo and portable download report the blocker and its path.
Repair the selection on the canvas to capture a restorable version. Preview confirmation covers the
selected rows and their assignments. Architect refuses a dry run if it cannot identify every selected
tool or determine a database query's kind. It checks each called solution too. The Workbench can
test draft and paused solutions. A missing, archived or evaluator-only call target stops the dry
run. An older snapshot that stores only a source-workspace tool ID can be replayed locally if the
tool resolves. Portable download requires its slug.

A tenant-wide **Replace** removes workspace tools, skills and guardrails omitted from the package.
Preview resolves assignments and steps against the definitions that will remain. If the selected
target would disappear, preview names the affected reference before apply. For a worker supplied by
a skill, preview checks the worker configuration of the skill that apply will assign. A
solution-scoped replace keeps workspace definitions outside its scope.

Restoring a stored version, a trusted restore included, follows the same rule: when a tool, skill or
guardrail the package declares as the platform's is missing on this instance, the restore stops before
anything is written, and the refusal names the missing reference. A restore without it would bring back
an agent that works differently. A binding to a platform tool the package does not declare in `tools`
is left out with a warning instead, since such a binding only configures the tool; a tool the package
declares is required, bound or not. A retired platform tool differs again: it is replaced by its
platform successor on agents, skills, the realtime agent, Tool Call steps and bindings. A package that
declares that successor as a workspace tool must resolve the conflicting declarations before import.
If a declared or assigned reference disappears during apply, the transaction writes nothing and the
error names the reference with its code and package path. Architect checks the requirements before
showing a Restore card and checks again when you press it. If a required reference has gone missing,
the card remains usable once the reference is available again.

An agent's `max_output_tokens: null` means it sets no output cap of its own: the platform's default
output reserve applies when it runs. An import stores null as null, for a new agent as for one it
updates, and a package without the key means the same. The export writes the null, so a pulled
package says that the agent has no cap of its own.

An active agent whose `llm_model` is not an active model of the tenant's model registry blocks the
preview (`model_not_in_registry`): the solution would only fail when it runs. A model the package
declares in its own `model_registry` counts where the import writes it first: a whole-tenant import,
or a solution's import with `include_tenant_wide`. A tenant without any
active registry model runs on the platform default and is not checked, and restoring a snapshot
names such a model in a warning instead of refusing the restore. An agent whose `llm_provider`
differs from its model's registry entry gets a warning: the agent runs with the registry's provider.
An agent whose reasoning level (`model_settings_extra.reasoning_effort`, `reasoning.effort` or
`extra_body.reasoning_effort`) is not among the levels its model's registry entry declares blocks
the preview as well (`reasoning_level_not_declared`), naming the agent, the level and the declared
levels: the graph build refuses that level, so the solution would answer no message.

A package's `realtime_config` keeps the voice models it names, whatever roles the target has; an
export always names them. Only a `model` or `transcription_model` the package leaves empty is filled
from the target's Voice Realtime or Voice Transcription role. When that role has no model (Voice
Realtime has no platform default), the preview blocks with `model_role_not_configured` at that path:
name the model in the package, or assign the role, here or in the package's `model_role_defaults`.

An import into one solution (`harness_id`, which `cavelon apply` sends) writes the package's
`harnesses` entry for that solution onto it: its `name`, `description`, `harness_type`,
`global_instructions`, `memory_config` and `settings`. The entry is the one with the solution's
slug, or the package's only entry, since an environment may install the package under another
slug. The solution keeps its own status, default flag, activation override and setup origin. A
package with several entries and none with that slug writes none of them, and the preview lists
their fields under `ignored.not_applied`. Undo, a Solution Library update and the builders keep
the solution's own name and description.

### Moving a package to an instance on another version

The package format gains optional keys without a new package version, and an instance that does not
know a key of a step refuses the package. An export states the minimum level its content needs in
`manifest.format_level`. A package that uses no format addition carries no `format_level` and
reads everywhere.

- **What an instance reads** is `contracts.package_versions.format_level` of
  `GET /api/v1/meta/capabilities`. An instance that names no level there reads level 0.
- **Importing a package that needs more** is refused before anything else is checked, with the
  level the package needs and the level the instance reads. A newer instance reads every package
  of an older one.
- **Exporting for an instance that reads less:** `GET /api/v1/agent-graph/export?format_level=<n>`
  leaves out what an instance at level `n` does not read, and `manifest.left_out` lists what the
  package is without. In the Admin this is **More actions > Export for an older instance**, which
  requests level 0. Link targets that require local review have a minimum export level of 5.

Level 1 added the name of a knowledge base in three places: `kb_name` on a Save Document step,
`knowledge_base_names` on a Tool Call step, and `target_kb_names` on a trigger's document handling.
A package written for level 0 carries the source workspace's knowledge base ids there instead. In
the workspace it came from they still mean its knowledge bases. In another workspace they mean
nothing: after the import, choose the knowledge base in each such step and trigger again, and check
that a run files. Where you can, update the instance instead and move the package unchanged.

Level 2 added the same name in a fourth place: `knowledge_base_names` on a skill's tool assignment
(`skills[].tool_assignments[].config_overrides`), which pins the skill's tool to those knowledge
bases. An instance at level 1 stores these names without reading them, so the tool would not be
pinned there. A package written for level 1 or 0 carries the source workspace's ids on the skill
instead; in another workspace, choose the knowledge bases on the skill's tool again after the import.

Level 3 added it in a fifth place: `knowledge_base_names` on a tool assignment of the realtime agent
(`realtime_config.tool_assignments[].config_overrides`), which travels with a full-configuration
package. An instance at level 2 stores these names without reading them. A package written for
level 2 or lower carries the source workspace's ids there instead; in another workspace, choose
the knowledge bases on the voice agent's tool again after the import.

Level 4 added `edit_schema` for edited payloads on Approval steps and `merge_key` for columns
in a knowledge base's entry lists. An export for a lower level omits both.

Level 5 adds `web_sources[].source_urls[].discovery_context`, the source instance's discovery
history. The destination keeps its own review decisions and asks for approval of new link targets.
Any URL row under an index-page source requires at least level 5, even without discovery history.
The same minimum applies to rows with discovery mode `index_page` or `linked_pdf` under any source.
Exporting these rows at level 0–4 returns `422`. Choose a destination that supports the level
stated in the manifest. If stripping credentials makes two targets share an address, the import preview reports
`duplicate_web_source_target`. Rebind the entries at the two listed paths to distinct destination
URLs or remove the duplicate before applying.

Packages that also reference an outbound client certificate require at least level 6. The destination
tenant supplies the named identity as described in [Client certificates](/docs/administration/settings#client-certificates).

Level 7 preserves `reasoning_config.default_when_unset: true` on model registry entries. A
compatible export for a lower level omits the marker and records the change in `manifest.left_out`.
The manifest then states the minimum required by the remaining content. For example, with review
links and a client certificate, an export for level 6 states level 6 and a request for level 5
returns `422`. See [model reasoning settings](/docs/administration/model-registry).

Level 8 added `date_format` on a numeric column of a knowledge base's metadata schema: the column
holds a day as the number YYYYMMDD, and a validity period or recency weighting can name it. An
instance at level 7 reads such a column as a plain number and refuses a policy that names it, so an
export for a lower level omits the declaration and any validity boundary or recency weighting that
reads it. A validity boundary on a regular date column stays in the package. The export records
the change in `manifest.left_out`. See [recency weighting](/docs/reference/retrieval-parameters#recency-weighting).

Level 9 lets recency and validity name the system website page date, `@page_date`, in a knowledge
base's retrieval settings. An export for an older instance omits each policy or boundary that uses
this date and reports the omission in `manifest.left_out`. A second boundary using a supported date
column is preserved. The importing instance obtains page evidence from its own accepted crawls.

Level 10 lets a `list_documents` binding set `config_overrides.expired_title_field` to a metadata
column with the `title` role. This enables an exact title lookup for a named expired item in
a knowledge base with a validity end field. An export for level 9 omits the lookup setting,
lists the omission and keeps the declared validity period. A workspace webhook declared with the same slug keeps its own configuration.

Level 11 carries prepared collection research guides and tool description edits. An export for level 10 or earlier omits them and lists the omission in the manifest.

Level 12 carries an order profile that shows plain document numbers as delivered
(`kb_orders.profiles.<slug>.prefix_plain_numbers: false`). An older instance always writes `ON ` in
front of such a number, so it refuses the package and names the level it reads. Request an export for
that level to import it there: the export omits the setting and lists the omission in the manifest. A
profile with the setting on needs no new level.

A package exported before this setting existed, or for an earlier level, may carry no value. Importing
it leaves an existing profile's value as it is, but a profile that is new in the target instance starts
with the setting off, even if its source showed the prefix. To keep the prefix there, add
`"prefix_plain_numbers": true` to the profile in the package before the import, or switch the setting
on in the profile afterwards.

### What a solution's package may change

A solution's package changes that solution. Two kinds of content belong to more than one solution,
and a solution's import (into one solution with `harness_id`, or a Solution Library install) leaves
them alone unless the request sets `include_tenant_wide: true`:

- **Tenant-wide sections**: `tenant_settings` (the default guardrails, time zone, date injection),
  `model_registry`, `model_role_defaults`, `realtime_config`, `telephony_config` and `kb_orders`.
  A solution's export leaves them out (`GET /api/v1/agent-graph/export?harness_id=…` adds them with
  `include_tenant_wide=true`), and a solution's import ignores what an older package still carries.
  It doesn't check them either, so a section it leaves out never blocks it: default guardrails from
  another tenant, or a section that doesn't match the package schema, cost a warning, not a blocker.
  The preview says which it left out in `tenant_wide` (`sections`, `left_out`, `would_import: []`) and
  in a warning. With `include_tenant_wide` it checks and applies them: the preview lists them in
  `tenant_wide.would_import`, and `tenant_wide.reaches_active_solutions` lists every active solution
  of the tenant, since each of them sees the change. Nothing is applied before the confirm: the
  preview's `tenant_wide.applied` says whether the confirm would apply them, as `would_import` does,
  and stays for the clients that read it. The import's result carries its own `tenant_wide`
  (`sections`, `applied`, `imported`, `left_out`, `reaches_active_solutions`) with what it imported. A whole-tenant
  import (`scope: full_config`, a restore, a tenant clone) applies them as before. The package
  schema (`GET /api/v1/meta/package-schema`) marks each of these sections with
  `x-cavelon-scope: tenant`. A section marked `x-cavelon-requires-no-target-solution: true`
  can be applied only by an import without a target solution. The `kb_orders` section has
  this marker. For a non-preserving import targeting a solution, the preview lists
  a carried `kb_orders` section in `tenant_wide.left_out` and gives the reason in
  `warnings`, even when `include_tenant_wide` is true. Solution-scoped imports
  without a target can opt in and report it in `tenant_wide.would_import` on
  preview and `tenant_wide.imported` after apply. Whole-tenant imports and
  preserving restores that carry the section report `kb_orders_import.applied`.
  In preview this is the planned disposition. Preserving restores report false.
  A preview can still report blockers, and an apply must pass its own validation.
  The schema's `x-schema-version` identifies the published schema, including its annotations.
- **Knowledge bases of other solutions.** A knowledge base belongs to the solution that created
  it with an import, or that claimed it: an import claims a knowledge base nobody owns and no other
  solution reads. The package names it with `ref`, a reference of the solution's own (lower-case
  letters, digits, `-` and `_`; an import without one derives it from the name). A solution's import
  binds its own knowledge base by `ref` first, so a rename in the Admin keeps the binding, and the
  import renames it back to the package's `name`. A package that names a knowledge base another
  solution owns or reads binds it as it is and changes nothing on it, its web sources included; the
  preview warns and names that solution. With `include_tenant_wide` the import changes it for that
  solution too, which `impact` lists, and it stays that solution's. A whole-tenant package carries
  each knowledge base's owner as `harness_slug`, so a restore or a clone keeps it.
- **Assigning another solution's knowledge base.** A skill's `knowledge_base_assignments` and a
  tool's `config_overrides.knowledge_base_names` name a knowledge base by its tenant-wide name, so a
  solution's package can assign one that another solution owns without carrying it. The import
  allows that, as the editor does, because sharing a knowledge base between solutions is a real
  setup; the preview warns, naming the knowledge base, the solution that owns it and the skills and
  agents that assign it, since the solution would then search that solution's documents. A
  knowledge base nobody owns is the tenant's to share and gets no warning.
- **Web sources.** A solution's import adds a web source to a knowledge base its own
  `knowledge_bases` section carries, and to the knowledge base an operator chose in the Solution
  Library in place of the package's own. A web source for an existing knowledge base the package
  does not carry blocks the preview with `web_source_kb_not_in_package`, naming the knowledge base:
  its pages would be crawled and indexed for every solution that reads it. Add the knowledge base
  to `knowledge_bases`, remove the web source, or import with `include_tenant_wide`. A whole-tenant
  import adds web sources to any knowledge base the package names, as before. A web source for a
  knowledge base that neither the package nor the tenant has blocks every import with
  `reference_missing`, at `web_sources[n].knowledge_base_name`, as a skill that names one does. A
  web source for a knowledge base that is being deleted, cleared or prepared blocks every import
  too (`import_blocked`, at the same path): no import changes such a knowledge base, and an export
  leaves it out together with its web sources. A package the instance stored itself (a restore
  from History, a tenant clone, a Solution Library install) is not refused over either: the source
  is left out and the preview warns, naming the knowledge base, because an older export taken
  while a knowledge base was being deleted carries its web source without it. If a full backup
  cannot resolve a web source’s knowledge base in the workspace, or a page points to a different
  knowledge base than its source, the backup records the affected reference. Restoring or
  downloading that backup reports the reference and its package path.

A knowledge base's `metadata_schema`, `metadata_schema_version`, `default_acl_groups`,
`accepts_email_attachments` and `filing_access` may be left out: a new knowledge base then gets the
default the package schema publishes, and an existing one keeps its value. The export always writes
them, so a restore puts back what the knowledge base held. A knowledge base that accepts email
attachments says who may read them: at least one `default_acl_groups` entry, or `filing_access:
kb_readers` for every reader of the knowledge base, which then names no groups. The preview judges
the values the import would write, an existing knowledge base's kept ones included, and blocks
any other combination with `kb_filing_access_invalid`.

A webhook or email Trigger Start also controls where its workflow may file. Package preview, Canvas
Graph Check and activation readiness name the trigger and knowledge base when a reachable agent's
`save_document` tool, Tool Call or Save Document step would be refused. These warnings allow you to
import and activate a workflow that intentionally uses documents only during the run.

| Warning | Trigger setting |
| --- | --- |
| `trigger_document_ingestion_disabled` | Documents stay in the run (`run_only`, the default). |
| `trigger_document_auto_managed` | The trigger files documents automatically (`always_to_kb`). |
| `trigger_document_targets_missing` | The workflow may file, but the trigger has no target knowledge bases. |
| `trigger_document_target_denied` | The filing destination is outside the trigger's target list. |

To let the workflow file, set the trigger's `config.document_handling.persistence` to
`workflow_decides` and include the knowledge base's name in `config.document_handling.target_kb_names`.
Import resolves each name to its local knowledge base. Chat starts can use the same filing step
independently of that trigger. The tenant's ingestion setting and the knowledge base's filing
settings apply to both.

The `preview_id` covers `include_tenant_wide`: confirm an import with the same value the preview
had.

An import into an active solution lands in its draft and waits for a publication, except for what
a visitor only sees: the persona's greeting, fallback message, teasers, engagement rules, widget
texts and the widget's voice and upload switches take effect at once, as they do when you save
them in the Admin. The package schema marks each such persona field `x-cavelon-live: true`, and the
preview's `publication.live_fields` lists the ones this import changes, as JSON pointers into the
package (`["/persona/engagement_rules", "/persona/greeting_message"]`); the import's result
repeats the list. A persona's `engagement_rules_kinds` limits an import to the rules of those
kinds and keeps the solution's other kinds; see
[campaigns in a solution package](/docs/channels/widget#engagement-calendars-banners-and-decorations).

An agent's `response_rules` is a sparse map of the persona rules it overrides (`identity`,
`citations`, `images`, `action_buttons`: `inherit` or `off`; `response_style`, `language_hint`,
`plain_language`: also a value of its own); an absent key inherits. `skip_persona: true` turns them
all off and wins. The persona's `plain_language` is `off`, `on_request`, `auto`, `lay` or `expert`.
A package without these fields keeps what the target has, so a package exported before they existed
cannot reset them; the package format stays version 3. The preview warns, without blocking, about
a structured-JSON agent that still takes the persona's rules.

A solution's `settings.attached_documents` sets how long a chat turn waits for a file the message
carries that is still being read: `{"wait_until_readable": false}` turns the wait off, and
`wait_seconds` (0 to 120) caps it. Left out, the platform default applies. The package schema
describes it and keeps `settings` open for every other key.

Besides the counts, the preview lists:

- `ignored`: sections and fields of the package this Cavelon version does not know. The package
  still imports; those parts are left out. `ignored.not_applied` adds each field an import never
  writes where the package asks for another value than the solution will have, with
  `how_to_set`: a solution's `status` (a new one starts as a draft; activate it with
  `POST /api/v1/harnesses/{id}/activate`), `is_default` (`POST /api/v1/harnesses/{id}/default`),
  and the fields of an entry an import into one solution cannot place
  (`PATCH /api/v1/harnesses/{id}`). These are not counted as updates.
- `changes`: each object the import creates or updates (`section`, `key`, `harness_slug`,
  `action`; for a knowledge base, `harness_slug` is the solution that owns it after the import,
  `null` for one nobody owns), with the fields it changes: agents, tools, skills, guardrails, tool bindings,
  knowledge bases, solutions, the persona (`section: persona`, keyed by its solution's slug) and
  test suites (keyed by suite name). A plain value shows `old` and `new`. A text longer than 200
  characters shows the changed region of each side with some context, marked `…` where it is cut,
  and, when it has several lines, `diff`: the unified diff of its lines (at most 60, with
  `diff_truncated` beyond). A changed reference list (`handoffs`, `tool_assignments`,
  `skill_assignments`, `guardrail_assignments`, `knowledge_base_assignments`) shows, on each side, the
  entries that differ. An assignment's `config_overrides` shows its knowledge bases by name
  (`knowledge_base_names`) and a number or flag as it is; any other value may hold a credential and
  shows as `(not shown)`. A suite's cases are fields of their own: `test_cases["<name>"]` goes from
  `null` to the case's name when the import adds it and from its name to `null` when it removes it,
  and a changed case has one `test_cases["<name>"].<field>` per changed field, with `old` and `new`:
  a case field (`name` for a renamed case, `sort_order`, `tags`, `required_skill_slugs`) or a step
  field (`steps[<step_order>].user_message`, `steps[<step_order>].evaluation_criteria`, ...), and
  `steps[<step_order>]` with its message for an added or removed step. Past 100 such fields a suite
  lists `test_cases` for the rest. A credential, a trigger case's spec or a config object shows only
  the field name.
- `impact`: the active solutions the import writes into, with the agents it changes there
  (`agents`), the active solutions that use a tool, knowledge base, skill or guardrail the package
  changes (none of the four has a draft: the change reaches them at once), or a Sandbox it is bound
  to, and each bound Sandbox that has an active writer right now. A solution uses a tool or a
  knowledge base through an agent, a skill, or a published workflow step that names it (Tool Call,
  MCP Tool Call, Save Document, Save Structured Records; its `nodes`). A tool binding the import
  creates or changes counts as a change to that tool, and a web source or page it adds or changes
  as a change to its knowledge base.
- `loop_budgets`: each Masterloop's limits and their worst-case cost at the iteration solution's
  model prices.
- `target_needs`: what an import never copies: secret values and variables the tenant has not set
  (each one the package names as `{{secret:…}}` or `{{var:…}}`, or declares in `required_secrets` or
  `required_variables`; see [Secrets](/docs/administration/settings#through-the-api)), each tool
  field still holding a credential an export redacted (`credentials`, by `tool_slug` and `field`),
  and each API request step field and trigger field likewise (by `harness_slug`, `node_slug` or
  `trigger_slug`, and `field`), OAuth grants, runtime requirements without a binding, and scheduled or webhook triggers that start a
  Masterloop but have no working execution identity. Bind those in the trigger editor at
  `admin_path`.

An export without secrets never carries a literal credential. These are replaced with
`{{secret:REDACTED_ON_EXPORT}}`:

- every header value of a tool or an API request step, except a header that only describes the
  request (`Content-Type`, `Accept`, `Accept-Language`, `User-Agent`, `X-Request-Id` and similar);
- a query parameter whose name holds a credential (`api_key`, `key`, `token`, `sig`,
  `client_secret`, `password` and the like);
- every literal value a webhook tool sends in its query parameters or body (`request_mapping`),
  and every literal value of an API request step's JSON or form body, whatever its name; a value
  with a `{{…}}` template, a number or a boolean stays. A raw body without a template is replaced
  as a whole;
- an MCP environment variable or credential argument;
- a step's auth token, key, or basic-auth username and password (some services take the key as
  the username);
- a URL's credentials: its user info, a credential query value, a bare token query
  (`?a3f9…`), and the key segment of a Slack, Discord, Zapier, Make, Microsoft Teams, IFTTT or
  Telegram hook path. This applies to tool, MCP server and API request URLs, an agent's
  `llm_base_url`, a model's `base_url`, a web source URL, a tool binding's overrides and the URLs
  recorded for a remote MCP server the Harness Architect installed;
- a trigger's inbound secret, and its callback token, basic-auth username and password, header
  values and callback URL key; the same for an output node's callback.

A `{{secret:…}}` or `{{var:…}}` reference stays as it is. Importing that package back into the
same tenant keeps what the tool, step or trigger already holds: a field whose value is exactly
that placeholder keeps the existing value of the same tool, or of the same step or trigger of the
same solution, in the same field, while it still sends to the same scheme, host and port (or runs
the same command). A trigger keeps its inbound secret wherever its callback goes. Every other
placeholder is written as it is and stays listed in `credentials` and in the solution's setup
check until you set a value or a `{{secret:…}}` reference in the tool, step or trigger. A webhook
trigger whose inbound secret is the placeholder refuses every caller, and a callback sends no
credential the import left as a placeholder. A trigger credential that a package carries
encrypted is kept only when the trigger it updates already stores exactly that value; any other
encrypted value, such as one copied from another tenant, is imported as the placeholder and
handled as above, as the Triggers API refuses it. Undo, redo and History restore put back a
solution's credentials as they were, also after you changed a step's host or a trigger's
credential: those snapshots are taken with them and stay inside your tenant.

The Harness Architect works on such an export too, so its model provider never sees a stored
credential. When it attaches a tool your tenant has already installed, it sees the placeholders,
and applying its change keeps the tool's live values as described above.

Graph Check returns each finding with a stable `code`. The ones about agents and their edges:

| Code | Severity | Meaning |
|---|---|---|
| `no_entrypoint` | warning | No Chat Start, Trigger Start or entry agent |
| `entry_agent_without_chat_start` | warning | Chats start at a legacy entry agent with no Chat Start. It still works; a Chat Start adds the canvas test chat, the chat's data for the next steps, and a start with a Router or API Request |
| `invalid_entry_role` | error | A node type that cannot start a run is marked as the entry |
| `entry_is_pipeline_target` | error | A pipeline edge points into an entry node |
| `handoff_pipeline_source_conflict` | error | One agent has both outgoing handoff and outgoing pipeline edges |
| `duplicate_edge` | error | Two edges connect the same ordered pair of nodes |
| `self_loop` | error | An edge connects a node to itself |
| `endpoint_missing` | error | An edge points at a node that does not exist |
| `agent_pipeline_fanout_unsupported` | error | One agent's pipeline branches onto several agents |
| `invalid_agent_output_schema` | error | An agent's structured `output_schema` is invalid |
| `input_guardrail_never_runs` | warning | An agent reached only by handoff has an input guardrail, which never runs |
| `unbounded_runtime_cycle` | warning | Edges of different types form a loop nothing bounds |

In a solution package each agent is one entry in `agents`. Its `handoffs`, `tool_assignments`, `skill_assignments` and `guardrail_assignments` travel with it, and other agents are named by slug (`to_agent_slug`).

## Where to go next

- [Harnesses](/docs/concepts/harnesses) — the container that scopes a graph, its triggers, and its channels
- [Solution Library](/docs/concepts/workflow-catalog) — inspect and reuse reviewed graphs instead of rebuilding common patterns
- [Knowledge bases](/docs/concepts/knowledge-bases) — what `search_documents` actually searches and how retrieval works
- [Run State](/docs/concepts/run-state) — the durable, schema-validated case file shared by agents and workflow nodes
- [Governance](/docs/administration/governance) — policy controls over what agent tools may do
- Open the graph editor at [Agents](/agents) and try a two-agent hub-and-spoke in the [Playground](/playground)
