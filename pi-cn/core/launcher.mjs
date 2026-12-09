import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const MARK_START = ">>> pi-cn >>>";
const MARK_END = "<<< pi-cn <<<";

export function pluginHome() {
	return process.env.PI_CN_HOME ?? join(homedir(), ".pi", "agent", "extensions", "pi-cn");
}

export function agentHome() {
	const root = process.env.PI_MANAGED_INSTALL_ROOT;
	if (root) return dirname(root);
	const home = pluginHome();
	const parts = home.split(/[\\/]/);
	parts.length -= 2;
	return parts.join("\\");
}

function shBlock() {
	return `# ${MARK_START}
pi_cn_home=\$HOME/work/pi-plugins/pi-cn
if [ -n "\$PI_CN_HOME" ] && [ -f "\$PI_CN_HOME/loader/register.mjs" ]; then pi_cn_home=\$PI_CN_HOME; fi
if [ -f "\$pi_cn_home/loader/register.mjs" ]; then
  pi_cn_url="file:///\$(cygpath -m "\$pi_cn_home" 2>/dev/null || printf '%s' "\$pi_cn_home")/loader/register.mjs"
  case "\$NODE_OPTIONS" in
    *pi-cn/loader/register.mjs*) ;;
    *) NODE_OPTIONS="--import=\$pi_cn_url\${NODE_OPTIONS:+ \$NODE_OPTIONS}" ;;
  esac
  pi_cn_shims="\$(cygpath -m "\$pi_cn_home/shims" 2>/dev/null || printf '%s' "\$pi_cn_home/shims")"
  export NODE_OPTIONS
  export PI_CN_HOME="\$pi_cn_home"
  export NODE_PATH="\$pi_cn_shims\${NODE_PATH:+;\$NODE_PATH}"
fi
# ${MARK_END}`;
}

function cmdBlock() {
	return `rem ${MARK_START}
set "PI_CN_HOME=%USERPROFILE%\\work\\pi-plugins\\pi-cn"
if exist "%PI_CN_HOME%\\loader\\register.mjs" (
  set "NODE_OPTIONS=--import=file:///%PI_CN_HOME:\\=/%/loader/register.mjs %NODE_OPTIONS%"
  set "NODE_PATH=%PI_CN_HOME%\\shims;%NODE_PATH%"
)
rem ${MARK_END}`;
}

function ps1Block() {
	return `# ${MARK_START}
$env:PI_CN_HOME = Join-Path $HOME "work/pi-plugins/pi-cn"
$piCnRegister = Join-Path $env:PI_CN_HOME "loader/register.mjs"
if (Test-Path $piCnRegister) {
  $env:NODE_OPTIONS = "--import=file:///" + ($piCnRegister -replace '\\\\','/') + " " + $env:NODE_OPTIONS
  $env:NODE_PATH = (Join-Path $env:PI_CN_HOME "shims") + ";" + $env:NODE_PATH
}
# ${MARK_END}`;
}

const TARGETS = [
	{ file: "pi", block: shBlock, anchor: 'exec "$pi_release_bin" "$@"' },
	{ file: "pi.cmd", block: cmdBlock, anchor: "@ECHO off" },
	{ file: "pi.ps1", block: ps1Block, anchor: "if ($MyInvocation.ExpectingInput) {" },
];

function replaceBlock(text, block) {
	const start = text.indexOf(MARK_START);
	const end = text.indexOf(MARK_END);
	if (start !== -1 && end !== -1 && end > start) {
		const lineStart = text.lastIndexOf("\n", start);
		const lineEnd = text.indexOf("\n", end);
		const before = text.slice(0, lineStart + 1);
		const after = lineEnd === -1 ? "" : text.slice(lineEnd + 1);
		return `${before}${block}\n${after}`;
	}
	return undefined;
}

function insertBlock(text, block, anchor) {
	const index = text.indexOf(anchor);
	if (index === -1) return undefined;
	const lineStart = text.lastIndexOf("\n", index) + 1;
	if (lineStart <= 0) return `${block}\n${text}`;
	return `${text.slice(0, lineStart)}${block}\n${text.slice(lineStart)}`;
}

export function patchLaunchers() {
	const binDir = join(agentHome(), "bin");
	const results = [];
	for (const target of TARGETS) {
		const path = join(binDir, target.file);
		const result = { file: target.file, status: "missing" };
		if (!existsSync(path)) {
			results.push(result);
			continue;
		}
		const text = readFileSync(path, "utf8");
		if (text.includes(MARK_START) && text.includes(MARK_END)) {
			const replaced = replaceBlock(text, target.block());
			if (replaced === undefined || replaced === text) {
				result.status = "present";
				results.push(result);
				continue;
			}
			const temp = `${path}.tmp-${process.pid}`;
			writeFileSync(temp, replaced, "utf8");
			renameSync(temp, path);
			result.status = "updated";
			results.push(result);
			continue;
		}
		const inserted = insertBlock(text, target.block(), target.anchor);
		if (inserted === undefined) {
			result.status = "no-anchor";
			results.push(result);
			continue;
		}
		copyFileSync(path, `${path}.pi-cn.bak`);
		const temp = `${path}.tmp-${process.pid}`;
		writeFileSync(temp, inserted, "utf8");
		renameSync(temp, path);
		result.status = "patched";
		results.push(result);
	}
	return results;
}

export function launcherStatus() {
	const binDir = join(agentHome(), "bin");
	const results = [];
	for (const target of TARGETS) {
		const path = join(binDir, target.file);
		if (!existsSync(path)) {
			results.push({ file: target.file, status: "missing" });
			continue;
		}
		const text = readFileSync(path, "utf8");
		results.push({ file: target.file, status: text.includes(MARK_START) ? "present" : "absent" });
	}
	return results;
}
