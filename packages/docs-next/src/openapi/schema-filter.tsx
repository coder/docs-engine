"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * Narrows the server-rendered schema tables around it by name. The tables
 * stay complete without JavaScript; this only hides rows, and opens the
 * groups that match while a filter is set.
 */
export function SchemaFilter({ total }: { total: number }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState(total);
  const openBeforeFilter = useRef<Map<HTMLDetailsElement, boolean> | undefined>(undefined);

  useEffect(() => {
    const container = ref.current?.closest("[data-schemas]");
    if (!container) return;
    const needle = query.trim().toLowerCase();
    const groups = [
      ...container.querySelectorAll<HTMLDetailsElement>("details[data-schema-group]"),
    ];
    if (needle && !openBeforeFilter.current) {
      openBeforeFilter.current = new Map(groups.map((group) => [group, group.open]));
    }
    let count = 0;
    for (const group of groups) {
      let groupMatches = 0;
      for (const row of group.querySelectorAll<HTMLTableRowElement>("tr[data-schema-name]")) {
        const match = row.dataset.schemaName?.includes(needle) ?? false;
        row.hidden = !match;
        if (match) groupMatches++;
      }
      count += groupMatches;
      if (needle) {
        group.hidden = groupMatches === 0;
        group.open = groupMatches > 0;
      } else {
        group.hidden = false;
        group.open = openBeforeFilter.current?.get(group) ?? group.open;
      }
    }
    if (!needle) openBeforeFilter.current = undefined;
    setMatches(count);
  }, [query]);

  return (
    <div ref={ref} className="coder-schema-filter not-prose">
      <label htmlFor={id}>Filter schemas by name</label>
      <input
        id={id}
        type="search"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <p aria-live="polite">{`${matches} of ${total} schemas`}</p>
      <p data-schema-empty hidden={matches !== 0}>
        {`No schema name contains “${query.trim()}”.`}
      </p>
    </div>
  );
}
