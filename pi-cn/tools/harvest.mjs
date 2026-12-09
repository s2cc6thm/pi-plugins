import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { placeholders, scanLiterals } from "../core/scan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const input = resolve(process.argv[2] ?? "");
const output = resolve(process.argv[3] ?? join(here, "..", "data", "strings.zh.json"));

const CJK = /[\u3400-\u9fff]/;
const ENUM_LIKE = /^[a-z0-9_]+$/;

const blockedPayload = JSON.parse(readFileSync(join(here, "..", "data", "blocked.json"), "utf8"));
const blocked = new Map((blockedPayload.sources ?? []).map((item) => [item.source, item.reason ?? "blocked"]));

const source = readFileSync(input, "utf8");
const literals = scanLiterals(source);

const entries = new Map();
const conflicts = [];
const skipped = [];

function identical(first, second) {
	return first.length === second.length && first.every((item, index) => item === second[index]);
}

for (const literal of literals) {
	const value = literal.value;
	if (!value.includes("\uFF08")) continue;
	const trimmed = value.replace(/\s+$/, "");
	if (!trimmed.endsWith("\uFF09")) continue;
	const open = trimmed.lastIndexOf("\uFF08");
	const sourceText = trimmed.slice(0, open).replace(/\s+$/, "");
	const zhText = trimmed.slice(open + 1, trimmed.length - 1).trim();
	if (sourceText.length < 2 || zhText.length === 0) {
		skipped.push({ reason: "empty", source: sourceText });
		continue;
	}
	if (CJK.test(sourceText)) {
		skipped.push({ reason: "source-has-cjk", source: sourceText });
		continue;
	}
	if (!CJK.test(zhText)) {
		skipped.push({ reason: "zh-has-no-cjk", source: sourceText, zh: zhText });
		continue;
	}
	if (blocked.has(sourceText)) {
		skipped.push({ reason: `blocked:${blocked.get(sourceText)}`, source: sourceText });
		continue;
	}
	if (ENUM_LIKE.test(sourceText) && sourceText.includes("_")) {
		skipped.push({ reason: "enum-like", source: sourceText });
		continue;
	}
	if (sourceText.includes("\uFF08") || zhText.endsWith("\uFF09") || zhText.includes("\uFF08")) {
		skipped.push({ reason: "unbalanced-paren", source: sourceText, zh: zhText });
		continue;
	}
	if (literal.quote === "`") {
		const left = placeholders(sourceText);
		const right = placeholders(zhText);
		if (!identical(left, right)) {
			skipped.push({ reason: "placeholder-mismatch", source: sourceText, zh: zhText });
			continue;
		}
	}
	const existing = entries.get(sourceText);
	if (existing) {
		if (existing.zh !== zhText) conflicts.push({ source: sourceText, kept: existing.zh, dropped: zhText });
		continue;
	}
	entries.set(sourceText, { source: sourceText, zh: zhText });
}

const manualPath = join(here, "..", "data", "manual.zh.json");
try {
	const manual = JSON.parse(readFileSync(manualPath, "utf8"));
	for (const [sourceText, zhText] of Object.entries(manual)) {
		if (!entries.has(sourceText)) entries.set(sourceText, { source: sourceText, zh: zhText });
	}
} catch {
	// manual translations are optional
}

const sorted = [...entries.values()].sort((a, b) => a.source.localeCompare(b.source));
const payload = {
	version: 1,
	generatedFrom: input.split(/[\\/]/).slice(-2).join("/"),
	generatedAt: new Date().toISOString(),
	count: sorted.length,
	entries: sorted,
};

writeFileSync(output, `${JSON.stringify(payload, null, "\t")}\n`, "utf8");
console.log(`literals=${literals.length} entries=${sorted.length} conflicts=${conflicts.length} skipped=${skipped.length}`);
console.log(`wrote ${output}`);
if (conflicts.length) console.log(`conflict sample: ${JSON.stringify(conflicts.slice(0, 3), null, 1)}`);
const reasons = new Map();
for (const item of skipped) reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
console.log(`skipped reasons: ${JSON.stringify([...reasons])}`);
