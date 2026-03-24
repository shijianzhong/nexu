import { execFileSync, spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const electronRoot = resolve(scriptDir, "..");
const repoRoot =
  process.env.NEXU_WORKSPACE_ROOT ?? resolve(electronRoot, "../..");
const desktopPackageJsonPath = resolve(electronRoot, "package.json");
const require = createRequire(import.meta.url);
const rmWithRetriesOptions = {
  recursive: true,
  force: true,
  maxRetries: 5,
  retryDelay: 200,
};

function parseEnvFile(content) {
  const values = {};

  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    values[key] = value;
  }

  return values;
}

function getGitValue(args) {
  try {
    return execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

async function loadDesktopEnv() {
  const envPath = resolve(electronRoot, ".env");

  try {
    const content = await readFile(envPath, "utf8");
    return parseEnvFile(content);
  } catch {
    return {};
  }
}

function run(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      env: options.env ?? process.env,
      stdio: "inherit",
    });

    child.once("error", rejectRun);
    child.once("exit", (code) => {
      if (code === 0) {
        resolveRun();
        return;
      }

      rejectRun(
        new Error(
          `${command} ${args.join(" ")} exited with code ${code ?? "null"}.`,
        ),
      );
    });
  });
}

async function runElectronBuilder(args, options = {}) {
  const electronBuilderCli = require.resolve("electron-builder/cli.js", {
    paths: [electronRoot, repoRoot],
  });

  await run(process.execPath, [electronBuilderCli, ...args], {
    cwd: options.cwd ?? electronRoot,
    env: options.env ?? process.env,
  });
}

async function ensureBuildConfig() {
  const configPath = resolve(electronRoot, "build-config.json");
  const isCi =
    process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true";
  let existingConfig = {};
  const desktopPackage = JSON.parse(
    await readFile(desktopPackageJsonPath, "utf8"),
  );

  if (isCi) {
    try {
      const existing = await readFile(configPath, "utf8");
      existingConfig = JSON.parse(existing);
      console.log("[dist:linux] preserving CI-generated build-config.json");
    } catch {}
  } else {
    await rm(configPath, { force: true });
  }

  const envPath = resolve(electronRoot, ".env");
  let fileEnv = {};
  try {
    fileEnv = parseEnvFile(await readFile(envPath, "utf8"));
  } catch {}
  const merged = { ...fileEnv, ...process.env };
  const gitBranch = getGitValue(["rev-parse", "--abbrev-ref", "HEAD"]);
  const gitCommit = getGitValue(["rev-parse", "HEAD"]);

  const defaultMetadata = {
    NEXU_DESKTOP_BUILD_SOURCE: merged.NEXU_DESKTOP_BUILD_SOURCE ?? "local-dist",
    NEXU_DESKTOP_BUILD_BRANCH:
      merged.NEXU_DESKTOP_BUILD_BRANCH ?? (gitBranch || undefined),
    NEXU_DESKTOP_BUILD_COMMIT:
      merged.NEXU_DESKTOP_BUILD_COMMIT ?? (gitCommit || undefined),
    NEXU_DESKTOP_BUILD_TIME:
      merged.NEXU_DESKTOP_BUILD_TIME ?? new Date().toISOString(),
  };

  const config = {
    NEXU_CLOUD_URL:
      merged.NEXU_CLOUD_URL ??
      existingConfig.NEXU_CLOUD_URL ??
      "https://nexu.io",
    NEXU_LINK_URL: merged.NEXU_LINK_URL ?? existingConfig.NEXU_LINK_URL ?? null,
    ...((merged.NEXU_SENTRY_ENV ?? existingConfig.NEXU_SENTRY_ENV)
      ? {
          NEXU_SENTRY_ENV:
            merged.NEXU_SENTRY_ENV ?? existingConfig.NEXU_SENTRY_ENV,
        }
      : {}),
    NEXU_DESKTOP_APP_VERSION:
      merged.NEXU_DESKTOP_APP_VERSION ??
      existingConfig.NEXU_DESKTOP_APP_VERSION ??
      (typeof desktopPackage.version === "string"
        ? desktopPackage.version
        : undefined) ??
      merged.npm_package_version ??
      undefined,
    ...((merged.NEXU_DESKTOP_SENTRY_DSN ??
    existingConfig.NEXU_DESKTOP_SENTRY_DSN)
      ? {
          NEXU_DESKTOP_SENTRY_DSN:
            merged.NEXU_DESKTOP_SENTRY_DSN ??
            existingConfig.NEXU_DESKTOP_SENTRY_DSN,
        }
      : {}),
    ...((merged.NEXU_UPDATE_FEED_URL ?? existingConfig.NEXU_UPDATE_FEED_URL)
      ? {
          NEXU_UPDATE_FEED_URL:
            merged.NEXU_UPDATE_FEED_URL ?? existingConfig.NEXU_UPDATE_FEED_URL,
        }
      : {}),
    ...((merged.NEXU_DESKTOP_AUTO_UPDATE_ENABLED ??
    existingConfig.NEXU_DESKTOP_AUTO_UPDATE_ENABLED)
      ? {
          NEXU_DESKTOP_AUTO_UPDATE_ENABLED:
            merged.NEXU_DESKTOP_AUTO_UPDATE_ENABLED ??
            existingConfig.NEXU_DESKTOP_AUTO_UPDATE_ENABLED,
        }
      : {}),
    NEXU_DESKTOP_BUILD_SOURCE:
      merged.NEXU_DESKTOP_BUILD_SOURCE ??
      existingConfig.NEXU_DESKTOP_BUILD_SOURCE ??
      defaultMetadata.NEXU_DESKTOP_BUILD_SOURCE,
    ...((merged.NEXU_DESKTOP_BUILD_BRANCH ??
    existingConfig.NEXU_DESKTOP_BUILD_BRANCH ??
    defaultMetadata.NEXU_DESKTOP_BUILD_BRANCH)
      ? {
          NEXU_DESKTOP_BUILD_BRANCH:
            merged.NEXU_DESKTOP_BUILD_BRANCH ??
            existingConfig.NEXU_DESKTOP_BUILD_BRANCH ??
            defaultMetadata.NEXU_DESKTOP_BUILD_BRANCH,
        }
      : {}),
    ...((merged.NEXU_DESKTOP_BUILD_COMMIT ??
    existingConfig.NEXU_DESKTOP_BUILD_COMMIT ??
    defaultMetadata.NEXU_DESKTOP_BUILD_COMMIT)
      ? {
          NEXU_DESKTOP_BUILD_COMMIT:
            merged.NEXU_DESKTOP_BUILD_COMMIT ??
            existingConfig.NEXU_DESKTOP_BUILD_COMMIT ??
            defaultMetadata.NEXU_DESKTOP_BUILD_COMMIT,
        }
      : {}),
    NEXU_DESKTOP_BUILD_TIME:
      merged.NEXU_DESKTOP_BUILD_TIME ??
      existingConfig.NEXU_DESKTOP_BUILD_TIME ??
      defaultMetadata.NEXU_DESKTOP_BUILD_TIME,
  };

  await writeFile(configPath, JSON.stringify(config, null, 2));
}

