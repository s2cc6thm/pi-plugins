const QUOTES = new Set(['"', "'", "`"]);

function skipString(source, index) {
	const quote = source[index];
	let i = index + 1;
	while (i < source.length) {
		const ch = source[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === quote) return i + 1;
		if (quote === "`" && ch === "$" && source[i + 1] === "{") {
			i = skipInterpolation(source, i + 2);
			continue;
		}
		i++;
	}
	return i;
}

function skipInterpolation(source, index) {
	let depth = 1;
	let i = index;
	while (i < source.length && depth > 0) {
		const ch = source[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "{") {
			depth++;
			i++;
			continue;
		}
		if (ch === "}") {
			depth--;
			i++;
			continue;
		}
		if (QUOTES.has(ch)) {
			i = skipString(source, i);
			continue;
		}
		i++;
	}
	return i;
}

export function unescapeLiteral(raw, quote) {
	let out = "";
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch !== "\\") {
			out += ch;
			continue;
		}
		const next = raw[i + 1];
		if (next === undefined) {
			out += "\\";
			break;
		}
		i++;
		switch (next) {
			case "n":
				out += "\n";
				break;
			case "r":
				out += "\r";
				break;
			case "t":
				out += "\t";
				break;
			case "b":
				out += "\b";
				break;
			case "f":
				out += "\f";
				break;
			case "v":
				out += "\v";
				break;
			case "0":
				out += "\0";
				break;
			case "x": {
				const hex = raw.slice(i + 1, i + 3);
				if (/^[0-9a-fA-F]{2}$/.test(hex)) {
					out += String.fromCharCode(Number.parseInt(hex, 16));
					i += 2;
				} else {
					out += `\\x${hex}`;
					i += 2;
				}
				break;
			}
			case "u": {
				if (raw[i + 1] === "{") {
					const close = raw.indexOf("}", i + 2);
					const hex = close === -1 ? "" : raw.slice(i + 2, close);
					if (hex && /^[0-9a-fA-F]+$/.test(hex)) {
						out += String.fromCodePoint(Number.parseInt(hex, 16));
						i = close;
					} else {
						out += "\\u";
					}
					break;
				}
				const hex = raw.slice(i + 1, i + 5);
				if (/^[0-9a-fA-F]{4}$/.test(hex)) {
					out += String.fromCharCode(Number.parseInt(hex, 16));
					i += 4;
				} else {
					out += `\\u${hex}`;
					i += 4;
				}
				break;
			}
			case "\n":
				break;
			default:
				out += next;
		}
	}
	if (quote === "`") return out;
	return out;
}

export function escapeLiteral(value, quote) {
	let out = "";
	for (let index = 0; index < value.length; index++) {
		const ch = value[index];
		if (quote === "`" && ch === "$" && value[index + 1] === "{") {
			const close = findInterpolationEnd(value, index + 2);
			if (close !== -1) {
				out += value.slice(index, close + 1);
				index = close;
				continue;
			}
			out += "\\$";
			continue;
		}
		if (ch === "\\") {
			out += "\\\\";
			continue;
		}
		if (ch === quote) {
			out += `\\${quote}`;
			continue;
		}
		if (ch === "\n") {
			out += "\\n";
			continue;
		}
		if (ch === "\r") {
			out += "\\r";
			continue;
		}
		if (ch === "\t") {
			out += "\\t";
			continue;
		}
		const code = ch.codePointAt(0) ?? 0;
		if (code < 0x20 || code === 0x7f) {
			out += `\\u${code.toString(16).padStart(4, "0")}`;
			continue;
		}
		if (code === 0x2028 || code === 0x2029) {
			out += `\\u${code.toString(16)}`;
			continue;
		}
		out += ch;
	}
	return out;
}

export function findInterpolationEnd(value, index) {
	let depth = 1;
	let i = index;
	while (i < value.length) {
		const ch = value[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "{") {
			depth++;
			i++;
			continue;
		}
		if (ch === "}") {
			depth--;
			if (depth === 0) return i;
			i++;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			i++;
			while (i < value.length) {
				if (value[i] === "\\") {
					i += 2;
					continue;
				}
				if (value[i] === ch) {
					i++;
					break;
				}
				i++;
			}
			continue;
		}
		i++;
	}
	return -1;
}

