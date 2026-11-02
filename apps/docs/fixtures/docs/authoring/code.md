# Code blocks

Fenced code in the languages the docs use most, each with comments, so the highlighter's comment and keyword colours are on the page.

## Shell

```sh
# Log in, then list workspaces.
coder login https://coder.example.com
coder list --output json # machine-readable
```

## YAML

```yaml
# values.yaml for the Helm chart
coder:
  env:
    - name: CODER_ACCESS_URL
      value: "https://coder.example.com" # the public URL
  replicaCount: 2
```

## Terraform

```hcl
# A Docker workspace template.
resource "docker_container" "workspace" {
  count = data.coder_workspace.me.start_count
  image = "codercom/enterprise-base:ubuntu"
  name  = "coder-${data.coder_workspace.me.name}"
}
```

## Go

```go
// Package main starts a tiny server.
package main

import "net/http"

func main() {
	/* Serve the health endpoint. */
	http.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	_ = http.ListenAndServe(":8080", nil)
}
```

## TypeScript

```ts
// Fetch the build info.
const res = await fetch("/api/v2/buildinfo");
const { version }: { version: string } = await res.json();
console.log(`Coder ${version}`, 42, true, null);
```

## JSON

```json
{
  "name": "coder",
  "version": "2.0.0",
  "enabled": true,
  "replicas": 3
}
```

## Plain text

```text
No highlighting here.
```

Inline code such as `coder server --help` sits in running text.

## Diff

```diff
- replicaCount: 1
+ replicaCount: 2
  image: codercom/coder
```
