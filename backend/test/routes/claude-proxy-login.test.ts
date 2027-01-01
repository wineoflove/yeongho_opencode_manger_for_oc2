import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyFixture } from "../helpers/claude-proxy-management";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const accountId = "aa47ac1b75dc0765";
const otherAccountId = "bb47ac1b75dc0765";
const authId = "accounts/claude-work.json";
const account = {
  id: authId, auth_index: accountId, provider: "claude", name: "claude-work.json",
  source: "file", account_type: "oauth", disabled: false, unavailable: false, success: 1, failed: 0,
};

function reloginFixture(entry = account, target = authId) {
  const fixture = proxyFixture();
  fixture.wire
    .mockResolvedValueOnce(Response.json({ observed_at: "2026-12-14T11:39:57Z", files: [entry] }))
    .mockResolvedValueOnce(Response.json({
      status: "ok", state: "targeted-state", url: `https://${entry.provider === "codex" ? "auth.openai.com" : "claude.ai"}/authorize`,
      target_auth_id: target,
    }));
  return fixture;
}

const reloginStart = { provider: "claude", accountId };
const reloginComplete = {
  ...reloginStart,
  state: "targeted-state",
  redirectUrl: "http://localhost:54545/callback?state=targeted-state&code=abc",
};

describe("account-targeted OAuth at the HTTP boundary", () => {
  it.each(["claude", "openai"] as const)("binds %s to the exact index and confirms runtime adoption", async (provider) => {
    vi.useFakeTimers();
    const upstream = provider === "claude" ? "claude" : "codex";
    const { request, wire } = reloginFixture({ ...account, provider: upstream });
    const started = await request("logins", { provider, accountId });
    expect(started.status).toBe(200);
    expect(await started.json()).toEqual({
      provider, state: "targeted-state", expiresAt: new Date(Date.now() + 300000).toISOString(),
      url: `https://${provider === "claude" ? "claude.ai" : "auth.openai.com"}/authorize`,
    });
    expect(wire).toHaveBeenNthCalledWith(2, new URL("http://127.0.0.1:1/v8/management/oauth/auth-url"),
      expect.objectContaining({ method: "POST", body: JSON.stringify({ provider: upstream, auth_index: accountId }) }));
    wire
      .mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockResolvedValueOnce(Response.json({ status: "wait" }))
      .mockResolvedValueOnce(Response.json({ status: "ok", auth_id: authId, saved: true, adopted: false }))
      .mockResolvedValueOnce(Response.json({ status: "ok", auth_id: authId, saved: true, adopted: true, requires_sign_in: false }));
    const path = provider === "claude" ? "/callback" : "/auth/callback";
    const complete = {
      ...reloginComplete, provider, redirectUrl: `http://localhost${path}?state=targeted-state&code=abc`,
    };
    const pending = request("logins/complete", complete);
    await vi.advanceTimersByTimeAsync(3);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(wire).toHaveBeenNthCalledWith(3, new URL("http://127.0.0.1:1/v8/management/oauth/callback"), expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ provider: upstream, state: "targeted-state", code: "abc" }),
    }));
    expect(wire).toHaveBeenCalledTimes(6);
    expect(wire).toHaveBeenLastCalledWith(new URL("http://127.0.0.1:1/v8/management/oauth/status?state=targeted-state"), expect.anything());
    expect((await request("logins/complete", complete)).status).toBe(409);
    expect(wire).toHaveBeenCalledTimes(6);
  });

  it.each([
    [{ ...account, account_type: "api_key" }, authId, "RELOGIN_UNSUPPORTED", 1],
    [{ ...account, source: "memory" }, authId, "RELOGIN_UNSUPPORTED", 1],
    [{ ...account, provider: "codex" }, authId, "ACCOUNT_NOT_FOUND", 1],
    [{ ...account, auth_index: otherAccountId }, authId, "ACCOUNT_NOT_FOUND", 1],
    [account, "other.json", "INVALID_RESPONSE", 2],
  ] as const)("fails closed for an unsupported or mismatched target: %s", async (entry, target, code, calls) => {
    const { request, wire } = reloginFixture(entry, target);
    const response = await request("logins", reloginStart);
    expect(await response.json()).toEqual({ code });
    expect(wire).toHaveBeenCalledTimes(calls);
  });

  it("does not submit a targeted state against another row or the add flow", async () => {
    const { request, wire } = reloginFixture();
    expect((await request("logins", reloginStart)).status).toBe(200);
    for (const accountId of [otherAccountId, undefined]) {
      const response = await request("logins/complete", { ...reloginComplete, accountId });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ code: "RELOGIN_ACCOUNT_MISMATCH" });
    }
    expect(wire).toHaveBeenCalledTimes(2);
  });

  it("rejects unknown and expired re-login states without sending the code", async () => {
    vi.useFakeTimers();
    const { request, wire } = reloginFixture();
    expect((await request("logins/complete", reloginComplete)).status).toBe(409);
    expect(wire).not.toHaveBeenCalled();
    expect((await request("logins", reloginStart)).status).toBe(200);
    vi.setSystemTime(Date.now() + 300000);
    const expired = await request("logins/complete", reloginComplete);
    expect(await expired.json()).toEqual({ code: "LOGIN_EXPIRED" });
    expect(wire).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ status: "error", error: "Authenticated account does not match target credential" }, "RELOGIN_ACCOUNT_MISMATCH"],
    [{ status: "error", error: "private upstream detail" }, "LOGIN_FAILED"],
    [{ status: "ok" }, "RELOGIN_NOT_CONFIRMED"],
    [{ status: "ok", auth_id: "other.json", saved: true, adopted: true, requires_sign_in: false }, "RELOGIN_NOT_CONFIRMED"],
    [{ status: "ok", auth_id: authId, saved: true, adopted: true, requires_sign_in: true }, "RELOGIN_NOT_CONFIRMED"],
  ] as const)("does not report unconfirmed or rejected outcomes as a successful sign-in", async (outcome, code) => {
    const { request, wire } = reloginFixture();
    expect((await request("logins", reloginStart)).status).toBe(200);
    wire.mockResolvedValueOnce(Response.json({ status: "ok" })).mockResolvedValueOnce(Response.json(outcome));
    const response = await request("logins/complete", reloginComplete);
    expect(response.status).not.toBe(200);
    expect(await response.json()).toEqual({ code });
    expect(wire).toHaveBeenCalledTimes(4);
  });

  it("keeps a saved targeted credential pending until runtime adoption", async () => {
    vi.useFakeTimers();
    const { request, wire } = reloginFixture();
    expect((await request("logins", reloginStart)).status).toBe(200);
    wire.mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockImplementation(async () => Response.json({
        status: "ok", auth_id: authId, saved: true, adopted: false,
        adoption_error: "private runtime detail",
      }));
    const pending = request("logins/complete", reloginComplete);
    await vi.advanceTimersByTimeAsync(11);
    const response = await pending;
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ code: "LOGIN_PENDING" });
  });
});

