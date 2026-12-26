import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { AgreeToKind, Kind, KindAction, Kinds, LookAtOverride, OverrideLook, RemoveOverride, SetOverride, TakeBackKind, WhoMay } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Tick } from "../components/choice.tsx";
import { ChevronRight } from "../components/icons.tsx";
import { Input } from "../components/input.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { PanelLink, PanelTitle } from "../frame/SidePanel.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { actionOverride, actionPlaces, extraOverrideActions, fieldOverride, fieldTypeWord, hiddenDefaultActions, overridePlaces, valueSaid, whoIn, whoLabel, withActionOverride, withFieldReset, withoutActionOverrides, type OverrideAction } from "../ui/kinds.ts";
import { Act, Facts, Field, Missing, More, Title, Wait, When } from "../ui/parts.tsx";
import { closePanel, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHost, useRead } from "../ui/use.ts";
import { count, list } from "../ui/words.ts";
import { KindIcon, Trust } from "./Artifact.tsx";
import { Different, DifferentNow, LookThenYes } from "./Different.tsx";
import { BringIn, CopyAgain, LeaveNewer, TakeOut } from "./KindFolder.tsx";

// Sorts of artifacts, each from one folder with a program. Its program runs with the owner's rights, so the owner reads
// what it is and says yes to exactly these files.

/** Address parameter for opening one action of a type in the right panel. */
export const actionPanelId = (kindId: string, actionName: string) => `action.${encodeURIComponent(kindId)}:${encodeURIComponent(actionName)}`;

/** Parses the parameter after `action.` back into kind ID and action name. */
export function parseActionPanel(of: string): { kindId: string; actionName: string } | undefined {
  const split = of.indexOf(":");
  if (split <= 0 || split === of.length - 1) return undefined;
  try {
    return { kindId: decodeURIComponent(of.slice(0, split)), actionName: decodeURIComponent(of.slice(split + 1)) };
  } catch {
    return undefined;
  }
}

/** What waits for the owner comes first. */
const rank = ({ agreedAt, yesAt, changed, newer }: Kind) => (agreedAt === undefined ? (yesAt !== undefined || changed.length ? 0 : 1) : newer ? 1 : 2);

const Mono = ({ text }: { text: string }) => <span className="font-mono text-sm wrap-anywhere"><Inert text={text} /></span>;

const ChangedMark = ({ label = "Changed" }: { label?: string }) => (
  <span className="inline-flex shrink-0 items-center rounded-sm bg-accent px-1.5 py-0.5 text-xs font-semibold text-primary">{label}</span>
);

const PANEL = "It brings a panel of its own. The panel can decide nothing here. In Safari a panel that is made for it could pass on what it shows.";

/** Inside Settings: calm list of every artifact type. */
export function KindsSection() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5">
      <Wait of={useRead(paths.read.kinds)} what="artifact types">
        {({ refused, missing, attached, folder }) => (
          <>
            {refused.map((one) => (
              <section key={one.folder} aria-label="A folder that is left out" className="grid gap-1 rounded-lg bg-destructive-soft px-3.5 py-3 text-sm">
                <p className="font-semibold text-destructive">Left out: <Mono text={one.folder} /></p>
                <p><Inert text={one.why} /></p>
              </section>
            ))}
            {missing.length > 0 && (
              <p className="note"><b>Not here any more: <Inert text={list(missing)} />.</b> Its artifacts stay as Orchard read them last. Bring its folder in again to read them again.</p>
            )}
            {attached.length === 0 ? <p className="text-sm text-muted-foreground">No artifact types yet.</p> : (
              <ul className="list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
                {[...attached].sort((a, b) => rank(a) - rank(b)).map((one) => <KindRow key={one.id} kind={one} />)}
              </ul>
            )}
            <More title="Add a type">{() => (
              <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
                <BringIn />
                <p className="text-sm text-muted-foreground">A folder in <Mono text={folder} /> is found too. That one is no copy, so each change of its files stops it until you agree again.</p>
              </div>
            )}</More>
          </>
        )}
      </Wait>
    </div>
  );
}

function KindRow({ kind }: { kind: Kind }) {
  const { id, title, icon, agreedAt, changed, newer, override, actions, description } = kind;
  const needs = (agreedAt === undefined && changed.length > 0) || Boolean(newer);
  const rests = (override?.rests.length ?? 0) > 0;
  const diffCount = override?.changes.length ?? 0;
  const subtitle = rests
    ? "Some of your changes don’t fit any more"
    : diffCount > 0
      ? count(diffCount, "change") + " from Orchard’s version"
      : actions.length > 0
        ? actions.slice(0, 3).map((a) => a.title).join(", ")
        : description;
  return (
    <li>
      <a href={href(["kinds", id])} className="flex min-h-touch items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-hover">
        <KindIcon icon={icon} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold"><Inert text={title} /></span>
            {needs ? <span className="text-xs"><Sign state="action">{newer ? "Update waiting" : "Needs your yes"}</Sign></span>
              : agreedAt === undefined ? <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Not enabled</span>
              : rests ? <span className="rounded-sm bg-destructive-soft px-1.5 py-0.5 text-xs font-semibold text-destructive">Needs attention</span>
              : diffCount > 0 && <ChangedMark />}
          </span>
          <span className={cn("line-clamp-1 text-xs", rests ? "text-destructive" : "text-muted-foreground")}><Inert text={subtitle} /></span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </a>
    </li>
  );
}

