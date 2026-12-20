// Who may change things through the routes. There is no sign-in, so the routes can't tell people apart; what they
// can tell is whether a change comes from the prototype's own pages or from some other website open in the same
// browser. Without this check any page a person visits could quietly post to a prototype running on their computer.
import { ValidationError } from "./store.ts";

/** A refused request: `message` is plain English and shown to the user. */
export class RefusedError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** The largest request body the routes read. A comment with its anchor and opener steps is a few thousand characters. */
export const BODY_MAX = 64_000;

const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLocalHostname(hostname: string): boolean {
  return LOCAL_NAMES.has(hostname) || hostname.endsWith(".localhost");
}

function hostnameOf(host: string): string {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}

/**
 * Throws unless a change may go ahead.
 * - It must be sent as JSON. A browser only lets another site send that after asking this server first.
 * - When the browser says which page sent it (Origin), that page must be on the address the request came to.
 * - `localOnly` (making, deleting, starting and stopping branches on this computer): the address the request
 *   came to must be this computer's own name, so another site can't reach it under a made-up one.
 */
export function checkChange(req: Request, localOnly: boolean): void {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new RefusedError("Send changes as JSON (Content-Type: application/json).", 415);
  }
  const ours = [req.headers.get("x-forwarded-host"), req.headers.get("host"), new URL(req.url).host].filter((h): h is string => !!h);
  const foreign = new RefusedError("Switchboard only takes changes from the prototype's own pages.", 403);
  if (req.headers.get("sec-fetch-site") === "cross-site") throw foreign;
  const origin = req.headers.get("origin");
  if (origin) {
    let host = "";
    try {
      host = new URL(origin).host;
    } catch {
      throw foreign;
    }
    if (!ours.includes(host)) throw foreign;
  }
  if (localOnly && !ours.every((h) => isLocalHostname(hostnameOf(h)))) {
    throw new RefusedError("Branches on this computer can only be changed from this computer.", 403);
  }
}

/** Reads a change's body: JSON, and not larger than BODY_MAX. */
export async function readBody(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > BODY_MAX) throw new RefusedError("That request is too large.", 413);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ValidationError("The request body isn't valid JSON.");
  }
}
