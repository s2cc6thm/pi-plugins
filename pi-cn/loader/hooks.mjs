import { fileURLToPath } from "node:url";
import { applyMap, loadMap } from "../core/apply.mjs";
import { resolveLocale } from "../core/locale.mjs";
import { configPath, readJson, statsPath, writeJson } from "../core/stats.mjs";

const MAP_FILE = fileURLToPath(new URL("../data/strings.zh.json", import.meta.url));
const TARGET = /pi-coding-agent\/dist\//;
const MAX_BYTES = 8 * 1024 * 1024;

let state;

function init() {
	if (state) return state;
	let map = new Map();
	try {
		const loaded = loadMap(MAP_FILE);
		map = loaded.map;
	} catch {
		map = new Map();
	}
	const config = readJson(configPath(), {});
	const locale = resolveLocale(config, process.env);
	const disabled = locale === "en";
	state = {
		disabled,
		locale,
		map,
		total: map.size,
		applied: new Set(),
		files: [],
		piVersion: undefined,
		startedAt: Date.now(),
		transformMs: 0,
		timer: undefined,
	};
	return state;
}

function scheduleStats(current) {
	if (current.timer) return;
	current.timer = setTimeout(() => {
		current.timer = undefined;
		const missing = [...current.map.keys()].filter((key) => !current.applied.has(key));
		try {
			writeJson(statsPath(), {
				mapEntries: current.total,
				applied: current.applied.size,
				missing,
				files: current.files,
				piVersion: current.piVersion,
				disabled: current.disabled,
				locale: current.locale,
				durationMs: Date.now() - current.startedAt,
				transformMs: Math.round(current.transformMs),
				at: Date.now(),
			});
		} catch {
			// stats are diagnostic only; never break startup for them
		}
	}, 400);
	current.timer.unref?.();
}

export async function load(url, context, nextLoad) {
	const result = await nextLoad(url, context);
	let current;
	try {
		current = init();
	} catch {
		return result;
	}
	if (current.disabled || result.source == null || !TARGET.test(url)) return result;
	if (typeof url === "string" && url.endsWith(".map")) return result;
	const text = typeof result.source === "string" ? result.source : Buffer.from(result.source).toString("utf8");
	if (text.length > MAX_BYTES) return result;
	let applied;
	const transformStart = performance.now();
	try {
		applied = applyMap(text, current.map);
	} catch {
		return result;
	}
	current.transformMs += performance.now() - transformStart;
	if (applied.changed === 0) return result;
	for (const item of applied.applied) current.applied.add(item);
	current.piVersion ??= url.match(/releases\/([^/]+)\//)?.[1];
	current.files.push({ file: url.split("/").pop(), applied: applied.changed });
	scheduleStats(current);
	return { ...result, source: applied.source };
}
