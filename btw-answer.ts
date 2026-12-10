export interface AnswerAttempt {
	answerChars: number;
	stopReason: string;
	reasoningSeen: boolean;
}

export function shouldRetryEmptyAnswer(attempt: AnswerAttempt): boolean {
	if (attempt.answerChars > 0) {
		return false;
	}
	return attempt.reasoningSeen || attempt.stopReason === "length";
}

export function emptyAnswerNotice(attempt: AnswerAttempt, budget: number): string {
	if (attempt.answerChars > 0) {
		return "";
	}
	if (attempt.reasoningSeen) {
		return `No answer: the model spent the whole ${budget}-token budget on reasoning. Ask something shorter, or use a model that can turn thinking off.`;
	}
	if (attempt.stopReason === "length") {
		return `No answer: the reply was cut off at ${budget} tokens. Ask something shorter.`;
	}
	return "No answer: the model returned no text.";
}
