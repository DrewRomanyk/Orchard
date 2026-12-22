# Evaluating a change to a model or workflow

Proposed workflow. A benchmark replays known cases. A shadow run samples today's work. Both use the same evidence rules. Randomized live exposure would be a separate rollout decision.

## Start with replay

Build a small Orchard corpus from redacted journeys, past decisions and [feedback](../contracts/submit-feedback/README.md). Include known failures, judgment calls and a held-out set. A repository test is one judge. Also check the chosen method, agreement with the approved design, actual external effects in a simulator and the accuracy of reported evidence.

The Lead registers the question, eligible tasks, hard gates, meaningful improvement threshold, repetitions, cost and time caps, stop conditions and who decides. Pin the same task snapshot, fixture, tool responses, workflow, grants and environment. Change one variable. Record requested and observed [profiles](execution-profiles.md). If a provider hides the version or the harness differs, qualify the result as a comparison of the observed configurations.

## Then sample live work in isolation

Select eligible tasks before seeing the result. Pair two runs under one experiment ID using the same starting snapshot and equivalent budgets. The normal run alone can act on live state. A shadow uses a disposable copy and recorded or simulated effects. No production credentials, external writes, real timers, independent follow-ups or task completion. Keep outputs separate until both finish. Skip tasks without permission to send their data to both routes. Stop at the agreed cap or on a safety failure.

For example, replay the snooze decision against the same design. Check that both proposals keep the ramp paused, reference the correct revision and state a safe default. Hide model identity and randomize left and right. Ask a reviewer which option makes the choice easier to understand. Allow a tie or neither. Escalate unresolved, consequential differences in taste to the human with both outputs and their evidence.

## Score each pair

| Signal | Record |
|---|---|
| Quality | Required checks and violations per case, then blind preference and reason. A failed safety gate disqualifies that variant for adoption. |
| Completion | Accepted outcomes over all assigned tasks per arm. Keep timeouts, failures, blocked tasks and missing pairs visible. A shadow is judged on its proposed outcome. |
| Active work | Sum execution intervals per task across attempts. Also report wall time to accepted evidence, queue delay, human wait and human review minutes separately. Parallel work can exceed elapsed time. |
| Cost | Track actual charges and usage separately from estimated API equivalent using dated rates by model and token class. Include retries and tools. Unknown prices stay unknown. Subscription quota consumption is separate. |

Report pair count, wins, ties, losses, rejected pairs, missing results and distributions of paired time and cost differences. Keep case-level evidence. If the sample is noisy or selectively missing, retain the baseline. A successful experiment proposes a profile change for its tested role. It never silently migrates active work.
