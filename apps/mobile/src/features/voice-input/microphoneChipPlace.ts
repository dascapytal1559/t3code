/**
 * Where the microphone chip sits: against the left or right edge, at a share of the height it can
 * move through. A share, not points, so the chip stays on screen after rotation or any change of
 * window size.
 */
export interface MicrophoneChipPlace {
  readonly side: "left" | "right";
  /** 0 is as high as the chip goes, 1 as low. */
  readonly height: number;
}

export interface MicrophoneChipFrame {
  readonly width: number;
  readonly height: number;
  readonly insets: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
  };
}

export const MICROPHONE_CHIP_HEIGHT = 36;
const EDGE_GAP = 8;

const clampShare = (value: number) => Math.min(1, Math.max(0, value));

/** The highest and lowest top edge the chip takes inside the safe area. */
export function microphoneChipTopRange(frame: MicrophoneChipFrame) {
  const min = frame.insets.top + EDGE_GAP;
  const max = Math.max(min, frame.height - frame.insets.bottom - EDGE_GAP - MICROPHONE_CHIP_HEIGHT);
  return { min, max } as const;
}

export function microphoneChipTop(height: number, frame: MicrophoneChipFrame): number {
  const range = microphoneChipTopRange(frame);
  return range.min + clampShare(height) * (range.max - range.min);
}

/** The place a chip dropped with its top-left corner at `left`, `top` settles into. */
export function microphoneChipPlaceAt(
  drop: { readonly left: number; readonly top: number; readonly chipWidth: number },
  frame: MicrophoneChipFrame,
): MicrophoneChipPlace {
  const range = microphoneChipTopRange(frame);
  const span = range.max - range.min;
  return {
    side: drop.left + drop.chipWidth / 2 < frame.width / 2 ? "left" : "right",
    height: span > 0 ? clampShare((drop.top - range.min) / span) : 0,
  };
}

/** Before it is first moved, the chip sits on the right, `bottomOffset` above the screen's foot. */
export function defaultMicrophoneChipPlace(
  frame: MicrophoneChipFrame,
  bottomOffset: number,
): MicrophoneChipPlace {
  return microphoneChipPlaceAt(
    { left: frame.width, top: frame.height - bottomOffset - MICROPHONE_CHIP_HEIGHT, chipWidth: 0 },
    frame,
  );
}

/** A saved place as read back from storage, or nothing when it is not one. */
export function readMicrophoneChipPlace(value: unknown): MicrophoneChipPlace | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { side, height } = value as Record<string, unknown>;
  if (side !== "left" && side !== "right") return undefined;
  if (typeof height !== "number" || !Number.isFinite(height)) return undefined;
  return { side, height: clampShare(height) };
}
