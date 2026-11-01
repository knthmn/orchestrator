import { describe, expect, it } from "vite-plus/test";

import { checkHost, isPublicAddress } from "@/server/triggers/hosts";

describe("trigger hosts", () => {
  it("accepts public host names and refuses internal ones", () => {
    expect(checkHost(" API.GitHub.com ")).toBe("api.github.com");
    for (const host of [
      "localhost",
      "intranet",
      "printer.local",
      "db.internal",
      "10.0.0.1",
      "https://x.com",
    ]) {
      expect(checkHost(host)).toBeUndefined();
    }
  });

  it("knows private and local addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "64:ff9b::a9fe:a9fe",
      "2002:a00:1::1",
      "::10.0.0.1",
    ]) {
      expect(isPublicAddress(address)).toBe(false);
    }
    expect(isPublicAddress("140.82.112.3")).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
  });
});
