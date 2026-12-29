# Kit contributor live checks

Use the **Dev-Kit Tests** tenant (`devkit`) on the shared **Test** installation.
This tenant lets the kit exercise deployed contracts and real workers against a
kit-owned synthetic fixture. Other teams share the installation. Production,
SOFTCOM and every other tenant are out of scope, even if a workstation has a
working login there. Ordinary CI uses the fake server.

## Target and fixture record

Ask the kit maintainer for the current internal target record. Its owner
confirms the HTTPS origin and immutable tenant UUID with the instance owner.
Hub supplies the deployed release and commit. On 2026-12-01 Test served
2026.11.21. Keep the concrete origin, tenant UUID and fixture inventory
private. The maintainer puts a UTF-8 JSON copy named `.live-check.json` in
the root of the reviewed kit checkout. Git ignores it. The shape below uses
placeholders. Store only non-secret routing and fixture information here.

```json
{
  "origin": "<exact HTTPS Test origin, without a trailing slash>",
  "tenantId": "<immutable tenant UUID>",
  "release": "<deployed YYYY.MM.DD release from Hub>",
  "harnessId": "<kit fixture harness UUID>",
  "suites": {
    "matching-off": { "id": "<matching suite UUID>", "experience": "off" },
    "matching-waiting": { "id": "<same matching suite UUID>", "experience": "waiting" },
    "mismatching-on": { "id": "<scope-mismatch suite UUID>", "experience": "on" }
  }
}
```

The runner pins the SHA-256 digest of the JSON pair `[origin,tenantId]`
before opening any connection. A target change requires maintainer review.
The fixture owner approves each suite ID, mode, expected case and insight counts,
fixture revision, model budget and retention window. Leave the allowlist empty
until they supply these. Serialize live checks on the fixture.

For #376 the fixture owner sets up a stable learning-agent slug, an approved
model, real workers, Experience enabled and a trigger that reaches an Approval.
The two synthetic suites share that harness and use matching and mismatching
scope values. A person makes the corrections, releases one insight and leaves
one waiting. Keep the insight pool fixed between runs. Keep the secret-free
solution directory separate from unrelated checkouts.

## Person-owned login and renewal

The maintainer owns the stored tenant API key `devkit-cli`, scoped to
`admin` with All workflows. In their own terminal they pipe the key directly
from their password manager into the command below, replacing the origin
placeholder with the exact value from the record.

```sh
cavelon login --token-stdin --instance '<Test origin>' --tenant devkit
cavelon whoami --instance '<Test origin>' --tenant '<tenant UUID>' --json
```

An agent never handles the key. It uses the maintainer's saved login through
the CLI. Verify the origin, UUID, tenant mode, API key kind, display name,
scope and expiry in the session that will run the check. Keep the raw identity
output private. The key can list and start suites, wait for operations and read
test-run traces. A person with the appropriate authority handles package
imports, insight release, tenant creation and credential issuance. Stop on
any mismatch or refusal. Never switch to a different saved login to make a
check pass.

The current key expires **2027-03-01**. The maintainer arranges rotation with
the instance owner by **2027-02-15**. The owner issues the replacement with
the agreed scope, name and explicit expiry. The maintainer logs in again,
checks the new expiry on Test and has the old key retired.

## Run one approved suite

Build the exact reviewed checkout (`npm ci --ignore-scripts && npm run build`
in `cli/`). From the fixture working directory, invoke the script by its path
in that checkout. It runs that checkout's built CLI. Record its version and
commit, and distinguish a candidate build from a separately exercised
released executable or plugin.

```sh
node /path/to/cavelon-dev-kit/cli/scripts/live-check.mjs matching-off
```

Supply one allowlisted alias per invocation. The runner checks
`CAVELON_URL`, `CAVELON_TENANT`, the nearest `cavelon.yaml` and every
`env/*.yaml` in the solution root (or working directory without a manifest).
If present, routing fields must use the exact origin and UUIDs in the record.
Run from the intended fixture and resolve conflicts with its owner.

The runner opens one CLI session with explicit instance and tenant and a fresh
temporary cache. Its first command is `whoami` in JSON mode. It preserves an
explicit file-only credential store. After verifying identity, live release,
readiness and the operations API, it checks the suite UUID, harness and archive
state in one listing. Before the start it confirms the held key's identity and
tenant with the instance. The same client submits the checked UUID directly
and waits up to five minutes. Each invocation allows **one start** and zero
automatic restarts.

