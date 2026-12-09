import assert from "node:assert/strict";
import { test } from "node:test";
import { scanLiterals, rewriteLiterals, placeholders, escapeLiteral, unescapeLiteral } from "../core/scan.mjs";
import { applyMap } from "../core/apply.mjs";

test("scans quoted literals and skips comments", () => {
	const source = 'const a = "hello"; // "not a literal"\nconst b = \'world\';';
	const values = scanLiterals(source).map((item) => item.value);
	assert.deepEqual(values, ["hello", "world"]);
});

test("scans template literals with interpolation", () => {
	const source = "const a = `x ${name} y`; const b = `${fn(`inner`)}`;";
	const literals = scanLiterals(source);
	const values = literals.map((item) => item.value);
	assert.ok(values.includes("x ${name} y"));
	assert.ok(values.includes("${fn(`inner`)}"));
	assert.ok(values.includes("inner"), "nested literals inside interpolation are scanned too");
	assert.deepEqual(placeholders("x ${name} y"), ["${name}"]);
});

test("unescapes and escapes literals symmetrically", () => {
	const raw = 'line\\nquote\\"tab\\t';
	assert.equal(unescapeLiteral(raw, '"'), 'line\nquote"tab\t');
	assert.equal(escapeLiteral('line\nquote"tab\t', '"'), raw);
	assert.equal(escapeLiteral("a ${b} ` c", "`"), "a ${b} \\` c");
	assert.equal(escapeLiteral("a ${ b } c", "`"), "a ${ b } c");
	assert.equal(escapeLiteral("a ${ b", "`"), "a \\${ b");
});

test("rewrites only whole literals", () => {
	const source = 'const a = "Open"; const b = "Open file"; const c = "Keep";';
	const map = new Map([["Open", "打开"]]);
	const result = applyMap(source, map);
	assert.equal(result.changed, 1);
	assert.match(result.source, /"打开"/);
	assert.match(result.source, /"Open file"/);
	assert.match(result.source, /"Keep"/);
});

test("preserves the original quote style and interpolations", () => {
	const source = "const a = `Installing ${source}...`;";
	const map = new Map([["Installing ${source}...", "正在安装 ${source}..."]]);
	const result = applyMap(source, map);
	assert.equal(result.source, "const a = `正在安装 ${source}...`;");
});

test("leaves sources it cannot match untouched", () => {
	const source = 'const a = "nothing";';
	const result = applyMap(source, new Map([["other", "其它"]]));
	assert.equal(result.changed, 0);
	assert.equal(result.source, source);
});

test("does not corrupt sources with escaped quotes inside", () => {
	const source = 'const a = "say \\"hi\\"";';
	const map = new Map([['say "hi"', '说“你好”']]);
	const result = applyMap(source, map);
	assert.equal(result.source, 'const a = "说“你好”";');
	assert.equal(scanLiterals(result.source)[0].value, "说“你好”");
});
