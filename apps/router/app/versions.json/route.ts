import { getManifestReader } from "../../lib/manifest";
import { createVersionsHandler } from "../../lib/versions-handler";

export const dynamic = "force-dynamic";

export const GET = createVersionsHandler(getManifestReader);
