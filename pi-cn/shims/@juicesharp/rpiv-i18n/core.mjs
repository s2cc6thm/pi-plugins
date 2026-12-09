import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const tables = new Map();

function dataDirs() {
	const dirs = [];
	if (process.env.PI_CN_HOME) dirs.push(join(process.env.PI_CN_HOME, "data", "packages"));
	const root = process.env.PI_MANAGED_INSTALL_ROOT;
	const agent = root ? dirname(root) : join(homedir(), ".pi", "agent");
	dirs.push(join(agent, "extensions", "pi-cn", "data", "packages"));
	return dirs;
}

function readTable(namespace) {
	const fileName = `${namespace.replaceAll("/", "__")}.json`;
	for (const dir of dataDirs()) {
		try {
			const payload = JSON.parse(readFileSync(join(dir, fileName), "utf8"));
			if (payload && typeof payload === "object") return payload;
		} catch {
			continue;
		}
	}
	return {};
}

export function table(namespace) {
	let table = tables.get(namespace);
	if (!table) {
		table = readTable(namespace);
		tables.set(namespace, table);
	}
	return table;
}

export function translate(namespace, key, fallback) {
	const value = table(namespace)[key];
	return typeof value === "string" && value.length > 0 ? value : fallback;
}

export function mergeLocales(namespace, moduleUrl) {
	if (!moduleUrl) return;
	try {
		const payload = JSON.parse(readFileSync(fileURLToPath(new URL("./locales/zh.json", moduleUrl)), "utf8"));
		const current = table(namespace);
		for (const [key, value] of Object.entries(payload)) {
			if (key.startsWith("_")) continue;
			if (typeof value === "string" && value.length > 0 && current[key] === undefined) current[key] = value;
		}
	} catch {
	}
}
