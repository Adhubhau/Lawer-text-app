import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Stages `pdfjs-dist/cmaps`, `pdfjs-dist/standard_fonts`, and `pdfjs-dist/LICENSE`
 * locally for Vite dev middleware and production `dist/` builds so PDF.js renders
 * Devanagari/Indic, CJK, and legacy non-embedded standard-font PDFs offline without CDN calls.
 *
 * Pattern adapted from SolidText (MIT License; see THIRD_PARTY_NOTICES.md).
 */
function localPdfJsResources(): Plugin {
  const rootDir = import.meta.dirname;
  const pdfjsDir = path.resolve(rootDir, 'node_modules/pdfjs-dist');
  const cmapsDir = path.join(pdfjsDir, 'cmaps');
  const standardFontsDir = path.join(pdfjsDir, 'standard_fonts');
  const licensePath = path.join(pdfjsDir, 'LICENSE');

  const serveDirectory = (
    prefix: string,
    sourceDir: string,
    urlPath: string,
    res: import('http').ServerResponse
  ): boolean => {
    if (!urlPath.startsWith(prefix)) return false;
    const rawRel = decodeURIComponent(urlPath.slice(prefix.length));
    if (!rawRel || rawRel.includes('..') || rawRel.includes('\0') || path.isAbsolute(rawRel)) {
      res.statusCode = 400;
      res.end('Invalid asset path');
      return true;
    }
    const target = path.resolve(sourceDir, rawRel);
    const normalizedRoot = path.resolve(sourceDir) + path.sep;
    if (!target.startsWith(normalizedRoot) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return false;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType =
      ext === '.ttf'
        ? 'font/ttf'
        : ext === '.bcmap' || ext === '.pfb'
        ? 'application/octet-stream'
        : 'text/plain; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(target).pipe(res);
    return true;
  };

  return {
    name: 'local-pdfjs-resources',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        if (cleanUrl === '/pdfjs-license.txt' && fs.existsSync(licensePath)) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          fs.createReadStream(licensePath).pipe(res);
          return;
        }
        if (serveDirectory('/cmaps/', cmapsDir, cleanUrl, res)) return;
        if (serveDirectory('/standard_fonts/', standardFontsDir, cleanUrl, res)) return;
        next();
      });
    },
    writeBundle() {
      const distDir = path.resolve(rootDir, 'dist');
      if (!fs.existsSync(distDir)) return;
      if (fs.existsSync(cmapsDir)) {
        fs.cpSync(cmapsDir, path.join(distDir, 'cmaps'), { recursive: true, force: true });
      }
      if (fs.existsSync(standardFontsDir)) {
        fs.cpSync(standardFontsDir, path.join(distDir, 'standard_fonts'), {
          recursive: true,
          force: true,
        });
      }
      if (fs.existsSync(licensePath)) {
        fs.copyFileSync(licensePath, path.join(distDir, 'pdfjs-license.txt'));
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      localPdfJsResources(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'fonts/*.ttf',
          'pdfjs-license.txt',
        ],
        manifest: {
          id: '/',
          name: 'Lawyer Text',
          short_name: 'LawyerText',
          description:
            'Split-screen legal research workspace with interactive PDF judgment reader, citation linking, and infinite research canvas.',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          theme_color: '#002046',
          background_color: '#FAF9FD',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          // Accommodate PDF.js worker (~1.33 MB) and local Unicode TTF font assets cleanly
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,mjs,ttf,woff2,bcmap,pfb}'],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//, /^\/auth\//],
          runtimeCaching: [
            // Strictly NEVER cache Google OAuth, Google Drive API, Firebase Auth/Firestore, Supabase Auth/API, or Razorpay payments
            {
              urlPattern:
                /^https:\/\/(accounts\.google\.com|oauth2\.googleapis\.com|www\.googleapis\.com|apis\.google\.com|securetoken\.googleapis\.com|identitytoolkit\.googleapis\.com|firestore\.googleapis\.com|firebaseinstallations\.googleapis\.com|api\.razorpay\.com|checkout\.razorpay\.com|[^/]+\.supabase\.co)\/.*/i,
              handler: 'NetworkOnly',
            },
            // Strictly NEVER cache auth endpoints, payment endpoints, webhooks, or signed URLs
            {
              urlPattern: ({ url }) =>
                /\/(auth|oauth|payment|payments|webhook|signed|storage\/v1\/object\/sign)/i.test(
                  url.pathname
                ) ||
                url.searchParams.has('token') ||
                url.searchParams.has('signature') ||
                url.searchParams.has('X-Goog-Signature'),
              handler: 'NetworkOnly',
            },
            // Strictly NEVER cache authorized requests or remote private PDFs in Workbox CacheStorage
            {
              urlPattern: ({ url, request }) =>
                request.headers.has('authorization') || /\.pdf(\?|$)/i.test(url.pathname),
              handler: 'NetworkOnly',
            },
            // Cache Google Fonts stylesheets and font binaries cleanly for offline typography
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
