# 019 · A worker shows that its result works

The owner on 2026-12-25: "ideally you provide more proof on the validation like images of screenshots of charts proving data or reports or other artifacts or a demo/prototype".

`attach_evidence` takes a file from the worker's folder. The result shows it right after the summary, before the changes and the checks, and "[Try it](015-try-it.md)" stands below it. The page has one component for it, [`Proof.tsx`](../../web/src/screens/Proof.tsx), which needs only the evidence. What a file has to be stands in [the contract](../../contracts/worker-tools/README.md#what-evidence-shows).

- **It is the worker's word.** Orchard proves only that these bytes were attached to this commit. So it stands under "What the worker shows", and no check gets better by it.
- **The Host reads a file once and keeps the bytes** beside its database, named after their hash. Whatever happens in the folder later changes nothing, and a copy that is damaged is not shown.
- **`.orchard-proof/` is never saved.** A picture is made after the save that it is of. If it were saved, it would show an older commit than its own.
- **No link is followed, and no file with a second name is read,** or a worker in a closed room could have the Host read what it cannot. Its names are counted once the file is open. On a Mac a second name that goes at that very moment is not noticed, so there only the room itself stands before it.
- **The content says what a file is.** Its name has to agree. An SVG can hold a script, so nobody can attach one.
- **Only a page may run anything, in the [closed frame](../../contracts/artifact/README.md#the-panel) of a panel,** and only after a tap: in Safari a page that never ends takes Orchard's page with it. There a page made for it can also send what it holds to somebody else, which Orchard cannot stop. We say so beside the button instead of closing it in Safari, because else no iPhone could show one.
- **The page asks for each file with its key and shows it from memory (`blob:`),** because a cookie alone opens nothing. So the page's policy lets pictures and videos come from there, and nothing else.
- **The same claim on the same save cannot show something else.** The owner may have seen it.
- **Nothing is deleted yet,** also not by [020](020-room-on-the-disk.md). A run can keep 200 MB, and nothing is kept once 2 GB or less would stay free. A Host that dies between a file and its row leaves that file, at most two each time.
- **A proof that cannot be drawn takes only its own place,** and never the decision beside it.
- **Under a result that was sent back it stands folded,** because how the phase goes on has to be on the screen.
- **Each piece belongs to the first result after it.** The next result can have the same commit, and shows only its own.

**A case that has to fail.** `now.png` is a link to a picture outside the folder, or `report.png` holds a page. Both are refused with the reason, and Orchard keeps no byte.

**Left out:** pictures in a pull request that Orchard opens. GitHub cannot reach them here, so they would have to be uploaded somewhere first.
