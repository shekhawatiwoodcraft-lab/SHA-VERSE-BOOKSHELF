import { supabase } from "./client";

export interface DynamicSupabaseError {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
}

export interface DynamicQueryResult<T> {
  data: T | null;
  error: DynamicSupabaseError | null;
  count?: number | null;
}

export interface DynamicFilterBuilder<T = Record<string, unknown>>
  extends PromiseLike<DynamicQueryResult<T[]>> {
  select<R = T>(
    columns?: string,
    options?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
  ): DynamicFilterBuilder<R>;
  eq(column: string, value: unknown): DynamicFilterBuilder<T>;
  neq(column: string, value: unknown): DynamicFilterBuilder<T>;
  gt(column: string, value: unknown): DynamicFilterBuilder<T>;
  gte(column: string, value: unknown): DynamicFilterBuilder<T>;
  lt(column: string, value: unknown): DynamicFilterBuilder<T>;
  lte(column: string, value: unknown): DynamicFilterBuilder<T>;
  is(column: string, value: unknown): DynamicFilterBuilder<T>;
  in(column: string, values: readonly unknown[]): DynamicFilterBuilder<T>;
  or(filters: string, options?: { foreignTable?: string }): DynamicFilterBuilder<T>;
  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean },
  ): DynamicFilterBuilder<T>;
  limit(count: number): DynamicFilterBuilder<T>;
  range(from: number, to: number): DynamicFilterBuilder<T>;
  single(): Promise<DynamicQueryResult<T>>;
  maybeSingle(): Promise<DynamicQueryResult<T>>;
}

export interface DynamicTableBuilder<T = Record<string, unknown>> {
  select<R = T>(
    columns?: string,
    options?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
  ): DynamicFilterBuilder<R>;
  insert(
    values: Record<string, unknown> | Record<string, unknown>[],
  ): DynamicFilterBuilder<T>;
  update(values: Record<string, unknown>): DynamicFilterBuilder<T>;
  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string },
  ): DynamicFilterBuilder<T>;
  delete(): DynamicFilterBuilder<T>;
}

interface DynamicClientShape {
  from: (table: string) => DynamicTableBuilder<Record<string, unknown>>;
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<DynamicQueryResult<unknown>>;
}

const dynamicClient = supabase as unknown as DynamicClientShape;

/**
 * Strongly typed wrapper for Supabase tables that are either newer than generated
 * Database types or use dynamic projection strings, without resorting to `any`.
 */
export function dynamicFrom<T = Record<string, unknown>>(
  table: string,
): DynamicTableBuilder<T> {
  return dynamicClient.from(table) as unknown as DynamicTableBuilder<T>;
}

export function dynamicRpc<T = unknown>(
  fn: string,
  args?: Record<string, unknown>,
): Promise<DynamicQueryResult<T>> {
  return dynamicClient.rpc(fn, args) as Promise<DynamicQueryResult<T>>;
}
