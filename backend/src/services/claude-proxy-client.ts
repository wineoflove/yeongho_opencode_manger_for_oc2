import { z } from "zod";
import {
  ClaudeProxyError,
  credentialListSchema,
  proxyAuthStatusSchema,
  proxyAuthUrlSchema,
  proxyReloginUrlSchema,
  proxyOkSchema,
  proxyCredentialStatusSchema,
  proxyProviderSettings,
  type ProxyProvider,
} from "./claude-proxy-contract";
import { needsSignIn } from "./cliproxy-credential-alerts";
import { proxyRequest, type ProxyRequestOptions } from "./claude-proxy-request";
import { toUsagePage } from "./claude-proxy-usage-contract";
import { toUsageSources } from "./claude-proxy-usage-sources";

export { ClaudeProxyError } from "./claude-proxy-contract";

export type ClaudeProxyAccount = {
  readonly id: string;
  readonly provider: ProxyProvider;
  readonly label: string | null;
  readonly enabled: boolean;
  readonly available: boolean;
  readonly needsSignIn: boolean;
  readonly canRelogin: boolean;
  readonly successCount: number;
  readonly failureCount: number;
  readonly lastRefreshedAt: string | null;
  readonly nextRetryAt: string | null;
};

export type ProxyCredentialState = {
  readonly id: string;
  readonly provider: ProxyProvider;
  readonly label: string | null;
  readonly enabled: boolean;
  readonly unavailable: boolean;
  readonly status: string | null;
  readonly statusMessage: string | null;
  readonly requiresSignIn: boolean;
  readonly renewalState: string | null;
  readonly recoveryStage: string | null;
};

export type ClaudeProxyAccounts = {
  readonly observedAt: string;
  readonly accounts: readonly ClaudeProxyAccount[];
};

type CredentialEntry = z.infer<typeof credentialListSchema>["files"][number];
type Relogin = {
  readonly accountId: string;
  readonly authId: string;
  readonly provider: ProxyProvider;
  readonly expiresAt: number;
  readonly submitted: boolean;
};
const LOGIN_TTL_MS = 300_000;
const MAX_PENDING_RELOGINS = 128;

function toCredentialState(entry: CredentialEntry): ProxyCredentialState {
  return {
    id: entry.auth_index,
    provider: entry.provider === "claude" ? "claude" : "openai",
    label: entry.email?.trim() || entry.label?.trim() || null,
    enabled: !entry.disabled,
    unavailable: entry.unavailable,
    status: entry.status ?? null,
    statusMessage: entry.status_message ?? null,
    requiresSignIn: entry.requires_sign_in === true,
    renewalState: entry.renewal_state ?? null,
    recoveryStage: entry.recovery_stage ?? null,
  };
}

function reloginAuthId(entry: CredentialEntry): string | undefined {
  return entry.source === "file" && entry.account_type === "oauth" ? entry.id : undefined;
}

export class ClaudeProxyClient {
  private readonly endpoint: URL;
  private readonly relogins = new Map<string, Relogin>();

  constructor(
    private readonly settings: {
      readonly baseUrl: string;
      readonly managementKey: string;
      readonly pollIntervalMs?: number;
      readonly pollTimeoutMs?: number;
    },
  ) {
    const endpoint = new URL(settings.baseUrl);
    if (
      endpoint.protocol !== "http:" ||
      endpoint.hostname !== "127.0.0.1" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.pathname !== "/" ||
      endpoint.search ||
      endpoint.hash ||
      !settings.managementKey
    )
      throw new ClaudeProxyError("INVALID_ENDPOINT");
    this.endpoint = endpoint;
  }

