import { createRoot } from "react-dom/client";
import { Host } from "./api/host.ts";
import { answersInTab, wordsInBrowser } from "./api/kept.ts";
import { inBrowser } from "./api/key.ts";
import { App } from "./app.tsx";
import { Pages } from "./routes.tsx";
import { focusOnClick } from "./ui/focus.ts";
import { followPresses } from "./ui/moved.ts";
import { openAddress } from "./ui/route.ts";
import { followSections } from "./ui/sections.ts";
import { openSettings } from "./ui/settings.ts";
import { hearTyped } from "./ui/typed.ts";
import { openWindow } from "./ui/window.ts";
import "./app.css";

// Before anything else hears of a letter.
hearTyped();
openSettings();
openWindow();
focusOnClick();
followSections();
const code = openAddress((later) => {
  if (host.status().phase.kind === "signed_in") void host.useUp(later);
  else void host.signIn(later);
});
const host = new Host({ tabs: new BroadcastChannel("orchard"), renew: () => location.reload(), keep: inBrowser, words: wordsInBrowser, answers: answersInTab });
followPresses(host);
void host.open(code);
addEventListener("beforeunload", (event) => {
  if (host.hasDrafts()) event.preventDefault();
});
addEventListener("storage", host.keptChanged);
createRoot(document.getElementById("root")!).render(<App host={host} pages={<Pages />} />);
