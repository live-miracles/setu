import {
    POSTER_HEIGHT,
    POSTER_WIDTH,
    drawSharePoster,
    posterGeometry,
    type PosterContext,
} from './share-poster';

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
}

type Rect = { x: number; y: number; width: number; height: number; fill: unknown };

function recordingContext() {
    const rects: Rect[] = [];
    const texts: string[] = [];
    const images: { x: number; y: number; width: number; height: number }[] = [];
    const ctx: PosterContext = {
        fillStyle: '',
        font: '',
        textAlign: '',
        textBaseline: '',
        fillRect(x, y, width, height) {
            rects.push({ x, y, width, height, fill: this.fillStyle });
        },
        fillText(text) {
            texts.push(text);
        },
        measureText: (text) => ({ width: text.length * 20 }),
        drawImage(_image, x, y, width, height) {
            images.push({ x, y, width, height });
        },
    };
    return { ctx, rects, texts, images };
}

export function runSharePosterAssertions(): void {
    // A 21-module code with every module dark, the smallest QR version.
    const size = 21;
    const modules = { size, get: () => 1 };
    const geometry = posterGeometry(size);

    assert(Number.isInteger(geometry.cell) && geometry.cell >= 1, 'modules are whole pixels');
    assert(geometry.qrSide === geometry.cell * size, 'the code is exactly as wide as its modules');
    assert(
        Math.abs(geometry.qrLeft + geometry.qrSide / 2 - POSTER_WIDTH / 2) <= 1,
        'the code is centred on the page',
    );
    assert(
        geometry.tile.side % geometry.cell === 0,
        'the logo tile covers whole modules, never half of one',
    );
    assert(
        geometry.tile.side * geometry.tile.side < geometry.qrSide * geometry.qrSide * 0.1,
        'the logo tile hides well under a tenth of the code, within what error correction restores',
    );
    assert(geometry.logo.side < geometry.tile.side, 'the logo sits inside its white tile');
    assert(
        geometry.qrTop + geometry.qrSide + 4 * geometry.cell < POSTER_HEIGHT,
        'the code and its quiet zone fit on the page',
    );

    // A bigger code (longer address) gets smaller modules, never a wider code.
    const bigger = posterGeometry(57);
    assert(bigger.cell < geometry.cell, 'a denser code has smaller modules');
    assert(bigger.qrSide <= POSTER_WIDTH - 8 * bigger.cell, 'a dense code still fits the page');

    const { ctx, rects, texts, images } = recordingContext();
    const logo = { logo: true };
    drawSharePoster(ctx, { modules, logo, url: 'https://example.com/' });

    const darkModules = rects.filter(
        (rect) => rect.width === geometry.cell && rect.height === geometry.cell,
    );
    assert(darkModules.length === size * size, 'every dark module is drawn once');
    assert(
        darkModules.every(
            (rect) =>
                rect.x >= geometry.qrLeft &&
                rect.x + rect.width <= geometry.qrLeft + geometry.qrSide &&
                rect.y >= geometry.qrTop &&
                rect.y + rect.height <= geometry.qrTop + geometry.qrSide,
        ),
        'modules stay inside the code area',
    );
    const lastDark = rects.lastIndexOf(darkModules[darkModules.length - 1]);
    const tileIndex = rects.findIndex(
        (rect) => rect.width === geometry.tile.side && rect.x === geometry.tile.x,
    );
    assert(tileIndex > lastDark, 'the white logo tile is painted over the modules');
    assert(rects[0].width === POSTER_WIDTH && rects[0].fill === '#ffffff', 'the page is white');
    assert(images.length === 2, 'the logo is drawn in the heading and in the code');
    assert(
        images.some((image) => image.x === geometry.logo.x && image.width === geometry.logo.side),
        'the logo is drawn in the middle of the code',
    );
    assert(texts.includes('https://example.com/'), 'the address is printed in words');
    assert(
        texts.some((text) => text.includes('Scan')),
        'the poster says what to do',
    );
}
