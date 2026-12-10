import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Input, Select } from '../ui/form-kit';
import { Button, Typography } from '../ui/kit';
import QrScannerLib from 'qr-scanner';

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

function streamCameraId(video: HTMLVideoElement): string {
    const stream = video.srcObject;
    if (!(stream instanceof MediaStream)) return '';
    return stream.getVideoTracks()[0]?.getSettings().deviceId || '';
}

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

        void current
            .start()
            .then(async () => {
                if (!active) return;
                setCameraId(streamCameraId(video));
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
            current.destroy();
        };
    }, []);

    const selectCamera = async (nextCameraId: string) => {
        const current = scanner.current;
        if (!current) return;
        setCameraId(nextCameraId);
        setCameraError(null);
        try {
            await current.setCamera(nextCameraId);
        } catch (error) {
            setCameraError(cameraErrorKind(error));
        }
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
            <div className="relative aspect-square w-full overflow-hidden rounded border bg-black">
                <video
                    ref={videoRef}
                    aria-label="Scan a QR code"
                    className="block h-full w-full object-cover"
                    muted
                    playsInline
                />
            </div>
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
                    <label className="grid gap-1">
                        <Typography.Text strong>Camera</Typography.Text>
                        <Select
                            value={cameraId || undefined}
                            placeholder="Select camera"
                            options={cameras.map((camera, index) => ({
                                value: camera.id,
                                label: camera.label || `Camera ${index + 1}`,
                            }))}
                            onChange={(value) => void selectCamera(value)}
                            className="w-full"
                        />
                    </label>
                )
            )}
            {manualEntry && (
                <form
                    className="grid gap-3"
                    onSubmit={submitManualEntry}
                    aria-label="Enter inventory QR numbers manually">
                    <div className="flex items-center justify-center gap-2">
                        <Input
                            size="large"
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
                            size="large"
                            className="inventory-qr-manual-input"
                            value={manualLabelNumber}
                            onChange={(event) => setManualLabelNumber(event.target.value)}
                            placeholder="00"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="off"
                            aria-label="Item number"
                        />
                    </div>
                    {manualError && <Typography.Text type="danger">{manualError}</Typography.Text>}
                    <Button
                        type="primary"
                        htmlType="submit"
                        loading={manualBusy}
                        disabled={!manualTypeNumber.trim() || manualBusy}
                        block>
                        Use numbers
                    </Button>
                </form>
            )}
        </div>
    );
}
