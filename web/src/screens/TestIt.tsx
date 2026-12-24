import { useRef, useState } from "react";
import type { Phase, PhaseResult, TestIt as Commands } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/collapsible.tsx";
import { Inert } from "../text/Text.tsx";
import { useHandsOver } from "../ui/use.ts";
import { short } from "../ui/words.ts";

/**
 * How the owner gets exactly this commit to run tests that no check can. Orchard changes nothing in
 * their repository for it, so there is nothing that could look accepted or that has to be cleaned up.
 */
export function TestIt({ result, how, phase, open, onOpen }: { result: PhaseResult; how: Commands; phase: Phase; open: boolean; onOpen: (open: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useHandsOver(box, `r-${phase.id}`);
  const lines = { take: useRef<HTMLPreElement>(null), remove: useRef<HTMLPreElement>(null) };
  // It is about the text that was copied. If a newer result takes its place, that goes.
  const [copied, setCopied] = useState<{ text: string; worked: boolean }>();
  const said = copied && (copied.text === how.take || copied.text === how.remove) ? copied : undefined;
  const copy = async (which: keyof typeof lines) => {
    const text = how[which];
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ text, worked: true });
    } catch {
      const line = lines[which].current;
      if (line) getSelection()?.selectAllChildren(line);
      setCopied({ text, worked: false });
    }
  };
  return (
    <Collapsible ref={box} open={open} onOpenChange={onOpen} className="border-t border-border pt-3">
      <CollapsibleTrigger id={`test-${phase.id}`}>Test it yourself</CollapsibleTrigger>
      <CollapsibleContent>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 pt-2">
          <p>
            For tests that no check can run, such as those in a browser. This puts commit <code>{short(result.commit)}</code> into
            a folder of its own beside yours. It decides nothing, and nothing of yours changes.
          </p>
          <p><b>An agent wrote this.</b> Whatever you run in that folder, also git, can reach everything that you can.</p>
          <pre ref={lines.take}><Inert text={how.take} /></pre>
          <p className="text-sm text-muted-foreground">Nothing is installed there yet. The folder stays until you remove it, also after you decided:</p>
          <pre ref={lines.remove}><Inert text={how.remove} /></pre>
          <div className="btns">
            <Button variant="outline" onClick={() => void copy("take")}>Copy the command</Button>
            <Button variant="outline" onClick={() => void copy("remove")}>Copy how to remove it</Button>
          </div>
          <p role="status" className="text-sm">
            {said && (said.worked ? "Copied. Paste it into a terminal on this computer." : "The browser did not allow it. The text is marked, so you can copy it yourself.")}
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
