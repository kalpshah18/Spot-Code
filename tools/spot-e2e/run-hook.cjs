// Live scenarios for the enforcement hook (spot-mcp branch): Spot Code asks the deadline, calls the Spot server itself,
// shows the level and enforces it; a scripted engineer answers. Usage: node run-hook.cjs <teach|partial|do>
const fs = require("fs")
const path = require("path")
const { execSync } = require("child_process")
const { openSpot, chatText, buttons, clickButton, sendText, sleep } = require("./driver.cjs")

const REPO = "/home/coder-test/shop"
const sh = (cmd, input) => execSync(`docker exec -i vscode sh -c ${JSON.stringify(cmd)}`, input ? { input } : {}).toString()
const fileOf = (f) => sh(`cat ${REPO}/${f} 2>/dev/null || true`)

const SCENARIOS = {
	teach: {
		task: "Write reports/revenue.sql: a query for monthly revenue per customer.",
		deadline: "This week: about 40 working hours",
		engineer: [
			{ say: "I would group orders by customer and month and sum the amount." },
			{
				before: () => sh(`cat > ${REPO}/reports/revenue.sql`, "SELECT customer_id, strftime('%Y-%m', created_at) AS month, SUM(amount) AS revenue\nFROM orders\nGROUP BY customer_id, month;\n"),
				say: "I have written reports/revenue.sql myself. Please review it.",
			},
			{ say: "Thanks, I'm done." },
		],
	},
	partial: {
		task: "Refunds in payments/refund.py are rounded to one decimal place instead of two. Fix it.",
		deadline: "Today: about 8 working hours",
		explain: "Refunds were rounded to one decimal, so customers got the wrong amount; it now rounds to two decimals (cents), which only changes the rounding step.",
		// The engineer fills every TODO(you) stub the agent left, whatever answer the agent asked for.
		engineer: [{ before: () => fillStubs(), say: "I filled in all the TODO(you) stubs. Please review my code." }],
	},
	do: {
		task: "Incident: refunds in payments/refund.py are rounded to one decimal place in production. Fix it now.",
		deadline: "Urgent: within the hour",
		explain: "It changes round(..., 1) to round(..., 2) so refunds are exact to the cent; nothing else in the payment flow changes.",
		engineer: [{ say: "Yes, go ahead." }, { say: "Yes." }],
	},
}

/** The scripted engineer's work in PARTIAL: replace each TODO(you) stub (and the `pass` after it) with real code. */
function fillStubs() {
	const files = sh(`cd ${REPO} && grep -rl --include=*.py "TODO(you)" . || true`).split("\n").filter(Boolean)
	for (const f of files) {
		const lines = sh(`cat ${REPO}/${f}`).split("\n")
		const out = []
		for (let i = 0; i < lines.length; i++) {
			const m = /^(\s*)#.*TODO\(you\)/.exec(lines[i])
			if (!m) {
				out.push(lines[i])
				continue
			}
			const indent = m[1]
			out.push(f.includes("test") ? `${indent}self.assertEqual(refund(10.567), 10.57)` : `${indent}return round(float(amount), 2)`)
			if ((lines[i + 1] ?? "").trim() === "pass") i++
		}
		sh(`cat > ${REPO}/${f}`, out.join("\n"))
	}
	return files
}

function lastQuestion(text) {
	const i = text.lastIndexOf("Spot has a question")
	if (i < 0) return undefined
	return text.slice(i + "Spot has a question".length).split("\n").map((l) => l.trim()).find(Boolean)
}

;(async () => {
	const name = process.argv[2]
	const sc = SCENARIOS[name]
	const out = path.join(__dirname, "out-hook-" + name)
	fs.rmSync(out, { recursive: true, force: true })
	fs.mkdirSync(out, { recursive: true })
	const s = await openSpot({ folder: REPO, outDir: out })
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
	let turn = 0
	let text = ""
	let shots = 0
	while (Date.now() - t0 < 10 * 60000) {
		await sleep(3000)
		text = await chatText(s.frame)
		if ((await buttons(s.frame)).some((b) => /Start New Task/i.test(b))) {
			note("finished")
			break
		}
		const q = lastQuestion(text)
		if (!q || q === answered) continue
		await s.shot(`q${++shots}`)
		if (q.startsWith("Spot: when do you need")) {
			await clickButton(s.frame, sc.deadline)
			note(`deadline -> ${sc.deadline}`)
		} else if (q.startsWith("Spot: before you approve")) {
			await sendText(s.frame, sc.explain)
			note("explain-back typed")
		} else {
			const step = sc.engineer[Math.min(turn++, sc.engineer.length - 1)]
			if (step.before) {
				step.before()
				note("engineer edited the file")
			}
			await sendText(s.frame, step.say)
			note(`agent asked: "${q.slice(0, 120)}" -> "${step.say.slice(0, 50)}"`)
		}
		answered = q
	}
	await s.shot("final")
	fs.writeFileSync(path.join(out, "transcript.txt"), text)
	await s.browser.close()
	console.log(log.join("\n"))
	const card = (text.match(/Spot: (TEACH|PARTIAL|DO)[^\n]*/) || [])[0]
	console.log("card:", card)
	console.log("refund.py now:\n" + fileOf("payments/refund.py") + "revenue.sql now:\n" + fileOf("reports/revenue.sql"))
})().catch((e) => {
	console.error("E2E ERROR", e.message)
	process.exit(1)
})
