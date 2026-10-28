import { SchemaFilter } from "./schema-filter.js";

/** One row of the schemas page: a schema and the operation page that shows it, if any does. */
export interface SchemaRow {
  name: string;
  operation?: { title: string; route: string };
}

const OTHER = "Other";

function groupsOf(rows: SchemaRow[]): { name: string; rows: SchemaRow[] }[] {
  const byPackage = new Map<string, SchemaRow[]>();
  for (const row of rows) {
    const dot = row.name.indexOf(".");
    const name = dot > 0 ? row.name.slice(0, dot) : OTHER;
    let group = byPackage.get(name);
    if (!group) byPackage.set(name, (group = []));
    group.push(row);
  }
  const names = [...byPackage.keys()]
    .filter((name) => name !== OTHER)
    .sort((a, b) => a.localeCompare(b));
  if (byPackage.has(OTHER)) names.push(OTHER);
  return names.map((name) => ({ name, rows: byPackage.get(name) ?? [] }));
}

/**
 * The schemas page's table, one collapsed `<details>` per package prefix, with
 * a filter above it. Every row is in the server HTML, so the page works the
 * same without JavaScript.
 */
export function SchemaTables({
  rows,
  hrefFor,
}: {
  rows: SchemaRow[];
  hrefFor: (route: string) => string | undefined;
}) {
  return (
    <div data-schemas className="coder-schemas">
      <SchemaFilter total={rows.length} />
      {groupsOf(rows).map((group) => (
        <details key={group.name} data-schema-group className="coder-schema-group">
          <summary>{`${group.name} (${group.rows.length})`}</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Schema</th>
                <th scope="col">Shown on</th>
              </tr>
            </thead>
            <tbody>
              {group.rows.map((row) => {
                const href = row.operation && hrefFor(row.operation.route);
                return (
                  <tr key={row.name} data-schema-name={row.name.toLowerCase()}>
                    <td>
                      <code>{row.name}</code>
                    </td>
                    <td>
                      {row.operation && href ? (
                        <a href={href}>{row.operation.title}</a>
                      ) : (
                        "Not used by a documented endpoint"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      ))}
    </div>
  );
}
