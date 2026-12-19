import { Provider, type ProviderId } from "../../domain/constants/provider";
import {
  resolveProviders,
  type Availability,
  type ProviderAssignment,
} from "../../domain/provider-policy";

export interface ProviderAvailabilityPort {
  check(provider: ProviderId, signal?: AbortSignal): Promise<Availability>;
}

export type ProviderResolutionResult = {
  assignment: ProviderAssignment | null;
  availability: Record<ProviderId, Availability>;
};

export class ProviderResolution {
  constructor(private readonly port: ProviderAvailabilityPort) {}

  async resolve(signal?: AbortSignal): Promise<ProviderResolutionResult> {
    const [claude, codex] = await Promise.all([
      this.checkOrUnavailable(Provider.CLAUDE, signal),
      this.checkOrUnavailable(Provider.CODEX, signal),
    ]);
    const availability = { claude, codex };

    return { assignment: resolveProviders(availability), availability };
  }

  private async checkOrUnavailable(
    provider: ProviderId,
    signal?: AbortSignal,
  ): Promise<Availability> {
    try {
      return await this.port.check(provider, signal);
    } catch (error) {
      if (signal?.aborted) throw error;

      return "unavailable";
    }
  }
}
