# Callouts

Every GitHub alert type the engine converts, each with inline code, so its contrast is checked on every callout surface.
Inline code can be highlighted with a language marker, as in `coder list --output json # machine-readable{:sh}`.

> [!NOTE]
> A note with a [link](./index.md) and `inline code`.

> [!TIP]
> A tip: run `coder login https://coder.example.com # once{:sh}` first.

> [!IMPORTANT]
> Something important about `CODER_ACCESS_URL`.

> [!WARNING]
> A warning about `--force`.

> [!CAUTION]
> A caution about `rm -rf ~/.config/coderv2 # careful{:sh}`.

> [!NOTE]
> A note dense with inline code that wraps over several lines: set `CODER_ACCESS_URL`, `CODER_WILDCARD_ACCESS_URL`, `CODER_PG_CONNECTION_URL` and `CODER_TLS_ENABLE`, then run `coder server --http-address 0.0.0.0:3000` and `coder login https://coder.example.com`, and check `coder whoami --output json` before `coder templates push`.
