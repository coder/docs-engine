# Tabs

Tab sets as coder/coder writes them, including labels of several words.

<div class="tabs">

## Install Coder via Docker Compose

Start the server with `docker compose up`.

## Install with the Helm chart

Install the chart with `helm install coder coder-v2/coder`.

## Standalone binary

Run `coder server` on the host.

</div>

An operating-system set, which renders as a separate tab group:

<div class="tabs">

## Linux/macOS

```sh
# Install the latest release.
curl -L https://coder.com/install.sh | sh
```

## Windows

```powershell
winget install Coder.Coder
```

</div>

> [!NOTE]
> The installer puts `coder` on your `PATH`.

## Next steps

Read about [code blocks](./code.md).
