export function getWebBuildId(moduleUrl = import.meta.url) {
  try {
    const { pathname } = new URL(moduleUrl);
    return pathname.match(/\/assets\/[^/]+-([A-Za-z0-9_-]{8})\.js$/)?.[1] ?? null;
  } catch {
    return null;
  }
}
