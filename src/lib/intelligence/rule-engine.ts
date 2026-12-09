import type {
  IntelligenceFinding,
  IntelligenceRule,
  RuleContext,
  RuleEvaluation,
} from "./contracts";

/**
 * Runs only registered, deterministic rules.
 * This module has no database, network, model-provider, or mutation access.
 */
export function evaluateIntelligenceRules(
  context: RuleContext,
  rules: readonly IntelligenceRule[],
): RuleEvaluation {
  const findings = new Map<string, IntelligenceFinding>();
  const failedRules: RuleEvaluation["failedRules"] = [];
  const evaluatedRuleIds: string[] = [];

  for (const rule of rules) {
    evaluatedRuleIds.push(rule.id);

    try {
      const results = rule.evaluate(context);
      for (const finding of results) {
        // A rule may not silently report a different rule or module.
        if (finding.ruleId !== rule.id || finding.module !== rule.module) {
          failedRules.push({
            ruleId: rule.id,
            reason: "A regra retornou um achado com identificador ou módulo divergente.",
          });
          continue;
        }

        const fingerprint = finding.fingerprint.trim();
        if (!fingerprint) {
          failedRules.push({
            ruleId: rule.id,
            reason: "O achado não possui fingerprint estável.",
          });
          continue;
        }

        // Stable fingerprint prevents duplicate findings in a single evaluation.
        if (!findings.has(fingerprint)) {
          findings.set(fingerprint, finding);
        }
      }
    } catch {
      // A failed rule is isolated; it must not break the operational application.
      failedRules.push({
        ruleId: rule.id,
        reason: "Falha isolada ao executar a regra determinística.",
      });
    }
  }

  const severityOrder = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const;
  const orderedFindings = [...findings.values()].sort(
    (a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      a.module.localeCompare(b.module) ||
      a.ruleId.localeCompare(b.ruleId),
  );

  return {
    generatedAt: context.generatedAt,
    findings: orderedFindings,
    evaluatedRuleIds,
    failedRules,
  };
}
