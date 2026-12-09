import assert from "node:assert/strict";
import { test } from "node:test";
import {
	balanceEndpoint,
	fetchQuota,
	hasAdapter,
	parseDeepseekBalance,
	parseOpencodeGoUsage,
	providerLabel,
	QuotaError,
	QuotaStore,
	usageEndpoint,
} from "../src/quota.ts";

const USAGE_PAYLOAD = {
	usage: {
		rolling: { status: "ok", percent: 14, resetsAt: "2026-12-09T07:35:01.000Z" },
		weekly: { status: "ok", percent: 27, resetsAt: "2026-12-14T00:00:00.000Z" },
		monthly: { status: "rate-limited", percent: 100, resetsAt: "2026-12-19T06:27:27.000Z" },
	},
};

test("endpoint builders keep the configured base url", () => {
	assert.equal(usageEndpoint("https://opencode.ai/zen/go/v1"), "https://opencode.ai/zen/go/v1/usage");
	assert.equal(usageEndpoint("https://proxy.local/zen/go/v1/"), "https://proxy.local/zen/go/v1/usage");
	assert.equal(balanceEndpoint("https://api.deepseek.com/v1"), "https://api.deepseek.com/user/balance");
	assert.equal(balanceEndpoint("https://api.deepseek.com"), "https://api.deepseek.com/user/balance");
});

test("provider registry recognizes supported providers", () => {
	assert.equal(hasAdapter("opencode-go"), true);
	assert.equal(hasAdapter("deepseek"), true);
	assert.equal(hasAdapter("openai-codex"), false);
	assert.equal(providerLabel("opencode-go"), "OpenCode Go");
	assert.equal(providerLabel("unknown"), "unknown");
});

test("parses opencode go usage windows in fixed order", () => {
	const windows = parseOpencodeGoUsage(USAGE_PAYLOAD);
	assert.deepEqual(
		windows.map((window) => window.key),
		["rolling", "weekly", "monthly"],
	);
	assert.equal(windows[0].percent, 14);
	assert.equal(windows[2].rateLimited, true);
	assert.equal(windows[2].percent, 100);
	assert.equal(windows[0].resetsAt, Date.parse("2026-12-09T07:35:01.000Z"));
});

test("skips absent windows and clamps percentages", () => {
	const windows = parseOpencodeGoUsage({ usage: { rolling: { status: "ok", percent: 140 } } });
	assert.equal(windows.length, 1);
	assert.equal(windows[0].percent, 100);
	assert.equal(windows[0].resetsAt, undefined);
});

test("rejects payloads without usage data", () => {
	assert.throws(() => parseOpencodeGoUsage({}), QuotaError);
	assert.throws(() => parseOpencodeGoUsage({ usage: {} }), /no usage windows/);
	assert.throws(() => parseOpencodeGoUsage({ usage: { rolling: { percent: "abc" } } }), /percent/);
});

test("parses deepseek balance preferring CNY", () => {
	const balance = parseDeepseekBalance({
		is_available: true,
		balance_infos: [{ currency: "USD", total_balance: "1.00" }, { currency: "CNY", total_balance: "0.50", granted_balance: "0.52", topped_up_balance: "-0.02" }],
	});
	assert.equal(balance.currency, "CNY");
	assert.equal(balance.amount, 0.5);
	assert.equal(balance.granted, 0.52);
	assert.equal(balance.toppedUp, -0.02);
	assert.equal(balance.available, true);
});

test("marks deepseek balance unavailable", () => {
	const balance = parseDeepseekBalance({ is_available: false, balance_infos: [{ currency: "CNY", total_balance: "0" }] });
	assert.equal(balance.available, false);
	assert.equal(balance.amount, 0);
});

