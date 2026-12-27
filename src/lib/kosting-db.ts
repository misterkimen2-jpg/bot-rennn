import { Pool } from "pg";

type Filter = { column: string; op: string; value: unknown };
type DbResult = { data: any; error: null | { message: string; code?: string }; count?: number | null };
const g = globalThis as typeof globalThis & { __botRennnPool?: Pool };
function pool() {
  if (!g.__botRennnPool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL Kosting belum tersedia.");
    g.__botRennnPool = new Pool({ connectionString: process.env.DATABASE_URL, max: 12, idleTimeoutMillis: 30000, connectionTimeoutMillis: 12000 });
  }
  return g.__botRennnPool;
}
function ident(value: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_$]*$/.test(value)) throw new Error("Identifier database tidak valid.");
  return '"' + value.replaceAll('"', '""') + '"';
}
function splitSelect(value:string) {
  const out:string[]=[]; let depth=0,start=0;
  for(let i=0;i<value.length;i++){ const ch=value[i]; if(ch==='(') depth++; else if(ch===')') depth--; else if(ch===','&&depth===0){out.push(value.slice(start,i).trim());start=i+1;} }
  out.push(value.slice(start).trim()); return out.filter(Boolean);
}
function columns(value: string) {
  if (!value || value.trim() === "*") return "*";
  return value.split(",").map(x => {
    const name = x.trim();
    if (name === "*") return "*";
    if (name.includes("(") || name.includes(")") || name.includes("!")) throw new Error("Relasi bertingkat belum didukung oleh adapter PostgreSQL.");
    return ident(name);
  }).join(", ");
}
class QueryBuilder implements PromiseLike<DbResult> {
  private operation: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private selected = "*";
  private values: any;
  private filters: Filter[] = [];
  private orders: { column: string; ascending: boolean }[] = [];
  private maxRows: number | null = null;
  private offset: number | null = null;
  private singleMode: "single" | "maybe" | null = null;
  private countMode: string | null = null;
  private headOnly = false;
  private conflict: string[] = [];
  constructor(private table: string) { ident(table); }
  select(fields = "*", options?: { count?: string; head?: boolean }) {
    this.selected = fields;
    if (options?.count) this.countMode = options.count;
    if (options?.head) this.headOnly = true;
    return this;
  }
  insert(value: any) { this.operation = "insert"; this.values = value; return this; }
  update(value: any) { this.operation = "update"; this.values = value; return this; }
  upsert(value: any, options?: { onConflict?: string }) {
    this.operation = "upsert"; this.values = value;
    this.conflict = String(options?.onConflict || "").split(",").map(x => x.trim()).filter(Boolean);
    return this;
  }
  delete() { this.operation = "delete"; return this; }
  eq(column: string, value: unknown) { this.filters.push({ column, op: "=", value }); return this; }
  neq(column: string, value: unknown) { this.filters.push({ column, op: "<>", value }); return this; }
  gt(column: string, value: unknown) { this.filters.push({ column, op: ">", value }); return this; }
  gte(column: string, value: unknown) { this.filters.push({ column, op: ">=", value }); return this; }
  lt(column: string, value: unknown) { this.filters.push({ column, op: "<", value }); return this; }
  lte(column: string, value: unknown) { this.filters.push({ column, op: "<=", value }); return this; }
  is(column: string, value: unknown) { this.filters.push({ column, op: value === null ? "IS NULL" : "IS", value }); return this; }
  not(column: string, operator: string, value: unknown) {
    if (operator === "is" && value === null) this.filters.push({ column, op: "IS NOT NULL", value: null });
    else if (operator === "in" && Array.isArray(value)) this.filters.push({ column, op: "NOT IN", value });
    else this.filters.push({ column, op: "NOT " + operator.toUpperCase(), value });
    return this;
  }
  in(column: string, values: unknown[]) { this.filters.push({ column, op: "IN", value: values }); return this; }
  or(expression: string) { this.filters.push({ column: "__or__", op: "OR", value: expression }); return this; }
  order(column: string, options?: { ascending?: boolean }) { this.orders.push({ column, ascending: options?.ascending !== false }); return this; }
  limit(value: number) { this.maxRows = Math.max(0, Math.floor(value)); return this; }
  range(from: number, to: number) { this.offset = Math.max(0, Math.floor(from)); this.maxRows = Math.max(0, Math.floor(to) - Math.floor(from) + 1); return this; }
  single() { this.singleMode = "single"; return this; }
  maybeSingle() { this.singleMode = "maybe"; return this; }
  private where(params: unknown[]) {
    const parts: string[] = [];
    for (const filter of this.filters) {
      if (filter.op === "OR") {
        const clauses = String(filter.value).split(",").map(term => {
          const match = /^([a-zA-Z_][\w$]*)\.(is|eq|lte|gte|lt|gt)\.(.*)$/.exec(term.trim());
          if (!match) throw new Error("Ekspresi OR tidak didukung: " + term);
          const col = ident(match[1]), op = ({is:"IS",eq:"=",lte:"<=",gte:">=",lt:"<",gt:">"} as Record<string,string>)[match[2]];
          if (match[2] === "is" && match[3] === "null") return col + " IS NULL";
          params.push(match[3]);
          return col + " " + op + " $" + params.length;
        });
        parts.push("(" + clauses.join(" OR ") + ")");
        continue;
      }
      const col = ident(filter.column);
      if (filter.op === "IS NULL" || filter.op === "IS NOT NULL") { parts.push(col + " " + filter.op); continue; }
      if (filter.op === "IN" || filter.op === "NOT IN") {
        const arr = Array.isArray(filter.value) ? filter.value : [];
        if (!arr.length) { parts.push(filter.op === "IN" ? "FALSE" : "TRUE"); continue; }
        const marks = arr.map(v => { params.push(v); return "$" + params.length; });
        parts.push(col + " " + filter.op + " (" + marks.join(",") + ")");
        continue;
      }
      params.push(filter.value);
      parts.push(col + " " + filter.op + " $" + params.length);
    }
    return parts.length ? " WHERE " + parts.join(" AND ") : "";
  }
  async execute(): Promise<DbResult> {
    try {
      const table = "public." + ident(this.table);
      const params: unknown[] = [];
      const where = this.where(params);
      if (this.operation === "select") {
        let count: number | null = null;
        if (this.countMode === "exact") {
          const countResult = await pool().query("SELECT count(*)::int AS count FROM " + table + where, [...params]);
          count = Number(countResult.rows[0]?.count || 0);
        }
        if (this.headOnly) return { data: null, error: null, count };
        const order = this.orders.length ? " ORDER BY " + this.orders.map(x => ident(x.column) + (x.ascending ? " ASC" : " DESC")).join(", ") : "";
        const limit = this.maxRows === null ? "" : " LIMIT " + this.maxRows;
        const offset = this.offset === null ? "" : " OFFSET " + this.offset;
        const selectParts = splitSelect(this.selected);
        const hasRelations = selectParts.some(part => part.includes("("));
        const baseParts = selectParts.filter(part => !part.includes("("));
        const baseSelection = hasRelations ? (baseParts.includes("*") || !baseParts.length ? "*" : baseParts.join(",")) : this.selected;
        const result = await pool().query("SELECT " + columns(baseSelection) + " FROM " + table + where + order + limit + offset, params);
        let data: any = result.rows;
        if (hasRelations && Array.isArray(data) && data.length) {
          if (this.table === "profiles" && this.selected.includes("wallets(")) {
            const ids = data.map(row => row.id).filter(Boolean);
            const [wallets, accounts] = await Promise.all([
              pool().query("SELECT user_id,balance FROM public.wallets WHERE user_id = ANY($1::uuid[])", [ids]),
              pool().query("SELECT user_id,telegram_username,telegram_first_name,telegram_last_name FROM public.telegram_accounts WHERE user_id = ANY($1::uuid[])", [ids])
            ]);
            const walletMap = new Map(wallets.rows.map(row => [String(row.user_id), row]));
            const accountMap = new Map(accounts.rows.map(row => [String(row.user_id), row]));
            data = data.map(row => ({...row, wallets: walletMap.get(String(row.id)) || null, telegram_accounts: accountMap.get(String(row.id)) || null}));
          } else if (this.table === "topup_requests" && this.selected.includes("profiles!topup_requests_user_id_fkey")) {
            const ids = [...new Set(data.map(row => row.user_id).filter(Boolean))];
            const [profiles, accounts] = await Promise.all([
              pool().query("SELECT id,display_name FROM public.profiles WHERE id = ANY($1::uuid[])", [ids]),
              pool().query("SELECT user_id,telegram_username FROM public.telegram_accounts WHERE user_id = ANY($1::uuid[])", [ids])
            ]);
            const accountMap = new Map(accounts.rows.map(row => [String(row.user_id), row]));
            const profileMap = new Map(profiles.rows.map(row => [String(row.id), {...row, telegram_accounts: accountMap.get(String(row.id)) || null}]));
            data = data.map(row => ({...row, profiles: profileMap.get(String(row.user_id)) || null}));
          } else {
            throw new Error("Relasi select belum didukung untuk tabel " + this.table + ".");
          }
        }
        if (this.singleMode === "single") {
          if (data.length !== 1) throw Object.assign(new Error("Expected exactly one row, received " + data.length), { code: "PGRST116" });
          data = data[0];
        } else if (this.singleMode === "maybe") {
          if (data.length > 1) throw Object.assign(new Error("Expected zero or one row, received " + data.length), { code: "PGRST116" });
          data = data[0] ?? null;
        }
        return { data, error: null, count };
      }
      if (this.operation === "insert" || this.operation === "upsert") {
        const rows = Array.isArray(this.values) ? this.values : [this.values];
        if (!rows.length || !rows[0] || typeof rows[0] !== "object") throw new Error("Data insert tidak valid.");
        const cols = [...new Set(rows.flatMap(row => Object.keys(row)))];
        const insertParams: unknown[] = [];
        const tuples = rows.map(row => "(" + cols.map(col => {
          insertParams.push(row[col] === undefined ? null : (Array.isArray(row[col]) ? JSON.stringify(row[col]) : row[col]));
          return "$" + insertParams.length;
        }).join(",") + ")");
        let conflict = "";
        if (this.operation === "upsert") {
          const conflictCols = this.conflict.length ? this.conflict : cols.filter(c => c === "id");
          if (conflictCols.length) {
            const updates = cols.filter(c => !conflictCols.includes(c));
            conflict = " ON CONFLICT (" + conflictCols.map(ident).join(",") + ") " +
              (updates.length ? "DO UPDATE SET " + updates.map(c => ident(c) + "=EXCLUDED." + ident(c)).join(",") : "DO NOTHING");
          } else conflict = " ON CONFLICT DO NOTHING";
        }
        const returning = this.selected !== "*" || this.singleMode ? " RETURNING " + columns(this.selected) : (this.selected === "*" && this.operation === "insert" ? " RETURNING *" : "");
        const result = await pool().query("INSERT INTO " + table + " (" + cols.map(ident).join(",") + ") VALUES " + tuples.join(",") + conflict + returning, insertParams);
        let data: any = returning ? result.rows : null;
        if (this.singleMode === "single") { if (!data || data.length !== 1) throw new Error("Insert tidak menghasilkan tepat satu baris."); data = data[0]; }
        else if (this.singleMode === "maybe") data = data?.[0] ?? null;
        return { data, error: null, count: result.rowCount };
      }
      if (this.operation === "update") {
        const entries = Object.entries(this.values || {});
        if (!entries.length) throw new Error("Data update kosong.");
        const sets = entries.map(([key,value]) => { params.push(Array.isArray(value) ? JSON.stringify(value) : value); return ident(key) + "=$" + params.length; });
        const returning = this.selected !== "*" || this.singleMode ? " RETURNING " + columns(this.selected) : "";
        const result = await pool().query("UPDATE " + table + " SET " + sets.join(",") + where + returning, params);
        let data: any = returning ? result.rows : null;
        if (this.singleMode === "single") data = data?.[0] ?? null;
        else if (this.singleMode === "maybe") data = data?.[0] ?? null;
        return { data, error: null, count: result.rowCount };
      }
      const returning = this.selected !== "*" || this.singleMode ? " RETURNING " + columns(this.selected) : "";
      const result = await pool().query("DELETE FROM " + table + where + returning, params);
      return { data: returning ? result.rows : null, error: null, count: result.rowCount };
    } catch (error: any) {
      return { data: null, error: { message: error?.message || "Database query failed", code: error?.code } };
    }
  }
  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> { return this.execute().then(onfulfilled, onrejected); }
}
export function createClient(_url?: string, _key?: string, _options?: any) {
  const serviceMode = Boolean(_key && _key === process.env.SUPABASE_SERVICE_ROLE_KEY);
  let currentUserId: string | null = null;
  return {
    setUserId(userId: string) { currentUserId = userId; },
    from(table: string) { return new QueryBuilder(table); },
    async rpc(name: string, args: Record<string, unknown> = {}) {
      const client = await pool().connect();
      try {
        if (!/^[a-zA-Z_][a-zA-Z0-9_$]*$/.test(name)) throw new Error('Nama fungsi tidak valid.');
        const keys = Object.keys(args);
        const values = keys.map(k => Array.isArray(args[k]) ? JSON.stringify(args[k]) : args[k]);
        const marks = keys.map((_,i) => '$' + (i+1));
        const sql = 'SELECT public.' + ident(name) + '(' + keys.map((k,i) => ident(k) + ' => ' + marks[i]).join(',') + ') AS result';
        await client.query('BEGIN');
        await client.query("SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.role',$2,true)", [currentUserId || '', serviceMode ? 'service_role' : 'authenticated']);
        const result = await client.query(sql, values);
        await client.query('COMMIT');
        return { data: result.rows[0]?.result ?? null, error: null };
      } catch (error: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        return { data: null, error: { message: error?.message || 'RPC failed', code: error?.code } };
      } finally { client.release(); }
    },
    auth: {
      admin: {
        async createUser(input: any) {
          const client = await pool().connect();
          try {
            await client.query("BEGIN");
            const id = input.id || (await client.query("SELECT gen_random_uuid() AS id")).rows[0].id;
            const email = input.email || null;
            const meta = input.user_metadata || {};
            await client.query(
              "INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data,email_confirmed_at,created_at,updated_at) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,now(),now()) ON CONFLICT(id) DO NOTHING",
              [id,email,JSON.stringify(meta),JSON.stringify(input.app_metadata || {}),input.email_confirm ? new Date().toISOString() : null]
            );
            await client.query("INSERT INTO public.profiles(id,display_name,role,status) VALUES($1,$2,'user','active') ON CONFLICT(id) DO NOTHING", [id,meta.full_name || meta.name || null]);
            await client.query("INSERT INTO public.wallets(user_id,balance) VALUES($1,0) ON CONFLICT(user_id) DO NOTHING", [id]);
            await client.query("COMMIT");
            return { data: { user: { id, email, user_metadata: meta } }, error: null };
          } catch (error: any) {
            await client.query("ROLLBACK");
            return { data: { user: null }, error: { message: error?.message || "Create user failed", code: error?.code } };
          } finally { client.release(); }
        }
      },
      async getUser(token?: string) {
        try {
          const base = _url || process.env.SUPABASE_URL || "";
          const response = await fetch(base.replace(/\/$/, "") + "/auth/v1/user", {
            headers: { apikey: _key || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "", Authorization: "Bearer " + (token || "") }
          });
          const data = await response.json().catch(() => ({}));
          return response.ok ? { data: { user: data }, error: null } : { data: { user: null }, error: { message: data.message || "Invalid session" } };
        } catch (error: any) { return { data: { user: null }, error: { message: error?.message || "Auth check failed" } }; }
      }
    }
  };
}
