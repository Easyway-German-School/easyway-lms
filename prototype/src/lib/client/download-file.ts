/** Fetch a generated file and hand it to the browser's download. */
export async function downloadFile(url: string, init?: RequestInit, fallbackName = "result.pdf"): Promise<void> {
  const response = await fetch(url, { credentials: "include", ...init });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "The download did not work. Please try again.");
  }
  const named = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1];
  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = named || fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some phone browsers start the download a tick after the click.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}
