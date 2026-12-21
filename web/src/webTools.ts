/** Tools that appear in the browser hub (sidebar + tool grid). Desktop keeps the full registry. */
export const WEB_HUB_TOOL_IDS = ['library', 'connect-pwa', 'inventory'] as const;

export type WebHubToolId = (typeof WEB_HUB_TOOL_IDS)[number];

export function isWebHubTool(id: string): boolean {
  return (WEB_HUB_TOOL_IDS as readonly string[]).includes(id);
}
