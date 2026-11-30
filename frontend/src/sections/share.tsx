import { useEffect, useState } from 'react';
import { Button, Typography } from '../ui/kit';
import { Icon } from '../ui/icons';
import { showErrorAlert } from '../ui/feedback';
import { pushToast } from '../ui/overlay-kit';
import { saveFile } from '../ui/save-file';
import { POSTER_HEIGHT, POSTER_WIDTH, drawSharePoster } from '../ui/share-poster';
import appLogo from '../../assets/logo.png';
import { Page } from './page';

// The app's own address, so a copy deployed elsewhere shares itself.
const appUrl = () => `${window.location.origin}/`;

async function renderPoster(url: string): Promise<Blob> {
    const QRCode = (await import('qrcode')).default;
    const logo = new Image();
    logo.src = appLogo;
    await logo.decode();
    const canvas = document.createElement('canvas');
    canvas.width = POSTER_WIDTH;
    canvas.height = POSTER_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot draw the QR poster.');
    drawSharePoster(ctx, {
        modules: QRCode.create(url, { errorCorrectionLevel: 'H' }).modules,
        logo,
        url,
    });
    return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('Could not create the image.'))),
            'image/png',
        ),
    );
}

// A QR code with the Setu logo that opens the app: print it, or show it on
// screen for someone to scan.
export function SharePage() {
    const url = appUrl();
    const [poster, setPoster] = useState<{ blob: Blob; src: string } | null>(null);

    useEffect(() => {
        let objectUrl = '';
        let cancelled = false;
        renderPoster(url)
            .then((blob) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                setPoster({ blob, src: objectUrl });
            })
            .catch(showErrorAlert);
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [url]);

    async function download() {
        if (!poster) return;
        try {
            await saveFile(
                new Uint8Array(await poster.blob.arrayBuffer()),
                'setu-qr-code.png',
                'image/png',
            );
        } catch (error) {
            showErrorAlert(error);
        }
    }

    async function copyLink() {
        try {
            await navigator.clipboard.writeText(url);
            pushToast({ kind: 'info', title: 'Link copied' }, 3000);
        } catch (error) {
            showErrorAlert(error);
        }
    }

    return (
        <Page title="Share Setu" className="print:[&_.app-page-heading]:hidden">
            <div className="print:hidden">
                <Typography.Paragraph type="secondary">
                    Anyone who scans this QR code with their phone camera opens Setu. Print it, or
                    show it on screen.
                </Typography.Paragraph>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="primary"
                        size="small"
                        icon={<Icon name="filePdf" />}
                        disabled={!poster}
                        onClick={() => window.print()}>
                        Print
                    </Button>
                    <Button
                        size="small"
                        icon={<Icon name="download" />}
                        disabled={!poster}
                        onClick={download}>
                        Download
                    </Button>
                    <Button size="small" onClick={copyLink}>
                        Copy link
                    </Button>
                </div>
            </div>
            <div className="flex justify-center">
                {poster ? (
                    <img
                        src={poster.src}
                        alt={`QR code that opens Setu at ${url}`}
                        width={POSTER_WIDTH}
                        height={POSTER_HEIGHT}
                        className="share-poster h-auto w-full max-w-[28rem] rounded-lg border border-line bg-white shadow-sm print:fixed print:inset-0 print:size-full print:max-w-none print:rounded-none print:border-0 print:object-contain print:shadow-none"
                    />
                ) : (
                    <div
                        className="aspect-[1654/2339] w-full max-w-[28rem] animate-pulse rounded-lg bg-line print:hidden"
                        aria-label="Loading"
                    />
                )}
            </div>
        </Page>
    );
}
