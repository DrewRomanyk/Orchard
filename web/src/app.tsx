import { Outlet, useRouterState } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Host } from "./api/host.ts";
import { read } from "./api/paths.ts";
import { SignIn } from "./screens/SignIn.tsx";
import { Inert } from "./text/Text.tsx";
import { Place } from "./ui/parts.tsx";
import { href, NEEDS_YOU } from "./ui/route.ts";
import { useClock } from "./ui/settings.ts";
import { FRAME, Troubles } from "./ui/trouble.ts";
import { HostContext, VoiceContext, useDemo, useHost, useRead, useStatus, type Voice } from "./ui/use.ts";

/** `pages` is drawn anew for each session. */
export function App({ host, pages }: { host: Host; pages: ReactNode }) {
  return <HostContext value={host}><Gate pages={pages} /></HostContext>;
}

function Gate({ pages }: { pages: ReactNode }) {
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
  return <Fragment key={phase.session}>{pages}</Fragment>;
}

/** What stands around every page. */
export function Shell() {
  const [said, setSaid] = useState({ text: "", n: 0 });
  const voice = useMemo<Voice>(() => ({ say: (text) => setSaid((last) => ({ text, n: last.n + 1 })), troubles: new Troubles() }), []);
  const host = useHost();
  const { phase } = useStatus();
  const place = useRouterState({ select: (state) => (state.resolvedLocation ?? state.location).pathname });
  const inbox = useRead(read.inbox).value;
  const needs = inbox?.items.filter((item) => item.section === "needs_you").length;
  const at = place.split("/")[1] || "needs-you";
  useEffect(() => () => voice.troubles.set(undefined), [place, voice]);
  const here = (names: string[]) => (names.includes(at) ? "page" : undefined);

  return (
    <VoiceContext value={voice}>
      <a className="skip" href="#main" onClick={(event) => {
        event.preventDefault();
        document.getElementById("main")?.focus();
      }}>Skip to the page</a>
      <div className="shell">
        <header className="rail">
          <a className="brand" href={NEEDS_YOU}>Orchard</a>
          <nav aria-label="Orchard">
            <a href={NEEDS_YOU} aria-current={here(["needs-you", "inbox"])}>
              Inbox {needs ? <span className="badge"><span className="unseen">, needs you: </span>{needs}</span> : null}
            </a>
            <a href={href(["projects"])} aria-current={here(["projects", "tasks"])}>Projects</a>
            <a href={href(["accounts"])} aria-current={here(["accounts"])}>Accounts</a>
            <a href={href(["packs"])} aria-current={here(["packs"])}>Packs</a>
            <a href={href(["settings"])} aria-current={here(["settings"])}>Settings</a>
          </nav>
          <p className="who">
            <span className="quiet">Signed in as <Inert text={phase.kind === "signed_in" ? phase.owner : ""} /></span>
            <button type="button" className="link" onClick={() => void host.signOut()}>Sign out</button>
          </p>
        </header>
        <div className="stage">
          <Offline />
          <Demo />
          <main id="main" tabIndex={-1}><Outlet /></main>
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
  const clock = useClock();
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
