// Switchboard's routes as one server function, for deployed prototypes that aren't Next.js apps.
// It is built into a single file (scripts/build.mts) and answers the same routes a Next.js host mounts:
// GET {base}/branches, GET and POST {base}/comments, POST {base}/branches/meta.
//
// The handler takes a web Request and returns a web Response, which is what current hosting platforms
// hand to a function. Settings come from the environment, never from a file in the prototype:
//   SWITCHBOARD_PROJECT      the project's name (names the saved labels and comments)
//   SWITCHBOARD_PROJECT_ID   the hosting provider's id for the project
//   SWITCHBOARD_TEAM_ID      the hosting provider's id for the team or account
import { createSwitchboardRoutes } from "../server/handlers.ts";

/** A host may wrap the function with its existing server-side session check. */
export function createHandler(authorize?: (request: Request) => boolean | Promise<boolean>) {
  const routes = createSwitchboardRoutes({
    authorize,
    project: process.env.SWITCHBOARD_PROJECT ?? "",
    projectId: process.env.SWITCHBOARD_PROJECT_ID ?? "",
    teamId: process.env.SWITCHBOARD_TEAM_ID ?? "",
  });

  return async (req: Request): Promise<Response> => {
    if (req.method === "GET") return routes.GET(req);
    if (req.method === "POST") return routes.POST(req);
    return Response.json({ ok: false, error: "Switchboard answers GET and POST only." }, { status: 405, headers: { Allow: "GET, POST" } });
  };
}

export const handle = createHandler();

// The shape platforms look for: a default export with a fetch method.
export default { fetch: handle };