async function getElectronVersion() {
  const electronPackageJsonPath = require.resolve("electron/package.json", {
    paths: [electronRoot, repoRoot],
  });
  const electronPackageJson = JSON.parse(
    await readFile(electronPackageJsonPath, "utf8"),
  );

  if (typeof electronPackageJson.version !== "string") {
    throw new Error(
      `Unable to determine Electron version from ${electronPackageJsonPath}.`,
    );
  }

  return electronPackageJson.version;
}

function resolveArch() {
  if (process.argv.includes("--x64")) {
    return "x64";
  }
  if (process.argv.includes("--arm64")) {
    return "arm64";
  }
  if (process.arch === "arm64") {
    return "arm64";
  }
  return "x64";
}

async function main() {
  await ensureBuildConfig();

  const desktopEnv = await loadDesktopEnv();
  const env = {
    ...process.env,
    ...desktopEnv,
    NEXU_WORKSPACE_ROOT: repoRoot,
  };
  const releaseRoot = env.NEXU_DESKTOP_RELEASE_DIR
    ? resolve(env.NEXU_DESKTOP_RELEASE_DIR)
    : resolve(electronRoot, "release");

  const arch = resolveArch();
  const outputRoot = resolve(releaseRoot, `linux-${arch}`);

  await rm(outputRoot, rmWithRetriesOptions);
  await rm(resolve(electronRoot, ".dist-runtime"), rmWithRetriesOptions);

  await run("pnpm", ["--dir", repoRoot, "--filter", "@nexu/shared", "build"], {
    env,
  });
  await run(
    "pnpm",
    ["--dir", repoRoot, "--filter", "@nexu/controller", "build"],
    { env },
  );
  await run("pnpm", ["--dir", repoRoot, "openclaw-runtime:install"], { env });
  await run("pnpm", ["--dir", repoRoot, "--filter", "@nexu/web", "build"], {
    env,
  });
  await run("pnpm", ["run", "build"], { cwd: electronRoot, env });
  await run("node", [resolve(scriptDir, "upload-sourcemaps.mjs")], {
    cwd: electronRoot,
    env,
  });
  await run(
    "node",
    [resolve(scriptDir, "prepare-runtime-sidecars.mjs"), "--release"],
    { cwd: electronRoot, env },
  );

  const electronVersion = await getElectronVersion();
  let buildVersion = "dev";
  try {
    buildVersion = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {}

  await runElectronBuilder([
    "--linux",
    arch === "arm64" ? "--arm64" : "--x64",
    "--publish",
    "never",
    `--config.electronVersion=${electronVersion}`,
    `--config.buildVersion=${buildVersion}`,
    `--config.directories.output=${outputRoot}`,
  ]);
}

await main();
