import { afterEach, describe, expect, it, vi } from "vitest";

import { clearLocalPasskey, defaultPasskeyLabel, deletePasskey, hasLocalPasskey, passkeysSupported, registerPasskey, signInWithPasskey } from "@/services/passkeys";

const post = vi.fn();
vi.mock("@/services/api", () => ({ api: { post: (...a: unknown[]) => post(...a), get: vi.fn(), delete: vi.fn() } }));

function setEnv(opts: { pkc: boolean; protocol: string }) {
  Object.defineProperty(window, "PublicKeyCredential", { value: opts.pkc ? function () {} : undefined, configurable: true });
  Object.defineProperty(window, "location", { value: { protocol: opts.protocol }, configurable: true });
}

describe("passkeysSupported", () => {
  const loc = window.location;
  afterEach(() => {
    Object.defineProperty(window, "location", { value: loc, configurable: true });
    Object.defineProperty(window, "PublicKeyCredential", { value: undefined, configurable: true });
  });
  it("needs PublicKeyCredential and https", () => {
    setEnv({ pkc: true, protocol: "https:" });
    expect(passkeysSupported()).toBe(true);
    setEnv({ pkc: true, protocol: "http:" });
    expect(passkeysSupported()).toBe(false);
    setEnv({ pkc: false, protocol: "https:" });
    expect(passkeysSupported()).toBe(false);
  });
});

describe("defaultPasskeyLabel", () => {
  it("derives from the user agent", () => {
    expect(defaultPasskeyLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17)")).toBe("iPhone");
    expect(defaultPasskeyLabel("Mozilla/5.0 (Linux; Android 14)")).toBe("Android");
  });
});

describe("registerPasskey", () => {
  it("sends the password for options, then the attestation with the label", async () => {
    const buf = (n: number) => new Uint8Array([n, n]).buffer;
    const create = vi.fn().mockResolvedValue({
      id: "AQE",
      type: "public-key",
      rawId: buf(1),
      response: { clientDataJSON: buf(2), attestationObject: buf(3), getTransports: () => ["internal"] },
    });
    Object.defineProperty(navigator, "credentials", { value: { create }, configurable: true });
    post.mockReset();
    post.mockResolvedValueOnce({
      data: {
        challenge_id: "cid",
        options: { challenge: "AQID", user: { id: "AQID", name: "u", displayName: "U" }, excludeCredentials: [{ id: "AQE", type: "public-key" }] },
      },
    });
    post.mockResolvedValueOnce({ data: { id: "p1", label: "iPhone", created_at: "x", last_used_at: null } });

    const out = await registerPasskey("Pw@12345", "iPhone");

    expect(post.mock.calls[0]).toEqual(["/auth/passkeys/register/options", { password: "Pw@12345" }]);
    const pk = create.mock.calls[0][0].publicKey;
    expect(pk.challenge).toBeInstanceOf(ArrayBuffer);
    expect(pk.user.id).toBeInstanceOf(ArrayBuffer);
    expect(post.mock.calls[1][0]).toBe("/auth/passkeys/register/verify");
    expect(post.mock.calls[1][1]).toMatchObject({ challenge_id: "cid", label: "iPhone", credential: { id: "AQE", rawId: "AQE" } });
    expect(out.id).toBe("p1");
    expect(pk.hints).toEqual(["client-device"]);
    expect(hasLocalPasskey()).toBe(true);
  });
});

describe("device flag and hints", () => {
  it("sign-in passes hints and userVerification required", async () => {
    const buf = new Uint8Array([1]).buffer;
    const get = vi.fn().mockResolvedValue({
      id: "AQE",
      type: "public-key",
      rawId: buf,
      response: { clientDataJSON: buf, authenticatorData: buf, signature: buf, userHandle: null },
    });
    Object.defineProperty(navigator, "credentials", { value: { get }, configurable: true });
    post.mockReset();
    post.mockResolvedValueOnce({ data: { challenge_id: "c", options: { challenge: "AQID" } } });
    post.mockResolvedValueOnce({ data: { access_token: "t" } });
    await signInWithPasskey();
    expect(get.mock.calls[0][0].publicKey).toMatchObject({ hints: ["client-device"], userVerification: "required" });
  });

  it("delete clears the flag only for the matching passkey id", async () => {
    localStorage.setItem("passkey.registeredHere", "p1");
    await deletePasskey("other");
    expect(hasLocalPasskey()).toBe(true);
    await deletePasskey("p1");
    expect(hasLocalPasskey()).toBe(false);
  });

  it("clearLocalPasskey() without id clears (revoke-all)", () => {
    localStorage.setItem("passkey.registeredHere", "p1");
    clearLocalPasskey();
    expect(hasLocalPasskey()).toBe(false);
  });
});
