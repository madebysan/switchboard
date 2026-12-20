// Put <SwitchboardHead /> inside the host's <html><head>. It inlines Switchboard's stylesheet and the
// pre-paint script (boot.ts), so the panel shell is styled and sized in the server HTML.
// Server component: no client JS. The host's <html> needs suppressHydrationWarning (the script sets attributes on it).
import type { ReactElement } from "react";
import { BOOT_SCRIPT } from "./boot.ts";
import { SWITCHBOARD_CSS } from "./styles.ts";

export function SwitchboardHead(): ReactElement {
  return (
    <>
      <style data-switchboard-css="" dangerouslySetInnerHTML={{ __html: SWITCHBOARD_CSS }} />
      <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
    </>
  );
}
