import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { handleApiRequest } from './src/server/apiRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function buildWebRequestFromExpress(req: Request): globalThis.Request {
  const protocol = req.protocol || 'http';
  const host = req.get('host') || 'localhost:3000';
  const targetUrl = `${protocol}://${host}${req.originalUrl}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  let body: BodyInit | undefined;
  if (hasBody && req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      body = req.body.byteLength > 0 ? new Uint8Array(req.body) : undefined;
    } else if (typeof req.body === 'string') {
      body = req.body.length > 0 ? req.body : undefined;
    } else if (req.body && typeof req.body === 'object') {
      body = JSON.stringify(req.body);
      if (!headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
    }
  }

  return new globalThis.Request(targetUrl, {
    method,
    headers,
    body,
  });
}

export function createApiApp() {
  const app = express();

  // Dùng raw parser riêng cho /api để mọi payload (kể cả JSON lỗi) đi qua cùng một
  // bộ định tuyến chuẩn hóa với Cloudflare Workers, KHÔNG bao giờ trả HTML lỗi Express.
  app.use('/api', express.raw({ type: '*/*', limit: '25mb' }));

  app.use('/api', async (req: Request, res: Response) => {
    try {
      const webRequest = buildWebRequestFromExpress(req);
      const apiResponse = await handleApiRequest(webRequest, {
        runtime: 'node_express',
        env: {
          ...process.env,
          APP_ENV: process.env.APP_ENV || process.env.NODE_ENV || 'development',
          APP_VERSION: process.env.APP_VERSION || '4.2.0',
        },
      });

      res.status(apiResponse.status);
      apiResponse.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });

      const responseBuffer = Buffer.from(await apiResponse.arrayBuffer());
      res.send(responseBuffer);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Lỗi máy chủ nội bộ khi xử lý yêu cầu API.';
      res.status(500).json({
        ok: false,
        error: {
          code: 'EXPRESS_ADAPTER_ERROR',
          message,
        },
        code: 'EXPRESS_ADAPTER_ERROR',
        message,
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Bắt lỗi kích thước payload vượt ngưỡng hoặc lỗi parser trong không gian /api dưới dạng JSON.
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? ((err as { status: number }).status)
        : 400;
    const message =
      err instanceof Error
        ? err.message
        : 'Yêu cầu gửi lên máy chủ API không hợp lệ.';
    res.status(status).json({
      ok: false,
      error: {
        code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_API_REQUEST',
        message,
      },
      code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_API_REQUEST',
      message,
      timestamp: new Date().toISOString(),
    });
  });

  return { app };
}

function parseCliServerArgs(argv: string[]): { port: number; host: string } {
  let port = Number(process.env.PORT || 3000);
  let host = process.env.HOST || '0.0.0.0';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
    } else if (arg === '--host' && argv[i + 1]) {
      host = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }

  return {
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 3000,
    host: host || '0.0.0.0',
  };
}

async function startServer() {
  const { app } = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';
  const { port, host } = parseCliServerArgs(process.argv.slice(2));

  if (!isProd) {
    // Khởi tạo Vite middleware song song trong nền để cổng 3000 mở tức thời (< 200ms),
    // tránh timeout khi khởi động nguội; các yêu cầu SPA sẽ tự chờ Vite sẵn sàng.
    const viteServerPromise = createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    viteServerPromise.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
    });

    app.use((req: Request, res: Response, next: NextFunction) => {
      viteServerPromise
        .then((vite) => {
          vite.middlewares(req, res, next);
        })
        .catch((err) => {
          next(err);
        });
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const server = app.listen(port, host, () => {
    console.log(`KNA Finance Hub running on http://${host}:${port}`);
  });

  server.on('error', (err) => {
    console.error('HTTP server startup error:', err);
    process.exit(1);
  });
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(entry) === path.resolve(__filename);
  }
}

if (isExecutedDirectly()) {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
