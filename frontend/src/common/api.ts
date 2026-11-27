export function apiUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error("API paths must start with '/'");
  }

  return `/api${path}`;
}
