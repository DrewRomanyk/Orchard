import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../src/components/button.tsx";
import { cardVariants } from "../src/components/card.tsx";
import { Choice, Choices, Tick } from "../src/components/choice.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/components/collapsible.tsx";
import { CommandDialog, SearchMenu, SearchRows, type FoundGroup } from "../src/components/command.tsx";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../src/components/dialog.tsx";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "../src/components/dropdown-menu.tsx";
import { ChevronDown, List, Page as PageIcon, PullRequest, Search } from "../src/components/icons.tsx";
import { Input } from "../src/components/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../src/components/popover.tsx";
import { Question, QuestionText, QuestionTitle } from "../src/components/question.tsx";
import { Segmented } from "../src/components/segmented.tsx";
import { Tabs, TabsContent, TabsList, TabsTab } from "../src/components/tabs.tsx";
import { Textarea } from "../src/components/textarea.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../src/components/tooltip.tsx";
import "./page.css";

// Every component in every state, to look at and for the tests. It is not part of the page.

const SCHEMES = { system: "As the system", light: "Light", dark: "Dark" };
const SHOW = { all: "All", needs: "Needs you", working: "Under way", waiting: "Waiting", done: "Done" };

const FOUND: FoundGroup[] = [
  { label: "Go to", items: [{ id: "needs", label: "Needs you", shortcut: "G N" }, { id: "settings", label: "Settings" }] },
  { label: "Tasks", items: [
    { id: "late", label: "Refuse late saves from a stopped worker", detail: "Orchard" },
    { id: "logs", label: "Keep long logs readable", detail: "Orchard" },
    { id: "council", label: "Say when a council is worth it", detail: "Engineering pack" },
  ] },
];

const fitting = (query: string) => FOUND.map(({ label, items }) => ({ label, items: items.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())) }))
  .filter(({ items }) => items.length);

function Part({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="grid gap-3 border-t border-border py-5">
      <h2 className="text-lg font-semibold">{name}</h2>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
    </section>
  );
}

function Swatch({ className, name, children }: { className: string; name: string; children: ReactNode }) {
  return <p className={`min-w-44 flex-1 rounded-md border border-border px-3 py-2 ${className}`}><b>{name}</b><br />{children}</p>;
}

function Colors() {
  return (
    <Part name="Colors">
      <Swatch className="bg-primary text-primary-foreground" name="primary">Orchard, and what one can do</Swatch>
      <Swatch className="bg-accent text-primary" name="accent">The row one is on</Swatch>
      <Swatch className="bg-needs-fill text-needs-foreground" name="needs">Only: this needs you</Swatch>
      <Swatch className="bg-working-soft text-working" name="working">Is being worked on</Swatch>
      <Swatch className="bg-done-soft text-done" name="done">Is done, or was added</Swatch>
      <Swatch className="bg-destructive-soft text-destructive" name="destructive">Failed, or takes something away</Swatch>
      <Swatch className="bg-muted text-muted-foreground" name="muted">Beside the point</Swatch>
      <Swatch className="bg-hover" name="hover">Under the pointer</Swatch>
    </Part>
  );
}

function Buttons() {
  return (
    <Part name="Button">
      <Button>Approve</Button>
      <Button variant="outline">Edit the design</Button>
      <Button variant="ghost">Snooze</Button>
      <Button variant="destructive">Stop the worker</Button>
      <Button variant="link">What does this do?</Button>
      <Button size="sm">Small</Button>
      <Button size="sm" variant="outline">Small too</Button>
      <Button size="icon" variant="ghost" aria-label="Search"><Search /></Button>
      <Button disabled>Off</Button>
      <Button disabled focusableWhenDisabled variant="outline">Off, but it can be reached</Button>
    </Part>
  );
}

function Menus({ scheme, choose }: { scheme: string; choose: (scheme: string) => void }) {
  const [shown, setShown] = useState({ snoozed: true, done: false });
  const [last, setLast] = useState("Nothing yet");
  return (
    <Part name="Dropdown menu">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" />}>Task<ChevronDown /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => setLast("Opened")}>Open beside this<DropdownMenuShortcut>⌘J</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem onClick={() => setLast("Snoozed")}>Snooze</DropdownMenuItem>
          <DropdownMenuItem disabled>Hand over</DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem onClick={() => setLast("Moved to Orchard")}>Orchard</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setLast("Moved to Engineering pack")}>Engineering pack</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setLast("Closed")}>Close the task</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" />}>Show<ChevronDown /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Quiet tasks</DropdownMenuLabel>
            <DropdownMenuCheckboxItem checked={shown.snoozed} onCheckedChange={(snoozed) => setShown({ ...shown, snoozed })}>Snoozed</DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={shown.done} onCheckedChange={(done) => setShown({ ...shown, done })}>Done</DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Light or dark</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={scheme} onValueChange={choose}>
              {Object.entries(SCHEMES).map(([value, name]) => <DropdownMenuRadioItem key={value} value={value}>{name}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger disabled render={<Button variant="outline" />}>Off<ChevronDown /></DropdownMenuTrigger>
      </DropdownMenu>
      <p role="status" className="self-center text-muted-foreground">{last}</p>
    </Part>
  );
}

