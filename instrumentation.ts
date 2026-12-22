import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (error, _request, { routePath, routeType }) => {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  if (!process.env.COOLIFY_FQDN?.split(",").includes("dmark.is")) return;
  try {
    const { reportException } = await import("./lib/server-errors");
    await reportException(error, routeType, routePath);
  } catch {
    // Diagnostic failures must never replace a request error.
  }
};
