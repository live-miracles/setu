// Pictures of the demo's made-up equipment: flat drawings made for this repo, so
// there is no photo licence to credit and no real brand in them. The demo server
// serves them where the app looks for uploaded images.

const BODY = '#2b2f36';
const MID = '#454b55';
const LIGHT = '#8b929e';
const GLASS = '#1d4e6b';
const ACCENT = '#f97316';

const rect = (x, y, width, height, fill, radius = 6, extra = '') =>
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" ${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') =>
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" ${extra}/>`;
const line = (d, stroke, width = 8) =>
    `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const lens = (cx, cy, r) =>
    circle(cx, cy, r, BODY) +
    circle(cx, cy, r * 0.76, MID) +
    circle(cx, cy, r * 0.56, GLASS) +
    circle(cx - r * 0.18, cy - r * 0.2, r * 0.14, '#bfe3f5');

// Every drawing sits inside the middle 300 px, so a round thumbnail keeps it.
const drawings = {
    camera: [
        line('M120 96 V70 H236 V96', BODY, 12),
        rect(90, 96, 190, 130, BODY, 14),
        rect(60, 116, 36, 60, MID),
        rect(262, 108, 34, 26, MID),
        lens(196, 164, 52),
        circle(114, 118, 7, ACCENT),
        rect(104, 200, 44, 10, LIGHT, 4),
    ],
    'lens-kit': [
        rect(80, 118, 62, 108, BODY, 10),
        rect(169, 82, 62, 144, BODY, 10),
        rect(258, 104, 62, 122, BODY, 10),
        ...[111, 200, 289].flatMap((x, i) => [
            rect(x - 31, [142, 112, 130][i], 62, 26, MID, 0),
            rect(x - 31, [180, 162, 172][i], 62, 7, ACCENT, 0),
            `<ellipse cx="${x}" cy="${[118, 82, 104][i]}" rx="27" ry="9" fill="${GLASS}"/>`,
        ]),
    ],
    'led-panel': [
        line('M200 190 V252 M160 262 L200 246 L240 262', BODY, 10),
        rect(100, 52, 200, 140, BODY, 14),
        rect(114, 66, 172, 112, '#fff3c4', 6),
        ...[0, 1, 2, 3, 4, 5].flatMap((column) =>
            [0, 1, 2, 3].map((row) => circle(130 + column * 28, 80 + row * 28, 5, '#f5c542')),
        ),
    ],
    softbox: [
        line('M222 178 L236 262 M200 262 H272', BODY, 10),
        `<path d="M92 60 L250 84 L250 172 L92 214 Z" fill="${BODY}"/>`,
        `<path d="M104 74 L236 94 L236 164 L104 198 Z" fill="#f4f6f8"/>`,
        rect(246, 108, 42, 50, MID, 10),
        circle(276, 133, 7, ACCENT),
    ],
    'lapel-mic': [
        rect(86, 92, 92, 134, BODY, 12),
        rect(222, 92, 92, 134, BODY, 12),
        rect(100, 112, 64, 34, '#7ee0a1', 4),
        rect(236, 112, 64, 34, '#7ee0a1', 4),
        line('M112 92 V52 M248 92 V52', BODY, 7),
        circle(132, 188, 14, MID),
        circle(268, 188, 14, MID),
        line('M164 92 C164 40 214 46 200 78', LIGHT, 4),
        circle(198, 82, 13, BODY),
        circle(198, 82, 5, ACCENT),
    ],
    'shotgun-mic': [
        '<g transform="rotate(-22 200 150)">',
        rect(66, 130, 228, 40, BODY, 20),
        ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => rect(96 + i * 17, 138, 8, 24, LIGHT, 4)),
        rect(276, 134, 58, 32, MID, 6),
        rect(276, 134, 10, 32, ACCENT, 0),
        '</g>',
        line('M188 172 V246 M148 254 H228', BODY, 10),
    ],
    tripod: [
        line('M200 108 L128 262 M200 108 L272 262 M200 108 V254', BODY, 11),
        line('M160 194 L200 206 L240 194', MID, 6),
        rect(166, 82, 68, 30, BODY, 8),
        rect(178, 62, 56, 18, MID, 4),
        line('M230 92 L298 122', BODY, 9),
        circle(200, 108, 9, ACCENT),
    ],
    slider: [
        line('M68 214 H332 M68 238 H332', BODY, 9),
        rect(66, 204, 18, 56, MID),
        rect(316, 204, 18, 56, MID),
        rect(152, 184, 96, 46, BODY, 8),
        rect(166, 112, 76, 56, BODY, 10),
        rect(188, 168, 24, 18, MID, 2),
        lens(238, 140, 26),
        circle(178, 126, 5, ACCENT),
    ],
    'sdi-cable': [
        ...[78, 62, 46].map((r) =>
            circle(200, 148, r, 'none', `stroke="${BODY}" stroke-width="11"`),
        ),
        line('M122 148 C112 220 96 228 86 244', BODY, 11),
        line('M278 148 C288 90 300 76 314 62', BODY, 11),
        rect(68, 236, 34, 24, LIGHT, 5),
        rect(298, 42, 34, 24, LIGHT, 5),
        rect(176, 62, 48, 22, ACCENT, 5),
    ],
    teleprompter: [
        line('M200 196 V250 M146 262 L200 244 L254 262', BODY, 10),
        `<path d="M104 58 H296 L276 176 H124 Z" fill="${BODY}"/>`,
        `<path d="M118 70 H282 L266 164 H134 Z" fill="#0f172a"/>`,
        line('M150 90 H250 M156 112 H244 M162 134 H238', '#f8fafc', 8),
        rect(130, 180, 140, 22, MID, 6),
    ],
};

export const demoArt = Object.fromEntries(
    Object.entries(drawings).map(([name, parts]) => [
        name,
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
            '<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0" stop-color="#eef1f5"/><stop offset="1" stop-color="#cdd3dc"/>' +
            '</linearGradient></defs>' +
            '<rect width="400" height="300" fill="url(#bg)"/>' +
            '<ellipse cx="200" cy="264" rx="124" ry="11" fill="#000" opacity=".12"/>' +
            `${parts.join('')}</svg>`,
    ]),
);
