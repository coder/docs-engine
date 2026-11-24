# Authoring

A fixture section with one page per content type, so the accessibility pass sees each one rendered.

![A small black square standing in for a product screenshot](../images/logo.svg)

Pages in this section:

- [Tabs](./tabs.md)
- [Code blocks](./code.md)
- [Tables](./tables.md)
- [Release schedule](./releases.md)
- [Callouts](./callouts.md)
- [Cards](./cards.md)
- [Feature states](./states.md)

## Checklists

Use this checklist to confirm each part of your integration:

- [ ] At least one LLM model is configured in the organization and returned by `/organizations/{organization}/chats/models`
- [ ] `POST /chats` creates a chat and returns a valid `Chat` object
- [x] Archive and restore via `PATCH /chats/{chat}` works
