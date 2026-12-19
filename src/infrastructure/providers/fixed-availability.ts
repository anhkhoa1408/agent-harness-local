import type { ProviderAvailabilityPort } from "../../application/providers";
import type { ProviderId } from "../../domain/constants/provider";
import type { Availability } from "../../domain/provider-policy";

export class FixedProviderAvailability implements ProviderAvailabilityPort {
  constructor(
    private readonly availability: Record<ProviderId, Availability>,
  ) {}

  async check(provider: ProviderId) {
    return this.availability[provider];
  }
}
