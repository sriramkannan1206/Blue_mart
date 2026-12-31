// GitMyn V1 — static shell Worker.
// Serves the GitMyn web app from ./public. The V1 control-plane prototype runs
// client-side (localStorage-backed demo store); real Git transport lands in
// the self-hosted server phase (see docs/V1-ARCHITECTURE.md §5).
export default {
  async fetch(request: Request, env: { ASSETS: Fetcher }): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json({
        ok: true,
        service: "gitmyn",
        version: "v1-foundation",
        transport: "simulated (server phase pending)",
      });
    }
    return env.ASSETS.fetch(request);
  },
};
