import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import { footerLabels, readLocale } from "./labels.ts";
import type { QuotaStore } from "./quota.ts";
import { formatTokens, renderQuotaLine } from "./render.ts";
import type { UsageSummary } from "./usage.ts";
import { summarizeUsage } from "./usage.ts";

interface CachedStats extends UsageSummary {
	entryCount: number;
	sessionId: string;
	leafId: string | undefined;
	modelId: string | undefined;
}

function formatCwd(cwd: string): string {
	const home = process.env.HOME || process.env.USERPROFILE;
	if (!home) return cwd;
	const resolvedCwd = resolve(cwd);
	const resolvedHome = resolve(home);
	const relativeToHome = relative(resolvedHome, resolvedCwd);
	const insideHome =
		relativeToHome === "" || (relativeToHome !== ".." && !relativeToHome.startsWith(`..${sep}`) && !isAbsolute(relativeToHome));
	if (!insideHome) return cwd;
	return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
}

function sanitizeStatus(text: string): string {
	return text
		.replace(/[\r\n\t]/g, " ")
		.replace(/ +/g, " ")
		.trim();
}

export class QuotaFooter implements Component {
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly footerData: ReadonlyFooterDataProvider;
	private readonly ctx: ExtensionContext;
	private readonly store: QuotaStore;
	private readonly isAutoCompactEnabled: () => boolean;
	private readonly requestRender: () => void;
	private readonly unsubscribeBranch: () => void;
	private stats: CachedStats | undefined;

	constructor(
		tui: TUI,
		theme: Theme,
		footerData: ReadonlyFooterDataProvider,
		ctx: ExtensionContext,
		store: QuotaStore,
		isAutoCompactEnabled: () => boolean,
	) {
		this.tui = tui;
		this.theme = theme;
		this.footerData = footerData;
		this.ctx = ctx;
		this.store = store;
		this.isAutoCompactEnabled = isAutoCompactEnabled;
		this.requestRender = () => this.tui.requestRender();
		this.unsubscribeBranch = footerData.onBranchChange(this.requestRender);
		store.setChangeHandler(this.requestRender);
	}

	invalidate(): void {
		this.stats = undefined;
	}

	dispose(): void {
		this.unsubscribeBranch();
		this.store.clearChangeHandler(this.requestRender);
	}

	private computeStats(): CachedStats {
		const sessionManager = this.ctx.sessionManager;
		const entries = sessionManager.getEntries();
		const sessionId = sessionManager.getSessionId();
		const leafId = sessionManager.getLeafId() ?? undefined;
		const modelId = this.ctx.model?.id;
		const cached = this.stats;
		if (
			cached &&
			cached.entryCount === entries.length &&
			cached.sessionId === sessionId &&
			cached.leafId === leafId &&
			cached.modelId === modelId
		) {
			return cached;
		}
		const summary = summarizeUsage(entries);
		const next: CachedStats = {
			entryCount: entries.length,
			sessionId,
			leafId,
			modelId,
			totals: summary.totals,
			cacheHitRate: summary.cacheHitRate,
		};
		this.stats = next;
		return next;
	}

