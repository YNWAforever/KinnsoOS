# Kinnso Picks and personal agents

## Product outcome

A traveller or creator can find a published guide or a sourced place with their assistant, bring a proposal into Kinnso and decide whether to use it. Kinnso stays the authority for who can see or publish each item. “Connect your AI” sits beside “Plan with Studio” in Journeys. The first release combines the content foundation with public discovery and private draft intake. Existing Kinnso editorial articles should keep their original URLs while the first migration batches are checked.

## Approach

The chosen approach lets users bring their own agents while keeping Studio available. A Studio-only interface would exclude external clients. Giving agents an existing browser session would expose unrelated private tools. Use a separate public MCP surface and a narrowly authorized write to a private review inbox. An importable draft works for clients without a suitable MCP integration. No personal history is shared by default.

A curated initial collection links to Kinnso's published articles and identifies places with stable references and attribution. Retain the verified distinction between published editorial sources, reviewed selections and untrusted imported text. The migration lane checks archive identities, language, withdrawals, rights and collisions before a batch may be published. Continue to use the Laravel publishing source, the existing sync package and Journeys. Keep the previous public sites available.

## First release boundaries

- Public lookup returns public guide, place and article references, with source URLs and language. No private identifiers, chat history or unreleased offers.
- Private delivery requires a user's explicit grant. Keep the exact client, allowed task, expiry and revocation visible. A delivery can create a proposal only. It cannot read unrelated account records. Retrying a request must preserve its identity.
- In Kinnso, review content and sources, choose whether to continue privately, or discard. Use existing owner and role checks at each handoff. Imported material remains untrusted. Recheck publication rights independently.
- Provide portable, inspectable instructions for the first use cases. A later catalogue can build on these and the existing Studio tasks. No automatic installation or execution of third-party code.
- Preserve room for verified brand workspaces, branch-specific SMEassistant connections, future collaboration and transactional confirmations. Business publication, booking and order execution, payments, paid scanning and schedule changes are outside the first release.
- Keep public indexing on the existing website during this stage. No customer data transfer, live grants or bulk publishing during implementation tests.
