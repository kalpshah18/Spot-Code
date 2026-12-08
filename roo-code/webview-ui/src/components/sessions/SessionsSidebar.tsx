import { memo, useEffect, useMemo, useState } from "react"
import { useEvent } from "react-use"
import { ChevronDown, ChevronRight, Plus, Search, Square, Trash2 } from "lucide-react"

import type { ExtensionMessage, HistoryItem, SpotSessionsSnapshot } from "@roo-code/types"

import { vscode } from "@/utils/vscode"
import { formatLargeNumber, formatTimeAgo } from "@/utils/format"
import { cn } from "@/lib/utils"
import { useAppTranslation } from "@/i18n/TranslationContext"
import { useExtensionState } from "@/context/ExtensionStateContext"

const send = (spotOp: "new" | "open" | "stop" | "openChat" | "delete", text?: string) =>
	vscode.postMessage({ type: "spotSession", spotOp, text })

const money = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`

/** 5m, 3h, 4d: the compact age shown at the right of a session row. */
const shortAge = (ts: number) => {
	const m = Math.max(0, Math.floor((Date.now() - ts) / 60000))
	if (m < 1) return "now"
	if (m < 60) return `${m}m`
	if (m < 60 * 24) return `${Math.floor(m / 60)}h`
	return `${Math.floor(m / 1440)}d`
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => {
	const [open, setOpen] = useState(true)
	return (
		<section className="border-b border-vscode-panel-border">
			<button
				className="w-full flex items-center gap-1 px-2 py-1.5 text-xs font-semibold uppercase tracking-wide hover:bg-vscode-toolbar-hoverBackground"
				aria-expanded={open}
				onClick={() => setOpen(!open)}>
				{open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
				{title}
			</button>
			{open && <div className="pb-2">{children}</div>}
		</section>
	)
}

const firstLine = (s: string) => s.split("\n")[0].trim()

/** Left-hand panel: the sessions of this workspace, the open session's tokens and cost. The chat itself is in the editor area. */
const SessionsSidebar = () => {
	const { t } = useAppTranslation()
	const { taskHistory } = useExtensionState()
	const [snapshot, setSnapshot] = useState<SpotSessionsSnapshot>({ chatOpen: false })
	const [confirming, setConfirming] = useState<string | undefined>()

	useEvent("message", (e: MessageEvent) => {
		const message: ExtensionMessage = e.data
		if (message.type === "spotSessions" && message.spotSessions) setSnapshot(message.spotSessions)
	})

	useEffect(() => {
		vscode.postMessage({ type: "spotSessionsRequest" })
	}, [])

	const { current, chatOpen } = snapshot

	// Subtasks belong to their root session.
	const sessions = useMemo(
		() => taskHistory.filter((h: HistoryItem) => h.task && !h.parentTaskId).sort((a, b) => b.ts - a.ts),
		[taskHistory],
	)
	const totals = useMemo(
		() =>
			sessions.reduce(
				(acc, h) => ({ tokens: acc.tokens + h.tokensIn + h.tokensOut, cost: acc.cost + (h.totalCost || 0) }),
				{ tokens: 0, cost: 0 },
			),
		[sessions],
	)

	const contextPct =
		current && current.contextWindow > 0
			? Math.min(100, Math.round((current.contextTokens / current.contextWindow) * 100))
			: undefined

	const [query, setQuery] = useState<string | undefined>()
	const shown = query ? sessions.filter((h) => h.task.toLowerCase().includes(query.toLowerCase())) : sessions

	return (
		<div className="flex flex-col h-screen overflow-hidden text-vscode-foreground text-sm">
			<Section title={t("sessions:usage.title")}>
				<div className="px-3 flex flex-col gap-2" data-testid="current-session">
					{!chatOpen ? (
						<>
							<div className="opacity-70">{t("sessions:chatClosed")}</div>
							<button
								className="px-2 py-1 rounded bg-vscode-button-background text-vscode-button-foreground hover:bg-vscode-button-hoverBackground"
								onClick={() => send("openChat")}>
								{t("sessions:openChat")}
							</button>
						</>
					) : !current ? (
						<div className="opacity-70">{t("sessions:noCurrent")}</div>
					) : (
						<>
							<div className="flex items-center gap-2 text-xs">
								<span
									className={cn(
										"inline-block size-2 rounded-full",
										current.status === "running" && "bg-vscode-charts-green animate-pulse",
										current.status === "waiting" && "bg-vscode-charts-yellow",
										current.status === "idle" && "bg-vscode-descriptionForeground",
									)}
								/>
								<span>{t(`sessions:status.${current.status}`)}</span>
								{current.mode && <span className="opacity-60">· {current.mode}</span>}
								{current.status === "running" && (
									<button
										className="ml-auto flex items-center gap-1 px-1.5 py-0.5 rounded border border-vscode-panel-border hover:bg-vscode-toolbar-hoverBackground"
										onClick={() => send("stop")}>
										<Square className="size-3" />
										{t("sessions:stop")}
									</button>
								)}
							</div>

							{current.spot && (
								<div className="text-xs" title={current.spot.reason}>
									<span className="opacity-60">{t("sessions:spot.level")}: </span>
									<span className="font-semibold">{t(`sessions:spot.${current.spot.level}`)}</span>
									<div className="opacity-70 line-clamp-2">{current.spot.reason}</div>
								</div>
							)}

							{contextPct !== undefined && (
								<div>
									<div className="flex justify-between text-xs opacity-80">
										<span>{t("sessions:tokens.context")}</span>
										<span>
											{formatLargeNumber(current.contextTokens)} /{" "}
											{formatLargeNumber(current.contextWindow)} ({contextPct}%)
										</span>
									</div>
									<div className="h-1.5 rounded bg-vscode-panel-border overflow-hidden">
										<div
											className={cn(
												"h-full",
												contextPct >= 85 ? "bg-vscode-charts-red" : "bg-vscode-charts-blue",
											)}
											style={{ width: `${contextPct}%` }}
										/>
									</div>
								</div>
							)}

							<dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 text-xs">
								<dt className="opacity-70">{t("sessions:tokens.in")}</dt>
								<dd>{formatLargeNumber(current.tokensIn)}</dd>
								<dt className="opacity-70">{t("sessions:tokens.out")}</dt>
								<dd>{formatLargeNumber(current.tokensOut)}</dd>
								{current.cacheReads > 0 && (
									<>
										<dt className="opacity-70">{t("sessions:tokens.cacheReads")}</dt>
										<dd>{formatLargeNumber(current.cacheReads)}</dd>
									</>
								)}
								{current.cacheWrites > 0 && (
									<>
										<dt className="opacity-70">{t("sessions:tokens.cacheWrites")}</dt>
										<dd>{formatLargeNumber(current.cacheWrites)}</dd>
									</>
								)}
								{current.totalCost > 0 && (
									<>
										<dt className="opacity-70">{t("sessions:tokens.cost")}</dt>
										<dd>{money(current.totalCost)}</dd>
									</>
								)}
							</dl>
						</>
					)}
					<div className="text-xs opacity-60 border-t border-vscode-panel-border pt-1">
						{t("sessions:all.title")}: {t("sessions:all.count", { count: sessions.length })}
						{totals.tokens > 0 && ` · ${formatLargeNumber(totals.tokens)}`}
						{totals.cost > 0 && ` · ${money(totals.cost)}`}
					</div>
				</div>
			</Section>

			<div className="flex-1 min-h-0 flex flex-col">
				<Section title={t("sessions:manager")}>
					<button
						className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-vscode-list-hoverBackground"
						onClick={() => send("new")}>
						<Plus className="size-4" />
						{t("sessions:newSession")}
					</button>
					<div className="flex items-center gap-1 px-3 py-1">
						<Search className="size-3.5 opacity-60" />
						<input
							className="flex-1 bg-transparent outline-none text-xs py-0.5"
							placeholder={t("sessions:search")}
							value={query ?? ""}
							onChange={(e) => setQuery(e.target.value)}
						/>
					</div>
				</Section>
				<div className="flex-1 overflow-y-auto" data-testid="session-list">
					{shown.length === 0 && <div className="px-3 py-2 opacity-70">{t("sessions:all.empty")}</div>}
					{shown.map((h) => {
						const active = current?.taskId === h.id
						return (
							<div
								key={h.id}
								role="button"
								tabIndex={0}
								data-testid={`session-${h.id}`}
								title={h.task}
								className={cn(
									"group flex items-center gap-2 mx-1 px-2 py-1 rounded cursor-pointer hover:bg-vscode-list-hoverBackground",
									active &&
										"bg-vscode-list-activeSelectionBackground text-vscode-list-activeSelectionForeground font-semibold",
								)}
								onClick={() => send("open", h.id)}
								onKeyDown={(e) => e.key === "Enter" && send("open", h.id)}>
								<span
									className={cn(
										"size-1.5 rounded-full shrink-0",
										active ? "bg-vscode-charts-green" : "bg-transparent",
									)}
								/>
								<span className="flex-1 truncate">{firstLine(h.task)}</span>
								{confirming === h.id ? (
									<span className="flex items-center gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
										<button
											className="underline text-vscode-errorForeground"
											onClick={() => {
												send("delete", h.id)
												setConfirming(undefined)
											}}>
											{t("sessions:yes")}
										</button>
										<button className="underline" onClick={() => setConfirming(undefined)}>
											{t("sessions:no")}
										</button>
									</span>
								) : (
									<>
										<span className="text-xs opacity-60 group-hover:hidden">{shortAge(h.ts)}</span>
										<button
											className="hidden group-hover:block p-0.5 rounded opacity-70 hover:opacity-100"
											title={t("sessions:delete")}
											aria-label={t("sessions:delete")}
											onClick={(e) => {
												e.stopPropagation()
												setConfirming(h.id)
											}}>
											<Trash2 className="size-3.5" />
										</button>
									</>
								)}
							</div>
						)
					})}
				</div>
			</div>
		</div>
	)
}

export default memo(SessionsSidebar)
