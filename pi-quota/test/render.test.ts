import assert from "node:assert/strict";
import { test } from "node:test";
import type { QuotaSnapshot, QuotaState } from "../src/quota.ts";
import {
	balanceColor,
	detailLines,
	formatBalance,
	formatDuration,
	formatPercent,
	formatReset,
	formatTokens,
	percentColor,
	renderQuotaLine,
} from "../src/render.ts";

const theme = {
	fg: (_color: string, text: string) => text,
};

const measure = (text: string) => text.length;

const NOW = Date.parse("2026-12-09T12:00:00.000Z");

function snapshot(overrides: Partial<QuotaSnapshot> = {}): QuotaSnapshot {
	return {
		provider: "opencode-go",
		displayName: "OpenCode Go",
		windows: [
			{ key: "rolling", percent: 14, resetsAt: NOW + 4 * 3600_000, rateLimited: false },
			{ key: "weekly", percent: 27, resetsAt: NOW + 4 * 86400_000, rateLimited: false },
			{ key: "monthly", percent: 100, resetsAt: NOW + 9 * 86400_000, rateLimited: true },
		],
		balance: undefined,
		fetchedAt: NOW,
		...overrides,
	};
}

function state(overrides: Partial<QuotaState> = {}): QuotaState {
	return { snapshot: snapshot(), failure: undefined, ...overrides };
}

test("formats durations compactly", () => {
	assert.equal(formatDuration(0), "0s");
	assert.equal(formatDuration(45), "45s");
	assert.equal(formatDuration(23 * 60), "23m");
	assert.equal(formatDuration(5 * 3600 + 23 * 60), "5h 23m");
	assert.equal(formatDuration(4 * 3600), "4h");
	assert.equal(formatDuration(4 * 86400 + 6 * 3600), "4d 6h");
	assert.equal(formatDuration(3 * 86400), "3d");
});

test("formats resets only when still in the future", () => {
	assert.equal(formatReset(undefined, NOW), undefined);
	assert.equal(formatReset(NOW - 1000, NOW), undefined);
	assert.equal(formatReset(NOW + 90_000, NOW), "1m");
});

test("formats tokens like the built-in footer", () => {
	assert.equal(formatTokens(999), "999");
	assert.equal(formatTokens(2544), "2.5k");
	assert.equal(formatTokens(25_344), "25k");
	assert.equal(formatTokens(2_500_000), "2.5M");
});

test("colors percentages by severity", () => {
	assert.equal(percentColor({ key: "rolling", percent: 10, resetsAt: undefined, rateLimited: false }), "success");
	assert.equal(percentColor({ key: "rolling", percent: 80, resetsAt: undefined, rateLimited: false }), "warning");
	assert.equal(percentColor({ key: "rolling", percent: 95, resetsAt: undefined, rateLimited: false }), "error");
	assert.equal(percentColor({ key: "rolling", percent: 10, resetsAt: undefined, rateLimited: true }), "error");
});

test("renders the full usage line when the width allows it", () => {
	const line = renderQuotaLine(state(), theme, 120, measure, NOW);
	assert.match(line, /OpenCode Go/);
	assert.match(line, /5h 14% ⏳4h/);
	assert.match(line, /7d 27%/);
	assert.match(line, /30d 100% ⏳9d/);
});

test("drops reset countdowns before the label", () => {
	const line = renderQuotaLine(state(), theme, 40, measure, NOW);
	assert.match(line, /OpenCode Go/);
	assert.doesNotMatch(line, /↺/);
});

test("falls back to the worst window on narrow widths", () => {
	const line = renderQuotaLine(state(), theme, 24, measure, NOW);
	assert.match(line, /30d 100%/);
	assert.doesNotMatch(line, /5h/);
});

test("hides the line when nothing fits", () => {
	assert.equal(renderQuotaLine(state(), theme, 8, measure, NOW), "");
});

test("renders a balance line for deepseek", () => {
	const stateWithBalance: QuotaState = {
		snapshot: snapshot({
			provider: "deepseek",
			displayName: "DeepSeek",
			windows: [],
			balance: { amount: 0.5, currency: "CNY", available: true, granted: 0.52, toppedUp: -0.02 },
		}),
		failure: undefined,
	};
	const line = renderQuotaLine(stateWithBalance, theme, 120, measure, NOW);
	assert.equal(line, "DeepSeek · 余额 ¥0.50");
});

test("marks stale data after a failed refresh", () => {
	const stale = state({ failure: { provider: "opencode-go", code: "http500", message: "HTTP 500", at: NOW } });
	const line = renderQuotaLine(stale, theme, 120, measure, NOW);
	assert.match(line, /^! OpenCode Go/);
});

test("renders a failure line when no data was ever fetched", () => {
	const failed: QuotaState = {
		snapshot: undefined,
		failure: { provider: "opencode-go", code: "nokey", message: "no key", at: NOW },
	};
	const line = renderQuotaLine(failed, theme, 120, measure, NOW);
	assert.equal(line, "OpenCode Go 额度不可用 /quota");
	assert.equal(renderQuotaLine(failed, theme, 12, measure, NOW), "");
});

test("renders nothing while the first fetch is pending", () => {
	assert.equal(renderQuotaLine({ snapshot: undefined, failure: undefined }, theme, 120, measure, NOW), "");
});

test("formats balances and their severity", () => {
	assert.equal(formatBalance({ amount: 0.5, currency: "CNY", available: true, granted: undefined, toppedUp: undefined }), "¥0.50");
	assert.equal(formatBalance({ amount: 3, currency: "USD", available: true, granted: undefined, toppedUp: undefined }), "$3.00");
	assert.equal(balanceColor({ amount: 12.5, currency: "CNY", available: true, granted: undefined, toppedUp: undefined }), "success");
	assert.equal(balanceColor({ amount: 0.5, currency: "CNY", available: true, granted: undefined, toppedUp: undefined }), "warning");
	assert.equal(balanceColor({ amount: 0, currency: "CNY", available: true, granted: undefined, toppedUp: undefined }), "error");
});

test("detail lines show used, remaining and reset", () => {
	const lines = detailLines(state(), theme, NOW, {
		provider: "opencode-go",
		modelId: "deepseek-v4.1-flash",
		session: { input: 2544, output: 394, cost: 0 },
		refreshSeconds: 60,
	});
	const text = lines.join("\n");
	assert.match(text, /额度用量 · OpenCode Go/);
	assert.match(text, /opencode-go \/ deepseek-v4\.1-flash/);
	assert.match(text, /已用 14% {3}剩余 86%/);
	assert.match(text, /已用 100% {3}剩余 0% {3}已限流/);
	assert.match(text, /更新于/);
	assert.match(text, /esc 关闭/);
});

test("detail lines explain failures without data", () => {
	const lines = detailLines(
		{ snapshot: undefined, failure: { provider: "opencode-go", code: "timeout", message: "request timed out after 8000ms", at: NOW } },
		theme,
		NOW,
		{ provider: "opencode-go", modelId: "deepseek-v4.1-flash", session: undefined, refreshSeconds: 60 },
	);
	const text = lines.join("\n");
	assert.match(text, /查询失败：request timed out/);
	assert.match(text, /错误码 timeout/);
});