function Searches() {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState("Nothing yet");
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setOpen(true);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  return (
    <Part name="Command menu">
      <Button variant="outline" onClick={() => setOpen(true)}><Search />Search<kbd className="font-sans text-xs text-muted-foreground">⌘K</kbd></Button>
      <CommandDialog
        open={open} onOpenChange={setOpen} title="Search" description="Type to find a task or a place. The arrow keys move through what fits."
        placeholder="Find a task or go somewhere" groups={fitting} empty="Nothing fits." onPick={(item) => setPicked(item.label)}
      />
      <p role="status" className="self-center text-muted-foreground">{picked}</p>
    </Part>
  );
}

function SearchMenus() {
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState(true);
  const [picked, setPicked] = useState("Nothing yet");
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Part name="Search menu">
      <Button ref={button} variant="outline" onClick={() => setOpen(true)}>Wait for a task</Button>
      <Button variant="outline" onClick={() => setLate(!late)}>{late ? "Let the list come" : "Take the list away"}</Button>
      <SearchMenu open={open} onOpenChange={setOpen} title="Task to wait for" button={button}>
        {() => (
          <SearchRows
            title="Task to wait for" placeholder="Wait for which task?" empty="No task fits." waits={late ? "Loading…" : undefined}
            groups={(query) => fitting(query).map(({ label, items }) => ({ label, items: items.map((item) => ({ ...item, on: item.id === "logs", off: item.id === "council" ? "It waits for this task, so both would wait for ever." : undefined })) }))}
            last={[{ id: "new", label: "Set it yourself…" }]} foot={<p className="text-muted-foreground">Build waits until the task you tap is merged.</p>}
            onPick={(item) => { setOpen(false); setPicked(item.label); }}
          />
        )}
      </SearchMenu>
      <p role="status" className="self-center text-muted-foreground">{picked}</p>
    </Part>
  );
}

function Questions() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Part name="Question">
      <Button variant="outline" onClick={() => setOpen(true)}>Delete…</Button>
      <Question open={open} close={close}>
        <DialogHeader>
          <QuestionTitle>Delete this project?</QuestionTitle>
          <QuestionText>Your repository stays as it is.</QuestionText>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={close}>Keep it</Button>
          <Button variant="destructive" onClick={close}>Delete</Button>
        </DialogFooter>
      </Question>
    </Part>
  );
}

function Dialogs() {
  return (
    <Part name="Dialog">
      <Dialog>
        <DialogTrigger render={<Button variant="outline" />}>Send it back</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send this result back?</DialogTitle>
            <DialogDescription>The next worker gets your words and starts from the same commit.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="What is missing" placeholder="What is missing" />
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Keep it</DialogClose>
            <DialogClose render={<Button />}>Send it back</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Part>
  );
}

function Popovers() {
  return (
    <Part name="Popover">
      <Popover>
        <PopoverTrigger render={<Button variant="outline" />}>What is left?</PopoverTrigger>
        <PopoverContent aria-label="What is left" className="w-64 p-3 text-sm">12% of the week, until Monday at 09:00.</PopoverContent>
      </Popover>
    </Part>
  );
}

function Tooltips() {
  return (
    <Part name="Tooltip">
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Find a task" />}><Search /></TooltipTrigger>
        <TooltipContent>Find a task</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline" />}>Below</TooltipTrigger>
        <TooltipContent side="bottom">Below</TooltipContent>
      </Tooltip>
    </Part>
  );
}

function Cards() {
  return (
    <Part name="Card">
      <section className={`${cardVariants({ tone: "needs" })} min-w-60 flex-1`}><h3 className="text-lg font-semibold">It waits for you</h3><p>Its edge says so.</p></section>
      <section className={`${cardVariants()} min-w-60 flex-1`}><h3 className="text-lg font-semibold">It waits for nobody</h3><p>Everything else.</p></section>
    </Part>
  );
}

