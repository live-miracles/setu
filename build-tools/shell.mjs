// Shared pieces of the builds. `npm run build:vercel` (vercel.mjs) and
// `npm run dev` (dev.mjs) both render frontend/shell.html — one copy of the
// page chrome, rather than a template per target that has to be kept
// identical by hand.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const distDir = path.join(root, 'frontend/dist');

const TITLE = 'Setu';

/** The app's web fonts by URL path, for the local servers (vercel.mjs copies the folder). */
export const FONT_FILES = new Map(
    readdirSync(path.join(root, 'frontend/fonts'))
        .filter((name) => name.endsWith('.woff2'))
        .map((name) => [`/fonts/${name}`, path.join(root, 'frontend/fonts', name)]),
);

/**
 * The dev tab icon, inlined as a data URI. Dev serves a top-level document,
 * so a <link rel="icon"> here is what the browser tab actually reads, and
 * inlining keeps the dev server free of a second asset route. 64px is the
 * largest source that stays cheap once base64'd while still covering retina
 * tabs; design/logo/setu-logo.svg is the source of the logo and icon set (frontend/assets/logo.png and frontend/icons/*).
 *
 * Production sets its own favicon via the `favicon` slot passed to
 * renderShell instead (see vercel.mjs) — this tag is dev-only.
 */
export function devFaviconTag() {
    const png = readFileSync(path.join(root, 'frontend/icons/icon-64.png')).toString('base64');
    return `<link rel="icon" type="image/png" href="data:image/png;base64,${png}" />`;
}

export const SW_BUILD_ID_PLACEHOLDER = '__SETU_BUILD_ID__';

/**
 * A short id that changes whenever any of the given built files change. Chrome
 * only installs a new service worker when sw.js itself differs byte for byte,
 * so stamping this into it is what makes every real release trigger the
 * "new version available" prompt (frontend/src/ui/app-update.ts) — and none
 * of the deploys that leave the shipped files untouched.
 * @param {string[]} files
 */
export function contentBuildId(files) {
    const hash = createHash('sha256');
    for (const file of files) hash.update(readFileSync(file));
    return hash.digest('hex').slice(0, 12);
}

/**
 * Returns frontend/sw.js with its build id placeholder replaced.
 * @param {string} source
 * @param {string} buildId
 */
export function stampServiceWorker(source, buildId) {
    if (!source.includes(SW_BUILD_ID_PLACEHOLDER)) {
        throw new Error(`sw.js is missing the ${SW_BUILD_ID_PLACEHOLDER} placeholder.`);
    }
    return source.replaceAll(SW_BUILD_ID_PLACEHOLDER, buildId);
}

/**
 * @param {{ title: string, favicon: string, head: string, body: string }} slots
 */
export function renderShell({ title, favicon, head, body }) {
    return readFileSync(path.join(root, 'frontend/shell.html'), 'utf8')
        .replaceAll('<!--#TITLE#-->', title)
        .replace('<!--#FAVICON#-->', () => favicon)
        .replace('<!--#HEAD#-->', () => head)
        .replace('<!--#BODY#-->', () => body);
}

/**
 * A second Content-Security-Policy, as a <meta> tag, that narrows network and
 * image requests to this deployment's own Supabase project. vercel.json can
 * only hold fixed text, so its header allows any `https://*.supabase.co`; the
 * browser enforces both policies, so the exact host from SETU_SUPABASE_URL is
 * what applies. Returns '' when the URL is missing, leaving the header alone.
 * @param {string} supabaseUrl
 */
export function supabaseCspMeta(supabaseUrl) {
    if (!supabaseUrl) return '';
    const url = new URL(supabaseUrl);
    if (url.protocol !== 'https:') throw new Error('SETU_SUPABASE_URL must be an https URL.');
    const host = url.origin;
    return `<meta http-equiv="Content-Security-Policy" content="connect-src 'self' ${host}; img-src 'self' data: blob: ${host}" />`;
}

