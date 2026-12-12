import { QueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = json?.error ?? json?.message ?? (res.status === 429 ? "Too many requests. Wait a moment and try again." : `Request failed (${res.status}).`);
    throw new ApiError(msg, res.status, json?.details ?? []);
  }
  return json as T;
}

export const get = <T = any>(url: string) => api<T>("GET", url);
export const post = <T = any>(url: string, body: unknown = {}) => api<T>("POST", url, body);
export const put = <T = any>(url: string, body: unknown = {}) => api<T>("PUT", url, body);
export const patch = <T = any>(url: string, body: unknown = {}) => api<T>("PATCH", url, body);
export const del = <T = any>(url: string) => api<T>("DELETE", url);

export function errorText(e: unknown): string {
  if (!e) return "";
  if (e instanceof ApiError) return e.details.length ? `${e.message} ${e.details.join(" ")}` : e.message;
  return (e as Error).message ?? String(e);
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
      refetchOnWindowFocus: false,
      staleTime: 5_000,
    },
  },
});

/** Download a JSON export endpoint as a file. */
export async function downloadJson(url: string, fallbackName: string) {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? "Export failed.", res.status);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Ask the user to pick a JSON file and parse it. */
export function pickJsonFile(): Promise<unknown | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        resolve(JSON.parse(await file.text()));
      } catch {
        reject(new Error("That file isn't valid JSON."));
      }
    };
    input.click();
  });
}
