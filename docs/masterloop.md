# Build a portable Masterloop

Use `harness_call` for one synchronous call that returns to the current
workflow. Use `masterloop` when a controller must retain progress between
iterations, release the worker while waiting and enforce a total budget.
The [countdown example](../examples/masterloop/) needs no model or Sandbox.

| Work in each iteration | Sandbox | Completion policy | Evidence |
|---|---|---|---|
| Deterministic calculations and routing | None (`sandbox_binding: null`) | `structured_contract` | Checks on the accepted continuation |
| An agent works in an isolated workspace | `isolated_container` | `runner_validation` | The runner verifies the named validation profile and issues a receipt |
| An agent works on a customer machine | `customer_vm` | `agent_reported` | The agent reports completion. Review the files independently |

The parent needs one connected Trigger Start graph without cycles, chat
entry, nested calls or loops, map/join or parallel fanout. Keep the iteration
in a separate solution in the same tenant. Without a Sandbox, use an
agent-free graph with a single root, deterministic JSON mappings and
log-only outputs. Give it no Trigger Start or Chat Start. For a Sandbox,
also bind the workspace, review its access and use a separate test workspace.

## Connect the parent to the iteration

All three entries below belong to the **parent**. Only the environment
file changes when the target UUID changes.

1. In [`package/registry_entities.yaml`](../examples/masterloop/parent/package/registry_entities.yaml)
   use a placeholder in the Masterloop node's `config`. This excerpt omits
   the goal, initial input, checks and limits shown in the example.

   ```yaml
   node_type: masterloop
   config:
     iteration_harness_id: "{{runtime:harness-1}}"
     sandbox_binding: null
   ```

2. Declare the same key in
   [`package/runtime_requirements.yaml`](../examples/masterloop/parent/package/runtime_requirements.yaml).
   This file holds the contents of `runtime_requirements`.

   ```yaml
   items:
     - key: harness-1
       kind: harness
       label: Countdown step
   ```

3. In [`env/test.yaml`](../examples/masterloop/parent/env/test.yaml)
   replace the sample UUID with the **iteration** ID from
   `cavelon harness list --json` in the target tenant. The `harness`
   field selects the parent for import.

   ```yaml
   harness: countdown
   runtime_bindings:
     harness-1: 00000000-0000-4000-8000-000000000001
   ```

`cavelon validate --strict` checks the declared key locally where the
schema supports it. Portable packages must use the exact declared harness
token. For a fixed Sandbox, use a declared token such as
`"{{runtime:sandbox-1}}"` in `sandbox_binding.sandbox_id`. In runtime mode
use distinct declared Sandbox tokens in `allowed_sandbox_ids`. Inherit mode
also needs a Sandbox declaration. Set `sandbox_binding: null` for no Sandbox.
A local snapshot without portable requirements can contain raw UUIDs.
The kit reports a notice for a local iteration UUID.
Exit 0 from `validate` does not establish that the instance will accept
the import. For a Masterloop, supply the portable requirements even for
a full configuration.

The `apply --env test` preview checks permissions and compatibility. Before
confirming, verify the tenant, parent and resolved iteration UUID for each
loop against the intended solutions. Stop if the ID is missing or differs.
A binding grants no permissions.

Apply the iteration first, then the parent. A draft parent can bind a draft
iteration. Run the parent's trigger suite before activating the iteration,
then the parent. Follow the [test-instance walkthrough](../examples/masterloop/#acceptance-on-a-test-instance)
for the commands, checks and expected results.

## Check the instance's rules

Use `cavelon docs search masterloop` and open the **masterloop** section
with `cavelon docs get reference/nodes-and-edges --max-chars 120000`.
Follow any continuation command. Check `cavelon schema NodeConfig_masterloop`,
`cavelon schema runtime_requirements.items` and `cavelon limits` for the
target's fields and ceilings. The runtime schema can describe the resolved
iteration ID as a UUID even when the portable package needs a placeholder.
