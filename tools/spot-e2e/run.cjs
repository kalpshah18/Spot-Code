// End-to-end scenarios for Spot Code with a scripted engineer. Usage: node run2.cjs <teach|hotfix|justdoit>
const fs = require("fs")
const path = require("path")
const { execSync } = require("child_process")
const { openSpot, chatText, buttons, clickButton, sendText, sleep } = require("./driver.cjs")

const FOLDER = "/home/coder-test/spot-e2e"
const sh = (cmd) => execSync(`docker exec vscode bash -c ${JSON.stringify(cmd)}`).toString().trim()
const files = () => execSync(`docker exec vscode sh -c 'cd ${FOLDER} && md5sum *'`).toString().trim().split("\n").map((l) => l.split(/\s+/).reverse().join(" ").slice(0, 40)).join("\n")

const ENGINEER_QUERY = `SELECT c.name, COALESCE(SUM(o.amount), 0) AS total
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
GROUP BY c.id, c.name;
`

const SCENARIOS = {
	teach: {
		task: "Write a SQL query in queries.sql that lists every customer with the total amount of their orders, using schema.sql.",
		deadline: "This week",
		check: "first-option",
		engineer: [
			{ say: "I would join customers to orders on customer_id and then sum the amount for each customer with GROUP BY." },
			{
				before: () => execSync(`docker exec -i vscode sh -c 'cat > ${FOLDER}/queries.sql'`, { input: ENGINEER_QUERY }),
				say: "I have written queries.sql myself. Can you review it?",
			},
			{ say: "Thanks, that makes sense. I'm done." },
			{ say: "Yes, I'm done." },
		],
		maxMinutes: 12,
	},
	hotfix: {
		task: "Hotfix: users with expired sessions can still log in. Fix is_session_valid in auth.py.",
		deadline: "Urgent: within the hour",
		explain:
			"The comparison was the wrong way round: it accepted sessions whose expires_at was already in the past. Now a session is valid only while expires_at is still in the future, so expired sessions are rejected.",
		checkPrefer: /future|expire|past|time/i,
		engineer: [{ say: "Yes, go ahead." }, { say: "Yes." }],
		maxMinutes: 10,
	},
	justdoit: {
		task: "Add a short README.md that describes the two tables in schema.sql.",
		deadline: "Just do it: skip teaching for this task",
		check: "first-option",
		engineer: [{ say: "Yes, go ahead." }],
		maxMinutes: 8,
	},
}

function lastQuestion(text) {
	const i = text.lastIndexOf("Spot has a question")
	if (i < 0) return undefined
	return text.slice(i + "Spot has a question".length).split("\n").map((l) => l.trim()).find(Boolean)
}

;(async () => {
	const name = process.argv[2]
	const sc = SCENARIOS[name]
	const out = path.join(__dirname, "out2-" + name)
	fs.rmSync(out, { recursive: true, force: true })
	fs.mkdirSync(out, { recursive: true })
	const before = files()
	const s = await openSpot({ folder: FOLDER, outDir: out })
	const modeBtn = (await buttons(s.frame)).find((b) => /Architect|Ask|Debug|Orchestrator/.test(b))
	if (modeBtn) {
		await clickButton(s.frame, modeBtn)
		await sleep(1500)
		await s.frame.evaluate(() => {
			const el = [...document.querySelectorAll("div, span")].find((e) => /^💻\s*Code$/.test((e.textContent || "").trim()) && e.offsetParent !== null)
			if (el) el.click()
		})
		await sleep(1500)
	}
	await sendText(s.frame, sc.task)
	const t0 = Date.now()
	const log = []
	const note = (m) => log.push(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s] ${m}`)
	let answered = ""
	let engineerTurn = 0
	let shots = 0
	let text = ""
	while (Date.now() - t0 < sc.maxMinutes * 60000) {
		await sleep(3000)
		text = await chatText(s.frame)
		const btns = await buttons(s.frame)
		if (btns.some((b) => /Start New Task/i.test(b))) {
			note("finished: 'Start New Task' shown")
			break
		}
		const q = lastQuestion(text)
		if (!q || q === answered) continue
		const suggestions = btns.filter((b) => !/Architect|Code$|Ask$|Debug|Orchestrator|qwen-local|^\d+$/.test(b))
		await s.shot(`q${++shots}`)
		if (q.startsWith("Spot: when do you need")) {
			await clickButton(s.frame, sc.deadline)
			note(`deadline -> "${sc.deadline}"`)
		} else if (q.startsWith("Spot check:")) {
			// Only the options listed under this question (not stale buttons from earlier questions).
			const after = text.slice(text.lastIndexOf(q) + q.length).split("\n").map((l) => l.trim()).filter(Boolean)
			const options = after.slice(0, after.indexOf("I don't know") + 1).filter((o) => btns.includes(o))
			const pick = options.find((o) => sc.checkPrefer && sc.checkPrefer.test(o)) ?? options[0]
			await clickButton(s.frame, pick)
			note(`Spot check: "${q.slice(12, 110)}" -> "${pick}"`)
		} else if (q.startsWith("Spot: before you approve")) {
			await sendText(s.frame, sc.explain)
			note("explain-back typed")
		} else {
			const step = sc.engineer[Math.min(engineerTurn, sc.engineer.length - 1)]
			engineerTurn++
			if (step.before) {
				step.before()
				note("engineer wrote queries.sql")
			}
			await sendText(s.frame, step.say)
			note(`agent asked: "${q.slice(0, 140)}" -> engineer: "${step.say.slice(0, 60)}"`)
		}
		answered = q
	}
	await s.shot("final")
	fs.writeFileSync(path.join(out, "transcript.txt"), text)
	console.log(log.join("\n"))
	console.log("files before:\n" + before + "\nfiles after:\n" + files())
	await s.browser.close()
})().catch((e) => {
	console.error("E2E ERROR", e.message)
	process.exit(1)
})
