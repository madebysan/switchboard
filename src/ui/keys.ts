// How the Option key is written for the person reading: the ⌥ glyph on Apple keyboards, "Alt" everywhere else.
// The shortcuts themselves match the physical key (event.altKey), so they work the same on both.

/** Call in the browser only (after the first render), so the server and the first client render agree on ⌥. */
export function optionKeyLabel(): string {
  try {
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
    return /mac|iphone|ipad/i.test(platform) ? "⌥" : "Alt";
  } catch {
    return "⌥";
  }
}
