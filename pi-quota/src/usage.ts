export interface UsageTotals {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
}

export interface UsageSummary {
	totals: UsageTotals;
	cacheHitRate: number | undefined;
}

function number(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addUsage(totals: UsageTotals, usage: unknown): void {
	if (typeof usage !== "object" || usage === null) return;
	const record = usage as Record<string, unknown>;
	totals.input += number(record.input);
	totals.output += number(record.output);
	totals.cacheRead += number(record.cacheRead);
	totals.cacheWrite += number(record.cacheWrite);
	const cost = record.cost;
	if (typeof cost === "object" && cost !== null) totals.cost += number((cost as Record<string, unknown>).total);
}

export function summarizeUsage(entries: readonly unknown[]): UsageSummary {
	const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	let cacheHitRate: number | undefined;
	for (const raw of entries) {
		if (typeof raw !== "object" || raw === null) continue;
		const entry = raw as Record<string, unknown>;
		if (entry.type === "usage") {
			addUsage(totals, entry.usage);
			continue;
		}
		if (entry.type === "message") {
			const message = entry.message;
			if (typeof message !== "object" || message === null) continue;
			const record = message as Record<string, unknown>;
			if (record.role === "assistant") {
				addUsage(totals, record.usage);
				const usage = typeof record.usage === "object" && record.usage !== null ? (record.usage as Record<string, unknown>) : undefined;
				const promptTokens = number(usage?.input) + number(usage?.cacheRead) + number(usage?.cacheWrite);
				cacheHitRate = promptTokens > 0 ? (number(usage?.cacheRead) / promptTokens) * 100 : undefined;
				continue;
			}
			if (record.role === "toolResult" && record.usage !== undefined) addUsage(totals, record.usage);
			continue;
		}
		if ((entry.type === "branch_summary" || entry.type === "compaction") && entry.usage !== undefined) {
			addUsage(totals, entry.usage);
		}
	}
	return { totals, cacheHitRate };
}
