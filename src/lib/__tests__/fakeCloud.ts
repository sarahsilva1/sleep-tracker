/**
 * A tiny in-memory stand-in for the Supabase client, covering only what
 * sync.ts uses. It mimics the real database's behaviour that sync relies on:
 * the 1000-row page limit, the sync_guard trigger, and the errors an
 * un-updated database returns for missing tables and columns.
 */
export class FakeCloud {
  tables: Record<string, any[]> = {};
  missingTables = new Set<string>();
  missingColumns: Record<string, Set<string>> = {};
  private clock = Date.parse("2026-12-01T00:00:00Z");
  selects = 0;
  upserts: { table: string; rows: number }[] = [];

  reset() {
    this.tables = {};
    this.missingTables.clear();
    this.missingColumns = {};
    this.selects = 0;
    this.upserts = [];
  }

  private pg(ms: number): string {
    return new Date(ms).toISOString().replace("Z", "+00:00");
  }

  lacks(table: string, column: string): boolean {
    return this.missingColumns[table]?.has(column) ?? false;
  }

  /** Writes a row the way another phone's sync would. */
  put(table: string, row: any, key = "id") {
    const rows = (this.tables[table] ??= []);
    const index = rows.findIndex((r) => r[key] === row[key]);
    const hasClock = !this.lacks(table, "server_updated_at");
    if (index >= 0) {
      if (hasClock && new Date(row.updated_at) < new Date(rows[index].updated_at)) return; // sync_guard
      rows[index] = { ...row };
    } else {
      rows.push({ ...row });
    }
    const stored = rows[index >= 0 ? index : rows.length - 1];
    for (const k of ["created_at", "updated_at", "start_time", "end_time", "deleted_at"]) {
      if (stored[k]) stored[k] = this.pg(Date.parse(stored[k]));
    }
    if (hasClock) stored.server_updated_at = this.pg((this.clock += 1000));
  }

  client() {
    const cloud = this;
    return {
      auth: {
        getSession: async () => ({ data: { session: {} } }),
        signInAnonymously: async () => ({ error: null }),
      },
      from(table: string) {
        const filters: ((r: any) => boolean)[] = [];
        const orders: string[] = [];
        const used: string[] = [];
        const query: any = {
          select: () => query,
          eq(column: string, value: any) {
            filters.push((r) => r[column] === value);
            return query;
          },
          gt(column: string, value: string) {
            used.push(column);
            filters.push((r) => new Date(r[column]) > new Date(value));
            return query;
          },
          order(column: string) {
            used.push(column);
            orders.push(column);
            return query;
          },
          async range(from: number, to: number) {
            cloud.selects++;
            if (cloud.missingTables.has(table)) {
              return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } };
            }
            const missing = used.find((c) => cloud.lacks(table, c));
            if (missing) {
              return { data: null, error: { code: "42703", message: `column ${table}.${missing} does not exist` } };
            }
            const rows = (cloud.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
            rows.sort((a, b) => {
              for (const column of orders) {
                const av = column.endsWith("_at") ? Date.parse(a[column]) : a[column];
                const bv = column.endsWith("_at") ? Date.parse(b[column]) : b[column];
                if (av < bv) return -1;
                if (av > bv) return 1;
              }
              return 0;
            });
            return { data: rows.slice(from, Math.min(to + 1, from + 1000)).map((r) => ({ ...r })), error: null };
          },
          async upsert(payload: any[], options: { onConflict: string }) {
            if (cloud.missingTables.has(table)) {
              return { error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } };
            }
            for (const column of Object.keys(payload[0] ?? {})) {
              if (cloud.lacks(table, column)) {
                return {
                  error: { code: "PGRST204", message: `Could not find the '${column}' column of '${table}' in the schema cache` },
                };
              }
            }
            cloud.upserts.push({ table, rows: payload.length });
            for (const row of payload) cloud.put(table, row, options.onConflict);
            return { error: null };
          },
        };
        return query;
      },
    };
  }
}
