import assert from "node:assert/strict";
import test from "node:test";
import type { HelpRequest, Phase, Task } from "../../src/api/types.ts";
import { whyFinal } from "../../src/screens/facts.ts";

test("the Lead's answer can be corrected until its phase is accepted or the design is approved again", () => {
  const why = (status: Phase["status"], approval: number) =>
    whyFinal({ publication: 1 } as HelpRequest, { name: "Build", status } as Phase, { design: { publication: { number: approval } } } as Task);
  for (const status of ["working", "asks", "stopped", "continue", "result"] as const) assert.equal(why(status, 1), undefined);
  assert.match(why("result", 2)!, /newer approval.*Leave the worker a note/);
  assert.match(why("done", 1)!, /To correct it, reopen Build first/);
  // A note would be refused too.
  assert.match(why("done", 2)!, /newer approval.*reopen Build and say what should change/);
});
