import { createRoot } from "react-dom/client";
import { Host } from "./api/host.ts";
import { App } from "./app.tsx";
import { Pages } from "./routes.tsx";
import { openHistory } from "./ui/route.ts";
import { openSettings } from "./ui/settings.ts";
import "./app.css";

openSettings();
const { code, history } = openHistory((later) => {
  if (host.status().phase.kind === "signed_in") void host.useUp(later);
  else void host.signIn(later);
});
const host = new Host({ tabs: new BroadcastChannel("orchard") });
void host.open(code);
addEventListener("beforeunload", (event) => {
  if (host.hasDrafts()) event.preventDefault();
});
createRoot(document.getElementById("root")!).render(<App host={host} pages={<Pages history={history} />} />);
