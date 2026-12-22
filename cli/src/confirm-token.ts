import { createHash } from "node:crypto";
import { actingTarget, targetLine, type ActingTarget, type PlatformTarget } from "./acting.js";
import { drivenByAgent, type DrivenBy } from "./agent-env.js";
import { replayChange, type Replay } from "./change-output.js";
import type { Context, Input, PersonApproval } from "./command.js";
import { CavelonError, ExitCode, type ExitCodeValue } from "./errors.js";
import { canonical } from "./package-files.js";
import { personCommand, PREVIEW_TOKEN, type Word } from "./printed.js";

export { PERSON_WAIT_MS } from "./approval-policy.js";

/** The token a preview returns for confirming exactly it: 12 hex digits of the change's hash. */
export const CONFIRM_TOKEN = /^[0-9a-f]{12}$/;

/**
 * The token that confirms exactly one previewed change: a hash of where it
 * goes (instance, tenant), which tool makes it and what it changes, so a
 * different change, tenant or instance needs a new preview. It holds no
 * secret; it only makes confirming take a preview first.
 */
export function confirmToken(target: { url?: string; tenant?: string }, tool: string, change: unknown): string {
  return createHash("sha256")
    .update(canonical({ instance: target.url ?? null, tenant: target.tenant ?? null, tool, change }))
    .digest("hex")
    .slice(0, 12);
}

function targetToken(target: ActingTarget, tool: string, change: unknown): string {
  return confirmToken({ url: target.instance, tenant: target.tenant?.id ?? undefined }, tool, change);
}

type GateOptions = PlatformTarget & {
  person?: PersonChange;
  automatic?: boolean;
  requireToken?: boolean;
  replay?: Pick<Replay, "options" | "positionals" | "cwd">;
  legacyClientConfirm?: (token: string) => string;
};

/** Whether `confirm` was given at all: a flag or a token in a terminal, a token (or a refused true) over MCP. */
export function confirmGiven(input: Input): boolean {
  const value = input.options.confirm;
  return value !== undefined && value !== false && value !== "";
}

export interface Confirmation {
  confirmed: boolean;
  /**
   * What a preview adds: where the change would go (`target`), and for an
   * agent the token and whether the confirm given was not this change's.
   */
  fields: { target?: ActingTarget; confirm_token?: string; token_mismatch?: true; token_required?: true; needs_person?: PersonRoute };
  /** The preview's line naming the instance, tenant and mode the change acts on; empty once confirmed. */
  where: string;
  /** The line a preview's text adds when a confirm was given but did not confirm: another change's token, or a bare flag. */
  mismatch?: string;
  /** Set when a confirm was given but did not confirm: exit 4 for another change's token, 5 for a bare flag. */
  exitCode?: ExitCodeValue;
  /**
   * A preview's `confirm` field: the command a person confirms with; in an
   * agent's shell the same command with the token; over MCP how to confirm
   * with the token.
   */
  confirm(command: string): string;
}

/** The confirming command with the token after its `--confirm`, as an agent's shell needs it. */
export function withToken(printed: string, token: string): string {
  // A line printed in an agent's shell names the token it needs where the preview's token now goes.
  const command = printed.replace(` --confirm ${PREVIEW_TOKEN}`, " --confirm");
  if (command.endsWith(" --confirm")) return `${command} ${token}`;
  const at = command.indexOf(" --confirm ");
  if (at >= 0) return `${command.slice(0, at)} --confirm ${token}${command.slice(at + " --confirm".length)}`;
  return `${command} --confirm ${token}`;
}

/**
 * A change a coding agent may not confirm on its own, even with its
 * preview's token: one that reaches live traffic, the whole tenant, or that
 * cannot be taken back. The token only proves a preview came first, and an
 * agent holds it (or could compute it), so the person's yes has to come
 * through a channel the agent cannot answer: over MCP the client asks the
 * person (elicitation) once the agent confirms with the token; a client that
 * cannot ask, and an agent's shell, leave the confirm to the person's own
 * terminal. A person's terminal can also require the token for a server-selected scope.
 */
