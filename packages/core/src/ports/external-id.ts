import type { EntityType, ExternalSource, Confidence } from "../domain";

/**
 * ExternalIdPort — resolve and map external identifiers.
 * Supports fuzzy matching with admin review queue.
 */
export interface ExternalIdPort {
  resolve(entityType: EntityType, internalId: string): Promise<ExternalMapping[]>;
  upsert(mapping: Omit<ExternalMapping, "createdAt">): Promise<void>;
  findFuzzy(entityType: EntityType, externalId: string): Promise<ExternalMapping[]>;
}

export interface ExternalMapping {
  entityType: EntityType;
  internalId: string;
  source: ExternalSource;
  externalId: string;
  confidence: Confidence;
  metadata: Record<string, unknown>;
  createdAt: number;
}
