import { defineConfig } from 'vite';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';

export default defineConfig({
  worker: { format: 'es' }, build: { target: 'es2022' },
  plugins: [{
    name: 'local-onnx-runtime',
    configureServer(server) {
      // ONNX loads its own module dynamically. Serve it verbatim, including
      // when Vite adds ?import, instead of transforming a public-directory file.
      server.middlewares.use((req, res, next) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if (!/^\/wasm\/ort-wasm-simd-threaded(?:\.jsep)?\.mjs$/.test(path)) return next();
        res.setHeader('Content-Type', 'text/javascript');
        createReadStream(resolve(import.meta.dirname, `public${path}`)).on('error', () => {
          res.statusCode = 404; res.end('Run npm run setup');
        }).pipe(res);
      });
    },
  }],
});