/** One artifact type on its own calm page, readable without ever seeing JSON. */
export function KindPage({ id }: { id: string }) {
  const loaded = useRead(paths.read.kinds);
  return (
    <Wait of={loaded} what="the artifact type">
      {({ attached }) => {
        const kind = attached.find((one) => one.id === id);
        if (!kind) return <Missing title="This artifact type does not exist" />;
        return <KindDetail key={kind.id} kind={kind} />;
      }}
    </Wait>
  );
}

function KindDetail({ kind }: { kind: Kind }) {
  const { id, title, version, icon, description, agreedAt, yesAt, changed, why, own, people, everyone, copiedFrom, newer, override, settings } = kind;
  const again = agreedAt === undefined && changed.length > 0;
  const [reverting, setReverting] = useState<{ label: string; text: string | undefined }>();
  const hidden = hiddenDefaultActions(kind);
  const extras = extraOverrideActions(kind);
  const hasActions = kind.actions.length > 0 || hidden.length > 0 || extras.length > 0;
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-7 px-4 pt-5 pb-16 font-sans text-base sm:px-7">
      {/* Header: name, version, and what this artifact type is for. */}
      <header className="grid gap-2">
        <div className="flex items-start gap-3">
          <span className="mt-1"><KindIcon icon={icon} large /></span>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <Title name={title} className="font-sans text-xl font-bold tracking-tight"><Inert text={title} /></Title>
              <span className="text-sm text-muted-foreground"><Inert text={version} />{own && " · Comes with Orchard"}</span>
            </div>
            <p className="text-muted-foreground"><Inert text={description} /></p>
          </div>
        </div>
      </header>

      {/* Safety gate: a new or changed type waits for the owner's yes before its program runs. */}
      {agreedAt === undefined && (
        <article className={cardVariants({ tone: again ? "needs" : "calm" })} aria-labelledby={`kind-${id}`}>
          <h2 id={`kind-${id}`} tabIndex={-1} className="text-base font-semibold">
            {again ? "Its files changed — waiting for your yes" : "Not enabled yet"}
          </h2>
          {again && (
            <div className="grid gap-1 text-sm">
              <p>Its files are not what you agreed to:</p>
              <ul className="grid list-disc gap-1 pl-5">{changed.map((one) => <li key={one}><Mono text={one} /></li>)}</ul>
              <p>Its program does not run until you agree again. Your rules for its actions rest until you save each of them again.</p>
            </div>
          )}
          <What kind={kind} />
          <p className="text-sm font-semibold">Its program runs with your rights on this computer, also when it only looks. Orchard cannot see what it really does.</p>
          {kind.hasPanel && <p className="text-sm text-muted-foreground">{PANEL}</p>}
          {override && <DifferentNow of={override} />}
          <Agree key={yesAt} kind={kind} />
        </article>
      )}

      {newer && <Newer id={id} newer={newer} />}
      {why !== undefined && <p className="note"><Inert text={why} /></p>}

      {override && override.rests.length > 0 && (
        <div className="note bad grid gap-1.5" role="alert">
          <p><b>Something you changed does not fit any more, so it does nothing.</b></p>
          <ul className="grid list-disc gap-1 pl-5 text-sm">{override.rests.map(({ at, why: reason }) => <li key={`${at} ${reason}`}><Inert text={`${at}: ${reason}.`} /></li>)}</ul>
        </div>
      )}

      {override && override.unusedPlaces.length > 0 && (
        <p className="note">Nothing in Orchard is from <Inert text={list(override.unusedPlaces)} />. Check how you wrote it if something should be.</p>
      )}

      {/* One-tap reset preview card when the owner clicks "Back to original" on an action, field, or the whole type. */}
      {reverting && (
        <section aria-label="Reset to Orchard’s version" className="grid gap-3 rounded-lg border border-border bg-muted p-4">
          <div className="flex items-start justify-between gap-3">
            <p className="font-semibold"><Inert text={reverting.label} /></p>
            <Button variant="ghost" size="sm" onClick={() => setReverting(undefined)}>Cancel</Button>
          </div>
          <LookThenYes kind={kind} text={reverting.text} sent={`reset ${id}`} say={`“${title}” updated`} done={() => setReverting(undefined)}>
            Confirm reset
          </LookThenYes>
        </section>
      )}

      {/* Section 1: Actions with who may do each, changed marks, and one tap to edit or reset. */}
      <section aria-labelledby="what-can-be-done" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="what-can-be-done" className="text-lg font-semibold">What can be done</h2>
          {kind.place && <span className="text-xs text-muted-foreground">Tap an action to customize it everywhere or per <Inert text={kind.place.title.toLowerCase()} /></span>}
        </div>
        {!hasActions ? <p className="text-sm text-muted-foreground">Only reads — no actions.</p> : (
          <div className="overflow-hidden rounded-lg border border-border bg-background">
            <div className="hidden grid-cols-[minmax(0,1.05fr)_minmax(0,1.5fr)_11.5rem] gap-4 border-b border-border bg-hover px-4 py-2 text-xs font-medium text-muted-foreground sm:grid">
              <span>Action</span>
              <span>What it does</span>
              <span className="text-right">Who may</span>
            </div>
            <ul className="list-none divide-y divide-border">
              {kind.actions.map((action) => (
                <ActionRow key={action.name} kind={kind} action={action} onReset={(label, text) => setReverting({ label, text })} />
              ))}
              {hidden.map((name) => (
                <HiddenActionRow key={name} kind={kind} name={name} onReset={(label, text) => setReverting({ label, text })} />
              ))}
              {extras.map((name) => (
                <ExtraActionRow key={name} kind={kind} name={name} onReset={(label, text) => setReverting({ label, text })} />
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Section 2: Where it differs from Orchard's version, with one tap back to the original. */}
      {override && override.changes.length > 0 && (
        <section aria-labelledby="different-from-orchard" className="grid gap-3 rounded-lg border border-border bg-background p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="different-from-orchard" className="text-base font-semibold">Different from Orchard’s version</h2>
              <ChangedMark label={count(override.changes.length, "change")} />
            </div>
            <Button variant="outline" size="sm" onClick={() => setReverting({ label: `Reset all changes on “${title}” back to Orchard’s version?`, text: undefined })}>
              Back to original
            </Button>
          </div>
          <ul className="grid list-disc gap-1 pl-5 text-sm">
            {override.changes.map((one) => <li key={one} className="wrap-anywhere"><Inert text={one} /></li>)}
          </ul>
          <p className="text-xs text-muted-foreground">Changed <When at={override.at} /></p>
        </section>
      )}

      {/* Section 3: Its facts in a quiet table. */}
      {kind.fields.length > 0 && <KindFacts kind={kind} onReset={(label, text) => setReverting({ label, text })} />}

      {/* Section 4: Kind settings, if any. */}
      {settings.length > 0 && (
        <section aria-labelledby="kind-settings" className="grid gap-3">
          <h2 id="kind-settings" className="text-lg font-semibold">Settings</h2>
          <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background text-sm">
            {settings.map(({ name, title: label, value, from }) => (
              <div key={name} className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[14rem_minmax(0,1fr)]">
                <dt className="flex items-center gap-2 text-muted-foreground">
                  <span><Inert text={label} /></span>
                  {from !== undefined && <ChangedMark />}
                </dt>
                <dd className="min-w-0 font-medium text-foreground"><Inert text={valueSaid(undefined, value)} /></dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* Everything else folded: JSON file, technical details, trusted people, and destructive controls. */}
      <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border rounded-lg border border-border bg-background px-4">
        <div className="py-1.5">
          <More title={<>Show the file{override && <span className="font-normal text-muted-foreground"> ({count(override.changes.length, "change")})</span>}</>}>
            {() => <Different kind={kind} />}
          </More>
        </div>

        <div className="py-1.5">
          <More title="Details">{() => (
            <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-4">
              {agreedAt !== undefined && <p className="text-sm text-muted-foreground">Enabled <When at={agreedAt} />. If one of its files changes, Orchard stops running it and asks you again.</p>}
              <What kind={kind} />
              {kind.hasPanel && <p className="text-sm text-muted-foreground">{PANEL}</p>}
              {(people.length > 0 || everyone) && (
                <div className="grid gap-2 border-t border-border pt-3">
                  <p className="text-sm font-semibold">Whose words go to agents without asking</p>
                  {everyone && <Trust kindId={id} person={undefined} name="everybody" chosen />}
                  {people.map((one) => <Trust key={one.id} kindId={id} person={one.id} name={one.name} chosen />)}
                </div>
              )}
              {copiedFrom !== undefined && (
                <div className="grid gap-2 border-t border-border pt-3">
                  <p className="text-sm text-muted-foreground">Copied from <Mono text={copiedFrom} /></p>
                  <CopyAgain from={copiedFrom} />
                </div>
              )}
              {agreedAt !== undefined && (
                <div className="border-t border-border pt-2">
                  <More title="Take back your yes">{() => <Back kind={kind} at={yesAt ?? agreedAt} />}</More>
                </div>
              )}
              {copiedFrom !== undefined && (
                <div className="border-t border-border pt-2">
                  <More title="Take it out of Orchard">{() => <TakeOut kind={kind} />}</More>
                </div>
              )}
            </div>
          )}</More>
        </div>
      </div>
    </div>
  );
}

function ActionRow({ kind, action, onReset }: { kind: Kind; action: KindAction; onReset: (label: string, text: string | undefined) => void }) {
  const def = actionOverride(kind, action.name);
  const places = actionPlaces(kind, action.name);
  const changed = Object.keys(action.from).length > 0 || def !== undefined || places.length > 0;
  const effectiveTitle = def?.title ?? action.title;
  const originalTitle = action.standsInFor ?? (def?.title && def.title !== action.title ? action.title : undefined);
  const defaultWho = whoIn(kind, action.name)?.who;
  const whoText = whoLabel[defaultWho ?? "owner"];
  const fixedEntries: { key: string; label: string; value: string }[] = action.fixed.length > 0
    ? action.fixed.map(({ name, title: label, value, valueTitle }) => ({ key: name, label, value: valueTitle ?? valueSaid(undefined, value) }))
    : Object.entries(def?.with ?? {}).map(([key, value]) => ({
      key,
      label: action.input.find((one) => one.name === key)?.title ?? key,
      value: valueSaid(undefined, value),
    }));
  const runsBase = def?.does && def.does !== action.name ? kind.actions.find((one) => one.name === def.does)?.title ?? def.does : undefined;
  const placeSummaries = places.map((place) => {
    const over = actionOverride(kind, action.name, place);
    if (!over) return null;
    const parts: string[] = [];
    if (over.hide) parts.push("hidden");
    if (over.title) parts.push(`called “${over.title}”`);
    if (over.with) for (const [k, v] of Object.entries(over.with)) parts.push(`${action.input.find((one) => one.name === k)?.title ?? k}: ${valueSaid(undefined, v)}`);
    if (over.who) parts.push(whoLabel[over.who.may]);
    return { place, summary: parts.join(", ") || "changed" };
  }).filter((one): one is { place: string; summary: string } => one !== null);

  const resetAllForAction = () => {
    onReset(`Reset “${effectiveTitle}” back to Orchard’s version?`, withoutActionOverrides(kind, action.name));
  };

  return (
    <li className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1.05fr)_minmax(0,1.5fr)_11.5rem]">
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <PanelLink panel={actionPanelId(kind.id, action.name)} className="font-semibold text-foreground no-underline hover:underline">
            <Inert text={effectiveTitle} />
          </PanelLink>
          {changed && <ChangedMark />}
        </div>
        {originalTitle && (
          <p className="text-xs text-muted-foreground">
            <s className="text-muted-foreground"><Inert text={originalTitle} /></s> → <span className="font-medium text-foreground"><Inert text={effectiveTitle} /></span>
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-1 text-sm text-muted-foreground">
        <p><Inert text={def?.says ?? action.says} /></p>
        {runsBase && <p className="text-xs text-muted-foreground">Uses <span className="font-medium text-foreground"><Inert text={runsBase} /></span></p>}
        {fixedEntries.length > 0 && (
          <p className="text-xs text-foreground">
            {fixedEntries.map(({ key, label, value }, i) => (
              <span key={key}>{i > 0 && " · "}<span className="text-muted-foreground"><Inert text={label} />: </span><code className="rounded-sm bg-muted px-1 py-0.5 font-mono"><Inert text={value} /></code></span>
            ))}
          </p>
        )}
        {placeSummaries.map(({ place, summary }) => (
          <p key={place} className="text-xs text-foreground">
            <code className="rounded-sm bg-muted px-1 py-0.5 font-mono"><Inert text={summary} /></code>{" "}
            <span className="text-muted-foreground">for <Inert text={place} /></span>
          </p>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
        <PanelLink panel={actionPanelId(kind.id, action.name)} className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground no-underline hover:bg-hover touch:min-h-touch">
          <span>{whoText}</span>
          <ChevronRight className="size-3.5 text-muted-foreground" />
        </PanelLink>
        {changed && (
          <button type="button" className="link text-xs" onClick={resetAllForAction}>
            Back to original
          </button>
        )}
      </div>
    </li>
  );
}

function HiddenActionRow({ kind, name, onReset }: { kind: Kind; name: string; onReset: (label: string, text: string | undefined) => void }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-4 py-3 text-muted-foreground sm:grid-cols-[minmax(0,1.05fr)_minmax(0,1.5fr)_11.5rem]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold line-through"><Inert text={name} /></span>
        <ChangedMark label="Hidden" />
      </div>
      <p className="text-sm">Hidden everywhere — nobody can see or run it.</p>
      <div className="flex items-center gap-2 sm:justify-end">
        <Button variant="outline" size="sm" onClick={() => onReset(`Show “${name}” again as Orchard brings it?`, withActionOverride(kind, name, undefined))}>
          Back to original
        </Button>
      </div>
    </li>
  );
}

function ExtraActionRow({ kind, name, onReset }: { kind: Kind; name: string; onReset: (label: string, text: string | undefined) => void }) {
  const places = actionPlaces(kind, name);
  const reset = () => {
    onReset(`Remove custom action “${name}”?`, withoutActionOverrides(kind, name));
  };
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1.05fr)_minmax(0,1.5fr)_11.5rem]">
      <div className="flex flex-wrap items-center gap-2">
        <PanelLink panel={actionPanelId(kind.id, name)} className="font-semibold text-foreground no-underline hover:underline"><Inert text={name} /></PanelLink>
        <ChangedMark label="Custom" />
      </div>
      <p className="text-sm text-muted-foreground">Customized for <Inert text={list(places)} /></p>
      <div className="flex items-center gap-2 sm:justify-end">
        <button type="button" className="link text-xs" onClick={reset}>Back to original</button>
      </div>
    </li>
  );
}

const FACTS_SHOWN = 8;

function KindFacts({ kind, onReset }: { kind: Kind; onReset: (label: string, text: string | undefined) => void }) {
  const [all, setAll] = useState(kind.fields.length <= FACTS_SHOWN + 2);
  const shown = all ? kind.fields : kind.fields.slice(0, FACTS_SHOWN);
  return (
    <section aria-labelledby="kind-facts" className="grid gap-3">
      <h2 id="kind-facts" className="text-lg font-semibold">Facts it reads</h2>
      <div className="overflow-hidden rounded-lg border border-border bg-background">
        <dl className="divide-y divide-border text-sm">
          {shown.map((field) => {
            const over = fieldOverride(kind, field.name);
            return (
              <div key={field.name} className="grid grid-cols-[minmax(0,1fr)] items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[15rem_minmax(0,1fr)_auto]">
                <dt className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  <span><Inert text={field.title} /></span>
                  {over && <ChangedMark />}
                </dt>
                <dd className="min-w-0 text-muted-foreground"><Inert text={fieldTypeWord(field)} /></dd>
                {over && (
                  <dd className="sm:justify-self-end">
                    <button type="button" className="link text-xs" onClick={() => onReset(`Reset “${field.title}” back to Orchard’s version?`, withFieldReset(kind, field.name))}>
                      Back to original
                    </button>
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
      </div>
      {kind.fields.length > FACTS_SHOWN + 2 && (
        <Button variant="link" className="h-auto justify-self-start px-0 text-sm" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer facts" : `Show all ${kind.fields.length} facts`}
        </Button>
      )}
    </section>
  );
}

const SIMPLE_WHO: WhoMay[] = ["owner", "lead", "worker"];

/** Right-side panel for editing one action of an artifact type without JSON. */
export function KindActionPanel({ of }: { of: string }) {
  const parsed = parseActionPanel(of);
  const loaded = useRead(paths.read.kinds);
  if (!parsed) {
    return (
      <>
        <PanelTitle name="Action">Action</PanelTitle>
        <p className="p-4 text-sm text-muted-foreground">This action could not be opened.</p>
      </>
    );
  }
  return (
    <Wait of={loaded} what="the artifact type">
      {({ attached }) => {
        const kind = attached.find((one) => one.id === parsed.kindId);
        if (!kind) {
          return (
            <>
              <PanelTitle name="Action">Action</PanelTitle>
              <p className="p-4 text-sm text-muted-foreground">This artifact type does not exist.</p>
            </>
          );
        }
        const action = kind.actions.find((one) => one.name === parsed.actionName);
        return <ActionEditor key={`${kind.id} ${parsed.actionName} ${kind.override?.number ?? 0}`} kind={kind} actionName={parsed.actionName} action={action} />;
      }}
    </Wait>
  );
}

function ActionEditor({ kind, actionName, action }: { kind: Kind; actionName: string; action: KindAction | undefined }) {
  const host = useHost();
  const existingPlaces = useMemo(() => overridePlaces(kind), [kind]);
  const [scope, setScope] = useState<string>("everywhere");
  const [customPlace, setCustomPlace] = useState("");
  const activePlace = scope === "everywhere" ? undefined : scope === "__new__" ? (customPlace.trim() || undefined) : scope;
  const saved = useMemo(() => actionOverride(kind, actionName, activePlace), [kind, actionName, activePlace]);

  const [hide, setHide] = useState<boolean>(saved?.hide === true);
  const [title, setTitle] = useState<string>(saved?.title ?? "");
  const [who, setWho] = useState<WhoMay>(saved?.who?.may ?? "owner");
  const [fixed, setFixed] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(saved?.with ?? {}).map(([k, v]) => [k, String(v)])),
  );

  // When switching scope, reset editor fields to what is saved for that scope.
  const scopeKey = activePlace ?? "";
  const lastScope = useRef(scopeKey);
  useEffect(() => {
    if (lastScope.current === scopeKey) return;
    lastScope.current = scopeKey;
    const now = actionOverride(kind, actionName, activePlace);
    setHide(now?.hide === true);
    setTitle(now?.title ?? "");
    setWho(now?.who?.may ?? "owner");
    setFixed(Object.fromEntries(Object.entries(now?.with ?? {}).map(([k, v]) => [k, String(v)])));
  }, [scopeKey, kind, actionName, activePlace]);

  // All inputs editable as fixed values (both open inputs and already-fixed ones).
  const editableInputs = useMemo(() => {
    const seen = new Set<string>();
    const listOut: { name: string; title: string; type: string }[] = [];
    for (const one of action?.fixed ?? []) {
      seen.add(one.name);
      listOut.push({ name: one.name, title: one.title, type: "text" });
    }
    for (const one of action?.input ?? []) {
      if (seen.has(one.name) || one.entries.length > 0) continue;
      seen.add(one.name);
      listOut.push({ name: one.name, title: one.title, type: one.type });
    }
    return listOut;
  }, [action]);

  // Build the candidate override JSON for the owner's current edits.
  const draftOverride: OverrideAction | undefined = useMemo(() => {
    if (scope === "__new__" && !customPlace.trim()) return saved;
    if (hide) return { hide: true };
    const next: OverrideAction = { ...saved };
    delete next.hide;
    if (title.trim()) next.title = title.trim();
    else delete next.title;
    if (who !== "by_itself") {
      if (who === "owner" && !saved?.who) delete next.who;
      else if (who === "owner" && activePlace === undefined) delete next.who;
      else next.who = { ...(saved?.who?.may === who ? saved.who : {}), may: who };
    }
    const withMap: Record<string, string | number | boolean> = {};
    for (const [k, raw] of Object.entries(fixed)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const spec = editableInputs.find((one) => one.name === k);
      if (spec?.type === "number" && Number.isFinite(Number(trimmed))) withMap[k] = Number(trimmed);
      else if (spec?.type === "yes_no") withMap[k] = trimmed === "true" || trimmed === "yes";
      else withMap[k] = trimmed;
    }
    if (Object.keys(withMap).length > 0) next.with = withMap;
    else delete next.with;
    return Object.keys(next).length > 0 ? next : undefined;
  }, [scope, customPlace, hide, title, who, fixed, saved, activePlace, editableInputs]);

  const currentText = kind.override?.text;
  const candidateText = useMemo(() => {
    if (scope === "__new__" && !customPlace.trim()) return currentText;
    return withActionOverride(kind, actionName, draftOverride, activePlace);
  }, [kind, actionName, draftOverride, activePlace, scope, customPlace, currentText]);

  const dirty = useMemo(() => {
    const norm = (t: string | undefined) => {
      if (t === undefined) return "";
      try { return JSON.stringify(JSON.parse(t)); } catch { return t; }
    };
    return norm(candidateText) !== norm(currentText);
  }, [candidateText, currentText]);

  // Automatic Host preview whenever the owner edits something (never on initial view).
  const [preview, setPreview] = useState<{ about: string; look?: OverrideLook; error?: string; busy: boolean }>({ about: "", busy: false });
  const about = JSON.stringify([candidateText ?? null, kind.shown, kind.override?.number ?? 0]);

  useEffect(() => {
    if (!dirty) {
      setPreview({ about: "", busy: false });
      return undefined;
    }
    let cancelled = false;
    setPreview({ about, busy: true });
    const timer = setTimeout(() => {
      void host.change<OverrideLook, LookAtOverride>(`${paths.kind(kind.id)}/override/look`, candidateText === undefined ? {} : { text: candidateText }).then((res) => {
        if (cancelled) return;
        if (res.kind === "done") setPreview({ about, look: res.value, busy: false });
        else if (res.kind === "refused") setPreview({ about, error: res.refusal.message, busy: false });
        else setPreview({ about, error: "Could not check this with Orchard.", busy: false });
      });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [dirty, about, candidateText, host, kind.id]);

  const ready = dirty && !preview.busy && preview.about === about && preview.look !== undefined && preview.look.problems.length === 0;
  const change = useChange();
  const shown = useShown(
    ready ? { text: candidateText, look: preview.look!, files: kind.shown, after: kind.override?.number ?? 0 } : undefined,
    { text: "your changes", look: "what would change", files: "the files of this type", after: "what is different for you" },
  );

  const hasSavedOverride = saved !== undefined;
  const whoId = useId();
  const scopeId = useId();
  const displayName = action?.title ?? actionName;
  const fixedPreview = Object.entries(fixed).filter(([, v]) => v.trim().length > 0);

  return (
    <div className="flex min-h-full flex-col">
      <PanelTitle name={displayName}><Inert text={displayName} /></PanelTitle>
      <div className="grid flex-1 content-start gap-4 p-4">
        {action?.says && <p className="text-sm text-muted-foreground"><Inert text={action.says} /></p>}

        {kind.place && (
          <div className="grid gap-2">
            <label htmlFor={scopeId} className="text-sm font-semibold">For</label>
            <select id={scopeId} value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="everywhere">Everywhere</option>
              {existingPlaces.map((p) => <option key={p} value={p}>{p}</option>)}
              <option value="__new__">Another {kind.place.title.toLowerCase()}…</option>
            </select>
            {scope === "__new__" && (
              <Input aria-label={kind.place.title} placeholder={kind.place.example} value={customPlace} autoComplete="off" spellCheck={false} onChange={(e) => setCustomPlace(e.target.value)} />
            )}
          </div>
        )}

        <Tick checked={hide} onTick={setHide}>Hide this action{activePlace ? ` for ${activePlace}` : ""}</Tick>

        {!hide && (
          <>
            <Field label="Name" hint={action ? `Leave empty to keep “${action.title}”.` : undefined}>
              {(ids) => <Input {...ids} value={title} placeholder={action?.title ?? actionName} autoComplete="off" onChange={(e) => setTitle(e.target.value)} />}
            </Field>

            <div className="grid gap-1.5">
              <label htmlFor={whoId} className="text-sm font-semibold">Who may</label>
              {who === "by_itself" ? (
                <div className="grid gap-2 rounded-md border border-border bg-muted p-3 text-sm">
                  <p className="font-medium">By itself (automatic rule)</p>
                  <p className="text-xs text-muted-foreground">To change its conditions, edit it on an artifact or under “Show the file”.</p>
                  <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setWho("owner")}>Switch back to only you</Button>
                </div>
              ) : (
                <select id={whoId} value={who} onChange={(e) => setWho(e.target.value as WhoMay)}>
                  {SIMPLE_WHO.map((one) => <option key={one} value={one}>{whoLabel[one]}</option>)}
                </select>
              )}
              <p className="text-xs text-muted-foreground">
                {who === "owner" ? "Agents can prepare a draft, and you approve it." : who === "lead" ? "The project’s Lead can run this without asking." : who === "worker" ? "A task’s worker can run this without asking." : ""}
              </p>
            </div>

            {editableInputs.length > 0 && (
              <div className="grid gap-3 border-t border-border pt-3">
                <p className="text-sm font-semibold">Fixed values</p>
                {editableInputs.map((one) => (
                  <Field key={one.name} label={one.title} hint="Leave empty to fill in each time.">
                    {(ids) => <Input {...ids} className="font-mono text-sm" value={fixed[one.name] ?? ""} autoComplete="off" spellCheck={false} onChange={(e) => setFixed((was) => ({ ...was, [one.name]: e.target.value }))} />}
                  </Field>
                ))}
              </div>
            )}

            {fixedPreview.length > 0 && (
              <div className="grid gap-1.5 rounded-lg border border-dashed border-input bg-hover p-3 text-sm">
                <p className="text-xs text-muted-foreground">So it will send</p>
                <div className="rounded-md border border-border bg-background px-3 py-2 font-mono text-xs">
                  {fixedPreview.map(([k, v]) => <p key={k}><span className="text-muted-foreground">{k}:</span> <Inert text={v} /></p>)}
                </div>
              </div>
            )}
          </>
        )}

        {/* Host preview of what will change — nothing is saved until Save is tapped. */}
        {dirty && (
          <div className="grid gap-2" role="status">
            {preview.busy && <p className="text-xs text-muted-foreground">Checking what would change…</p>}
            {preview.error && <p className="note bad text-sm" role="alert"><Inert text={preview.error} /></p>}
            {preview.look && preview.look.problems.length > 0 && (
              <div className="note bad grid gap-1 text-sm" role="alert">
                <p className="font-semibold">Orchard cannot take this:</p>
                <ul className="grid list-disc gap-1 pl-5">{preview.look.problems.map(({ at, why }) => <li key={`${at} ${why}`}><Inert text={`${at}: ${why}.`} /></li>)}</ul>
              </div>
            )}
            {preview.look && preview.look.problems.length === 0 && (
              <section aria-label="What would change" className="grid gap-1.5 rounded-md bg-muted px-3 py-2.5 text-sm">
                <p className="font-semibold">What will change</p>
                {preview.look.changes.length > 0
                  ? <ul className="grid list-disc gap-1 pl-5">{preview.look.changes.map((line) => <li key={line}><Inert text={line} /></li>)}</ul>
                  : <p className="text-muted-foreground">Back to Orchard’s original version.</p>}
                {preview.look.atOnce.length > 0 && (
                  <div className="mt-1 grid gap-1 border-t border-border pt-2">
                    <p className="font-semibold">Runs right after you save at:</p>
                    <ul className="grid list-disc gap-1 pl-5">{preview.look.atOnce.map(({ taskId, title: t }) => <li key={taskId}><a className="link" href={href(["tasks", taskId])}><Inert text={t} /></a></li>)}</ul>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        <p className="text-xs text-muted-foreground">Nothing is sent outside when you save.</p>
      </div>

      <div className="sticky bottom-0 flex flex-wrap items-start justify-end gap-2 border-t border-border bg-background px-4 py-3">
        {hasSavedOverride && (
          <Button variant="outline" onClick={() => { setHide(false); setTitle(""); setWho("owner"); setFixed({}); }}>
            Back to original
          </Button>
        )}
        {!dirty ? <Button disabled>Save</Button> : (
          <Act
            look="go"
            change={change}
            shown={shown}
            off={preview.busy ? "Checking with Orchard…" : preview.look?.problems.length ? "Fix the problem above first." : preview.error ? "Could not check changes." : undefined}
            onAct={({ text, after, files }) => {
              const then = { say: text === undefined ? `“${kind.title}” is back to Orchard’s version` : `Saved changes to “${displayName}”`, shows: paths.read.kinds, done: closePanel };
              void (text === undefined
                ? change.send<Kinds, RemoveOverride>(`${paths.kind(kind.id)}/override/remove`, { after, files }, then)
                : change.send<Kinds, SetOverride>(`${paths.kind(kind.id)}/override`, { text, after, files }, then));
            }}
          >
            Save
          </Act>
        )}
      </div>
    </div>
  );
}

/** The copy of an update. It has the whole card of its own, because the yes is to all of it. */
function Newer({ id, newer }: { id: string; newer: Kind }) {
  const { title, version, changed, hasPanel } = newer;
  return (
    <section aria-label={`An update of ${plain(title)}`} className={cardVariants({ tone: "needs" })}>
      <p><b>An update waits: <Inert text={version} />.</b> Until you agree to it, the one that you have goes on.</p>
      <div className="grid gap-1 text-sm">
        <p className="font-semibold">These files are other ones:</p>
        <ul className="grid list-disc gap-1 pl-5">{changed.map((one) => <li key={one}><Mono text={one} /></li>)}</ul>
      </div>
      <What kind={newer} />
      {hasPanel && <p className="text-sm text-muted-foreground">{PANEL}</p>}
      {newer.override && <DifferentNow of={newer.override} />}
      <p className="text-sm text-muted-foreground">After your yes, your rules for its actions rest until you save each of them again.</p>
      <div className="flex flex-wrap items-start gap-2.5">
        <Agree key={newer.shown} kind={newer} update />
        <LeaveNewer id={id} title={title} newer={newer} />
      </div>
    </section>
  );
}

function What({ kind: { folder, command, reaches, token, finds, actions } }: { kind: Kind }) {
  return (
    <Facts rows={[
      ["Its folder", <Mono key="f" text={folder} />],
      ["Orchard runs", <Mono key="r" text={command} />],
      ...(token !== undefined ? [["Its sign-in", <span key="t">What <Mono text={token} /> prints</span>] as [string, ReactNode]] : []),
      ["It says it reaches", <ul key="e" className="grid list-none gap-1">{reaches.map((one) => <li key={one}><Inert text={one} /></li>)}</ul>],
      ["It knows", <ul key="k" className="grid list-none gap-1">{finds.map(({ says, example }) => <li key={says}><Inert text={says} /> <span className="block text-muted-foreground">For example <Mono text={example} /></span></li>)}</ul>],
      ["It can", actions.length ? <Inert key="a" text={list(actions.map(({ title }) => title))} /> : "Only read"],
    ]} />
  );
}

function Agree({ kind, update = false }: { kind: Kind; update?: boolean }) {
  const { id, title, shown: files, command, reaches, folder, token, override } = kind;
  const change = useChange();
  const shown = useShown({ files, about: { command, reaches, folder, token }, override: override?.number }, { files: "its files", about: "what it runs or reaches", override: "what is different for you" });
  return (
    <Act look="go" change={change} shown={shown} onAct={(was) => void change.send<Kinds, AgreeToKind>(`${paths.kind(id)}/agree`, { shown: was.files, ...(was.override !== undefined && { override: was.override }) }, { say: `Orchard may run “${title}” now`, shows: paths.read.kinds, focus: "title" })}>
      {update ? <span>Let Orchard run the update</span> : <span>Let Orchard run “<Inert text={title} />”</span>}
    </Act>
  );
}

function Back({ kind: { id, title }, at }: { kind: Kind; at: string }) {
  const change = useChange();
  const shown = useShown({ at }, { at: "your yes" });
  return (
    <>
      <p className="text-sm text-muted-foreground">From your tap on its program does not run any more. Its artifacts stay as Orchard read them last, and none of its actions can happen.</p>
      <Act look="stop" change={change} shown={shown} onAct={(was) => void change.send<Kinds, TakeBackKind>(`${paths.kind(id)}/take-back`, { at: was.at }, { say: `Orchard does not run “${title}” any more`, shows: paths.read.kinds, focus: "title" })}>Take it back</Act>
    </>
  );
}

/** Under “Needs you”: what is linked cannot be read before the owner looked at the changed files. */
export function KindsWait({ ids }: { ids: string[] }) {
  const kinds = useRead(ids.length ? paths.read.kinds : undefined).value;
  if (!ids.length) return null;
  const names = ids.map((id) => kinds?.attached.find((one) => one.id === id)?.title ?? id);
  const to = ids.length === 1 ? href(["kinds", ids[0]!]) : href(["kinds"]);
  return (
    <section aria-label="Artifact types that wait for you" className={cardVariants({ tone: "needs" })}>
      <p><b>The files of <Inert text={list(names.map((one) => `“${one}”`))} /> changed.</b> Until you agree again, Orchard does not read or change anything with {ids.length === 1 ? "it" : "them"}. <a href={to}>Look at what changed</a></p>
    </section>
  );
}
