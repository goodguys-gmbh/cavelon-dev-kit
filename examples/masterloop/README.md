# Countdown with a Masterloop

This example uses two draft solutions and a trigger test. It needs no agent,
model or Sandbox. The [Masterloop guide](../../docs/masterloop.md) explains
how to choose a completion policy and bind the solutions in each environment.

1. The [parent](parent/package/registry_entities.yaml) starts at a webhook
   trigger and gives the loop `steps_left: 2`.
2. The [iteration](iteration/package/registry_entities.yaml) subtracts one
   from `$.trigger_payload.task_input.steps_left`. Its router selects the
   finish branch at zero. Otherwise the default branch returns `continue`.
   Both log-only outputs produce a complete `loop.continuation.v1` object.
   The controller passes `next_input` to the next iteration as `task_input`.
3. At `done` the parent checks `$.next_input.steps_left` equals zero on the
   continuation. The [test](parent/tests/countdown.yaml) checks the delivered
   result, including `$.ok` and `$.continuation.next_input.steps_left`.
   It requires exactly two iterations and zero model requests and tokens.

The budget allows two iterations, 60 seconds each, and 300 seconds overall.
A third iteration is forbidden. The two outputs use different progress keys.
The command timeout is required even though neither solution runs commands.

## Acceptance on a test instance

The example has passed local schema and wiring checks. **A live run is still
pending.** A simulated response cannot show whether the target accepts the
iteration, workers process both continuations or the result reaches the parent.

1. Copy this directory. In **both** `cavelon.yaml` files replace the sample
   instance and tenant with your test target. Have a person log in. Check
   `cavelon whoami` and `cavelon status` in both folders. The instance needs
   Masterloop enabled, a scheduler and workers for the `masterloop` and
   `agents` queues. The test starter needs `triggers.manage` and access to
   both solutions. The webhook stays inactive. A trigger case runs as the
   test starter and needs no external webhook request.
2. Check `cavelon harness list --json`. Use a fresh test tenant or unused
   slugs. In `iteration/` run `cavelon harness new countdown-step` and in
   `parent/` run `cavelon harness new countdown`. Keep both drafts.
3. From `iteration/` run `cavelon validate --strict`, then
   `cavelon apply --env test`. Check the target and changes and run the
   confirmation command printed by the preview.
4. Find the UUID of **countdown-step** with `cavelon harness list --json`.
   Replace the sample UUID under `runtime_bindings.harness-1` in
   [parent/env/test.yaml](parent/env/test.yaml). In `parent/` run
   `cavelon validate --strict`, then `cavelon apply --env test` without
   `--yolo`. **Before confirming**, check the target tenant, the parent
   solution `countdown` and the iteration ID on the `loop countdown` line.
   It must match the UUID of **countdown-step** in that tenant.

   For JSON or an older kit that omits the ID in text, preview with
   `cavelon apply --env test --json`. Check `target.tenant`, `harness.slug`
   and `iteration_harness_id` in the `loop_budgets` entry with
   `node_slug: countdown`. Another compatible iteration can also give
   `ready: true`. Stop if any target is missing or different. Only after
   checking the changes and all three targets, run that preview's
   confirmation command (`next_command` in JSON).
5. In `parent/` run the suite, then inspect the test run and the trigger
   run it started. Substitute the test run UUID for `$TEST_RUN` and the
   trigger case's `results.items[0].run_id` from the trace for `$TRIGGER_RUN`.

   ```bash
   cavelon test run --suite Countdown --wait --timeout 6m
   cavelon trace "$TEST_RUN" --kind test --json
   cavelon loop iterations "$TRIGGER_RUN" --json
   ```

   Expect a passing case, a completed loop, two accepted iterations
   (`continue` then `done`), zero model usage and a final count of zero.
   On a wait timeout, follow the returned operation ID with `cavelon wait`.
   Record the instance version, both run IDs, outcomes and usage. Investigate
   a rejection, a pause or a missing result before proceeding.
6. If activation is part of acceptance, review readiness and routing effects
   with the person. Run `cavelon activate --env test` in `iteration/` first,
   then in `parent/`. Follow any confirmation prompts. The parent's passing
   trigger case provides evidence for the iteration. Leave the webhook
   inactive for this example.
