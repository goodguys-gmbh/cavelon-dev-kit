import type { CommandResult, Context } from "./command.js";

/** A command marks its preview where it knows whether the change can proceed. */
export function renderChangePreview(ctx: Context, result: CommandResult): CommandResult {
  const preview = ctx.changePreview;
  if (!preview) return result;
  const command = preview.person_command ?? preview.next_command;
  const lines = result.text?.split("\n") ?? [];
  if (command && !lines.includes(command)) lines.push(command);
  lines.splice(result.previewAfterWrite ? 1 : 0, 0, result.previewAfterWrite ?? "Preview — nothing was saved.");
  return {
    ...result,
    data: result.data && typeof result.data === "object" && !Array.isArray(result.data)
      ? { ...result.data, ...preview } : result.data,
    text: lines.join("\n"),
  };
}
