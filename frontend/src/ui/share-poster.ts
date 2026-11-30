import type { QrModules } from './inventory-qr-pdf';

// The "Share Setu" poster: the Setu logo, a QR code that opens the app and the
// address in words, drawn on a canvas so the page preview, the printout and the
// downloaded image are the same picture. The drawing only needs a few canvas
// calls (see PosterContext), which keeps it testable without a browser.

// A4 at 200 dpi.
export const POSTER_WIDTH = 1654;
export const POSTER_HEIGHT = 2339;

const BRAND = '#e8590c';
const INK = '#1f1a17';
const MUTED = '#6b625c';
const QUIET_ZONE_MODULES = 4;
const QR_TARGET_PX = 1150;
// The logo sits on a white tile in the middle of the code. The "H" error
// correction level restores up to 30% of the code, and the tile covers well
// under a tenth of it, so the code still scans.
const LOGO_TILE_RATIO = 0.24;
const LOGO_RATIO = 0.2;
const FONT = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export type PosterContext = {
    fillStyle: unknown;
    font: string;
    textAlign: string;
    textBaseline: string;
    fillRect(x: number, y: number, width: number, height: number): void;
    fillText(text: string, x: number, y: number): void;
    measureText(text: string): { width: number };
    drawImage(image: never, x: number, y: number, width: number, height: number): void;
};

export type PosterGeometry = {
    // Pixel size of one QR module, whole pixels so the edges stay sharp.
    cell: number;
    // Top-left of the QR code's dark area (inside its quiet zone), and its side.
    qrLeft: number;
    qrTop: number;
    qrSide: number;
    // The white tile behind the logo and the logo itself, both centred on the code.
    tile: { x: number; y: number; side: number };
    logo: { x: number; y: number; side: number };
};

export function posterGeometry(moduleCount: number): PosterGeometry {
    const cell = Math.max(1, Math.floor(QR_TARGET_PX / (moduleCount + 2 * QUIET_ZONE_MODULES)));
    const qrSide = cell * moduleCount;
    const quiet = cell * QUIET_ZONE_MODULES;
    const qrLeft = Math.round((POSTER_WIDTH - qrSide) / 2);
    const qrTop = 860 + quiet;
    const centre = { x: qrLeft + qrSide / 2, y: qrTop + qrSide / 2 };
    // Whole modules only, so the tile never cuts through half a module.
    const square = (ratio: number) => {
        const side = Math.round((qrSide * ratio) / cell) * cell;
        return { x: Math.round(centre.x - side / 2), y: Math.round(centre.y - side / 2), side };
    };
    return { cell, qrLeft, qrTop, qrSide, tile: square(LOGO_TILE_RATIO), logo: square(LOGO_RATIO) };
}

// Shrinks the font until the text fits the width.
function fitFont(ctx: PosterContext, text: string, weight: string, size: number, maxWidth: number) {
    let current = size;
    ctx.font = `${weight} ${current}px ${FONT}`;
    while (current > 20 && ctx.measureText(text).width > maxWidth) {
        current -= 2;
        ctx.font = `${weight} ${current}px ${FONT}`;
    }
}

export function drawSharePoster(
    ctx: PosterContext,
    options: { modules: QrModules; logo: unknown; url: string },
): void {
    const { modules, logo, url } = options;
    const geometry = posterGeometry(modules.size);
    const middle = POSTER_WIDTH / 2;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
    ctx.fillStyle = BRAND;
    ctx.fillRect(0, 0, POSTER_WIDTH, 48);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.drawImage(logo as never, middle - 130, 170, 260, 260);
    ctx.fillStyle = INK;
    ctx.font = `700 150px ${FONT}`;
    ctx.fillText('Setu', middle, 620);
    ctx.fillStyle = MUTED;
    ctx.font = `500 62px ${FONT}`;
    ctx.fillText('Scan with your phone camera to open the app', middle, 730);

    // White first, so the quiet zone around the code is white on any paper.
    const quiet = geometry.cell * QUIET_ZONE_MODULES;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(
        geometry.qrLeft - quiet,
        geometry.qrTop - quiet,
        geometry.qrSide + 2 * quiet,
        geometry.qrSide + 2 * quiet,
    );
    ctx.fillStyle = INK;
    for (let row = 0; row < modules.size; row++) {
        for (let col = 0; col < modules.size; col++) {
            if (!modules.get(row, col)) continue;
            ctx.fillRect(
                geometry.qrLeft + col * geometry.cell,
                geometry.qrTop + row * geometry.cell,
                geometry.cell,
                geometry.cell,
            );
        }
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(geometry.tile.x, geometry.tile.y, geometry.tile.side, geometry.tile.side);
    ctx.drawImage(
        logo as never,
        geometry.logo.x,
        geometry.logo.y,
        geometry.logo.side,
        geometry.logo.side,
    );

    const below = geometry.qrTop + geometry.qrSide + quiet;
    ctx.fillStyle = BRAND;
    fitFont(ctx, url, '600', 64, POSTER_WIDTH - 240);
    ctx.fillText(url, middle, below + 120);
}
