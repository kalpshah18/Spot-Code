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

## Commands

```
pnpm test        # scenarios + properties
pnpm typecheck
pnpm show        # print decisions and reasons for sample situations
```

The default weights in `src/policy.ts` are hand-set starting points, not calibrated values.
