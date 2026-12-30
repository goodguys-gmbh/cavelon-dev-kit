import { parseJson, safeInteger } from "../integer-json.js";
import { integerDocument } from "../integer-yaml.js";
import { planFramework } from "../framework-project.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { boolOption, listOption, stringOption, type CommandSpec, type Context } from "../command.js";
import { AGENTS, bundledSkills, generatedCopy, parseAgents, KNOWN_SKILL_ROOTS, skillRootsFor, type AgentTarget, type McpTarget } from "../agents.js";
import { nativeClient, resolveNativeMcp, hasNativeApprovalAdapter } from "../native-clients.js";
import { applyNativeInstallation, planNativeInstallation } from "../native-install.js";
import { serverCommand } from "../setup-agents.js";
import { encodeMcpEntry, isCurrentMcpEntry, isKitMcpEntry } from "../mcp-entry.js";
import { upsertJsoncEntry } from "../jsonc-config.js";
import { CavelonError, ExitCode, usageError } from "../errors.js";
import { privateDirs, confinedPath, realPath, within } from "../paths.js";
import { solutionPath, solutionPaths } from "../file-boundary.js";
import { readTextFile, withoutBom, writeFileAtomic } from "../fsutil.js";
import { git } from "../git.js";
import { checkStatePaths, contentDigest, ensureStateDir, rememberFiles, STATE_DIR } from "../local-state.js";
import { isGenerated, locate, upsertBlock, upsertJsonEntry, type BlockResult, type CommentStyle } from "../markers.js";
import { packageVersionOf } from "../package-check.js";
import { initialManifest, MANIFEST_SECTION, PERSONA_SECTION, personaYaml, requiredFields, sectionFields } from "../package-format.js";
import { defaultLayoutFor, placeholdersOnly, safeSectionName, schemaSections, toYaml, writePackage, type WriteReport } from "../package-files.js";
import { readPrincipal, readTenantless } from "../principal.js";
import { ENV_DIR, parseProject, PROJECT_FILE, type ProjectConfig } from "../project.js";
import { canAsk, readLine } from "../prompt.js";
import { pick } from "../choose.js";
import { harnessNotFoundError, hasFullSolutionVisibility, listHarnesses, lookupHarness, SLUG, slugFromName, type HarnessLookup, type HarnessSummary } from "../harness-ref.js";
import { isUuid, lookupTenantId, normalizeUrl, requireInstance, requireToken, tenantRequiredError, type Session } from "../session.js";
import { cavelonCommand, fill, folderCommand } from "../printed.js";
import { chooseTenant, listsTenants, noTenantError, tenantOpenError, tenantRef, tenantTitle } from "../tenant-choice.js";
import { createHarness, NEW_HARNESS_AUTHORING_HINT } from "./tenants.js";
import { schemaFor, setProjectKey } from "./solution.js";

/**
 * `cavelon init`: make the current folder a solution (plan 04, "Repository
 * layout" and "Files the kit writes"). It creates only its own files and
 * folders; a file that may be the customer's gets at most a marked block.
 */

export interface FileAction {
  /** Relative to the solution folder, with forward slashes. */
  file: string;
  action: "created" | "appended" | "updated" | "unchanged" | "skipped";
  reason?: string;
}

// Only an invalid package (exit 3) stops the commit; a check that cannot run
// (no cavelon, no network for npx) warns and lets it through.
const HOOK_LINES = (prefix: string) => [
  "# Check the Cavelon package before each commit (`cavelon init --hook`).",
  'cavelon_cmd="npx -y @cavelon/cli"; command -v cavelon >/dev/null 2>&1 && cavelon_cmd=cavelon',
  `if ( cd "./${prefix}" && $cavelon_cmd validate ); then cavelon_code=0; else cavelon_code=$?; fi`,
  'if [ "$cavelon_code" -eq 3 ]; then exit 1; fi',
  'if [ "$cavelon_code" -ne 0 ]; then echo "warning: cavelon validate could not run (exit $cavelon_code); the package was not checked." >&2; fi',
];

export const AGENTS_BLOCK = [
  "## Cavelon solution",
  "",
  "This folder is a Cavelon solution (`cavelon.yaml`): edit `package/`, `tests/` and `env/`, then run `cavelon validate` and `cavelon apply`.",
  "Use the Cavelon skills (cavelon-loop, cavelon-authoring, cavelon-testing, cavelon-long-running); without them, `cavelon --help` and `cavelon docs search <query>` lead on.",
  "Before instance work, discover this session's Cavelon tools and call `whoami`. If unavailable, tell the person with a repair step; announce CLI fallback and check `cavelon whoami --json` before using it. An intentionally CLI-only client starts with that CLI check directly. Loaded skills alone do not prove a connection. Local authoring may continue.",
  "`cavelon apply` normally previews: follow `show_to_person`, `needs_person` and its exact confirmation instructions. Review routine previews yourself; critical changes need one native approval or the person's own terminal. Person-enabled YOLO may execute eligible routine changes in one call.",
  "`cavelon status` shows the instance, tenant and open previews, and `.cavelon/inventory.md` the tenant's solutions, knowledge bases and tools. A person runs `cavelon login`; never handle a token.",
].join("\n");

const GITIGNORE_BLOCK = ["# Local cavelon state (inventory, previews); never committed.", `${STATE_DIR}/`].join("\n");

function rel(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}

async function applyBlock(root: string, file: string, result: BlockResult, mode?: number, boundary = root): Promise<FileAction> {
  if (result.content !== undefined && result.outcome !== "unchanged" && result.outcome !== "skipped") {
    const target = await solutionPath(boundary, file);
    // An existing file keeps its permissions.
    const current = await fs.stat(target).then((st) => st.mode & 0o777, () => undefined);
    await writeFileAtomic(target, result.content, current ?? mode);
  }
  return { file: rel(root, file), action: result.outcome, ...(result.reason ? { reason: result.reason } : {}) };
}

async function block(root: string, relative: string, body: string, style: CommentStyle, options: { onlyExisting?: boolean } = {}): Promise<FileAction> {
  const file = path.join(root, relative);
  const target = await solutionPath(root, file);
  return applyBlock(root, file, upsertBlock(await readTextFile(target), body, style, options));
}

/** CLAUDE.md gets the `@AGENTS.md` import, unless it is AGENTS.md itself (a symlink). */
async function claudeImport(root: string, onlyExisting: boolean): Promise<FileAction | undefined> {
  const claude = await solutionPath(root, path.join(root, "CLAUDE.md"));
  if ((await readTextFile(claude)) === undefined) return undefined;
  if ((await realPath(claude)) === (await realPath(path.join(root, "AGENTS.md")))) {
    return { file: "CLAUDE.md", action: "unchanged", reason: "it is AGENTS.md" };
  }
  return block(root, "CLAUDE.md", "@AGENTS.md", "html", { onlyExisting });
}

