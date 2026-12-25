/** What one agent's settings are divided into, and what a link to them can ask for. */
export const PROVIDER_DETAIL_TABS = ["general", "models", "mcp", "skills", "commands"] as const;
export type ProviderDetailTab = (typeof PROVIDER_DETAIL_TABS)[number];
