# Tables

A wide table that has to scroll, a table whose first header cell is empty, and a support matrix drawn with ✅ and ❌.

## Wide table

| Setting                 | Environment variable        | Flag                    | Default          | Type      | Required | Description                                                          |
| ----------------------- | --------------------------- | ----------------------- | ---------------- | --------- | -------- | -------------------------------------------------------------------- |
| Access URL              | `CODER_ACCESS_URL`          | `--access-url`          | none             | string    | yes      | The URL that users and workspaces use to reach the Coder deployment. |
| Wildcard access URL     | `CODER_WILDCARD_ACCESS_URL` | `--wildcard-access-url` | none             | string    | no       | The wildcard hostname that serves workspace applications.            |
| HTTP address            | `CODER_HTTP_ADDRESS`        | `--http-address`        | `127.0.0.1:3000` | host:port | no       | The address the HTTP server binds to.                                |
| Postgres connection URL | `CODER_PG_CONNECTION_URL`   | `--postgres-url`        | built-in         | string    | no       | The Postgres database Coder stores its state in.                     |

## Empty header cell

|            | OSS | Premium |
| ---------- | --- | ------- |
| Audit logs | no  | yes     |
| Templates  | yes | yes     |

## Support matrix

✅ **Supported** means the feature works on that platform; ❌ means it does not.

| Feature          | Linux | macOS | Windows |
| ---------------- | ----- | ----- | ------- |
| Port forwarding  | ✅    | ✅    | ✅      |
| Dotfiles         | ✅    | ✅    | ❌      |
| Prebuilt images  | ✔️    | ❌    | ✖️      |
