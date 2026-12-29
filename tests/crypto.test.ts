import { createHash, randomBytes as nodeRandomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getVaultKeyHash } from "../src/storage/secretCredentialStore";
import {
  base64UrlEncode,
  bytesToHex,
  randomBytes,
  sha256,
  sha256Hex,
} from "../src/util/crypto";

function nodeSha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

describe("platform-neutral crypto (no node:crypto in plugin bundle)", () => {
  it("matches NIST SHA-256 test vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(
      sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  it("is byte-identical to node:crypto across padding boundaries, unicode and large inputs", () => {
    const lengths = [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 70_000];
    for (const len of lengths) {
      const data = new Uint8Array(nodeRandomBytes(len));
      expect(bytesToHex(sha256(data))).toBe(nodeSha256Hex(data));
    }
    for (const text of ["通义听悟 QwenNote", "vault-🚀-id", "default-vault"]) {
      expect(sha256Hex(text)).toBe(nodeSha256Hex(text));
    }
  });

  it("keeps secret-storage key derivation identical to the previous node:crypto implementation (desktop backwards compatibility)", () => {
    for (const identity of ["test-vault-id-123", "My Vault", "", "库-🚀"]) {
      const expected = createHash("sha256")
        .update(identity || "default-vault")
        .digest("hex")
        .slice(0, 12);
      expect(getVaultKeyHash(identity)).toBe(expected);
    }
  });

  it("base64url-encodes like Buffer base64url", () => {
    for (const len of [0, 1, 2, 3, 31, 32, 33]) {
      const data = new Uint8Array(nodeRandomBytes(len));
      expect(base64UrlEncode(data)).toBe(Buffer.from(data).toString("base64url"));
    }
  });

  it("produces secure random bytes of the requested length via Web Crypto", () => {
    const a = randomBytes(32);
    const b = randomBytes(32);
    expect(a).toHaveLength(32);
    expect(bytesToHex(a)).not.toBe(bytesToHex(b));
  });
});
