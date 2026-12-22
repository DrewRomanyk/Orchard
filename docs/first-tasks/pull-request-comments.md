# Bring in pull request comments

## Outcome

Drew has a decided design for how comments and checks from a GitHub pull request reach the right task, under the comment rules already agreed.

## Acceptance

- At least three ways to connect are compared, such as polling with the `gh` tool, a GitHub App and a webhook relay: what each can see, who can reach Orchard through it, what it needs from Drew, and what happens when the laptop sleeps for a day.
- The recommendation keeps every rule in decision 003: nobody is chosen at first, a Claude subscription always asks, ten batches and then ask, and a comment never gives permission.
- It says how a sender is proven to be who they claim, and what happens to a comment that is edited or deleted later.
- It names what must be stricter first, including the names of revisions and connections that a worker sees.
- It ends with one decision for Drew and the smallest first change to build.

## Scope

One document with the recommendation, in docs. No connection to GitHub, no code and no new account.

## Approach

Read decision 003, the comment rules in the accepted design, `crates/store/src/comments.rs` and the subscription contract first.