  private request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: ProxyRequestOptions = {},
  ): Promise<T> {
    return proxyRequest(
      this.endpoint,
      this.settings.managementKey,
      path,
      schema,
      options,
    );
  }

  private async credentials() {
    const data = await this.request(
      "/v8/management/credentials",
      credentialListSchema,
    );
    if (data.has_more) throw new ClaudeProxyError("PARTIAL_RESPONSE");
    const files = data.files.filter(
      (entry) => entry.provider === "claude" || entry.provider === "codex",
    );
    if (new Set(data.files.map((entry) => entry.auth_index)).size !== data.files.length)
      throw new ClaudeProxyError("INVALID_RESPONSE");
    return { observedAt: data.observed_at, files, allFiles: data.files };
  }

  async listAccounts(): Promise<ClaudeProxyAccounts> {
    const data = await this.credentials();
    const accounts: ClaudeProxyAccount[] = data.files.map((entry) => {
      const state = toCredentialState(entry);
      const signInRequired = needsSignIn(state);
      return {
        id: state.id,
        provider: state.provider,
        label: state.label,
        enabled: state.enabled,
        available: state.enabled && !state.unavailable && !signInRequired,
        needsSignIn: signInRequired,
        canRelogin: reloginAuthId(entry) !== undefined,
        successCount: entry.success,
        failureCount: entry.failed,
        lastRefreshedAt: entry.last_refresh ?? null,
        nextRetryAt: entry.next_retry_after ?? null,
      };
    });
    accounts.sort(
      (left, right) =>
        left.provider.localeCompare(right.provider) ||
        (left.label ?? "").localeCompare(right.label ?? ""),
    );
    return { observedAt: data.observedAt, accounts };
  }

  /** Lists the renewal and availability fields that show whether each account needs a new sign-in. */
  async listCredentialStates(): Promise<readonly ProxyCredentialState[]> {
    const data = await this.credentials();
    return data.files.map(toCredentialState);
  }

  async listAccountUsageSources() {
    return toUsageSources(await this.credentials());
  }

  /** Pops up to `count` usage events; the queue has no acknowledgement, so callers must persist them at once. */
  async popUsageQueue(count: number) {
    return toUsagePage(
      await this.request(
        `/v8/management/observability/usage/queue?count=${count}`,
        z.array(z.unknown()),
      ),
    );
  }

  async startLogin(provider: ProxyProvider, accountId?: string) {
    const config = proxyProviderSettings[provider];
    const targeted = accountId === undefined
      ? undefined
      : await this.startTargetedLogin(provider, accountId);
    const data = targeted?.data ??
      await this.request(`/v8/management/oauth/auth-url?${new URLSearchParams({ provider: config.upstream })}`, proxyAuthUrlSchema);
    const url = new URL(data.url);
    if (
      url.protocol !== "https:" ||
      url.host !== config.host ||
      url.username ||
      url.password
    )
      throw new ClaudeProxyError("INVALID_RESPONSE");
    const expiresAt = Date.now() + LOGIN_TTL_MS;
    if (targeted) {
      if (this.relogins.size >= MAX_PENDING_RELOGINS || this.relogins.has(data.state))
        throw new ClaudeProxyError("UNAVAILABLE");
      this.relogins.set(data.state, { ...targeted.target, provider, expiresAt, submitted: false });
    }
    return {
      provider,
      state: data.state,
      url: data.url,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  private async startTargetedLogin(provider: ProxyProvider, accountId: string) {
    for (const [state, login] of this.relogins) {
      if (login.expiresAt <= Date.now()) this.relogins.delete(state);
    }
    if (this.relogins.size >= MAX_PENDING_RELOGINS)
      throw new ClaudeProxyError("UNAVAILABLE");
    const entry = await this.resolveAccount(accountId);
    if (toCredentialState(entry).provider !== provider)
      throw new ClaudeProxyError("ACCOUNT_NOT_FOUND");
    const authId = reloginAuthId(entry);
    if (!authId) throw new ClaudeProxyError("RELOGIN_UNSUPPORTED");
    const data = await this.request("/v8/management/oauth/auth-url", proxyReloginUrlSchema, {
      method: "POST",
      body: JSON.stringify({ provider: proxyProviderSettings[provider].upstream, auth_index: accountId }),
    });
    if (data.target_auth_id !== authId) throw new ClaudeProxyError("INVALID_RESPONSE");
    return { target: { accountId, authId }, data };
  }

  async completeLogin(input: {
    readonly provider: ProxyProvider;
    readonly accountId?: string;
    readonly state: string;
    readonly code: string;
  }) {
    const target = this.relogins.get(input.state);
    if (input.accountId !== undefined || target) {
      if (!target || target.expiresAt <= Date.now()) throw new ClaudeProxyError("LOGIN_EXPIRED");
      if (target.accountId !== input.accountId || target.provider !== input.provider)
        throw new ClaudeProxyError("RELOGIN_ACCOUNT_MISMATCH");
      if (target.submitted) throw new ClaudeProxyError("LOGIN_EXPIRED");
      this.relogins.set(input.state, { ...target, submitted: true });
    }
    await this.request("/v8/management/oauth/callback", proxyOkSchema, {
      method: "POST",
      body: JSON.stringify({
        provider: proxyProviderSettings[input.provider].upstream,
        state: input.state,
        code: input.code,
      }),
    });
    await this.waitForLogin(input.state, target);
  }

  private async waitForLogin(state: string, target?: Relogin) {
    const deadline = Date.now() + (this.settings.pollTimeoutMs ?? 30000);
    const query = new URLSearchParams({ state });
    while (Date.now() < deadline) {
      let data: z.infer<typeof proxyAuthStatusSchema>;
      try {
        data = await this.request(
          `/v8/management/oauth/status?${query}`,
          proxyAuthStatusSchema,
          {
            timeoutMs: Math.max(1, Math.min(5000, deadline - Date.now())),
          },
        );
      } catch (error) {
        if (
          error instanceof ClaudeProxyError &&
          error.code === "UNAVAILABLE" &&
          Date.now() >= deadline
        )
          throw new ClaudeProxyError("LOGIN_PENDING");
        throw error;
      }
      switch (data.status) {
        case "ok":
          if (!data.auth_id?.trim() || data.saved !== true || (target && data.auth_id !== target.authId))
            throw new ClaudeProxyError(target ? "RELOGIN_NOT_CONFIRMED" : "LOGIN_FAILED");
          if (data.adopted !== true) break;
          if (data.requires_sign_in !== false)
            throw new ClaudeProxyError(target ? "RELOGIN_NOT_CONFIRMED" : "LOGIN_FAILED");
          return;
        case "error":
          if (target && data.error === "Authenticated account does not match target credential")
            throw new ClaudeProxyError("RELOGIN_ACCOUNT_MISMATCH");
          throw new ClaudeProxyError("LOGIN_FAILED");
        case "wait":
          break;
      }
      const remaining = deadline - Date.now();
      if (remaining > 0)
        await new Promise<void>((resolve) =>
          setTimeout(
            resolve,
            Math.min(this.settings.pollIntervalMs ?? 500, remaining),
          ),
        );
    }
    throw new ClaudeProxyError("LOGIN_PENDING");
  }

  private async resolveAccount(id: string, forDeletion = false) {
    const data = await this.credentials();
    const account = data.files.find((entry) => entry.auth_index === id);
    if (!account) throw new ClaudeProxyError("ACCOUNT_NOT_FOUND");
    if (forDeletion) {
      if (account.source !== "file")
        throw new ClaudeProxyError("ACCOUNT_NOT_FOUND");
      if (
        account.name !== account.name.trim() ||
        [".", ".."].includes(account.name) ||
        /[/\\\0]/.test(account.name) ||
        data.allFiles.some((entry) =>
          entry !== account &&
          (entry.name.trim() === account.name || entry.id?.trim() === account.name)
        )
      )
        throw new ClaudeProxyError("INVALID_RESPONSE");
    }
    return account;
  }

  async setAccountEnabled(id: string, enabled: boolean) {
    const account = await this.resolveAccount(id);
    const result = await this.request("/v8/management/credentials/status", proxyCredentialStatusSchema, {
      method: "PATCH",
      body: JSON.stringify({
        name: account.name,
        auth_index: id,
        disabled: !enabled,
      }),
    });
    if (result.disabled !== !enabled) throw new ClaudeProxyError("INVALID_RESPONSE");
  }

  async deleteAccount(id: string) {
    const account = await this.resolveAccount(id, true);
    const query = new URLSearchParams({ name: account.name });
    await this.request(`/v8/management/credentials?${query}`, proxyOkSchema, {
      method: "DELETE",
    });
  }
}
