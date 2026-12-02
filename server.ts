import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const isTsxRuntime = process.execArgv.some((arg) => arg.includes("tsx"));
const isAiStudioDevPreview = Boolean(process.env.K_SERVICE?.startsWith("ais-dev-"));
const isExplicitDev = process.env.NODE_ENV === "development";
const isProdRuntime =
  !isTsxRuntime &&
  !isExplicitDev &&
  !isAiStudioDevPreview &&
  (process.env.NODE_ENV === "production" || Boolean(process.env.K_SERVICE));

const bundledServerPath = path.resolve(process.cwd(), "dist-server", "server.mjs");

if (isProdRuntime && fs.existsSync(bundledServerPath)) {
  await import(pathToFileURL(bundledServerPath).href);
} else {
  if (!isTsxRuntime) {
    const { register } = await import("tsx/esm/api");
    register();
  }
  await import("./src/server/app.ts");
}
