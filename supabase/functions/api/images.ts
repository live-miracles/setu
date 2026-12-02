import { type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { currentWriter, requireNonEmpty, result, type Row } from './core.ts';
import { canEditRequest, isAdminRole } from '../_shared/request-policy.ts';
import { isPartyOfRequest } from './requests.ts';

const ALLOWED_IMAGE_MIME_TYPES = ['image/avif', 'image/jpeg', 'image/png', 'image/webp'];
const IMAGE_BUCKET = 'request-images';
// How many unused photos one upload call removes. Photos only become unused
// through uploads (a replaced photo, a form never saved), so a few per upload
// keeps the bucket clear without a scheduled job.
const UNUSED_IMAGE_BATCH = 20;

// Removes photos that nothing refers to any more (see list_orphan_images for what
// counts as unused). Best effort: a failure here must never block an upload.
async function removeUnusedImages(admin: SupabaseClient): Promise<void> {
    try {
        const names = result(
            await admin.rpc('list_orphan_images', { p_limit: UNUSED_IMAGE_BATCH }),
        ) as string[];
        if (!names.length) return;
        const { error } = await admin.storage.from(IMAGE_BUCKET).remove(names);
        if (error) console.error(`Could not remove unused images: ${error.message}`);
    } catch (error) {
        console.error(`Could not remove unused images: ${String(error)}`);
    }
}

// Images live in a public bucket. The object path is still random and uploads
// and deletes remain behind this trusted Edge Function, while reads use a
// stable URL so browsers and Supabase's CDN can cache the asset. This is an
// intentional design decision (non-sensitive images only); see
// docs/security-review.md, "Public delivery of operational images".
export async function createImageUploadUrl(
    client: SupabaseClient,
    admin: SupabaseClient,
    userId: string,
    fileName: string,
    mimeType: string,
    targetType: string,
    targetId: string,
): Promise<Row> {
    if (ALLOWED_IMAGE_MIME_TYPES.indexOf(mimeType) === -1)
        throw new Error('That file type is not supported.');
    requireNonEmpty(fileName, 'A file name is required.');
    const target = requireNonEmpty(targetId, 'An image target is required.');
    const actor = await currentWriter(client, userId);
    if (targetType === 'inventory_type') {
        if (!isAdminRole(actor.role)) throw new Error('Administrator access is required.');
        result(await admin.from('inventory_types').select('id').eq('id', target).single());
    } else if (targetType === 'inventory_request') {
        const [requestRes, participantsRes] = await Promise.all([
            admin
                .from('inventory_requests')
                .select('requester_id, status, lead_email')
                .eq('id', target)
                .single(),
            admin
                .from('inventory_request_participants')
                .select('profile_id, external_email')
                .eq('request_id', target),
        ]);
        const request = result(requestRes) as Row;
        const participants = result(participantsRes) as Row[];
        const isParty = isPartyOfRequest(actor, request, participants);
        if (!canEditRequest({ status: request.status, isParty, role: actor.role })) {
            throw new Error('You are not allowed to update this request image.');
        }
    } else {
        throw new Error('That image target is not supported.');
    }
    // At most 30 uploads an hour and 200 a day for each member.
    const reservation = await admin.rpc('reserve_image_upload', { p_user_id: userId });
    if (reservation.error) throw new Error(reservation.error.message);
    const extension = mimeType.split('/')[1] || 'jpg';
    const path = `${userId}/${targetType}/${target}/${crypto.randomUUID()}.${extension}`;
    const { data, error } = await admin.storage.from(IMAGE_BUCKET).createSignedUploadUrl(path);
    if (error) throw new Error(error.message);
    await removeUnusedImages(admin);
    return { path, token: data.token };
}
