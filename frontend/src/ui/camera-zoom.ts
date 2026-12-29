// Camera zoom for the QR scanner: printed codes are often too small to read in
// the normal view. Android and iOS cameras report a zoom capability on the video
// track; most desktop webcams do not, and then no zoom is offered.

export interface ZoomRange {
    min: number;
    max: number;
    step: number;
    // The value that means 1×. Some cameras count in percent (100 = 1×).
    normal: number;
}

export function cameraZoomRange(capabilities: unknown): ZoomRange | null {
    const zoom = (capabilities as { zoom?: Partial<ZoomRange> } | undefined)?.zoom;
    const { min, max, step } = zoom ?? {};
    if (typeof min !== 'number' || typeof max !== 'number' || !(max > min)) return null;
    // A minimum below 1 is a wide lens, so 1 is still the normal view.
    const normal = min >= 10 ? min : Math.max(1, min);
    return { min, max, step: step || (max - min) / 100, normal };
}

// The zoom to use: what the person chose last, else twice the normal view.
export function zoomToApply(range: ZoomRange, chosen: number | null): number {
    return Math.min(range.max, Math.max(range.min, chosen ?? range.normal * 2));
}

export function zoomLabel(range: ZoomRange, zoom: number): string {
    return `${(zoom / range.normal).toFixed(1)}×`;
}
