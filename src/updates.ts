import { invoke } from "@tauri-apps/api/core";

export const APP_VERSION = "0.2.0";

const GITHUB_REPO_BASE = "https://github.com/rodrigojcgoncalves/TrueKeyBox/";
const GITHUB_RELEASES_API_URL =
  "https://api.github.com/repos/rodrigojcgoncalves/TrueKeyBox/releases/latest";

export const GITHUB_RELEASES_LATEST_URL = `${GITHUB_REPO_BASE}releases/latest`;
export const GITHUB_BUG_REPORT_URL = `${GITHUB_REPO_BASE}issues/new?template=bug_report.yml&app_version=${APP_VERSION}&os=Windows`;

const UPDATE_CHECK_TIMEOUT_MS = 4500;

export interface UpdateCheckResult {
  hasUpdate: boolean;
  latestVersion: string;
  releaseUrl: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

interface GithubReleaseResponse {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const m = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  return {
    major,
    minor,
    patch,
    prerelease: m[4] ?? null,
  };
}

export function compareSemver(a: string, b: string): number | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return pa.prerelease.localeCompare(pb.prerelease, "en-US", { numeric: true });
}

export function isNewerVersion(remoteTag: string, currentVersion = APP_VERSION): boolean {
  const cmp = compareSemver(remoteTag, currentVersion);
  return cmp !== null && cmp > 0;
}

let sessionChecked = false;
let sessionResult: UpdateCheckResult | null = null;
let inFlightCheck: Promise<UpdateCheckResult | null> | null = null;

export async function checkForUpdates(): Promise<UpdateCheckResult | null> {
  if (sessionChecked) return sessionResult;
  if (inFlightCheck) return inFlightCheck;

  inFlightCheck = (async () => {
    const controller = new AbortController();
    const timerId = window.setTimeout(() => controller.abort(), UPDATE_CHECK_TIMEOUT_MS);
    try {
      const response = await fetch(GITHUB_RELEASES_API_URL, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
        },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) return null;

      const data = (await response.json()) as GithubReleaseResponse;
      if (data.draft === true || data.prerelease === true) return null;
      if (typeof data.tag_name !== "string") return null;

      const parsed = parseSemver(data.tag_name);
      if (!parsed || parsed.prerelease !== null) return null;

      const latestVersion = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
      const result: UpdateCheckResult = {
        hasUpdate: isNewerVersion(latestVersion, APP_VERSION),
        latestVersion,
        releaseUrl: GITHUB_RELEASES_LATEST_URL,
      };
      sessionResult = result;
      return result;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timerId);
      sessionChecked = true;
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
}

export async function openGithubUrl(url: string): Promise<void> {
  await invoke("open_github_url", { url });
}