export interface PersonChange {
  /** Require the exact preview even in a person's own terminal when the server chooses the scope. */
  requireToken?: boolean;
  /** One line saying what would change, which the person approves. */
  what: string;
  /** The confirming command's words (with `--confirm`), as the person runs it in their own terminal. */
  words: Word[];
  /** Wording that identifies the action and the risks accepted by the person's yes. */
  approval?: PersonApproval;
}

/** What the help of a command whose change is a `PersonChange` says about who confirms it. */
export const PERSON_CONFIRMS_HELP =
  "A coding agent cannot confirm it: over MCP the client asks the person, and from an agent's shell the person runs the\n" +
  "confirm in their own terminal.";

/** How the person confirms a `PersonChange`: in the client's dialog, or in their own terminal. */
export type PersonRoute = "client" | "terminal";

/**
 * Whether a changing command was confirmed. In a person's terminal
 * `--confirm` is enough unless the change sets `requireToken`. Normally, whoever runs the command typed the change. Over MCP
 * `confirm` takes the `confirm_token` the tool's preview returned for exactly
 * this change, so an agent cannot skip the preview or confirm another change
 * than the one it showed; `true` is refused, never taken as yes. A coding
 * agent's shell (`drivenByAgent`) is held to the same: `--confirm <token>`
 * confirms, and a bare `--confirm` only shows the preview, so an agent with a
 * shell cannot skip what the MCP tool asks of it. A token given in a person's
 * terminal is checked too. A `person` change needs the person's own yes on
 * top of the token (`PersonChange`).
 *
 * `tool` names the kind of change, so a token of one tool confirms nothing
 * else; `change` is what the preview shows would happen, without what varies
 * between two calls for the same change (timestamps, progress). A preview
 * also names the instance, tenant and mode it acts on (`target`, `where`);
 * `platform` marks a change sent in Platform mode.
 */
export async function confirmation(
  ctx: Context,
  input: Input,
  tool: string,
  change: unknown,
  options: GateOptions = {},
): Promise<Confirmation> {
  const gate = await gateOf(ctx, input, tool, change, options);
  if (gate.confirmed) return { ...gate, where: "" };
  // A preview names where the change goes, so the person who approves sees the tenant an agent passed, or that none is chosen.
  const target = await actingTarget(ctx, options);
  return {
    ...gate,
    fields: { target, ...gate.fields },
    where: targetLine(target),
    confirm(command) {
      const legacyText = gate.confirm(command);
      if (!ctx.invocation) return legacyText;
      const handoff = replayChange(ctx, {
        ...options.replay, target, token: targetToken(target, tool, change), terminal: gate.fields.needs_person === "terminal",
        requireToken: options.requireToken || options.person?.requireToken,
      });
      const { instruction, person_command, next_command } = handoff;
      const displayText = instruction ?? (person_command ? confirmInTerminal(person_command) : next_command);
      ctx.changePreview = { ...handoff, legacyText, displayText };
      return legacyText;
    },
  };
}

