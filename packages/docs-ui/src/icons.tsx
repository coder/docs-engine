/**
 * The docs' icon vocabulary: the glyphs that make a recurring statement about
 * a link or a control, named once here so the same statement always looks the
 * same.
 *
 * Each name is a thin wrapper around a Phosphor glyph from
 * `@phosphor-icons/react/ssr` — the context-free entry point, which renders
 * identically on the server and in a client component and needs no
 * `IconContext` provider — and is named for what the glyph means rather than
 * what it draws:
 *
 * - `ExternalLinkMark` marks a link that leaves the docs. Prose links in a
 *   page's body and the page's "Open in ..." dropdown both use it, so a reader
 *   never sees two different marks for the same statement on one page.
 * - `DropdownCaret` marks a control that opens a list, which today is that same
 *   dropdown's trigger.
 *
 * Those two statements are the whole scope. Other glyphs in the docs are
 * imported at their own call sites and are not governed from here: the version
 * switcher's two-direction `CaretUpDown`, for one, is from the same Phosphor
 * caret family as `DropdownCaret` but is not this module's to decide.
 *
 * The family boundary: prose marks and the controls we draw ourselves use
 * Phosphor, which is what this module hands out. Fumadocs' own chrome uses
 * Lucide and stays that way - including the Copy Markdown button, which is
 * fumadocs' component and sits directly beside the "Open in ..." dropdown
 * whose caret comes from here, so two icon families really do meet in that
 * one row. The mix is accepted for now: closing it means restyling fumadocs'
 * chrome, not adding a second vocabulary here.
 *
 * Every glyph in this vocabulary is decorative: the text beside it carries the
 * meaning, and repeating that meaning to a screen reader would only add noise.
 * So `aria-hidden` is set here, after the caller's props and outside the props
 * type, rather than being left to each call site to remember. Sizing,
 * placement, and color stay with the call site, which is the only place that
 * knows the row the glyph sits in.
 */
import type { IconProps } from "@phosphor-icons/react";
import { ArrowSquareOut, CaretDown } from "@phosphor-icons/react/ssr";
import type { ReactElement } from "react";

/** A Phosphor icon's own props, minus the one this module decides. */
export type IconMarkProps = Omit<IconProps, "aria-hidden">;

/** The mark on a link that leaves the docs. */
export function ExternalLinkMark(props: IconMarkProps): ReactElement {
  return <ArrowSquareOut {...props} aria-hidden />;
}

/** The caret on a control that opens a list. */
export function DropdownCaret(props: IconMarkProps): ReactElement {
  return <CaretDown {...props} aria-hidden />;
}
