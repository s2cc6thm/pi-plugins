import type { QuotaBalance, QuotaState, QuotaWindow, WindowKey } from "./quota.ts";
import { providerLabel, WINDOW_ORDER } from "./quota.ts";

export type QuotaColor = "dim" | "muted" | "accent" | "success" | "warning" | "error" | "text";

export interface ThemeLike {
	fg(color: QuotaColor, text: string): string;
}

export const WINDOW_COMPACT_LABELS: Record<WindowKey, string> = {
	rolling: "5h",
	weekly: "7d",
	monthly: "30d",
};

export const WINDOW_FULL_LABELS: Record<WindowKey, string> = {
	rolling: "滚动 5h",
	weekly: "本周 7d",
	monthly: "本月 30d",
};

export const RESET_ICON = "⏳";

const WARNING_PERCENT = 80;
const CRITICAL_PERCENT = 90;
const LOW_BALANCE = 1;

export function formatPercent(percent: number): string {
	return `${Math.round(percent)}%`;
}

export function percentColor(window: QuotaWindow): QuotaColor {
	if (window.rateLimited || window.percent >= CRITICAL_PERCENT) return "error";
	if (window.percent >= WARNING_PERCENT) return "warning";
	return "success";
}

export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
	const total = Math.floor(seconds);
	if (total < 60) return `${total}s`;
	const minutes = Math.floor(total / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
	const days = Math.floor(hours / 24);
	return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}

export function formatReset(resetsAt: number | undefined, now: number): string | undefined {
	if (resetsAt === undefined) return undefined;
	const seconds = Math.round((resetsAt - now) / 1000);
	if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
	return formatDuration(seconds);
}

