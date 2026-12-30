import { isJsonNumber } from "../integer-json.js";
import { capText, RUN_CAP_KEYS } from "../capacity.js";
import { listOption, stringOption, type CommandSpec } from "../command.js";
import { CavelonError, ExitCode } from "../errors.js";
import { table } from "../format.js";
import { branchConcurrency, branchConcurrencyText } from "../branches.js";
import {
  bindsNow,
  bindsWhenText,
  changedBy,
  docsPage,
  EXPIRED_SOLUTION_LICENCE,
  formatQuota,
  formatQuotaValue,
  formatValue,
  isOperatorChange,
  NO_LIMIT,
  quotaContractText,
  quotaLimitText,
  quotaSummary,
  parseLimits,
  readQuotas,
  solutionLicenceExpired,
  type Limit,
  type Quota,
  type QuotaValue,
} from "../limits.js";
import { cavelonCommand, fill } from "../printed.js";
import { databaseLimitsText, readDatabaseLimits } from "../database-limits.js";

/**
 * `cavelon limits`: what this instance lets the tenant's solution do, from
 * `/api/v1/meta/capabilities` (`limits`), grouped by where each value comes
 * from, with who changes it and how, the tenant's quotas with their use (the
 * Processing Step cap among them), and whether a
 * run's branches run concurrently.
 */

const SOURCE_ORDER = ["tenant", "platform", "licence"];

const SOURCE_TITLE: Record<string, string> = {
  tenant: "Set by this tenant (its own settings)",
  platform: "Set by the instance (its operator's settings)",
  licence: "Set by the instance's licence",
};

