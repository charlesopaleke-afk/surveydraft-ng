export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "SurveyDraft NG", storage: { d1: Boolean(env.DB), r2: Boolean(env.FILES) }, timestamp: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "API endpoint not implemented yet. Cloud synchronization requires an authentication model." }, { status: 501, headers: { "Cache-Control": "no-store" } });
    }
    return env.ASSETS.fetch(request);
  }
};
