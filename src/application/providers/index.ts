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
      this.port.check(Provider.CLAUDE, signal),
      this.port.check(Provider.CODEX, signal),
    ]);
    const availability = { claude, codex };

    return { assignment: resolveProviders(availability), availability };
  }
}
