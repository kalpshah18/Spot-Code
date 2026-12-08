// Live check that Spot Code has connected the "spot" MCP server and the model can use its tools.
// Usage: node mcp-check.cjs   (writes out-mcp/ with screenshots and the chat transcript)
const fs = require("fs")
const path = require("path")
const { openSpot, chatText, buttons, clickButton, sendText, sleep } = require("./driver.cjs")

const FOLDER = "/home/coder-test/spot-e2e"
const TASK =
	"Use the spot MCP server: first call spot_info, then call spot_decide for a task about the concept sql-queries " +
	"(weight 1, teamRelevance 0.9) for an engineer with mastery 0.2 and evidence 5 on it, due in 72 hours with 4 hours of work. " +
	"Report the status and the decision with its main reason. Do not change any files."

;(async () => {
	const out = path.join(__dirname, "out-mcp")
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
	const checks = {
		"spot_info called": /spot_info/.test(text),
		"spot_decide called": /spot_decide/.test(text),
		"server answered (version reported)": /0\.1\.0/.test(text),
		"decision TEACH reported": /TEACH/.test(text),
		finished: /Task Completed/.test(text),
	}
	console.log(JSON.stringify(checks, null, 2))
	await s.browser.close()
})().catch((e) => {
	console.error("E2E ERROR", e.message)
	process.exit(1)
})
