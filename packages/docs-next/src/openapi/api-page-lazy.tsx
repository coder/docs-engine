"use client";

import dynamic from "next/dynamic";

// Its own chunk, so only the pages that render an operation load fumadocs-openapi.
export const ApiPage = dynamic(() => import("./api-page.js").then((module) => module.ApiPage));
