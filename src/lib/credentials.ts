/**
 * Recognizes CCU credentials that were stored in plain text.
 *
 * `username` and `password` are listed in `encryptedNative`: the admin encrypts them on save and
 * js-controller decrypts them into `this.config` on start. Values without the AES prefix are run
 * through the legacy XOR scheme, which is right for credentials stored by the 5.x dialog
 * (`index_m.html` encrypted them with XOR), but turns a plain value into garbage. Plain values were
 * written by the 6.x dialog: json-config only encrypts attributes listed in `encryptedNative`, and
 * `"encrypted": true` on the field had no effect (issue #813).
 */

/** Prefix of a value that js-controller or the admin encrypted with AES-192-CBC */
const AES_PREFIX = '$/aes-192-cbc:';

/** Characters that cannot be typed into an input field, but that the XOR scheme produces all the time */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/** The credentials of the CCU */
export interface Credentials {
    username: string;
    password: string;
}

const KEYS: (keyof Credentials)[] = ['username', 'password'];

/**
 * Returns the credentials to use if at least one of them was stored in plain text, otherwise `null`.
 *
 * A stored value counts as plain text if it has no control characters while js-controller's decrypted
 * value has some: XOR with the hex secret turns digits and most lower case letters into control
 * characters, and nobody can type those into the password field. A value is encrypted for sure if it
 * carries the AES prefix or control characters itself. Both credentials are saved by the same dialog,
 * so once one of them is plain text, a value that looks fine either way is taken as plain text, too.
 *
 * @param stored the values as they are stored in `native` of the instance object
 * @param decrypted the values as js-controller decrypted them into `this.config`
 */
export function detectPlainTextCredentials(
    stored: Partial<Record<keyof Credentials, unknown>> | undefined,
    decrypted: Credentials,
): Credentials | null {
    const result: Credentials = { ...decrypted };
    let found = false;

    for (const key of KEYS) {
        const value = stored?.[key];
        if (typeof value !== 'string' || !value || value.startsWith(AES_PREFIX) || CONTROL_CHARS.test(value)) {
            // empty or encrypted: js-controller decrypted it correctly
            continue;
        }
        if (CONTROL_CHARS.test(decrypted[key] || '')) {
            found = true;
        }
        result[key] = value;
    }

    return found ? result : null;
}
