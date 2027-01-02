import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { parse } from "yaml";

const { requireCI } = await import(new URL("../../.github/scripts/require-ci.mjs", import.meta.url).href);
const sha = "a".repeat(40);
const run = {
  id: 123, run_attempt: 1, path: ".github/workflows/ci.yml", head_sha: sha, head_branch: "main",
  event: "push", status: "completed", conclusion: "success", html_url: "https://example.org/run",
};
const green = { status: "completed", name: "cli", conclusion: "success" };
const pending = { workflow_runs: [{ ...run, status: "in_progress", conclusion: null }] };

function responses(...pages: unknown[]) {
  return vi.fn((path: string) => {
    if (!pages.length) throw new Error(`Unexpected request for ${path}`);
    return pages.shift();
  });
}

it("requires the exact main push run and every page of its latest jobs", async () => {
  const api = responses({ status: "ahead" }, { workflow_runs: [run] },
    { jobs: [green], total_count: 2 }, { jobs: [{ ...green, name: "install" }], total_count: 2 });
  await requireCI(sha, api);
  expect(api.mock.calls.flat()).toEqual([
    `compare/${sha}...refs/heads/main?per_page=1`,
    `actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}`,
    "actions/runs/123/jobs?filter=latest&per_page=100&page=1",
    "actions/runs/123/jobs?filter=latest&per_page=100&page=2",
  ]);
});

it.each(["behind", "diverged"])("rejects a tag outside main (%s) before checking CI", async status => {
  await expect(requireCI(sha, responses({ status }))).rejects.toThrow("not on main");
});

it.each([
  [], [{ ...run, event: "workflow_dispatch" }], [{ ...run, event: "pull_request" }],
  [{ ...run, head_branch: "topic" }], [{ ...run, head_sha: "b".repeat(40) }], [{ ...run, path: ".github/workflows/other.yml" }],
].map(workflow_runs => ({ workflow_runs })))("rejects missing or unrelated runs %#", async runs => {
  await expect(requireCI(sha, responses({ status: "identical" }, runs))).rejects.toThrow("No main push CI");
});

it.each(["failure", "cancelled", "skipped"])("stops immediately on %s even with an older green run", async conclusion => {
  const api = responses({ status: "identical" }, { workflow_runs: [{ ...run, id: 124, conclusion }, run] });
  await expect(requireCI(sha, api)).rejects.toThrow("re-run the main push CI");
});

it.each(["skipped", "cancelled", "failure", "neutral"])("rejects a successful run with a %s job", async conclusion => {
  const api = responses({ status: "ahead" }, { workflow_runs: [run] },
    { jobs: [green, { ...green, name: "install", conclusion }], total_count: 2 });
  await expect(requireCI(sha, api)).rejects.toThrow(`install: ${conclusion}`);
});

it("does not accept an empty job list", async () => {
  const api = responses({ status: "ahead" }, { workflow_runs: [run] }, { jobs: [], total_count: 0 });
  await expect(requireCI(sha, api)).rejects.toThrow("Incomplete CI jobs");
});

it("waits for the re-run and ignores superseded failures", async () => {
  const wait = vi.fn();
  const api = responses({ status: "identical" }, pending, { workflow_runs: [{ ...run, run_attempt: 2 }] },
    { jobs: [{ ...green, run_attempt: 2 }], total_count: 1 });
  await requireCI(sha, api, wait);
  expect(wait).toHaveBeenCalledExactlyOnceWith(30_000);
  expect(api.mock.lastCall?.[0]).toContain("filter=latest");
});

it("bounds the wait for pending CI", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    const api = responses({ status: "identical" }, pending, pending);
    await expect(requireCI(sha, api, () => now.mockReturnValue(40 * 60_000))).rejects.toThrow("Re-run Release once CI passes");
  } finally { now.mockRestore(); }
});

const ci = parse(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8"));
const release = parse(readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8"));

it("includes every CI job in the stable main check, except on manual WinGet runs", () => {
  const { summary, ...jobs } = ci.jobs;
  expect(summary.name).toBe("CI passed");
  expect(summary.needs.toSorted()).toEqual(Object.keys(jobs).sort());
  expect(summary.if).toBe("always() && github.event_name != 'workflow_dispatch'");
});

it.each(["success", "failure", "cancelled", "skipped"])("summarises a dependency with result %s", result => {
  const NEEDS = JSON.stringify({ cli: { result: "success" }, install: { result } });
  const check = spawnSync("bash", ["-e", "-c", ci.jobs.summary.steps[0].run], { env: { ...process.env, NEEDS }, encoding: "utf8" });
  expect(check.status, check.stderr).toBe(result === "success" ? 0 : 1);
});

it("gates every release path on one read-only CI check", () => {
  const gate = release.jobs["require-ci"];
  expect(gate.permissions).toEqual({ contents: "read", actions: "read" });
  expect(gate.environment).toBeUndefined();
  expect(gate.steps.at(-1).run).toBe("node .github/scripts/require-ci.mjs");
  for (const [name, job] of Object.entries<any>(release.jobs)) {
    if (name === "require-ci") continue;
    expect(job.needs, name).toBeDefined();
    expect(job.if, name).toBeUndefined();
  }
  expect(release.jobs.verify.needs).toBe("require-ci");
});
