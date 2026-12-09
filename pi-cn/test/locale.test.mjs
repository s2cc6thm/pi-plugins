import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveLocale, withLocale } from "../core/locale.mjs";

test("defaults to Chinese", () => {
	assert.equal(resolveLocale({}, {}), "zh");
	assert.equal(resolveLocale(undefined, {}), "zh");
});

test("explicit locale wins", () => {
	assert.equal(resolveLocale({ locale: "en" }, {}), "en");
	assert.equal(resolveLocale({ locale: "zh" }, {}), "zh");
});

test("legacy enabled flag still disables translation", () => {
	assert.equal(resolveLocale({ enabled: false }, {}), "en");
	assert.equal(resolveLocale({ enabled: true }, {}), "zh");
});

test("environment kill switch wins over config", () => {
	assert.equal(resolveLocale({ locale: "zh" }, { PI_CN: "off" }), "en");
	assert.equal(resolveLocale({ locale: "zh" }, { PI_CN: "0" }), "en");
});

test("withLocale drops the legacy flag", () => {
	assert.deepEqual(withLocale({ enabled: false, extra: 1 }, "zh"), { extra: 1, locale: "zh" });
});