The script prints a JSON receipt and exits nonzero for an unverified suite
result. Compare `requested_experience` with the waited CLI's `measurement`
flag and the run's `observed_experience` stamp. A missing observation appears
as `null`. These fields support the separate #376 acceptance decision. A timeout can leave a run in progress. Inspect that run's
history with the owner before spending another start.

## KB order writes on Test

Run these manual checks after Hub confirms the candidate on Test. The
Experience suite runner above does not cover these writes. Use the verified
Dev-Kit Tests target, explicit instance and tenant, a fresh cache, and an
owner-approved disposable profile, collection and draft answering solution.
Agree the model budget, retention and restoration plan first. Keep other
fixtures idle. Record the kit commit and served contracts with each result.

- [ ] Verify the level-12 ceiling in capabilities, the package schema and
  the export query on the 0.5.0 target. The manifest states the level the
  exported content needs. Pull a baseline. Check for `reading.search_pointers`
  and the binding, agent and skill assignment schemas for
  `config_overrides.max_pointer_results`. Validate 0 and 50 and check that
  -1 and 51 fail locally where these bounds are published.
- [ ] Run `kb-order guide-preview` on a representative profile. Compare the
  standard guide with a draft `research_guide` addition. Check that the
  preview leaves the draft unchanged. Validate and preview the level-11
  package with the guide and `description_addition`. Test
  `description_replacement` separately. Review scope and warnings, get
  approval for each exact write, apply to the fixture and pull again.
  Verify the saved guide and tool wording in a draft chat. Compare a
  separate level-10 export and its `manifest.left_out` with the baseline.
- [ ] On a profile with reading enabled, preview and confirm the local
  `reading.search_pointers` switch. Check the index impact, verify that
  saving starts no work and confirm the switch stays out of exports.
  Preview and separately approve re-preparation of the pinned collection.
  Follow the accepted ID in CLI and MCP. If metadata crosses the admission
  limit, check for continued progress under that ID. Record actual stops
  and reasons. Avoid restarting a running job.
- [ ] Compare passage-only search with a separately approved positive
  pointer cap on `search_documents`. Check the stored index counts, trace
  `search_pointers` where present and a subsequent `read_document` on the
  original. Verify the citation against that original.
- [ ] Restore the baseline package and local profile with reviewed previews
  and approvals. Check the pin and restore the collection index if needed.
  Record results, skipped or blocked checks and cleanup with the owner.

## Release evidence and rollout

When a check needs a build ahead of Test, give the Hub owner the required
merge SHA and published contract. Ask them to schedule the deploy and return
the deployed release, serving SHA and rollout receipt. The Hub owner deploys.
Kit agents never deploy to Test. Confirm the served contract after rollout.
Record a missing rollout, seed, authorization or capacity as blocked.

For [#376](https://github.com/goodguys-gmbh/cavelon-dev-kit/issues/376),
check that the served run contract offers `on`, `off` and `waiting` and
the served package schema closes `experience_config` to unknown fields.
Use the matching suite once each with Experience off and waiting. Verify
the measurement flag, case verdicts, held and handed counts, and compare
each waited result with the trace for its existing run ID. Use the mismatching
suite with Experience on, nonzero held insights and completed stages. Expect
zero handed insights and “No insight reached this run.” Preserve these
observations separately from the runner's suite verdict. Read a trace only
on the verified target with `cavelon trace '<run UUID>' --kind test --instance
'<Test origin>' --tenant '<tenant UUID>' --json`.

In a disposable copy of the clean fixture, validate the control and the
`enabeld` typo using the same explicit target, a fresh cache and
`validate --verbose --json`. Record the schema provenance and the invalid
field (exit 3). Restore the field, check the wrong-root case separately,
then validate the clean copy. Never apply the invalid fixture.

Paste the runner receipt into the issue with the following fields completed.
Use the approved target label and internal record reference for public issues.
Keep headers, raw traces, full identity output and private inventory out of
public evidence.

```text
UTC / operator:
Target / private record reference:
Kit version / candidate SHA / plugin version if exercised:
Test release / serving SHA / Hub receipt:
Fixture revision / suite alias / Experience mode:
Run ID / operation ID / exit codes:
Expected case verdicts, counts, diagnostic and schema finding:
Actual verdicts, counts, diagnostic and schema source/hash:
Disposition (passed, failed or blocked) / outstanding evidence:
Cleanup (restored fixture, disposable copy removed, retained run IDs):
```
