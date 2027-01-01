import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyFixture } from "../helpers/claude-proxy-management";

afterEach(() => vi.unstubAllGlobals());

describe("CLIProxyAPI v8.2.0 management contract", () => {
  it.each([
    ["claude", false],
    ["openai", false],
    ["claude", true],
    ["openai", true],
  ] as const)("runs %s login (targeted=%s) and single-account mutations without v0 fallback", async (provider, targeted) => {
    const { request, wire, app } = proxyFixture();
    const upstream = provider === "claude" ? "claude" : "codex";
    const host = provider === "claude" ? "claude.ai" : "auth.openai.com";
    const accountId = "0123456789abcdef";
    const name = "account & one.json";
    const credential = {
      id: name, name, auth_index: accountId, provider: upstream,
      source: "file", account_type: "oauth",
      disabled: false, unavailable: false, success: 2, failed: 0,
    };
    const sibling = {
      ...credential, id: "other.json", name: "other.json", auth_index: "fedcba9876543210",
    };
    let files = targeted ? [credential, sibling] : [sibling];
    let started = false;
    let submitted = false;
    const calls: string[] = [];

    wire.mockImplementation(async (input, options) => {
      const url = new URL(String(input));
      const method = options?.method ?? "GET";
      const operation = `${method} ${url.pathname}`;
      calls.push(operation);
      expect(options?.headers).toEqual({
        authorization: "Bearer test-key", "content-type": "application/json",
      });
      expect(options?.redirect).toBe("error");
      const body: unknown = options?.body === undefined ? undefined : JSON.parse(String(options.body));
      switch (operation) {
        case "GET /v8/management/credentials":
          expect(url.search).toBe("");
          return Response.json({ observed_at: "2027-01-01T00:00:00Z", files });
        case "GET /v8/management/oauth/auth-url":
        case "POST /v8/management/oauth/auth-url": {
          if (targeted) {
            expect(method).toBe("POST");
            expect(url.search).toBe("");
            expect(body).toEqual({ provider: upstream, auth_index: accountId });
          } else {
            expect(method).toBe("GET");
            expect([...url.searchParams]).toEqual([["provider", upstream]]);
            expect(body).toBeUndefined();
          }
          started = true;
          const startedResponse = {
            status: "ok", state: "v8-session", url: `https://${host}/authorize`,
          };
          return Response.json(targeted ? { ...startedResponse, target_auth_id: name } : startedResponse);
        }
        case "POST /v8/management/oauth/callback":
          expect(started).toBe(true);
          expect(body).toEqual({ provider: upstream, state: "v8-session", code: "fixture-code" });
          if (!targeted) files.push(credential);
          submitted = true;
          return Response.json({ status: "ok" });
        case "GET /v8/management/oauth/status":
          expect(submitted).toBe(true);
          expect([...url.searchParams]).toEqual([["state", "v8-session"]]);
          return Response.json({
            status: "ok", auth_id: name, saved: true, adopted: true,
            requires_sign_in: false, recovery_stage: "loaded", renewal_state: "awaiting_first_renewal",
          });
        case "PATCH /v8/management/credentials/status":
          expect(body).toEqual({ name, auth_index: accountId, disabled: true });
          files = files.map((entry) => entry.auth_index === accountId ? { ...entry, disabled: true } : entry);
          return Response.json({ status: "ok", disabled: true });
        case "DELETE /v8/management/credentials":
          expect([...url.searchParams]).toEqual([["name", name]]);
          expect(body).toBeUndefined();
          files = files.filter((entry) => entry.name !== name);
          return Response.json({ status: "ok" });
        default:
          return Response.json({ error: "retired or unsupported management route" }, { status: 404 });
      }
    });

    const login = targeted ? { provider, accountId } : { provider };
    expect((await request("logins", login)).status).toBe(200);
    const callback = provider === "claude" ? "/callback" : "/auth/callback";
    const completed = await request("logins/complete", {
      ...login, state: "v8-session",
      redirectUrl: `http://localhost${callback}?state=v8-session&code=fixture-code`,
    });
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({ status: "ok" });
    expect((await request(`accounts/${accountId}`, { enabled: false }, "PATCH")).status).toBe(200);
    expect(files.find((entry) => entry.auth_index === accountId)?.disabled).toBe(true);
    expect((await request(`accounts/${accountId}`, {}, "DELETE")).status).toBe(200);
    expect(files).toEqual([sibling]);
    const listed = await app.request("/api/providers/claude-proxy/accounts");
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      configured: true, accounts: [{ id: sibling.auth_index, provider, enabled: true }],
    });
    expect(calls).toEqual([
      ...(targeted ? ["GET /v8/management/credentials"] : []),
      `${targeted ? "POST" : "GET"} /v8/management/oauth/auth-url`,
      "POST /v8/management/oauth/callback",
      "GET /v8/management/oauth/status",
      "GET /v8/management/credentials",
      "PATCH /v8/management/credentials/status",
      "GET /v8/management/credentials",
      "DELETE /v8/management/credentials",
      "GET /v8/management/credentials",
    ]);
  });
});
