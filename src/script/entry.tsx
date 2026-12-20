// Switchboard as one script file, for prototypes that aren't built with React or Next.js.
// The host adds a single tag, in <head> so the panel is placed before the first paint:
//
//   <script src="http://localhost:4180/switchboard.js" data-api="http://localhost:4180/api"></script>
//
// A prototype that is also deployed carries its own copy of this file and one tag for both places:
//
//   <script src="/switchboard.js" data-api="/switchboard/api" data-local-api="http://localhost:4180/api"></script>
//
// data-local-api is used when the page is opened on this computer, data-api everywhere else.
// Optional attributes: data-github="owner/name" (for the GitHub links), data-dev-command="npm run dev",
// data-enter-via="/sign-in?next={path}" (see SwitchboardProps.enterVia).
// It does what <SwitchboardHead /> and <Switchboard /> do in a React host: adds the stylesheet, runs the
// pre-paint script, then mounts the panel in a container of its own at the end of <body>.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { BOOT_SCRIPT } from "../ui/boot.ts";
import { registerSetup, setupChanged, parseSetupParam } from "../ui/setup.ts";
import { SWITCHBOARD_CSS } from "../ui/styles.ts";
import { Switchboard } from "../ui/Switchboard.tsx";

declare global {
  interface Window {
    /** Set once the script has run, so a second copy of the tag does nothing. */
    __switchboardScript?: true;
    /** For a prototype's own configuration controls, without a module import: see src/ui/setup.ts. */
    switchboard?: { registerSetup: typeof registerSetup; setupChanged: typeof setupChanged; parseSetupParam: typeof parseSetupParam };
  }
}

function start(tag: HTMLOrSVGScriptElement | null): void {
  if (window.__switchboardScript) return;
  window.__switchboardScript = true;
  const data = tag instanceof HTMLScriptElement ? tag.dataset : {};
  // On this computer the routes come from the helper; deployed, from the prototype's own address.
  const onThisComputer = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.hostname.endsWith(".localhost");
  const apiBase = (onThisComputer ? data.localApi : undefined) ?? data.api;
  if (!apiBase) {
    console.error('Switchboard: the script tag needs data-api, e.g. data-api="http://localhost:4180/api".');
    return;
  }

  const style = document.createElement("style");
  style.setAttribute("data-switchboard-css", "");
  style.textContent = SWITCHBOARD_CSS;
  document.head.append(style);
  // The same pre-paint script a React host inlines in <head>: it places the panel and applies a branch switch's hand-off.
  const boot = document.createElement("script");
  boot.textContent = BOOT_SCRIPT;
  document.head.append(boot);

  window.switchboard = { registerSetup, setupChanged, parseSetupParam };

  const mount = (): void => {
    const host = document.createElement("div");
    host.setAttribute("data-switchboard-host", "");
    document.body.append(host);
    const enterVia = data.enterVia;
    createRoot(host).render(
      createElement(Switchboard, {
        apiBase,
        githubRepo: data.github ?? "",
        devCommand: data.devCommand ?? "",
        ...(enterVia ? { enterVia } : {}),
      }),
    );
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
}

start(document.currentScript);
