#!/usr/bin/env node
// Refuses a DOCS_SITE_URL whose path is not DOCS_BASE_PATH, before anything is built.
import { siteOriginFor } from "@coder/docs-manifest/path-safety";

const { DOCS_SITE_URL, DOCS_BASE_PATH } = process.env;
const origin = siteOriginFor(DOCS_SITE_URL, DOCS_BASE_PATH);
console.log(
  `DOCS_SITE_URL ${DOCS_SITE_URL} agrees with DOCS_BASE_PATH ${DOCS_BASE_PATH} (origin ${origin})`,
);
