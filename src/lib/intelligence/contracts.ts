export const INTELLIGENCE_MODULES = [
  "DASHBOARD",
  "CLIENTES",
  "ATENDIMENTO",
  "AGENDA",
  "ORCAMENTOS",
  "PRESCRICOES",
  "PEDIDOS",
  "LABORATORIO",
  "VENDAS",
  "PRODUTOS",
  "ESTOQUE",
  "FORNECEDORES",
  "FINANCEIRO",
  "CAIXA",
  "CONTABILIDADE",
  "FISCAL",
  "FOLHA_PONTO",
  "AUDITORIA",
] as const;

export type IntelligenceModule = (typeof INTELLIGENCE_MODULES)[number];
export type FindingSeverity = "CRITICAL" | "WARNING" | "INFO";
export type FindingStatus =
  | "OPEN"
  | "REVIEWED"
  | "PLAN_PENDING"
  | "APPROVED"
  | "EXECUTED"
  | "REJECTED"
  | "FAILED";

export type EvidenceValue = string | number | boolean | null;

export interface FindingEvidence {
  label: string;
  value: EvidenceValue;
  source: string;
  recordId?: string;
}

export interface IntelligenceFinding {
  fingerprint: string;
  ruleId: string;
  module: IntelligenceModule;
  severity: FindingSeverity;
  title: string;
  description: string;
  entity?: string;
  entityId?: string;
  evidence: FindingEvidence[];
  detectedAt: string;
}

export interface ProposedChange {
  field: string;
  before: EvidenceValue;
  after: EvidenceValue;
}

export interface CorrectionPlan {
  id: string;
  findingFingerprint: string;
  operationCode: string;
  module: IntelligenceModule;
  entity: string;
  entityId: string;
  explanation: string;
  impact: string;
  risk: "LOW" | "MEDIUM" | "HIGH";
  reversible: boolean;
  requiresAdminApproval: true;
  expectedRecordVersion: string;
  changes: ProposedChange[];
  preconditions: string[];
  createdAt: string;
}

export interface RuleContext {
  organizationId: string;
  generatedAt: string;
  records: Readonly<Record<string, unknown>>;
}

export interface IntelligenceRule {
  id: string;
  module: IntelligenceModule;
  description: string;
  evaluate(context: RuleContext): IntelligenceFinding[];
}

export interface RuleEvaluation {
  generatedAt: string;
  findings: IntelligenceFinding[];
  evaluatedRuleIds: string[];
  failedRules: Array<{ ruleId: string; reason: string }>;
}

export interface ExplanationRequest {
  locale: "pt-BR";
  module: IntelligenceModule;
  finding: IntelligenceFinding;
  approvedContext: Readonly<Record<string, EvidenceValue>>;
}

export interface ExplanationResponse {
  summary: string;
  likelyCauses: string[];
  recommendedNextSteps: string[];
  uncertaintyNotes: string[];
}

export interface IntelligenceProvider {
  readonly id: string;
  explain(request: ExplanationRequest): Promise<ExplanationResponse>;
}

/** The first release deliberately permits corrections only by an administrator. */
export const CORRECTION_AUTHORIZED_ROLES = ["ADMIN"] as const;

/** No automatic correction is enabled by this foundation release. */
export const AUTOMATIC_CORRECTIONS_ENABLED = false;
