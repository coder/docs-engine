"use client";

import { type TableHTMLAttributes, useEffect, useRef, useState } from "react";

// fumadocs-ui 16.15.14 `Table` (src/mdx.tsx), made keyboard-scrollable when it overflows.
export function ScrollTable(props: TableHTMLAttributes<HTMLTableElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    const wrapper = ref.current;
    if (!wrapper) return;
    const measure = () => setScrollable(wrapper.scrollWidth > wrapper.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    if (wrapper.firstElementChild) observer.observe(wrapper.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const region = scrollable
    ? { tabIndex: 0, role: "region", "aria-label": "Scrollable table" }
    : {};
  return (
    <div ref={ref} className="relative overflow-auto prose-no-margin my-6" {...region}>
      <table {...props} />
    </div>
  );
}
