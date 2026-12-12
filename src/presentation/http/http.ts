import { HttpStatus } from "./constants/http-status";
import { HttpLimits } from "./constants/http-limits";
import { HttpErrorCode } from "./constants/http-error-code";
import type { HttpRouteContext } from "./route-context";

import { authorize } from "./local-session";
import { json, httpErrorResponse } from "./http-response";
import { createSystemRoute } from "./routes/system";
import { createSettingsRoute } from "./routes/settings";
import { createRepositoriesRoute } from "./routes/repositories";
import { createTasksRoute } from "./routes/tasks";
import { createArtifactsRoute } from "./routes/artifacts";

export function createHttpHandler(context: HttpRouteContext) {
  const routes = [
    createSystemRoute(context),
    createSettingsRoute(context),
    createRepositoriesRoute(context),
    createTasksRoute(context),
    createArtifactsRoute(context),
  ];

  return async (request: Request): Promise<Response> => {
    if (!authorize(request, context.sessions))
      return json({ error: "origin_or_session_invalid" }, HttpStatus.FORBIDDEN);
    const url = new URL(request.url);
    const parts = url.pathname
      .slice("/api/".length)
      .split("/")
      .map(decodeURIComponent);

    const body = async () => {
      if (
        Number(request.headers.get("content-length")) >
        HttpLimits.MAX_REQUEST_BODY_SIZE
      )
        throw new Error(HttpErrorCode.BODY_TOO_LARGE);
      const text = await request.text();
      if (text.length > HttpLimits.MAX_REQUEST_BODY_SIZE)
        throw new Error(HttpErrorCode.BODY_TOO_LARGE);

      return JSON.parse(text);
    };

    try {
      for (const route of routes) {
        const response = await route(request, url, parts, body);
        if (response) return response;
      }

      return json({ error: "not_found" }, HttpStatus.NOT_FOUND);
    } catch (error) {
      return httpErrorResponse(error);
    }
  };
}
