"use client";

import {
  type CodeBlockProps,
  CodeBlock as FumadocsCodeBlock,
} from "fumadocs-ui/components/codeblock";
import { Check, Clipboard } from "lucide-react";
import { type ReactElement, type ReactNode, useRef } from "react";
import { refusalToFalse, useCopyFeedback } from "./clipboard.js";

// Fumadocs' copy button classes after its cn() merge, which drops the base p-2.
const COPY_BUTTON_CLASS =
  "inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors duration-100 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring p-1 [&_svg]:size-4 hover:text-fd-accent-foreground data-checked:text-fd-accent-foreground";

interface ActionsProps {
  className?: string;
  children?: ReactNode;
}

/**
 * Copies the code of the block that `button` sits in. Resolves `false` when
 * there is no code or the browser refuses the write.
 */
export async function copyCodeBlock(button: Element | null): Promise<boolean> {
  const pre = button?.closest("figure")?.querySelector(":scope > [role='region'] pre");
  const clone = pre?.cloneNode(true);
  if (!(clone instanceof Element)) return false;
  clone.querySelectorAll(".nd-copy-ignore").forEach((node) => node.replaceWith("\n"));
  return refusalToFalse(navigator.clipboard.writeText(clone.textContent ?? ""));
}

// Fork of fumadocs-ui 16.19.0 CopyButton (components/codeblock.tsx) that shows no check when the copy fails.
function CopyButton(): ReactElement {
  const ref = useRef<HTMLButtonElement>(null);
  const [checked, onClick] = useCopyFeedback(() => copyCodeBlock(ref.current));
  return (
    <button
      ref={ref}
      type="button"
      data-checked={checked || undefined}
      className={COPY_BUTTON_CLASS}
      aria-live="polite"
      onClick={onClick}
    >
      {checked ? <Check /> : <Clipboard />}
      <span className="sr-only">{checked ? "Copied Text" : "Copy Text"}</span>
    </button>
  );
}

function DefaultActions({ className, children }: ActionsProps): ReactElement {
  return <div className={className ? `empty:hidden ${className}` : "empty:hidden"}>{children}</div>;
}

/** `CodeBlock` props with fumadocs' copy button swapped for one that treats a refused write as a failed copy. */
export function withSafeCopy({
  allowCopy = true,
  Actions = DefaultActions,
  ...props
}: CodeBlockProps): CodeBlockProps {
  if (allowCopy === false || allowCopy === "false") return { ...props, allowCopy: false, Actions };
  return {
    ...props,
    allowCopy: false,
    Actions: ({ className }: ActionsProps) => Actions({ className, children: <CopyButton /> }),
  };
}

/** Fumadocs' `CodeBlock` with the copy button from `withSafeCopy`. */
export function CodeBlock(props: CodeBlockProps): ReactElement {
  return <FumadocsCodeBlock {...withSafeCopy(props)} />;
}
