import { describe, expect, it } from "vitest"

import { DEFAULT_RULES as R, INITIAL_PACE, levelHours, resolveRules, updatePace } from "../src/index.js"

describe("pace", () => {
	it("moves 20% of the way towards what a task showed", () => {
		// Learning took 2x the estimate: 0.8 * 1 + 0.2 * 2 = 1.2
		const { state, update } = updatePace(INITIAL_PACE, { typicalLearningHours: 2, actualLearningHours: 4 }, 1000, R)
		expect(update).toEqual({ updated: true, observed: 2, before: 1, after: 1.2 })
		expect(state).toEqual({ pace: 1.2, observations: 1, updatedAt: 1000 })
	})

	it("converges on a steady pace and stays within its bounds", () => {
		let fast = INITIAL_PACE
		let slow = INITIAL_PACE
		for (let i = 0; i < 40; i++) {
			fast = updatePace(fast, { typicalLearningHours: 2, actualLearningHours: 1.2 }, i, R).state
			slow = updatePace(slow, { typicalLearningHours: 2, actualLearningHours: 3.9 }, i, R).state
		}
		expect(fast.pace).toBeCloseTo(0.6, 2)
		expect(slow.pace).toBeLessThanOrEqual(R.paceMax)
		expect(slow.pace).toBeCloseTo(1.95, 2)
		expect(fast.observations).toBe(40)
	})

	it("skips tasks too small to measure, or too far off to believe", () => {
		const tiny = updatePace(INITIAL_PACE, { typicalLearningHours: 0.1, actualLearningHours: 1 }, 0, R)
		expect(tiny.update.updated).toBe(false)
		expect(tiny.state).toBe(INITIAL_PACE)
		// left open for a week: 20x the estimate
		expect(updatePace(INITIAL_PACE, { typicalLearningHours: 1, actualLearningHours: 20 }, 0, R).update.updated).toBe(false)
		// faster than the AI's own hours: no learning time to measure
		expect(updatePace(INITIAL_PACE, { typicalLearningHours: 1, actualLearningHours: -0.5 }, 0, R).update.updated).toBe(false)
	})

	it("a slower pace means more learning hours, so Teach needs more time", () => {
		expect(levelHours("TEACH", 0.2, 2, R, 1.5).extra).toBeCloseTo(levelHours("TEACH", 0.2, 2, R, 1).extra * 1.5, 9)
	})

	it("rejects bad pace rules", () => {
		expect(() => resolveRules({ paceAlpha: 1.5 })).toThrow(/paceAlpha/)
		expect(() => resolveRules({ paceMin: 1.2 })).toThrow(/paceMin/)
		expect(resolveRules({ paceAlpha: 0 }).paceAlpha).toBe(0)
	})
})
