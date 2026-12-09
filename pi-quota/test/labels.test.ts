import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function withAgentDir(config: Record<string, unknown> | undefined) {
	const dir = mkdtempSync(join(tmpdir(), "pi-quota-"));
	if (config) writeFileSync(join(dir, "pi-cn.json"), JSON.stringify(config));
	process.env.PI_MANAGED_INSTALL_ROOT = join(dir, "install");
}

test("defaults to Chinese labels", async () => {
	withAgentDir(undefined);
	const { readLocale, footerLabels } = await import("../src/labels.ts");
	assert.equal(readLocale(), "zh");
	assert.equal(footerLabels("zh").input, "↑");
	assert.equal(footerLabels("zh").cacheRead, "缓存");
	assert.equal(footerLabels("zh").cacheWrite, "写入");
	assert.equal(footerLabels("zh").thinkingLevels.high, "高");
});

test("respects locale en and the environment kill switch", async () => {
	withAgentDir({ locale: "en" });
	const { readLocale, footerLabels } = await import("../src/labels.ts");
	assert.equal(readLocale(), "en");
	assert.equal(footerLabels("en").input, "↑");
	assert.equal(footerLabels("en").context, "");
	process.env.PI_CN = "off";
	assert.equal(readLocale(), "en");
	delete process.env.PI_CN;
});
