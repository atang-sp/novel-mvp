// OpenCode Go traffic for this application is pinned to one reviewed model.
// Environment model overrides must not silently change production billing.
export const aiModel = 'deepseek-v4.1-flash' as const
export const aiBaseURL = 'https://opencode.ai/zen/go/v1' as const
export const DEFAULT_GENERATION_TEMPERATURE = 0.7 as const
