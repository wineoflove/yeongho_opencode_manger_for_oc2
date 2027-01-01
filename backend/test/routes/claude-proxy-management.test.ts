import { afterEach, describe, expect, it, vi } from "vitest";
import { createClaudeProxyRoutes } from "../../src/routes/claude-proxy";
import { proxyFixture } from "../helpers/claude-proxy-management";

const id = "0123456789abcdef";
const inventory = {
  observed_at: "2026-11-16T00:00:00Z",
  files: [
    {
      auth_index: id,
      provider: "codex",
      name: "a & b.json",
      source: "file",
      disabled: false,
      unavailable: false,
      success: 3,
      failed: 1,
    },
  ],
};
afterEach(() => vi.unstubAllGlobals());

describe("proxy account mutations at the HTTP boundary", () => {
  it.each([true, false])(
    "updates enabled=%s using the resolved filename and index",
    async (enabled) => {
      const { request, wire } = proxyFixture();
      wire
        .mockResolvedValueOnce(Response.json(inventory))
        .mockResolvedValueOnce(Response.json({ status: "ok", disabled: !enabled }));
      const response = await request(`accounts/${id}`, { enabled }, "PATCH");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
      expect(wire).toHaveBeenLastCalledWith(
        new URL("http://127.0.0.1:1/v8/management/credentials/status"),
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({
            name: "a & b.json",
            auth_index: id,
            disabled: !enabled,
          }),
        }),
      );
    },
  );

  it("deletes only the resolved name using an encoded query", async () => {
    const { request, wire } = proxyFixture();
    wire
      .mockResolvedValueOnce(Response.json(inventory))
      .mockResolvedValueOnce(Response.json({ status: "ok" }));
    const response = await request(`accounts/${id}`, {}, "DELETE");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(wire).toHaveBeenLastCalledWith(
      new URL("http://127.0.0.1:1/v8/management/credentials?name=a+%26+b.json"),
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it.each([
    { status: "ok" },
    { status: "ok", disabled: false },
    { status: "ok", disabled: "true" },
  ])("requires the status response to confirm the requested disabled state", async (payload) => {
    const { request, wire } = proxyFixture();
    wire.mockResolvedValueOnce(Response.json(inventory))
      .mockResolvedValueOnce(Response.json(payload));
    const response = await request(`accounts/${id}`, { enabled: false }, "PATCH");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: "INVALID_RESPONSE" });
    expect(wire).toHaveBeenCalledTimes(2);
  });

  it("keeps the exact index when changing status of accounts with matching names", async () => {
    const { request, wire } = proxyFixture();
    wire.mockResolvedValueOnce(Response.json({
      ...inventory, files: [...inventory.files, { ...inventory.files[0], auth_index: "fedcba9876543210" }],
    })).mockResolvedValueOnce(Response.json({ status: "ok", disabled: true }));
    expect((await request(`accounts/${id}`, { enabled: false }, "PATCH")).status).toBe(200);
    expect(wire).toHaveBeenLastCalledWith(
      new URL("http://127.0.0.1:1/v8/management/credentials/status"),
      expect.objectContaining({ body: JSON.stringify({ name: "a & b.json", auth_index: id, disabled: true }) }),
    );
  });

  it.each(["PATCH", "DELETE"])(
    "rejects unsupported accounts for %s",
    async (method) => {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValue(
        Response.json({
          ...inventory,
          files: inventory.files.map((file) => ({
            ...file,
            provider: "gemini",
          })),
        }),
      );
      const response = await request(
        `accounts/${id}`,
        { enabled: true },
        method,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: "ACCOUNT_NOT_FOUND" });
      expect(wire).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["PATCH", "DELETE"])("rejects stale, partial and duplicate inventories before %s", async (method) => {
    for (const data of [
      { ...inventory, files: [] },
      { ...inventory, has_more: true },
      { ...inventory, files: [...inventory.files, ...inventory.files] },
      { ...inventory, files: [...inventory.files, { ...inventory.files[0], provider: "gemini" }] },
    ]) {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValueOnce(Response.json(data));
      const response = await request(`accounts/${id}`, { enabled: true }, method);
      expect(response.status).not.toBe(200);
      expect(wire).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ["memory", "ACCOUNT_NOT_FOUND"],
    [undefined, "ACCOUNT_NOT_FOUND"],
  ])("never deletes a file for a non-file credential: %s", async (source, code) => {
    const { request, wire } = proxyFixture();
    wire.mockResolvedValueOnce(Response.json({
      ...inventory, files: inventory.files.map((file) => ({ ...file, source })),
    }));
    const response = await request(`accounts/${id}`, {}, "DELETE");
    expect(await response.json()).toEqual({ code });
    expect(wire).toHaveBeenCalledTimes(1);
  });

  it.each(["../other.json", "nested/account.json", "nested\\account.json", ".", "..", " a.json", "a.json ", "a\0.json"])(
    "rejects unsafe or normalized deletion names: %s",
    async (name) => {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValueOnce(Response.json({
        ...inventory, files: inventory.files.map((file) => ({ ...file, name })),
      }));
      const response = await request(`accounts/${id}`, {}, "DELETE");
      expect(await response.json()).toEqual({ code: "INVALID_RESPONSE" });
      expect(wire).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["claude", "gemini"])("rejects deletion aliases colliding with another %s credential", async (provider) => {
    for (const selector of [{ name: "a & b.json" }, { id: "a & b.json", name: "other.json" }]) {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValueOnce(Response.json({
        ...inventory,
        files: [...inventory.files, {
          ...inventory.files[0], ...selector, provider, auth_index: "fedcba9876543210",
        }],
      }));
      const response = await request(`accounts/${id}`, {}, "DELETE");
      expect(await response.json()).toEqual({ code: "INVALID_RESPONSE" });
      expect(wire).toHaveBeenCalledTimes(1);
    }
  });

  it.each(["PATCH", "DELETE"])("does not retry or leak an upstream %s failure", async (method) => {
    for (const status of [400, 401, 403, 404, 409, 500]) {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValueOnce(Response.json(inventory))
        .mockResolvedValueOnce(Response.json({ error: "private account path and token" }, { status }));
      const response = await request(`accounts/${id}`, { enabled: false }, method);
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({
        code: status === 401 || status === 403 ? "ACCESS_DENIED" : "UNAVAILABLE",
      });
      expect(wire).toHaveBeenCalledTimes(2);
    }
  });

  it.each([
    ["logins", { provider: "gemini" }, "POST"],
    ["logins/complete", { provider: "openai" }, "POST"],
    [`accounts/${id}`, { enabled: "true" }, "PATCH"],
    ["accounts/not-an-id", { enabled: true }, "PATCH"],
    ["accounts/ABCDEF0123456789", {}, "DELETE"],
  ] as const)(
    "validates %s before upstream access",
    async (path, body, method) => {
      const { request, wire } = proxyFixture();
      const response = await request(path, body, method);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ code: "INVALID_REQUEST" });
      expect(wire).not.toHaveBeenCalled();
    },
  );

  it.each([401, 403, 500])(
    "sanitizes mutation failure HTTP %i",
    async (status) => {
      const { request, wire } = proxyFixture();
      wire.mockResolvedValue(Response.json({ error: "private" }, { status }));
      const response = await request("logins", { provider: "openai" });
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({
        code: status === 500 ? "UNAVAILABLE" : "ACCESS_DENIED",
      });
      expect(wire).toHaveBeenCalledTimes(1);
    },
  );

  it("sanitizes network failures without retry", async () => {
    const { request, wire } = proxyFixture();
    wire.mockRejectedValue(new TypeError("private upstream URL"));
    const response = await request("logins", { provider: "openai" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: "UNAVAILABLE" });
    expect(wire).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["logins", "POST"],
    ["logins/complete", "POST"],
    [`accounts/${id}`, "PATCH"],
    [`accounts/${id}`, "DELETE"],
  ] as const)("fails closed without a client: %s", async (path, method) => {
    const response = await createClaudeProxyRoutes().request(
      `/claude-proxy/${path}`,
      { method },
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "CLAUDE_PROXY_NOT_CONFIGURED",
    });
  });
});
