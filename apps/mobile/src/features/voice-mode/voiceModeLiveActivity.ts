/** Voice mode runs on iOS only, so only iOS shows it on the lock screen. */
export function installVoiceModeLiveActivity(): () => void {
  return () => undefined;
}
