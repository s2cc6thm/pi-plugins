import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { uuidv7 } from "@earendil-works/pi-ai";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, SessionEntry, Theme } from "@earendil-works/pi-coding-agent";
import { type AnswerAttempt, emptyAnswerNotice, shouldRetryEmptyAnswer } from "./btw-answer.ts";
import { convertToLlm, getAgentDir, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import type {
	Component,
	Focusable,
	MarkdownTheme,
	OverlayOptions,
	TUI,
	TuiMouseEvent,
	TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { Input, Markdown, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const SIDE_QUESTION_SYSTEM_PROMPT = [
	"You answer quick side questions about a coding session that is already in progress.",
	"The conversation below is the whole session: user messages, assistant replies, and the tool results they produced.",
	"Earlier side questions and their answers may also appear; treat them as part of the same side conversation and stay consistent with them.",
	"You have no tools, no filesystem, and no shell. Never claim to have checked, run, or read anything.",
	"If the conversation does not answer the question, say so and name what is missing.",
	"Answer in the language of the question. Be short: one or two sentences, or a few bullets when listing.",
].join("\n");

const MAX_ANSWER_TOKENS = 1500;
const RETRY_ANSWER_TOKENS = 6000;
const MAX_BOX_WIDTH = 96;
const MIN_BOX_WIDTH = 40;
const MIN_BODY_ROWS = 4;
const MAX_BODY_ROWS = 22;
const CHROME_ROWS = 7;
const VERTICAL_MARGIN = 1;
const CLEAR_COMMAND = "/clear";

type ActiveModel = NonNullable<ExtensionContext["model"]>;

type TurnStatus = "streaming" | "done" | "error";

interface Turn {
	question: string;
	answer: string;
	failure: string;
	status: TurnStatus;
	retrying: boolean;
}

interface StoredTurn {
	question: string;
	answer: string;
	failure: string;
	status: "done" | "error";
}

interface StoredHistory {
	version: 1;
	updatedAt: string;
	turns: StoredTurn[];
}

interface OverlayDeps {
	ui: TUI;
	theme: Theme;
	modelRegistry: ExtensionContext["modelRegistry"];
	model: ActiveModel;
	context: Message[];
	done: () => void;
	question: string;
	historyFile: string;
	overlayOptions: OverlayOptions;
	initialTurns: Turn[];
	loadWarning: string;
}

interface DragOrigin {
	row: number;
	col: number;
	screenX: number;
	screenY: number;
}

function entryToMessage(entry: SessionEntry): AgentMessage | undefined {
	if (entry.type === "message") {
		return entry.message;
	}
	if (entry.type === "compaction") {
		return {
			role: "compactionSummary",
			summary: entry.summary,
			tokensBefore: entry.tokensBefore,
			timestamp: new Date(entry.timestamp).getTime(),
		};
	}
	return undefined;
}

function buildSessionContext(ctx: ExtensionContext): Message[] {
	const messages = ctx.sessionManager
		.buildContextEntries()
		.map(entryToMessage)
		.filter((message): message is AgentMessage => message !== undefined);
	return convertToLlm(messages);
}

function questionMessage(question: string): Message {
	return { role: "user", content: [{ type: "text", text: question }], timestamp: Date.now() };
}

function answerMessage(model: ActiveModel, answer: string): Message {
	return {
		role: "assistant",
		content: [{ type: "text", text: answer }],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

function historyFileFor(sessionId: string): string {
	return join(getAgentDir(), "btw", `${sessionId}.json`);
}

function toStoredTurns(turns: Turn[]): StoredTurn[] {
	const stored: StoredTurn[] = [];
	for (const turn of turns) {
		if (turn.status === "streaming") {
			continue;
		}
		stored.push({
			question: turn.question,
			answer: turn.answer,
			failure: turn.failure,
			status: turn.status,
		});
	}
	return stored;
}

function loadHistory(file: string): Turn[] {
	let raw: string;
	try {
		raw = readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return [];
		}
		throw error;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (typeof parsed !== "object" || parsed === null) {
		return [];
	}
	const entries = (parsed as Partial<StoredHistory>).turns;
	if (!Array.isArray(entries)) {
		return [];
	}

	const turns: Turn[] = [];
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null) {
			continue;
		}
		const candidate = entry as Partial<StoredTurn>;
		if (typeof candidate.question !== "string" || typeof candidate.answer !== "string") {
			continue;
		}
		turns.push({
			question: candidate.question,
			answer: candidate.answer,
			failure: typeof candidate.failure === "string" ? candidate.failure : "",
			status: candidate.status === "error" ? "error" : "done",
			retrying: false,
		});
	}
	return turns;
}

function saveHistory(file: string, turns: Turn[]): void {
	const payload: StoredHistory = {
		version: 1,
		updatedAt: new Date().toISOString(),
		turns: toStoredTurns(turns),
	};
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function padToWidth(line: string, width: number): string {
	return line + " ".repeat(Math.max(0, width - visibleWidth(line)));
}

class SideQuestionOverlay implements Component, Focusable {
	focused = false;

	private readonly deps: OverlayDeps;
	private readonly overlayOptions: OverlayOptions;
	private readonly markdown: Markdown;
	private readonly input: Input;
	private readonly theme: Theme;
	private readonly ui: TUI;
	private readonly historyFile: string;
	private readonly turnCache = new Map<number, { width: number; lines: string[] }>();

	private turns: Turn[];
	private innerWidth = 0;
	private scrollTop = 0;
	private followEnd = true;
	private storageWarning = "";
	private dragOrigin: DragOrigin | undefined;
	private disposed = false;
	private abortController: AbortController | undefined;

	constructor(deps: OverlayDeps) {
		this.deps = deps;
		this.ui = deps.ui;
		this.theme = deps.theme;
		this.overlayOptions = deps.overlayOptions;
		this.historyFile = deps.historyFile;
		this.turns = deps.initialTurns.map((turn) => ({ ...turn }));
		this.storageWarning = deps.loadWarning;
		this.markdown = new Markdown("", 0, 0, getMarkdownTheme());
		this.input = new Input({
			prompt: this.theme.fg("accent", "? "),
			placeholder: deps.question.length > 0 ? "Follow up, or esc to close" : "Ask about this session, or follow up",
			placeholderStyle: (text) => this.theme.fg("dim", text),
		});
		this.input.onSubmit = (value) => this.submit(value);

		if (deps.question.length > 0) {
			this.submit(deps.question);
		}
	}

	invalidate(): void {
		this.markdown.invalidate();
		this.input.invalidate();
		this.turnCache.clear();
	}

	dispose(): void {
		this.abortController?.abort();
	}

	handleInput(data: string): void {
		if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
			this.close();
			return;
		}

		const maxScroll = this.maxScroll();
		if (matchesKey(data, "up")) {
			this.scrollBy(-1, maxScroll);
		} else if (matchesKey(data, "down")) {
			this.scrollBy(1, maxScroll);
		} else if (matchesKey(data, "pageUp")) {
			this.scrollBy(-this.bodyRows(), maxScroll);
		} else if (matchesKey(data, "pageDown")) {
			this.scrollBy(this.bodyRows(), maxScroll);
		} else if (matchesKey(data, "ctrl+home")) {
			this.scrollTo(0, maxScroll);
		} else if (matchesKey(data, "ctrl+end")) {
			this.followEnd = true;
			this.ui.requestRender();
		} else {
			this.input.handleInput(data);
		}
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "wheel") {
			const delta = event.wheelDelta ?? 0;
			if (delta !== 0) {
				const lines = Math.max(1, Math.abs(delta));
				this.scrollBy(delta > 0 ? lines : -lines, this.maxScroll());
			}
			return { handled: true, render: delta !== 0 };
		}

		if (event.type === "press" && event.button === "left" && event.y <= 1) {
			this.dragOrigin = {
				row: event.screenY - event.y,
				col: event.screenX - event.x,
				screenX: event.screenX,
				screenY: event.screenY,
			};
			this.overlayOptions.row = this.dragOrigin.row;
			this.overlayOptions.col = this.dragOrigin.col;
			return { handled: true, capture: true, focus: true, render: false };
		}

		if (event.type === "drag" && this.dragOrigin) {
			this.overlayOptions.row = this.dragOrigin.row + (event.screenY - this.dragOrigin.screenY);
			this.overlayOptions.col = this.dragOrigin.col + (event.screenX - this.dragOrigin.screenX);
			return { handled: true, render: true };
		}

		if (event.type === "release" && this.dragOrigin) {
			this.dragOrigin = undefined;
			return { handled: true, render: false };
		}

		return undefined;
	}

	render(width: number): string[] {
		const boxWidth = Math.max(8, width);
		const innerWidth = Math.max(4, boxWidth - 4);
		this.innerWidth = innerWidth;
		this.input.focused = this.focused;

		const body = this.transcriptLines(innerWidth);
		const rows = this.bodyRows();
		const maxScroll = Math.max(0, body.length - rows);
		if (this.followEnd) {
			this.scrollTop = maxScroll;
		}
		const start = Math.min(Math.max(0, this.scrollTop), maxScroll);
		const visibleBody = body.slice(start, start + rows);
		while (visibleBody.length < rows) {
			visibleBody.push("");
		}
		const hiddenAbove = start > 0;
		const hiddenBelow = start + rows < body.length;

		const lines: string[] = [];
		lines.push(this.frame(innerWidth, "top"));
		lines.push(this.row(this.headerLine(innerWidth), innerWidth));
		lines.push(this.row(this.rule(innerWidth), innerWidth));
		for (const line of visibleBody) {
			lines.push(this.row(line, innerWidth));
		}
		lines.push(this.row(this.rule(innerWidth), innerWidth));
		for (const line of this.input.render(innerWidth)) {
			lines.push(this.row(line, innerWidth));
		}
		lines.push(this.row(this.footerHint(hiddenAbove, hiddenBelow), innerWidth));
		lines.push(this.frame(innerWidth, "bottom"));
		return lines;
	}

	private submit(raw: string): void {
		const text = raw.trim();
		if (text.length === 0) {
			return;
		}
		if (text.toLowerCase() === CLEAR_COMMAND) {
			this.clearTranscript();
			return;
		}
		if (this.isStreaming()) {
			return;
		}

		const turn: Turn = { question: text, answer: "", failure: "", status: "streaming", retrying: false };
		this.turns.push(turn);
		this.input.setValue("");
		this.followEnd = true;
		this.ui.requestRender();
		void this.runTurn(turn);
	}

	private buildMessages(turn: Turn): Message[] {
		const index = this.turns.indexOf(turn);
		const messages: Message[] = [...this.deps.context];
		for (const previous of this.turns.slice(0, index)) {
			if (previous.answer.length === 0) {
				continue;
			}
			messages.push(questionMessage(previous.question));
			messages.push(answerMessage(this.deps.model, previous.answer));
		}
		messages.push(questionMessage(turn.question));
		return messages;
	}

	private async streamAnswer(
		turn: Turn,
		messages: Message[],
		budget: number,
	): Promise<AnswerAttempt | undefined> {
		const controller = new AbortController();
		this.abortController = controller;
		let reasoningSeen = false;
		let stopReason = "pending";
		try {
			const stream = this.deps.modelRegistry.streamSimple(
				this.deps.model,
				{ systemPrompt: SIDE_QUESTION_SYSTEM_PROMPT, messages },
				{
					signal: controller.signal,
					cacheRetention: "none",
					maxTokens: budget,
					disableContinuation: true,
					sessionId: uuidv7(),
				},
			);

			for await (const event of stream) {
				if (this.disposed) {
					return undefined;
				}
				if (event.type === "text_delta") {
					turn.answer += event.delta;
					this.ui.requestRender();
				} else if (event.type === "thinking_delta") {
					reasoningSeen = true;
					this.ui.requestRender();
				} else if (event.type === "done") {
					stopReason = event.reason;
					reasoningSeen = reasoningSeen || (event.message.usage.reasoning ?? 0) > 0;
				} else if (event.type === "error") {
					turn.status = "error";
					turn.failure =
						event.reason === "aborted"
							? "Request aborted."
							: (event.error.errorMessage ?? "The model request failed.");
					return undefined;
				}
			}

			return { answerChars: turn.answer.length, stopReason, reasoningSeen };
		} catch (error) {
			if (this.disposed) {
				return undefined;
			}
			turn.status = "error";
			turn.failure = error instanceof Error ? error.message : String(error);
			return undefined;
		} finally {
			this.abortController = undefined;
		}
	}

	private async runTurn(turn: Turn): Promise<void> {
		const messages = this.buildMessages(turn);
		let attempt = await this.streamAnswer(turn, messages, MAX_ANSWER_TOKENS);
		if (this.disposed) {
			return;
		}

		if (attempt && shouldRetryEmptyAnswer(attempt)) {
			turn.retrying = true;
			this.ui.requestRender();
			const retried = await this.streamAnswer(turn, messages, RETRY_ANSWER_TOKENS);
			turn.retrying = false;
			if (this.disposed) {
				return;
			}
			if (retried && retried.answerChars === 0 && turn.status === "streaming") {
				turn.status = "error";
				turn.failure = emptyAnswerNotice(retried, RETRY_ANSWER_TOKENS);
			}
		} else if (attempt && attempt.answerChars === 0 && turn.status === "streaming") {
			turn.status = "error";
			turn.failure = emptyAnswerNotice(attempt, MAX_ANSWER_TOKENS);
		}

		if (turn.status === "streaming") {
			turn.status = "done";
		}
		this.persist();
		if (!this.disposed) {
			this.ui.requestRender();
		}
	}

	private clearTranscript(): void {
		this.turns = [];
		this.turnCache.clear();
		this.scrollTop = 0;
		this.followEnd = true;
		this.input.setValue("");
		try {
			rmSync(this.historyFile, { force: true });
			this.storageWarning = "";
		} catch (error) {
			this.storageWarning = error instanceof Error ? error.message : String(error);
		}
		this.ui.requestRender();
	}

	private persist(): void {
		try {
			saveHistory(this.historyFile, this.turns);
			this.storageWarning = "";
		} catch (error) {
			this.storageWarning = error instanceof Error ? error.message : String(error);
		}
	}

	private close(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.abortController?.abort();
		this.abortController = undefined;
		this.deps.done();
	}

	private isStreaming(): boolean {
		return this.turns.some((turn) => turn.status === "streaming");
	}

	private bodyRows(): number {
		const available = this.ui.terminal.rows - CHROME_ROWS - VERTICAL_MARGIN * 2;
		if (available >= MIN_BODY_ROWS) {
			return Math.min(MAX_BODY_ROWS, available);
		}
		return Math.max(1, available);
	}

	private maxScroll(): number {
		const body = this.transcriptLines(this.innerWidth);
		return Math.max(0, body.length - this.bodyRows());
	}

	private scrollBy(delta: number, maxScroll: number): void {
		this.scrollTo(this.scrollTop + delta, maxScroll);
	}

	private scrollTo(target: number, maxScroll = this.maxScroll()): void {
		this.followEnd = false;
		this.scrollTop = Math.min(Math.max(0, target), maxScroll);
		if (this.scrollTop >= maxScroll) {
			this.followEnd = true;
		}
		this.ui.requestRender();
	}

	private transcriptLines(innerWidth: number): string[] {
		if (this.turns.length === 0) {
			return [
				this.theme.fg("muted", "Ask anything about this session."),
				this.theme.fg("dim", `Answers stay out of the main transcript. ${CLEAR_COMMAND} resets this panel.`),
			];
		}

		const lines: string[] = [];
		this.turns.forEach((turn, index) => {
			if (index > 0) {
				lines.push("");
			}
			lines.push(...this.questionLines(turn.question, innerWidth));

			if (turn.status === "streaming") {
				lines.push(...this.answerLines(turn, innerWidth));
				return;
			}

			const cached = this.turnCache.get(index);
			if (cached && cached.width === innerWidth) {
				lines.push(...cached.lines);
				return;
			}
			const rendered = this.answerLines(turn, innerWidth);
			this.turnCache.set(index, { width: innerWidth, lines: rendered });
			lines.push(...rendered);
		});
		return lines;
	}

	private answerLines(turn: Turn, innerWidth: number): string[] {
		const lines: string[] = [];
		if (turn.answer.length > 0) {
			const cursor = turn.status === "streaming" ? " ▍" : "";
			this.markdown.setText(turn.answer + cursor);
			lines.push(...this.markdown.render(innerWidth));
		} else if (turn.status === "streaming") {
			lines.push(this.theme.fg("muted", turn.retrying ? "Thinking used the whole budget; asking again with a larger one…" : "Thinking…"));
		}

		if (turn.status === "error") {
			if (lines.length > 0) {
				lines.push("");
			}
			lines.push(this.theme.fg("error", turn.failure));
		}
		return lines;
	}

	private questionLines(question: string, innerWidth: number): string[] {
		const wrapped = wrapTextWithAnsi(question, Math.max(8, innerWidth - 2));
		return wrapped.map((line, index) =>
			index === 0 ? `${this.theme.fg("accent", "? ")}${line}` : `  ${line}`,
		);
	}

	private headerLine(innerWidth: number): string {
		const count = this.turns.length > 0 ? this.theme.fg("dim", ` · ${this.turns.length} asked`) : "";
		const left = `${this.theme.bold(this.theme.fg("accent", "btw"))}${this.theme.fg("dim", ` · ${this.deps.model.id}`)}${count}`;
		const right = this.theme.fg("dim", "esc close");
		const available = innerWidth - visibleWidth(right) - 1;
		const fittedLeft = truncateToWidth(left, Math.max(0, available));
		const gap = " ".repeat(Math.max(1, innerWidth - visibleWidth(fittedLeft) - visibleWidth(right)));
		return `${fittedLeft}${gap}${right}`;
	}

	private footerHint(hiddenAbove: boolean, hiddenBelow: boolean): string {
		const parts: string[] = [];
		if (hiddenAbove) {
			parts.push(this.theme.fg("dim", "↑ more above"));
		}
		if (hiddenBelow) {
			parts.push(this.theme.fg("dim", "↓ more below"));
		}
		if (hiddenAbove || hiddenBelow) {
			parts.push(this.theme.fg("dim", "↑↓ / wheel scroll"));
		}
		if (this.isStreaming()) {
			parts.push(this.theme.fg("dim", "waiting for answer…"));
		} else if (this.turns.length > 0) {
			parts.push(this.theme.fg("dim", `${CLEAR_COMMAND} resets`));
		}
		if (this.storageWarning.length > 0) {
			parts.push(this.theme.fg("error", `history not saved: ${this.storageWarning}`));
		}
		if (parts.length === 0) {
			parts.push(this.theme.fg("dim", "enter send · esc close"));
		}
		return parts.join(this.theme.fg("dim", " · "));
	}

	private rule(innerWidth: number): string {
		return this.theme.fg("borderMuted", "─".repeat(innerWidth));
	}

	private row(content: string, innerWidth: number): string {
		const border = this.theme.fg("border", "│");
		return `${border} ${padToWidth(truncateToWidth(content, innerWidth), innerWidth)} ${border}`;
	}

	private frame(innerWidth: number, edge: "top" | "bottom"): string {
		const border = this.theme.fg("border", edge === "top" ? "╭" : "╰");
		const corner = this.theme.fg("border", edge === "top" ? "╮" : "╯");
		return `${border}${this.theme.fg("border", "─".repeat(innerWidth + 2))}${corner}`;
	}
}

async function openSideQuestion(ctx: ExtensionContext, presetQuestion: string): Promise<void> {
	if (ctx.mode !== "tui") {
		ctx.ui.notify("btw needs interactive mode", "error");
		return;
	}
	const model = ctx.model;
	if (!model) {
		ctx.ui.notify("btw needs a selected model", "error");
		return;
	}

	const context = buildSessionContext(ctx);
	const historyFile = historyFileFor(ctx.sessionManager.getSessionId());
	let initialTurns: Turn[] = [];
	let loadWarning = "";
	try {
		initialTurns = loadHistory(historyFile);
	} catch (error) {
		loadWarning = error instanceof Error ? error.message : String(error);
	}

	const overlayOptions: OverlayOptions = {
		anchor: "center",
		margin: VERTICAL_MARGIN,
		width: MAX_BOX_WIDTH,
	};

	await ctx.ui.custom<void>(
		(tui, theme, _keybindings, done) => {
			overlayOptions.width = Math.max(
				MIN_BOX_WIDTH,
				Math.min(MAX_BOX_WIDTH, tui.terminal.columns - VERTICAL_MARGIN * 2),
			);
			return new SideQuestionOverlay({
				ui: tui,
				theme,
				modelRegistry: ctx.modelRegistry,
				model,
				context,
				done: () => done(),
				question: presetQuestion,
				historyFile,
				initialTurns,
				loadWarning,
				overlayOptions,
			});
		},
		{ overlay: true, overlayOptions },
	);
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("btw", {
		description: "Ask side questions about this session; answers stay out of the conversation",
		handler: async (args, ctx) => {
			await openSideQuestion(ctx, args.trim());
		},
	});

	pi.registerShortcut("alt+/", {
		description: "Ask a side question about this session (btw)",
		handler: async (ctx) => {
			await openSideQuestion(ctx, "");
		},
	});
}
