# Onboarding is a fixed form, not an agent grill

The design prototype shows onboarding as a chat-style grill ("3 of 7", free-text answers, a live `project.yaml` beside it). Specwright keeps that layout (questions on the left as cards, the live config and "Found in the repo" on the right) but asks a fixed list of questions with no agent behind them: each question's options and recommendation come from the repo scan. Onboarding must work before any agent is set up, since connecting Claude is one of its own questions, and it must be testable headless; an agent grill needs a working Claude login first and gives answers that are hard to map onto config keys reliably. Onboarding is therefore not recorded as a session.

## Considered Options

- A three-step wizard (Source, Connect, Knowledge) as in the first brief: simpler, but loses the prototype's live config and the scan-driven recommendations.
- A real grill through the chat agent: closest to the prototype, but needs chat (spec C) and a Claude login before the project exists.
