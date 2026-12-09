import { readFileSync } from "node:fs";
import { rewriteLiterals } from "./scan.mjs";

export function loadMap(file) {
	const payload = JSON.parse(readFileSync(file, "utf8"));
	const map = new Map();
	for (const entry of payload.entries ?? []) {
		if (typeof entry?.source !== "string" || typeof entry?.zh !== "string" || entry.zh.length === 0) continue;
		const list = map.get(entry.source) ?? [];
		list.push({ zh: entry.zh, after: typeof entry.after === "string" ? entry.after : undefined });
		map.set(entry.source, list);
	}
	return { map, count: map.size, version: payload.version ?? 0 };
}

function pick(candidates, prefix) {
	let fallback;
	for (const candidate of candidates) {
		if (candidate.after === undefined) {
			fallback ??= candidate;
			continue;
		}
		if (prefix.endsWith(candidate.after)) return candidate;
	}
	return fallback;
}

export function applyMap(source, map) {
	const result = rewriteLiterals(source, (literal, prefix) => {
		const raw = map.get(literal.value);
		if (raw === undefined) return undefined;
		const candidates = Array.isArray(raw) ? raw : [{ zh: raw, after: undefined }];
		return pick(candidates, prefix)?.zh;
	});
	return { source: result.source, applied: result.applied, changed: result.changed };
}
