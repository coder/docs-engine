# Tables

Wide tables that have to scroll, two of them under one heading, two under headings that share text, a table whose first header cell is empty, a raw HTML table with a caption, and a support matrix drawn with ✅ and ❌.

## Wide table

| Setting                 | Environment variable        | Flag                    | Default          | Type      | Required | Description                                                          |
| ----------------------- | --------------------------- | ----------------------- | ---------------- | --------- | -------- | -------------------------------------------------------------------- |
| Access URL              | `CODER_ACCESS_URL`          | `--access-url`          | none             | string    | yes      | The URL that users and workspaces use to reach the Coder deployment. |
| Wildcard access URL     | `CODER_WILDCARD_ACCESS_URL` | `--wildcard-access-url` | none             | string    | no       | The wildcard hostname that serves workspace applications.            |
| HTTP address            | `CODER_HTTP_ADDRESS`        | `--http-address`        | `127.0.0.1:3000` | host:port | no       | The address the HTTP server binds to.                                |
| Postgres connection URL | `CODER_PG_CONNECTION_URL`   | `--postgres-url`        | built-in         | string    | no       | The Postgres database Coder stores its state in.                     |

## Workspace proxy settings

Two wide tables under one heading, so their scroll regions need distinct names.

| Setting             | Environment variable        | Flag                    | Default | Type   | Required | Description                                                                     |
| ------------------- | --------------------------- | ----------------------- | ------- | ------ | -------- | ------------------------------------------------------------------------------- |
| Primary access URL  | `CODER_PRIMARY_ACCESS_URL`  | `--primary-access-url`  | none    | string | yes      | The URL of the primary Coder deployment that the workspace proxy reports to.    |
| Proxy session token | `CODER_PROXY_SESSION_TOKEN` | `--proxy-session-token` | none    | string | yes      | The token the workspace proxy uses to authenticate with the primary deployment. |

| Metric                          | Labels                          | Type      | Unit     | Exported | Since  | Description                                                                  |
| ------------------------------- | ------------------------------- | --------- | -------- | -------- | ------ | ---------------------------------------------------------------------------- |
| `coder_wsproxy_requests_total`  | `method`, `path`, `status_code` | counter   | requests | yes      | v2.0.0 | The number of HTTP requests the workspace proxy has served since it started. |
| `coder_wsproxy_latency_seconds` | `method`, `path`                | histogram | seconds  | yes      | v2.0.0 | How long the workspace proxy took to answer each request, by route.          |

## Provisioner settings

| Setting               | Environment variable                      | Flag                                  | Default | Type     | Required | Description                                                                  |
| --------------------- | ----------------------------------------- | ------------------------------------- | ------- | -------- | -------- | ---------------------------------------------------------------------------- |
| Provisioner daemons   | `CODER_PROVISIONER_DAEMONS`               | `--provisioner-daemons`               | `3`     | int      | no       | The number of built-in provisioner daemons the server runs alongside itself. |
| Force cancel interval | `CODER_PROVISIONER_FORCE_CANCEL_INTERVAL` | `--provisioner-force-cancel-interval` | `10m`   | duration | no       | How long a canceled job may run before the server marks it failed.           |

## codersdk.WorkspaceAgentHealth

Two schemas whose property tables sit under headings with the same text, as in the API reference.

### Properties

| Name      | Type    | Required | Restrictions | Description                                                                                    |
| --------- | ------- | -------- | ------------ | ---------------------------------------------------------------------------------------------- |
| `healthy` | boolean | false    |              | Healthy is true if the agent is healthy, and false if it is unhealthy or has not yet reported. |
| `reason`  | string  | false    |              | Reason is a human-readable explanation of the agent's health, set only when it is unhealthy.   |

## codersdk.WorkspaceProxyStatus

### Properties

| Name         | Type   | Required | Restrictions | Description                                                                                    |
| ------------ | ------ | -------- | ------------ | ---------------------------------------------------------------------------------------------- |
| `checked_at` | string | false    |              | Checked at is the time the primary deployment last checked the workspace proxy's health.       |
| `status`     | string | false    |              | Status is the workspace proxy's health as the primary deployment last saw it: ok or unhealthy. |

## Empty header cell

|            | OSS | Premium |
| ---------- | --- | ------- |
| Audit logs | no  | yes     |
| Templates  | yes | yes     |

## Captioned table

A wide raw HTML table names itself and its scroll region with its caption, which wraps at the width of the scroll area rather than the table.

<table>
<caption>
The ports a Coder deployment listens on by default.
</caption>
<thead>
  <tr>
    <th scope="col">Component</th>
    <th scope="col">Environment variable</th>
    <th scope="col">Flag</th>
    <th scope="col">Default address</th>
    <th scope="col">Description</th>
  </tr>
</thead>
<tbody>
  <tr>
    <td>HTTP server</td>
    <td><code>CODER_HTTP_ADDRESS</code></td>
    <td><code>--http-address</code></td>
    <td><code>127.0.0.1:3000</code></td>
    <td>The address the HTTP server binds to, serving the dashboard, the API, and workspace applications.</td>
  </tr>
  <tr>
    <td>Prometheus metrics</td>
    <td><code>CODER_PROMETHEUS_ADDRESS</code></td>
    <td><code>--prometheus-address</code></td>
    <td><code>127.0.0.1:2112</code></td>
    <td>The address the Prometheus exporter listens on when metrics are enabled with the matching flag.</td>
  </tr>
  <tr>
    <td>pprof</td>
    <td><code>CODER_PPROF_ADDRESS</code></td>
    <td><code>--pprof-address</code></td>
    <td><code>127.0.0.1:6060</code></td>
    <td>The address the Go profiler listens on, for collecting CPU and memory profiles while debugging.</td>
  </tr>
</tbody>
</table>

## Support matrix

✅ **Supported** means the feature works on that platform; ❌ means it does not.

| Feature          | Linux | macOS | Windows |
| ---------------- | ----- | ----- | ------- |
| Port forwarding  | ✅    | ✅    | ✅      |
| Dotfiles         | ✅    | ✅    | ❌      |
| Prebuilt images  | ✔️    | ❌    | ✖️      |
