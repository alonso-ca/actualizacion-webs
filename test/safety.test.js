import test from "node:test";
import assert from "node:assert/strict";
import { resolvePublicAddress, validateHttpUrl } from "../src/safety.js";

test("accepts public HTTP(S) URLs and removes fragments", () => {
  assert.equal(validateHttpUrl("https://example.com/news#today").toString(), "https://example.com/news");
  assert.equal(validateHttpUrl("http://example.com").protocol, "http:");
});

test("rejects non-web protocols, credentials, local names, and malformed values", () => {
  for (const value of [
    "file:///etc/passwd",
    "ftp://example.com/",
    "https://user:pass@example.com/",
    "http://localhost/",
    "http://anything.localhost/",
    "not a url",
    `https://${"a".repeat(2050)}.com`,
  ]) {
    assert.throws(() => validateHttpUrl(value));
  }
});

test("rejects non-public IP destinations without making a network request", async () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "::1", "fc00::1"]) {
    await assert.rejects(resolvePublicAddress(new URL(`http://${address.includes(":") ? `[${address}]` : address}`)));
  }
});

test("allows a public IP destination", async () => {
  assert.deepEqual(await resolvePublicAddress(new URL("http://8.8.8.8")), {
    address: "8.8.8.8",
    family: 4,
  });
});
