/** One entry on a track: the vertical span its segment covers, its nesting depth, and its run. */
export interface TrackItem {
  top: number;
  height: number;
  depth: number;
  /** Entries in different sections are not joined: the track starts afresh at the first entry of each. */
  section?: number;
}

/** A measured entry's segment on the track. */
export interface TrackSpan {
  top: number;
  bottom: number;
  x: number;
}

/** The track through a list's entries, in the list's own coordinates. */
export interface Track {
  width: number;
  height: number;
  path: string;
  spans: TrackSpan[];
}

/**
 * The line beside every entry of a nested list: a vertical segment at each
 * entry's depth, joined to the next by a curve that steps in or out wherever
 * the depth changes. `lineX` places a depth's segment horizontally.
 */
// Path construction from fumadocs-ui 16.15.14 dist/components/toc/default.js (TOCItems).
export function bendingTrack(items: TrackItem[], lineX: (depth: number) => number): Track {
  let width = 0;
  let height = 0;
  let path = "";
  const spans: TrackSpan[] = [];
  let previous: (TrackSpan & { section?: number }) | undefined;
  for (const item of items) {
    const x = lineX(item.depth) + 0.5;
    const top = item.top;
    const bottom = item.top + item.height;
    width = Math.max(x + 8, width);
    height = Math.max(height, bottom);
    if (previous && previous.section === item.section) {
      path += ` C ${previous.x} ${top - 4} ${x} ${previous.bottom + 4} ${x} ${top} L${x} ${bottom}`;
    } else {
      path += ` M${x} ${top} L${x} ${bottom}`;
    }
    const span = { top, bottom, x };
    spans.push(span);
    previous = { ...span, section: item.section };
  }
  return { width, height, path, spans };
}
