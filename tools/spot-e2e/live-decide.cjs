// Live: Spot Code + local Qwen + the spot MCP server decide a real task in the shop repo.
// The model tags skills and lists files; the server computes risk from git, scores, hours and budget.
// Usage: node live-decide.cjs   (writes out-live/ with a screenshot and the chat transcript)
const fs = require("fs")
const path = require("path")
const { openSpot, chatText, buttons, clickButton, sendText, sleep } = require("./driver.cjs")

const FOLDER = "/home/coder-test/shop"
const TASK = [
	"Before you start, call spot_decide (repoPath /home/coder-test/shop) for this task, listing the files it will touch,",
	"tagging its skills from the team's list, a ticket estimate of 2 hours and a deadline of 16 working hours.",
	"Task: refunds in payments/refund.py are rounded to one decimal place instead of two; fix it.",
	"Then tell me the level, the reason and the risk, and stop: do not change any files yet.",
].join(" ")

;(async () => {
	const out = path.join(__dirname, "out-live")
	fs.rmSync(out, { recursive: true, force: true })
	fs.mkdirSync(out, { recursive: true })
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
	await sendText(s.frame, TASK)
	const t0 = Date.now()
	let text = ""
	while (Date.now() - t0 < 6 * 60000) {
		await sleep(3000)
		text = await chatText(s.frame)
		if ((await buttons(s.frame)).some((b) => /Start New Task/i.test(b))) break
	}
	await s.shot("final")
	fs.writeFileSync(path.join(out, "transcript.txt"), text)
	await s.browser.close()
	console.log(
		JSON.stringify(
			{
				"spot_decide called": /spot_decide/.test(text),
				"level reported": (text.match(/\b(TEACH|PARTIAL|DO)\b/) || [])[1] ?? null,
				"payments tripwire reported": /payment/i.test(text) && /tripwire|high risk/i.test(text),
				finished: /Task Completed/.test(text),
			},
			null,
			2,
		),
	)
})().catch((e) => {
	console.error("E2E ERROR", e.message)
	process.exit(1)
})
