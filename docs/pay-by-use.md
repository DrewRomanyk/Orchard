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
| `--proxy` | Only if this computer reaches the address through a proxy, as some at work do: `http://proxy.example:3128`. On Linux only. See [Behind a proxy](#behind-a-proxy). |
| `--header name=value` | One that the gateway wants with each request, such as the name of a team. Orchard refuses one that sounds like a secret. |
| After `--` | The command, a program with its arguments. It prints the token and nothing else. No shell reads it, so for a pipe write `-- sh -c 'gateway-login token --json \| jq -r .token'`. |

If Claude Code or Codex already goes through the gateway on this computer, leave out the address and the command. Orchard takes both from the settings file of the tool and shows them before it saves. A token that stands in there is never taken. If there is only that, you need a command that gets a fresh one. Ask whoever runs the gateway. Some gateways have a command for it, whose answer may still need `jq`, and for a key that lasts, a password manager can print it.

`orchard account list` shows them, and `orchard account remove Work` takes one away. A change counts after a restart.

**If an account cannot be used,** because a part of it does not fit this Orchard, the list and the page say so with its name and the reason, and show nothing else of it, because a password could stand there. Nothing starts on it, and the others work as before. Add it again with the same name, or take it away. If the whole file cannot be read, nothing starts on any of them until you repair it. What you chose and approved for them waits meanwhile, and it counts again only if the settings are the same as before.

## Behind a proxy

Some computers at work reach the internet only through a proxy of the company. Name it, and leave out `--place`:

```sh
orchard account add claude --name Work \
  --address https://gateway.example/anthropic \
  --proxy http://proxy.example:3128 \
  --model main.models.opus \
  -- gateway-login token
```

- **You confirm the proxy and where it is.** Orchard looks that up, shows it, and looks again before a start and at each connection. The address of the gateway it never looks up, because on such a computer often only the proxy can.
- **The proxy decides where the gateway's name leads,** also to a server inside your company, or on this computer if the proxy is here. Orchard cannot check or prevent that. The tool still gets to nothing but this one name.
- **If the proxy opens encrypted connections, its operator can read your token and work, change replies and steer the agent.** Orchard cannot tell whether it does this. Some companies do that on purpose. Then it works only if the tool trusts the company's certificate, and nobody tried that yet.
- **There is no other way.** If the proxy does not answer or refuses, the run fails, and its log names the proxy with the reason.
- **Another proxy, or none, is a change of the same account.** It keeps its budget choice, asks you again before a start, and what you approved beforehand ends.
- **With a laptop that moves,** add two accounts with two names, one with the proxy and one without.
- **On Linux only.** On a Mac, Orchard cannot make sure that the tool uses the proxy, so nothing starts on such an account there.
- **What does not work yet:** a sign-in at the proxy, and one with `https://` or SOCKS. A small helper on this computer that signs in for you is a proxy like any other. It may listen at any number but the one of Orchard itself.
- **What is refused:** an address of this computer or of a private network, because a proxy would look for it elsewhere. If the proxy is on this computer, also an address with the number of Orchard itself.
- **Orchard takes no proxy from your environment.** `HTTPS_PROXY` changes nothing here.
- **This is for the accounts on this page.** For the closed rooms of plugins you [name the proxy when you start Orchard](start-on-linux.md#6-keep-it-running).
- **If your company's settings on this computer name a proxy for Claude Code,** nothing starts, also if it is the same one. With Codex nobody tried that.
- The command for the token runs as you and outside of all this, so it finds its own way.

## What happens during the work

- The tool asks Orchard for a token when it starts and again when the old one ends. Orchard runs your command each time, so a run can take longer than a token lasts. The command has a minute, and nobody can sign in anywhere meanwhile. If it fails, the log says so with its code. Run it in a terminal then.
- The token is in no log, no file and no argument. The tool that does the work has it, and the commands that the agent runs do not see it. If the gateway repeats it in an error, the log says "(a token)" instead, also where only a part of it came.
- Each request has the model that you chose, or else the first one of the account, also the small ones that a tool sends on the side. Your own settings and your plan are left out.
- Settings that your company manages on this computer still win. If they send the tool somewhere else, nothing starts, and Orchard says where it would go. The same if they give Claude Code a token, a key or a command for one of their own, because then another account would pay.

## What to know before

- **Orchard does not count what it costs,** and cannot stop at an amount. Your gateway may be able to.
- **On Linux, during a run Orchard keeps the tool from every other address.** The tool gets a network of its own with one way out to the gateway and one to Orchard. If it asks for another server, the log names it. This needs bubblewrap, as [checks do](start-on-linux.md). On Ubuntu 24.04 it needs [one more step](start-on-linux.md#one-sandbox-inside-another) than they do. If your computer cannot build it, nothing starts on such an account, and the account says why. When Orchard asks a tool for its version or whether it is ready, no run is there, and the tool has your usual network.
- **It can still use other programs on this computer to send something:** through a service such as Docker or systemd, or by changing a file that another program runs later.
- **On a Mac this is not enforced,** and the account says so. Nothing starts there either on an account without a place. Once you have confirmed one, nobody on a Mac checks again where the address leads. Tests with the real tools show that every request goes to the address, for Claude Code 2.1.357 and Codex 0.180.0 on Linux. Another version could do something else.
- **On Linux the place counts too.** Orchard looks it up before a start and again at each connection. If the address leads to another kind of place, or nobody finds it, the account says so and nothing starts.
- **With a laptop that moves,** a gateway can be on the internet at home and in the own network at the office. Then add two accounts with two names, one with `--place internet` and one with `--place own-network`, and choose the one that fits.
- **A gateway on this computer** needs a number of 1024 or more on Linux, and never the one of Orchard itself. Orchard refuses others when you add the account, and an older one starts nothing.
- **An account from before this** has no place. Nothing starts on it, on Linux and on a Mac, until you add it once more with the same command. One with `[::1]` in its address needs `localhost` there instead, so it becomes a new account and asks for your choices again.
- **Do not go back to an older Orchard** with the same data once an account has a place. The older one cannot read the file then. It starts without all accounts that are paid by use, and it forgets their budget choice and what you approved beforehand. To go back, take a copy of the data folder from before.
- **A gateway behind your company's proxy** works [on Linux](#behind-a-proxy). It was tried only with a stand-in for the proxy.
- **No real gateway was tried so far,** only a stand-in.
- **Codex says in each log** that it does not know the model of a gateway. It then uses its settings for an unknown one, and that can make its work worse.
- **The token of a Claude plan does not count** as paid by use. Orchard refuses one from `claude setup-token`, whatever the tool and the address. It also refuses the workload tokens of the Claude API, because they begin in the same way. An API key works.
- **An account that you take away and add again** starts anew: it asks you first, has no budget choice, and nothing that you approved beforehand holds. That counts once Orchard was started in between.
- **It does not work** with a gateway that takes the token only in a header of its own, with one that needs a sign-in in a browser each time, with the own formats of cloud providers such as Amazon Bedrock, or with Antigravity.
- **It asks you before each start** that you did not approve beforehand. Under Accounts you can let it start by itself. Then a worker's question may start the Lead of a project on it, if you also allow that in the project and allowed the account without a limit.
- **A changed account asks you again and ends what you approved beforehand** on it. Another address is a new account and starts without a budget choice.
