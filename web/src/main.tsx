import { createRoot } from "react-dom/client";
import { Host } from "./api/host.ts";
import { App } from "./app.tsx";
import { follow, takeCode } from "./ui/route.ts";
import "./styles.css";

const code = takeCode();
follow();
const host = new Host({ tabs: new BroadcastChannel("orchard") });
void host.open(code);
addEventListener("hashchange", () => {
  const later = takeCode();
  if (later && host.status().phase.kind === "signed_out") void host.signIn(later);
});
addEventListener("beforeunload", (event) => {
  if (host.hasDrafts()) event.preventDefault();
});
createRoot(document.getElementById("root")!).render(<App host={host} />);
