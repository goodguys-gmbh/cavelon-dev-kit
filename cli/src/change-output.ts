import { realpathSync } from "node:fs";
import path from "node:path";
import type { ActingTarget } from "./acting.js";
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
}

export interface Replay {
  target: ActingTarget | { instance: string };
  token: true | string | null;
  terminal?: boolean;
  options?: Input["options"];
  positionals?: Input["positionals"];
  cwd?: string;
}

/** Assemble the replay from the parsed invocation before doing any quoting. */
export function replayChange(ctx: Context, replay: Replay): ChangePreview {
  const invocation = ctx.invocation;
  if (!invocation) return { instruction: "Repeat the preview in the original project and follow its confirmation requirements." };
  const { spec, input, solutionDir } = invocation;
  const opts: Input["options"] = { ...input.options, ...replay.options, confirm: replay.token ?? undefined };
  if (spec.options?.env && ctx.globals.solutionEnv) opts.env = ctx.globals.solutionEnv;
  const pos = { ...input.positionals, ...replay.positionals };
  if (input.options.stdin === true || input.options.input === "-" || input.options.body === "-") {
    return { instruction: "Repeat the command in the previewed project with the same data on standard input, then confirm as prompted." };
  }
  const { target } = replay;
  if ("mode" in target && ((!target.tenant && target.mode !== "platform") || !target.instance)) {
    return { instruction: "Select and verify the target in the intended project, then preview and confirm again." };
  }
  const tenant = !spec.tenantless && !ownsTenant(spec) && "tenant" in target ? target.tenant?.id : opts.tenant;
  delete opts.instance;
  delete opts.tenant;
  delete opts.confirm;
  opts.instance = target.instance;
  opts.tenant = tenant;
  opts.confirm = replay.token ?? undefined;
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
  if (shell === "cmd" && [cwd, ...words].some(word => word.includes("%"))) {
    return { instruction: "Use PowerShell to repeat the preview and confirm the change. cmd.exe can expand a percent sign in this folder or command." };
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
  const { status, instruction, ...fields } = preview;
  const command = fields.person_command ?? fields.next_command ?? instruction;
  const lines = result.text?.split("\n") ?? [];
  if (command && !lines.includes(command)) lines.push(command);
  lines.splice(result.previewAfterWrite ? 1 : 0, 0, result.previewAfterWrite ?? status ?? "Preview — nothing was saved.");
  return {
    ...result,
    data: result.data && typeof result.data === "object" && !Array.isArray(result.data)
      ? { ...result.data, ...fields, ...(instruction ? { confirmation_hint: instruction } : {}) } : result.data,
    text: lines.join("\n"),
  };
}
