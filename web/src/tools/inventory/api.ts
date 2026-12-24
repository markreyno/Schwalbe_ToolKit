import type { Session } from "./types";

export class InventoryError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function request<T>(session: { apiBase: string; token?: string }, path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (session.token) headers.set("Authorization", `Bearer ${session.token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  let response: Response;
  try {
    response = await fetch(`${session.apiBase}${path}`, { ...init, headers, body });
  } catch {
    throw new InventoryError(0, "Cannot reach the inventory server. Check the address and that you are on the network.");
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: { detail?: string; error?: string } | null = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!response.ok) throw new InventoryError(response.status, data?.detail || data?.error || "Request failed.");
  return data as T;
}

export async function postEntry<T>(session: Session, listId: string, json: unknown): Promise<T> {
  const path = `/api/count-lists/${listId}/entries`;
  try {
    return await request<T>(session, path, { method: "POST", json });
  } catch (error) {
    if (!(error instanceof InventoryError) || error.status !== 0) throw error;
    return request<T>(session, path, { method: "POST", json });
  }
}

export async function downloadCount(session: Session, id: string) {
  const response = await fetch(`${session.apiBase}/api/count-lists/${id}/export`);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new InventoryError(response.status, data.detail || "Export failed.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "inventory-reconcile.xlsx";
  link.click();
  URL.revokeObjectURL(url);
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = Math.random() * 16 | 0;
    return (char === "x" ? random : (random & 0x3 | 0x8)).toString(16);
  });
}
