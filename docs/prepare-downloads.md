# Prepare a project's downloads

Orchard runs each check of a project in a fresh copy, without a network and without your files. A check that wants to download something fails, often with words such as "could not resolve", "offline" or "not found in cache". Then prepare its downloads once, and again whenever the project's lock file changes.

Orchard copies the folder `prepared/<project>` of its data folder for every check. The project's settings show its whole path, ready to copy, under Work, "If a check wants to download something". `<project>` is the ID in the address of the project's page, such as `j1`. The settings also have the finished command for each lock file that Orchard finds on the project's base branch, with the real paths. These are the same ones. At their end they note which lock file the downloads are for, in the folder `orchard` beside them. So a check that fails can say that the lock file has changed since. Run them in your own copy of the project. They use the network and are code of that project, so do it only with code you trust.

```sh
prepared="$HOME/Library/Application Support/Orchard/prepared/<project>"
mkdir -p "$prepared"
```

On Linux the data folder is `${XDG_DATA_HOME:-$HOME/.local/share}/orchard`.

| Tool | Prepare | The check |
|---|---|---|
| Bun | `BUN_INSTALL_CACHE_DIR="$prepared/bun" bun install --frozen-lockfile` | `sh -c 'bun install --frozen-lockfile && bun test'`. Write out what a script does: `bun run <script>` lists the folders above the project, which are closed to a check (Bun 1.3). |
| Go | `GOMODCACHE="$prepared/go/mod" go mod download` | `go test ./...` |
| .NET | `NUGET_PACKAGES="$prepared/nuget" dotnet restore` | `dotnet build -m:1 -nodeReuse:false -p:UseSharedCompilation=false -p:NuGetAudit=false`. `dotnet test <project>` with the same options also needs this computer's own network on a Mac, see below. |
| pnpm, uv | See [Orchard's own checks](first-tasks/README.md#prepare-the-downloads-once) | The same |
| Cargo, npm | Nothing apart from the usual install. A check reads what your own `cargo fetch` or `npm ci` left. Orchard looks for Cargo's folders once, so start it again after the first dependency from Git. | `cargo test --locked` |

- **Orchard clears downloads that no check used for 60 days,** or sooner if all of them take too much of the disk ([020](decisions/020-room-on-the-disk.md)), and when you clear up in Settings, Storage. A check that fails after that says so, and the command from the settings brings them back. It does this only where that command left its note. What you put there by hand stays.
- A check is one program with its arguments. For `&&`, `cd` or a pipe, write `sh -c '…'`.
- **Tests that open a port** need, on a Mac, a check that may use this computer's own network. Such a check can reach every program that listens on that Mac, such as a database, and other computers in the network can reach one that listens on all addresses while it runs. So allow it only for the checks that need it. On Linux it changes nothing: each check has a network of its own, in which its tests can open ports, and it reaches only servers that it starts itself.
- Tests that need Docker or a simulator cannot run as a check. Run them yourself before you merge. Some of them do not fail but wait, and then the check ends after 30 minutes. Orchard runs a project's checks one after the other, so the others wait too.
- A tool's version has to be installed before, for example with `mise install`.
- **With mise,** a check and a worker find a tool in the version that the project's `mise.toml` or `.tool-versions` pins. They do not know the versions that you chose for every folder with `mise use -g`, because your own settings of mise stay closed. So let the project pin each tool that it needs. For one without a pin they get the system's program, or mise says that no version is set.
- **`mise install --locked --dry-run`** as a check passes if everything in the lock file is installed, also tools from npm. For those Orchard passes on your choice of `npm.package_manager`, unless the project makes its own. It asks mise once, so start Orchard again after you change it. It is the only setting of yours that a check knows. If the check needs another one, put that into the project's `mise.toml`.
- You can change a project's checks later, and try a command before you save it. A task keeps the checks from when you approved its brief until you bring it to the present ones.
