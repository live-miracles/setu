import { type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { requireAdmin, result, type Row } from './core.ts';
import { SIGN_IN_BLOCKED_BAN } from './settings.ts';

// The trash bin (migration 20261203000000_trash_bin.sql). Deleted inventory
// types, inventory labels, users, departments and requests are kept here for this many days,
// then purge_trash() removes them. Only administrators see or restore them.
export const TRASH_RETENTION_DAYS = 30;
const MAX_TRASH_ROWS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function listTrash(
    client: SupabaseClient,
    admin: SupabaseClient,
    userId: string,
): Promise<Row[]> {
    await requireAdmin(client, userId);
    // The snapshot itself stays on the server; the list only needs labels.
    const rows = result(
        await admin
            .from('trash')
            .select('id, kind, record_id, name, detail, deleted_by, deleted_at')
            .order('deleted_at', { ascending: false })
            .limit(MAX_TRASH_ROWS),
    ) as Row[];
    const actorIds = [...new Set(rows.map((row) => row.deleted_by).filter(Boolean))];
    const actors = actorIds.length
        ? (result(await admin.from('profiles').select('id, name').in('id', actorIds)) as Row[])
        : [];
    const actorNames = new Map(actors.map((actor) => [actor.id, actor.name]));
    return rows.map((row) => ({
        Id: row.id,
        Kind: row.kind,
        RecordId: row.record_id,
        Name: row.name,
        Detail: row.detail,
        DeletedAt: row.deleted_at,
        DeletedByName: actorNames.get(row.deleted_by) || '',
        PurgeAt: new Date(
            new Date(row.deleted_at).getTime() + TRASH_RETENTION_DAYS * DAY_MS,
        ).toISOString(),
    }));
}

// Puts the item back where it was and removes it from the trash.
export async function restoreFromTrash(
    client: SupabaseClient,
    admin: SupabaseClient,
    userId: string,
    trashId: string,
): Promise<{ kind: string; recordId: string }> {
    await requireAdmin(client, userId);
    const entry = result(
        await admin
            .from('trash')
            .select('id, kind, record_id, snapshot')
            .eq('id', trashId)
            .maybeSingle(),
    ) as Row | null;
    if (!entry) throw new Error('This item is no longer in the trash.');
    if (entry.kind === 'user') return restoreUser(admin, entry);
    return result(await admin.rpc('restore_from_trash', { p_trash_id: trashId })) as {
        kind: string;
        recordId: string;
    };
}

// The auth identity was deleted with the user, so it is recreated first with
// the same id (handle_new_user then adds a blank profile), and the database
// puts the saved profile back. If that fails the new identity is removed again.
async function restoreUser(
    admin: SupabaseClient,
    entry: Row,
): Promise<{ kind: string; recordId: string }> {
    const profile = entry.snapshot.profile as Row;
    const created = await admin.auth.admin.createUser({
        id: entry.record_id,
        email: profile.email,
        email_confirm: true,
        // An archived member, like one who has no work email yet, must stay unable to
        // sign in: the identity is recreated banned, as setUserArchived left it.
        ...(profile.sign_in_blocked || profile.archived_at
            ? { ban_duration: SIGN_IN_BLOCKED_BAN }
            : {}),
        user_metadata: { full_name: profile.name },
    });
    if (created.error || !created.data.user) {
        const message = created.error?.message || '';
        throw new Error(
            /already|exists|registered/i.test(message)
                ? 'A user with this email has signed in or been added again since, so this one cannot be restored.'
                : message || 'Unable to restore this user.',
        );
    }
    const restored = await admin.rpc('restore_user_from_trash', { p_trash_id: entry.id });
    if (restored.error) {
        await admin.auth.admin.deleteUser(entry.record_id);
        throw new Error(restored.error.message);
    }
    return { kind: 'user', recordId: entry.record_id };
}
