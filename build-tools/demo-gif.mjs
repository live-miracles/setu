// Records the two README walkthroughs from the demo server (demo.mjs):
// docs/images/demo-programs.gif — a new program request, submitted and approved,
// then the calendar and the roster; docs/images/demo-inventory.gif — a new
// equipment request, submitted, each unit's QR code scanned and issued, then the
// equipment and its units. The camera it scans with is a video of a sticker,
// drawn here and played to Chrome as its webcam. It drives headless Chrome over the DevTools protocol (no extra dependency) and
// encodes the frames with ffmpeg, so both must be installed. Set CHROME_PATH if
// Chrome is not in a standard location.
//
//   npm run demo:gif
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { demoArt } from './demo-art.mjs';
import { root } from './shell.mjs';

const APP_PORT = 47197;
const DEBUG_PORT = 9333;
const ORIGIN = `http://localhost:${APP_PORT}`;
const WIDTH = 1200;
const HEIGHT = 720;
const GIF_WIDTH = 880;
const GIF_FPS = 10;
const outDir = path.join(root, 'docs/images');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChrome() {
    const candidates = [
        process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
    ];
    const found = candidates.find((candidate) => candidate && existsSync(candidate));
    if (!found) throw new Error('Chrome not found. Set CHROME_PATH to its executable.');
    return found;
}

async function until(check, what, timeout = 30000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const value = await check().catch(() => null);
        if (value) return value;
        await sleep(250);
    }
    throw new Error(`Timed out waiting for ${what}.`);
}

// --- Minimal DevTools client -----------------------------------------------

async function connect() {
    const target = await until(async () => {
        const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
        return list.find((t) => t.type === 'page');
    }, 'Chrome');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    let nextId = 0;
    const pending = new Map();
    const listeners = new Map();
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id && pending.has(message.id)) {
            const { resolve, reject } = pending.get(message.id);
            pending.delete(message.id);
            if (message.error) reject(new Error(message.error.message));
            else resolve(message.result);
        } else if (message.method) {
            listeners.get(message.method)?.(message.params);
        }
    };
    return {
        send: (method, params = {}) =>
            new Promise((resolve, reject) => {
                const id = ++nextId;
                pending.set(id, { resolve, reject });
                socket.send(JSON.stringify({ id, method, params }));
            }),
        on: (method, handler) => listeners.set(method, handler),
        close: () => socket.close(),
    };
}

// --- Page driver -------------------------------------------------------------

const CURSOR = `(() => {
    const cursor = document.createElement('div');
    cursor.id = 'demo-cursor';
    cursor.popover = 'manual';
    cursor.style.cssText = 'position:fixed;inset:auto;left:0;top:0;width:24px;height:24px;margin:0;padding:0;' +
        'border:0;background:none;overflow:visible;pointer-events:none;transform:translate(${WIDTH / 2}px,${HEIGHT / 2}px);' +
        'transition:transform .6s cubic-bezier(.4,0,.2,1)';
    cursor.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M3 2l7 19 2.8-7.7L21 10.5z" ' +
        'fill="#1b1b1b" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    document.body.appendChild(cursor);
    cursor.showPopover();
})()`;

