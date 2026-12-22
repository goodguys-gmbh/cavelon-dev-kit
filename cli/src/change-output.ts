import { realpathSync } from "node:fs";
import path from "node:path";
import type { ActingTarget } from "./acting.js";
import { drivenByAgent } from "./agent-env.js";
import { GLOBAL_OPTIONS, ownsTenant, propertyName, type CommandResult, type CommandSpec, type Context, type Input } from "./command.js";
import { currentShell, shellWord } from "./shell.js";

export interface Invocation {
  spec: CommandSpec;
  input: Input;
  solutionDir?: string;
}

export interface ChangePreview {
  next_command?: string;
  person_command?: string;
  instruction?: string;
  status?: string;
  legacyText?: string;
  displayText?: string;
}

export interface Replay {
  target: ActingTarget;
  token: string;
  requireToken?: boolean;
  terminal?: boolean;
  options?: Input["options"];
  positionals?: Input["positionals"];
  cwd?: string;
}

function stdinInstruction(ctx: Context, input: Input, replay: Replay): string | undefined {
  const source = input.options.stdin === true ? "variable value using --stdin"
    : input.options.input === "-" ? "JSON payload using --input -"
    : input.options.body === "-" ? "JSON request body using --body -" : undefined;
  if (!source) return undefined;
  if (replay.terminal || !drivenByAgent(ctx) || ctx.mode === "mcp") {
    const flag = replay.requireToken ? `--confirm ${replay.token}` : "--confirm";
    return `Have the person repeat the command in their own terminal in the previewed project, supplying the same ${source} on standard input and adding ${flag}.`;
  }
  return `Repeat the command in the agent's terminal in the previewed project, supplying the same ${source} on standard input and adding --confirm <token> with this preview's confirm_token.`;
}

/** Assemble the replay from the parsed invocation before doing any quoting. */
export function replayChange(ctx: Context, replay: Replay): ChangePreview {
  const invocation = ctx.invocation;
  if (!invocation) return { instruction: "Repeat the preview in the original project and follow its confirmation requirements." };
  const { spec, input, solutionDir } = invocation;
  const opts: Input["options"] = { ...input.options, ...replay.options };
  if (spec.options?.env && ctx.globals.solutionEnv) opts.env = ctx.globals.solutionEnv;
  const pos = { ...input.positionals, ...replay.positionals };
  const instruction = stdinInstruction(ctx, input, replay);
  if (instruction) return { instruction };
  const { target } = replay;
  if ((!target.tenant && target.mode !== "platform") || !target.instance) {
    return { instruction: "Select and verify the target in the intended project, then preview and confirm again." };
  }
  const tenant = !spec.tenantless && !ownsTenant(spec) ? target.tenant?.id : opts.tenant;
  delete opts.instance;
  delete opts.tenant;
  delete opts.confirm;
  opts.instance = target.instance;
  opts.tenant = tenant;
  opts.confirm = replay.token;
  const definitions = { ...GLOBAL_OPTIONS, ...spec.options };
  const mcp = ctx.mode === "mcp" && !replay.terminal;
  if (mcp) {
    if (!spec.mcpTool) return { instruction: "Review and repeat this change in your own terminal." };
    const args = Object.fromEntries([...Object.entries(pos), ...Object.entries(opts).filter(([name]) =>
      name === "tenant" || (Boolean(spec.options?.[name]) && !spec.options?.[name]?.cliOnly)
    )].map(([name, value]) => [propertyName(name), value]));
    if (solutionDir !== undefined) args.solution_dir = solutionDir;
    return { next_command: `${spec.mcpTool} ${JSON.stringify(args)}` };
  }
  if (ctx.globals.solutionEnv && !spec.options?.env) {
    return { instruction: "Confirm this change in a session that uses the previewed environment. This terminal command cannot select that environment." };
  }
  const words = ["cavelon", ...spec.name.split(" ")];
  const operands = (spec.positionals ?? []).flatMap(p => pos[p.name] ?? []);
  if (operands.some(word => word === "--token" || word.startsWith("--token="))) {
    return { instruction: "Repeat the preview with a supported input form in the same project. One positional value is reserved by the CLI." };
  }
  const needsBoundary = operands.some(word => word.startsWith("-"));
  if (!needsBoundary) words.push(...operands);
  for (const [name, value] of Object.entries(opts)) {
    if (!definitions[name] || ["help", "yolo", "no-yolo"].includes(name)) continue;
    if (value === true) words.push(`--${name}`);
    else for (const item of Array.isArray(value) ? value : typeof value === "string" ? [value] : []) {
      if (item.startsWith("-")) words.push(`--${name}=${item}`);
      else words.push(`--${name}`, item);
    }
  }
  if (needsBoundary) words.push("--", ...operands);
  let cwd: string;
  try {
    cwd = realpathSync(path.resolve(replay.cwd ?? ctx.io.cwd));
  } catch {
    return { instruction: "Open the project folder again, then repeat the preview and confirm there." };
  }
  const shell = currentShell();
  if (shell === "cmd" && [cwd, ...words].some(word => /[%!]/.test(word))) {
    return { instruction: "Use PowerShell to repeat the preview and confirm the change. cmd.exe can expand percent signs and exclamation marks in this folder or command." };
  }
  if ([cwd, ...words].some(word => /[\r\n\0]/.test(word))) {
    return { instruction: "Repeat the original input in the previewed project and confirm it there. The arguments cannot be displayed as a single shell line." };
  }
  const invocationLine = words.map(word => shellWord(word, shell)).join(" ");
  const folder = shellWord(cwd, shell);
  const command = shell === "powershell" ? `& { Set-Location -LiteralPath ${folder} -ErrorAction Stop; ${invocationLine} }`
    : `cd ${shell === "cmd" ? "/d" : "--"} ${folder} && ${invocationLine}`;
  return replay.terminal ? { person_command: command } : { next_command: command };
}

/** A command marks its preview where it knows whether the change can proceed. */
export function renderChangePreview(ctx: Context, result: CommandResult): CommandResult {
  const preview = ctx.changePreview;
  if (!preview) return result;
  const { status, instruction, legacyText, displayText, ...fields } = preview;
  const command = fields.person_command ?? fields.next_command;
  let shown = result.text ?? "";
  if (legacyText && displayText) {
    const at = shown.lastIndexOf(legacyText);
    if (at >= 0) shown = shown.slice(0, at) + displayText + shown.slice(at + legacyText.length);
  }
  const lines = shown ? shown.split("\n") : [];
  if (command && !lines.includes(command)) lines.push(command);
  else if (!command && instruction && !shown.includes(instruction)) lines.push(instruction);
  lines.splice(result.previewAfterWrite ? 1 : 0, 0, result.previewAfterWrite ?? status ?? "Preview — nothing was saved.");
  return {
    ...result,
    data: result.data && typeof result.data === "object" && !Array.isArray(result.data)
      ? { ...result.data, ...fields, ...(instruction ? { confirmation_hint: instruction } : {}) } : result.data,
    text: lines.join("\n"),
  };
}
