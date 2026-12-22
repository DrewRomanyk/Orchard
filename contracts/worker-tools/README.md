# What a run can send

The input of each tool that `orchard mcp` offers and that has no contract of its own. The [Host](../../crates/host/src/tools.rs) adds the descriptions, offers a run only the tools of its role and checks every call against the schema here before anything happens. `get_brief` and `take_messages` take nothing.

| Tool | Role | Ends the run |
|---|---|---|
| [save_progress](save_progress.schema.json) | both | no |
| [attach_evidence](attach_evidence.schema.json) | worker | no |
| [request_help](../request-help/README.md) | worker | yes |
| [finish_phase](finish_phase.schema.json) | worker | yes |
| [answer_question](answer_question.schema.json) | Lead | no |
| [pass_up](pass_up.schema.json) | Lead | no |
| [finish](finish.schema.json) | Lead | yes |
| [submit_feedback](../submit-feedback/README.md) | both | no |

No field names a sender, a recipient, a phase or a kind of authority. The Host takes those from the run's token.

The listed schema is simpler than the contract, because model providers refuse references and conditions at the top level. The tool's description names those conditions, and the Host still applies all of them. It also leaves out the fields that Orchard accepts and ignores. The [checker](../../crates/host/src/schema.rs) knows only the keywords used here and refuses a schema with another one. Every limit on what a call may contain is in the schemas. Both validators check the same [limits](limits.json).