const byText = (selector, text) =>
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent && e.textContent.trim() === ${JSON.stringify(text)})`;
const linkContaining = (text) =>
    `[...document.querySelectorAll('a')].find((e) => e.offsetParent && e.textContent.includes(${JSON.stringify(text)}))`;
const labelled = (label) => `document.querySelector('[aria-label=${JSON.stringify(label)}]')`;
// The control of a form field in the open dialog ("*" marks required ones).
const field = (label) =>
    `document.getElementById([...document.querySelectorAll('dialog[open] label')].find((e) => e.textContent.replace('*', '').trim() === ${JSON.stringify(label)})?.htmlFor)`;
// Sets a value the way React notices it, for controls that cannot be typed into.
const setValue = (element, value) => `(() => {
    const el = ${element};
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${value});
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
})()`;

function driver(cdp) {
    const evaluate = async (expression) => {
        const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
            expression,
            returnByValue: true,
            awaitPromise: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.text);
        return result.value;
    };
    const locate = (element) =>
        evaluate(`(() => {
            const el = ${element};
            if (!el) return null;
            el.scrollIntoView({ block: 'nearest' });
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`);
    const glide = async (point) => {
        // Showing it again puts it above a dialog opened since it was last shown.
        await evaluate(`(() => {
            const cursor = document.getElementById('demo-cursor');
            cursor.hidePopover();
            cursor.showPopover();
            void cursor.offsetWidth;
            cursor.style.transform = 'translate(${point.x - 3}px,${point.y - 2}px)';
        })()`);
        await sleep(700);
    };
    const driven = {
        evaluate,
        sleep,
        async moveTo(element) {
            await glide(await until(() => locate(element), `an element: ${element}`));
        },
        async click(element, wait = 1000) {
            const point = await until(() => locate(element), `an element: ${element}`);
            await glide(point);
            const mouse = { x: point.x, y: point.y, button: 'left', clickCount: 1 };
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...mouse });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...mouse });
            await evaluate(`(() => {
                const ring = document.createElement('div');
                ring.popover = 'manual';
                ring.style.cssText = 'position:fixed;inset:auto;left:${point.x - 16}px;top:${point.y - 16}px;width:32px;height:32px;' +
                    'margin:0;padding:0;background:none;border-radius:50%;border:3px solid #d9480f;pointer-events:none';
                document.body.appendChild(ring);
                ring.showPopover();
                ring.animate([{ transform: 'scale(.4)', opacity: 0.9 }, { transform: 'scale(1.7)', opacity: 0 }], 450)
                    .finished.then(() => ring.remove());
            })()`);
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...mouse });
            await sleep(wait);
        },
        // Clicks into a text field and types, a character at a time.
        async type(element, text) {
            await driven.click(element, 300);
            for (const character of text) {
                await cdp.send('Input.insertText', { text: character });
                await sleep(55);
            }
            await sleep(500);
        },
        // Puts a value in a date field.
        async fill(element, value) {
            await driven.moveTo(element);
            await evaluate(setValue(element, value));
            await sleep(600);
        },
        // Picks an option of the kit's Select: a short one is a native <select>,
        // whose list headless Chrome cannot show; a long one filters as you type.
        async choose(element, option, search) {
            await driven.moveTo(element);
            if ((await evaluate(`(${element}).tagName`)) === 'SELECT') {
                const value = `[...(${element}).options].find((o) => o.textContent.includes(${JSON.stringify(option)})).value`;
                await evaluate(setValue(element, value));
                await sleep(800);
                return;
            }
            await (search ? driven.type(element, search) : driven.click(element, 600));
            await driven.click(
                `[...document.querySelectorAll('[role=option]')].find((e) => e.textContent.includes(${JSON.stringify(option)}))`,
                900,
            );
        },
    };
    return driven;
}

// --- Camera -----------------------------------------------------------------

const WORLD = 720; // the still scene, in pixels
const VIEW = 480; // what the camera sees of it
const CAMERA_FPS = 10;

// Runs in the page: a unit's sticker on its equipment, as base64 RGBA.
async function drawScene({ art, name, code, size, modules, world }) {
    const picture = new Image();
    picture.src = 'data:image/svg+xml,' + encodeURIComponent(art);
    await picture.decode();
    const canvas = new OffscreenCanvas(world, world);
    const context = canvas.getContext('2d');
    context.fillStyle = '#cdd3dc';
    context.fillRect(0, 0, world, world);
    context.drawImage(picture, 0, 60, world, world * 0.75);

    const centre = world / 2;
    context.fillStyle = '#fff';
    context.beginPath();
    context.roundRect(centre - 105, centre - 125, 210, 250, 14);
    context.fill();
    context.fillStyle = '#111';
    context.textAlign = 'center';
    context.font = '600 17px sans-serif';
    context.fillText(name, centre, centre - 96);
    context.font = '700 24px monospace';
    context.fillText(code, centre, centre + 108);
    const cell = Math.floor(164 / size);
    const corner = centre - (cell * size) / 2;
    modules.forEach((dark, i) => {
        if (dark)
            context.fillRect(
                corner + (i % size) * cell,
                corner + Math.floor(i / size) * cell,
                cell,
                cell,
            );
    });

    const bytes = context.getImageData(0, 0, world, world).data;
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

// A Y4M video that holds with the sticker off to one side, then moves onto it,
// so the viewer sees it before the scanner reads it.
async function stickerVideo(d, { art, name, code }) {
    const { modules } = QRCode.create(code, { errorCorrectionLevel: 'Q' });
    const scene = { art: demoArt[art], name, code, world: WORLD };
    Object.assign(scene, { size: modules.size, modules: Array.from(modules.data) });
    const rgba = Buffer.from(
        await d.evaluate(`(${drawScene})(${JSON.stringify(scene)})`),
        'base64',
    );

    const parts = [Buffer.from(`YUV4MPEG2 W${VIEW} H${VIEW} F${CAMERA_FPS}:1 Ip A1:1 C420jpeg\n`)];
    for (let n = 0; n < CAMERA_FPS * 8; n++) {
        const t = Math.min(1, Math.max(0, n / CAMERA_FPS - 1.8) / 1.6);
        const offset = Math.round(((WORLD - VIEW) / 2) * t * t * (3 - 2 * t));
        const luma = Buffer.alloc(VIEW * VIEW);
        const blue = Buffer.alloc((VIEW * VIEW) / 4);
        const red = Buffer.alloc((VIEW * VIEW) / 4);
        for (let y = 0; y < VIEW; y++) {
            for (let x = 0; x < VIEW; x++) {
                const at = ((y + offset) * WORLD + x + offset) * 4;
                const [r, g, b] = [rgba[at], rgba[at + 1], rgba[at + 2]];
                luma[y * VIEW + x] = 16 + 0.257 * r + 0.504 * g + 0.098 * b;
                if (x % 2 || y % 2) continue;
                const half = (y / 2) * (VIEW / 2) + x / 2;
                blue[half] = 128 - 0.148 * r - 0.291 * g + 0.439 * b;
                red[half] = 128 + 0.439 * r - 0.368 * g - 0.071 * b;
            }
        }
        parts.push(Buffer.from('FRAME\n'), luma, blue, red);
    }
    return Buffer.concat(parts);
}

// --- Storyboards ------------------------------------------------------------

// Scrolls slowly enough to follow, then holds on what came into view.
async function scrollTo(d, element, { block = 'start', hold = 1300 } = {}) {
    await until(() => d.evaluate(`!!(${element})`), `an element: ${element}`);
    await d.evaluate(`(${element}).scrollIntoView({ behavior: 'smooth', block: '${block}' })`);
    await d.sleep(hold);
}

// A table's card, or a section or group heading, by how its text starts.
const section = (text) =>
    `[...document.querySelectorAll('.table-view, .related-list, .related-request-heading')].find((e) => e.offsetParent && e.textContent.trim().startsWith(${JSON.stringify(text)}))`;

// The button at the end of a draft, then its confirmation.
async function submit(d) {
    await scrollTo(d, byText('button', 'Submit request'), { block: 'center', hold: 900 });
    await d.click(byText('button', 'Submit request'), 900);
    await d.click(byText('button', 'Yes'), 2000);
}

async function programs(d) {
    await d.sleep(1400); // home
    await d.click(byText('a', 'Requests'), 1300); // opens on Programs
    await d.click(byText('button', 'New request'), 1200);
    await d.choose(field('Language'), 'English');
    await d.choose(field('Type'), 'Recording');
    await d.type(field('Program title'), 'Folk music evening');
    await d.click(byText('button', 'Next: add sessions'), 2000);

    // The draft says it is not sent yet; its sessions come next.
    await scrollTo(d, byText('button', 'Add session'), { block: 'center', hold: 900 });
    await d.click(byText('button', 'Add session'), 1100);
    await d.choose(field('Session type'), 'Main session');
    // Tomorrow evening, in the form's local date and time.
    const tomorrow = (hour) =>
        `(() => { const d = new Date(Date.now() + 86400000); const pad = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T${hour}:00'; })()`;
    await d.fill(field('Start'), tomorrow(18));
    await d.fill(field('End'), tomorrow(20));
    await d.click(byText('button', 'Save'), 1700);
    await submit(d);

    // An approver chooses the place, then approves.
    await scrollTo(d, labelled('Edit program'), { block: 'center', hold: 900 });
    await d.click(labelled('Edit program'), 1200);
    await d.choose(field('Place'), 'Auditorium');
    await d.click(byText('button', 'Save'), 1600);
    await d.click(byText('button', 'approve'), 1000);
    await d.click(byText('button', 'Yes'), 2200);

    await d.click(byText('a', 'Calendar'), 900);
    // The deepest element holding the program's name is its calendar block.
    const block = `[...document.querySelectorAll('div, td')].filter((e) => e.textContent.includes('Folk music evening')).at(-1)`;
    // Demo dates are relative to today: at a month's end tomorrow is in the next one.
    await until(
        () => d.evaluate(`!!document.querySelector('.calendar-table')`),
        'the calendar to load',
    );
    if (!(await d.evaluate(`!!${block}`))) await d.click(labelled('Next month'), 1200);
    await scrollTo(d, block, { block: 'center', hold: 900 });
    await d.moveTo(block);
    await d.sleep(1600); // the approved program is on the calendar
    await d.click(byText('a', 'Roster'), 2600);
}

// The units the inventory walkthrough hands out, one scan each.
const stickers = [
    { art: 'lapel-mic', name: 'Wireless lapel mic 3', code: '5-503' },
    { art: 'camera', name: 'Cinema camera 1', code: '1-101' },
];

async function inventory(d, show) {
    await d.sleep(1400); // home
    await d.click(byText('a', 'Requests'), 1000);
    await d.click(byText('button', 'Inventory'), 1400); // the Programs / Inventory switch
    await d.click(byText('button', 'New request'), 1200);
    await d.type(field('Event / Purpose'), 'Community radio taping');
    await d.click(byText('button', 'Next: add equipment'), 2000);

    const addEquipment = async (button, search, name) => {
        await scrollTo(d, byText('button', button), { block: 'center', hold: 700 });
        await d.click(byText('button', button), 1000);
        await d.choose(field('Equipment'), name, search);
        await d.sleep(900); // its photo
        await scrollTo(d, byText('button', 'Save'), { block: 'nearest', hold: 500 });
        await d.click(byText('button', 'Save'), 1600);
    };
    await addEquipment('Add equipment', 'lapel', 'Wireless lapel mic');
    await addEquipment('Add more equipment', 'camera', 'Cinema camera');
    await scrollTo(d, section('Requested items'), { hold: 1500 });
    await submit(d);

    // An approver scans each unit's sticker as it goes out, then issues.
    await scrollTo(d, byText('button', 'issue'), { block: 'center', hold: 900 });
    await d.click(byText('button', 'issue'), 1500); // "Did you scan all ...?"
    for (const [i, sticker] of stickers.entries()) {
        show(i);
        await d.click(byText('button', 'No'), 300); // the camera opens
        await until(
            () =>
                d.evaluate(
                    `[...document.querySelectorAll('dialog[open]')].some((e) => e.textContent.includes(${JSON.stringify(`${sticker.name}.`)}))`,
                ),
            `the scan of ${sticker.name}`,
        );
        await d.sleep(2000); // "Added ..."
    }
    await d.click(byText('button', 'Yes'), 2200);
    await scrollTo(d, section('Requested items'), { hold: 1800 }); // with their units

    // The equipment catalogue, now with those units out of stock.
    await d.click(byText('a', 'Inventory'), 2200);
    const card = `[...document.querySelectorAll('.inventory-type-card')].find((e) => e.textContent.includes('Wireless lapel mic'))`;
    await scrollTo(d, card, { block: 'center' });
    await d.click(card, 1800);
    await scrollTo(d, section('Units'), { hold: 1800 }); // each unit and its number
    await scrollTo(d, section('Inventory requests'), { block: 'end', hold: 1800 });
    // The list keeps its place across the switch, so go back to its top first.
    await scrollTo(d, section('Atlas'), { block: 'center', hold: 900 });
    await d.click(byText('button', 'Units'), 2200); // the Equipment / Units switch
}

// --- Main -------------------------------------------------------------------

if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('ffmpeg is required to encode the GIF.');
}
const chrome = findChrome();
const work = mkdtempSync(path.join(tmpdir(), 'setu-gif-'));
// Starts a process, with a way to stop it and wait until it is gone.
function start(command, args, options) {
    const child = spawn(command, args, options);
    const exited = new Promise((resolve) => child.once('exit', resolve));
    return () => {
        child.kill();
        return exited;
    };
}

// Records one storyboard in its own browser on a fresh demo server, so neither
// recording carries anything into the other. `stickers` are what its camera sees,
// each when the storyboard shows it.
async function record(name, storyboard, stickers = []) {
    // "back" keeps the app from mirroring the picture, as it would a selfie camera.
    const camera = path.join(work, 'back-camera.y4m');
    const stopServer = start(process.execPath, [path.join(root, 'build-tools/demo.mjs')], {
        env: { ...process.env, PORT: String(APP_PORT) },
        stdio: ['ignore', 'inherit', 'inherit'],
    });
    const stopBrowser = start(
        chrome,
        [
            '--headless=new',
            '--disable-gpu',
            '--hide-scrollbars',
            `--remote-debugging-port=${DEBUG_PORT}`,
            `--user-data-dir=${path.join(work, name)}`,
            '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream',
            `--use-file-for-fake-video-capture=${camera}`,
            `--window-size=${WIDTH},${HEIGHT + 120}`,
            'about:blank',
        ],
        { stdio: 'ignore' },
    );
    const frames = [];
    try {
        await until(() => fetch(ORIGIN), 'the demo server');
        const cdp = await connect();
        await cdp.send('Page.enable');
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: WIDTH,
            height: HEIGHT,
            deviceScaleFactor: 1,
            mobile: false,
        });
        const d = driver(cdp);
        await cdp.send('Page.navigate', { url: ORIGIN });
        await until(() => d.evaluate(`!!document.querySelector('nav')`), 'the app to load');
        await d.evaluate(CURSOR);
        const videos = [];
        for (const sticker of stickers) videos.push(await stickerVideo(d, sticker));
        cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
            frames.push({ time: metadata.timestamp, data });
            void cdp.send('Page.screencastFrameAck', { sessionId });
        });
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85 });
        await storyboard(d, (i) => writeFileSync(camera, videos[i]));
        await sleep(300);
        await cdp.send('Page.stopScreencast');
        cdp.close();
    } finally {
        await Promise.all([stopBrowser(), stopServer()]);
    }
    encode(name, frames);
}

