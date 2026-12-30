import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Clearable, Cleared, ClearStorage, Measured, Storage, StorageOf } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { DialogFooter, DialogHeader } from "../components/dialog.tsx";
import { PopoverClose } from "../components/popover.tsx";
import { Question, QuestionText, QuestionTitle } from "../components/question.tsx";
import { Group, Setting } from "../components/setting.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Wait, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { sayBytes } from "../ui/words.ts";

const USES: Record<StorageOf, [name: string, about: string]> = {
  projects: ["Projects and threads", "What was saved. Goes only when you delete the project."],
  working: ["Work in progress", "The folders of runs and checks, what agents need to go on, and what tools wrote about bad ends. All of it goes by itself once nobody needs it."],
  record: ["Threads, logs and evidence", "The record of the work. It stays."],
  kept: ["Kept folders", "Work that could not be saved. Only you delete these."],
  downloads: ["Prepared downloads", "For checks that need something from the internet."],
  copies: ["Copies of folders that threads read", "Orchard makes them again when a thread reads there."],
  before: ["Copies from before an update", "The way back to the Orchard before it."],
  other: ["Everything else", "Also what you put into this folder yourself."],
};

const sum = (all: { bytes: number }[]) => all.reduce((sum, { bytes }) => sum + bytes, 0);

/** Files can share their room with others on the disk, and nobody can tell which do. */
const upTo = (all: { bytes: number }[]) => (sum(all) < 1e6 ? "" : "up to ") + sayBytes(sum(all));

/** Of less than what the page shows as a number, a least size says nothing. */
const atLeast = ({ uses, isShort }: Measured) => !isShort ? sayBytes(sum(uses)) : sum(uses) < 1e6 ? "more than it could add up" : `at least ${sayBytes(sum(uses))}`;

export function StorageSection() {
  return (
    <Wait of={useRead(paths.read.storage)} what="storage">
      {({ folder, isMeasuring, isClearing, couldNotMeasure, disk, measured, cleared }) => (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          <div className="grid gap-1">
            {measured
              ? <p className="text-lg font-semibold">Orchard uses {atLeast(measured)}</p>
              : couldNotMeasure ? <p role="status" className="text-lg font-semibold">Orchard could not add up what it uses. Look here again in a few minutes, and it tries once more.</p>
              : <p role="status" aria-busy="true" className="text-lg font-semibold">Adding up what Orchard uses…</p>}
            {disk && <p className="text-sm text-muted-foreground">{sayBytes(disk.free)} of {sayBytes(disk.whole)} are free on this disk. Work waits when less than {sayBytes(disk.reserve)} would stay free.</p>}
            <p className="text-sm wrap-anywhere text-muted-foreground">In <code><Inert text={folder} /></code>{measured && <>, <When at={measured.at} /></>}{measured && isMeasuring && ", adding up again"}</p>
          </div>
          {measured && <Uses of={measured} />}
          <Clear all={measured?.clearable} failed={couldNotMeasure} isClearing={isClearing} cleared={cleared} />
        </div>
      )}
    </Wait>
  );
}

function Uses({ of: { uses, isShort } }: { of: Measured }) {
  const all = uses.filter(({ bytes }) => bytes > 0).sort((a, b) => b.bytes - a.bytes);
  return (
    <Group id="uses" name="What for" says={isShort && "Orchard could not read all of it, so some of it is not counted."}>
      {all.map(({ is, bytes }) => (
        <Setting key={is} id={`uses-${is}`} name={USES[is][0]} says={USES[is][1]} field end={<p className="font-semibold tabular-nums">{sayBytes(bytes)}</p>} />
      ))}
    </Group>
  );
}

