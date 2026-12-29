// Demo server: the real frontend, signed in as a fictional administrator and
// backed by the invented data in demo-data.mjs instead of Supabase. It exists
// for screenshots and demos (npm run demo) — nothing here touches a real
// project or needs credentials. New requests, their sessions and equipment,
// approvals and comments work in memory; every other change fails.
//
// One origin plays these parts: it serves the app, answers the Edge Function
// endpoint the app calls (/functions/v1/api/<operation>), serves the equipment
// pictures where the app looks for uploaded images, and hands the app a
// pre-made session through localStorage so no sign-in is needed.
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { compileCss, esbuildOptions, FONT_FILES, renderShell, devFaviconTag } from './shell.mjs';
import { handleOperation } from './demo-api.mjs';
import { demoArt } from './demo-art.mjs';
import * as data from './demo-data.mjs';

const PORT = Number(process.env.PORT) || 47195;
const ORIGIN = `http://localhost:${PORT}`;

// --- Page ------------------------------------------------------------------

// supabase-js reads the session from localStorage before it makes any request.
// The key is derived from the project URL's first hostname label.
const SESSION_KEY = 'sb-localhost-auth-token';

function sessionSeed() {
    const expiresAt = Math.floor(Date.now() / 1000) + 10 * 365 * 24 * 3600;
    const session = {
        access_token: 'demo-access-token',
        refresh_token: 'demo-refresh-token',
        token_type: 'bearer',
        expires_in: 10 * 365 * 24 * 3600,
        expires_at: expiresAt,
        user: {
            id: '00000000-0000-4000-8000-000000000001',
            aud: 'authenticated',
            role: 'authenticated',
            email: data.me.Email,
            app_metadata: { provider: 'google' },
            user_metadata: { full_name: data.me.Name },
            created_at: new Date().toISOString(),
        },
    };
    return `<script>try{localStorage.setItem(${JSON.stringify(SESSION_KEY)},${JSON.stringify(
        JSON.stringify(session),
    )});}catch(e){}</script>`;
}

const out = mkdtempSync(path.join(tmpdir(), 'setu-demo-'));
const cssFile = path.join(out, 'app.css');
compileCss(cssFile);
const built = await esbuild.build({
    ...esbuildOptions('prod'),
    define: {
        __SETU_SUPABASE_URL__: JSON.stringify(ORIGIN),
        __SETU_SUPABASE_PUBLISHABLE_KEY__: JSON.stringify('demo-publishable-key'),
    },
});
// Same escaping the dev shell applies, so the bundle is safe in an inline tag.
const script = built.outputFiles[0].text
    .replace(/<\/script/gi, '<\\/script')
    .replaceAll('<!--', '\\x3c!--');
const html = renderShell({
    title: 'Setu',
    favicon: devFaviconTag(),
    head: `<style>${readFileSync(cssFile, 'utf8')}</style>`,
    body: `${sessionSeed()}<script>${script}</script>`,
});

const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, ORIGIN);
    const operation = /^\/functions\/v1\/api\/([A-Za-z]+)$/.exec(pathname)?.[1];
    if (operation && req.method === 'POST') {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
            let args = [];
            try {
                args = JSON.parse(raw || '{}').args ?? [];
            } catch {
                // An unreadable body just means no arguments.
            }
            const { status, body } = handleOperation(operation, args);
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        });
        return;
    }
    const picture = /^\/storage\/v1\/object\/public\/[\w-]+\/demo\/([\w-]+)\.svg$/.exec(
        pathname,
    )?.[1];
    if (picture && demoArt[picture]) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        res.end(demoArt[picture]);
        return;
    }
    if (FONT_FILES.has(pathname)) {
        res.writeHead(200, { 'Content-Type': 'font/woff2' });
        res.end(readFileSync(FONT_FILES.get(pathname)));
        return;
    }
    // Anything that is not an API call gets the app, so client routes work and
    // no service worker or manifest is registered for the demo.
    if (pathname === '/sw.js') {
        res.writeHead(404).end();
        return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
});

server.on('error', (err) => {
    console.error(
        err.code === 'EADDRINUSE' ? `[demo] port ${PORT} is in use` : `[demo] ${err.message}`,
    );
    process.exit(1);
});
server.listen(PORT, () => console.log(`[demo] fictional data, no Supabase: ${ORIGIN}`));
