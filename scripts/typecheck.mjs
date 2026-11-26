import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = path.join(root, ".esbuild-tmp");
mkdirSync(tmp, { recursive: true });
const result = spawnSync(
  process.execPath,
  [path.join(root, "node_modules", "typescript", "bin", "tsc"), "--noEmit"],
  { cwd: root, stdio: "inherit", env: { ...process.env, TEMP: tmp, TMP: tmp } }
);
process.exit(result.status ?? 1);
