import type { ReactNode } from 'react';
import { Button } from './kit';
import { Icon } from './icons';
import { Modal } from './overlay-kit';

export type QrPdfPickerOption = { key: string; title: ReactNode; count?: number };

const rowClass = 'flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-paper';

// A modal listing what can go on a QR sticker sheet, each with a checkbox and
// an "All" row on top, and a Download PDF button under the list.
export function QrPdfPicker({
    title,
    description,
    allLabel,
    options,
    picked,
    onPickedChange,
    stickerCount,
    busy,
    onDownload,
    close,
}: {
    title: string;
    description: string;
    allLabel: string;
    options: QrPdfPickerOption[];
    picked: string[];
    onPickedChange: (keys: string[]) => void;
    stickerCount: number;
    busy: boolean;
    onDownload: () => void;
    close: () => void;
}) {
    const allPicked = picked.length === options.length;
    return (
        <Modal title={title} close={close}>
            <p className="mb-3 mt-0 text-sm text-steel">{description}</p>
            <div className="overflow-hidden rounded-lg border border-line">
                <label className={`${rowClass} border-b border-line font-semibold`}>
                    <input
                        type="checkbox"
                        className="size-4 cursor-pointer accent-accent"
                        checked={allPicked}
                        ref={(element) => {
                            if (element) element.indeterminate = picked.length > 0 && !allPicked;
                        }}
                        onChange={(event) =>
                            onPickedChange(
                                event.target.checked ? options.map((option) => option.key) : [],
                            )
                        }
                    />
                    <span className="flex-1">{allLabel}</span>
                </label>
                <div className="max-h-[45dvh] divide-y divide-line overflow-y-auto">
                    {options.map((option) => (
                        <label key={option.key} className={rowClass}>
                            <input
                                type="checkbox"
                                className="size-4 cursor-pointer accent-accent"
                                checked={picked.includes(option.key)}
                                onChange={(event) =>
                                    onPickedChange(
                                        event.target.checked
                                            ? [...picked, option.key]
                                            : picked.filter((key) => key !== option.key),
                                    )
                                }
                            />
                            <span className="flex-1 text-sm">{option.title}</span>
                            {option.count != null && (
                                <span className="text-sm text-steel">{option.count}</span>
                            )}
                        </label>
                    ))}
                </div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
                <span className="whitespace-nowrap text-sm text-steel">
                    {stickerCount} unit{stickerCount === 1 ? '' : 's'}
                </span>
                <Button
                    type="primary"
                    icon={<Icon name="filePdf" />}
                    loading={busy}
                    disabled={!picked.length}
                    onClick={onDownload}>
                    Download PDF
                </Button>
            </div>
        </Modal>
    );
}
