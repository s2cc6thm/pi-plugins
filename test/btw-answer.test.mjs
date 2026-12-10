import assert from "node:assert/strict";
import test from "node:test";
import { emptyAnswerNotice, shouldRetryEmptyAnswer } from "../btw-answer.ts";

test("answers with text are never retried", () => {
	assert.equal(shouldRetryEmptyAnswer({ answerChars: 12, stopReason: "stop", reasoningSeen: false }), false);
	assert.equal(shouldRetryEmptyAnswer({ answerChars: 1, stopReason: "length", reasoningSeen: true }), false);
});

test("reasoning-only answers are retried", () => {
	assert.equal(shouldRetryEmptyAnswer({ answerChars: 0, stopReason: "length", reasoningSeen: true }), true);
	assert.equal(shouldRetryEmptyAnswer({ answerChars: 0, stopReason: "stop", reasoningSeen: true }), true);
});

test("truncated empty answers are retried", () => {
	assert.equal(shouldRetryEmptyAnswer({ answerChars: 0, stopReason: "length", reasoningSeen: false }), true);
});

test("plain empty answers are not retried", () => {
	assert.equal(shouldRetryEmptyAnswer({ answerChars: 0, stopReason: "stop", reasoningSeen: false }), false);
});

test("notice explains reasoning budget exhaustion", () => {
	const notice = emptyAnswerNotice({ answerChars: 0, stopReason: "length", reasoningSeen: true }, 6000);
	assert.match(notice, /6000-token budget on reasoning/);
	assert.match(notice, /turn thinking off/);
});

test("notice explains truncation", () => {
	const notice = emptyAnswerNotice({ answerChars: 0, stopReason: "length", reasoningSeen: false }, 1500);
	assert.match(notice, /cut off at 1500 tokens/);
});

test("notice falls back to empty text", () => {
	assert.equal(
		emptyAnswerNotice({ answerChars: 0, stopReason: "stop", reasoningSeen: false }, 1500),
		"No answer: the model returned no text.",
	);
});

test("notice is empty when an answer exists", () => {
	assert.equal(emptyAnswerNotice({ answerChars: 3, stopReason: "stop", reasoningSeen: false }, 1500), "");
});
