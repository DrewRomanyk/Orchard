# 003 · Separate receipt, consent and execution

Proposed conservative defaults. The core tests evaluate routing decisions given trusted inputs. They do not establish provider compliance or authenticate a click.

1. A connection permits delivery of approved fields into an Inbox. Never launch a model merely to receive or summarize a message by default. Treat attachments and comments as untrusted data.
2. A personal subscription belongs to its authenticated owner, independent of who created the project. Other members can collaborate within project permissions. No member can dispatch against another person's plan. Block shared proxy jobs even after a click. Determine the trigger from authenticated provenance on the Host. Keep a shared job classified as shared even if the UI forwards it.
3. Incoming messages and new chained requests wait for the owner by default on personal routes. Show source, exact content, attachments, destination, billing and scope. A human can decline, redact or create their own permitted task. “Send to agent” is specific to one revision and recipient. It grants no permission for follow-ups. Never convert an external message to an owner request just because someone clicked.
4. Managed execution also defaults to review. Allow automatic processing only on an explicit, revocable route with permitted senders, event types, data, budget, expiration and bounded delegation. A user may require manual review even where automatic processing is permitted. An API key alone confers no shared rights.
5. Recheck identity, provider terms, source and destination grants, budget and current revision for every effect and child. Unknown permission denies dispatch. Record request and decision IDs. Use a fresh action key per authorized effect. Never silently change billing or provider.
6. Replaying a decision retrieves its receipt. Dispatch requires a fresh policy check against current state. Use a stable action identity and reconcile ambiguous remote outcomes before retry. An unqueryable runner with an uncertain outcome requires intervention.

## Council

Use council only when requested for a consequential decision. Separate independent review from normal verification. Keep reviewers read-only and scoped, cap rounds and cost, reproduce material findings and preserve dissent. The Lead can recommend a resolution. Only the designated human can approve a consequential change. The [council skill](../../packs/engineering/skills/council/SKILL.md) is guidance, not a scheduler.

## Provider boundaries

Before enabling a route, verify the agreement for the actual account. [Anthropic's Claude Code guidance](https://code.claude.com/docs/en/legal-and-compliance) distinguishes official personal sign-in from intermediating consumer requests. [Consumer terms](https://www.anthropic.com/legal/consumer-terms) limit automation outside permitted cases. [Google's FAQ](https://antigravity.google/docs/faq/) describes permitted runtime interfaces and disallows pooling individual entitlements. [OpenAI's terms](https://openai.com/policies/terms-of-use/) restrict account sharing and bypassing limits. Consent is an Orchard product control, never an exemption.
