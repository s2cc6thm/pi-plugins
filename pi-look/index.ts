import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { backgroundAnsi, foregroundAnsi, getTerminalColorMode, rgbColor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";

const CORAL = rgbColor(228, 138, 122);
const BLUE = rgbColor(79, 142, 179);
const YELLOW = rgbColor(234, 182, 93);
const RESET = "\x1B[0m";
const GAP = 2;

function logoLines(): [string, string] {
	const mode = getTerminalColorMode();
	const fg = (color: ReturnType<typeof rgbColor>) => foregroundAnsi(color, mode);
	return [
		`${fg(CORAL)}${backgroundAnsi(BLUE, mode)}▀${RESET}${fg(CORAL)}▀█${RESET} `,
		`${fg(BLUE)}█▀${RESET} ${fg(YELLOW)}█${RESET}`,
	];
}

function wordmark(): string {
	const mode = getTerminalColorMode();
	return `${foregroundAnsi(CORAL, mode)}P${RESET}${foregroundAnsi(YELLOW, mode)}i${RESET}`;
}

function agentDir(): string {
	const root = process.env.PI_MANAGED_INSTALL_ROOT;
	return root ? dirname(root) : join(homedir(), ".pi", "agent");
}

function piVersion(): string {
	try {
		return readFileSync(join(agentDir(), "install", "current-version"), "utf8").trim();
	} catch {
		return "";
	}
}

function shortPath(path: string): string {
	const home = homedir();
	if (!home) return path;
	if (path === home) return "~";
	if (path.startsWith(`${home}${sep}`)) return `~${sep}${path.slice(home.length + 1)}`;
	return path;
}

function pad(text: string, width: number): string {
	const missing = width - visibleWidth(text);
	return missing > 0 ? text + " ".repeat(missing) : text;
}

class LookHeader implements Component {
	private readonly theme: Theme;
	private readonly ctx: ExtensionContext;

	constructor(theme: Theme, ctx: ExtensionContext) {
		this.theme = theme;
		this.ctx = ctx;
	}

	invalidate(): void {}

	dispose(): void {}

	private warnings(): string[] {
		const warnings: string[] = [];
		const registryError = this.ctx.modelRegistry.getError?.();
		if (registryError) warnings.push(`模型目录读取失败：${registryError}`);
		const model = this.ctx.model;
		if (!model) {
			warnings.push("未选择模型");
		} else if (!this.ctx.modelRegistry.hasConfiguredAuth(model)) {
			warnings.push(`服务商 ${model.provider} 未配置凭据（/login 或 models.json）`);
		}
		return warnings;
	}

	render(width: number): string[] {
		const theme = this.theme;
		const model = this.ctx.model;
		const version = piVersion();
		const provider = model ? this.ctx.modelRegistry.getProviderDisplayName(model.provider) : "";
		const modelLabel = model ? `${model.name ?? model.id}` : "no-model";
		const logo = logoLines();
		const logoWidth = Math.max(...logo.map((line) => visibleWidth(line)));

		const right: string[] = [
			`${wordmark()}${version ? theme.fg("dim", ` v${version}`) : ""}`,
			theme.fg("muted", provider ? `${modelLabel} · ${provider}` : modelLabel),
			theme.fg("dim", shortPath(this.ctx.sessionManager.getCwd())),
		];

		const rightWidth = Math.max(16, width - logoWidth - GAP);
		const lines: string[] = [];
		for (let index = 0; index < right.length; index++) {
			const left = index < logo.length ? pad(logo[index], logoWidth) : " ".repeat(logoWidth);
			const text = truncateToWidth(right[index], rightWidth, "…");
			lines.push(truncateToWidth(`${left}${" ".repeat(GAP)}${text}`, width));
		}

		for (const warning of this.warnings()) {
			lines.push(theme.fg("warning", truncateToWidth(`⚠ ${warning}`, width, "…")));
		}
		return lines;
	}
}

export default function (pi: ExtensionAPI) {
	let tuiRef: TUI | undefined;
	let timers: NodeJS.Timeout[] = [];

	const install = (ctx: ExtensionContext): void => {
		if (ctx.mode !== "tui") return;
		const apply = () => {
			ctx.ui.setHeader((tui, theme) => {
				tuiRef = tui;
				return new LookHeader(theme, ctx);
			});
		};
		apply();
		timers = [30, 120, 400, 900, 1500, 3000].map((delay) => setTimeout(apply, delay));
	};

	pi.on("session_start", (_event, ctx) => {
		for (const timer of timers) clearTimeout(timer);
		timers = [];
		install(ctx);
	});

	pi.on("turn_start", (_event, ctx) => install(ctx));
	pi.on("model_select", (_event, ctx) => {
		install(ctx);
		tuiRef?.requestRender();
	});

	pi.on("session_shutdown", () => {
		for (const timer of timers) clearTimeout(timer);
		timers = [];
		tuiRef = undefined;
	});
}
