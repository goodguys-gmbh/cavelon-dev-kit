import type { Context } from "./command.js";
import { hasFullSolutionVisibility, listHarnesses, type HarnessSummary } from "./harness-ref.js";
import { callStable } from "./invoke.js";
import { cavelonCommand } from "./printed.js";

/**
 * The tenant's default route: the solution that answers where a conversation
 * names none (the tenant's chat, its widget). A fresh tenant has an empty
 * `default` solution there, so a new solution answers nobody until it becomes
 * the default. The instance marks it with `is_default` in the solution list;
 * an older instance marks nothing, and then the kit says it does not know.
 */

export interface DefaultRoute {
  /** Whether the instance identifies the current owner or reports that there is none. */
  known: boolean;
  current?: HarnessSummary;
}

async function listedDefault(ctx: Context, all: HarnessSummary[]): Promise<DefaultRoute> {
  if (!Array.isArray(all) || !all.every(h => h && typeof h.id === "string" && typeof h.slug === "string" && typeof h.name === "string"
    && (h.is_default == null || typeof h.is_default === "boolean"))) {
    throw new Error("The instance returned an invalid solution list.");
  }
  const current = all.find(h => h.is_default === true);
  // Without an owner, only a fully marked list with known coverage establishes absence.
  return { known: Boolean(current) || (all.length > 0 && all.every(h => h.is_default === false) && await hasFullSolutionVisibility(ctx)), current };
}

export async function readDefaultRoute(ctx: Context): Promise<DefaultRoute> {
  return listedDefault(ctx, await listHarnesses(ctx));
}

/** The item can establish its own ownership even when the collection cannot name the tenant's default. */
export async function defaultRouteFor(ctx: Context, target: HarnessSummary): Promise<DefaultRoute & { isDefault: boolean | null }> {
  let ownership = target.is_default;
  let known = false;
  try {
    const all = await listHarnesses(ctx);
    const route = await listedDefault(ctx, all);
    if (route.current) return { ...route, isDefault: route.current.id === target.id };
    ownership = all.find(h => h.id === target.id)?.is_default ?? ownership;
    known = route.known;
  } catch (error) {
    // A follow-up read cannot invalidate ownership already reported by a successful activation.
    ctx.warn(`Could not read the tenant's default route: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (ownership === true) return { known: true, current: target, isDefault: true };
  return { known: known && ownership === false, isDefault: ownership === false ? false : null };
}

export const named = (h: Pick<HarnessSummary, "name" | "slug">) => (h.name && h.name !== h.slug ? `${h.name} (${h.slug})` : h.slug);

/** The command that previews making a solution the default route, and the one that confirms it. */
export function defaultCommands(slug: string): { preview: string; confirm: string } {
  return { preview: cavelonCommand("harness", "default", slug), confirm: cavelonCommand("harness", "default", slug, "--confirm") };
}

/** What a change of the default route does, for a preview a person reads. */
export function defaultChangeLine(target: Pick<HarnessSummary, "name" | "slug">, route: DefaultRoute): string {
  const now = route.current ? named(route.current) : route.known ? "no solution" : "unknown (this instance does not say)";
  return `default → ${now} now; would become ${named(target)}. This changes live traffic: the tenant's chat and widget answer with it where a conversation names no solution.`;
}

export const DEFAULT_ROUTE = "/api/v1/harnesses/{harness_id}/default";

export async function setDefaultRoute<T>(ctx: Context, harnessId: string): Promise<T> {
  return callStable<T>(ctx, "POST", DEFAULT_ROUTE, "setting the default route", {
    params: { harness_id: [harnessId] },
  });
}
