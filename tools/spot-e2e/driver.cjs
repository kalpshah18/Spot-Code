// Drives code-server + Spot Code in headless Chrome. Used to test the extension end to end.
const puppeteer = require(require("path").join(__dirname, "../../roo-code/node_modules/.pnpm/puppeteer-core@24.10.2/node_modules/puppeteer-core"))
const fs = require("fs")
const path = require("path")

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function openSpot({ folder, outDir }) {
	const password = fs.readFileSync(path.join(process.env.HOME, "gate/pass.txt"), "utf8").trim()
	const browser = await puppeteer.launch({
		executablePath: "/usr/bin/google-chrome",
		headless: true,
		args: ["--no-sandbox"],
		defaultViewport: { width: 1500, height: 1000 },
	})
	const page = await browser.newPage()
	await page.goto(`http://127.0.0.1:8480/?folder=${encodeURIComponent(folder)}`, { waitUntil: "networkidle2" })
	if (await page.$('input[type="password"]')) {
		await page.type('input[type="password"]', password)
		await Promise.all([page.waitForNavigation({ waitUntil: "networkidle2" }), page.keyboard.press("Enter")])
	}
	await page.waitForSelector(".monaco-workbench", { timeout: 60000 })
	await sleep(5000)
	// This throwaway browser profile has never trusted the test folder (code-server keeps trust per browser).
	if (await page.evaluate(() => document.body.innerText.includes("Restricted Mode"))) {
		await page.keyboard.press("F1")
		await sleep(800)
		await page.keyboard.type("Manage Workspace Trust")
		await sleep(800)
		await page.keyboard.press("Enter")
		await sleep(2500)
		const trusted = await page.evaluate(() => {
			const b = [...document.querySelectorAll(".workspace-trust-editor .monaco-button, .workspace-trust-editor button")].find((e) =>
				/^Trust( Folder)?$/.test((e.textContent || "").trim()),
			)
			if (b) b.click()
			return !!b
		})
		if (!trusted) {
			await page.screenshot({ path: path.join(outDir, "trust-failed.png") })
			throw new Error("could not find the Trust button")
		}
		await sleep(8000)
	}
	const item = await page.$('.activitybar [aria-label^="Spot Code"]')
	if (!item) throw new Error("Spot Code activity bar item not found")
	// Open the view through its focus command (activity bar clicks only raise the tooltip in headless Chrome).
	await page.keyboard.press("Escape")
	await sleep(300)
	await page.keyboard.press("F1")
	await sleep(800)
	await page.keyboard.down("Control")
	await page.keyboard.press("KeyA")
	await page.keyboard.up("Control")
	await page.keyboard.type(">Spot Code: Focus on")
	await sleep(1500)
	const picks = await page.$$eval(".quick-input-list .monaco-list-row", (rows) => rows.map((r) => r.textContent.trim()).slice(0, 5))
	console.log("[driver] palette:", JSON.stringify(picks))
	await page.keyboard.press("Enter")
	await sleep(4000)
	const frame = await spotFrame(page, 60000)
	return { browser, page, frame, shot: (name) => page.screenshot({ path: path.join(outDir, name + ".png") }) }
}

/** The Spot Code webview's inner frame: the one whose ancestor URL carries our extension id and holds the chat input. */
async function spotFrame(page, timeoutMs) {
	const end = Date.now() + timeoutMs
	while (Date.now() < end) {
		for (const f of page.frames()) {
			let anc = f
			let ours = false
			while (anc) {
				if (anc.url().includes("extensionId=spot-code.spot-code")) ours = true
				anc = anc.parentFrame()
			}
			if (!ours) continue
			try {
				if (await f.$("textarea")) return f
			} catch {}
		}
		await sleep(500)
	}
	throw new Error("Spot Code webview not found")
}

async function chatText(frame) {
	return frame.evaluate(() => document.body.innerText)
}

async function buttons(frame) {
	return frame.$$eval("button, vscode-button", (els) =>
		els.filter((e) => e.offsetParent !== null).map((e) => (e.innerText || e.textContent || "").trim()).filter(Boolean),
	)
}

async function clickButton(frame, text) {
	const handles = await frame.$$("button, vscode-button")
	for (const h of handles) {
		const t = await h.evaluate((e) => (e.innerText || e.textContent || "").trim())
		const visible = await h.evaluate((e) => e.offsetParent !== null)
		if (visible && t === text) {
			await h.click()
			return true
		}
	}
	return false
}

async function sendText(frame, text) {
	const ta = await frame.$("textarea")
	await ta.click()
	await ta.type(text)
	await frame.page().keyboard.press("Enter")
}

module.exports = { openSpot, chatText, buttons, clickButton, sendText, sleep }
