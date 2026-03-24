import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "out");
const releaseDir = path.join(outDir, "release");

const mergeTargets = [
  {
    name: "macOS",
    ymlName: "latest-mac.yml",
    dirs: ["darwin-arm64", "darwin-x64"],
  },
  {
    name: "Windows",
    ymlName: "latest.yml",
    dirs: ["win32-x64", "win32-arm64"],
  },
];

const collectExtensions = [
  ".dmg",
  ".zip",
  ".exe",
  ".appimage",
  ".tar.gz",
  ".yml",
];

function loadYml(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  return yaml.load(raw);
}

function mergeFiles(existing, incoming) {
  const urls = new Set(existing.map((file) => file.url));
  for (const file of incoming) {
    if (!urls.has(file.url)) {
      existing.push(file);
      urls.add(file.url);
    }
  }
  return existing;
}

function laterDate(a, b) {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return new Date(a) > new Date(b) ? a : b;
}

function mergeTarget(target) {
  const ymls = [];

  for (const dir of target.dirs) {
    const filePath = path.join(outDir, dir, target.ymlName);
    const data = loadYml(filePath);
    if (data) {
      ymls.push({ dir, data });
    }
  }

  if (ymls.length === 0) {
    console.warn(
      `[merge] skipping ${target.name}: ${target.ymlName} not found`,
    );
    return null;
  }

  const versions = [...new Set(ymls.map((entry) => entry.data.version))];
  if (versions.length > 1) {
    throw new Error(
      `[merge] ${target.name} version mismatch: ${versions.join(" vs ")}`,
    );
  }

  const merged = { ...ymls[0].data };
  merged.files = [...(merged.files || [])];

  for (let i = 1; i < ymls.length; i++) {
    const incoming = ymls[i].data;
    mergeFiles(merged.files, incoming.files || []);
    merged.releaseDate = laterDate(merged.releaseDate, incoming.releaseDate);
  }

  const { path: _path, sha512: _sha512, ...cleaned } = merged;
  return cleaned;
}

function shouldCollect(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".blockmap")) {
    return false;
  }
  for (const ext of collectExtensions) {
    if (lower.endsWith(ext)) {
      return true;
    }
  }
  return false;
}

function collectArtifacts() {
  let count = 0;

  for (const target of mergeTargets) {
    for (const dir of target.dirs) {
      const dirPath = path.join(outDir, dir);
      if (!fs.existsSync(dirPath)) {
        continue;
      }
      for (const file of fs.readdirSync(dirPath)) {
        if (!shouldCollect(file)) {
          continue;
        }
        if (file.toLowerCase().endsWith(".yml")) {
          continue;
        }
        const src = path.join(dirPath, file);
        const dest = path.join(releaseDir, file);
        if (fs.existsSync(dest)) {
          continue;
        }
        fs.copyFileSync(src, dest);
        count++;
      }
    }
  }

  const linuxDir = path.join(outDir, "linux-x64");
  if (fs.existsSync(linuxDir)) {
    for (const file of fs.readdirSync(linuxDir)) {
      if (!shouldCollect(file)) {
        continue;
      }
      if (file.toLowerCase().endsWith(".yml")) {
        continue;
      }
      const src = path.join(linuxDir, file);
      const dest = path.join(releaseDir, file);
      if (fs.existsSync(dest)) {
        continue;
      }
      fs.copyFileSync(src, dest);
      count++;
    }
  }

  return count;
}

function main() {
  fs.mkdirSync(releaseDir, { recursive: true });

  for (const target of mergeTargets) {
    const merged = mergeTarget(target);
    if (!merged) {
      continue;
    }

    const outPath = path.join(releaseDir, target.ymlName);
    const content = yaml.dump(merged, { lineWidth: -1 });
    fs.writeFileSync(outPath, content, "utf8");
    console.log(
      `[merge] ${target.name}: ${target.ymlName} (${(merged.files || []).length} files) -> ${outPath}`,
    );
  }

  const linuxYmlCandidates = [
    path.join(outDir, "linux-x64", "latest-linux.yml"),
    path.join(outDir, "linux-x64", "latest.yml"),
  ];
  for (const candidate of linuxYmlCandidates) {
    if (fs.existsSync(candidate)) {
      fs.copyFileSync(candidate, path.join(releaseDir, "latest-linux.yml"));
      break;
    }
  }

  const artifactCount = collectArtifacts();
  console.log(
    `[merge] collected ${artifactCount} artifacts into ${releaseDir}`,
  );
}

main();
