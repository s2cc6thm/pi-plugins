export type WindowKey = "rolling" | "weekly" | "monthly";

export interface QuotaWindow {
	key: WindowKey;
	percent: number;
	resetsAt: number | undefined;
	rateLimited: boolean;
}

export interface QuotaBalance {
	amount: number;
	currency: string;
	available: boolean;
	granted: number | undefined;
	toppedUp: number | undefined;
}

export interface QuotaSnapshot {
	provider: string;
	displayName: string;
	windows: QuotaWindow[];
	balance: QuotaBalance | undefined;
	fetchedAt: number;
}

export interface QuotaFailure {
	provider: string;
	code: string;
	message: string;
	at: number;
}

export interface QuotaState {
	snapshot: QuotaSnapshot | undefined;
	failure: QuotaFailure | undefined;
}

export interface QuotaRequest {
	provider: string;
	baseUrl: string;
	apiKey: string;
}

export const WINDOW_ORDER: readonly WindowKey[] = ["rolling", "weekly", "monthly"];

export class QuotaError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "QuotaError";
		this.code = code;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampPercent(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(100, Math.max(0, value));
}

function parseTimestamp(value: unknown): number | undefined {
	if (typeof value !== "string" || value.length === 0) return undefined;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

export function joinPath(baseUrl: string, path: string): string {
	const trimmed = baseUrl.replace(/\/+$/, "");
	return `${trimmed}/${path.replace(/^\/+/, "")}`;
}

export function usageEndpoint(baseUrl: string): string {
	return joinPath(baseUrl, "usage");
}

export function balanceEndpoint(baseUrl: string): string {
	const trimmed = baseUrl.replace(/\/+$/, "");
	const root = trimmed.endsWith("/v1") ? trimmed.slice(0, -"/v1".length) : trimmed;
	return joinPath(root, "user/balance");
}

export function parseOpencodeGoUsage(payload: unknown): QuotaWindow[] {
	if (!isRecord(payload)) throw new QuotaError("badpayload", "response is not an object");
	const usage = payload.usage;
	if (!isRecord(usage)) throw new QuotaError("badpayload", "response has no usage object");
	const windows: QuotaWindow[] = [];
	for (const key of WINDOW_ORDER) {
		const raw = usage[key];
		if (raw === undefined || raw === null) continue;
		if (!isRecord(raw)) throw new QuotaError("badpayload", `usage.${key} is not an object`);
		const percent = typeof raw.percent === "number" ? raw.percent : Number(raw.percent);
		if (!Number.isFinite(percent)) throw new QuotaError("badpayload", `usage.${key}.percent is not a number`);
		windows.push({
			key,
			percent: clampPercent(percent),
			resetsAt: parseTimestamp(raw.resetsAt),
			rateLimited: typeof raw.status === "string" && raw.status !== "ok",
		});
	}
	if (windows.length === 0) throw new QuotaError("badpayload", "response has no usage windows");
	return windows;
}

export function parseDeepseekBalance(payload: unknown): QuotaBalance {
	if (!isRecord(payload)) throw new QuotaError("badpayload", "response is not an object");
	const infos = payload.balance_infos;
	if (!Array.isArray(infos) || infos.length === 0) throw new QuotaError("badpayload", "response has no balance_infos");
	const entries = infos.filter(isRecord).map((info) => ({
		currency: typeof info.currency === "string" ? info.currency : "CNY",
		amount: Number(info.total_balance),
		granted: Number(info.granted_balance),
		toppedUp: Number(info.topped_up_balance),
	}));
	const entry = entries.find((candidate) => candidate.currency === "CNY") ?? entries[0];
	if (!entry || !Number.isFinite(entry.amount)) throw new QuotaError("badpayload", "balance is not a number");
	return {
		amount: entry.amount,
		currency: entry.currency,
		available: payload.is_available !== false,
		granted: Number.isFinite(entry.granted) ? entry.granted : undefined,
		toppedUp: Number.isFinite(entry.toppedUp) ? entry.toppedUp : undefined,
	};
}

interface ProviderAdapter {
	displayName: string;
	endpoint(baseUrl: string): string;
	parse(payload: unknown): Pick<QuotaSnapshot, "windows" | "balance">;
}

const ADAPTERS: Record<string, ProviderAdapter> = {
	"opencode-go": {
		displayName: "OpenCode Go",
		endpoint: usageEndpoint,
		parse: (payload) => ({ windows: parseOpencodeGoUsage(payload), balance: undefined }),
	},
	deepseek: {
		displayName: "DeepSeek",
		endpoint: balanceEndpoint,
		parse: (payload) => ({ windows: [], balance: parseDeepseekBalance(payload) }),
	},
};

export function hasAdapter(provider: string): boolean {
	return Object.hasOwn(ADAPTERS, provider);
}

export function providerLabel(provider: string): string {
	return ADAPTERS[provider]?.displayName ?? provider;
}

export async function fetchQuota(
	request: QuotaRequest,
	fetchImpl: typeof fetch,
	timeoutMs: number,
	now: () => number,
): Promise<QuotaSnapshot> {
	const adapter = ADAPTERS[request.provider];
	if (!adapter) throw new QuotaError("noadapter", `no quota source for provider ${request.provider}`);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchImpl(adapter.endpoint(request.baseUrl), {
			method: "GET",
			headers: { Authorization: `Bearer ${request.apiKey}`, Accept: "application/json" },
			signal: controller.signal,
		});
		if (!response.ok) throw new QuotaError(`http${response.status}`, `HTTP ${response.status}`);
		let payload: unknown;
		try {
			payload = await response.json();
		} catch {
			throw new QuotaError("badjson", "response body is not JSON");
		}
		const parsed = adapter.parse(payload);
		return {
			provider: request.provider,
			displayName: adapter.displayName,
			windows: parsed.windows,
			balance: parsed.balance,
			fetchedAt: now(),
		};
	} catch (error) {
		if (error instanceof QuotaError) throw error;
		if (error instanceof Error && error.name === "AbortError") {
			throw new QuotaError("timeout", `request timed out after ${timeoutMs}ms`);
		}
		throw new QuotaError("fetch", error instanceof Error ? error.message : String(error));
	} finally {
		clearTimeout(timer);
	}
}

