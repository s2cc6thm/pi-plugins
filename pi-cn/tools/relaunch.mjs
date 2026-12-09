import { spawn } from "node:child_process";

const delay = Number(process.argv[2] ?? "1200");
const command = process.argv[3];
const args = process.argv.slice(4);

if (!command) process.exit(2);

setTimeout(() => {
	const child = spawn(command, args, { stdio: "inherit", env: process.env });
	child.on("error", () => process.exit(1));
	child.on("exit", (code) => process.exit(code ?? 0));
}, delay);
