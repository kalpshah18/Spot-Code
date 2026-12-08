# @spot-code/learning-core

The decision engine for Spot Code. For each task it decides whether to **TEACH**, **GUIDE** (partially assist) or **DO** the work, and says why. Plain TypeScript, no VS Code or LLM dependency: the same input always gives the same decision.

## How it decides

1. **Hard gates**, in order: a team policy rule for one of the task's risk tags; a critical deadline (slack below `criticalSlackHours` → DO).
2. **Scores** for each mode:

    ```
    score(m) = gain[m]·learningValue − timeCost(m) − budgetCost(m) − riskCost(m)
    learningValue = Σ weight · teamRelevance · (1 − mastery) · atrophy  +  familiarityWeight · (1 − familiarity)
    atrophy       = 1 + streakWeight · min(delegationStreak, streakCap)
    timeCost(m)   = hours(m) · (timeValuePerHour + lambdaDeadline / slack)
    budgetCost(m) = budgetScarcityWeight · minutes(m) / availableMinutes
    riskCost(m)   = riskWeight · risk · (1 − meanMastery) · riskExposure[m]
    ```

    Modes that need more learning minutes than are left (plus a borrow allowance when value is high) are not allowed. Ties go to the less hands-on mode. A small hysteresis margin stops flip-flopping.

3. **Modifiers**: `PREDICT_FIRST` (TEACH), `DEBRIEF_QUEUED` (DO when there was something worth learning), `EXPLAIN_BACK_REQUIRED` (high risk with low skill, whatever the mode, except TEACH where the engineer writes it), `PROBE_FIRST` (only when the unknown skill would actually change the decision).
4. **Explanation**: factors are the score terms of the chosen mode minus the runner-up's; counterfactuals re-run the engine with one input changed.

## Guarantees (property-tested over random inputs, `test/properties.test.ts`)

- Deterministic.
- More deadline pressure never increases teaching; higher mastery never increases teaching; more budget never decreases teaching.
- No budget and no borrowing → always DO. Without a policy override, the chosen mode always fits the budget.
- High risk with low skill is never handed over without an explain-back, even under a forced policy.

## Skill ledger (`src/ledger/`)

The ledger turns what the engineer was observed doing into the engine's skill inputs. It is a log of events; all
numbers are derived by replaying it, so each one can be traced back to the events behind it.

| Event                           | Observation (0..1)                          | Weight |
| ------------------------------- | ------------------------------------------- | ------ |
| `prediction` (before reveal)    | correct ? 1 : 0                             | 0.5    |
| `hint` (ladder)                 | solved ? 1 − rungsUsed / (maxRungs + 1) : 0 | 1.0    |
| `check_question`                | correct ? 1 : 0                             | 0.7    |
| `explain_back`                  | graded score                                | 1.0    |
| `own_code_tests`                | passed ? 1 : 0.25                           | 0.8    |
| `probe` (diagnostic / re-probe) | correct ? 1 : 0                             | 1.0    |
| `delegated` (AI did it)         | none: extends the delegation streak         | –      |

- **Mastery** = α / (α + β): a weighted average of observations on top of a weak prior (0.3, strength 2).
- **Forgetting**: evidence above the prior halves every `stabilityDays` (starts at 7). A success after a gap lengthens it
  (up to ×2 after a full half-life); a failure halves it. Faded evidence makes the engine probe again; a 7-day probe
  cooldown stops it quizzing the same concept repeatedly.
- **Delegation streak** resets only when the engineer practises (prediction, hint ladder, own code).
- `engineInputs()` gives the engine its skills and previous mode; `timeline()` gives mastery after each event
  (growth charts); `dueReprobes()` lists learned concepts that have faded.

Known limitation: tasks done in DO mode carry no skill evidence, so a skill the engineer mostly delegates fades towards
the prior and is underestimated. Review signals from DO tasks (did they read or edit the AI's change?) are the planned fix.

A closed-loop check (`test/sim.ts`, `pnpm simulate [seed]`) runs the engine and ledger against a toy learner whose
true skill rises with practice and slowly fades. Over 10 seeds the week-4 estimate is within 0.03–0.22 of the true
skill, and about 7 probes are asked per 40 tasks. The toy learner is a test harness, not data about real people.

## Commands

```
pnpm test        # scenarios + properties
pnpm typecheck
pnpm show        # print decisions and reasons for sample situations
pnpm simulate    # closed-loop run of engine + ledger against a toy learner
```

The default weights in `src/policy.ts` are hand-set starting points, not calibrated values.
