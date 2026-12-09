import { getFeedbackHandler } from "../../../lib/feedback";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return getFeedbackHandler()(request);
}
