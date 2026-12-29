import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Input, Select } from '../ui/form-kit';
import { Button, Typography } from '../ui/kit';
import QrScannerLib from 'qr-scanner';
import { cameraZoomRange, zoomLabel, zoomToApply, type ZoomRange } from './camera-zoom';

type Camera = { id: string; label: string };
type CameraErrorKind = 'permission-denied' | 'not-available';

function errorName(error: unknown): string {
    return typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
}

function errorMessage(error: unknown): string {
    return typeof error === 'object' && error !== null && 'message' in error
        ? String(error.message)
        : String(error);
}

/**
 * A blocked camera is worth a different message than a missing one, and the
 * failures arrive in three shapes: a DOMException from getUserMedia, a plain
 * string thrown by the scanner ('Camera not found.'), and browsers that only
 * describe the problem in the message text.
 */
function cameraErrorKind(error: unknown): CameraErrorKind {
    const name = errorName(error);
    const searchable = `${name} ${errorMessage(error)}`.toLowerCase();
    return name === 'NotAllowedError' ||
        name === 'SecurityError' ||
        (name !== 'NotFoundError' && /permission|denied|not.?allowed|security/.test(searchable))
        ? 'permission-denied'
        : 'not-available';
}

function videoTrack(video: HTMLVideoElement): MediaStreamTrack | undefined {
    const stream = video.srcObject;
    return stream instanceof MediaStream ? stream.getVideoTracks()[0] : undefined;
}

function applyZoom(track: MediaStreamTrack | undefined, zoom: number): void {
    // A camera that refuses keeps its view, which is still scannable.
    void track
        ?.applyConstraints({ advanced: [{ zoom } as MediaTrackConstraintSet] })
        .catch(() => {});
}

// The zoom the person chose, kept while the app is open: issuing scans one unit
// per camera session, and each should not have to be zoomed again.
let chosenZoom: number | null = null;

/**
 * Scans one code: the camera stops on the first decode and `onScan` is awaited,
 * so a slow save can never see the same code twice.
 */
