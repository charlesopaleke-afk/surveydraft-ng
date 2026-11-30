const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      try {
        const result = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('projects', 'project_files', 'sync_events') ORDER BY name"
        ).all();
        const tables = result.results.map(row => row.name);
        const databaseReady = tables.length === 3;
        return Response.json({
          ok: databaseReady && Boolean(env.FILES),
          service: "SurveyDraft NG",
          database: databaseReady ? "connected" : "incomplete",
          tables,
          fileStorage: env.FILES ? "Cloudflare Workers KV connected" : "not-configured",
          fileStorageLimits: "Free plan: 1 GB namespace/account storage; 25 MiB maximum per value",
          projectSync: "disabled-until-authentication-is-configured",
          timestamp: new Date().toISOString()
        }, { headers: SECURITY_HEADERS });
      } catch {
        return Response.json({
          ok: false,
          service: "SurveyDraft NG",
          database: "unavailable",
          fileStorage: env.FILES ? "Cloudflare Workers KV connected" : "not-configured",
          timestamp: new Date().toISOString()
        }, { status: 503, headers: SECURITY_HEADERS });
      }
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json({
        error: "This API is not enabled until authentication and project ownership controls are deployed."
      }, { status: 501, headers: SECURITY_HEADERS });
    }

    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!headers.has(name)) headers.set(name, value);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }
};
