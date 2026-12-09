import { launcherStatus, patchLaunchers } from "../core/launcher.mjs";

const results = process.argv.includes("--status") ? launcherStatus() : patchLaunchers();
for (const result of results) console.log(`${result.file}\t${result.status}`);