async function gateOf(
  ctx: Context,
  input: Input,
  tool: string,
  change: unknown,
  options: GateOptions,
): Promise<Omit<Confirmation, "where">> {
  const given = input.options.confirm;
  const driven = drivenByAgent(ctx);
  const tokenGiven = typeof given === "string" && given !== "";
  const requireToken = options.requireToken || options.person?.requireToken;
  // The caller established routine effects and checked the process scope. A
  // supplied token/flag still follows the normal checks, including stale ones.
  if (options.automatic && !options.person && given === undefined) {
    return { confirmed: true, fields: {}, confirm: (command) => command };
  }
  // In a person's own terminal, the confirm is the person's yes: the instance's confirmation may be asked for.
  const approve = () => {
    if (!driven) ctx.approved = { guarded: Boolean(options.person) };
  };
  if (!driven && !tokenGiven && !requireToken) {
    if (given === true) approve();
    return { confirmed: given === true, fields: {}, confirm: (command) => command };
  }
  if (driven?.by === "mcp" && given === true) throw confirmTokenRequired(tool);
  const target = await actingTarget(ctx, options);
  const token = targetToken(target, tool, change);
  const session = await ctx.session();
  // Keep the historical display field without using it to authorize a replay.
  const displayToken = confirmToken({ url: session.url, tenant: session.tenant }, tool, change);
  const person = driven && options.person ? { ...options.person, route: personRoute(ctx, driven) } : undefined;
  if (person) {
    const fallback = ctx.invocation ? replayChange(ctx, { ...options.replay, target, token, terminal: true, requireToken })
      : { person_command: personCommand(...person.words, ...(person.requireToken ? [token] : [])) };
    const command = fallback.person_command;
    const instruction = fallback.instruction;
    const confirm = () => person.route === "client"
      ? options.legacyClientConfirm?.(displayToken) ?? confirmThroughClient(tool, displayToken)
      : confirmInTerminal(personCommand(...person.words, ...(person.requireToken ? [token] : [])));
    const fields = { ...(person.route === "client" ? { confirm_token: token } : {}), needs_person: person.route };
    if (given === true || given === "") {
      return {
        confirmed: false,
        fields,
        confirm,
        mismatch: "A coding agent cannot confirm this change; nothing was changed: the person confirms it in their own terminal.",
        exitCode: ExitCode.needsAction,
      };
    }
    if (!tokenGiven) return { confirmed: false, fields, confirm };
    if (given === token) {
      await personApproves(ctx, driven!, { tool, what: person.what, command, instruction, approval: person.approval }, options);
      return { confirmed: true, fields: {}, confirm };
    }
    return {
      confirmed: false,
      fields: { ...fields, token_mismatch: true },
      confirm,
      mismatch: "The confirm token is not this change's: the change differs from its preview, or the token is another one's. Nothing was changed.",
      exitCode: ExitCode.conflict,
    };
  }
  const confirm = (command: string) => (driven?.by === "mcp" ? confirmWith(tool, displayToken) : driven || requireToken ? withToken(command, displayToken) : command);
  if (given === true && (driven?.by === "agent" || requireToken)) {
    return {
      confirmed: false,
      fields: { confirm_token: token, token_required: true },
      confirm,
      mismatch: !driven ? "Review this preview and use its token with --confirm." : `--confirm alone does not confirm when a coding agent runs cavelon. Nothing was changed: review this preview against the requested work, then run the command below, which carries this change's token.`,
      exitCode: ExitCode.needsAction,
    };
  }
  if (!tokenGiven) return { confirmed: false, fields: { confirm_token: token }, confirm };
  if (given === token) {
    approve();
    return { confirmed: true, fields: {}, confirm };
  }
  return {
    confirmed: false,
    fields: { confirm_token: token, token_mismatch: true },
    confirm,
    mismatch: "The confirm token is not this change's: the change differs from its preview, or the token is another one's. Nothing was changed.",
    exitCode: ExitCode.conflict,
  };
}

/** Where the person confirms a change an agent may not: the MCP client's dialog when it can ask, else their own terminal. */
export function personRoute(ctx: Context, driven: DrivenBy): PersonRoute {
  return driven.by === "mcp" && ctx.askPerson ? "client" : "terminal";
}

/**
 * The person's own yes to a change an agent confirmed with its token: over
 * MCP the client asks them; without a client that can ask, or in an agent's
 * shell, it is refused, naming the command the person runs in their own
 * terminal. Returns only when the person approved, and only then may the
 * instance's confirmation be asked for (`Context.approved`); `guarded: false`
 * where the change is not one the instance guards as far as the kit knows,
 * so the id is asked for only if the instance asks.
 */
