import { api } from "@/services/api";

/** D48: passkey (WebAuthn) sign-in using the browser's native API. */

export type Passkey = { id: string; label: string; created_at: string; last_used_at: string | null };

/** Browser can do passkeys AND this is a secure https page (RP origin is https only). */
export function passkeysSupported(): boolean {
  try {
    return typeof window !== "undefined" && !!window.PublicKeyCredential && window.location.protocol === "https:";
  } catch {
    return false;
  }
}

const LOCAL_FLAG = "passkey.registeredHere";

/** Per-device flag: this browser registered a passkey (value = its server id).
 *  Only a UI hint so the login page can avoid iOS's confusing "no passkeys"
 *  sheet; never trusted for security. All access is guarded (private mode etc.). */
export function hasLocalPasskey(): boolean {
  try {
    return !!localStorage.getItem(LOCAL_FLAG);
  } catch {
    return false;
  }
}

function setLocalPasskey(id: string): void {
  try {
    localStorage.setItem(LOCAL_FLAG, id);
  } catch {
    /* ignore */
  }
}

/** Clears the flag; with an id, only when it is the passkey registered here. */
export function clearLocalPasskey(id?: string): void {
  try {
    if (id === undefined || localStorage.getItem(LOCAL_FLAG) === id) localStorage.removeItem(LOCAL_FLAG);
  } catch {
    /* ignore */
  }
}

// Ask for the device's own authenticator (Face ID / fingerprint). `hints` is
// ignored by browsers that do not know it. The OS may still offer other
// options (QR code, security key); we cannot fully disable them.
const DEVICE_HINTS = ["client-device"];

export async function fetchPasskeyStatus(): Promise<boolean> {
  try {
    const resp = await api.get<{ enabled: boolean }>("/auth/passkeys/status");
    return resp.data.enabled === true;
  } catch {
    return false;
  }
}

function fromB64url(value: string): ArrayBuffer {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function toB64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type Descriptor = { id: string; type: string; transports?: string[] };
type CreationJson = {
  challenge: string;
  user: { id: string; name: string; displayName: string };
  excludeCredentials?: Descriptor[];
  [k: string]: unknown;
};
type RequestJson = { challenge: string; allowCredentials?: Descriptor[]; [k: string]: unknown };

function creationOptions(o: CreationJson): PublicKeyCredentialCreationOptions {
  return {
    ...o,
    challenge: fromB64url(o.challenge),
    user: { ...o.user, id: fromB64url(o.user.id) },
    excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: fromB64url(c.id) })),
  } as unknown as PublicKeyCredentialCreationOptions;
}

function requestOptions(o: RequestJson): PublicKeyCredentialRequestOptions {
  return {
    ...o,
    challenge: fromB64url(o.challenge),
    allowCredentials: (o.allowCredentials ?? []).map((c) => ({ ...c, id: fromB64url(c.id) })),
  } as unknown as PublicKeyCredentialRequestOptions;
}

/** Default label for a new passkey, from the user agent (e.g. "iPhone", "Android", "Windows"). */
export function defaultPasskeyLabel(ua: string = typeof navigator !== "undefined" ? navigator.userAgent : ""): string {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Macintosh|Mac OS/i.test(ua)) return "Mac";
  if (/Linux/i.test(ua)) return "Linux";
  return "อุปกรณ์นี้";
}

/** Full passkey sign-in; returns the access token (refresh cookie is set by the server). */
export async function signInWithPasskey(): Promise<{ access_token: string }> {
  const opts = await api.post<{ challenge_id: string; options: RequestJson }>("/auth/passkeys/login/options");
  const cred = (await navigator.credentials.get({
    publicKey: { ...requestOptions(opts.data.options), userVerification: "required", hints: DEVICE_HINTS } as PublicKeyCredentialRequestOptions,
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("passkey cancelled");
  const r = cred.response as AuthenticatorAssertionResponse;
  const resp = await api.post<{ access_token: string }>("/auth/passkeys/login/verify", {
    challenge_id: opts.data.challenge_id,
    credential: {
      id: cred.id,
      rawId: toB64url(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: toB64url(r.clientDataJSON),
        authenticatorData: toB64url(r.authenticatorData),
        signature: toB64url(r.signature),
        userHandle: r.userHandle ? toB64url(r.userHandle) : null,
      },
    },
  });
  return resp.data;
}

/** Registers a passkey on this device. The password is re-checked by the server. */
export async function registerPasskey(password: string, label: string): Promise<Passkey> {
  const opts = await api.post<{ challenge_id: string; options: CreationJson }>("/auth/passkeys/register/options", {
    password,
  });
  const cred = (await navigator.credentials.create({
    publicKey: { ...creationOptions(opts.data.options), hints: DEVICE_HINTS } as PublicKeyCredentialCreationOptions,
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("passkey cancelled");
  const r = cred.response as AuthenticatorAttestationResponse;
  const resp = await api.post<Passkey>("/auth/passkeys/register/verify", {
    challenge_id: opts.data.challenge_id,
    label,
    credential: {
      id: cred.id,
      rawId: toB64url(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: toB64url(r.clientDataJSON),
        attestationObject: toB64url(r.attestationObject),
        transports: typeof r.getTransports === "function" ? r.getTransports() : [],
      },
    },
  });
  setLocalPasskey(resp.data.id);
  return resp.data;
}

export async function listPasskeys(): Promise<Passkey[]> {
  return (await api.get<Passkey[]>("/auth/passkeys")).data;
}

export async function deletePasskey(id: string): Promise<void> {
  await api.delete(`/auth/passkeys/${id}`);
  clearLocalPasskey(id);
}
