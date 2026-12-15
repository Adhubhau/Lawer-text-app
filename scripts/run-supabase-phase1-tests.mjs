import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT_DIR = process.cwd();
const TARGET_SUPABASE_PROJECT_URL = 'https://smcgeoqjpiexscpwyxmc.supabase.co';
const DUMMY_PUBLISHABLE_KEY = 'sb_publishable_test_placeholder_000000000000';
const DUMMY_FORBIDDEN_SECRET_KEY = 'sb_secret_test_forbidden_000000000000';

// Synthetic legacy JWT payload containing {"role":"service_role"} (no real signature/secret)
const DUMMY_SERVICE_ROLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
  Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString('base64url') +
  '.invalid_sig';

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err);
  }
}

function walkFiles(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, results);
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function main() {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    logLevel: 'error',
  });

  try {
    const clientMod = await vite.ssrLoadModule('/src/lib/supabaseClient.ts');
    const connMod = await vite.ssrLoadModule('/src/lib/supabaseConnection.ts');
    const flagMod = await vite.ssrLoadModule('/src/lib/supabaseFeatureFlag.ts');

    const {
      validateSupabaseConfig,
      getSupabaseClient,
      requireSupabaseClient,
      getSupabaseConfigSummary,
      getSupabaseClientCreationCountForTests,
      resetSupabaseClientForTests,
    } = clientMod;
    const { getSupabaseInitializationStatus, verifySupabaseConnection } = connMod;
    const {
      SUPABASE_INTEGRATION_ENABLED,
      isSupabaseIntegrationEnabled,
      isSupabaseConnectionVerified,
      resetSupabaseFeatureFlagStateForTests,
    } = flagMod;

    // 1. Missing URL
    await runTest('1. Missing VITE_SUPABASE_URL reports configuration_missing and does not initialize client', async () => {
      resetSupabaseClientForTests();
      resetSupabaseFeatureFlagStateForTests();
      const env = {
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_PUBLISHABLE_KEY: DUMMY_PUBLISHABLE_KEY,
      };
      const cfg = validateSupabaseConfig(env);
      assert.equal(cfg.isValid, false);
      assert.equal(cfg.errorCode, 'missing_url');
      assert.deepEqual(cfg.missingVars, ['VITE_SUPABASE_URL']);
      assert.equal(getSupabaseClient(env), null);
      assert.throws(() => requireSupabaseClient(env), /VITE_SUPABASE_URL/);

      const status = await verifySupabaseConnection({ envInput: env });
      assert.equal(status.state, 'configuration_missing');
      assert.equal(status.clientInitialized, false);
      assert.equal(status.serverVerified, false);
      assert.equal(getSupabaseClientCreationCountForTests(), 0);
    });

    // 2. Missing publishable key
    await runTest('2. Missing VITE_SUPABASE_PUBLISHABLE_KEY reports configuration_missing and does not initialize client', async () => {
      resetSupabaseClientForTests();
      resetSupabaseFeatureFlagStateForTests();
      const env = {
        VITE_SUPABASE_URL: TARGET_SUPABASE_PROJECT_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: '',
      };
      const cfg = validateSupabaseConfig(env);
      assert.equal(cfg.isValid, false);
      assert.equal(cfg.errorCode, 'missing_publishable_key');
      assert.deepEqual(cfg.missingVars, ['VITE_SUPABASE_PUBLISHABLE_KEY']);
      assert.equal(getSupabaseClient(env), null);
      assert.throws(() => requireSupabaseClient(env), /VITE_SUPABASE_PUBLISHABLE_KEY/);

      const status = await verifySupabaseConnection({ envInput: env });
      assert.equal(status.state, 'configuration_missing');
      assert.equal(status.clientInitialized, false);
      assert.equal(status.serverVerified, false);
    });

    // 3. Valid client initialization + strict singleton + does NOT claim server verified
    await runTest('3. Valid configuration initializes exactly one singleton client without claiming server connectivity', async () => {
      resetSupabaseClientForTests();
      resetSupabaseFeatureFlagStateForTests();
      const env = {
        VITE_SUPABASE_URL: TARGET_SUPABASE_PROJECT_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: DUMMY_PUBLISHABLE_KEY,
      };
      const c1 = getSupabaseClient(env);
      const c2 = getSupabaseClient(env);
      const c3 = requireSupabaseClient(env);

      assert.ok(c1, 'Expected initialized Supabase client');
      assert.strictEqual(c1, c2, 'Must return identical singleton instance');
      assert.strictEqual(c1, c3, 'requireSupabaseClient must return identical singleton instance');
      assert.equal(getSupabaseClientCreationCountForTests(), 1, 'Must never initialize multiple Supabase clients');

      const summary = getSupabaseConfigSummary(env);
      assert.equal(summary.isConfigured, true);
      assert.equal(summary.clientInitialized, true);
      assert.equal(summary.projectHost, 'smcgeoqjpiexscpwyxmc.supabase.co');
      assert.ok(!JSON.stringify(summary).includes(DUMMY_PUBLISHABLE_KEY), 'Summary must never echo key material');

      const initStatus = getSupabaseInitializationStatus(env);
      assert.equal(initStatus.state, 'client_initialized');
      assert.equal(initStatus.label, 'Client Initialized');
      assert.equal(initStatus.clientInitialized, true);
      assert.equal(initStatus.serverVerified, false, 'createClient alone must NEVER claim server connectivity');
    });

    // 4. Invalid URL cases
    await runTest('4. Invalid URLs (malformed, non-HTTPS, credentials, path/query) are rejected cleanly', async () => {
      const badUrls = [
        'not-a-url',
        'http://smcgeoqjpiexscpwyxmc.supabase.co',
        'https://user:pass@smcgeoqjpiexscpwyxmc.supabase.co',
        'https://smcgeoqjpiexscpwyxmc.supabase.co/rest/v1',
        'https://smcgeoqjpiexscpwyxmc.supabase.co?apikey=foo',
      ];
      for (const badUrl of badUrls) {
        resetSupabaseClientForTests();
        const env = {
          VITE_SUPABASE_URL: badUrl,
          VITE_SUPABASE_PUBLISHABLE_KEY: DUMMY_PUBLISHABLE_KEY,
        };
        const cfg = validateSupabaseConfig(env);
        assert.equal(cfg.isValid, false, `Expected invalid URL rejection for: ${badUrl}`);
        assert.equal(cfg.errorCode, 'invalid_url');
        assert.equal(getSupabaseClient(env), null);

        const diag = await verifySupabaseConnection({ envInput: env });
        assert.equal(diag.state, 'connection_failed');
        assert.equal(diag.clientInitialized, false);
        assert.equal(diag.serverVerified, false);
        assert.equal(diag.errorCode, 'invalid_url');
      }
    });

    // 5. Forbidden secret / service_role key guard
    await runTest('5. Secret keys (sb_secret_* and service_role JWT) are rejected and never echoed', async () => {
      for (const forbidden of [DUMMY_FORBIDDEN_SECRET_KEY, DUMMY_SERVICE_ROLE_JWT]) {
        resetSupabaseClientForTests();
        const env = {
          VITE_SUPABASE_URL: TARGET_SUPABASE_PROJECT_URL,
          VITE_SUPABASE_PUBLISHABLE_KEY: forbidden,
        };
        const cfg = validateSupabaseConfig(env);
        assert.equal(cfg.isValid, false);
        assert.equal(cfg.errorCode, 'forbidden_secret_key');
        assert.equal(getSupabaseClient(env), null);
        assert.ok(!String(cfg.configError).includes(forbidden), 'Error message must never echo secret key');
      }
    });

    // 6. Server unreachable / timeout / auth rejected
    await runTest('6. Server unreachable, timeout, and rejected publishable key report connection_failed', async () => {
      resetSupabaseClientForTests();
      resetSupabaseFeatureFlagStateForTests();
      const env = {
        VITE_SUPABASE_URL: TARGET_SUPABASE_PROJECT_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: DUMMY_PUBLISHABLE_KEY,
      };

      const networkErrResult = await verifySupabaseConnection({
        envInput: env,
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        },
      });
      assert.equal(networkErrResult.state, 'connection_failed');
      assert.equal(networkErrResult.clientInitialized, true);
      assert.equal(networkErrResult.serverVerified, false);
      assert.equal(networkErrResult.errorCode, 'network_error');
      assert.equal(isSupabaseConnectionVerified(), false);

      const authErrResult = await verifySupabaseConnection({
        envInput: env,
        fetchImpl: async () => new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 }),
      });
      assert.equal(authErrResult.state, 'connection_failed');
      assert.equal(authErrResult.httpStatus, 401);
      assert.equal(authErrResult.errorCode, 'auth_rejected');
      assert.equal(isSupabaseConnectionVerified(), false);

      const timeoutResult = await verifySupabaseConnection({
        envInput: env,
        timeoutMs: 25,
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const abortErr = new Error('Aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          }),
      });
      assert.equal(timeoutResult.state, 'connection_failed');
      assert.equal(timeoutResult.errorCode, 'timeout');
    });

    // 7. Read-only Auth endpoint check verifies server connectivity without DB writes
    await runTest('7. Read-only GET /auth/v1/settings check returns server_connection_verified with publishable key only', async () => {
      resetSupabaseClientForTests();
      resetSupabaseFeatureFlagStateForTests();
      const env = {
        VITE_SUPABASE_URL: TARGET_SUPABASE_PROJECT_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: DUMMY_PUBLISHABLE_KEY,
      };

      let capturedUrl = '';
      let capturedMethod = '';
      let capturedApiKey = '';

      const okResult = await verifySupabaseConnection({
        envInput: env,
        fetchImpl: async (input, init) => {
          capturedUrl = String(input);
          capturedMethod = String(init?.method ?? 'GET');
          const headers = init?.headers ?? {};
          capturedApiKey = headers.apikey ?? '';
          return new Response(
            JSON.stringify({
              external: { email: true },
              disable_signup: false,
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        },
      });

      assert.equal(capturedUrl, `${TARGET_SUPABASE_PROJECT_URL}/auth/v1/settings`);
      assert.equal(capturedMethod, 'GET', 'Connection probe must be strictly read-only GET');
      assert.equal(capturedApiKey, DUMMY_PUBLISHABLE_KEY);
      assert.equal(okResult.state, 'server_connection_verified');
      assert.equal(okResult.label, 'Server Connection Verified');
      assert.equal(okResult.clientInitialized, true);
      assert.equal(okResult.serverVerified, true);
      assert.equal(okResult.httpStatus, 200);
      assert.equal(isSupabaseConnectionVerified(), true);
    });

    // 8. Feature flag SUPABASE_INTEGRATION_ENABLED disabled by default
    await runTest('8. SUPABASE_INTEGRATION_ENABLED is disabled by default and requires verified connection', async () => {
      resetSupabaseFeatureFlagStateForTests();
      assert.equal(SUPABASE_INTEGRATION_ENABLED, false);
      assert.equal(isSupabaseIntegrationEnabled(), false);
      assert.equal(
        isSupabaseIntegrationEnabled({ flagOverride: true, connectionVerifiedOverride: false }),
        false,
        'Must stay disabled until connection check succeeds'
      );
      assert.equal(
        isSupabaseIntegrationEnabled({ flagOverride: true, connectionVerifiedOverride: true }),
        true
      );
    });

    // 9. Security audit: zero secret keys or hardcoded credentials in src/ or dist/
    await runTest('9. No VITE_SUPABASE_SECRET_KEY, service_role keys, or hardcoded Supabase credentials in src/ or dist/', async () => {
      const forbiddenLiterals = [
        'VITE_SUPABASE_SECRET_KEY',
        'SUPABASE_SERVICE_ROLE_KEY',
        'smcgeoqjpiexscpwyxmc.supabase.co',
      ];
      const srcFiles = walkFiles(path.join(ROOT_DIR, 'src'));
      assert.ok(srcFiles.length > 0, 'Expected src/ files');

      for (const file of srcFiles) {
        const content = fs.readFileSync(file, 'utf8');
        for (const lit of forbiddenLiterals) {
          assert.ok(
            !content.includes(lit),
            `Forbidden literal "${lit}" found in source file ${path.relative(ROOT_DIR, file)}`
          );
        }
        assert.ok(
          !/sb_secret_[a-zA-Z0-9_-]{8,}/.test(content),
          `Hardcoded Supabase secret key pattern found in ${path.relative(ROOT_DIR, file)}`
        );
        assert.ok(
          !/sb_publishable_[a-zA-Z0-9_-]{8,}/.test(content),
          `Hardcoded Supabase publishable key pattern found in ${path.relative(ROOT_DIR, file)}`
        );
      }

      const distDir = path.join(ROOT_DIR, 'dist');
      if (fs.existsSync(distDir)) {
        const distFiles = walkFiles(distDir).filter((f) => /\.(js|mjs|html|css)$/.test(f));
        assert.ok(distFiles.length > 0, 'Expected built dist/ assets');
        for (const file of distFiles) {
          const content = fs.readFileSync(file, 'utf8');
          assert.ok(
            !content.includes('VITE_SUPABASE_SECRET_KEY'),
            `Forbidden VITE_SUPABASE_SECRET_KEY found in bundle ${path.relative(ROOT_DIR, file)}`
          );
          assert.ok(
            !/sb_secret_[a-zA-Z0-9_-]{8,}/.test(content),
            `Forbidden sb_secret_ token found in bundle ${path.relative(ROOT_DIR, file)}`
          );
        }
      }
    });

    // 10. Regression verification: Firebase Auth/Firestore, Google Drive, Dexie v4, PDF.js, PWA intact
    await runTest('10. Existing Firebase Auth/Firestore, Google Drive, Dexie v4, PDF.js, and PWA config remain intact', async () => {
      const firebaseAppSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/services/firebase/firebaseApp.ts'),
        'utf8'
      );
      assert.ok(firebaseAppSrc.includes('initializeApp'), 'Firebase app initialization preserved');
      assert.ok(firebaseAppSrc.includes('getAuth'), 'Firebase Auth preserved');
      assert.ok(firebaseAppSrc.includes('getFirestore'), 'Cloud Firestore preserved');

      const driveClientSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/services/drive/googleDriveClient.ts'),
        'utf8'
      );
      const driveAuthSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/services/drive/googleDriveAuth.ts'),
        'utf8'
      );
      assert.ok(driveClientSrc.includes('googleapis.com'), 'Google Drive REST API client preserved');
      assert.ok(driveAuthSrc.includes('accounts.google.com') || driveAuthSrc.includes('oauth2'), 'Google Drive OAuth preserved');

      const dexieSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/services/db/lawyerTextDb.ts'),
        'utf8'
      );
      assert.ok(dexieSrc.includes('Dexie'), 'Dexie v4 local database preserved');

      const pdfRuntimeSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/services/pdf/pdfjsRuntime.ts'),
        'utf8'
      );
      assert.ok(pdfRuntimeSrc.includes('cMapUrl'), 'PDF.js offline CMaps preserved');
      assert.ok(pdfRuntimeSrc.includes('standardFontDataUrl'), 'PDF.js offline standard fonts preserved');

      const viteConfigSrc = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');
      assert.ok(viteConfigSrc.includes('VitePWA'), 'PWA plugin preserved');
      assert.ok(viteConfigSrc.includes('supabase\\.co'), 'PWA Workbox marks *.supabase.co as NetworkOnly');

      const distDir = path.join(ROOT_DIR, 'dist');
      if (fs.existsSync(distDir)) {
        assert.ok(
          fs.existsSync(path.join(distDir, 'manifest.webmanifest')),
          'Built PWA manifest.webmanifest exists'
        );
        assert.ok(fs.existsSync(path.join(distDir, 'sw.js')), 'Built PWA service worker sw.js exists');
      }
    });

    // 11. Settings dialog diagnostic UI & production bundle inclusion
    await runTest('11. Settings dialog includes read-only Check Supabase Connection UI, hides all credentials/env vars, and ships in dist/ bundle', async () => {
      const cardSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/components/workspace/SupabaseConnectionDiagnosticCard.tsx'),
        'utf8'
      );
      const dialogsSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src/components/workspace/WorkspaceDialogs.tsx'),
        'utf8'
      );

      assert.ok(cardSrc.includes('Check Supabase Connection'), 'Button label must match requirement');
      assert.ok(cardSrc.includes('verifySupabaseConnection'), 'Must call verifySupabaseConnection()');
      for (const allowedStatus of [
        'configuration_missing',
        'client_initialized',
        'server_connection_verified',
        'connection_failed',
      ]) {
        assert.ok(cardSrc.includes(allowedStatus), `Must support status ${allowedStatus}`);
      }
      assert.ok(!cardSrc.includes('VITE_SUPABASE'), 'UI component must never expose env var names');
      assert.ok(!cardSrc.includes('projectHost'), 'UI component must never display Supabase URL/host');
      assert.ok(!cardSrc.includes('console.'), 'UI component must never log credentials or responses');
      assert.ok(!cardSrc.includes('SUPABASE_INTEGRATION_ENABLED'), 'UI component must not enable integration');
      assert.ok(
        dialogsSrc.includes('SupabaseConnectionDiagnosticCard'),
        'WorkspaceDialogs Settings must render SupabaseConnectionDiagnosticCard'
      );

      const distAssetsDir = path.join(ROOT_DIR, 'dist/assets');
      if (fs.existsSync(distAssetsDir)) {
        const jsBundles = walkFiles(distAssetsDir).filter((f) => f.endsWith('.js'));
        const combinedBundle = jsBundles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
        assert.ok(
          combinedBundle.includes('Check Supabase Connection'),
          'Production dist/ bundle must include Check Supabase Connection UI'
        );
        assert.ok(
          combinedBundle.includes('/auth/v1/settings'),
          'Production dist/ bundle must include verifySupabaseConnection read-only Auth probe'
        );
        assert.ok(
          combinedBundle.includes('server_connection_verified'),
          'Production dist/ bundle must include server_connection_verified diagnostic status'
        );
      }
    });
  } finally {
    await vite.close();
  }

  console.log(`\nSupabase Phase 1 Tests: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
