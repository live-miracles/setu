// Who is calling, from the Supabase user an access token belongs to. The sign-in is Google's, so the
// email used for the domain allowlist is the one Google verified. It is read from the Google sign-in
// itself, not from the account's `email`: a signed-in person can ask Supabase to change that one
// (supabase.auth.updateUser), and then it is no longer the address Google vouched for. A user who
// signed in some other way gives no email at all.
//
// Only erasable TypeScript syntax is used so Node, Deno and the bundler all read this as it is.

export interface AuthUser {
    identities?: { provider?: string; identity_data?: Record<string, unknown> | null }[] | null;
}

// The lowercase email Google verified for this person, or '' when there is none.
export function verifiedGoogleEmail(user: AuthUser | null | undefined): string {
    const google = (user?.identities ?? []).find(
        (identity) =>
            identity.provider === 'google' && identity.identity_data?.email_verified === true,
    );
    const email = google?.identity_data?.email;
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}
