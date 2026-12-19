import type { ProviderAvailabilityPort } from "../../application/providers";
import type { LoginState } from "../../application/system";
import { Provider, type ProviderId } from "../../domain/constants/provider";
import type { Availability } from "../../domain/provider-policy";

const codexAvailability: Record<LoginState["status"], Availability> = {
  authenticated: "ready",
  signed_out: "unauthenticated",
  starting: "unauthenticated",
  waiting: "unauthenticated",
  unavailable: "not_installed",
  error: "unavailable",
};

export class CliProviderAvailability implements ProviderAvailabilityPort {
  constructor(
    private readonly claude: {
      checkAvailability(signal?: AbortSignal): Promise<Availability>;
    },
    private readonly codexLogin: { status(): Promise<LoginState> },
  ) {}

  async check(provider: ProviderId, signal?: AbortSignal) {
    if (provider === Provider.CLAUDE)
      return this.claude.checkAvailability(signal);

    return codexAvailability[(await this.codexLogin.status()).status];
  }
}
