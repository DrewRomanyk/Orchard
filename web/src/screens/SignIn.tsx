import { useState } from "react";
import { Logo } from "../frame/Glyph.tsx";
import { Inert } from "../text/Text.tsx";
import { Title } from "../ui/parts.tsx";
import { useHost } from "../ui/use.ts";

export function SignIn({ ended, problem }: { ended?: "itself" | "elsewhere" | undefined; problem?: string | undefined }) {
  const host = useHost();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="alone">
      <p className="brand flex items-center gap-3"><Logo large />Orchard</p>
      <Title name="Sign in" focus={false}>Sign in with your one-time code</Title>
      {ended && <p role="status" className="note">Your session ended. Orchard cleared this page. {ended === "elsewhere" ? "Unsaved text is gone." : host.hasDrafts() && "What you were writing is still here, and comes back when you sign in."}</p>}
      {!host.staysSignedIn() && <p className="note">This browser does not let Orchard store anything. You can sign in, but only this tab stays signed in, and only until it loads again.</p>}
      <p>The terminal that runs Orchard shows a code and a link. The code works once.</p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !code.trim()) return;
          setBusy(true);
          await host.signIn(code.trim());
          setBusy(false);
          setCode("");
        }}
      >
        <div className="field">
          <label htmlFor="code">One-time code</label>
          <input id="code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code"
            autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus required />
        </div>
        <div role="alert">{problem && <p className="note bad"><Inert text={problem} /></p>}</div>
        <button className="btn go" aria-disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <p className="quiet">No code left? Press Enter in that terminal for a new one. If Orchard runs as a service, or you cannot get to that terminal, run <code>target/release/orchard link</code> in Orchard’s own folder.</p>
    </main>
  );
}
