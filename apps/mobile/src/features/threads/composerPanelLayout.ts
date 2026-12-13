const COMPOSER_PANEL_MAX_HEIGHT = 560;
const COMPOSER_PANEL_MIN_HEIGHT = 160;
const COMPOSER_PANEL_VERTICAL_GAP = 12;

export const ESTIMATED_KEYBOARD_HEIGHT = 336;

export function deriveComposerPanelMaxHeight(input: {
  readonly windowHeight: number;
  readonly keyboardHeight: number;
  readonly navigationHeaderHeight: number;
  readonly composerOverlapHeight: number;
}): number {
  "worklet";
  const availableHeight =
    input.windowHeight -
    Math.max(0, input.keyboardHeight) -
    Math.max(0, input.navigationHeaderHeight) -
    Math.max(0, input.composerOverlapHeight) -
    COMPOSER_PANEL_VERTICAL_GAP;

  return Math.min(COMPOSER_PANEL_MAX_HEIGHT, Math.max(COMPOSER_PANEL_MIN_HEIGHT, availableHeight));
}