export function QrScanner({
    onScan,
    manualEntry = false,
}: {
    /**
     * Return `false` to keep scanning (e.g. the code didn't match anything) —
     * anything else, including no return value, is treated as handled.
     */
    onScan: (decodedValue: string) => void | boolean | Promise<void | boolean>;
    /** Show the inventory QR number fallback below the camera controls. */
    manualEntry?: boolean;
}) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const scanner = useRef<QrScannerLib | null>(null);
    const latestOnScan = useRef(onScan);
    const handling = useRef(false);
    const [cameras, setCameras] = useState<Camera[]>([]);
    const [cameraId, setCameraId] = useState('');
    const [cameraError, setCameraError] = useState<CameraErrorKind | null>(null);
    const [zoomRange, setZoomRange] = useState<ZoomRange | null>(null);
    const [zoom, setZoom] = useState(1);
    const [manualTypeNumber, setManualTypeNumber] = useState('');
    const [manualLabelNumber, setManualLabelNumber] = useState('');
    const [manualError, setManualError] = useState('');
    const [manualBusy, setManualBusy] = useState(false);

    useEffect(() => {
        latestOnScan.current = onScan;
    }, [onScan]);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        let active = true;

        const handleScan = async (decodedValue: string) => {
            // Frames already in flight can decode the same code again before
            // the camera has stopped.
            if (handling.current) return;
            handling.current = true;
            try {
                // Stop the camera outright (not just pausing the scan loop).
                await current.pause(true);
                const keepScanning = (await latestOnScan.current(decodedValue.trim())) === false;
                if (keepScanning && active) void current.start().catch(() => {});
            } finally {
                handling.current = false;
            }
        };

        // The browser's own BarcodeDetector where it exists, and a bundled
        // worker everywhere else, so decoding never blocks the UI thread. The
        // library draws the corner brackets and the outline over a found code
        // itself — the frame below only has to be the positioned parent.
        const current = new QrScannerLib(video, (result) => handleScan(result.data), {
            preferredCamera: 'environment',
            maxScansPerSecond: 12,
            highlightScanRegion: true,
            highlightCodeOutline: true,
            returnDetailedScanResult: true,
        });
        scanner.current = current;

        // Every new stream (first start, another camera, a restart) begins
        // unzoomed. Some phones report the capability a moment after playing.
        let retry = 0;
        const readZoom = () => {
            const track = videoTrack(video);
            const range = cameraZoomRange(track?.getCapabilities?.());
            setZoomRange(range);
            if (!range) return false;
            const next = zoomToApply(range, chosenZoom);
            setZoom(next);
            applyZoom(track, next);
            return true;
        };
        const onPlaying = () => {
            window.clearTimeout(retry);
            if (!readZoom()) retry = window.setTimeout(readZoom, 500);
        };
        video.addEventListener('playing', onPlaying);

        void current
            .start()
            .then(async () => {
                if (!active) return;
                setCameraId(videoTrack(video)?.getSettings().deviceId || '');
                // Device labels are only readable once camera permission has
                // been granted, so the list is read after the first start
                // rather than before it.
                const available = await QrScannerLib.listCameras(true).catch(() => []);
                if (active) setCameras(available);
            })
            .catch((error: unknown) => {
                if (active) setCameraError(cameraErrorKind(error));
            });

        return () => {
            active = false;
            scanner.current = null;
            window.clearTimeout(retry);
            video.removeEventListener('playing', onPlaying);
            current.destroy();
        };
    }, []);

    const selectCamera = async (nextCameraId: string) => {
        const current = scanner.current;
        if (!current) return;
        setCameraId(nextCameraId);
        setCameraError(null);
        // Another lens has its own range.
        chosenZoom = null;
        try {
            await current.setCamera(nextCameraId);
        } catch (error) {
            setCameraError(cameraErrorKind(error));
        }
    };

    const changeZoom = (next: number) => {
        chosenZoom = next;
        setZoom(next);
        const video = videoRef.current;
        if (video) applyZoom(videoTrack(video), next);
    };

    const submitManualEntry = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const typeNumber = manualTypeNumber.trim();
        const labelNumber = manualLabelNumber.trim();
        if (!/^\d+$/.test(typeNumber) || (labelNumber && !/^\d+$/.test(labelNumber))) {
            setManualError('Enter numbers only.');
            return;
        }
        setManualError('');
        setManualBusy(true);
        try {
            const value = labelNumber ? `${typeNumber}-${labelNumber}` : typeNumber;
            const handled = await onScan(value);
            if (handled !== false) {
                setManualTypeNumber('');
                setManualLabelNumber('');
            }
        } catch (error) {
            setManualError(error instanceof Error ? error.message : String(error));
        } finally {
            setManualBusy(false);
        }
    };

    return (
        <div className="grid gap-3">
            {/* Sized by the screen's height too, so the whole popup fits. */}
            <div className="relative mx-auto aspect-square w-full max-w-[42dvh] overflow-hidden rounded border bg-black">
                <video
                    ref={videoRef}
                    aria-label="Scan a QR code"
                    className="block h-full w-full object-cover"
                    muted
                    playsInline
                />
            </div>
            {zoomRange && !cameraError && (
                <label className="flex items-center gap-3 text-sm">
                    <span>Zoom</span>
                    <input
                        type="range"
                        className="min-h-8 min-w-0 flex-1 cursor-pointer accent-accent"
                        min={zoomRange.min}
                        max={zoomRange.max}
                        step={zoomRange.step}
                        value={zoom}
                        onChange={(event) => changeZoom(Number(event.target.value))}
                    />
                    <span className="w-10 text-right tabular-nums">
                        {zoomLabel(zoomRange, zoom)}
                    </span>
                </label>
            )}
            {cameraError ? (
                <div className="grid gap-1">
                    <Typography.Text type="danger" strong>
                        {cameraError === 'permission-denied'
                            ? 'Camera access was blocked.'
                            : 'No camera is available.'}
                    </Typography.Text>
                    <Typography.Text type="secondary">
                        {cameraError === 'permission-denied'
                            ? 'Allow the camera for this site in your browser settings, then open the scanner again.'
                            : 'Close the scanner and pick the inventory type from the list instead.'}
                    </Typography.Text>
                </div>
            ) : (
                cameras.length > 1 && (
                    <Select
                        aria-label="Camera"
                        value={cameraId}
                        options={[
                            // Names the dropdown, in place of a label above it.
                            { value: '', label: 'Camera', disabled: true },
                            ...cameras.map((camera, index) => ({
                                value: camera.id,
                                label: camera.label || `Camera ${index + 1}`,
                            })),
                        ]}
                        onChange={(value) => void selectCamera(value)}
                        className="w-full"
                    />
                )
            )}
            {manualEntry && (
                <form
                    className="grid gap-2"
                    onSubmit={submitManualEntry}
                    aria-label="Enter inventory QR numbers manually">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        <Input
                            className="inventory-qr-manual-input"
                            value={manualTypeNumber}
                            onChange={(event) => setManualTypeNumber(event.target.value)}
                            placeholder="00"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="off"
                            aria-label="Inventory type number"
                        />
                        <Typography.Text strong>-</Typography.Text>
                        <Input
                            className="inventory-qr-manual-input"
                            value={manualLabelNumber}
                            onChange={(event) => setManualLabelNumber(event.target.value)}
                            placeholder="00"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="off"
                            aria-label="Item number"
                        />
                        <Button
                            type="primary"
                            htmlType="submit"
                            loading={manualBusy}
                            disabled={!manualTypeNumber.trim() || manualBusy}>
                            Use numbers
                        </Button>
                    </div>
                    {manualError && <Typography.Text type="danger">{manualError}</Typography.Text>}
                </form>
            )}
        </div>
    );
}
