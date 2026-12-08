/** How much of a task the engineer does: TEACH (engineer codes, AI hints), PARTIAL (AI skeleton, engineer writes the core), DO (AI does it). */
export type Level = "TEACH" | "PARTIAL" | "DO"
export const LEVELS: readonly Level[] = ["TEACH", "PARTIAL", "DO"]
/** Higher = more hands-on learning for the engineer. */
export const LEVEL_RANK: Record<Level, number> = { TEACH: 2, PARTIAL: 1, DO: 0 }

/** Skill id from the team's fixed skill list. */
export type SkillId = string
/** @deprecated alias kept for the ledger's naming. */
export type ConceptId = SkillId