export function formatClock(timestamp: number): string {
	const date = new Date(timestamp);
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDateTime(timestamp: number): string {
	const date = new Date(timestamp);
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
}

export function formatAmount(amount: number): string {
	const sign = amount < 0 ? "-" : "";
	return `${sign}${Math.abs(amount).toFixed(2)}`;
}

export function formatBalance(balance: QuotaBalance): string {
	const symbol = balance.currency === "CNY" ? "¥" : balance.currency === "USD" ? "$" : `${balance.currency} `;
	return `${symbol}${formatAmount(balance.amount)}`;
}

export function balanceColor(balance: QuotaBalance): QuotaColor {
	if (!balance.available || balance.amount <= 0) return "error";
	if (balance.amount <= LOW_BALANCE) return "warning";
	return "success";
}

export function padRight(text: string, columns: number, measure: (text: string) => number): string {
	const padding = columns - measure(text);
	return padding > 0 ? text + " ".repeat(padding) : text;
}

function windowChip(window: QuotaWindow, theme: ThemeLike, now: number, withReset: boolean): string {
	const label = theme.fg("dim", WINDOW_COMPACT_LABELS[window.key]);
	const percent = theme.fg(percentColor(window), formatPercent(window.percent));
	const reset = withReset ? formatReset(window.resetsAt, now) : undefined;
	return reset ? `${label} ${percent} ${theme.fg("dim", `${RESET_ICON}${reset}`)}` : `${label} ${percent}`;
}

function balanceChip(balance: QuotaBalance, theme: ThemeLike): string {
	return theme.fg(balanceColor(balance), `余额 ${formatBalance(balance)}`);
}

function worstWindow(windows: QuotaWindow[]): QuotaWindow | undefined {
	let worst: QuotaWindow | undefined;
	for (const window of windows) {
		if (!worst) {
			worst = window;
			continue;
		}
		if (window.rateLimited && !worst.rateLimited) {
			worst = window;
			continue;
		}
		if (!window.rateLimited && worst.rateLimited) continue;
		if (window.percent > worst.percent) worst = window;
	}
	return worst;
}

export function renderQuotaLine(
	state: QuotaState,
	theme: ThemeLike,
	width: number,
	measure: (text: string) => number,
	now: number = Date.now(),
): string {
	const snapshot = state.snapshot;
	if (!snapshot) {
		if (!state.failure) return "";
		const text = `${theme.fg("warning", `${providerLabel(state.failure.provider)} 额度不可用`)} ${theme.fg("dim", "/quota")}`;
		return measure(text) <= width ? text : "";
	}
	const separator = theme.fg("dim", " · ");
	const label = theme.fg("dim", snapshot.displayName);
	const stale = state.failure ? `${theme.fg("warning", "!")} ` : "";
	const balance = snapshot.balance ? balanceChip(snapshot.balance, theme) : undefined;
	const timed = snapshot.windows.map((window) => windowChip(window, theme, now, true));
	const untimed = snapshot.windows.map((window) => windowChip(window, theme, now, false));
	const worst = worstWindow(snapshot.windows);

	const variants: string[] = [];
	const addVariant = (parts: Array<string | undefined>) => {
		const filtered = parts.filter((part): part is string => typeof part === "string" && part.length > 0);
		if (filtered.length === 0) return;
		const candidate = stale + filtered.join(separator);
		if (!variants.includes(candidate)) variants.push(candidate);
	};

	addVariant([label, ...timed, balance]);
	addVariant([label, ...untimed, balance]);
	addVariant([label, worst ? windowChip(worst, theme, now, true) : undefined]);
	addVariant([label, worst ? windowChip(worst, theme, now, false) : undefined]);

	for (const variant of variants) {
		if (measure(variant) <= width) return variant;
	}
	return "";
}

export interface DetailSessionUsage {
	input: number;
	output: number;
	cost: number;
}

export interface DetailExtras {
	provider: string | undefined;
	modelId: string | undefined;
	session: DetailSessionUsage | undefined;
	refreshSeconds: number;
}

export function detailLines(
	state: QuotaState,
	theme: ThemeLike,
	now: number,
	extras: DetailExtras,
	measure: (text: string) => number = (text) => text.length,
): string[] {
	const lines: string[] = [];
	const provider = state.snapshot?.provider ?? state.failure?.provider ?? extras.provider;
	const title = provider ? `额度用量 · ${providerLabel(provider)}` : "额度用量";
	lines.push(theme.fg("accent", title));
	const target = [provider, extras.modelId].filter(Boolean).join(" / ");
	if (target) lines.push(theme.fg("dim", target));
	lines.push("");

	const snapshot = state.snapshot;
	if (snapshot && snapshot.windows.length > 0) {
		const labelWidth = 10;
		for (const key of WINDOW_ORDER) {
			const window = snapshot.windows.find((candidate) => candidate.key === key);
			if (!window) continue;
			const used = theme.fg(percentColor(window), formatPercent(window.percent));
			const remaining = theme.fg(percentColor(window), formatPercent(100 - window.percent));
			const reset = formatReset(window.resetsAt, now);
			const suffix = window.rateLimited
				? theme.fg("error", "已限流")
				: reset === undefined
					? theme.fg("dim", "重置时间未知")
					: theme.fg("dim", `${RESET_ICON}${reset} 后重置`);
			lines.push(
				`${padRight(WINDOW_FULL_LABELS[window.key], labelWidth, measure)}已用 ${used}   剩余 ${remaining}   ${suffix}`,
			);
		}
	}

	if (snapshot?.balance) {
		if (snapshot.windows.length > 0) lines.push("");
		const balance = snapshot.balance;
		const status = balance.available ? "" : theme.fg("error", " · 不可用");
		lines.push(`余额 ${theme.fg(balanceColor(balance), formatBalance(balance))}${theme.fg("dim", ` ${balance.currency}`)}${status}`);
		const parts: string[] = [];
		if (balance.granted !== undefined) parts.push(`赠送 ${formatAmount(balance.granted)}`);
		if (balance.toppedUp !== undefined) parts.push(`充值 ${formatAmount(balance.toppedUp)}`);
		if (parts.length > 0) lines.push(theme.fg("dim", parts.join(" · ")));
	}

	if (state.failure) {
		if (snapshot) {
			lines.push("");
			lines.push(theme.fg("warning", `刷新失败：${state.failure.message}`));
			if (snapshot) lines.push(theme.fg("dim", `显示的是 ${formatClock(snapshot.fetchedAt)} 的数据`));
		} else {
			lines.push(theme.fg("warning", `查询失败：${state.failure.message}`));
			lines.push(theme.fg("dim", `错误码 ${state.failure.code}`));
		}
	}

	if (!snapshot && !state.failure) {
		lines.push(theme.fg("dim", "正在获取额度…"));
	}

	const session = extras.session;
	if (session && session.cost > 0) {
		lines.push("");
		lines.push(
			theme.fg("dim", `本会话 ↑${formatTokens(session.input)} ↓${formatTokens(session.output)} · $${session.cost.toFixed(3)}`),
		);
	}

	lines.push("");
	const footerParts: string[] = [];
	if (snapshot) footerParts.push(`更新于 ${formatClock(snapshot.fetchedAt)}`);
	footerParts.push(`${extras.refreshSeconds} 秒内不重复查询`);
	footerParts.push("esc 关闭");
	lines.push(theme.fg("dim", footerParts.join(" · ")));
	return lines;
}