function ChoiceParts() {
  const [one, choose] = useState("a");
  const [yes, tick] = useState(false);
  return (
    <Part name="Choice and Tick">
      <fieldset className="w-full max-w-lg">
        <legend className="font-semibold">Which agent does it?</legend>
        <Choices>
          <Choice group="agent" checked={one === "a"} onChoose={() => choose("a")} title="Codex">Who pays: Your ChatGPT plan.</Choice>
          <Choice group="agent" checked={one === "b"} onChoose={() => choose("b")} title="Claude Code">Who pays: Your Claude plan.</Choice>
          <Choice group="agent" checked={false} disabled onChoose={() => {}} title="Antigravity">Signed out. Open Antigravity and sign in.</Choice>
        </Choices>
        <Tick checked={yes} onTick={tick}>I looked at what the last worker did</Tick>
        <Tick checked={false} disabled onTick={() => {}}>This cannot be confirmed yet</Tick>
      </fieldset>
    </Part>
  );
}

function Segments() {
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  return (
    <Part name="Segmented">
      <Segmented aria-label="Show" options={SHOW} value={show} onValueChange={setShow} />
    </Part>
  );
}

function Folds() {
  return (
    <Part name="Collapsible">
      <Collapsible className="min-w-52">
        <CollapsibleTrigger>Done<span className="font-normal text-muted-foreground">12</span></CollapsibleTrigger>
        <CollapsibleContent hiddenUntilFound><p className="pl-5.5">Twelve finished tasks.</p></CollapsibleContent>
      </Collapsible>
      <Collapsible defaultOpen className="min-w-52">
        <CollapsibleTrigger>Snoozed<span className="font-normal text-muted-foreground">1</span></CollapsibleTrigger>
        <CollapsibleContent><p className="pl-5.5">One task that comes back tomorrow.</p></CollapsibleContent>
      </Collapsible>
      <Collapsible disabled className="min-w-52">
        <CollapsibleTrigger>Nothing in it</CollapsibleTrigger>
      </Collapsible>
    </Part>
  );
}

const OPEN = { build: { name: "Build", Icon: List }, pull: { name: "#219", Icon: PullRequest }, design: { name: "Design", Icon: PageIcon } };

function TabParts() {
  const [open, keep] = useState(Object.keys(OPEN) as (keyof typeof OPEN)[]);
  const [at, show] = useState<keyof typeof OPEN>("build");
  const close = (one: keyof typeof OPEN) => {
    const rest = open.filter((other) => other !== one);
    keep(rest);
    if (one === at && rest[0]) show(rest[0]);
  };
  return (
    <Part name="Tabs">
      {open.length ? (
        <Tabs value={at} onValueChange={show} className="grid w-full max-w-md gap-2">
          <TabsList aria-label="What is open">
            {open.map((one) => { const { name, Icon } = OPEN[one]; return <TabsTab key={one} value={one} label={name} closes={`Close ${name}`} onClose={() => close(one)}><Icon className="size-4" />{name}</TabsTab>; })}
          </TabsList>
          <TabsContent value={at}>Here is {OPEN[at].name}.</TabsContent>
        </Tabs>
      ) : <Button variant="outline" onClick={() => keep(["build", "pull", "design"])}>Open them again</Button>}
    </Part>
  );
}

function Textareas() {
  return (
    <Part name="Textarea">
      <Textarea aria-label="Your answer" placeholder="Type any answer" className="max-w-md" />
      <Textarea aria-label="Filled" defaultValue={"The phone decides.\nIt travels with its owner."} className="max-w-md" />
      <Textarea aria-label="Wrong" aria-invalid="true" defaultValue="Too short" className="max-w-md" />
      <Textarea aria-label="Off" disabled defaultValue="Nobody can type here" className="max-w-md" />
    </Part>
  );
}

function Inputs() {
  return (
    <Part name="Input">
      <Input aria-label="A folder" placeholder="/Users/you/code/project" className="max-w-md" />
      <Input aria-label="Filled in" defaultValue="/Users/drew/bells" className="max-w-md" />
      <Input aria-label="Not right" aria-invalid="true" defaultValue="bells" className="max-w-md" />
      <Input aria-label="Nobody types" disabled defaultValue="/Users/drew/bells" className="max-w-md" />
    </Part>
  );
}

function Page() {
  const [scheme, choose] = useState("system");
  useEffect(() => {
    if (scheme === "system") delete document.documentElement.dataset.scheme;
    else document.documentElement.dataset.scheme = scheme;
  }, [scheme]);
  return (
    <TooltipProvider>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <h1 className="pb-4 text-xl font-semibold tracking-tight">Components</h1>
        <Colors />
        <Buttons />
        <Menus scheme={scheme} choose={choose} />
        <Searches />
        <SearchMenus /><Questions /><Dialogs />
        <Popovers />
        <Tooltips />
        <Cards />
        <ChoiceParts />
        <Segments />
        <Folds />
        <TabParts />
        <Textareas />
        <Inputs />
      </main>
    </TooltipProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
