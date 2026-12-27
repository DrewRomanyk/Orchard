# Pay by use, or go through a company gateway

Orchard uses the plans that you signed in to. If your work is paid by use instead, or has to go through a gateway of your company, add an account for that. It works with Claude Code and Codex.

Such an account has the address, the names of the models there, and a **command that prints a fresh token**. Orchard keeps the command and never a token. [Decision 003](decisions/003-dispatch.md#an-account-that-is-paid-by-use) says why.

## Add one

In a terminal on the computer that runs Orchard. Nothing installs `orchard`: it is the program that you built, `target/release/orchard` in Orchard's folder. So write its whole path here and below.

```sh
orchard account add claude --name Work \
  --address https://gateway.example/anthropic \
  --model main.models.opus \
  -- gateway-login token
```

Orchard shows the account and asks you. Then it runs the command once, and saves if a token came. **Restart Orchard.** The account then stands under Agents and plans, and you can choose it for a phase.

| Part | What to give |
|---|---|
| `claude` or `codex` | The tool that does the work |
| `--address` | What your company gives you as the base address for this tool, with `https://`. For Claude Code it goes before `/v1/messages`, for Codex before `/responses`. `maker` means Anthropic or OpenAI itself. |
| `--model` | A model as the gateway calls it. You can give more than one, each with its own `--model`. The first one does the work, unless you choose another where you start a worker. |
| `--place` | Where the address is: `internet`, `own-network` for one at home, at work or behind a tunnel, or `this-computer`. Leave it out, and Orchard looks and shows what it found before you say yes. |
| `--proxy` | Only if this computer reaches the address [through a proxy](#behind-a-proxy) |
| `--header name=value` | One that the gateway wants with each request, such as the name of a team. Orchard refuses one that sounds like a secret. |
| After `--` | The command, a program with its arguments. It prints the token and nothing else. No shell reads it, so for a pipe write `-- sh -c 'gateway-login token --json \| jq -r .token'`. |

If Claude Code or Codex already goes through the gateway on this computer, leave out the address and the command. Orchard takes both from the settings file of the tool and shows them before it saves. A token that stands in there is never taken. With some gateways a command of theirs prints one, whose answer may still need `jq`. For a key that lasts, a password manager can print it.

`orchard account list` shows them, and `orchard account remove Work` takes one away. A change counts after a restart. If an account does not fit this Orchard, the list says why, and nothing starts on it. Add it again with the same name.

## Behind a proxy

Some computers at work reach the internet only through a proxy of the company. Name it, and leave out `--place`:

```sh
orchard account add claude --name Work \
  --address https://gateway.example/anthropic \
  --proxy http://proxy.example:3128 \
  --model main.models.opus \
  -- gateway-login token
```

- **You confirm the proxy and where it is.** Orchard never looks up the gateway's address, because often only the proxy can.
- **The proxy decides where the gateway's name leads,** also to a server inside your company. Orchard cannot check that. The tool still gets to nothing but this one name.
- **If the proxy opens encrypted connections, its operator can read your token and work, change replies and steer the agent.** Orchard cannot tell whether it does. It then works only if the tool trusts the company's certificate, and nobody tried that yet.
- **There is no other way.** If the proxy refuses, the run fails, and its log says why.
- **On Linux only.** On a Mac nothing starts on such an account.
- **What does not work yet:** a sign-in at the proxy, and one with `https://` or SOCKS. A small helper on this computer that signs in for you is a proxy like any other.
- **What is refused:** an address of this computer or of a private network, because a proxy would look for it elsewhere.
- **Orchard takes no proxy from your environment.** If your company's settings on this computer name one for Claude Code, nothing starts. With Codex nobody tried that.
- For the closed rooms of plugins you [name the proxy when you start Orchard](start-on-linux.md#6-keep-it-running).

## What to know before

- **Orchard does not count what it costs,** and cannot stop at an amount. Your gateway may be able to.
- **It asks you before each start** that you did not approve beforehand. Under Agents and plans you can let it start by itself. Then a worker's question may start the Lead of a project on it, if you also allow that in the project and allowed the account without a limit.
- **The token is in no log, no file and no argument.** Orchard runs your command each time the tool asks, so a run can take longer than a token lasts. The command has a minute, and nobody can sign in anywhere meanwhile. If it fails, run it in a terminal.
- **Your own settings and your plan are left out,** but settings that your company manages still win. If they send the tool elsewhere or give it a token of their own, nothing starts, because another account would pay.
- **On Linux Orchard keeps the tool from every other address during a run.** This needs bubblewrap, and on Ubuntu 24.04 [one more step](start-on-linux.md#one-sandbox-inside-another). If your computer cannot build it, or the address leads to another kind of place, nothing starts. The tool can still use other programs on this computer to send something, such as Docker or systemd, or change a file that another program runs later.
- **On a Mac this is not enforced,** and after you confirmed the place nobody checks again where the address leads. Tests with the real tools show that every request goes to the address, for Claude Code 2.1.357 and Codex 0.180.0 on Linux. Another version could do something else.
- **With a laptop that moves,** add two accounts with two names, such as one with `--place internet` and one with `--place own-network`, or one with the proxy and one without.
- **A gateway on this computer** needs a number of 1024 or more on Linux, and never the one of Orchard itself.
- **A changed account asks you again and ends what you approved beforehand** on it. Another address is a new account, and so is one that you take away and add again. Both start without a budget choice. Taking one away and adding it again counts once Orchard was started in between.
- **Do not go back to an older Orchard** from before accounts had a place. It cannot read the file and forgets their budget choice and what you approved beforehand.
- **No real gateway and no real proxy was tried so far,** only stand-ins.
- **Codex does not know the model of a gateway,** says so in each log, and uses its settings for an unknown one. That can make its work worse.
- **The token of a Claude plan does not count** as paid by use. Orchard refuses one from `claude setup-token`, and also the workload tokens of the Claude API, because they begin in the same way. An API key works.
- **It does not work** with a gateway that takes the token only in a header of its own, with one that needs a sign-in in a browser each time, with the own formats of cloud providers such as Amazon Bedrock, or with Antigravity.