export interface QuotaStoreOptions {
	fetch?: typeof fetch;
	now?: () => number;
	ttlMs?: number;
	timeoutMs?: number;
}

const DEFAULT_TTL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 8_000;

export class QuotaStore {
	private readonly fetchImpl: typeof fetch;
	private readonly now: () => number;
	private readonly ttlMs: number;
	private readonly timeoutMs: number;
	private state: QuotaState = { snapshot: undefined, failure: undefined };
	private lastAttemptAt = 0;
	private inFlight = false;
	private generation = 0;
	private changeHandler: (() => void) | undefined;

	constructor(options: QuotaStoreOptions = {}) {
		this.fetchImpl = options.fetch ?? globalThis.fetch;
		this.now = options.now ?? Date.now;
		this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	}

	getState(): QuotaState {
		return this.state;
	}

	setChangeHandler(handler: () => void): void {
		this.changeHandler = handler;
	}

	clearChangeHandler(handler: () => void): void {
		if (this.changeHandler === handler) this.changeHandler = undefined;
	}

	reset(): void {
		this.generation += 1;
		this.inFlight = false;
		this.lastAttemptAt = 0;
		this.state = { snapshot: undefined, failure: undefined };
		this.notify();
	}

	fail(provider: string, code: string, message: string): void {
		this.state = { snapshot: undefined, failure: { provider, code, message, at: this.now() } };
		this.notify();
	}

	async refresh(request: QuotaRequest | undefined, options: { force?: boolean } = {}): Promise<void> {
		if (!request) {
			this.reset();
			return;
		}
		if (this.inFlight) return;
		const startedAt = this.now();
		if (!options.force && this.lastAttemptAt > 0 && startedAt - this.lastAttemptAt < this.ttlMs) return;
		const previous = this.state.snapshot;
		const stale = previous && previous.provider === request.provider ? previous : undefined;
		const generation = this.generation;
		this.inFlight = true;
		this.lastAttemptAt = startedAt;
		let next: QuotaState;
		try {
			const snapshot = await fetchQuota(request, this.fetchImpl, this.timeoutMs, this.now);
			next = { snapshot, failure: undefined };
		} catch (error) {
			const failure: QuotaFailure =
				error instanceof QuotaError
					? { provider: request.provider, code: error.code, message: error.message, at: this.now() }
					: {
							provider: request.provider,
							code: "fetch",
							message: error instanceof Error ? error.message : String(error),
							at: this.now(),
						};
			next = { snapshot: stale, failure };
		} finally {
			this.inFlight = false;
		}
		if (generation !== this.generation) return;
		this.state = next;
		this.notify();
	}

	private notify(): void {
		const handler = this.changeHandler;
		if (handler) handler();
	}
}
