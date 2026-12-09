import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Locale = "zh" | "en";

export interface FooterLabels {
	input: string;
	output: string;
	cacheRead: string;
	cacheWrite: string;
	cacheHit: string;
	cost: string;
	subscription: string;
	context: string;
	autoCompact: string;
	thinkingOff: string;
	thinkingLevels: Record<string, string>;
}

const ZH: FooterLabels = {
	input: "↑",
	output: "↓",
	cacheRead: "缓存",
	cacheWrite: "写入",
	cacheHit: "命中",
	cost: "花费",
	subscription: "订阅",
	context: "上下文",
	autoCompact: " （自动）",
	thinkingOff: "思考关闭",
	thinkingLevels: { minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高", off: "关闭" },
};

const EN: FooterLabels = {
	input: "↑",
	output: "↓",
	cacheRead: "R",
	cacheWrite: "W",
	cacheHit: "CH",
	cost: "",
	subscription: "sub",
	context: "",
	autoCompact: " (auto)",
	thinkingOff: "thinking off",
	thinkingLevels: {},
};

function agentDir(): string {
	const root = process.env.PI_MANAGED_INSTALL_ROOT;
	return root ? dirname(root) : join(homedir(), ".pi", "agent");
}

export function readLocale(): Locale {
	if (process.env.PI_CN === "off" || process.env.PI_CN === "0") return "en";
	try {
		const config = JSON.parse(readFileSync(join(agentDir(), "pi-cn.json"), "utf8")) as {
			locale?: string;
			enabled?: boolean;
		};
		if (config.locale === "en" || config.locale === "zh") return config.locale;
		if (config.enabled === false) return "en";
	} catch {
		return "zh";
	}
	return "zh";
}

export function footerLabels(locale: Locale): FooterLabels {
	return locale === "zh" ? ZH : EN;
}
