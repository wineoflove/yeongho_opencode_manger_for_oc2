import { logger } from "../utils/logger";
import type { ProxyCredentialState } from "./claude-proxy-client";

const SIGN_IN_RENEWAL_STATES = new Set(["sign_in_required", "expired_sign_in_required"]);
const AUTH_FAILURE_MESSAGE = /unauthori[sz]ed|revoked|invalid[ _]grant|token expired/i;

export type CredentialAlertClient = {
  listCredentialStates(): Promise<readonly ProxyCredentialState[]>;
};

export type CredentialAlertNotifier = (account: ProxyCredentialState) => Promise<boolean>;

/**
 * Reports whether CLIProxy marks an enabled account as needing a new sign-in: an explicit renewal
 * sign-in state, or an authentication failure that CLIProxy reports as an unavailable error.
 */
export function needsSignIn(state: ProxyCredentialState): boolean {
  if (!state.enabled) return false;
  if (state.requiresSignIn || state.recoveryStage === "sign_in_required") return true;
  if (state.renewalState !== null && SIGN_IN_RENEWAL_STATES.has(state.renewalState)) return true;
  return (
    state.unavailable &&
    state.status === "error" &&
    AUTH_FAILURE_MESSAGE.test(state.statusMessage ?? "")
  );
}

/** Polls CLIProxy accounts and alerts once per account each time it starts needing a new sign-in. */
export class CliproxyCredentialAlertMonitor {
  private readonly alerted = new Set<string>();
  private readonly undelivered = new Set<string>();
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private checkFailing = false;

  constructor(
    private readonly options: {
      readonly client: CredentialAlertClient;
      readonly notify: CredentialAlertNotifier;
      readonly intervalMs: number;
    },
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runScheduled();
    }, this.options.intervalMs);
    void this.runScheduled();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
  }

  tick(): Promise<void> {
    if (!this.running) {
      this.running = this.check().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  private async runScheduled(): Promise<void> {
    try {
      await this.tick();
      this.checkFailing = false;
    } catch (error) {
      if (!this.checkFailing) logger.warn("CLIProxy credential check failed", error);
      this.checkFailing = true;
    }
  }

  private async check(): Promise<void> {
    const pending = (await this.options.client.listCredentialStates()).filter(needsSignIn);
    const pendingIds = new Set(pending.map((account) => account.id));
    for (const tracked of [this.alerted, this.undelivered])
      for (const id of tracked) if (!pendingIds.has(id)) tracked.delete(id);

    for (const account of pending) {
      if (this.alerted.has(account.id)) continue;
      if (await this.deliver(account)) {
        this.alerted.add(account.id);
        this.undelivered.delete(account.id);
        logger.info(`CLIProxy ${account.provider} account ${account.id} needs sign-in; alert sent`);
      } else if (!this.undelivered.has(account.id)) {
        this.undelivered.add(account.id);
        logger.warn(
          `CLIProxy ${account.provider} account ${account.id} needs sign-in but the alert was not delivered; retrying`,
        );
      }
    }
  }

  private async deliver(account: ProxyCredentialState): Promise<boolean> {
    try {
      return await this.options.notify(account);
    } catch (error) {
      logger.warn("CLIProxy sign-in alert delivery threw", error);
      return false;
    }
  }
}
