// Spot Code: the fixed list of concepts tasks are tagged with, and keyword rules for risk.
// The model may only pick concepts from this list; anything else is discarded.

export interface ConceptDef {
	id: string
	label: string
	/** Lower-case substrings matched against the task text when the model is unavailable. */
	keywords: string[]
	/** Default for how much a typical web/full-stack team relies on this concept, 0..1. */
	teamRelevance: number
}

export const TAXONOMY: ConceptDef[] = [
	{
		id: "html-css-layout",
		label: "HTML & CSS layout",
		keywords: ["html", "css", "layout", "flexbox", "grid", "responsive", "styling", "style"],
		teamRelevance: 0.7,
	},
	{ id: "tailwind", label: "Tailwind CSS", keywords: ["tailwind"], teamRelevance: 0.6 },
	{
		id: "javascript-core",
		label: "JavaScript fundamentals",
		keywords: ["javascript", "closure", "array method", "object", "dom"],
		teamRelevance: 0.8,
	},
	{
		id: "typescript-types",
		label: "TypeScript types",
		keywords: ["typescript", "type error", "interface", "generic", " types"],
		teamRelevance: 0.7,
	},
	{
		id: "async-promises",
		label: "Async code & promises",
		keywords: ["async", "await", "promise", "concurren", "race condition", "callback"],
		teamRelevance: 0.8,
	},
	{
		id: "react-components",
		label: "React components & props",
		keywords: ["react", "component", "jsx", "props"],
		teamRelevance: 0.8,
	},
	{
		id: "react-state",
		label: "React state & hooks",
		keywords: ["usestate", "useeffect", "hook", "state management", "context", "redux", "re-render"],
		teamRelevance: 0.8,
	},
	{
		id: "nextjs-app",
		label: "Next.js routing & rendering",
		keywords: ["next.js", "nextjs", "app router", "page.tsx", "server component", "ssr"],
		teamRelevance: 0.6,
	},
	{
		id: "http-apis",
		label: "HTTP APIs & REST",
		keywords: ["api", "endpoint", "rest", "http", "fetch", "request", "response", "status code"],
		teamRelevance: 0.9,
	},
	{
		id: "auth",
		label: "Authentication & sessions",
		keywords: ["auth", "login", "logout", "jwt", "session", "oauth", "password", "token"],
		teamRelevance: 0.7,
	},
	{
		id: "sql-queries",
		label: "SQL queries & joins",
		keywords: ["sql", "query", "join", "postgres", "mysql", "sqlite", "select "],
		teamRelevance: 0.8,
	},
	{
		id: "db-schema-migrations",
		label: "Database schema & migrations",
		keywords: ["migration", "schema", "orm", "prisma", "sqlalchemy", "table", "index"],
		teamRelevance: 0.7,
	},
	{
		id: "python-core",
		label: "Python fundamentals",
		keywords: ["python", "list comprehension", "dict", "decorator", ".py"],
		teamRelevance: 0.7,
	},
	{ id: "python-web", label: "Python web frameworks", keywords: ["flask", "fastapi", "django"], teamRelevance: 0.6 },
	{
		id: "testing",
		label: "Automated testing",
		keywords: ["test", "jest", "vitest", "pytest", "mock", "coverage"],
		teamRelevance: 0.9,
	},
	{
		id: "debugging",
		label: "Debugging",
		keywords: ["bug", "debug", "error", "not working", "broken", "crash", "stack trace", "fix"],
		teamRelevance: 0.9,
	},
	{
		id: "git",
		label: "Git workflows",
		keywords: ["git", "merge", "rebase", "branch", "commit", "pull request"],
		teamRelevance: 0.8,
	},
	{
		id: "build-tooling",
		label: "Build tools & config",
		keywords: ["build", "webpack", "vite", "postcss", "config", "npm", "package.json", "dependency"],
		teamRelevance: 0.6,
	},
	{
		id: "security-basics",
		label: "Web security basics",
		keywords: ["security", "xss", "csrf", "sanitiz", "injection", "secret", "vulnerab"],
		teamRelevance: 0.7,
	},
	{
		id: "deployment",
		label: "Deployment & containers",
		keywords: ["deploy", "docker", "ci", "pipeline", "production", "kubernetes"],
		teamRelevance: 0.5,
	},
	{
		id: "performance",
		label: "Performance",
		keywords: ["performance", "slow", "optimi", "cache", "latency", "memory leak"],
		teamRelevance: 0.6,
	},
	{
		id: "forms-validation",
		label: "Forms & validation",
		keywords: ["form", "validation", "validate", "input field"],
		teamRelevance: 0.6,
	},
	{
		id: "accessibility",
		label: "Accessibility",
		keywords: ["accessib", "a11y", "aria", "screen reader"],
		teamRelevance: 0.5,
	},
	{
		id: "algorithms",
		label: "Algorithms & data structures",
		keywords: ["algorithm", "sort", "tree", "graph", "hash map", "recursion", "complexity"],
		teamRelevance: 0.5,
	},
	{ id: "regex", label: "Regular expressions", keywords: ["regex", "regular expression"], teamRelevance: 0.4 },
	{ id: "general-programming", label: "General programming", keywords: [], teamRelevance: 0.5 },
]

