import { readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function agentDir() {
	const root = process.env.PI_MANAGED_INSTALL_ROOT;
	if (root) return dirname(root);
	return join(homedir(), ".pi", "agent");
}

export function statsPath() {
	return join(agentDir(), "pi-cn-stats.json");
}

export function configPath() {
	return join(agentDir(), "pi-cn.json");
}

export function readJson(path, fallback) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return fallback;
	}
}

export function writeJson(path, value) {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.tmp-${process.pid}`;
	writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
	renameSync(temp, path);
}
