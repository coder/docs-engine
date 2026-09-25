/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-recommended"],
  rules: {
    // It orders selectors by their last compound alone, so `#nd-sidebar div:has(...)`
    // and `#nd-page div:has(...)` compare as rivals although they match different
    // elements. Every hit in brand.css is that case, and reordering would break up
    // the commented groups for no change in what applies.
    "no-descending-specificity": null,
  },
};
