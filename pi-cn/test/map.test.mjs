import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { loadMap, applyMap } from "../core/apply.mjs";
import { placeholders, scanLiterals } from "../core/scan.mjs";

const here = fileURLToPath(new URL("..", import.meta.url));
const mapFile = join(here, "data", "strings.zh.json");
const blockedFile = join(here, "data", "blocked.json");

const CJK = /[\u3400-\u9fff]/;
const { map } = loadMap(mapFile);
const payload = JSON.parse(readFileSync(mapFile, "utf8"));
const blocked = new Set(JSON.parse(readFileSync(blockedFile, "utf8")).sources.map((item) => item.source));

test("every entry has Chinese output and an English source", () => {
	for (const entry of payload.entries) {
		assert.ok(entry.source.length > 0, "empty source");
		assert.ok(entry.zh.length > 0, `empty translation: ${entry.source}`);
		assert.ok(CJK.test(entry.zh), `translation without CJK: ${entry.source}`);
		assert.ok(!CJK.test(entry.source), `source already Chinese: ${entry.source}`);
	}
});

test("sources are unique and never blocked", () => {
	const seen = new Set();
	for (const entry of payload.entries) {
		assert.ok(!seen.has(entry.source), `duplicate source: ${entry.source}`);
		seen.add(entry.source);
		assert.ok(!blocked.has(entry.source), `blocked source present: ${entry.source}`);
	}
});

test("interpolations survive the translation", () => {
	for (const entry of payload.entries) {
		if (!entry.source.includes("${")) continue;
		assert.deepEqual(placeholders(entry.zh), placeholders(entry.source), `placeholder mismatch: ${entry.source}`);
	}
});

test("no translation introduces an unbalanced full-width paren", () => {
	for (const entry of payload.entries) {
		const opens = (entry.zh.match(/\uFF08/g) ?? []).length;
		const closes = (entry.zh.match(/\uFF09/g) ?? []).length;
		assert.equal(opens, closes, `unbalanced paren: ${entry.source} => ${entry.zh}`);
	}
});

function findBundle() {
	const root = process.env.PI_MANAGED_INSTALL_ROOT ?? join(process.env.USERPROFILE ?? "", ".pi", "agent", "install");
	const releases = join(root, "releases");
	if (!existsSync(releases)) return undefined;
	const currentFile = join(root, "current-version");
	const current = existsSync(currentFile) ? readFileSync(currentFile, "utf8").trim() : undefined;
	const versions = [...new Set([current, ...readdirSync(releases)].filter(Boolean))];
	for (const version of versions) {
		const dir = join(releases, version, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "bundle", "chunks");
		if (!existsSync(dir)) continue;
		const candidates = readdirSync(dir)
			.filter((file) => file.startsWith("chunk-") && file.endsWith(".js"))
			.map((file) => ({ file, size: statSync(join(dir, file)).size }))
			.sort((a, b) => b.size - a.size);
		const largest = candidates[0];
		if (!largest) continue;
		return { path: join(dir, largest.file), text: readFileSync(join(dir, largest.file), "utf8"), version };
	}
	return undefined;
}

const bundle = findBundle();

test("applies to the installed bundle without leaving stale entries", { skip: !bundle && "no installed bundle found" }, () => {
	const result = applyMap(bundle.text, map);
	assert.ok(result.changed >= 200, `only ${result.changed} literals translated`);
	assert.ok(result.changed <= payload.entries.length * 3, "unexpected number of replacements");
	assert.equal(scanLiterals(result.source).length, scanLiterals(bundle.text).length, "literal count changed");
});
