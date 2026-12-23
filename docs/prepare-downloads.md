# Prepare a project's downloads

Orchard runs each check of a project in a fresh copy, without a network and without your files. A check that wants to download something fails, often with words such as "could not resolve", "offline" or "not found in cache". Then prepare its downloads once, and again whenever the project's lock file changes.

Orchard copies the folder `prepared/<project>` of its data folder for every check. `<project>` is the ID in the address of the project's page, such as `j1`. Run these in your own copy of the project. They use the network and are code of that project, so do it only with code you trust.

```sh
prepared="$HOME/Library/Application Support/Orchard/prepared/<project>"
mkdir -p "$prepared"
```

On Linux the data folder is `${XDG_DATA_HOME:-$HOME/.local/share}/orchard`.

| Tool | Prepare | The check |
|---|---|---|
| Bun | `BUN_INSTALL_CACHE_DIR="$prepared/bun" bun install --frozen-lockfile` | `sh -c 'bun install --frozen-lockfile && bun run test'` |
| Go | `GOMODCACHE="$prepared/go/mod" go mod download` | `go test ./...` |
| .NET | `NUGET_PACKAGES="$prepared/nuget" dotnet restore` | `dotnet build -m:1 -nodeReuse:false -p:UseSharedCompilation=false -p:NuGetAudit=false`. `dotnet test` cannot run, because it needs a local port. |
| pnpm, uv | See [Orchard's own checks](first-tasks/README.md#prepare-the-downloads-once) | The same |
| Cargo, npm | Nothing apart from the usual install. A check reads what your own `cargo fetch` or `npm ci` left. | `cargo test --locked` |

- A check is one program with its arguments. For `&&`, `cd` or a pipe, write `sh -c '…'`.
- Tests that need Docker, a simulator or a port of this computer cannot run as a check. Run them yourself before you merge. Some of them do not fail but wait, and then the check ends after 30 minutes. Orchard runs a project's checks one after the other, so the others wait too.
- A tool's version has to be installed before, for example with `mise install`.
- **A project's checks cannot be changed after you added it.** Try each command yourself first, in a fresh clone.
