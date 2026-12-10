import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { showQuotaDetail } from "./src/detail.ts";
import { QuotaFooter } from "./src/footer.ts";
import { hasAdapter, QuotaStore } from "./src/quota.ts";

const REFRESH_TTL_MS = 60_000;
const FOOTER_INSTALL_DELAYS_MS = [600, 1500, 3000];

const readIfActive = <T>(read: () => T): T | null => {
	try {
		return read();
	} catch {
		return null;
	}
};

export default function (pi: ExtensionAPI) {
	const store = new QuotaStore({ ttlMs: REFRESH_TTL_MS });
	let footerTimers: ReturnType<typeof setTimeout>[] = [];

	const clearFooterTimers = (): void => {
		for (const timer of footerTimers) clearTimeout(timer);
		footerTimers = [];
	};

	const sync = async (ctx: ExtensionContext, force: boolean): Promise<void> => {
		const model = readIfActive(() => ctx.model);
		if (!model || !hasAdapter(model.provider)) {
			store.reset();
			return;
		}
		const registry = readIfActive(() => ctx.modelRegistry);
		if (!registry) return;
		const apiKey = await registry.getApiKeyForProvider(model.provider);
		if (!apiKey) {
			store.fail(model.provider, "nokey", `${model.provider} 未配置 API Key`);
			return;
		}
		await store.refresh({ provider: model.provider, baseUrl: model.baseUrl, apiKey }, { force });
	};

	const installFooter = (ctx: ExtensionContext): void => {
		if (readIfActive(() => ctx.mode) !== "tui") return;
		ctx.ui.setFooter(
			(tui, theme, footerData) =>
				new QuotaFooter(tui, theme, footerData, ctx, store, () => {
					const settings = pi.getSettings() as { compaction?: { enabled?: boolean } };
					return settings.compaction?.enabled !== false;
				}),
		);
	};

	const scheduleFooter = (ctx: ExtensionContext): void => {
		clearFooterTimers();
		footerTimers = FOOTER_INSTALL_DELAYS_MS.map((delay) => setTimeout(() => installFooter(ctx), delay));
	};

	pi.on("session_start", (_event, ctx) => {
		store.reset();
		installFooter(ctx);
		scheduleFooter(ctx);
		void sync(ctx, true);
	});

	pi.on("model_select", (_event, ctx) => {
		installFooter(ctx);
		store.reset();
		void sync(ctx, true);
	});

	pi.on("turn_start", (_event, ctx) => {
		installFooter(ctx);
	});

	pi.on("turn_end", (_event, ctx) => {
		void sync(ctx, false);
	});

	pi.on("session_shutdown", () => {
		clearFooterTimers();
		store.reset();
	});

	pi.registerCommand("quota", {
		description: "查看当前模型的额度用量与余额",
		handler: async (_args, ctx) => {
			await sync(ctx, true);
			await showQuotaDetail(ctx, store, REFRESH_TTL_MS / 1000);
		},
	});
}
