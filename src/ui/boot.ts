// The pre-paint half of Switchboard: shared keys and the tiny inline script the host runs in <head>.
// It decides from the URL and localStorage whether the panel shows, and marks <html> before the first paint,
// so the server-rendered shell and the body padding are right from the first frame (no jump after hydration).
//   html[data-switchboard-off="clean"]  -> ?clean: nothing renders, no padding
//   html[data-switchboard-off="frame"]  -> a frame of the compare view: no pill or panel, only this branch's comment pins
//   html[data-switchboard-off="hidden"] -> the visitor hid Switchboard (⌥H): nothing shows, no padding
//   html[data-switchboard-dock="open"]  -> the branch panel is open beside the pill: the page is padded
//   neither                             -> only the pill shows (the default), no padding
//   html[data-switchboard-local]        -> served from localhost: shows the "Local" tag
//   _sb=...                             -> a branch switch's hand-off (state, scroll, groups): stored for this origin, then stripped from the URL
//   html[data-switchboard-cached]       -> a cached branch list exists: the loading skeleton stays invisible until the list lands

/** localStorage: "1" hidden, "0" panel open, "2" (or nothing stored) pill only. */
export const HIDDEN_KEY = "switchboard.hidden";
export const BRANCHES_KEY = "switchboard.branches."; // + apiBase: the last list, shown at once on the next page load
export const UI_KEY = "switchboard.ui"; // sessionStorage: { other, arch, scroll }
/** Search param a branch switch adds to the target URL: "<state 0|1|2, as HIDDEN_KEY>.<list scroll>.<other 0|1>.<archived 0|1>". */
export const HANDOFF_PARAM = "_sb";
/**
 * The name a person comments under, carried to another branch's address on a switch (and into a comparison's
 * frames), so it isn't asked again there. Like the hand-off it is stored for the new origin, then stripped.
 * It only fills an empty slot: a link can never replace a name someone already chose on that address.
 */
export const NAME_PARAM = "_sbn";
export const NAME_KEY = "switchboard.name";
/** Room the open panel takes from the page: the 320px panel plus the pill's gutter. */
export const DOCK_WIDTH = "376px";

export const BOOT_SCRIPT = `(function(){try{
var d=document.documentElement,h=location.hostname;
var m=/[?&]${HANDOFF_PARAM}=([^&#]*)/.exec(location.search);
if(m){var a=m[1].split(".");
try{localStorage.setItem(${JSON.stringify(HIDDEN_KEY)},a[0]==="1"||a[0]==="0"?a[0]:"2");sessionStorage.setItem(${JSON.stringify(UI_KEY)},JSON.stringify({other:a[2]==="1",arch:a[3]==="1",scroll:+a[1]||0,tab:a[4]==="s"?"setup":a[4]==="c"?"comments":null}))}catch(e){console.warn("Switchboard: couldn't apply the hand-off from the previous branch.",e)}
var q=location.search.replace(/([?&])${HANDOFF_PARAM}=[^&#]*&?/,"$1").replace(/[?&]$/,"");
history.replaceState(history.state,"",location.pathname+q+location.hash)}
var n=/^#${NAME_PARAM}=([^&#]*)/.exec(location.hash);
if(n){try{var nm=decodeURIComponent(n[1]).slice(0,60);if(nm&&!localStorage.getItem(${JSON.stringify(NAME_KEY)}))localStorage.setItem(${JSON.stringify(NAME_KEY)},nm)}catch(e){console.warn("Switchboard: couldn't keep the commenter name from the previous branch.",e)}
history.replaceState(history.state,"",location.pathname+location.search)}
if(window.parent!==window&&(window.name||"").indexOf("switchboard-compare")===0){d.setAttribute("data-switchboard-off","frame");return}
if(new URLSearchParams(location.search).has("clean")){d.setAttribute("data-switchboard-off","clean");return}
if(h==="localhost"||h==="127.0.0.1"||h==="[::1]"||h==="::1")d.setAttribute("data-switchboard-local","");
try{for(var i=0;i<localStorage.length;i++){if((localStorage.key(i)||"").indexOf(${JSON.stringify(BRANCHES_KEY)})===0){d.setAttribute("data-switchboard-cached","");break}}}catch(e){console.warn("Switchboard: couldn't look for the cached branch list.",e)}
var hv=null;
try{hv=localStorage.getItem(${JSON.stringify(HIDDEN_KEY)})}catch(e){console.warn("Switchboard: couldn't read the remembered panel state.",e)}
var st=document.createElement("style");st.setAttribute("data-switchboard-cur","");
var sel='[data-switchboard] .sb-row[data-host='+JSON.stringify(location.host)+']';
st.textContent=sel+'{background:var(--sb-sel-c);color:var(--sb-sel-ink)}';document.head.appendChild(st);
if(hv==="1")d.setAttribute("data-switchboard-off","hidden");else if(hv==="0")d.setAttribute("data-switchboard-dock","open")
}catch(e){console.warn("Switchboard: boot script failed.",e)}})();`;