/** Only what comes back. The Host says what that is, and looks at each of it once more before it goes. */
function Clear({ all, failed, isClearing, cleared }: { all: Clearable[] | undefined; failed: boolean; isClearing: boolean; cleared: Cleared | undefined }) {
  const [open, setOpen] = useState(false);
  const some = all !== undefined && all.length > 0;
  return (
    <section aria-labelledby="clear" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
      <div>
        <h2 id="clear" tabIndex={-1} className="text-lg font-semibold tracking-normal">Clear up</h2>
        <p className="text-sm text-muted-foreground">Orchard clears up by itself. This makes room at once, and takes only what can be made again.</p>
      </div>
      {some && !isClearing && <Button variant="outline" onClick={() => setOpen(true)}>Clear {upTo(all)}…</Button>}
      <p role="status" className="text-sm empty:hidden">
        {isClearing ? "Clearing up…" : <>
          {all?.length === 0 && "Nothing can be cleared now. "}
          {cleared && <Went of={cleared} />}
        </>}
      </p>
      <Question open={open} close={() => setOpen(false)} className="w-112">
        <ClearIt all={all} failed={failed} done={() => setOpen(false)} />
      </Question>
    </section>
  );
}

function Went({ of: { at, gone, bytes, later, stayed } }: { of: Cleared }) {
  return (
    <>
      {gone > 0 ? <>Cleared {upTo([{ bytes }])}, <When at={at} />.</> : later === 0 && "Nothing was cleared."}
      {later > 0 && ` ${later} could not be removed yet and still ${later === 1 ? "takes" : "take"} room. Orchard tries again by itself.`}
      {stayed > 0 && ` ${stayed} stayed, because Orchard was not sure that ${stayed === 1 ? "it" : "they"} may go.`}
    </>
  );
}

/** Is there only while it is open, so it begins with what is on the page then. */
function ClearIt({ all, failed, done }: { all: Clearable[] | undefined; failed: boolean; done: () => void }) {
  const change = useChange();
  const shown = useShown(all && { all }, { all: "what can be cleared" });
  const of = (is: Clearable["is"]) => (all ?? []).filter((one) => one.is === is);
  const [downloads, copies] = [of("downloads"), of("copy")];
  return (
    <>
      <DialogHeader>
        <QuestionTitle>Clear {all?.length ? upTo(all) : "up"}?</QuestionTitle>
        <QuestionText>{all?.length ? "Only this goes, because it can be made again. What is in use stays."
          : all ? "Nothing of it can be cleared now."
          : failed ? "Orchard could not look again at what can be cleared. It tries once more when you come back in a few minutes."
          : "Orchard is looking again at what can be cleared."}</QuestionText>
      </DialogHeader>
      {downloads.length > 0 && <Part name="Prepared downloads of" says="Before a check needs them, run the command in the project’s settings again." all={downloads} />}
      {copies.length > 0 && <Part name="Copies of these folders" says="Your folders stay as they are. A thread that reads there waits until Orchard made the copy again. A copy stays if it has commits that are on no branch there." all={copies} />}
      <DialogFooter>
        <PopoverClose render={<Button variant="outline" />}>Keep it</PopoverClose>
        <Act change={change} shown={shown} off={all?.length === 0 && "Nothing is left to clear."} onAct={(was) => void change.send<Storage, ClearStorage>(paths.clearStorage, { of: was.all.map(({ is, id, version }) => ({ is, id, version })) }, {
          say: "Orchard is clearing up", shows: paths.read.storage, done, focus: "clear",
        })}>Clear</Act>
      </DialogFooter>
    </>
  );
}

const Part = ({ name, says, all }: { name: string; says: string; all: Clearable[] }) => (
  <div className="grid gap-1">
    <p className="font-semibold">{name}</p>
    <ul className="grid list-none gap-0.5">
      {all.map(({ id, of, bytes }) => (
        <li key={id} className="flex justify-between gap-4"><span className="min-w-0 wrap-anywhere"><Inert text={of} /></span><span className="shrink-0 tabular-nums">{sayBytes(bytes)}</span></li>
      ))}
    </ul>
    <p className="text-sm text-muted-foreground">{says}</p>
  </div>
);