export const CONCEPTS_BY_ID: ReadonlyMap<string, ConceptDef> = new Map(TAXONOMY.map((c) => [c.id, c]))

export function conceptLabel(id: string): string {
	return CONCEPTS_BY_ID.get(id)?.label ?? id
}

/** Concepts whose keywords appear in the text, best match first; falls back to general programming. */
export function conceptsFromKeywords(text: string, max = 3): string[] {
	const t = ` ${text.toLowerCase()} `
	const scored = TAXONOMY.map((c) => ({ id: c.id, hits: c.keywords.filter((k) => t.includes(k)).length }))
		.filter((c) => c.hits > 0)
		.sort((a, b) => b.hits - a.hits || a.id.localeCompare(b.id))
	return scored.length ? scored.slice(0, max).map((c) => c.id) : ["general-programming"]
}

interface RiskRule {
	tag: string
	risk: number
	patterns: RegExp[]
}

const RISK_RULES: RiskRule[] = [
	{ tag: "payments", risk: 0.9, patterns: [/\bpayments?\b/, /\bbilling\b/, /\bstripe\b/, /\binvoice/] },
	{
		tag: "migration",
		risk: 0.85,
		patterns: [/\bmigrations?\b/, /\bdrop table\b/, /\balter table\b/, /schema change/],
	},
	{
		tag: "auth",
		risk: 0.8,
		patterns: [/\bauth/, /\blog ?in\b/, /\bpasswords?\b/, /\bjwt\b/, /\bpermissions?\b/, /\bsessions?\b/],
	},
	{ tag: "data-deletion", risk: 0.8, patterns: [/\bdelete\b/, /\btruncate\b/, /\brm -rf\b/, /\bwipe\b/] },
	{
		tag: "security",
		risk: 0.8,
		patterns: [/\bsecurity\b/, /\bsecrets?\b/, /\bcredentials?\b/, /\bencrypt/, /\bvulnerab/],
	},
	{ tag: "production", risk: 0.7, patterns: [/\bproduction\b/, /\bprod\b/, /\bdeploy/] },
	{ tag: "hotfix", risk: 0.6, patterns: [/\bhotfix\b/, /\boutage\b/, /\bincident\b/] },
]

export const BASE_RISK = 0.2

/** Deterministic risk from the task text: the highest matching rule, with every matching tag. */
export function riskFromText(text: string): { risk: number; tags: string[] } {
	const t = text.toLowerCase()
	const hits = RISK_RULES.filter((r) => r.patterns.some((p) => p.test(t)))
	return { risk: hits.reduce((m, r) => Math.max(m, r.risk), BASE_RISK), tags: hits.map((r) => r.tag) }
}