	render(width: number): string[] {
		const theme = this.theme;
		const model = this.ctx.model;
		const stats = this.computeStats();
		const totals = stats.totals;

		let pwd = formatCwd(this.ctx.sessionManager.getCwd());
		const branch = this.footerData.getGitBranch();
		if (branch) pwd = `${pwd} (${branch})`;
		const sessionName = this.ctx.sessionManager.getSessionName();
		if (sessionName) pwd = `${pwd} • ${sessionName}`;

		const contextUsage = this.ctx.getContextUsage();
		const contextWindow = contextUsage?.contextWindow ?? model?.contextWindow ?? 0;
		const contextPercent = contextUsage?.percent;
		const labels = footerLabels(readLocale());
		const contextValue =
			contextPercent === null || contextPercent === undefined
				? `?/${formatTokens(contextWindow)}`
				: `${contextPercent.toFixed(1)}%/${formatTokens(contextWindow)}`;
		const autoCompact = this.isAutoCompactEnabled();
		const autoSuffix = autoCompact ? labels.autoCompact : "";
		const contextText = labels.context ? `${labels.context} ${contextValue}${autoSuffix}` : `${contextValue}${autoSuffix}`;
		const contextPart =
			contextPercent !== null && contextPercent !== undefined && contextPercent > 90
				? theme.fg("error", contextText)
				: contextPercent !== null && contextPercent !== undefined && contextPercent > 70
					? theme.fg("warning", contextText)
					: theme.fg("dim", contextText);

		const separator = labels.input.length > 1 || labels.output.length > 1 ? " " : "";
		const parts: string[] = [];
		if (totals.input) parts.push(`${labels.input}${separator}${formatTokens(totals.input)}`);
		if (totals.output) parts.push(`${labels.output}${separator}${formatTokens(totals.output)}`);
		if (totals.cacheRead) parts.push(`${labels.cacheRead}${separator}${formatTokens(totals.cacheRead)}`);
		if (totals.cacheWrite) parts.push(`${labels.cacheWrite}${separator}${formatTokens(totals.cacheWrite)}`);
		if ((totals.cacheRead > 0 || totals.cacheWrite > 0) && stats.cacheHitRate !== undefined) {
			parts.push(`${labels.cacheHit}${separator}${stats.cacheHitRate.toFixed(1)}%`);
		}
		const usingSubscription =
			model !== undefined &&
			(model.provider === "kimi-coding" || (model !== undefined && this.ctx.modelRegistry.isUsingOAuth(model)));
		if (totals.cost || usingSubscription) {
			const costText = `$${totals.cost.toFixed(3)}${usingSubscription ? ` (${labels.subscription})` : ""}`;
			parts.push(labels.cost ? `${labels.cost} ${costText}` : costText);
		}
		const prefix = parts.join(" ");
		const prefixWidth = prefix ? visibleWidth(prefix) + 1 : 0;
		const leftWidth = prefixWidth + visibleWidth(contextPart);

		let right = model?.id || "no-model";
		if (model?.reasoning) {
			const thinkingLevel = this.ctx.thinkingLevel || "off";
			const label = labels.thinkingLevels[thinkingLevel];
			if (thinkingLevel === "off") {
				right = `${right} • ${labels.thinkingOff}`;
			} else {
				right = `${right} • ${label ?? thinkingLevel}`;
			}
		}
		if (model && this.footerData.getAvailableProviderCount() > 1) {
			const withProvider = `(${model.provider}) ${right}`;
			if (leftWidth + 2 + visibleWidth(withProvider) <= width) right = withProvider;
		}

		const styledPrefix = prefix ? `${theme.fg("dim", prefix)} ` : "";
		const rightWidth = visibleWidth(right);
		let statsLine: string;
		if (leftWidth + 2 + rightWidth <= width) {
			const padding = " ".repeat(Math.max(0, width - leftWidth - rightWidth));
			statsLine = `${styledPrefix}${contextPart}${padding}${theme.fg("dim", right)}`;
		} else {
			const availableForRight = width - leftWidth - 2;
			if (availableForRight > 0) {
				const truncatedRight = truncateToWidth(right, availableForRight, "");
				const padding = " ".repeat(Math.max(0, width - leftWidth - visibleWidth(truncatedRight)));
				statsLine = `${styledPrefix}${contextPart}${padding}${theme.fg("dim", truncatedRight)}`;
			} else {
				statsLine = `${styledPrefix}${contextPart}`;
			}
		}

		const lines = [truncateToWidth(theme.fg("dim", pwd), width, theme.fg("dim", "...")), statsLine];

		const quotaLine = renderQuotaLine(this.store.getState(), theme, width, visibleWidth);
		if (quotaLine) {
			const padding = " ".repeat(Math.max(0, width - visibleWidth(quotaLine)));
			lines.push(padding + quotaLine);
		}

		const statuses = this.footerData.getExtensionStatuses();
		if (statuses.size > 0) {
			const text = Array.from(statuses.entries())
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([, value]) => sanitizeStatus(value))
				.filter((value) => value.length > 0)
				.join(" ");
			if (text) lines.push(truncateToWidth(text, width, theme.fg("dim", "...")));
		}

		return lines;
	}
}
