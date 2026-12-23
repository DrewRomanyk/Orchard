import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../src/components/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/components/collapsible.tsx";
import { CommandDialog, type FoundGroup } from "../src/components/command.tsx";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../src/components/dialog.tsx";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "../src/components/dropdown-menu.tsx";
import { ChevronDown, Search } from "../src/components/icons.tsx";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectName, SelectSeparator, SelectTrigger, SelectValue } from "../src/components/select.tsx";
import { Segmented } from "../src/components/segmented.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../src/components/tabs.tsx";
import { Textarea } from "../src/components/textarea.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../src/components/tooltip.tsx";
import "./page.css";

// Every component in every state, to look at and for the tests. It is not part of the page.

const SCHEMES = { system: "As the system", light: "Light", dark: "Dark" };
const SHOW = { all: "All", needs: "Needs you", working: "Under way", waiting: "Waiting", done: "Done" };
const EFFORT = { low: "Low", medium: "Medium", high: "High", highest: "Highest" };
const PROJECTS = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`p${i}`, `Project ${i + 1}`]));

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
      <Swatch className="bg-needs-soft text-needs" name="needs">Only: this needs you</Swatch>
      <Swatch className="bg-working-soft text-working" name="working">Is being worked on</Swatch>
      <Swatch className="text-done" name="done">Is done</Swatch>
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

function Selects() {
  return (
    <Part name="Select">
      <div className="grid gap-1">
        <Select items={EFFORT} defaultValue="high">
          <SelectName>Effort</SelectName>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(EFFORT).map(([value, name]) => <SelectItem key={value} value={value} disabled={value === "highest"}>{name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-1">
        <Select items={PROJECTS}>
          <SelectName>Project</SelectName>
          <SelectTrigger className="w-52"><SelectValue placeholder="Choose one" /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Often used</SelectLabel>
              {Object.entries(PROJECTS).slice(0, 3).map(([value, name]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}
            </SelectGroup>
            <SelectSeparator />
            {Object.entries(PROJECTS).slice(3).map(([value, name]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1">
        <Select items={EFFORT}>
          <SelectName>Needed</SelectName>
          <SelectTrigger aria-invalid="true" className="w-40"><SelectValue placeholder="Not chosen" /></SelectTrigger>
          <SelectContent>{Object.entries(EFFORT).map(([value, name]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-1">
        <Select items={EFFORT} defaultValue="low" disabled>
          <SelectName>Off</SelectName>
          <SelectTrigger><SelectValue /></SelectTrigger>
        </Select>
      </div>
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

function TabParts() {
  return (
    <Part name="Tabs">
      <Tabs defaultValue="design" className="w-full max-w-lg">
        <TabsList aria-label="About this task">
          <TabsTrigger value="design">Design</TabsTrigger>
          <TabsTrigger value="changes">Changes</TabsTrigger>
          <TabsTrigger value="log">Log</TabsTrigger>
          <TabsTrigger value="terminal" disabled>Terminal</TabsTrigger>
        </TabsList>
        <TabsContent value="design">What the owner approved.</TabsContent>
        <TabsContent value="changes">What the worker changed.</TabsContent>
        <TabsContent value="log">What the worker said.</TabsContent>
      </Tabs>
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
        <Selects />
        <Searches />
        <Dialogs />
        <Tooltips />
        <TabParts />
        <Segments />
        <Folds />
        <Textareas />
      </main>
    </TooltipProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
