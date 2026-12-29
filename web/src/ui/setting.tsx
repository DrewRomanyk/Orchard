import { useId, type ReactNode } from "react";

export function Setting({ name, about, children }: { name: string; about?: string; children: (names: { "aria-labelledby": string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-4 first:pt-0">
      <div className="min-w-0 max-w-96">
        <h2 id={id} className="text-sm font-semibold">{name}</h2>
        {about && <p id={`${id}-about`} className="text-sm text-muted-foreground">{about}</p>}
      </div>
      {children({ "aria-labelledby": id, ...(about && { "aria-describedby": `${id}-about` }) })}
    </section>
  );
}
