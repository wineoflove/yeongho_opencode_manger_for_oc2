import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { migrate } from "../../src/db/migration-runner";
import { allMigrations } from "../../src/db/migrations";
import type { ProxyCredentialState } from "../../src/services/claude-proxy-client";
import {
  CliproxyCredentialAlertMonitor,
  needsSignIn,
} from "../../src/services/cliproxy-credential-alerts";
import { NotificationService } from "../../src/services/notification";
import { SettingsService } from "../../src/services/settings";
import { TelegramNotificationTransport } from "../../src/services/telegram-notification";

const healthy: ProxyCredentialState = {
  id: "12f02afb38ac887b",
  provider: "claude",
  label: "user@example.test",
  enabled: true,
  unavailable: false,
  status: "active",
  statusMessage: "",
  requiresSignIn: false,
  renewalState: "renewal_verified",
  recoveryStage: "renewal_verified",
};

const revoked: ProxyCredentialState = {
  ...healthy,
  unavailable: true,
  status: "error",
  statusMessage: "unauthorized (refresh token invalid)",
  requiresSignIn: true,
  renewalState: "sign_in_required",
  recoveryStage: "sign_in_required",
};

describe("needsSignIn", () => {
  it.each([
    ["an explicit sign-in requirement", { requiresSignIn: true }],
    ["an expired sign-in renewal state", { renewalState: "expired_sign_in_required" }],
    ["a sign-in recovery stage", { recoveryStage: "sign_in_required" }],
    [
      "a terminal unauthorized failure without the sign-in flag",
      { unavailable: true, status: "error", statusMessage: "unauthorized" },
    ],
    [
      "an expired access token",
      { unavailable: true, status: "error", statusMessage: "token expired" },
    ],
  ] as const)("flags %s", (_, change) => {
    expect(needsSignIn({ ...healthy, ...change })).toBe(true);
  });

  it.each([
    ["a healthy account", {}],
    ["an account awaiting its first renewal", { renewalState: "awaiting_first_renewal" }],
    ["a disabled account", { ...revoked, enabled: false }],
    [
      "a quota cooldown",
      { unavailable: true, status: "error", statusMessage: "quota exhausted" },
    ],
    [
      "an invalid grant that is still being retried",
      { status: "active", statusMessage: "invalid grant (retrying)", renewalState: "retry_scheduled" },
    ],
  ] as const)("ignores %s", (_, change) => {
    expect(needsSignIn({ ...healthy, ...change })).toBe(false);
  });
});

describe("CLIProxy credential alert monitor", () => {
  function monitor(rounds: (readonly ProxyCredentialState[] | Error)[], delivered: boolean[] = []) {
    const listCredentialStates = vi.fn(async () => {
      const next = rounds.shift() ?? [];
      if (next instanceof Error) throw next;
      return next;
    });
    const notify = vi.fn<(account: ProxyCredentialState) => Promise<boolean>>(
      async () => delivered.shift() ?? true,
    );
    return {
      notify,
      instance: new CliproxyCredentialAlertMonitor({
        client: { listCredentialStates },
        notify,
        intervalMs: 60_000,
      }),
    };
  }

  it("alerts once while an account stays revoked and again after it recovers and is revoked anew", async () => {
    const { instance, notify } = monitor([[healthy], [revoked], [revoked], [healthy], [revoked]]);

    for (let round = 0; round < 5; round++) await instance.tick();

    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls.map(([account]) => account.id)).toEqual([revoked.id, revoked.id]);
  });

  it("retries an undelivered alert on the next check", async () => {
    const { instance, notify } = monitor([[revoked], [revoked], [revoked]], [false, true]);

    for (let round = 0; round < 3; round++) await instance.tick();

    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("treats a throwing notifier as undelivered", async () => {
    const { instance, notify } = monitor([[revoked], [revoked]]);
    notify.mockRejectedValueOnce(new Error("transport exploded"));

    await instance.tick();
    await instance.tick();

    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("keeps the alerted state when a check fails, without re-alerting afterwards", async () => {
    const { instance, notify } = monitor([[revoked], new Error("proxy down"), [revoked]]);

    await instance.tick();
    await expect(instance.tick()).rejects.toThrow("proxy down");
    await instance.tick();

    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("alerts each revoked account separately", async () => {
    const other = { ...revoked, id: "6b32703a52f09a11", provider: "openai" as const };
    const { instance, notify } = monitor([[revoked, other, healthy]]);

    await instance.tick();

    expect(notify.mock.calls.map(([account]) => account.id)).toEqual([revoked.id, other.id]);
  });
});

describe("NotificationService proxy sign-in alert", () => {
  let db: Database | undefined;
  afterEach(() => db?.close());

  function service(transport?: TelegramNotificationTransport) {
    db = new Database(":memory:");
    migrate(db, allMigrations);
    new SettingsService(db).updateSettings({ locale: "ko" }, "default");
    return new NotificationService(db, null, transport);
  }

  it("sends a Korean Telegram message that links to the provider settings", async () => {
    const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
      async () => Response.json({ ok: true }),
    );
    const transport = new TelegramNotificationTransport(
      { token: "123456:abcdefghijklmnopqrstuvwxyzABCDE", chatId: "-100123456", origin: "https://manager.example.com" },
      request,
    );

    await expect(service(transport).notifyProxySignInRequired(revoked)).resolves.toBe(true);

    const body = z
      .object({ text: z.string(), reply_markup: z.object({ inline_keyboard: z.array(z.array(z.object({ url: z.string() }))) }) })
      .parse(JSON.parse(String(request.mock.calls[0]?.[1].body)));
    expect(body.text.split("\n").slice(0, 2)).toEqual([
      "계정 재로그인 필요",
      "Claude 계정 user@example.test의 토큰이 취소되었거나 만료되어 다시 로그인이 필요합니다.",
    ]);
    expect(body.reply_markup.inline_keyboard[0]?.[0]?.url).toBe(
      "https://manager.example.com/?settings=open&settingsTab=providers",
    );
  });

  it("reports an undelivered alert when Telegram is not configured", async () => {
    await expect(service().notifyProxySignInRequired(revoked)).resolves.toBe(false);
  });

  it("reports an undelivered alert when Telegram rejects the message", async () => {
    const transport = new TelegramNotificationTransport(
      { token: "123456:abcdefghijklmnopqrstuvwxyzABCDE", chatId: "-100123456", origin: "https://manager.example.com" },
      async () => new Response("denied", { status: 403 }),
    );

    await expect(service(transport).notifyProxySignInRequired(revoked)).resolves.toBe(false);
  });
});