function inlineScript(script) {
    // The browser parses the HTML before this inline JavaScript. Escape
    // script/template delimiters and raw control characters that can be
    // accepted by Node but rejected by the browser in HTML.
    return script
        .replace(/<\/script/gi, '<\\/script')
        .replaceAll('<!--', '\\x3c!--')
        .replaceAll('-->', '--\\x3e')
        .replaceAll('?>', '?\\x3e')
        .replace(
            /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
            (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
        );
}

/** The page the local dev server serves out of frontend/dist. */
export function renderDevShell() {
    return renderShell({
        title: TITLE,
        favicon: devFaviconTag(),
        head: '<link rel="stylesheet" href="app.css" />',
        body: '<script src="app.js"></script>',
    });
}

/** The local dev page with the watcher outputs embedded in the response. */
export function renderInlineDevShell({ script, style }) {
    return renderShell({
        title: TITLE,
        favicon: devFaviconTag(),
        head: `<style>${style}</style>`,
        body: `<script>${inlineScript(script)}</script>`,
    });
}

/**
 * esbuild options shared by the two builds. Two things vary, and they vary
 * independently — hence a mode rather than a dev/prod boolean:
 *
 *   entry point — all builds use main.ts so local and deployed code exercise
 *     the same Supabase transport.
 *   output — prod is validated in memory; dev writes files for the local
 *     server.
 *
 * @param {'dev' | 'prod'} mode
 */
export function esbuildOptions(mode) {
    const optimized = mode !== 'dev';
    return {
        entryPoints: [path.join(root, 'frontend/src/main.ts')],
        bundle: true,
        // The bundle runs as one external script tag, so it must declare
        // nothing and leak nothing to global scope.
        format: 'iife',
        target: 'es2019',
        charset: 'utf8',
        logLevel: 'info',
        minify: optimized,
        loader: { '.png': 'dataurl' },
        // Minified output still carries readable function names, so a stack
        // trace from the deployed app stays diagnosable. Costs ~1% of size.
        keepNames: optimized,
        sourcemap: optimized ? false : 'inline',
        ...(mode === 'prod'
            ? { write: false, outfile: 'app.js' }
            : { outfile: path.join(distDir, 'app.js') }),
    };
}

// The local binary rather than `npx @tailwindcss/cli`: npx wraps the real
// process in two extra shells, which swallow the signals that are supposed
// to shut a watcher down and leave it orphaned holding its output file.
export const TAILWIND_BIN = path.join(
    root,
    'node_modules/.bin',
    process.platform === 'win32' ? 'tailwindcss.cmd' : 'tailwindcss',
);

export const TAILWIND_ARGS = (out, extra = []) => [
    '-i',
    path.join(root, 'frontend/input.css'),
    '-o',
    out,
    ...extra,
];

// TAILWIND_BIN is a .cmd shim on Windows; spawning it without a shell throws
// EINVAL since Node's CVE-2024-27980 fix, and combining shell:true with a
// separate args array is itself deprecated (DEP0190) because Node can't
// escape those args for cmd.exe. Folding known-safe args (no untrusted input,
// none contain shell metacharacters) into one command string sidesteps both.
export function tailwindCommand(args) {
    if (process.platform !== 'win32') return { command: TAILWIND_BIN, args, shell: false };
    const quote = (arg) => (/[\s"^&|<>]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);
    return { command: [TAILWIND_BIN, ...args].map(quote).join(' '), args: [], shell: true };
}

/**
 * One-shot minified Tailwind build to `outFile`, for the two builds that run
 * to completion and exit. dev.mjs spawns the watcher itself — it needs the
 * long-lived child process to hold on to and kill, not a return value.
 */
export function compileCss(outFile) {
    const { command, args, shell } = tailwindCommand(TAILWIND_ARGS(outFile, ['--minify']));
    execFileSync(command, args, { cwd: root, stdio: 'inherit', shell });
}