function encode(name, frames) {
    if (frames.length < 10) throw new Error(`Only ${frames.length} frames were captured.`);
    const outFile = path.join(outDir, `${name}.gif`);

    // ffmpeg's concat demuxer replays each frame for the time it was on screen.
    let list = '';
    frames.forEach((frame, i) => {
        const file = path.join(work, `${name}-${String(i).padStart(5, '0')}.jpg`);
        writeFileSync(file, Buffer.from(frame.data, 'base64'));
        const next = frames[i + 1]?.time ?? frame.time + 2;
        list += `file '${file.replaceAll('\\', '/')}'\nduration ${(next - frame.time).toFixed(4)}\n`;
    });
    const lastFile = path.join(work, `${name}-${String(frames.length - 1).padStart(5, '0')}.jpg`);
    list += `file '${lastFile.replaceAll('\\', '/')}'\n`;
    const listFile = path.join(work, `${name}.txt`);
    writeFileSync(listFile, list);

    mkdirSync(outDir, { recursive: true });
    const filter =
        `fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos,split[a][b];` +
        '[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle';
    const encoded = spawnSync(
        'ffmpeg',
        ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', filter, outFile],
        { stdio: 'ignore' },
    );
    if (encoded.status !== 0) throw new Error('ffmpeg failed to encode the GIF.');
    console.log(`[demo-gif] ${path.relative(root, outFile)} from ${frames.length} frames`);
}

try {
    await record('demo-programs', programs);
    await record('demo-inventory', inventory, stickers);
} finally {
    await sleep(500);
    rmSync(work, { recursive: true, force: true });
}
