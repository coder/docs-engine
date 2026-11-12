export const DEFAULT_PAGE = "/admin/users";
// An API operation page with a request body, whose code-sample tabs are checked with the pointer.
export const DEFAULT_API_PAGE = "/reference/api/users/create-new-user";
/** Callouts and tables set smaller text than the body, so their inline code is the tightest fit. */
export const INLINE_CODE_PAGES = ["/authoring/callouts", "/authoring/tables"];
export const BROWSERS = ["chromium", "firefox"];
export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};
export const SCHEMES = ["light", "dark"];
/** WCAG 1.4.11: a control's boundary needs 3:1 against what surrounds it. */
export const MIN_BORDER_CONTRAST = 3;

export function parseArgs(argv) {
  const options = {
    out: undefined,
    page: DEFAULT_PAGE,
    apiPage: DEFAULT_API_PAGE,
    browsers: BROWSERS,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${flag} needs a value`);
      return value;
    };
    if (flag === "--out") options.out = next();
    else if (flag === "--page") options.page = next();
    else if (flag === "--api-page") options.apiPage = next();
    else if (flag === "--browsers") {
      options.browsers = next().split(",").filter(Boolean);
      const unknown = options.browsers.filter((b) => !BROWSERS.includes(b));
      if (unknown.length > 0) throw new Error(`Unknown browser ${unknown.join(", ")}`);
    } else throw new Error(`Unknown flag ${flag}`);
  }
  return options;
}

/** Every browser, viewport and colour scheme to check, in a stable order. */
export function runsFor(browsers) {
  return browsers.flatMap((browser) =>
    Object.keys(VIEWPORTS).flatMap((viewport) =>
      SCHEMES.map((scheme) => ({ browser, viewport, scheme })),
    ),
  );
}

export const runName = ({ browser, viewport, scheme }) => `${browser} ${viewport} ${scheme}`;

/** Paints `top` (RGBA, alpha 0 to 1) over an opaque `bottom`. */
export function composite(top, bottom) {
  const a = top[3] ?? 1;
  return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a));
}

function luminance([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** The WCAG contrast ratio of two opaque sRGB colours. */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
