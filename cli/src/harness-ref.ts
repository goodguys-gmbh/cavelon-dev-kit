import { closest, displayName, exactMatch } from "./choose.js";
import { principalOf } from "./access.js";
import type { Context } from "./command.js";
import { CavelonError, ExitCode } from "./errors.js";
import { callStable } from "./invoke.js";
import { cavelonCommand, fill } from "./printed.js";
import { isUuid } from "./session.js";
import { shellWord } from "./shell.js";

/**
 * A solution (harness) named by id, slug or name. The instance looks one up
 * by id or by its exact slug; a name, or a slug in other letter case, is
 * matched in the tenant's list of solutions.
 */

export interface HarnessSummary {
  id: string;
  slug: string;
  name: string;
  status: string;
  is_default?: boolean;
  managed_by_profile_slug?: string | null;
}

/** Undefined when nothing matched; `candidates` holds the closest solutions then. */
export interface HarnessLookup<T> {
  harness?: T;
  candidates: T[];
}

function notFound(error: unknown): boolean {
  return error instanceof CavelonError && error.status === 404;
}

export async function listHarnesses<T extends HarnessSummary = HarnessSummary>(ctx: Context): Promise<T[]> {
  return callStable<T[]>(ctx, "GET", "/api/v1/harnesses", "listing solutions");
}

export async function lookupHarness<T extends HarnessSummary = HarnessSummary>(ctx: Context, ref: string): Promise<HarnessLookup<T>> {
  if (isUuid(ref)) {
    try {
      return { harness: await callStable<T>(ctx, "GET", "/api/v1/harnesses/{harness_id}", "reading solutions", { params: { harness_id: [ref] } }), candidates: [] };
    } catch (error) {
      if (!notFound(error)) throw error;
      return { candidates: [] };
    }
  }
  try {
    return { harness: await callStable<T>(ctx, "GET", "/api/v1/harnesses/by-slug/{slug}", "finding solutions by slug", { params: { slug: [ref] } }), candidates: [] };
  } catch (error) {
    if (!notFound(error)) throw error;
  }
  const all = await listHarnesses<T>(ctx);
  const hit = exactMatch(all, ref);
  if (hit) return { harness: hit, candidates: [] };
  return { candidates: closest(all, ref) };
}

/** Only positive evidence of an unrestricted credential makes absence in a list conclusive. */
export async function hasFullSolutionVisibility(ctx: Context): Promise<boolean> {
  if ((await ctx.session()).tokenKind === "personal_access_token") return true;
  const principal = await ctx.client().then(principalOf, () => undefined);
  return principal !== undefined && (principal.kind !== "api_key" || principal.api_key?.harness_ids === null);
}

/** Describe a miss in terms of what the credential can see. Nearby matches belong to the same tenant. */
export async function harnessNotFoundError(ctx: Context, ref: string, candidates: HarnessSummary[], source?: string, command?: (slug: string) => string): Promise<CavelonError> {
  const full = await hasFullSolutionVisibility(ctx);
  const near = candidates.map(displayName).join(", ");
  const lines = candidates.map((h) => `  ${command ? command(h.slug) : `--harness ${shellWord(h.slug)}`}`).join("\n");
  return new CavelonError(ExitCode.failure, {
    code: "solution_not_found",
    message: `${full ? "No solution" : "No accessible solution"} "${ref}" in this tenant${source ? ` (from ${source})` : ""}.${near ? ` ${full ? "Closest" : "Visible matches"}: ${near}.` : ""}`,
    hint:
      (candidates.length ? `If you meant one of them:\n${lines}\n` : "") +
      (full
        ? `\`${cavelonCommand("harness", "list")}\` shows this tenant's solutions with name, slug and id; ` +
          `\`${cavelonCommand("harness", "new", fill("slug"), "--name", fill("name"))}\` creates one as a draft.`
        : "Check the tenant, the solution name or ID, and which solutions the API key may use. " +
          `\`${cavelonCommand("harness", "list")}\` shows the solutions visible to this credential.`),
    details: candidates.length ? { candidates: candidates.map((h) => ({ id: h.id, slug: h.slug, name: h.name })) } : undefined,
  });
}

/** The solution's id, from its id, slug or name; a miss names the closest. */
export async function resolveHarnessId(ctx: Context, ref: string): Promise<string> {
  if (isUuid(ref)) return ref;
  const { harness, candidates } = await lookupHarness(ctx, ref);
  if (!harness) throw await harnessNotFoundError(ctx, ref, candidates);
  return harness.id;
}

/** A slug from a solution's name: lower-case letters, digits and single dashes. */
export function slugFromName(name: string): string {
  const plain = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let slug = plain.replace(/[^a-z0-9]+/g, "-");
  while (slug.startsWith("-")) slug = slug.slice(1);
  while (slug.endsWith("-")) slug = slug.slice(0, -1);
  slug = slug.slice(0, 60);
  while (slug.endsWith("-")) slug = slug.slice(0, -1);
  return slug;
}

/** What a solution's slug looks like. */
export const SLUG = /^[a-z0-9][a-z0-9-]*$/;
