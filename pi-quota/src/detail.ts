import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Component, TUI } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { QuotaStore } from "./quota.ts";
import { detailLines } from "./render.ts";
import { summarizeUsage } from "./usage.ts";

function buildLines(ctx: ExtensionContext, store: QuotaStore, theme: Theme, refreshSeconds: number): string[] {
	const summary = summarizeUsage(ctx.sessionManager.getEntries());
	return detailLines(
		store.getState(),
		theme,
		Date.now(),
		{
			provider: ctx.model?.provider,
			modelId: ctx.model?.id,
			session: { input: summary.totals.input, output: summary.totals.output, cost: summary.totals.cost },
			refreshSeconds,
		},
		visibleWidth,
	);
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

export async function showQuotaDetail(ctx: ExtensionContext, store: QuotaStore, refreshSeconds: number): Promise<void> {
	if (!ctx.hasUI) return;
	await ctx.ui.custom<void>(
		(tui: TUI, theme: Theme, _keybindings, done) => {
			let cachedWidth: number | undefined;
			let cachedLines: string[] | undefined;
			const component: Component & { dispose(): void } = {
				render(width: number): string[] {
					if (cachedLines && cachedWidth === width) return cachedLines;
					cachedWidth = width;
					cachedLines = boxed(buildLines(ctx, store, theme, refreshSeconds), width, theme);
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
		{ overlay: true, overlayOptions: { width: 74, maxHeight: "80%", margin: 2 } },
	);
}