export async function personApproves(
  ctx: Context,
  driven: DrivenBy,
  change: { tool: string; what: string; command?: string; instruction?: string; guarded?: boolean; approval?: PersonApproval },
  target: PlatformTarget = {},
): Promise<void> {
  if (personRoute(ctx, driven) === "terminal") throw needsPerson(change.command, change.instruction);
  const where = targetLine(await actingTarget(ctx, target));
  const answer = await ctx.askPerson!(
    [change.approval?.title, change.what, where, change.approval?.description, `A coding agent asks to make this change through cavelon (${change.tool}). Approve only this exact change.`].filter(Boolean).join("\n"),
    change.approval,
  );
  if (answer === "approved") {
    ctx.approved = { guarded: change.guarded ?? true };
    return;
  }
  if (answer === "unavailable" || answer === "unanswered") {
    throw new CavelonError(ExitCode.needsAction, {
      code: "confirm_needs_person",
      message: answer === "unavailable"
        ? "The MCP client could not obtain a usable approval answer; nothing was changed. The person confirms in their own terminal."
        : "The dialog was cancelled or returned no approval answer; nothing was changed. The person can confirm in their own terminal.",
      hint: change.command ? `Show the person the preview and this command to run themselves: ${change.command}` : change.instruction,
      details: { answer, needs_person: "terminal", ...(change.command ? { person_command: change.command } : {}) },
    });
  }
  throw new CavelonError(ExitCode.needsAction, {
    code: "confirm_declined",
    message: "The MCP client returned an explicit decline; nothing was changed.",
    hint: `Ask the person whether they want it. With their yes, call ${change.tool} again with the same confirm token.`,
    details: { answer, ...(change.command ? { person_command: change.command } : {}) },
  });
}

/** A change only the person confirms, refused for a coding agent; the command is in the message and details, not as a backticked hint a tool call would replace. */
export function needsPerson(command?: string, instruction?: string): CavelonError {
  return new CavelonError(ExitCode.needsAction, {
    code: "confirm_needs_person",
    message: `A coding agent cannot confirm this change; nothing was changed.${command ? ` The person confirms it in their own terminal: ${command}` : ""}`,
    hint: instruction ?? "Show the person the preview and the command; they run it themselves, outside the agent.",
    details: { needs_person: "terminal", ...(command ? { person_command: command } : {}) },
  });
}

/** A preview's `confirm` over MCP when the client asks the person. */
export function confirmThroughClient(tool: string, token: string): string {
  return `Call ${tool} again with the same arguments and confirm: "${token}": the client asks the person to approve exactly this change. Do not ask for an additional chat confirmation; nothing changes without the dialog's yes.`;
}

/** A preview's `confirm` when only the person's own terminal confirms the change. */
export function confirmInTerminal(command: string): string {
  return `${command} (the person runs it in their own terminal: a coding agent cannot confirm this change)`;
}

/**
 * A bare `--confirm` in a coding agent's shell, where a command must refuse
 * it before it does anything (activate, whose activation would go ahead).
 */
export function shellTokenRequired(command: string): CavelonError {
  return new CavelonError(ExitCode.needsAction, {
    code: "confirm_token_required",
    message: "--confirm alone does not confirm when a coding agent runs cavelon; nothing was changed.",
    hint: `Run \`${command}\` without --confirm and review the preview. Follow needs_person when present; otherwise confirm the requested work with the token it prints.`,
  });
}

/** `confirm: true` over MCP, where only a preview's token confirms. */
export function confirmTokenRequired(tool: string): CavelonError {
  return new CavelonError(ExitCode.usage, {
    code: "confirm_token_required",
    message: `${tool} confirms only with the confirm_token its preview returned, not with true; nothing was changed.`,
    hint: `Call ${tool} without confirm and review the preview. Follow needs_person when present; otherwise call it again for the requested work with confirm set to its confirm_token.`,
  });
}

/** The instruction a preview gives over MCP, for its `confirm` field. */
export function confirmWith(tool: string, token: string): string {
  return `Review this preview against the requested work, then call ${tool} again with the same arguments and confirm: "${token}" to make exactly this change. No additional person approval is required.`;
}
