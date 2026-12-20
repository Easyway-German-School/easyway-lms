import { guardedFetch } from "@/lib/guarded-fetch";

/**
 * "IS THIS ACTUALLY A GOOD PROFILE PHOTO?"
 *
 * The record photo (admission.photoUrl / Lecturer.photoUrl) is taken through
 * a guided capture flow, but a guided flow still lets through a photo with no
 * face in frame, a dark blur, or a half-finished retake — and those are
 * exactly the ones that make a shareable Wrap card look broken instead of
 * personal. Rather than build and ship a real face-detection model (a new,
 * heavy dependency this machine has no disk to install or test locally —
 * every worktree is already fighting for the last ~2.7GB free), this reuses
 * the Claude vision call already wired up for everything else in this app
 * (src/lib/ai.ts) to ask a much simpler question than "detect a face": does
 * this look like a real, usable profile photo of one person?
 *
 * FAILS CLOSED. Any error, timeout, missing key, or an answer that isn't
 * cleanly "yes" returns false — never show a photo nobody actually vetted.
 * The caller's fallback (an initial in a circle) is what was shown before
 * this existed, so "false" costs nothing it didn't already cost.
 *
 * NOT CACHED. A record photo changes rarely enough that re-checking it once
 * per Wrap view or per campaign send is cheap relative to the Claude call
 * this app already makes for essay grading and lesson drafting — this is one
 * cheap, fast-tier call per person, not a hot path.
 */

const PROMPT =
  "Look at this image. Reply with exactly one word, nothing else: " +
  "USABLE if it clearly shows one real human face, reasonably lit, in focus, " +
  "and not cropped out of frame. Reply UNUSABLE for anything else — no clear " +
  "face, more than one person, too dark or blurry to make out, a cartoon or " +
  "illustration, a blank/placeholder image, or a photo cropped so the face " +
  "isn't visible.";

async function fetchAsBase64(url: string): Promise<{ data: string; mediaType: string } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const mediaType = res.headers.get("content-type")?.split(";")[0]?.trim() || "image/jpeg";
    if (!mediaType.startsWith("image/")) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    // A real photo is a few hundred KB; several MB here means something odd
    // (an unoptimised upload, or the URL resolving to the wrong thing) — skip
    // rather than spend a vision call and a large request body on it.
    if (buffer.byteLength > 8 * 1024 * 1024) return null;
    return { data: buffer.toString("base64"), mediaType };
  } catch {
    return null;
  }
}

/** True only when a vision check actually ran and came back USABLE. */
export async function isUsableProfilePhoto(photoUrl: string | null | undefined): Promise<boolean> {
  if (!photoUrl) return false;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return false;

  const image = await fetchAsBase64(photoUrl);
  if (!image) return false;

  try {
    const response = await guardedFetch("anthropic", "https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 8,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data } },
              { type: "text", text: PROMPT },
            ],
          },
        ],
      }),
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { content?: Array<{ type: string; text?: string }> };
    const text = data.content?.find((b) => b.type === "text")?.text?.trim().toUpperCase() ?? "";
    return text.startsWith("USABLE");
  } catch {
    return false;
  }
}
