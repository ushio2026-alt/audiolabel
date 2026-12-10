export type PlaybackPreferences = {
  followPlayhead: boolean;
  pauseOnSelectionChange: boolean;
  pauseOnAnnotationDialog: boolean;
};
export const defaultPlaybackPreferences: PlaybackPreferences = {
  followPlayhead: true,
  pauseOnSelectionChange: false,
  pauseOnAnnotationDialog: false,
};
