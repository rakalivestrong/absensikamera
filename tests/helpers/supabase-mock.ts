import { vi } from "vitest";

export interface QueryResult<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

export interface RecordedCall {
  table: string;
  op: "select" | "insert" | "update" | "delete";
  payload?: unknown;
  filters: Array<{ method: string; args: unknown[] }>;
}

export interface MockTableHandler {
  select?: (call: RecordedCall) => QueryResult | Promise<QueryResult>;
  insert?: (call: RecordedCall) => QueryResult | Promise<QueryResult>;
  update?: (call: RecordedCall) => QueryResult | Promise<QueryResult>;
  delete?: (call: RecordedCall) => QueryResult | Promise<QueryResult>;
}

export interface MockSupabaseOptions {
  tables?: Record<string, MockTableHandler>;
  rpc?: (
    fn: string,
    args?: Record<string, unknown>
  ) => QueryResult | Promise<QueryResult>;
  storage?: {
    upload?: (
      path: string,
      data: unknown,
      options?: unknown
    ) => Promise<{ data: { path: string } | null; error: { message: string } | null }>;
    remove?: (
      paths: string[]
    ) => Promise<{ data: unknown[] | null; error: { message: string } | null }>;
    createSignedUrl?: (
      path: string,
      expiresIn: number
    ) => Promise<{
      data: { signedUrl: string } | null;
      error: { message: string } | null;
    }>;
    download?: (
      path: string
    ) => Promise<{ data: Blob | null; error: { message: string } | null }>;
    getPublicUrl?: (path: string) => { data: { publicUrl: string } };
  };
}

export function createMockSupabase(options: MockSupabaseOptions = {}) {
  const calls: RecordedCall[] = [];

  const uploadMock = vi.fn(
    options.storage?.upload ??
      (async (path: string) => ({ data: { path }, error: null }))
  );
  const removeMock = vi.fn(
    options.storage?.remove ?? (async () => ({ data: [], error: null }))
  );
  const createSignedUrlMock = vi.fn(
    options.storage?.createSignedUrl ??
      (async (path: string) => ({
        data: { signedUrl: `https://signed.supabase.local/${path}?sig=ok` },
        error: null,
      }))
  );
  const downloadMock = vi.fn(
    options.storage?.download ??
      (async () => ({
        data: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], {
          type: "image/jpeg",
        }),
        error: null,
      }))
  );
  const getPublicUrlMock = vi.fn(
    options.storage?.getPublicUrl ??
      ((path: string) => ({
        data: {
          publicUrl: `https://example.supabase.co/storage/v1/object/public/attendance-photos/${path}`,
        },
      }))
  );

  const rpcMock = vi.fn(
    options.rpc ??
      (async () => ({
        // Default: pretend rate_limits RPC isn't installed so in-memory fallback is exercised,
        // or override in specific tests.
        data: null,
        error: { message: "function check_rate_limit does not exist", code: "42883" },
      }))
  );

  function createQueryBuilder(table: string) {
    const record: RecordedCall = {
      table,
      op: "select",
      filters: [],
    };
    let recorded = false;

    const execute = async (): Promise<QueryResult> => {
      if (!recorded) {
        recorded = true;
        calls.push(record);
      }
      const handler = options.tables?.[table]?.[record.op];
      if (!handler) {
        return { data: null, error: null };
      }
      return await handler(record);
    };

    const builder: Record<string, unknown> = {
      select: (...args: unknown[]) => {
        record.filters.push({ method: "select", args });
        return builder;
      },
      insert: (payload: unknown) => {
        record.op = "insert";
        record.payload = payload;
        return builder;
      },
      update: (payload: unknown) => {
        record.op = "update";
        record.payload = payload;
        return builder;
      },
      delete: () => {
        record.op = "delete";
        return builder;
      },
      eq: (...args: unknown[]) => {
        record.filters.push({ method: "eq", args });
        return builder;
      },
      neq: (...args: unknown[]) => {
        record.filters.push({ method: "neq", args });
        return builder;
      },
      is: (...args: unknown[]) => {
        record.filters.push({ method: "is", args });
        return builder;
      },
      gte: (...args: unknown[]) => {
        record.filters.push({ method: "gte", args });
        return builder;
      },
      lte: (...args: unknown[]) => {
        record.filters.push({ method: "lte", args });
        return builder;
      },
      order: (...args: unknown[]) => {
        record.filters.push({ method: "order", args });
        return builder;
      },
      limit: (...args: unknown[]) => {
        record.filters.push({ method: "limit", args });
        return builder;
      },
      single: () => execute(),
      maybeSingle: () => execute(),
      then: (
        onFulfilled?: (v: QueryResult) => unknown,
        onRejected?: (e: unknown) => unknown
      ) => execute().then(onFulfilled, onRejected),
    };

    return builder;
  }

  const client = {
    from: vi.fn((table: string) => createQueryBuilder(table)),
    rpc: rpcMock,
    storage: {
      from: vi.fn(() => ({
        upload: uploadMock,
        remove: removeMock,
        createSignedUrl: createSignedUrlMock,
        download: downloadMock,
        getPublicUrl: getPublicUrlMock,
      })),
    },
  };

  return {
    client,
    calls,
    mocks: {
      rpc: rpcMock,
      upload: uploadMock,
      remove: removeMock,
      createSignedUrl: createSignedUrlMock,
      download: downloadMock,
      getPublicUrl: getPublicUrlMock,
    },
  };
}
