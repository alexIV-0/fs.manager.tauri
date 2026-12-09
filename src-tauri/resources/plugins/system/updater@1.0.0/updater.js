var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// plugins-dev/updater/updater.ts
function detectPlatform() {
  const ua = navigator.userAgent.toLowerCase();
  const platform = navigator.platform?.toLowerCase() ?? "";
  if (ua.includes("mac") || platform.includes("mac")) {
    const isArm = ua.includes("arm") || platform.includes("arm") || ua.includes("aarch64");
    return isArm ? "darwin-aarch64" : "darwin-x86_64";
  }
  if (ua.includes("win") || platform.includes("win")) return "windows-x86_64";
  return "linux-x86_64";
}
__name(detectPlatform, "detectPlatform");
var PLATFORM_PATTERNS = {
  "darwin-aarch64": [/aarch64\.dmg$/i, /arm64\.dmg$/i, /darwin.*arm.*\.dmg$/i],
  "darwin-x86_64": [/x64\.dmg$/i, /x86_64\.dmg$/i, /darwin.*x64.*\.dmg$/i, /\.dmg$/i],
  "windows-x86_64": [/x64[-_]setup\.exe$/i, /\.msi$/i, /x64\.exe$/i, /setup\.exe$/i, /\.exe$/i],
  "linux-x86_64": [/amd64\.AppImage$/i, /x86_64\.AppImage$/i, /\.AppImage$/i, /\.deb$/i]
};
function getPlatformAsset(assets) {
  const platform = detectPlatform();
  const patterns = PLATFORM_PATTERNS[platform];
  for (const pattern of patterns) {
    const found = assets.find((a) => pattern.test(a.name));
    if (found) return found;
  }
  return null;
}
__name(getPlatformAsset, "getPlatformAsset");
function getCurrentPlatform() {
  return detectPlatform();
}
__name(getCurrentPlatform, "getCurrentPlatform");
async function fetchReleases(owner, repo, http) {
  const response = await http.fetch(
    `https://api.github.com/repos/${owner}/${repo}/releases`,
    {
      headers: [
        ["Accept", "application/vnd.github.v3+json"],
        ["User-Agent", "fsManager-updater"]
      ]
    }
  );
  if (!response.ok) {
    throw new Error(`GitHub API error ${response.status}: ${response.body}`);
  }
  const releases = JSON.parse(response.body);
  return releases.filter((r) => !r.draft).sort(
    (a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime()
  );
}
__name(fetchReleases, "fetchReleases");
async function downloadAndOpen(downloadUrl, filename, http, paths, system) {
  const tmpDir = await paths.tmpdir();
  const dest = `${tmpDir}/${filename}`;
  await http.download(downloadUrl, dest, {
    headers: [["User-Agent", "fsManager-updater"]]
  });
  await system.openPath(dest);
  return dest;
}
__name(downloadAndOpen, "downloadAndOpen");
function compareVersions(a, b) {
  const normalize = /* @__PURE__ */ __name((v) => v.replace(/^v/, "").split(".").map(Number), "normalize");
  const pa = normalize(a);
  const pb = normalize(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
__name(compareVersions, "compareVersions");
function normalizeVersion(tag) {
  return tag.replace(/^v/, "");
}
__name(normalizeVersion, "normalizeVersion");
export {
  compareVersions,
  downloadAndOpen,
  fetchReleases,
  getCurrentPlatform,
  getPlatformAsset,
  normalizeVersion
};