/** A file only the kit writes: created when missing, otherwise left as it is. */
async function ownFile(root: string, relative: string, content: string): Promise<FileAction> {
  const file = await solutionPath(root, path.join(root, relative));
  if ((await readTextFile(file)) !== undefined) return { file: relative, action: "unchanged" };
  await writeFileAtomic(file, content);
  return { file: relative, action: "created" };
}

/**
 * A new solution's persona file: every field the schema lists, as commented
 * placeholders, so whoever writes the package sees that the persona exists.
 * It sets nothing until a field is uncommented. Recorded like a pulled file,
 * so the first pull may replace it.
 */
async function personaPlaceholders(ctx: Context, project: ProjectConfig): Promise<FileAction | undefined> {
  const { schema } = await schemaFor(ctx, project.packageVersion, false).catch(() => ({ schema: null }));
  const fields = sectionFields(schema, PERSONA_SECTION);
  if (!fields) return undefined;
  const relative = `${project.layout.package}/${PERSONA_SECTION}.yaml`;
  const content = personaYaml(null, fields);
  const action = await ownFile(project.root, relative, content);
  if (action.action === "created") await rememberFiles(project.root, "init", { [relative]: contentDigest(content) });
  return action;
}

/** The tenant a new package is made for, as its manifest names it. */
interface ManifestTenant {
  id: string;
  slug: string;
}

/**
 * The tenant for the manifest: the one init chose, else the one cavelon.yaml
 * names, looked up. Undefined when its id or slug cannot be found out (no
 * network, a token that may not look it up): then no manifest is written,
 * and `pull` writes one.
 */
async function manifestTenant(ctx: Context, session: Session, chosen: InitTenant | undefined): Promise<ManifestTenant | undefined> {
  if (chosen?.id && chosen.slug) return { id: chosen.id, slug: chosen.slug };
  const ref = chosen?.ref ?? session.tenant;
  if (!ref) return undefined;
  try {
    const found = await lookupTenantId(await ctx.client({ tenant: false }), ref, session.tenantSource);
    // cavelon.yaml names a tenant by its slug where it can, so a slug-shaped name that is not an id is one.
    const slug = found.slug ?? (!isUuid(ref) && SLUG.test(ref) ? ref : undefined);
    return slug ? { id: found.id, slug } : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the package folder has a manifest file, in any of the forms a section file takes. */
async function hasManifest(root: string, dir: string): Promise<boolean> {
  const names = await fs.readdir(path.join(root, dir)).catch(() => [] as string[]);
  return names.some((n) => n.replace(/\.(ya?ml|json)$/i, "") === MANIFEST_SECTION);
}

/**
 * Write `package/manifest.yaml` when the folder has none and the kit knows
 * every field the schema requires. Recorded like a pulled file, so the first
 * pull replaces it with the instance's.
 */
async function manifestFile(ctx: Context, session: Session, project: ProjectConfig, chosen: InitTenant | undefined): Promise<FileAction | undefined> {
  if (await hasManifest(project.root, project.layout.package)) return undefined;
  const { schema } = await schemaFor(ctx, project.packageVersion, false).catch(() => ({ schema: null }));
  if (!requiredFields(schema, MANIFEST_SECTION)) return undefined;
  const tenant = await manifestTenant(ctx, session, chosen);
  if (!tenant) return undefined;
  const version = project.packageVersion ?? (typeof schema?.["x-package-version"] === "string" ? schema["x-package-version"] : undefined);
  const content = initialManifest(schema, {
    package_version: version,
    source_tenant_id: tenant.id,
    source_tenant_slug: tenant.slug,
    exported_at: ctx.io.now().toISOString(),
  });
  if (!content) return undefined;
  const relative = `${project.layout.package}/${MANIFEST_SECTION}.yaml`;
  const action = await ownFile(project.root, relative, content);
  if (action.action === "created") await rememberFiles(project.root, "init", { [relative]: contentDigest(content) });
  return action;
}

/** A generated fallback file: created, or replaced when the kit wrote it; never someone else's. */
async function generatedFile(root: string, relative: string, content: string): Promise<FileAction> {
  const file = await solutionPath(root, path.join(root, relative));
  const existing = await readTextFile(file);
  if (existing === undefined) {
    await writeFileAtomic(file, content);
    return { file: relative, action: "created" };
  }
  if (!isGenerated(existing)) return { file: relative, action: "skipped", reason: "it was not written by cavelon" };
  if (existing === content) return { file: relative, action: "unchanged" };
  await writeFileAtomic(file, content);
  return { file: relative, action: "updated" };
}

async function folder(root: string, relative: string): Promise<FileAction[]> {
  const dir = await solutionPath(root, path.join(root, relative));
  try {
    await fs.stat(dir);
    return [];
  } catch {
    await fs.mkdir(dir, { recursive: true });
    // Git keeps no empty folders; the placeholder keeps the layout in the repository.
    await writeFileAtomic(path.join(dir, ".gitkeep"), "");
    return [{ file: `${relative}/`, action: "created" }];
  }
}

async function writeSkills(root: string, roots: string[]): Promise<FileAction[]> {
  const skills = await bundledSkills();
  if (!skills.length) {
    throw new CavelonError(ExitCode.failure, {
      code: "skills_missing",
      message: "This cavelon has no skills to install (its package is incomplete).",
      hint: "Reinstall @cavelon/cli.",
    });
  }
  const actions: FileAction[] = [];
  for (const skillRoot of roots) {
    for (const skill of skills) {
      for (const file of skill.files) {
        actions.push(await generatedFile(root, `${skillRoot}/${skill.name}/${file.path}`, generatedCopy(file)));
      }
    }
  }
  return actions;
}

async function writeMcp(root: string, target: McpTarget, onlyExisting: boolean, env: Record<string, string | undefined>): Promise<FileAction> {
  if (target.format === "native") {
    const config = { ...target, ...nativeClient(target.client)?.project(env) };
    if (!hasNativeApprovalAdapter(config)) {
      const selected = await resolveNativeMcp(config, root);
      if ("error" in selected) return { file: rel(root, selected.file), action: "skipped", reason: selected.error };
      if (selected.current !== undefined && isCurrentMcpEntry(selected.current, config.entryFormat, config.extra)) return { file: rel(root, selected.file), action: "unchanged" };
      const value = encodeMcpEntry(await serverCommand(env), config.entryFormat, config.extra);
      return applyBlock(root, selected.file, upsertJsoncEntry(selected.text, config.keys, value,
        { onlyExisting, matches: current => isKitMcpEntry(current, config.entryFormat, config.extra) }));
    }
    if (onlyExisting) {
      const selected = await resolveNativeMcp({ ...config, shadowFiles: [] }, root);
      if (!("error" in selected) && selected.current === undefined) return { file: rel(root, selected.file), action: "skipped", reason: "it has no cavelon entry" };
    }
    const plan = await planNativeInstallation(config, await serverCommand(env), env, { root });
    if (plan.outcome !== "planned") return { file: rel(root, plan.directory), action: plan.outcome, ...(plan.reason ? { reason: plan.reason } : {}) };
    const exists = await fs.stat(plan.directory).then(() => true, () => false);
    await applyNativeInstallation(plan);
    return { file: rel(root, plan.directory), action: exists ? "updated" : "created" };
  }
  const file = path.join(root, target.file);
  const existing = await readTextFile(await solutionPath(root, file));
  if (existing !== undefined && holdsOtherForm(existing, target)) return { file: target.file, action: "unchanged" };
  if (target.format === "toml") return applyBlock(root, file, upsertBlock(existing, target.block, "hash", { onlyExisting }));
  if (onlyExisting) {
    let present: boolean;
    try {
      present = Boolean(existing && (JSON.parse(existing) as Record<string, Record<string, unknown>>)[target.keys[0]!]?.[target.keys[1]!]);
    } catch {
      present = false;
    }
    if (!present) return { file: target.file, action: "skipped", reason: "it has no cavelon entry" };
  }
  const result = upsertJsonEntry(existing, target.keys, target.entry);
  if (result.outcome === "skipped") {
    result.reason = `${result.reason}; add "${target.keys.join(".")}": ${JSON.stringify(target.entry)} yourself`;
  }
  return applyBlock(root, file, result);
}

/** Whether a file holds the kit's entry as written on another operating system. */
function holdsOtherForm(existing: string, target: McpTarget): boolean {
  if (target.format === "toml") {
    const text = existing.replace(/\r\n/g, "\n");
    return target.others.some((block) => text.includes(`# cavelon:begin\n${block}\n# cavelon:end`));
  }
  let current: unknown;
  try {
    current = target.keys.reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined), JSON.parse(existing));
  } catch {
    return false;
  }
  return target.others.some((entry) => JSON.stringify(entry) === JSON.stringify(current));
}