function groupBySource(values: Limit[]): Array<{ source: string; limits: Limit[] }> {
  const sources = [...new Set(values.map((v) => v.source))].sort((a, b) => {
    const rank = (s: string) => (SOURCE_ORDER.includes(s) ? SOURCE_ORDER.indexOf(s) : SOURCE_ORDER.length);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return sources.map((source) => ({ source, limits: values.filter((v) => v.source === source) }));
}

/** Masterloop publishes numeric caps and defaults separately from the changeable settings. */
function masterloopLimits(raw: unknown, keys: string[], source?: string) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = (obj: object) => Object.entries(obj).filter(([key, value]) =>
    Number.isFinite(value) && (!keys.length || keys.includes(key) || keys.includes(`masterloop_${key}`)));
  const caps = entries(raw).filter(([key]) => key.startsWith("max_"));
  const defaults = "default_limits" in raw && raw.default_limits;
  const settings = defaults && typeof defaults === "object" && !Array.isArray(defaults) ? entries(defaults) : [];
  if (!caps.length && !settings.length) return null;
  if (source && source !== "platform") return null;
  return { ...Object.fromEntries(caps), ...(settings.length && { default_limits: Object.fromEntries(settings) }) };
}

/** A published quota's state in words: "cap reached", "close to the cap". */
function quotaValueClose(quota: QuotaValue): string {
  if (quota.state === "reached") return "cap reached";
  return quota.near ? "close to the cap" : "";
}

/** " in 2026-10": the billing month the use counts. */
function periodText(quota: QuotaValue): string {
  return quota.period ? ` in ${quota.period.key}` : "";
}

/**
 * A quota's use in words; one the instance shapes differently shows its
 * numbers, and its limits (`limit_per_kb`) with no limit and none allowed in words.
 */
function quotaUse(quota: Quota): string {
  if (quota.current !== null || quota.limit !== null || quota.applied_limit !== undefined) return formatQuota(quota);
  const isLimit = (k: string) => k.startsWith("limit");
  const shown = Object.entries(quota.details).filter(([k, v]) => isJsonNumber(v) || (v === null && isLimit(k)));
  const text = (k: string, v: unknown) => {
    if (!isLimit(k) || (isJsonNumber(v) && !(v === 0 && quota.none_allowed_at_zero))) return String(v);
    return quotaLimitText(v, quota.none_allowed_at_zero);
  };
  return shown.length ? shown.map(([k, v]) => `${k} ${text(k, v)}`).join(", ") : "-";
}

export const limits: CommandSpec = {
  name: "limits",
  summary: "Show the instance's limits for this tenant, who can change each, and the tenant's quotas with their use.",
  description:
    "Read them before planning a solution: upload sizes and file types, run and tool limits, timeouts, rate limits, licence caps.\n" +
    "Grouped by source (tenant, platform, licence); each names who changes it (a tenant admin or the operator) and the setting.\n" +
    "A run cap also names its origin when the instance says: a platform setting (the Admin), the environment or the default.\n" +
    "A limit that binds only while another is on says so (the archive caps apply while archive uploads are on).\n" +
    "Branch concurrency: the width per node, the ceiling per process, and whether branches run concurrently (and which switch is off).\n" +
    "The tenant quotas include the monthly Processing Step cap with this billing month's use, where the instance publishes it.\n" +
    "Database connection/query limits include current counts from the connector where published, including counts above a lowered cap.\n" +
    "Masterloop instance caps and defaults appear separately. Use schema Limits for package bounds.\n" +
    "The instance may still enforce limits it does not publish here.",
  readOnly: true,
  idempotent: true,
  mcpTool: "limits",
  options: {
    key: { type: "string", multiple: true, value: "<key>", description: "Only these limits (e.g. kb_upload_max_file_size_mb)." },
    source: { type: "string", value: "<source>", description: "Only limits from this source: tenant, platform or licence." },
  },
  examples: ["cavelon limits", "cavelon limits --key kb_upload_max_file_size_mb --json", "cavelon limits --source tenant"],
  async run(ctx, input) {
    const contracts = await ctx.contracts();
    const capsView = await contracts.liveCapabilities();
    const published = parseLimits(capsView);
    if (contracts.needsTenant) {
      throw new CavelonError(ExitCode.usage, {
        code: "tenant_required",
        message: "Limits belong to a tenant, and none is chosen.",
        hint: `Choose one with \`${cavelonCommand("use")}\` (it lists your tenants) or pass --tenant <name or slug>.`,
      });
    }
    if (!published.published) ctx.warn("The general limits section is unavailable. The instance may still enforce limits.");
    const keys = listOption(input, "key").flatMap((k) => k.split(",")).map((k) => k.trim()).filter(Boolean);
    const source = stringOption(input, "source");
    const values = published.values.filter((v) => (!keys.length || keys.includes(v.key)) && (!source || v.source === source));
    const masterloop = masterloopLimits(capsView?.masterloop, keys, source);
    const unknown = keys.filter((k) => !published.byKey.has(k) && !masterloopLimits(capsView?.masterloop, [k]));
    for (const key of unknown) ctx.warn(`Limit ${key} is not published here. Check the instance documentation or ask the operator.`);
    const groups = groupBySource(values);
    const databaseLimits = await readDatabaseLimits(ctx, values.map(value => value.key));

    // The quotas are tenant objects with a use; filtering by limit key or source leaves them out.
    const quotas = keys.length || source ? undefined : await readQuotas(ctx, published);
    const quotaValues = keys.length || source ? [] : (published.tenantQuotas?.values ?? []);
    const near = [
      ...(quotas?.items.filter((q) => q.near) ?? []).map((q) => ({ ...quotaSummary(q), text: `${q.key} ${formatQuota(q)}` })),
      ...quotaValues
        .filter((q) => q.near)
        .map((q) => ({ key: q.key, current: q.used, limit: q.value, ratio: q.ratio, text: `${q.key} ${formatQuotaValue(q)}${q.period ? `, resets ${q.period.resets_at}` : ""}` })),
    ];
    const branches = branchConcurrency(published, values);

    let text = groups
      .map(({ source: s, limits: list }) => {
        const rows = list.map((l) => ({
          key: l.key,
          value: formatValue(l),
          changed_by: changedBy(l),
          origin: l.origin ?? "",
          setting: l.setting,
          docs: l.docs,
        }));
        // The origin column only where the instance publishes one.
        const columns = list.some((l) => l.origin) ? ["key", "value", "changed_by", "origin", "setting", "docs"] : ["key", "value", "changed_by", "setting", "docs"];
        return `${SOURCE_TITLE[s] ?? `Source: ${s}`}:\n${table(rows, columns, 80)}`;
      })
      .join("\n\n");
    const caps = values.filter((v) => v.origin || (v.source === "tenant" && RUN_CAP_KEYS.includes(v.key)));
    if (caps.length) text += `\n\nWhere the run caps are set:\n${caps.map((l) => `  ${capText(l)}`).join("\n")}`;
    // A limit that binds only while an on/off limit is on: the archive caps.
    const conditional = values.filter((v) => v.binds_when);
    if (conditional.length) {
      const lines = conditional.map((l) => `  ${l.key} ${bindsWhenText(l)}${bindsNow(l, published) ? "" : `; ${l.binds_when} is off, so it does not bind now`}`);
      text += `\n\nOnly while another limit is on:\n${lines.join("\n")}`;
    }
    if (branches) text += `\n\nBranch concurrency (fan-outs and Map loops):\n${branchConcurrencyText(branches)}`;
    if (masterloop) {
      const { default_limits, ...ceilings } = masterloop;
      const rows = (items: Record<string, number>) => Object.entries(items).map(([key, value]) => `  ${key}  ${value}`).join("\n");
      text = [
        text,
        Object.keys(ceilings).length && "Masterloop instance caps:\n" + rows(ceilings),
        default_limits && "Masterloop defaults:\n" + rows(default_limits),
        `For package schema bounds, see ${cavelonCommand("schema", "Limits")}.`,
      ].filter(Boolean).join("\n\n");
    }
    if (!text) text = "No matching limit is published here. The instance may still enforce limits.";
    if (values.some(solutionLicenceExpired)) text += `\n\n${EXPIRED_SOLUTION_LICENCE.message} ${EXPIRED_SOLUTION_LICENCE.hint}`;
    if (databaseLimits.length) text += `\n\n${databaseLimitsText(databaseLimits)}`;
    if (quotas || quotaValues.length) {
      const rows = [
        ...(quotas?.items ?? []).map((q) => ({ quota: q.key, use: quotaUse(q), state: typeof q.details.state === "string" ? q.details.state : "", close: q.near ? "close to the quota" : "" })),
        // The quotas published with their use, this billing month.
        ...quotaValues.map((q) => ({ quota: q.key, use: `${formatQuotaValue(q)}${periodText(q)}`, state: q.state, close: quotaValueClose(q) })),
      ];
      text += `\n\nTenant quotas (${quotas?.path ?? published.tenantQuotas!.path}):\n`;
      if (quotas?.unavailable) text += `  not readable: ${quotas.unavailable}${rows.length ? "\n" : ""}`;
      if (rows.length || !quotas?.unavailable) text += table(rows, ["quota", "use", "state", "close"]) || "  none";
      const contracts = quotas?.items.flatMap((q) => {
        const contract = quotaContractText(q);
        return contract ? [`  ${q.key}: ${contract}`] : [];
      }) ?? [];
      if (contracts.length) text += `\n\nLimits already applied from later contracts:\n${contracts.join("\n")}`;
    }
    if (near.length) text += `\n\nClose to a quota: ${near.map((q) => q.text).join("; ")}`;
    const quotaChanges = keys.length || source ? [] : (published.tenantQuotas?.changes ?? []);
    const tenantChangeable = [...values.filter((v) => v.change && !isOperatorChange(v.change)).map((v) => v.key), ...quotaChanges.filter((c) => !isOperatorChange(c)).map((c) => c.key)];
    const operatorChangeable = [
      ...values.filter((v) => [v.change, v.tenant_change].some((c) => c && isOperatorChange(c))).map((v) => v.key),
      // The capacity limits an operator sets per tenant (null lifts one).
      ...quotaChanges.filter((c) => isOperatorChange(c)).map((c) => c.key),
    ];
    if (tenantChangeable.length) {
      const owner = quotaValues.filter((q) => q.changeable_by === "tenant_owner" && tenantChangeable.includes(q.key)).map((q) => q.key);
      text += `\n\nA tenant admin changes ${tenantChangeable.length === 1 ? "it" : "these"} with: ${cavelonCommand("limits", "set", fill("key"), fill("value"))} (shows the change; --confirm sends it)`;
      if (owner.length) text += `; ${owner.join(", ")} only a Tenant Owner (settings.manage)`;
    }
    if (operatorChangeable.length) {
      text += `\n\nAn operator changes ${operatorChangeable.join(", ")} with the same command and a personal access token in Platform mode of the role the change names; --tenant <id|slug> selects one tenant's override or flag.`;
      const liftable = quotaChanges.filter((c) => c.null_means === NO_LIMIT).map((c) => c.key);
      if (liftable.length) text += ` For ${liftable.join(", ")}, none lifts the limit (no limit) and 0 allows none.`;
    }
    const pages = [...new Set(values.map((v) => docsPage(v.docs)).filter(Boolean))];
    if (pages.length) text += `\n\nHow to change one: ${cavelonCommand("docs", "get", fill("page"))} (${pages.join(", ")})`;

    return {
      data: {
        published: published.published,
        masterloop,
        groups: groups.map(({ source: s, limits: list }) => ({
          source: s,
          limits: list.map((l) => (l.binds_when ? { ...l, binds_now: bindsNow(l, published) } : l)),
        })),
        tenant_quotas: quotas
          ? { path: quotas.path, docs: quotas.docs, items: quotas.items, ...(quotas.unavailable ? { unavailable: quotas.unavailable } : {}) }
          : null,
        quota_values: quotaValues.map(({ near: isNear, ratio, ...q }) => ({ ...q, ratio, near: isNear })),
        near: near.map(({ text: _text, ...q }) => q),
        branch_concurrency: branches ?? null,
        ...(databaseLimits.length ? { database_limits: databaseLimits } : {}),
      },
      text,
    };
  },
};