describe("proxy OAuth at the HTTP boundary", () => {
  it.each(["claude", "openai"] as const)(
    "starts %s login with a validated authorization URL",
    async (provider) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-16T00:00:00Z"));
      const { request, wire } = proxyFixture();
      const host = provider === "claude" ? "claude.ai" : "auth.openai.com";
      wire.mockResolvedValue(
        Response.json({
          status: "ok",
          state: "pending-state",
          url: `https://${host}/authorize`,
        }),
      );
      const response = await request("logins", { provider });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        provider,
        state: "pending-state",
        url: `https://${host}/authorize`,
        expiresAt: "2026-11-16T00:05:00.000Z",
      });
      expect(wire).toHaveBeenCalledWith(
        new URL(
          `http://127.0.0.1:1/v8/management/oauth/auth-url?provider=${provider === "claude" ? "claude" : "codex"}`,
        ),
        expect.objectContaining({
          method: "GET",
          redirect: "error",
          headers: expect.objectContaining({
            authorization: "Bearer test-key",
          }),
          signal: expect.any(AbortSignal),
        }),
      );
    },
  );

  it.each([
    "http://claude.ai/auth",
    "https://claude.ai.evil.test/auth",
    "https://auth.openai.com/auth",
    "broken",
  ])("rejects an unsafe Claude authorization URL: %s", async (url) => {
    const { request, wire } = proxyFixture();
    wire.mockResolvedValue(Response.json({ status: "ok", state: "s", url }));
    const response = await request("logins", { provider: "claude" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: "INVALID_RESPONSE" });
  });

  it.each(["claude", "openai"] as const)(
    "completes %s login and polls until saved and adopted",
    async (provider) => {
      vi.useFakeTimers();
      const { request, wire } = proxyFixture();
      wire
        .mockResolvedValueOnce(Response.json({ status: "ok" }))
        .mockResolvedValueOnce(Response.json({ status: "wait" }))
        .mockResolvedValueOnce(Response.json({ status: "ok", auth_id: "new-account.json", saved: true, adopted: false }))
        .mockResolvedValueOnce(Response.json({ status: "ok", auth_id: "new-account.json", saved: true, adopted: true, requires_sign_in: false }));
      const path = provider === "claude" ? "/callback" : "/auth/callback";
      const pending = request("logins/complete", {
        provider,
        state: "s",
        redirectUrl: `http://localhost:1455${path}?state=s&code=abc${provider === "claude" ? "%23fragment" : ""}`,
      });
      await vi.advanceTimersByTimeAsync(3);
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
      expect(wire).toHaveBeenNthCalledWith(
        1,
        new URL("http://127.0.0.1:1/v8/management/oauth/callback"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            provider: provider === "claude" ? "claude" : "codex",
            state: "s",
            code: "abc",
          }),
        }),
      );
      expect(wire).toHaveBeenNthCalledWith(
        4,
        new URL("http://127.0.0.1:1/v8/management/oauth/status?state=s"),
        expect.anything(),
      );
      expect(wire).toHaveBeenCalledTimes(4);
    },
  );

  it.each([
    { status: "ok" },
    { status: "ok", auth_id: "", saved: true, adopted: true, requires_sign_in: false },
    { status: "ok", auth_id: "new-account.json", saved: false, adopted: true, requires_sign_in: false },
    { status: "ok", auth_id: "new-account.json", saved: true, adopted: true, requires_sign_in: true },
    { status: "ok", auth_id: "new-account.json", saved: true, adopted: true },
  ])("rejects unconfirmed v8 new-login success without exposing credential details", async (outcome) => {
    const { request, wire } = proxyFixture();
    wire.mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockResolvedValueOnce(Response.json({ ...outcome, adoption_error: "private detail" }));
    const response = await request("logins/complete", {
      provider: "openai", state: "s",
      redirectUrl: "http://127.0.0.1/auth/callback?state=s&code=a",
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: "LOGIN_FAILED" });
    expect(wire).toHaveBeenCalledTimes(2);
  });

  it("does not report saved but unadopted new credentials as available", async () => {
    vi.useFakeTimers();
    const { request, wire } = proxyFixture();
    wire.mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockImplementation(async () => Response.json({
        status: "ok", auth_id: "new-account.json", saved: true, adopted: false,
        adoption_error: "private runtime detail",
      }));
    const pending = request("logins/complete", {
      provider: "openai", state: "s",
      redirectUrl: "http://127.0.0.1/auth/callback?state=s&code=a",
    });
    await vi.advanceTimersByTimeAsync(11);
    const response = await pending;
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ code: "LOGIN_PENDING" });
  });

  it.each([
    ["https://localhost/callback?state=s&code=a", "INVALID_REDIRECT"],
    ["http://evil.test/callback?state=s&code=a", "INVALID_REDIRECT"],
    ["http://localhost/auth/callback?state=s&code=a", "INVALID_REDIRECT"],
    ["http://localhost/callback?state=wrong&code=a", "INVALID_REDIRECT"],
    ["http://localhost/callback?state=s", "INVALID_REDIRECT"],
    ["http://localhost/callback?state=s&code=%23fragment", "INVALID_REDIRECT"],
    ["not-a-url", "INVALID_REDIRECT"],
    ["http://localhost/callback?error=access_denied&state=s", "LOGIN_DENIED"],
  ])("rejects invalid callback %s", async (redirectUrl, code) => {
    const { request, wire } = proxyFixture();
    const response = await request("logins/complete", {
      provider: "claude",
      state: "s",
      redirectUrl,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code });
    expect(wire).not.toHaveBeenCalled();
  });

  it.each([404, 409])(
    "maps expired callback HTTP %i to LOGIN_EXPIRED",
    async (status) => {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValue(Response.json({ error: "private" }, { status }));
      const response = await request("logins/complete", {
        provider: "openai",
        state: "s",
        redirectUrl: "http://127.0.0.1/auth/callback?state=s&code=a",
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ code: "LOGIN_EXPIRED" });
      expect(wire).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["error", "wait"])(
    "maps poll status %s without leaking upstream errors",
    async (status) => {
      vi.useFakeTimers();
      const { request, wire } = proxyFixture();
      wire
        .mockResolvedValueOnce(Response.json({ status: "ok" }))
        .mockImplementation(async () =>
          Response.json({ status, error: "private" }),
        );
      const pending = request("logins/complete", {
        provider: "openai",
        state: "s",
        redirectUrl: "http://127.0.0.1/auth/callback?state=s&code=a",
      });
      await vi.advanceTimersByTimeAsync(11);
      const response = await pending;
      expect(response.status).toBe(status === "error" ? 502 : 504);
      expect(await response.json()).toEqual({
        code: status === "error" ? "LOGIN_FAILED" : "LOGIN_PENDING",
      });
    },
  );
});
