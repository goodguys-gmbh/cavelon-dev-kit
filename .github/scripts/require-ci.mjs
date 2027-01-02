import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

async function get(path) {
  const { GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  const response = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`, {
    headers: GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for ${path}. Check access and retry Release.`);
  return response.json();
}

const retry = "For a transient failure, re-run the main push CI, then re-run Release after CI passes. Otherwise fix it on main and tag a new version.";

// A successful run can include skipped jobs. The latest filter excludes
// superseded failures when a maintainer re-runs CI.
async function checkJobs(run, api) {
  let seen = 0;
  for (let page = 1; ; page++) {
    const { jobs, total_count } = await api(`actions/runs/${run.id}/jobs?filter=latest&per_page=100&page=${page}`);
    const failed = jobs.find(job => job.status !== "completed" || job.conclusion !== "success");
    if (failed) throw new Error(`${failed.name}: ${failed.conclusion ?? failed.status} (${run.html_url}). ${retry}`);
    seen += jobs.length;
    if (!jobs.length || !Number.isSafeInteger(total_count) || seen > total_count) {
      throw new Error(`Incomplete CI jobs for ${run.html_url}. Check the run before retrying Release.`);
    }
    if (seen === total_count) return seen;
  }
}

export async function requireCI(sha, api = get, wait = sleep) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Expected the full commit SHA of the release tag.");
  const { status } = await api(`compare/${sha}...refs/heads/main?per_page=1`);
  if (status !== "ahead" && status !== "identical") {
    throw new Error(`${sha} is not on main. Tag a commit on main with successful CI.`);
  }

  const deadline = Date.now() + 40 * 60_000;
  for (;;) {
    const { workflow_runs } = await api(`actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}`);
    const run = workflow_runs.find(r => r.head_sha === sha && r.head_branch === "main"
      && r.event === "push" && r.path === ".github/workflows/ci.yml");
    if (!run) throw new Error(`No main push CI for ${sha}. Check the push in Actions or tag a commit with successful main CI. Manual runs do not count.`);
    if (run.status === "completed") {
      if (run.conclusion !== "success") throw new Error(`CI for ${sha}: ${run.conclusion} (${run.html_url}). ${retry}`);
      const count = await checkJobs(run, api);
      console.log(`CI passed for ${sha}: all ${count} jobs succeeded.`);
      return;
    }
    if (Date.now() >= deadline) throw new Error(`CI still pending after 40 minutes (${run.html_url}). Re-run Release once CI passes.`);
    console.log(`Waiting for main push CI for ${sha}.`);
    await wait(30_000);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await requireCI(process.env.GITHUB_SHA);
  } catch (error) {
    // Keep job names and other API text inside a single Actions annotation.
    const message = error.message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
    console.error(`::error::${message}`);
    process.exitCode = 1;
  }
}
