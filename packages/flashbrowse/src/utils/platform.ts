export interface PlatformTarget {
  packageName: string;
  executableName: string;
}

export const minimumBundledGlibcVersion = "2.39";

const detectedGlibcVersion = process.platform === "linux"
  ? (() => {
      const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: unknown } } | undefined;
      return typeof report?.header?.glibcVersionRuntime === "string" ? report.header.glibcVersionRuntime : undefined;
    })()
  : undefined;

function parseVersion(version: string): readonly [number, number] | undefined {
  const match = /^(\d+)\.(\d+)/u.exec(version);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2])];
}

export function supportsBundledLinuxBinary(version = detectedGlibcVersion): boolean {
  const actual = version ? parseVersion(version) : undefined;
  const minimum = parseVersion(minimumBundledGlibcVersion)!;
  if (!actual) return false;
  return actual[0] > minimum[0] || (actual[0] === minimum[0] && actual[1] >= minimum[1]);
}

export function platformTargetFor(
  platform: string,
  arch: string,
  hasGlibc = true,
): PlatformTarget | undefined {
  if (platform === "linux" && !hasGlibc) return undefined;

  const suffix = `${platform}:${arch}`;
  switch (suffix) {
    case "linux:x64":
      return {
        packageName: "@nhrbuilds/flashbrowse-linux-x64-gnu",
        executableName: "flashbrowse",
      };
    case "linux:arm64":
      return {
        packageName: "@nhrbuilds/flashbrowse-linux-arm64-gnu",
        executableName: "flashbrowse",
      };
    case "darwin:x64":
      return {
        packageName: "@nhrbuilds/flashbrowse-darwin-x64",
        executableName: "flashbrowse",
      };
    case "darwin:arm64":
      return {
        packageName: "@nhrbuilds/flashbrowse-darwin-arm64",
        executableName: "flashbrowse",
      };
    case "win32:x64":
      return {
        packageName: "@nhrbuilds/flashbrowse-win32-x64",
        executableName: "flashbrowse.exe",
      };
    default:
      return undefined;
  }
}

export function runtimeHasGlibc(): boolean {
  if (process.platform !== "linux") return true;
  return detectedGlibcVersion !== undefined;
}
