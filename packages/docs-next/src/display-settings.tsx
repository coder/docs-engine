"use client";

import { Popover, PopoverContent, PopoverTrigger } from "fumadocs-ui/components/ui/popover";
import type { ThemeSwitchProps } from "fumadocs-ui/layouts/shared/slots/theme-switch";
import { useTheme } from "fumadocs-ui/provider/base";
import { type LucideIcon, Monitor, Moon, SlidersHorizontal, Sun } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useState } from "react";
import {
  type ColorVisionPreference,
  type DisplayPreference,
  type DisplayPreferenceChoice,
  THEME_PREFERENCE,
  readDisplayPreference,
  writeDisplayPreference,
} from "./display-preferences.js";

type ThemeChoice = (typeof THEME_PREFERENCE.values)[number];

interface Option<V extends string> {
  value: V;
  label: string;
  icon?: LucideIcon;
}

const THEME_OPTIONS: Option<ThemeChoice>[] = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

const CONTRAST_OPTIONS: Option<DisplayPreferenceChoice<"contrast">>[] = [
  { value: "system", label: "System" },
  { value: "standard", label: "Standard" },
  { value: "more", label: "More" },
];

const COLOR_VISION_OPTIONS: Option<ColorVisionPreference>[] = [
  { value: "standard", label: "Standard" },
  { value: "protan-deuter", label: "Protanopia and deuteranopia" },
  { value: "tritan", label: "Tritanopia" },
];

const COLOR_VISION_HINTS: Record<ColorVisionPreference, string> = {
  standard: "The default colors.",
  "protan-deuter": "For people who find reds and greens hard to tell apart.",
  tritan: "For people who find blues and greens, or yellows and purples, hard to tell apart.",
};

const MOTION_OPTIONS: Option<DisplayPreferenceChoice<"motion">>[] = [
  { value: "system", label: "System" },
  { value: "full", label: "Full" },
  { value: "reduced", label: "Reduced" },
];

const TRIGGER_CLASS =
  "inline-flex items-center justify-center rounded-md p-1.5 text-fd-muted-foreground transition-colors duration-100 hover:bg-fd-accent hover:text-fd-accent-foreground [&_svg]:size-4.5 relative pointer-coarse:after:absolute pointer-coarse:after:-inset-[7px] pointer-coarse:after:content-[''] data-[state=open]:bg-fd-accent data-[state=open]:text-fd-accent-foreground";

/** One row of the panel: a native radio group drawn as a segmented control. */
function SegmentedGroup<V extends string>({
  legend,
  options,
  value,
  onChange,
  hint,
  stacked,
  hintLines,
}: {
  legend: string;
  options: Option<V>[];
  value: V;
  onChange: (value: V) => void;
  hint?: ReactNode;
  stacked?: boolean;
  hintLines?: number;
}): ReactElement {
  const name = useId();
  const hintId = useId();
  return (
    <fieldset className="docs-segmented-group" aria-describedby={hint ? hintId : undefined}>
      <legend>{legend}</legend>
      <div className="docs-segmented" data-layout={stacked ? "stacked" : undefined}>
        {options.map((option) => (
          <label key={option.value} className="docs-segment">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.icon ? <option.icon aria-hidden className="size-3.5 shrink-0" /> : null}
            {option.label}
          </label>
        ))}
      </div>
      {hint ? (
        <p id={hintId} className="docs-segmented-hint" data-lines={hintLines}>
          {hint}
        </p>
      ) : null}
    </fieldset>
  );
}

function usePreference<K extends DisplayPreference>(key: K) {
  const [choice, setChoice] = useState(() => readDisplayPreference(key));
  const update = (next: DisplayPreferenceChoice<K>) => {
    writeDisplayPreference(key, next);
    setChoice(next);
  };
  return [choice, update] as const;
}

/** The panel's rows; mounted only while the popover is open, so it reads the page on the client. */
function DisplaySettingsPanel(): ReactElement {
  const { theme, systemTheme, setTheme } = useTheme();
  const [contrast, setContrast] = usePreference("contrast");
  const [colorVision, setColorVision] = usePreference("colorVision");
  const [motion, setMotion] = usePreference("motion");
  const themeChoice = THEME_OPTIONS.find((o) => o.value === theme)?.value ?? "system";
  return (
    <>
      <SegmentedGroup
        legend="Theme"
        options={THEME_OPTIONS}
        value={themeChoice}
        onChange={setTheme}
        hint={
          themeChoice === "system" && systemTheme
            ? `Following your system: ${systemTheme}`
            : undefined
        }
      />
      <SegmentedGroup
        legend="Contrast"
        options={CONTRAST_OPTIONS}
        value={contrast}
        onChange={setContrast}
      />
      <SegmentedGroup
        legend="Color vision"
        options={COLOR_VISION_OPTIONS}
        value={colorVision === "system" ? "standard" : colorVision}
        onChange={(next) => setColorVision(next === "standard" ? "system" : next)}
        hint={COLOR_VISION_HINTS[colorVision === "system" ? "standard" : colorVision]}
        hintLines={3}
        stacked
      />
      <SegmentedGroup
        legend="Motion"
        options={MOTION_OPTIONS}
        value={motion}
        onChange={setMotion}
      />
    </>
  );
}

/**
 * The layout's `slots.themeSwitch`: one button in the sidebar footer and the mobile drawer that
 * opens the theme, contrast, color vision, and motion settings.
 */
export function DisplaySettings({ className }: ThemeSwitchProps): ReactElement {
  const titleId = useId();
  return (
    <div data-theme-toggle="" className={`inline-flex items-center ${className ?? ""}`.trim()}>
      <Popover>
        <PopoverTrigger className={TRIGGER_CLASS} aria-label="Display settings">
          <SlidersHorizontal aria-hidden />
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="end"
          aria-labelledby={titleId}
          className="flex w-64 flex-col gap-3 p-3"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement)
              .querySelector<HTMLInputElement>("input:checked")
              ?.focus();
          }}
        >
          <h2 id={titleId} className="text-sm font-semibold">
            Display settings
          </h2>
          <DisplaySettingsPanel />
        </PopoverContent>
      </Popover>
    </div>
  );
}
