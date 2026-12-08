// Live: the chat is in the editor area, the sidebar lists sessions and shows tokens and cost.
// Usage: node layout-check.cjs   (writes out-layout/ with screenshots and a report)
const fs = require("fs")
const path = require("path")
const { openSpot, chatText, sendText, sleep } = require("./driver.cjs")

async function sidebarFrame(page) {
	for (const f of page.frames()) {
		try {
			if ((await f.$('[data-testid="session-list"]')) || (await f.evaluate(() => document.body.innerText.includes("SESSIONS")))) return f
		} catch {}
	}
}

;(async () => {
	const out = path.join(__dirname, "out-layout")
	fs.rmSync(out, { recursive: true, force: true })
	fs.mkdirSync(out, { recursive: true })
	const s = await openSpot({ folder: "/home/coder-test/shop", outDir: out })
	await sleep(2000)
	const side = await sidebarFrame(s.page)
	const report = {}
	report.chatInEditor = await s.frame.evaluate(() => !!document.querySelector("textarea"))
	report.sidebarFound = !!side
	await s.shot("1-before")
	await sendText(s.frame, process.argv[2] || "Reply with the single word: hello")
	// Spot asks when it is due; the sidebar must say the session is waiting for the engineer.
	const side_text = () => side.evaluate(() => document.body.innerText)
	for (let i = 0; i < 40 && !/Waiting for you/.test(await side_text()); i++) await sleep(1500)
	report.sidebarWhileAsked = await side_text()
	await s.shot("2-asked")
	const clicked = await s.frame.evaluate(() => {
		const b = [...document.querySelectorAll("button, div")].find((e) => /Just do it/.test(e.textContent || "") && e.children.length < 3)
		if (b) b.click()
		return !!b
	})
	report.skippedLearning = clicked
	for (let i = 0; i < 80; i++) {
		await sleep(3000)
		const txt = await side_text()
		if (/Idle|Waiting for you/.test(txt) && /\nIn\n[1-9]/.test(txt)) break
	}
	await sleep(2000)
	report.sidebarAfter = await side_text()
	await s.shot("2-after")
	fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2))
	console.log(JSON.stringify(report, null, 2))
	await s.browser.close()
})().catch((e) => {
	console.error(e)
	process.exit(1)
})
