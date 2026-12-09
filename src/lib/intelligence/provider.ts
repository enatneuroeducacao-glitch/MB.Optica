import type {
  ExplanationRequest,
  ExplanationResponse,
  IntelligenceProvider,
} from "./contracts";

/**
 * Safe default until an administrator configures and validates a provider.
 * No external service is contacted by the foundation release.
 */
export class UnconfiguredIntelligenceProvider implements IntelligenceProvider {
  readonly id = "unconfigured";

  async explain(_request: ExplanationRequest): Promise<ExplanationResponse> {
    throw new Error("INTELLIGENCE_PROVIDER_NOT_CONFIGURED");
  }
}
