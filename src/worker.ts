// ============================================================================
// KNA FINANCE HUB V4.2 — CLOUDFLARE WORKER ENTRY POINT (kna-financial-map)
// - Phục vụ trực tiếp mọi tuyến /api/* thông qua lõi Web Fetch API Router dùng chung.
// - Tuyệt đối KHÔNG để SPA fallback trả index.html cho /api/*.
// - Mọi tài nguyên tĩnh frontend & SPA routes được phục vụ bởi binding env.ASSETS (dist/).
// ============================================================================

import { handleApiRequest, type WorkerRuntimeEnv } from './server/apiRouter.ts';

export interface CloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export async function handleCloudflareWorkerFetch(
  request: Request,
  env: WorkerRuntimeEnv,
  _ctx?: CloudflareExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return handleApiRequest(request, {
      env: {
        ...env,
        CLOUDFLARE_WORKER: 'true',
      },
      runtime: 'cloudflare_worker',
    });
  }

  if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
    return env.ASSETS.fetch(request);
  }

  return new Response(
    JSON.stringify({
      ok: false,
      error: {
        code: 'STATIC_ASSETS_BINDING_MISSING',
        message: 'Cloudflare Worker ASSETS binding chưa được cấu hình.',
      },
      timestamp: new Date().toISOString(),
    }),
    {
      status: 500,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

export default {
  fetch: handleCloudflareWorkerFetch,
};
