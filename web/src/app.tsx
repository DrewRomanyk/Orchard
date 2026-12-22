import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Host } from "./api/host.ts";
import { read } from "./api/paths.ts";
import { AccountsPage } from "./screens/Accounts.tsx";
import { InboxPage } from "./screens/Inbox.tsx";
import { NewTaskPage } from "./screens/NewTask.tsx";
import { PacksPage } from "./screens/Packs.tsx";
import { NewProjectPage, ProjectPage, ProjectsPage } from "./screens/Projects.tsx";
import { SignIn } from "./screens/SignIn.tsx";
import { TaskPage } from "./screens/Task.tsx";
import { Inert } from "./text/Text.tsx";
import { Place, Title } from "./ui/parts.tsx";
import { href, returnToSpot, useRoute, type Route } from "./ui/route.ts";
import { FRAME, Troubles } from "./ui/trouble.ts";
import { HostContext, VoiceContext, useDemo, useHost, useRead, useStatus, type Voice } from "./ui/use.ts";
import { clock } from "./ui/words.ts";

export function App({ host }: { host: Host }) {
  return <HostContext value={host}><Gate /></HostContext>;
}

function Gate() {
  const { phase } = useStatus();
  if (phase.kind === "opening") return <p className="alone quiet">Opening Orchard…</p>;
  if (phase.kind === "unreachable") {
    return (
      <main className="alone">
        <h1>Orchard is not answering</h1>
        <p role="status">
          It may not be running on this computer. Start it in a terminal. This page keeps trying and opens by itself.
        </p>
      </main>
    );
  }
  if (phase.kind === "signed_out") return <SignIn ended={phase.ended} />;
  return <Shell key={phase.session} owner={phase.owner} />;
}

function Shell({ owner }: { owner: string }) {
  const [said, setSaid] = useState({ text: "", n: 0 });
  const voice = useMemo<Voice>(() => ({ say: (text) => setSaid((last) => ({ text, n: last.n + 1 })), troubles: new Troubles() }), []);
  const host = useHost();
  const route = useRoute();
  const inbox = useRead(read.inbox).value;
  const needs = inbox?.items.filter((item) => item.section === "needs_you").length;
  const at = route.path[0] ?? "inbox";
  const place = route.path.join("/");
  useEffect(() => () => voice.troubles.set(undefined), [place, voice]);
  useEffect(() => returnToSpot(), [route]);
  const here = (names: string[]) => (names.includes(at) ? "page" : undefined);

  return (
    <VoiceContext value={voice}>
      <a className="skip" href="#main" onClick={(event) => {
        event.preventDefault();
        document.getElementById("main")?.focus();
      }}>Skip to the page</a>
      <div className="shell">
        <header className="rail">
          <a className="brand" href={href([])}>Orchard</a>
          <nav aria-label="Orchard">
            <a href={href([])} aria-current={here(["inbox"])}>
              Inbox {needs ? <span className="badge"><span className="unseen">, needs you: </span>{needs}</span> : null}
            </a>
            <a href={href(["projects"])} aria-current={here(["projects", "tasks"])}>Projects</a>
            <a href={href(["accounts"])} aria-current={here(["accounts"])}>Accounts</a>
            <a href={href(["packs"])} aria-current={here(["packs"])}>Packs</a>
          </nav>
          <p className="who">
            <span className="quiet">Signed in as <Inert text={owner} /></span>
            <button type="button" className="link" onClick={() => void host.signOut()}>Sign out</button>
          </p>
        </header>
        <div className="stage">
          <Offline />
          <Demo />
          <main id="main" tabIndex={-1}><Page route={route} /></main>
        </div>
      </div>
      <div className="warning"><Place id={FRAME} /></div>
      <Needs count={needs} say={voice.say} />
      <p className="unseen" role="status" key={said.n % 2}>{said.text}</p>
    </VoiceContext>
  );
}

/** Says when something new needs the owner, without moving anything on the page. */
function Needs({ count, say }: { count: number | undefined; say: (text: string) => void }): ReactNode {
  const [last, setLast] = useState(count);
  useEffect(() => {
    if (count === last) return;
    setLast(count);
    if (count !== undefined && last !== undefined && count > last) {
      say(count === 1 ? "One thing needs you" : `${count} things need you`);
    }
  }, [count, last, say]);
  return null;
}

function Offline() {
  const { online, heardAt } = useStatus();
  return (
    <div role="status">
      {!online && heardAt && (
        <div className="offline">
          <b>Orchard is not answering.</b> This is how things were at {clock(heardAt)}. You can read, but nothing can be
          sent or kept to send later. It reconnects by itself.
        </div>
      )}
    </div>
  );
}

function Demo() {
  return useDemo() ? (
    <p className="demo">
      <b>This is a demo.</b> Stand-ins follow scripts and no model is asked. Everything here is gone when Orchard stops.
    </p>
  ) : null;
}

function Page({ route }: { route: Route }) {
  const [area = "inbox", id, more] = route.path;
  if (area === "inbox") return <InboxPage />;
  if (area === "accounts") return <AccountsPage />;
  if (area === "packs") return <PacksPage />;
  if (area === "projects") {
    if (!id) return <ProjectsPage />;
    if (id === "new" && !more) return <NewProjectPage />;
    return more === "new" ? <NewTaskPage key={id} projectId={id} /> : <ProjectPage key={id} id={id} />;
  }
  if (area === "tasks" && id) return <TaskPage key={id} id={id} params={route.params} />;
  return (
    <div className="page">
      <Title name="Not found">There is nothing at this address</Title>
      <p><a href={href([])}>Go to the Inbox</a></p>
    </div>
  );
}