test("maps http failures to quota errors", async () => {
	const fetchImpl = (async () => new Response("nope", { status: 401 })) as unknown as typeof fetch;
	await assert.rejects(
		fetchQuota({ provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1", apiKey: "k" }, fetchImpl, 1000, Date.now),
		(error: unknown) => error instanceof QuotaError && error.code === "http401",
	);
});

test("sends the api key as a bearer token", async () => {
	let authorization: string | undefined;
	const fetchImpl = (async (_url: string, init: RequestInit) => {
		authorization = (init.headers as Record<string, string>).Authorization;
		return new Response(JSON.stringify(USAGE_PAYLOAD), { status: 200 });
	}) as unknown as typeof fetch;
	const snapshot = await fetchQuota(
		{ provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1", apiKey: "secret" },
		fetchImpl,
		1000,
		() => 1700000000000,
	);
	assert.equal(authorization, "Bearer secret");
	assert.equal(snapshot.displayName, "OpenCode Go");
	assert.equal(snapshot.windows.length, 3);
	assert.equal(snapshot.fetchedAt, 1700000000000);
});

test("maps aborts to timeout errors", async () => {
	const fetchImpl = ((_url: string, init: RequestInit) =>
		new Promise((_resolve, reject) => {
			init.signal?.addEventListener("abort", () => {
				const error = new Error("aborted");
				error.name = "AbortError";
				reject(error);
			});
		})) as unknown as typeof fetch;
	await assert.rejects(
		fetchQuota({ provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1", apiKey: "k" }, fetchImpl, 10, Date.now),
		(error: unknown) => error instanceof QuotaError && error.code === "timeout",
	);
});

function stubFetch(payload: unknown, calls: string[]): typeof fetch {
	return (async (url: string) => {
		calls.push(url);
		return new Response(JSON.stringify(payload), { status: 200 });
	}) as unknown as typeof fetch;
}

function clock(start: number) {
	let current = start;
	return {
		now: () => current,
		advance: (ms: number) => {
			current += ms;
		},
	};
}

test("store refreshes once per ttl and honors force", async () => {
	const calls: string[] = [];
	const time = clock(1_000_000);
	const store = new QuotaStore({ fetch: stubFetch(USAGE_PAYLOAD, calls), now: time.now, ttlMs: 60_000 });
	const request = { provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1", apiKey: "k" };

	await store.refresh(request);
	assert.equal(calls.length, 1);
	assert.equal(store.getState().snapshot?.windows.length, 3);

	time.advance(10_000);
	await store.refresh(request);
	assert.equal(calls.length, 1);

	await store.refresh(request, { force: true });
	assert.equal(calls.length, 2);

	time.advance(61_000);
	await store.refresh(request);
	assert.equal(calls.length, 3);
});

test("store keeps stale data when a refresh fails", async () => {
	const time = clock(2_000_000);
	let fail = false;
	const fetchImpl = (async () => {
		if (fail) throw new Error("network down");
		return new Response(JSON.stringify(USAGE_PAYLOAD), { status: 200 });
	}) as unknown as typeof fetch;
	const store = new QuotaStore({ fetch: fetchImpl, now: time.now, ttlMs: 1000 });
	const request = { provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1", apiKey: "k" };
	await store.refresh(request);
	assert.ok(store.getState().snapshot);

	fail = true;
	time.advance(2000);
	await store.refresh(request);
	const state = store.getState();
	assert.equal(state.failure?.code, "fetch");
	assert.ok(state.snapshot);
});

test("store reset discards results from earlier generations", async () => {
	const calls: string[] = [];
	const time = clock(3_000_000);
	let resolveFetch: ((response: Response) => void) | undefined;
	const fetchImpl = ((url: string) => {
		calls.push(url);
		return new Promise<Response>((resolve) => {
			resolveFetch = resolve;
		});
	}) as unknown as typeof fetch;
	const store = new QuotaStore({ fetch: fetchImpl, now: time.now, ttlMs: 1000 });
	const pending = store.refresh({ provider: "opencode-go", baseUrl: "https://oc", apiKey: "k" }, { force: true });
	store.reset();
	resolveFetch?.(new Response(JSON.stringify(USAGE_PAYLOAD), { status: 200 }));
	await pending;
	assert.equal(store.getState().snapshot, undefined);
});

test("store renders failures for missing keys", async () => {
	const store = new QuotaStore({ fetch: stubFetch(USAGE_PAYLOAD, []), now: () => 1, ttlMs: 1000 });
	store.fail("opencode-go", "nokey", "no key");
	assert.equal(store.getState().failure?.code, "nokey");
	assert.equal(store.getState().snapshot, undefined);
});
