export type PlaybackPreferences = {
  pauseOnSelectionChange: boolean;
  pauseOnAnnotationDialog: boolean;
};
export const defaultPlaybackPreferences: PlaybackPreferences = {
  pauseOnSelectionChange: false,
  pauseOnAnnotationDialog: false,
};
