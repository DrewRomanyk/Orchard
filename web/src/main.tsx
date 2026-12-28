import { createRoot } from "react-dom/client";
import { inTab } from "./api/begun.ts";
import { Host } from "./api/host.ts";
import { inBrowser } from "./api/key.ts";
import { App } from "./app.tsx";
import { Pages } from "./routes.tsx";
import { focusOnClick } from "./ui/focus.ts";
import { openAddress } from "./ui/route.ts";
import { openSettings } from "./ui/settings.ts";
import { openWindow } from "./ui/window.ts";
import "./app.css";

openSettings();
openWindow();
focusOnClick();
const code = openAddress((later) => {
  if (host.status().phase.kind === "signed_in") void host.useUp(later);
  else void host.signIn(later);
});
const host = new Host({ tabs: new BroadcastChannel("orchard"), renew: () => location.reload(), keep: inBrowser, begun: inTab });
void host.open(code);
addEventListener("beforeunload", (event) => {
  if (host.losesDrafts()) event.preventDefault();
});
createRoot(document.getElementById("root")!).render(<App host={host} pages={<Pages />} />);
