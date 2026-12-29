/** A path inside this app, or the fallback. "//host", "/\host" and "@host" all look like paths but lead elsewhere. */
export function safePath(path: string | null | undefined, fallback = "/dashboard"): string {
  return path && /^\/(?![/\\])/.test(path) && !/[\x00-\x1f]/.test(path) ? path : fallback;
}