/** Skill folders and MCP entries a previous `init --agents` wrote, for `init --update`. */
async function installedFallback(root: string, env: Record<string, string | undefined>): Promise<{ skillRoots: string[]; agents: AgentTarget[] }> {
  const skillRoots: string[] = [];
  for (const skillRoot of KNOWN_SKILL_ROOTS) {
    try {
      const names = await fs.readdir(path.join(root, skillRoot));
      for (const name of names.filter((n) => n.startsWith("cavelon-"))) {
        if (isGenerated(await readTextFile(path.join(root, skillRoot, name, "SKILL.md")))) {
          skillRoots.push(skillRoot);
          break;
        }
      }
    } catch {
      // No skills there.
    }
  }
  const agents: AgentTarget[] = [];
  for (const agent of AGENTS) {
    if (!agent.mcp) continue;
    if (agent.mcp.format === "native") {
      const selected = await resolveNativeMcp({ ...agent.mcp, ...nativeClient(agent.name)?.project(env) }, root);
      if ("error" in selected || selected.current !== undefined) agents.push(agent);
      continue;
    }
    const text = await readTextFile(path.join(root, agent.mcp.file));
    if (text?.includes("cavelon")) agents.push(agent);
  }
  return { skillRoots, agents };
}

async function installHook(root: string, onlyExisting: boolean): Promise<FileAction> {
  const hooks = (await git(["rev-parse", "--git-path", "hooks"], root))?.trim();
  const prefix = (await git(["rev-parse", "--show-prefix"], root))?.trimEnd();
  if (!hooks || prefix === undefined) {
    return { file: ".git/hooks/pre-commit", action: "skipped", reason: "this folder is not in a git repository" };
  }
  const file = path.resolve(root, hooks, "pre-commit");
  // core.hooksPath (often set globally) may name a folder every repository of the user runs its hooks from.
  const top = (await git(["rev-parse", "--show-toplevel"], root))?.trim();
  const common = (await git(["rev-parse", "--git-common-dir"], root))?.trim();
  const own = [top, common].filter((dir): dir is string => Boolean(dir)).map((dir) => path.resolve(root, dir));
  const hooksDir = await realPath(path.dirname(file));
  const inside = await Promise.all(own.map(async (dir) => within(await realPath(dir), hooksDir)));
  if (!inside.includes(true)) {
    return {
      file: rel(root, file),
      action: "skipped",
      reason: `core.hooksPath points to ${path.dirname(file)}, outside this repository, where other repositories' hooks may be; add the block yourself if you want it there`,
    };
  }
  const boundary = own[inside.indexOf(true)]!;
  await solutionPath(boundary, file);
  const existing = await readTextFile(file);
  const lines = existing?.split(/\r?\n/) ?? [];
  if (path.basename(hooksDir) === "_" && (path.basename(path.dirname(hooksDir)) === ".husky" ||
    existing?.includes('$(dirname "$0")/h'))) {
    const projectHook = path.relative(own[0]!, path.resolve(hooksDir, "..", "pre-commit")).split(path.sep).join("/");
    return { file: rel(root, file), action: "skipped",
      reason: `Husky manages this starter. Add cavelon validate for this solution to ${projectHook}. Stop the commit on exit 3` };
  }
  const shell = /^#!\s*(?:\/\S*\/|\/usr\/bin\/env\s+)(?:sh|bash|dash|ksh|zsh)(?:\s|$)/;
  if ((existing !== undefined && !shell.test(lines[0]!)) || /[\r\n]/.test(prefix)) {
    return { file: rel(root, file), action: "skipped",
      reason: "Add cavelon validate in this solution folder to your hook manually. Stop the commit on exit 3" };
  }
  const check = HOOK_LINES(prefix.replace(/[\\$`"]/g, "\\$&"));
  const block = locate(lines, "hash");
  let body = check.join("\n");
  if (block && "begin" in block) {
    // A hook written by 0.5.0 already has one check. Keep other solutions'
    // checks in place even when setup refreshes this folder.
    const checks = lines.slice(block.begin + 1, block.end);
    const index = checks.findIndex(line => line === check[2] || line === HOOK_LINES(prefix)[2]);
    if (index < 0 && onlyExisting) return { file: rel(root, file), action: "unchanged" };
    if (index < 0) checks.push(...check);
    else if (index >= 2 && checks[index - 2] === check[0] && checks[index + 2] === check[4]) {
      checks.splice(index - 2, check.length, ...check);
    }
    body = checks.join("\n");
  }
  let result = upsertBlock(existing, body, "hash", { onlyExisting, afterShebang: true });
  if (result.outcome === "created") result = { ...result, content: `#!/bin/sh\n${result.content}` };
  // A new hook is the owner's alone; an existing one keeps its permissions.
  const action = await applyBlock(root, file, result, 0o700, boundary);
  if (action.action !== "skipped" && action.action !== "unchanged") {
    const mode = (await fs.stat(file)).mode & 0o777;
    if (!(mode & 0o100)) await fs.chmod(file, mode | 0o100).catch(() => undefined);
  }
  return action;
}

function solutionYaml(values: Record<string, unknown>, tenantNote?: string): string {
  let body = toYaml(values).trimEnd();
  // Which tenant the slug or id stands for, for whoever reads the file in git.
  if (tenantNote) body = body.split("\n").map((line) => (line.startsWith("tenant: ") ? `${line}  # ${tenantNote}` : line)).join("\n");
  return [
    "# A Cavelon solution. `cavelon` finds this file from the working directory upwards;",
    "# it names the instance, tenant and solution, never a token.",
    body,
    "",
  ].join("\n");
}

/** A name for a comment: one line, no control characters. */
function commentText(text: string): string {
  return [...text].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("").trim();
}


/** The tenant a new solution folder names, with what tells a person which one it is. */
interface InitTenant {
  /** What cavelon.yaml says: the slug, else what was given or the id. */
  ref: string;
  id?: string;
  name?: string;
  slug?: string;
}

/**
 * The tenant for a new cavelon.yaml: the one named (by name, slug or id), else
 * the only one the token reaches, the one a person picks on a terminal, or
 * the one the instance places the token in. Several and nobody to ask is a
 * refusal with one ready `cavelon init --tenant` line per tenant.
 */
async function initTenant(ctx: Context, session: Session): Promise<InitTenant | undefined> {
  // A tenant API key works in its own tenant; a tenant named anyway is written as given.
  if (session.tokenKind === "api_key") return session.tenant ? { ref: session.tenant } : undefined;
  const client = await ctx.client({ tenant: false });
  const pat = session.tokenKind === "personal_access_token";
  const tenantless = pat ? await readTenantless(client) : undefined;
  const reach = listsTenants(tenantless) ? tenantless : undefined;
  if (session.tenant) {
    const found = await lookupTenantId(client, session.tenant, session.tenantSource);
    const listed = reach?.tenants.find((t) => t.id === found.id);
    const name = found.name ?? listed?.name ?? undefined;
    const slug = found.slug ?? listed?.slug ?? undefined;
    return { ref: slug ?? session.tenant, id: found.id, name, slug };
  }
  if (tenantless?.refused) throw tenantRequiredError(client.url, tenantless.said);
  if (reach && !reach.platform && (canAsk(ctx) || !reach.tenantId)) {
    const choice = await chooseTenant(ctx, client, reach);
    if (choice.kind === "none") throw noTenantError(client.url, false);
    if (choice.kind !== "chosen") {
      throw tenantOpenError(client.url, reach, "A solution belongs to one tenant. ", {
        line: (ref) => cavelonCommand("init", "--tenant", ref),
        template: cavelonCommand("init", "--tenant", fill("name or slug")),
      });
    }
    const t = choice.tenant;
    if (choice.how === "picked") ctx.io.stderr.write(`Using tenant ${tenantTitle(t)}.\n`);
    return { ref: tenantRef(t), id: t.id, name: t.name ?? undefined, slug: t.slug ?? undefined };
  }
  const placed = reach?.tenantId ?? (tenantless && !tenantless.refused ? tenantless.tenantId : null) ?? (await readPrincipal(await ctx.client()))?.tenant_id;
  if (!placed) return undefined;
  const listed = reach?.tenants.find((t) => t.id === placed);
  return { ref: listed?.slug ?? placed, id: placed, name: listed?.name ?? undefined, slug: listed?.slug ?? undefined };
}

/** What `init` decided about the solution, and the next step it suggests. */
interface InitHarness {
  slug?: string;
  created?: boolean;
  /** Not on the instance yet, and init did not create it (as a tool): the command that does. */
  missing?: boolean;
  create?: string;
  /** This tenant's solutions, offered when none was chosen. */
  choices?: Array<{ id: string; slug: string; name: string; status: string }>;
}

/**
 * How init treats the solution it is given: `create` (--new) makes a new one
 * even beside a similar name; `target` (the `--instance` and `--tenant` words)
 * goes on every init it names, which runs before a cavelon.yaml names them.
 */
interface HarnessChoice {
  create?: boolean;
  target: string[];
}

/**
 * The solution a new cavelon.yaml names: --harness by name, slug or id (one
 * not on the instance yet is created as a draft with that name, except by the
 * MCP tool, which only names the command), or on a terminal one of the
 * tenant's solutions or a new one by name. A name close to an existing
 * solution's may be a typo, so it is refused, naming that solution, unless
 * --new says a new one is meant. Without a terminal, none, and the tenant's
 * solutions are offered as next steps.
 */
async function initHarness(ctx: Context, given: string | undefined, displayName = given, choice: HarnessChoice = { target: [] }): Promise<InitHarness> {
  const { target } = choice;
  if (given) {
    let lookup: HarnessLookup<HarnessSummary>;
    try {
      lookup = await lookupHarness(ctx, given);
    } catch (error) {
      // The instance's solutions cannot be read (a feature off, a token that may not list them): keep what was given.
      ctx.warn(`Could not check solution "${given}" on the instance: ${error instanceof Error ? error.message : String(error)}`);
      return { slug: given };
    }
    if (lookup.harness && choice.create) {
      const found = lookup.harness;
      throw new CavelonError(ExitCode.failure, {
        code: "solution_exists",
        message: `Solution ${found.name} (${found.slug}) is already in this tenant; --new creates only a solution it does not have.`,
        hint: `For this folder to hold that solution: ${cavelonCommand("init", "--harness", found.slug, ...target)}. For a new one, give --new another name.`,
        details: { harness: { id: found.id, slug: found.slug, name: found.name } },
      });
    }
    if (lookup.harness) return { slug: lookup.harness.slug };
    const notFound = () => harnessNotFoundError(ctx, given, lookup.candidates, undefined, (s) => cavelonCommand("init", "--harness", s, ...target));
    if (!choice.create && !(await hasFullSolutionVisibility(ctx))) throw await notFound();
    const slug = SLUG.test(given) ? given : slugFromName(given);
    const title = (displayName ?? given).trim().slice(0, 255) || slug;
    // Run once cavelon.yaml names the tenant, so it needs no --tenant.
    const create = folderCommand("harness", "new", slug, "--name", title);
    if (!slug || isUuid(given)) throw await notFound();
    if (lookup.candidates.length && !choice.create) {
      const error = await notFound();
      const createNew = cavelonCommand("init", "--harness", title, "--new", ...target);
      throw new CavelonError(error.exitCode, {
        code: error.code,
        message: error.message,
        hint: `${error.hint} For a new solution of that name: ${createNew}.`,
        details: { ...(error.details as Record<string, unknown> | undefined), create: createNew },
      });
    }
    // As a tool, init changes nothing on the instance: the person or agent creates the draft on purpose.
    if (ctx.mode === "mcp") return { slug, missing: true, create };
    const created = await createHarness(ctx, { slug, name: title });
    ctx.io.stderr.write(`Created the draft solution ${created.name} (${created.slug}).\n`);
    return { slug: created.slug, created: true };
  }
  let all: HarnessSummary[];
  try {
    all = await listHarnesses(ctx);
  } catch {
    return {};
  }
  const choices = all.map((h) => ({ id: h.id, slug: h.slug, name: h.name, status: h.status }));
  if (!canAsk(ctx)) return { choices };
  const write = (text: string) => ctx.io.stderr.write(`${text}\n`);
  const full = await hasFullSolutionVisibility(ctx);
  if (!full && !all.length) {
    write("No solutions are visible to this credential in this tenant.");
    return {};
  }
  let name: string;
  if (all.length) {
    const picked = await pick(ctx, {
      intro: full ? `This tenant has ${all.length === 1 ? "1 solution; choose it" : `${all.length} solutions; choose one`}, or start a new one:` :
        "Choose a solution visible to this credential:",
      question: "Which solution does this folder hold?",
      items: all,
      extra: (h) => h.status,
      ...(full ? { other: { label: "a new solution (or type new)", word: "new" } } : { later: "choose later" }),
    });
    if ("item" in picked) return { slug: picked.item.slug };
    if ("later" in picked) return {};
    name = await readLine(ctx.io, "Name of the new solution: ");
  } else {
    write("This tenant has no solutions yet.");
    name = await readLine(ctx.io, "Name of the new solution (press Enter to decide later): ");
    if (!name) return {};
  }
  let base = slugFromName(name);
  while (!base) {
    write("The name needs at least one letter or digit.");
    name = await readLine(ctx.io, "Name of the new solution: ");
    base = slugFromName(name);
  }
  let slug = base;
  for (let n = 2; all.some((h) => h.slug === slug); n++) slug = `${base}-${n}`;
  const created = await createHarness(ctx, { slug, name: name.slice(0, 255) });
  write(`Created the draft solution ${created.name} (${created.slug}).`);
  return { slug: created.slug, created: true };
}

function envYaml(name: string, harness: string | undefined): string {
  return [
    `# Where \`cavelon apply --env ${name}\` goes. Never a token or a secret value.`,
    "# tenant: <name, slug or id> # default: the tenant in cavelon.yaml",
    harness ? `harness: ${harness}` : "# harness: <slug>             # must exist: init or `cavelon harness new` creates it",
    "# mode: overwrite             # or replace",
    "# runtime_bindings:           # the package's runtime requirement key -> this tenant's resource id",
    "#   <key>: <id>",
    "",
  ].join("\n");
}

async function hasPackageFiles(root: string, dir: string): Promise<boolean> {
  let names: string[];
  try {
    names = (await fs.readdir(path.join(root, dir))).filter((n) => /\.(ya?ml|json)$/i.test(n));
  } catch {
    return false;
  }
  // A manifest alone says only which tenant and format the package is for; init writes one into an empty folder.
  for (const name of names) {
    if (name.replace(/\.(ya?ml|json)$/i, "") === MANIFEST_SECTION) continue;
    if (!(await placeholdersOnly(root, `${dir}/${name}`))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// init --from: an existing package file into the solution's layout
// ---------------------------------------------------------------------------

/** A package file bigger than this is not an export. */
const MAX_PACKAGE_FILE_BYTES = 50 * 1024 * 1024;

export interface ImportedPackage {
  /** The file as the user named it. */
  from: string;
  files: WriteReport;
  /** Top-level sections the instance's package schema does not know: written, and ignored by the instance. */
  ignored: string[];
  package_version: string | null;
}

function importFileError(from: string, reason: string, hint?: string): CavelonError {
  return new CavelonError(ExitCode.usage, {
    code: "package_import_invalid",
    message: `${from} is not a package file: ${reason}.`,
    hint: hint ?? "Pass a package export: a JSON or YAML file with one key per section (manifest, harnesses, agents, …).",
  });
}

/** Read a package export (JSON or YAML) that `--from` names. */
async function readImportFile(ctx: Context, from: string): Promise<Record<string, unknown>> {
  const file = await confinedPath(ctx, from, "The package file");
  const stat = await fs.stat(file).catch(() => undefined);
  if (!stat?.isFile()) throw usageError(`No file ${from}.`, "Pass the path of a package export (JSON or YAML) to --from.");
  if (stat.size > MAX_PACKAGE_FILE_BYTES) throw importFileError(from, `it is larger than ${MAX_PACKAGE_FILE_BYTES / 1024 / 1024} MB`);
  const text = withoutBom((await readTextFile(file)) ?? "");
  let value: unknown;
  if (/\.json$/i.test(file)) {
    try {
      value = parseJson(text);
    } catch (error) {
      throw importFileError(from, `not valid JSON (${(error as Error).message})`);
    }
  } else {
    const doc = integerDocument(text, { prettyErrors: false });
    if (doc.errors.length) throw importFileError(from, `not valid YAML (${doc.errors[0]!.message.split("\n")[0]})`);
    value = doc.toJS({ maxAliasCount: 1000, reviver: safeInteger });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw importFileError(from, "its top level is not a mapping of sections");
  return value as Record<string, unknown>;
}

/** The name of the package's only harness, for the draft init creates for it. */
function onlyHarnessName(pkg: Record<string, unknown>): string | undefined {
  const harnesses = Array.isArray(pkg.harnesses) ? pkg.harnesses : [];
  const name = harnesses.length === 1 ? (harnesses[0] as Record<string, unknown> | null)?.name : undefined;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

/** The slug of the package's only harness: the solution the folder holds when no --harness names one. */
function onlyHarnessSlug(pkg: Record<string, unknown>): string | undefined {
  const harnesses = Array.isArray(pkg.harnesses) ? pkg.harnesses : [];
  if (harnesses.length !== 1) return undefined;
  const slug = (harnesses[0] as Record<string, unknown> | null)?.slug;
  return typeof slug === "string" && slug.trim() ? slug.trim() : undefined;
}

/**
 * Write a package file into the solution as `pull` writes an export. A file
 * that already holds the same value keeps its bytes; one that would change or
 * go away is a conflict that stops the import before anything is written,
 * unless `force`.
 */
async function importPackage(ctx: Context, project: ProjectConfig, from: string, pkg: Record<string, unknown>, force: boolean, existing: boolean): Promise<ImportedPackage> {
  const version = packageVersionOf(pkg);
  const { schema } = await schemaFor(ctx, version ?? project.packageVersion, false);
  if (!schema) ctx.warn("The instance does not publish its package schema; every top-level key became a file of its own.");
  const planned = await writePackage(project.root, project.layout, pkg, schema, { dryRun: true });
  const overwritten: string[] = [];
  for (const file of planned.written) {
    if ((await readTextFile(path.join(project.root, file))) !== undefined && !(await placeholdersOnly(project.root, file))) overwritten.push(file);
  }
  const conflicts = [...overwritten, ...planned.removed].sort((a, b) => a.localeCompare(b, "en"));
  if (conflicts.length && !force) {
    throw new CavelonError(ExitCode.conflict, {
      code: "package_files_differ",
      message:
        `${from} would change or remove package files that hold something else: ${conflicts.slice(0, 5).join(", ")}` +
        `${conflicts.length > 5 ? ` and ${conflicts.length - 5} more` : ""}. Nothing was written.`,
      hint: "Commit or compare them first, then pass --force to replace them with the file's package.",
      details: { files: conflicts },
    });
  }
  const files = await writePackage(project.root, project.layout, pkg, schema, {});
  if (!existing && version && project.packageVersion !== version) await setProjectKey(project, "package_version", version);
  const known = new Set(schemaSections(schema));
  const ignored = schema ? Object.keys(pkg).filter((section) => !known.has(section) && safeSectionName(section)) : [];
  for (const section of ignored) {
    ctx.warn(`This instance's package schema has no section "${section}"; it was written, apply sends it as it is, and the instance ignores it.`);
  }
  for (const section of files.refused) ctx.warn(`Did not write section ${JSON.stringify(section)}: its name is not a plain file name.`);
  return { from, files, ignored, package_version: version ?? null };
}

/** Check generated destinations before init can create a remote draft or local files. */
async function checkInitPaths(ctx: Context, root: string, agents: AgentTarget[], update: boolean): Promise<void> {
  const project = (await ctx.session()).project;
  const layouts = project?.root === root ? [project.layout.package, ...Object.values(project.layout.items)] : ["package", "tests"];
  const roots = update ? KNOWN_SKILL_ROOTS : agents.length ? skillRootsFor(agents) : [];
  const skills = roots.length ? await bundledSkills() : [];
  const files = [PROJECT_FILE, ...layouts, "tests", "seeds", "env/test.yaml", "env/prod.yaml", STATE_DIR, "AGENTS.md", "CLAUDE.md", ".gitignore",
    ...roots, ...roots.flatMap(dir => skills.flatMap(skill => skill.files.map(file => `${dir}/${skill.name}/${file.path}`))),
    ...(update ? AGENTS : agents).flatMap(agent => agent.mcp && agent.mcp.format !== "native" ? [agent.mcp.file] : [])];
  await solutionPaths(root, files, privateDirs(ctx.io.env));
  await checkStatePaths(root);
}

async function checkExistingTarget(ctx: Context, project: ProjectConfig, requested: string | undefined, session: Session): Promise<string | undefined> {
  const tenant = ctx.globals.tenant ?? (requested ? session.tenant : undefined);
  if (!tenant && !requested) return undefined;
  const conflict = (kind: string, current: string, wanted: string) => new CavelonError(ExitCode.conflict, {
    code: "init_target_conflict",
    message: `This folder is bound to ${kind} "${current}"; you selected "${wanted}". Nothing was changed.`,
    hint: "Use a different folder for the selected target, or rerun with this folder's target.",
    details: { kind, current, requested: wanted },
  });
  const boundInstance = project.instance && normalizeUrl(project.instance, ctx.io.env);
  if (boundInstance && session.url && session.url !== boundInstance) throw conflict("instance", boundInstance, session.url);
  const boundTenant = project.tenant;
  if (tenant && tenant !== boundTenant) {
    const client = await ctx.client({ tenant: false });
    const wanted = await lookupTenantId(client, tenant, "option").catch((error: unknown) => {
      if (boundTenant && error instanceof CavelonError && error.code === "tenant_not_found") throw conflict("tenant", boundTenant, tenant);
      throw error;
    });
    if (boundTenant) {
      const bound = await lookupTenantId(client, boundTenant, PROJECT_FILE);
      if (wanted.id !== bound.id) throw conflict("tenant", boundTenant, wanted.slug ?? tenant);
    }
  }
  if (!requested) return undefined;
  const selected = await lookupHarness(ctx, requested);
  if (!selected.harness) {
    if (project.harness) throw conflict("solution", project.harness, requested);
    throw await harnessNotFoundError(ctx, requested, selected.candidates);
  }
  if (project.harness && selected.harness.slug !== project.harness) {
    const bound = await lookupHarness(ctx, project.harness);
    if (bound.harness?.id !== selected.harness.id) throw conflict("solution", project.harness, selected.harness.slug);
  }
  return project.harness ? undefined : selected.harness.slug;
}

async function runInit(ctx: Context, input: Parameters<CommandSpec["run"]>[1]) {
  const update = boolOption(input, "update");
  const from = stringOption(input, "from");
  const agentNames = listOption(input, "agents");
  const agents = agentNames.length ? parseAgents(agentNames) : [];
  const session = await ctx.session();
  const actions: FileAction[] = [];
  const next: string[] = [];
  if (from !== undefined && !from.trim()) throw usageError("--from needs the path of a package file.");
  if (from && update) throw usageError("--from and --update do not go together.", `Run \`${cavelonCommand("init", "--from", fill("file"))}\` and \`${cavelonCommand("init", "--update")}\` one after the other.`);
  if (boolOption(input, "force") && !from) throw usageError("--force only applies to --from.");
  if (boolOption(input, "new") && (update || (!stringOption(input, "harness") && !from))) {
    throw usageError("--new needs the new solution's name: --harness <name>.", `\`${cavelonCommand("init", "--harness", fill("name"), "--new")}\` creates it as a draft, even when an existing solution has a similar name.`);
  }
  const framework = boolOption(input, "framework");
  if (framework && (update || from || (!stringOption(input, "harness") && (agents.length || boolOption(input, "hook"))))) {
    throw usageError("Use --framework alone or with --harness. Run --from, --update or Solution setup separately.");
  }
  if (framework && session.project && !stringOption(input, "harness") && session.project.root !== ctx.io.cwd) {
    throw usageError("Run cavelon init --framework from the Solution root, next to cavelon.yaml.");
  }
  const install = framework ? await planFramework(ctx, ctx.io.cwd) : undefined;
  if (install && !stringOption(input, "harness")) {
    next.push("Check the fixtures with cavelon validate and run cavelon framework test.");
    if (!session.project) next.push("To add a Solution, sign in with cavelon login and run cavelon init --harness <slug> here. A new name can create a draft.");
    return { root: ctx.io.cwd, actions: await install(), next, imported: undefined };
  }
  await checkInitPaths(ctx, update ? session.project?.root ?? ctx.io.cwd : ctx.io.cwd, agents, update);
  // Read the file before anything is written: a wrong path changes nothing.
  const imported = from ? await readImportFile(ctx, from) : undefined;

  const root = ctx.io.cwd;
  const existing = await readTextFile(path.join(root, PROJECT_FILE));
  const existingProject = existing === undefined ? undefined : parseProject(path.join(root, PROJECT_FILE), existing);
  const requested = stringOption(input, "harness");
  const pendingBinding = existingProject && await checkExistingTarget(ctx, existingProject, requested, session);
  if (existingProject && !existingProject.tenant) {
    next.push(`This folder has no fixed tenant binding. Set tenant in cavelon.yaml${ctx.globals.tenant ? ` to ${ctx.globals.tenant} if that is the intended tenant` : " before relying on its target"}.`);
  }
  if (pendingBinding) next.push(`This folder is still unbound. Bind it and fetch its package: ${cavelonCommand("pull", "--harness", pendingBinding)}`);
  if (existingProject && (requested || ctx.globals.tenant) && !update && !from && !framework && !agents.length && !boolOption(input, "hook")) {
    if (boolOption(input, "new")) ctx.warn(`${PROJECT_FILE} already exists; --new created nothing.`);
    actions.push({ file: PROJECT_FILE, action: "unchanged" });
    return { root, actions, next, imported: undefined };
  }
  if (update) {
    if (!session.project) throw usageError("No cavelon.yaml here or above.", `Run \`${cavelonCommand("init")}\` first.`);
    const root = session.project.root;
    actions.push(await block(root, "AGENTS.md", AGENTS_BLOCK, "html", { onlyExisting: true }));
    const claude = await claudeImport(root, true);
    if (claude) actions.push(claude);
    actions.push(await block(root, ".gitignore", GITIGNORE_BLOCK, "hash", { onlyExisting: true }));
    actions.push(await installHook(root, !boolOption(input, "hook")));
    const installed = await installedFallback(root, ctx.io.env);
    const skillRoots = agents.length ? skillRootsFor(agents) : installed.skillRoots;
    if (skillRoots.length) actions.push(...(await writeSkills(root, skillRoots)));
    for (const agent of new Set([...installed.agents, ...agents])) {
      if (agent.mcp) actions.push(await writeMcp(root, agent.mcp, !agents.includes(agent), ctx.io.env));
    }
    return { root, actions: actions.filter((a) => !(a.action === "skipped" && /does not exist|no cavelon (block|entry)/.test(a.reason ?? ""))), next, imported: undefined };
  }
  const packageHarness = imported ? onlyHarnessSlug(imported) : undefined;
  let chosenHarness: InitHarness | undefined;
  let chosenTenant: InitTenant | undefined;

  if (existing !== undefined) {
    actions.push({ file: PROJECT_FILE, action: "unchanged" });
    if (boolOption(input, "new")) ctx.warn(`${PROJECT_FILE} already names this folder's solution; --new created none.`);
  } else {
    const url = requireInstance(session);
    requireToken(session);
    // The tenant comes first: a token that acts in no tenant yet is answered nowhere else.
    const tenant = await initTenant(ctx, session);
    chosenTenant = tenant;
    // Every later call of this command sends the id, so a name or slug is not looked up twice.
    if (tenant?.id) [session.tenant, session.tenantSource] = [tenant.id, session.tenantSource ?? "option"];
    const contracts = await ctx.contracts();
    const caps = await contracts.capabilities();
    if (contracts.needsTenant) {
      throw new CavelonError(ExitCode.usage, {
        code: "tenant_required",
        message: "A solution belongs to one tenant, and none is chosen.",
        hint: `Pass --tenant <name or slug>, or run \`${cavelonCommand("use")}\` first to choose one.`,
      });
    }
    // Cache the schema and the catalog now, so `validate` works offline from here on.
    const schema = await contracts.packageSchema();
    await contracts.errorCatalog().catch(() => null);
    if (!schema) ctx.warn("The instance does not publish its package schema; `validate` will have nothing to check against.");
    // The tenant as cavelon.yaml will name it, on the commands a refusal names before that file exists.
    const target = [
      ...(session.urlSource === "option" && session.url ? ["--instance", session.url] : []),
      ...(session.tenantSource === "option" && (tenant?.ref ?? session.tenant) ? ["--tenant", (tenant?.ref ?? session.tenant)!] : []),
    ];
    const choice: HarnessChoice = { create: boolOption(input, "new"), target };
    const decided = stringOption(input, "harness")
      ? await initHarness(ctx, stringOption(input, "harness"), undefined, choice)
      : packageHarness
        ? await initHarness(ctx, packageHarness, (imported && onlyHarnessName(imported)) ?? packageHarness, choice)
        : await initHarness(ctx, undefined, undefined, choice);
    chosenHarness = decided;
    const harness = decided.slug;
    const values: Record<string, unknown> = { instance: url };
    if (tenant) values.tenant = tenant.ref;
    if (harness) values.harness = harness;
    const version = caps?.contracts?.package_versions?.current ?? schema?.["x-package-version"];
    if (version) values.package_version = version;
    values.layout = defaultLayoutFor(schema);
    const note = tenant && (tenant.name || tenant.id !== tenant.ref) ? commentText([tenant.name, tenant.id !== tenant.ref ? tenant.id : undefined].filter(Boolean).join(", ")) : undefined;
    await writeFileAtomic(await solutionPath(root, path.join(root, PROJECT_FILE)), solutionYaml(values, note));
    actions.push({ file: PROJECT_FILE, action: "created" });
  }

  const project = parseProject(path.join(root, PROJECT_FILE), (await readTextFile(path.join(root, PROJECT_FILE)))!);
  for (const dir of new Set([project.layout.package, "tests", ...Object.values(project.layout.items)])) {
    actions.push(...(await folder(root, dir)));
  }
  actions.push(...(await folder(root, "seeds")));
  // The slug init decided on, not the name it may have been given.
  const harness = chosenHarness?.slug ?? project.harness;
  actions.push(await ownFile(root, `${ENV_DIR}/test.yaml`, envYaml("test", harness)));
  actions.push(await ownFile(root, `${ENV_DIR}/prod.yaml`, envYaml("prod", undefined)));
  if (await ensureStateDir(root)) actions.push({ file: `${STATE_DIR}/`, action: "created" });
  actions.push(await block(root, ".gitignore", GITIGNORE_BLOCK, "hash"));
  actions.push(await block(root, "AGENTS.md", AGENTS_BLOCK, "html"));
  const claude = await claudeImport(root, false);
  if (claude) actions.push(claude);
  if (agents.length) {
    actions.push(...(await writeSkills(root, skillRootsFor(agents))));
    for (const agent of agents) {
      if (agent.mcp) actions.push(await writeMcp(root, agent.mcp, false, ctx.io.env));
      next.push(...(nativeClient(agent.name)?.notes ?? []));
    }
  }
  if (boolOption(input, "hook")) actions.push(await installHook(root, false));
  else next.push(`Catch an invalid package before each commit: ${folderCommand("init", "--hook")}`);
  let result: ImportedPackage | undefined;
  if (imported && from) {
    result = await importPackage(ctx, project, from, imported, boolOption(input, "force"), Boolean(existingProject));
    if (existingProject && !project.harness && !pendingBinding && packageHarness) {
      next.push(`The imported package did not bind this folder. To bind it without replacing the imported files, set harness: ${packageHarness} in cavelon.yaml after checking the solution in the intended tenant.`);
    }
    next.unshift(
      `Check the package: ${folderCommand("validate")}`,
      `Preview it on the instance: ${harness ? folderCommand("apply", "--env", "test") : folderCommand("apply", "--harness", fill("name or slug"))}`,
    );
  } else if (!pendingBinding && !(await hasPackageFiles(root, project.layout.package))) {
    const choices = chosenHarness?.choices ?? [];
    // A new draft's export holds its own manifest, which replaces the minimal one init writes; pull brings it.
    if (chosenHarness?.created || chosenHarness?.missing) {
      next.unshift(
        `Bring the draft into package/ (its manifest): ${folderCommand("pull")}`,
        `Write the package files in package/, then: ${folderCommand("validate")}`,
        NEW_HARNESS_AUTHORING_HINT,
        `Preview it on the instance: ${folderCommand("apply", "--env", "test")}`,
      );
    } else if (harness) next.unshift(`Bring the solution into package/: ${folderCommand("pull")}`);
    else if (choices.length) {
      next.unshift(
        `Bring one of this tenant's solutions into package/ (or write package files, then ${folderCommand("validate")}):`,
        ...choices.slice(0, 10).map((h) => `  ${folderCommand("pull", "--harness", h.slug)}${h.name !== h.slug ? `    ${h.name}` : ""}`),
        ...(choices.length > 10 ? [`  … and ${choices.length - 10} more (\`${folderCommand("harness", "list")}\`)`] : []),
      );
    } else {
      next.unshift(
        `Bring an existing solution into package/: ${folderCommand("pull", "--harness", fill("name or slug"))}  (or write package files, then ${folderCommand("validate")})`,
      );
    }
    const persona = await personaPlaceholders(ctx, project);
    if (persona) actions.push(persona);
  }
  if (chosenHarness?.missing) next.unshift(`Solution ${harness} is not on the instance yet: create it as a draft with ${chosenHarness.create}.`);
  // `--from` brings its own manifest; any other folder without one gets it, so validate passes before a pull.
  if (!result) {
    const manifest = await manifestFile(ctx, session, project, chosenTenant);
    if (manifest) actions.push(manifest);
  }
  if (install) {
    actions.push(...await install());
    next.push("Run cavelon framework test for the offline A/B/C comparison.");
  }
  return { root, actions, next, imported: result, harness: chosenHarness };
}

export const init: CommandSpec = {
  name: "init",
  summary: "Set up a Solution, a local Framework API example, or both.",
  description:
    "Framework API\n" +
    "--framework alone writes only framework/ offline. Add --harness for the usual Solution setup too.\n" +
    "In an existing folder, explicit harness and tenant selections must match its binding. For an unbound folder, init names the exact pull that binds it.\n" +
    "Never overwrites a file it did not create. AGENTS.md, .gitignore and an existing CLAUDE.md get at most a block between\n" +
    "cavelon:begin and cavelon:end markers. --agents also writes the skills to .agents/skills/ and .claude/skills/ and each\n" +
    "named agent's `cavelon mcp` entry, for agents without the Cavelon plugin. --update changes only those marked blocks and\n" +
    "the fallback files a previous init wrote. --from writes an existing package file (JSON or YAML export) into package/ and\n" +
    "tests/ as `pull` writes an export, so validate and apply take it from there; it refuses to change or remove a package\n" +
    "file that holds something else unless --force, and names the sections the instance's schema does not know. Without\n" +
    "--from, a folder without package/manifest.yaml gets a minimal one (package format and tenant), which the first pull replaces.",
  readOnly: false,
  destructive: true,
  mcpEffect:
    "Changes nothing on the instance. For a known missing solution or an explicit new solution, it names the `harness_new` call and `pull` after it. Writes files in the solution folder; never overwrites a " +
    "file it did not create, and changes only the blocks between its markers in AGENTS.md, CLAUDE.md and .gitignore.",
  idempotent: true,
  mcpTool: "init",
  options: {
    framework: { type: "boolean", description: "Create a standalone application example, README and local invoice fixtures. Without --harness, skip Solution setup entirely." },
    harness: {
      type: "string",
      value: "<harness>",
      description:
        "The solution (harness) this folder holds, by name, slug or id; its slug goes into cavelon.yaml. With complete visibility, a missing name is created as a draft unless a similar solution is found. Use --new to ask for a new solution explicitly. Without --harness, init asks on a terminal.",
      mcpDescription:
        "The solution (harness) this folder holds, by name, slug or id; its slug goes into cavelon.yaml. With complete visibility and no similar match, a missing solution is not created: init names the harness_new call and then pull. Set new to ask for a fresh draft explicitly.",
    },
    new: {
      type: "boolean",
      description: "Create the solution --harness names as a new draft, even when an existing solution has a similar name (refused when one has that very name or slug).",
      mcpDescription:
        "The solution harness names is a new one, even when an existing solution has a similar name (refused when one has that very name or slug); init names the harness_new call that creates it.",
    },
    agents: {
      type: "string",
      value: "<list>",
      multiple: true,
      description: `Write the fallback for these agents: ${AGENTS.map((a) => a.name).join(", ")} or all (comma-separated).`,
    },
    hook: { type: "boolean", description: "Register this solution for `cavelon validate` in a shell pre-commit hook inside the repository. Other interpreters require manual setup." },
    update: { type: "boolean", description: "Only bring the marked blocks and fallback files to this version." },
    from: { type: "string", value: "<file>", description: "Write this package file (a JSON or YAML export) into package/ and tests/." },
    force: { type: "boolean", description: "With --from: replace package files that hold something else." },
  },
  examples: [
    "cavelon init",
    "cavelon init --framework",
    "cavelon init --framework --harness support",
    "cavelon init --instance https://cavelon.example.com --tenant \"Acme Support\" --harness \"Support FAQ\"",
    "cavelon init --tenant acme --harness \"Support FAQ v2\" --new",
    "cavelon init --agents codex,cursor --hook",
    "cavelon init --update",
    "cavelon init --instance https://cavelon.example.com --tenant acme --from ./blueprint.json",
  ],
  async run(ctx, input) {
    const { root, actions, next, imported, harness } = await runInit(ctx, input);
    const changed = actions.filter((a) => a.action !== "unchanged");
    const skipped = actions.filter((a) => a.action === "skipped");
    for (const s of skipped) ctx.warn(`Left ${s.file} as it is: ${s.reason}.`);
    const lines = changed.filter((a) => a.action !== "skipped").map((a) => `${a.action.padEnd(9)} ${a.file}`);
    if (imported) {
      lines.push(...imported.files.written.map((f) => `written   ${f}`), ...imported.files.removed.map((f) => `removed   ${f}`));
      const same = imported.files.unchanged.length;
      lines.push(`Wrote ${imported.from} into the solution${same ? ` (${same} file${same === 1 ? "" : "s"} already held it)` : ""}.`);
      if (imported.ignored.length) lines.push(`ignored   ${imported.ignored.join(", ")} (not in this instance's package schema)`);
    }
    const text = [
      lines.length ? lines.join("\n") : "Nothing to change.",
      ...(next.length ? ["", "Next:", ...next.map((n) => `  ${n}`)] : []),
    ].join("\n");
    const choices = harness?.choices && !harness.slug ? { solutions: harness.choices } : {};
    const standalone = boolOption(input, "framework") && !stringOption(input, "harness") && !(await ctx.session()).project;
    const location = standalone ? { framework: root } : { solution: root };
    return { data: { ...location, files: actions, ...(imported ? { imported } : {}), ...choices, next }, text };
  },
};
