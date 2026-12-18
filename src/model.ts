// Shared types for the assessor.

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type ElementKind = 'database' | 'form' | 'subform' | 'view' | 'folder' | 'agent' | 'scriptlibrary' | 'page' | 'acl';
export type CodeLanguage = 'lotusscript' | 'formula' | 'javascript' | 'java';

export interface FieldInfo { name: string; type: string; kind: string }
export interface FormInfo { name: string; kind: 'form' | 'subform'; fields: FieldInfo[] }
export interface ViewInfo { name: string; folder: boolean; selection: string; columns: number; responseHierarchy: boolean }
export interface AgentInfo { name: string; trigger: string; schedule?: string; language: CodeLanguage; lines: number }
export interface LibraryInfo { name: string; language: CodeLanguage; lines: number }
export interface AclEntry { name: string; level: string; type: string; roles: string[] }

/** One block of code in the design, e.g. a form's QuerySave event or an agent's action. */
export interface CodeBlock {
  owner: string;
  ownerKind: ElementKind;
  event: string;
  language: CodeLanguage;
  text: string;
}

/** Everything the assessor needs from one application's DXL design export. */
export interface AppDesign {
  file: string;
  title: string;
  path: string;
  replicaId: string;
  documents: number;
  dataModified?: Date;
  designModified?: Date;
  forms: FormInfo[];
  views: ViewInfo[];
  agents: AgentInfo[];
  libraries: LibraryInfo[];
  pages: string[];
  acl: { entries: AclEntry[]; roles: string[] };
  code: CodeBlock[];
}

/** Usage facts that are not in the design: from the Domino catalog, activity logs or the business owner. */
export interface Usage {
  activeUsers90d?: number;
  businessOwner?: string;
  criticality?: 'high' | 'medium' | 'low';
}

export interface Finding {
  rule: string;
  title: string;
  severity: Severity;
  element: string;
  elementKind: ElementKind;
  event?: string;
  lines: number[];
  occurrences: number;
  evidence: string;
  azure: string;
  hours: number;
  /** Database another app depends on (cross-database lookups). */
  target?: string;
}

export interface MappingRow { kind: ElementKind | 'data' | 'security'; name: string; azure: string; note?: string }
export interface EffortLine { item: string; hours: number }

export type Decision = 'retire' | 'migrate' | 'rebuild';

export interface Assessment {
  app: AppDesign;
  usage: Usage;
  findings: Finding[];
  mapping: MappingRow[];
  dependencies: string[];
  complexity: { score: number; level: 'low' | 'medium' | 'high' };
  decision: Decision;
  reasons: string[];
  effort: { lines: EffortLine[]; totalHours: number; personDays: number };
  wave?: number;
}

export interface Portfolio {
  asOf: Date;
  apps: Assessment[];
  totals: { apps: number; retire: number; migrate: number; rebuild: number; personDays: number; documents: number };
  waves: { wave: number; apps: string[] }[];
  external: string[];
}
