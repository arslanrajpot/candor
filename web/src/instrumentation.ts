import type { Instrumentation } from "next";
import { errorReportLine } from "@/lib/error-report.mjs";

// Server errors (route handlers, server components, the proxy) as one JSON line
// each in the server log; see lib/error-report.mjs for what is left out.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  console.error(errorReportLine(err, request, context));
};
