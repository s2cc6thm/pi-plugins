import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

interface CnEntry {
	source: string;
	zh: string;
}

interface CnStats {
	mapEntries?: number;
	applied?: number;
	missing?: string[];
	files?: Array<{ file: string; applied: number }>;
	piVersion?: string;
	disabled?: boolean;
	durationMs?: number;
	transformMs?: number;
	at?: number;
}

function agentDir(): string {
	const root = process.env.PI_MANAGED_INSTALL_ROOT;
	return root ? dirname(root) : join(homedir(), ".pi", "agent");
}

function extensionDir(): string {
	const explicit = process.env.PI_CN_HOME;
	if (explicit) return explicit;
	return join(homedir(), "work", "pi-plugins", "pi-cn");
}

function readJson<T>(path: string, fallback: T): T {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return fallback;
	}
}

type Locale = "zh" | "en";

function activeLocale(config: Record<string, unknown>): Locale {
	if (process.env.PI_CN === "off" || process.env.PI_CN === "0") return "en";
	if (config.locale === "en" || config.locale === "zh") return config.locale;
	if (config.enabled === false) return "en";
	return "zh";
}

function writeLocale(locale: Locale): void {
	const path = join(agentDir(), "pi-cn.json");
	const current = readJson<Record<string, unknown>>(path, {});
	const next: Record<string, unknown> = { ...current, locale };
	delete next.enabled;
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.tmp-${process.pid}`;
	writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
	renameSync(temp, path);
}

function relaunchArgs(sessionFile: string | null): string[] | undefined {
	const cli = process.argv[1];
	if (!cli) return undefined;
	const args = process.argv.slice(2);
	const blocked = ["--session", "-c", "--continue", "-r", "--resume", "--fork", "--no-session"].some((flag) => args.includes(flag));
	const next = [...args];
	if (!blocked && sessionFile && existsSync(sessionFile)) next.push("--session", sessionFile);
	return [cli, ...next];
}

function relaunch(ctx: ExtensionContext): boolean {
	const argv = relaunchArgs(ctx.sessionManager.getSessionFile() ?? null);
	if (!argv) return false;
	const helper = join(extensionDir(), "tools", "relaunch.mjs");
	try {
		const child = spawn(process.execPath, [helper, "1200", process.execPath, ...argv], {
			stdio: "inherit",
			detached: true,
			cwd: process.cwd(),
			env: process.env,
		});
		child.unref();
		return true;
	} catch {
		return false;
	}
}

interface LauncherState {
	file: string;
	patched: boolean;
}

function launcherFiles(): LauncherState[] {
	const bin = join(agentDir(), "bin");
	return ["pi", "pi.cmd", "pi.ps1"].map((file) => {
		try {
			return { file, patched: readFileSync(join(bin, file), "utf8").includes(">>> pi-cn >>>") };
		} catch {
			return { file, patched: false };
		}
	});
}

function installLauncher(): void {
	try {
		const child = spawn(process.execPath, [join(extensionDir(), "tools", "install-launcher.mjs")], {
			stdio: "ignore",
			windowsHide: true,
		});
		child.unref();
	} catch {
		// launcher patching is best effort; pi-cn still works when started explicitly
	}
}

function hookActive(): boolean {
	if (process.env.PI_CN === "off" || process.env.PI_CN === "0") return false;
	return (process.env.NODE_OPTIONS ?? "").includes("pi-cn/loader/register.mjs");
}

function loadEntries(): CnEntry[] {
	const payload = readJson<{ entries?: CnEntry[] }>(join(extensionDir(), "data", "strings.zh.json"), {});
	return Array.isArray(payload.entries) ? payload.entries : [];
}

function formatTime(timestamp: number): string {
	const date = new Date(timestamp);
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function statusLines(theme: Theme, entries: CnEntry[], stats: CnStats | undefined, locale: Locale): string[] {
	const active = hookActive() && locale === "zh";
	const lines: string[] = [];
	lines.push(theme.fg("accent", "汉化状态"));
	lines.push(active ? `${theme.fg("success", "中文界面")} · 本次进程已加载 ${entries.length} 条译词` : `${theme.fg("warning", "英文界面")} · 用 pi-cn 启动才会显示中文`);
	const launchers = launcherFiles();
	const patched = launchers.filter((item) => item.patched).map((item) => item.file);
	const missing = launchers.filter((item) => !item.patched).map((item) => item.file);
	lines.push(theme.fg("dim", `当前语言：${locale === "zh" ? "中文" : "English"} · 输入 /language 切换`));
	lines.push(
		missing.length === 0
			? theme.fg("dim", `启动器钩子：${patched.join(" / ")} 已注入`)
			: theme.fg("warning", `启动器钩子未注入：${missing.join(" / ")}（/cn install 修复）`),
	);
	lines.push("");
	if (!stats) {
		lines.push(theme.fg("dim", "还没有运行记录，先用 pi-cn 启动一次。"));
	} else {
		const applied = stats.applied ?? 0;
		const total = stats.mapEntries ?? entries.length;
		const rate = total > 0 ? ((applied / total) * 100).toFixed(1) : "0.0";
		lines.push(`Pi ${stats.piVersion ?? "?"} · 词条 ${total} · 本次命中 ${applied} (${rate}%)`);
		if (stats.at) lines.push(theme.fg("dim", `记录于 ${formatTime(stats.at)} · 内存转换 ${stats.transformMs ?? stats.durationMs ?? 0}ms`));
		const files = (stats.files ?? []).sort((a, b) => b.applied - a.applied).slice(0, 4);
		if (files.length > 0) lines.push(theme.fg("dim", `文件：${files.map((item) => `${item.file} ${item.applied}`).join(" · ")}`));
		const missing = stats.missing?.length ?? 0;
		lines.push(
			missing > 0
				? `${theme.fg("warning", `未命中 ${missing} 条`)} ${theme.fg("dim", "（Pi 升级后文案变了，/cn missing 查看）")}`
				: theme.fg("success", "全部词条已命中"),
		);
	}
	lines.push("");
	lines.push(theme.fg("dim", "/language 切换语言 · /cn missing 未命中清单 · /cn check 宽度检查 · esc 关闭"));
	return lines;
}

function missingLines(theme: Theme, stats: CnStats | undefined, entries: CnEntry[]): string[] {
	const missing = stats?.missing ?? [];
	const lines: string[] = [theme.fg("accent", `未命中词条 ${missing.length}`), ""];
	if (missing.length === 0) {
		lines.push(theme.fg("success", "没有未命中词条。"));
	} else {
		for (const source of missing.slice(0, 24)) {
			lines.push(theme.fg("dim", `· ${source.replace(/\s+/g, " ").slice(0, 96)}`));
		}
		if (missing.length > 24) lines.push(theme.fg("dim", `… 还有 ${missing.length - 24} 条`));
		lines.push("");
		lines.push(theme.fg("dim", `词库共 ${entries.length} 条；未命中通常是上游改了文案，用 tools/harvest.mjs 重新生成后补译。`));
	}
	lines.push("");
	lines.push(theme.fg("dim", "esc 关闭"));
	return lines;
}

function checkLines(theme: Theme, entries: CnEntry[]): string[] {
	const violations = entries
		.map((entry) => ({ entry, source: visibleWidth(entry.source), zh: visibleWidth(entry.zh) }))
		.filter((item) => item.zh > item.source)
		.sort((a, b) => b.zh - b.source - (a.zh - a.source));
	const lines: string[] = [theme.fg("accent", `宽度超预算 ${violations.length} / ${entries.length}`), ""];
	for (const item of violations.slice(0, 16)) {
		const delta = item.zh - item.source;
		lines.push(`+${String(delta).padStart(2)} ${theme.fg("dim", item.entry.source.replace(/\s+/g, " ").slice(0, 62))}`);
	}
	if (violations.length === 0) lines.push(theme.fg("success", "所有译文显示宽度都不超过原文。"));
	else lines.push(theme.fg("dim", "译文比原文宽会在窄终端被截断；这些词条建议换成更短的措辞。"));
	lines.push("");
	lines.push(theme.fg("dim", "esc 关闭"));
	return lines;
}

function boxed(lines: string[], width: number, theme: Theme): string[] {
	const inner = Math.max(16, width - 4);
	const out = [theme.fg("border", `╭${"─".repeat(inner + 2)}╮`)];
	for (const raw of lines) {
		const line = truncateToWidth(raw, inner);
		const padding = " ".repeat(Math.max(0, inner - visibleWidth(line)));
		out.push(`${theme.fg("border", "│")} ${line}${padding} ${theme.fg("border", "│")}`);
	}
	out.push(theme.fg("border", `╰${"─".repeat(inner + 2)}╯`));
	return out;
}

function showOverlay(ctx: ExtensionContext, build: (theme: Theme) => string[]): Promise<void> {
	return ctx.ui.custom<void>(
		(tui: TUI, theme: Theme, _keybindings, done) => {
			let cachedWidth: number | undefined;
			let cachedLines: string[] | undefined;
			const component: Component & { dispose(): void } = {
				render(width: number): string[] {
					if (cachedLines && cachedWidth === width) return cachedLines;
					cachedWidth = width;
					cachedLines = boxed(build(theme), width, theme);
					return cachedLines;
				},
				invalidate(): void {
					cachedWidth = undefined;
					cachedLines = undefined;
				},
				handleInput(data: string): void {
					if (matchesKey(data, "escape") || matchesKey(data, "return") || matchesKey(data, "q")) done();
				},
				dispose(): void {
					cachedLines = undefined;
				},
			};
			return component;
		},
		{ overlay: true, overlayOptions: { width: 78, maxHeight: "80%", margin: 2 } },
	);
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("language", {
		description: "切换界面语言（中文 / English）",
		handler: async (_args, ctx) => {
			const current = activeLocale(readJson<Record<string, unknown>>(join(agentDir(), "pi-cn.json"), {}));
			if (!ctx.hasUI) {
				ctx.ui.notify(current === "zh" ? "当前为中文界面" : "当前为英文界面", "info");
				return;
			}
			const options = ["中文", "English（原始界面）"];
			const choice = await ctx.ui.select(`界面语言 / Interface language（当前：${current === "zh" ? "中文" : "English"}）`, options);
			if (!choice) return;
			const next: Locale = choice.startsWith("中文") ? "zh" : "en";
			if (next === current) {
				ctx.ui.notify(`已经是${next === "zh" ? "中文" : "英文"}界面`, "info");
				return;
			}
			writeLocale(next);
			const restarted = relaunch(ctx);
			ctx.ui.notify(restarted ? `已切换为${next === "zh" ? "中文" : "英文"}，正在重启 pi…` : "已切换，重新打开 pi 后生效", "info");
			if (restarted) setTimeout(() => ctx.shutdown(), 400);
		},
	});

	pi.on("session_start", (_event, _ctx) => {
		installLauncher();
	});

	pi.registerCommand("cn", {
		description: "查看汉化状态、未命中文案与宽度检查",
		handler: async (args, ctx) => {
			const command = args.trim().toLowerCase();
			if (command === "install") {
				installLauncher();
				await new Promise((resolve) => setTimeout(resolve, 400));
				const state = launcherFiles();
				ctx.ui.notify(
					state.map((item) => `${item.file}: ${item.patched ? "已注入" : "未注入"}`).join(" · "),
					state.every((item) => item.patched) ? "info" : "warning",
				);
				return;
			}
			if (command === "on" || command === "off") {
				writeLocale(command === "on" ? "zh" : "en");
				const restarted = relaunch(ctx);
				ctx.ui.notify(
					restarted ? `已切换到${command === "on" ? "中文" : "英文"}，正在重启 pi…` : `已切换，重新打开 pi 后生效`,
					"info",
				);
				if (restarted) setTimeout(() => ctx.shutdown(), 400);
				return;
			}
			const entries = loadEntries();
			const stats = readJson<CnStats>(join(agentDir(), "pi-cn-stats.json"), undefined as unknown as CnStats);
			if (!ctx.hasUI) {
				const applied = stats?.applied ?? 0;
				ctx.ui.notify(`汉化：${entries.length} 条译词，上次命中 ${applied} 条`, "info");
				return;
			}
			if (command === "missing") await showOverlay(ctx, (theme) => missingLines(theme, stats, entries));
			else if (command === "check") await showOverlay(ctx, (theme) => checkLines(theme, entries));
			else {
				const locale = activeLocale(readJson<Record<string, unknown>>(join(agentDir(), "pi-cn.json"), {}));
				await showOverlay(ctx, (theme) => statusLines(theme, entries, stats, locale));
			}
		},
	});
}
