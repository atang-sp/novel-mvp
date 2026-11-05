import { z } from 'zod';

export const LorebookSchema = z.object({
  world_rules: z.array(z.string()).describe("Established rules, disciplines, or agreements between characters"),
  characters: z.record(z.string(), z.object({
    role: z.string(),
    physical_state: z.string().describe("Current physical condition, e.g., 'thighs severely bruised', 'exhausted'"),
    mental_state: z.string().describe("Current psychological state, e.g., 'terrified but compliant', 'rebellious'")
  })).describe("Map of character names to their current state"),
  unresolved_plot_points: z.array(z.string()).describe("Tasks or events that still need resolution in future chapters"),
  latest_summary: z.string().describe("A concise summary of the most recent chapter's events")
});

export type Lorebook = z.infer<typeof LorebookSchema>;
