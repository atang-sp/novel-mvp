export const trialEvents = [
  'trial_open', 'age_confirmed', 'read_start', 'first_segment_complete',
  'continue_click', 'third_segment_reached', 'write_click', 'read_end',
] as const
export type TrialEvent = typeof trialEvents[number]
