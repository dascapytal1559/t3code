import { describe, expect, it } from "vite-plus/test";

import * as Schema from "effect/Schema";

import { ConfirmRequestUrl } from "./confirmRequest.ts";
import { secretRequestPageUrl } from "./secretRequest.ts";

describe("secretRequestPageUrl", () => {
  it("opens only http and https pages", () => {
    expect(secretRequestPageUrl("https://accounts.google.com/o/oauth2/auth?x=1")?.host).toBe(
      "accounts.google.com",
    );
    expect(secretRequestPageUrl("javascript:alert(1)")).toBeNull();
    expect(secretRequestPageUrl("https://?state=x")).toBeNull();
    expect(secretRequestPageUrl("not a url")).toBeNull();
  });
});

it("a confirm card reaches only the archive's confirm addresses", () => {
  const reaches = Schema.is(ConfirmRequestUrl);
  expect(reaches("http://127.0.0.1:4650/life-archive/api/m/mail/sends/7")).toBe(true);
  expect(reaches("http://127.0.0.1:4650/life-archive/api/m/mail/devices")).toBe(true);
  expect(reaches("http://127.0.0.1:4650/life-archive/api/m/mail/sends/../drafts")).toBe(false);
  expect(reaches("http://127.0.0.1:4650/life-archive/api/m/mail/sends/7/confirm")).toBe(false);
  expect(reaches("http://a@127.0.0.1/life-archive/api/m/mail/sends/7")).toBe(false);
  expect(reaches("http://127.0.0.1/x?/life-archive/api/m/mail/sends/7")).toBe(false);
});
