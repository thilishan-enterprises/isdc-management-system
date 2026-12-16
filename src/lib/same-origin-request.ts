export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin")) return false;
  try {
    const external = new URL(origin);
    if (external.origin !== origin || !["https:", "http:"].includes(external.protocol)) return false;
    if (origin === new URL(request.url).origin) return true;
    // Use the browser's same-origin metadata and original Host when Next supplies an internal URL.
    return site === "same-origin" && external.host === request.headers.get("host");
  } catch {
    return false;
  }
}

export async function readBoundedJson(request: Request, byteLimit: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let input = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(input + decoder.decode());
      size += value.byteLength;
      if (size > byteLimit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      input += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