export function placeholders(value) {
	const found = value.match(/\$\{[\w$.[\]]+\}/g) ?? [];
	return found.map((item) => item.replace(/\s+/g, "")).sort();
}

const REGEX_PRECEDERS = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "~", "^", ">", "<", "/"]);

function skipLineComment(source, index) {
	let i = index;
	while (i < source.length && source[i] !== "\n") i++;
	return i;
}

function skipBlockComment(source, index) {
	const end = source.indexOf("*/", index + 2);
	return end === -1 ? source.length : end + 2;
}

function skipRegexLiteral(source, index) {
	let i = index + 1;
	let inClass = false;
	while (i < source.length) {
		const ch = source[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (inClass) {
			if (ch === "]") inClass = false;
			i++;
			continue;
		}
		if (ch === "[") {
			inClass = true;
			i++;
			continue;
		}
		if (ch === "/") {
			i++;
			break;
		}
		if (ch === "\n") break;
		i++;
	}
	while (i < source.length && /[a-z]/i.test(source[i])) i++;
	return i;
}

export function scanLiterals(source) {
	const literals = [];
	let i = 0;
	let lastSignificant = "";
	while (i < source.length) {
		const ch = source[i];
		if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
			i++;
			continue;
		}
		if (ch === "/") {
			const next = source[i + 1];
			if (next === "/") {
				i = skipLineComment(source, i + 2);
				continue;
			}
			if (next === "*") {
				i = skipBlockComment(source, i);
				continue;
			}
			if (REGEX_PRECEDERS.has(lastSignificant)) {
				i = skipRegexLiteral(source, i);
				lastSignificant = "/";
				continue;
			}
			lastSignificant = "/";
			i++;
			continue;
		}
		if (!QUOTES.has(ch)) {
			lastSignificant = ch === ")" || ch === "]" ? ch : ch;
			i++;
			continue;
		}
		const start = i;
		const quote = ch;
		const contentStart = i + 1;
		i = contentStart;
		const templateParts = [];
		const nestedLiterals = [];
		let closed = false;
		let contentEnd = contentStart;
		while (i < source.length) {
			const current = source[i];
			if (current === "\\") {
				i += 2;
				continue;
			}
			if (current === quote) {
				closed = true;
				contentEnd = i;
				i++;
				break;
			}
			if (quote === "`" && current === "$" && source[i + 1] === "{") {
				const expressionStart = i + 2;
				const expressionEnd = skipInterpolation(source, expressionStart);
				templateParts.push(source.slice(expressionStart, Math.max(expressionStart, expressionEnd - 1)));
				for (const nested of scanLiterals(source.slice(expressionStart, Math.max(expressionStart, expressionEnd - 1)))) {
					nestedLiterals.push({
						...nested,
						start: nested.start + expressionStart,
						end: nested.end + expressionStart,
					});
				}
				i = expressionEnd;
				continue;
			}
			if (current === "\n" && quote !== "`") break;
			i++;
		}
		if (!closed) {
			i = start + 1;
			continue;
		}
		const raw = source.slice(contentStart, contentEnd);
		literals.push({ start, end: i, quote, raw, value: unescapeLiteral(raw, quote), templateParts });
		for (const nested of nestedLiterals) literals.push(nested);
		lastSignificant = quote;
	}
	literals.sort((a, b) => a.start - b.start);
	return literals;
}

export function rewriteLiterals(source, resolve) {
	const literals = scanLiterals(source);
	let out = "";
	let cursor = 0;
	let changed = 0;
	const applied = [];
	for (const literal of literals) {
		if (literal.start < cursor) continue;
		const prefix = source.slice(Math.max(0, literal.start - 24), literal.start);
		const replacement = resolve(literal, prefix);
		if (replacement === undefined || replacement === literal.value) continue;
		out += source.slice(cursor, literal.start);
		out += literal.quote + escapeLiteral(replacement, literal.quote) + literal.quote;
		cursor = literal.end;
		changed++;
		applied.push(literal.value);
	}
	if (changed === 0) return { source, changed, applied };
	out += source.slice(cursor);
	return { source: out, changed, applied };
}
