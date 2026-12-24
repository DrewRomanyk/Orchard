# Pay by use, or go through a company gateway

Orchard uses the plans that you signed in to. If your work is paid by use instead, or has to go through a gateway of your company, add an account for that. It works with Claude Code and Codex.

Such an account has the address, the names of the models there, and a **command that prints a fresh token**. Orchard keeps the command and never a token. [Decision 003](decisions/003-dispatch.md#an-account-that-is-paid-by-use) says why it is made like this.

## Add one

In a terminal on the computer that runs Orchard. Nothing installs `orchard`: it is the program that you built and start, `target/release/orchard` in Orchard's folder. So write its whole path, such as `~/orchard/target/release/orchard`, here and below.

```sh
orchard account add claude --name Work \
  --address https://gateway.example/anthropic \
  --model main.models.opus \
  -- gateway-login token
```

Orchard shows the account and asks you. Then it runs the command once, and saves if a token came. **Restart Orchard.** The account then stands under Accounts, and you can choose it for a phase.

| Part | What to give |
|---|---|
| `claude` or `codex` | The tool that does the work |
| `--address` | What your company gives you as the base address for this tool. It has to begin with `https://`. For Claude Code it goes before `/v1/messages`, for Codex before `/responses`. `maker` means Anthropic or OpenAI itself. |
| `--model` | A model as the gateway calls it. You can give more than one, each with its own `--model`. The first one does the work, unless you choose another where you start a worker. |
| `--place` | Where the address is: `internet`, `own-network` for one at home, at work or behind a tunnel, or `this-computer`. Leave it out, and Orchard looks and shows what it found before you say yes. |
| `--header name=value` | One that the gateway wants with each request, such as the name of a team. Orchard refuses one that sounds like a secret. |
| After `--` | The command, a program with its arguments. It prints the token and nothing else. No shell reads it, so for a pipe write `-- sh -c 'gateway-login token --json \| jq -r .token'`. |

If Claude Code or Codex already goes through the gateway on this computer, leave out the address and the command. Orchard takes both from the settings file of the tool and shows them before it saves. A token that stands in there is never taken. If there is only that, you need a command that gets a fresh one. Ask whoever runs the gateway. Some gateways have a command for it, whose answer may still need `jq`, and for a key that lasts, a password manager can print it.

`orchard account list` shows them, and `orchard account remove Work` takes one away. Both count after a restart.

## What happens during the work

- The tool asks Orchard for a token when it starts and again when the old one ends. Orchard runs your command each time, so a run can take longer than a token lasts. The command has a minute, and nobody can sign in anywhere meanwhile. If it fails, the log says so with its code. Run it in a terminal then.
- The token is in no log, no file and no argument. The tool that does the work has it, and the commands that the agent runs do not see it. If the gateway repeats it in an error, the log says "(a token)" instead, also where only a part of it came.
- Each request has the model that you chose, or else the first one of the account, also the small ones that a tool sends on the side. Your own settings and your plan are left out.
- Settings that your company manages on this computer still win. If they send the tool somewhere else, nothing starts, and Orchard says where it would go. The same if they give Claude Code a token, a key or a command for one of their own, because then another account would pay.

## What to know before

- **Orchard does not count what it costs,** and cannot stop at an amount. Your gateway may be able to.
- **On Linux, a run reaches only the address.** Its tool gets a network of its own with one way out to the gateway and one to Orchard. If it asks for another server, the log names it. This needs bubblewrap, as [checks do](start-on-linux.md). If your computer cannot build it, nothing starts on such an account, and the account says why. One gap is left: the tool can still ask a service on your computer, such as Docker, to send something.
- **On a Mac this is not enforced,** and the account says so. Tests with the real tools show that every request goes to the address, for Claude Code 2.1.357 and Codex 0.180.0 on Linux. Another version could do something else.
- **The place counts too.** A gateway that is on the internet at home and in the own network at the office works only where you added it. Elsewhere the run fails, and the log says that the address leads somewhere else.
- **An account from before this** has no place. Nothing starts on it until you add it once more with the same command.
- **A gateway behind your company's proxy** does not work yet, see [issue 328](https://github.com/DrewRomanyk/Orchard/issues/328).
- **No real gateway was tried so far,** only a stand-in.
- **Codex says in each log** that it does not know the model of a gateway. It then uses its settings for an unknown one, and that can make its work worse.
- **The token of a Claude plan does not count** as paid by use. Orchard refuses one from `claude setup-token`, whatever the tool and the address. It also refuses the workload tokens of the Claude API, because they begin in the same way. An API key works.
- **An account that you take away and add again** starts anew: it asks you first, has no budget choice, and nothing that you approved beforehand holds. That counts once Orchard was started in between.
- **It does not work** with a gateway that takes the token only in a header of its own, with one that needs a sign-in in a browser each time, with the own formats of cloud providers such as Amazon Bedrock, or with Antigravity.
- **It asks you before each start** that you did not approve beforehand. Under Accounts you can let it start by itself. Then a worker's question may start the Lead of a project on it, if you also allow that in the project and allowed the account without a limit.
- **A changed account asks you again and ends what you approved beforehand** on it. Another address is a new account and starts without a budget choice.
