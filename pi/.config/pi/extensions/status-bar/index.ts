/**
 * Rice Status Bar
 *
 * Replaces Pi's built-in footer with a richer, responsive status bar:
 *   - powerline path / git branch / session-name segments (with dirty/ahead/behind state)
 *   - model / thinking-level / context-gauge segments
 *   - token, cache-hit, and cost counters
 *   - extension statuses from ctx.ui.setStatus()
 *   - a minute-accurate clock
 *
 * Full mode uses Pi's semantic theme tokens, so it follows the active theme
 * (including the terminal-derived "system" theme). Compact mode uses the
 * fixed light-pastel pill palette below for dark-text readability.
 *
 * Commands:
 *   /statusbar [full|compact|builtin]   switch for this session (no arg cycles)
 *   /statusbar default [mode]            get or persist the startup default
 * Defaults are stored in <agent-dir>/status-bar.json, e.g. {"mode":"compact"}.
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
	getAgentDir,
	type ExtensionAPI,
	type ExtensionContext,
	type ReadonlyFooterDataProvider,
	type Theme,
	type ThemeBg,
	type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
	parseColor,
	truncateToWidth,
	visibleWidth,
	type Color,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";

type FooterMode = "full" | "compact" | "builtin";

interface PowerlineSegment {
	text: string;
	fg: ThemeColor;
	bg: ThemeBg;
	bold?: boolean;
}

interface GitInfo {
	dirty: number;
	ahead: number;
	behind: number;
}

interface FooterStats {
	key: string;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	cacheHitRate: number | undefined;
	contextUsage: ReturnType<ExtensionContext["getContextUsage"]>;
}

interface OptionalPart {
	text: string;
	priority: number;
}

const THINKING_GLYPHS: Record<string, string> = {
	off: "○",
	minimal: "◔",
	low: "◑",
	medium: "◐",
	high: "◕",
	xhigh: "●",
	max: "✦",
};

const GIT_BRANCH_GLYPH = "\ue0a0"; // Powerline branch glyph
const POWERLINE_ARROW = "\ue0b0"; // Powerline right-pointing solid triangle

// Rounded pill caps (Powerline Extra half circles) and Nerd Font icons.
// Ghostty / Iosevka supply the caps; JetBrains Mono Nerd Font supplies the icons.
const PILL_LEFT = "\ue0b6";
const PILL_RIGHT = "\ue0b4";
const ICON_FOLDER = "\uf07b"; // nf-fa-folder
const ICON_TAG = "\uf02b"; // nf-fa-tag
const ICON_MODEL = "\uf2db"; // nf-fa-microchip
const ICON_COST = "\uf155"; // nf-fa-dollar

// Compact-mode pill palette: light pastel backgrounds with dark text.
// Edit these hex values to tune the compact status bar.
const COMPACT_INK = parseColor("#1f2328");
const COMPACT_TRACK = parseColor("#7b8794");
const COMPACT_BG = {
	cwd: parseColor("#cfe3ff"),
	gitClean: parseColor("#d4eed8"),
	gitDirty: parseColor("#ffe6b3"),
	model: parseColor("#cfe3ff"),
	contextOk: parseColor("#cfe3ff"),
	contextWarn: parseColor("#ffe6b3"),
	contextError: parseColor("#ffd4d4"),
	session: parseColor("#e4e4e7"),
	cost: parseColor("#cfe3ff"),
} as const;

function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
}

function formatCwd(cwd: string, home: string | undefined): string {
	if (!home) return cwd;
	const resolvedCwd = resolve(cwd);
	const resolvedHome = resolve(home);
	const rel = relative(resolvedHome, resolvedCwd);
	const inside =
		rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
	if (!inside) return cwd;
	return rel === "" ? "~" : `~${sep}${rel}`;
}

function sanitizeStatusText(text: string): string {
	return text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

function formatClock(date: Date): string {
	const hh = String(date.getHours()).padStart(2, "0");
	const mm = String(date.getMinutes()).padStart(2, "0");
	return `${hh}:${mm}`;
}

function parseGitStatus(stdout: string): GitInfo {
	let dirty = 0;
	let ahead = 0;
	let behind = 0;

	for (const line of stdout.split(/\r?\n/)) {
		if (!line) continue;
		if (line.startsWith("## ")) {
			const header = line.slice(3);
			const aheadMatch = /ahead (\d+)/.exec(header);
			const behindMatch = /behind (\d+)/.exec(header);
			if (aheadMatch) ahead = Number(aheadMatch[1]);
			if (behindMatch) behind = Number(behindMatch[1]);
			continue;
		}
		if (!line.startsWith("!!")) dirty++;
	}

	return { dirty, ahead, behind };
}

function joinPowerline(segments: PowerlineSegment[], theme: Theme): string {
	if (segments.length === 0) return "";
	let out = "";
	for (let i = 0; i < segments.length; i++) {
		const segment = segments[i];
		out += theme.style(` ${segment.text} `, {
			fg: segment.fg,
			bg: segment.bg,
			...(segment.bold ? { bold: true } : {}),
		});
		const previousBg = theme.colors[segment.bg];
		const next = segments[i + 1];
		if (next) {
			out += theme.style(POWERLINE_ARROW, {
				fg: previousBg,
				bg: theme.colors[next.bg],
			});
		} else {
			out += theme.style(POWERLINE_ARROW, { fg: previousBg });
		}
	}
	return out;
}

const FOOTER_MODES: readonly FooterMode[] = ["full", "compact", "builtin"];

function isFooterMode(value: unknown): value is FooterMode {
	return typeof value === "string" && (FOOTER_MODES as readonly string[]).includes(value);
}

function statusBarConfigPath(): string {
	return join(getAgentDir(), "status-bar.json");
}

function loadDefaultMode(): FooterMode {
	try {
		const parsed = JSON.parse(fs.readFileSync(statusBarConfigPath(), "utf8"));
		if (parsed && typeof parsed === "object" && isFooterMode(parsed.mode)) {
			return parsed.mode;
		}
	} catch {
		// Missing or malformed config: fall back to the built-in default.
	}
	return "full";
}

function saveDefaultMode(mode: FooterMode): string {
	const path = statusBarConfigPath();
	fs.mkdirSync(dirname(path), { recursive: true });
	let existing: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(fs.readFileSync(path, "utf8"));
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			existing = parsed as Record<string, unknown>;
		}
	} catch {
		// Start a fresh config file.
	}
	fs.writeFileSync(path, JSON.stringify({ ...existing, mode }, null, 2) + "\n", "utf8");
	return path;
}

type PillFg = ThemeColor | Color;
type PillBg = ThemeBg | Color;

function renderPill(
	text: string,
	fg: PillFg,
	bg: PillBg,
	theme: Theme,
	bold = false,
	flatLeft = false,
	flatRight = false,
): string {
	const bgColor = typeof bg === "string" ? theme.colors[bg] : bg;
	const leftCap = flatLeft ? "" : theme.style(PILL_LEFT, { fg: bgColor });
	const rightCap = flatRight ? "" : theme.style(PILL_RIGHT, { fg: bgColor });
	return (
		leftCap +
		theme.style(`${text}`, { fg, bg, ...(bold ? { bold: true } : {}) }) +
		rightCap
	);
}

function renderContextPill(
	width: number,
	percent: number | null,
	contextWindow: number,
	theme: Theme,
	flatRight = true,
): string {
	if (width <= 0) return "";
	const bg: Color =
		percent === null
			? COMPACT_BG.contextWarn
			: percent >= 90
				? COMPACT_BG.contextError
				: percent >= 70
					? COMPACT_BG.contextWarn
					: COMPACT_BG.contextOk;
	const pctText = percent === null ? "?" : `${percent.toFixed(1)}%`;
	const windowText = contextWindow > 0 ? `/${formatTokens(contextWindow)}` : "";
	const fullInfo = `${pctText}${windowText}`;
	const info = width >= visibleWidth(fullInfo) + 6 ? fullInfo : pctText;
	const rightCapWidth = flatRight ? 0 : 1;

	// Layout: [left cap] [space bar...] [space info space] [right cap?]
	const barWidth = width - visibleWidth(info) - 4 - rightCapWidth;
	if (barWidth < 1) {
		const available = Math.max(0, width - 3 - rightCapWidth);
		const label = truncateToWidth(info, available, "");
		const padded = label + " ".repeat(Math.max(0, available - visibleWidth(label)));
		return (
			theme.style(PILL_LEFT, { fg: bg }) +
			theme.style(` ${padded} `, { fg: COMPACT_INK, bg }) +
			(flatRight ? "" : theme.style(PILL_RIGHT, { fg: bg }))
		);
	}

	const filled =
		percent === null
			? 0
			: Math.max(0, Math.min(barWidth, Math.round((percent / 100) * barWidth)));
	const empty = barWidth - filled;
	const textStyle = { fg: COMPACT_INK, bg };
	const trackStyle = { fg: COMPACT_TRACK, bg };
	return (
		theme.style(PILL_LEFT, { fg: bg }) +
		theme.style(` ${"●".repeat(filled)}`, textStyle) +
		theme.style("·".repeat(empty), trackStyle) +
		theme.style(` ${info} `, textStyle) +
		(flatRight ? "" : theme.style(PILL_RIGHT, { fg: bg }))
	);
}

function fitLeftRight(left: string, right: string, width: number, theme: Theme): string {
	if (width <= 0) return "";
	const rightWidth = visibleWidth(right);
	const leftWidth = visibleWidth(left);
	const gap = 2;

	if (leftWidth + gap + rightWidth <= width) {
		return left + " ".repeat(width - leftWidth - rightWidth) + right;
	}

	const availableLeft = width - rightWidth - gap;
	if (availableLeft >= 10) {
		const clipped = truncateToWidth(left, availableLeft, theme.fg("dim", "…"));
		const clippedWidth = visibleWidth(clipped);
		if (clippedWidth + gap + rightWidth <= width) {
			return clipped + " ".repeat(width - clippedWidth - rightWidth) + right;
		}
	}

	if (leftWidth <= width) return left + " ".repeat(width - leftWidth);
	return truncateToWidth(left, width, theme.fg("dim", "…"));
}

function joinFitted(
	required: string[],
	optional: OptionalPart[],
	width: number,
	separator: string,
	theme: Theme,
): string {
	const kept = [...optional];
	const build = () => [...required, ...kept.map((part) => part.text)].join(separator);

	while (kept.length > 0 && visibleWidth(build()) > width) {
		let dropIndex = 0;
		for (let i = 1; i < kept.length; i++) {
			if (kept[i].priority < kept[dropIndex].priority) dropIndex = i;
		}
		kept.splice(dropIndex, 1);
	}

	const line = build();
	if (visibleWidth(line) <= width) return line;
	return truncateToWidth(line, width, theme.fg("dim", "…"));
}

class RiceFooter implements Component {
	private stats: FooterStats | undefined;
	private git: GitInfo | undefined;
	private gitLoading = false;
	private gitAgain = false;
	private branchUnsub: () => void = () => {};
	private clockTimer: ReturnType<typeof setTimeout> | undefined;
	private pollTimer: ReturnType<typeof setInterval> | undefined;
	private disposed = false;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly footerData: ReadonlyFooterDataProvider,
		private readonly ctx: ExtensionContext,
		private readonly getMode: () => FooterMode,
	) {
		this.branchUnsub = footerData.onBranchChange(() => {
			this.requestRender();
			this.refreshGit();
		});
		this.refreshGit();
		this.scheduleClock();
		this.pollTimer = setInterval(() => this.refreshGit(), 10000);
		(this.pollTimer as { unref?: () => void }).unref?.();
	}

	invalidate(): void {
		// Styling is rebuilt every render from the live theme proxy, so nothing to clear.
	}

	requestRender(): void {
		if (!this.disposed) this.tui.requestRender();
	}

	pokeGit(): void {
		this.refreshGit();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.branchUnsub();
		if (this.clockTimer) {
			clearTimeout(this.clockTimer);
			this.clockTimer = undefined;
		}
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = undefined;
		}
	}

	private scheduleClock(): void {
		if (this.disposed) return;
		const now = new Date();
		const msToNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50;
		this.clockTimer = setTimeout(() => {
			this.clockTimer = undefined;
			this.requestRender();
			this.scheduleClock();
		}, Math.max(250, msToNextMinute));
		(this.clockTimer as { unref?: () => void }).unref?.();
	}

	private refreshGit(): void {
		if (this.disposed) return;
		if (!this.footerData.getGitBranch()) {
			if (this.git !== undefined) {
				this.git = undefined;
				this.requestRender();
			}
			return;
		}
		if (this.gitLoading) {
			this.gitAgain = true;
			return;
		}

		this.gitLoading = true;
		const cwd = this.ctx.sessionManager.getCwd();
		execFile(
			"git",
			["--no-optional-locks", "-C", cwd, "status", "--porcelain=v1", "--branch"],
			{ encoding: "utf8", timeout: 2000, maxBuffer: 1024 * 1024 },
			(error, stdout) => {
				this.gitLoading = false;
				if (this.disposed) return;
				if (error) {
					if (this.git !== undefined) {
						this.git = undefined;
						this.requestRender();
					}
				} else {
					const next = parseGitStatus(stdout);
					const prev = this.git;
					if (
						!prev ||
						prev.dirty !== next.dirty ||
						prev.ahead !== next.ahead ||
						prev.behind !== next.behind
					) {
						this.git = next;
						this.requestRender();
					}
				}
				if (this.gitAgain) {
					this.gitAgain = false;
					this.refreshGit();
				}
			},
		);
	}

	private getStats(): FooterStats {
		const session = this.ctx.sessionManager;
		const model = this.ctx.model;
		const key = `${session.getSessionId()}|${session.getLeafId()}|${model?.provider ?? ""}|${model?.id ?? ""}`;
		if (this.stats?.key === key) return this.stats;

		let input = 0;
		let output = 0;
		let cacheRead = 0;
		let cacheWrite = 0;
		let cost = 0;
		let cacheHitRate: number | undefined;

		for (const entry of session.getEntries()) {
			let usage: any;
			if (entry.type === "usage") {
				usage = entry.usage;
			} else if (entry.type === "message") {
				const message: any = entry.message;
				if (message.role === "assistant") {
					usage = message.usage;
					if (usage) {
						const prompt =
							(usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
						cacheHitRate =
							prompt > 0 ? ((usage.cacheRead ?? 0) / prompt) * 100 : undefined;
					}
				} else if (message.role === "toolResult" && message.usage) {
					usage = message.usage;
				}
			} else if (
				(entry.type === "branch_summary" || entry.type === "compaction") &&
				(entry as any).usage
			) {
				usage = (entry as any).usage;
			}

			if (usage) {
				input += usage.input ?? 0;
				output += usage.output ?? 0;
				cacheRead += usage.cacheRead ?? 0;
				cacheWrite += usage.cacheWrite ?? 0;
				cost += usage.cost?.total ?? 0;
			}
		}

		this.stats = {
			key,
			input,
			output,
			cacheRead,
			cacheWrite,
			cost,
			cacheHitRate,
			contextUsage: this.ctx.getContextUsage(),
		};
		return this.stats;
	}

	private branchLabel(branch: string): { text: string; dirty: boolean; detached: boolean } {
		const git = this.git;
		let extras = "";
		if (git) {
			if (git.dirty) extras += ` ±${git.dirty}`;
			if (git.ahead) extras += ` ↑${git.ahead}`;
			if (git.behind) extras += ` ↓${git.behind}`;
		}
		const detached = branch === "detached";
		const dirty = git ? git.dirty > 0 || git.ahead > 0 || git.behind > 0 : false;
		return {
			text: `${GIT_BRANCH_GLYPH} ${detached ? "detached" : branch}${extras}`,
			dirty,
			detached,
		};
	}

	private renderStatuses(width: number): string | undefined {
		const statuses = this.footerData.getExtensionStatuses();
		if (statuses.size === 0) return undefined;
		const theme = this.theme;
		const joined = [...statuses.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([, text]) => sanitizeStatusText(text))
			.join(theme.fg("dim", " │ "));
		const line = theme.fg("accent", "▸ ") + joined;
		return truncateToWidth(line, width, theme.fg("dim", "…"));
	}

	private renderFull(width: number): string[] {
		const theme = this.theme;
		const stats = this.getStats();
		const model = this.ctx.model;
		const home = process.env.HOME || process.env.USERPROFILE;
		const cwd = formatCwd(this.ctx.sessionManager.getCwd(), home);

		// Row 1: path, git branch, session name ... clock
		const row1: PowerlineSegment[] = [{ text: cwd, fg: "text", bg: "selectedBg", bold: true }];

		const branch = this.footerData.getGitBranch();
		if (branch) {
			const label = this.branchLabel(branch);
			row1.push({
				text: label.text,
				fg: "text",
				bg: label.dirty || label.detached ? "toolPendingBg" : "toolSuccessBg",
			});
		}

		const sessionName = this.ctx.sessionManager.getSessionName();
		if (sessionName) {
			row1.push({ text: `◆ ${sessionName}`, fg: "text", bg: "customMessageBg" });
		}

		const clockGlyph = theme.fg("dim", "◷ ");
		const clock = clockGlyph + theme.style(formatClock(new Date()), { fg: "accent", bold: true });
		const line1 = fitLeftRight(joinPowerline(row1, theme), clock, width, theme);

		// Row 2: powerline (model, thinking, context gauge) + stat counters
		const providerCount = this.footerData.getAvailableProviderCount();
		const modelId = model?.id ?? "no-model";
		const modelLabel = model && providerCount > 1 ? `${model.provider}/${modelId}` : modelId;
		const row2: PowerlineSegment[] = [
			{ text: `◈ ${modelLabel}`, fg: "accent", bg: "selectedBg", bold: true },
		];

		if (model?.reasoning) {
			const level = this.ctx.thinkingLevel ?? "off";
			const glyph = THINKING_GLYPHS[level] ?? "◈";
			row2.push({ text: `${glyph} ${level}`, fg: "text", bg: "customMessageBg" });
		}

		const contextWindow = stats.contextUsage?.contextWindow ?? model?.contextWindow ?? 0;
		const percent = stats.contextUsage?.percent ?? null;
		const blocks = 10;
		const filled =
			percent === null
				? 0
				: Math.max(0, Math.min(blocks, Math.round((percent / 100) * blocks)));
		const gauge = "█".repeat(filled) + "░".repeat(blocks - filled);
		const pctText = percent === null ? "?" : `${percent.toFixed(1)}%`;
		const windowText = contextWindow > 0 ? ` / ${formatTokens(contextWindow)}` : "";
		const warnGlyph = percent !== null && percent >= 70 ? "⚠ " : "";
		const contextBg: ThemeBg =
			percent === null
				? "toolPendingBg"
				: percent >= 90
					? "toolErrorBg"
					: percent >= 70
						? "toolPendingBg"
						: "toolSuccessBg";
		row2.push({
			text: `${warnGlyph}${gauge} ${pctText}${windowText}`,
			fg: "text",
			bg: contextBg,
		});

		const core = joinPowerline(row2, theme);
		const separator = theme.fg("dim", " · ");
		const optional: OptionalPart[] = [];

		if (stats.input) {
			optional.push({
				text: theme.style(`↑${formatTokens(stats.input)}`, { fg: "accent" }),
				priority: 8,
			});
		}
		if (stats.output) {
			optional.push({
				text: theme.style(`↓${formatTokens(stats.output)}`, { fg: "success" }),
				priority: 8,
			});
		}
		if (stats.cacheRead) {
			optional.push({
				text: theme.style(`R${formatTokens(stats.cacheRead)}`, { fg: "muted" }),
				priority: 5,
			});
		}
		if (stats.cacheWrite) {
			optional.push({
				text: theme.style(`W${formatTokens(stats.cacheWrite)}`, { fg: "warning" }),
				priority: 3,
			});
		}
		if (stats.cacheHitRate !== undefined) {
			optional.push({
				text: theme.style(`CH${stats.cacheHitRate.toFixed(0)}%`, { fg: "mdLink" }),
				priority: 6,
			});
		}
		if (stats.cost > 0) {
			optional.push({
				text: theme.style(`$${stats.cost.toFixed(4)}`, { fg: "warning", bold: true }),
				priority: 9,
			});
		}

		const line2 = joinFitted([core], optional, width, separator, theme);

		const lines = [line1, line2];
		const statusLine = this.renderStatuses(width);
		if (statusLine) lines.push(statusLine);
		return lines;
	}

	private renderCompact(width: number): string[] {
		const theme = this.theme;
		const stats = this.getStats();
		const model = this.ctx.model;
		const home = process.env.HOME || process.env.USERPROFILE;
		const cwd = formatCwd(this.ctx.sessionManager.getCwd(), home);

		const required = [renderPill(cwd, COMPACT_INK, COMPACT_BG.cwd, theme, false, true)];
		const parts: OptionalPart[] = [];

		const branch = this.footerData.getGitBranch();
		if (branch) {
			const label = this.branchLabel(branch);
			parts.push({
				text: renderPill(
					label.text,
					COMPACT_INK,
					label.dirty || label.detached ? COMPACT_BG.gitDirty : COMPACT_BG.gitClean,
					theme,
				),
				priority: 80,
			});
		}

		const modelId = model?.id ?? "no-model";
		const level = this.ctx.thinkingLevel ?? "off";
		const modelLabel = model?.reasoning
			? `${ICON_MODEL} ${modelId}/${level}`
			: `${ICON_MODEL} ${modelId}`;
		parts.push({
			text: renderPill(modelLabel, COMPACT_INK, COMPACT_BG.model, theme),
			priority: 95,
		});

		const sessionName = this.ctx.sessionManager.getSessionName();
		if (sessionName) {
			parts.push({
				text: renderPill(`${ICON_TAG} ${sessionName}`, COMPACT_INK, COMPACT_BG.session, theme),
				priority: 50,
			});
		}

		const percent = stats.contextUsage?.percent ?? null;
		const contextWindow = stats.contextUsage?.contextWindow ?? model?.contextWindow ?? 0;
		const minContextWidth = 20;
		const separatorWidth = 1;
		const costPill =
			stats.cost > 0
				? renderPill(
						`${ICON_COST} ${stats.cost.toFixed(4)}`,
						COMPACT_INK,
						COMPACT_BG.cost,
						theme,
						false,
						false,
						true,
					)
				: "";
		const costWidth = costPill ? visibleWidth(costPill) : 0;
		const trailingWidth = costPill ? costWidth + separatorWidth : 0;
		const leftBudget = Math.max(0, width - minContextWidth - separatorWidth - trailingWidth);
		const left = joinFitted(required, parts, leftBudget, " ", theme);
		const leftWidth = visibleWidth(left);
		let line1: string;
		if (leftWidth === 0) {
			const contextWidth = Math.max(0, width - trailingWidth);
			const contextPill = renderContextPill(contextWidth, percent, contextWindow, theme, !costPill);
			line1 = [contextPill, costPill].filter(Boolean).join(" ");
		} else {
			const contextWidth = Math.max(0, width - leftWidth - separatorWidth - trailingWidth);
			const contextPill = renderContextPill(contextWidth, percent, contextWindow, theme, !costPill);
			line1 = [left, contextPill, costPill].filter(Boolean).join(" ");
		}

		const lines = [line1];
		const statusLine = this.renderStatuses(width);
		if (statusLine) lines.push(statusLine);
		return lines;
	}

	render(width: number): string[] {
		if (width <= 0) return [];
		if (this.getMode() === "compact") return this.renderCompact(width);
		return this.renderFull(width);
	}
}

export default function statusBarExtension(pi: ExtensionAPI): void {
	let defaultMode: FooterMode = loadDefaultMode();
	let mode: FooterMode = defaultMode;
	let active: RiceFooter | undefined;

	const install = (ctx: ExtensionContext): void => {
		if (mode === "builtin") {
			ctx.ui.setFooter(undefined);
			active = undefined;
			return;
		}
		ctx.ui.setFooter((tui, theme, footerData) => {
			const footer = new RiceFooter(tui, theme, footerData, ctx, () => mode);
			active = footer;
			return footer;
		});
	};

	const requestRender = (): void => {
		active?.requestRender();
	};

	const refreshGitSoon = (): void => {
		active?.requestRender();
		// The footer's own poll refreshes git state; poke it sooner after edits.
		active?.pokeGit();
	};

	const parseMode = (value: string): FooterMode | undefined => {
		const cleaned = value.trim().toLowerCase();
		if (cleaned === "off") return "builtin";
		if (cleaned === "on") return "full";
		return isFooterMode(cleaned) ? cleaned : undefined;
	};

	const applyMode = (ctx: ExtensionContext): void => {
		if (mode === "builtin") {
			ctx.ui.setFooter(undefined);
			active?.dispose();
			active = undefined;
		} else if (!active) {
			install(ctx);
		} else {
			active.requestRender();
		}
	};

	pi.registerCommand("statusbar", {
		description: "Switch status bar style: full, compact, builtin; use 'default <mode>' to persist",
		handler: async (args, ctx) => {
			const tokens = args.trim().toLowerCase().split(/\s+/).filter(Boolean);

			if (tokens[0] === "default") {
				if (tokens.length === 1) {
					ctx.ui.notify(`Default status bar: ${defaultMode} (${statusBarConfigPath()})`, "info");
					return;
				}
				const next = tokens.length === 2 ? parseMode(tokens[1]) : undefined;
				if (!next) {
					ctx.ui.notify("Usage: /statusbar default [full|compact|builtin]", "warning");
					return;
				}
				try {
					const path = saveDefaultMode(next);
					defaultMode = next;
					mode = next;
					applyMode(ctx);
					ctx.ui.notify(`Default status bar: ${next} (saved to ${path})`, "info");
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					ctx.ui.notify(`Could not save status bar default: ${message}`, "error");
				}
				return;
			}

			let next: FooterMode;
			if (tokens.length === 0) {
				next = mode === "full" ? "compact" : mode === "compact" ? "builtin" : "full";
			} else if (tokens.length === 1 && parseMode(tokens[0])) {
				next = parseMode(tokens[0])!;
			} else {
				ctx.ui.notify("Usage: /statusbar [full|compact|builtin] | /statusbar default [mode]", "warning");
				return;
			}

			mode = next;
			applyMode(ctx);
			ctx.ui.notify(`Status bar: ${mode}`, "info");
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		if (mode === "builtin") {
			active?.dispose();
			active = undefined;
			ctx.ui.setFooter(undefined);
			return;
		}
		install(ctx);
	});

	pi.on("session_shutdown", async () => {
		active?.dispose();
		active = undefined;
	});

	pi.on("model_select", requestRender);
	pi.on("thinking_level_select", requestRender);
	pi.on("session_info_changed", requestRender);
	pi.on("session_compact", requestRender);
	pi.on("session_tree", requestRender);
	pi.on("message_end", requestRender);
	pi.on("agent_start", requestRender);
	pi.on("agent_end", refreshGitSoon);
	pi.on("turn_start", requestRender);
	pi.on("turn_end", refreshGitSoon);
	pi.on("tool_execution_start", requestRender);
	pi.on("tool_execution_end", refreshGitSoon);
	pi.on("user_bash", refreshGitSoon);
}
