# Pilot skills

Generic outbound skills for Xreacher Pilot, in the Agent Skills format: one folder per skill with a `SKILL.md` that starts with `name` and `description` frontmatter. Pilot sees only the names and descriptions in its prompt and loads a skill's full text with the `skill` tool when the task needs it.

Rules for these files:
- Every outside number names its source, the date it was published or checked, and what it is a share of (the denominator). A number that could not be checked at the source is marked "(not verified at the source)".
- Facts only. How Pilot behaves stays in its prompt.
- Xreacher's own handling (limits, warm-up) comes from its knowledge base.
