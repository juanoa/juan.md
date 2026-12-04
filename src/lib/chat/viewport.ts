export function getChatViewport(
  layoutHeight: number,
  visualViewport: Pick<VisualViewport, "height" | "offsetTop" | "scale"> | null,
  hasIOSInputFocus: boolean,
) {
  const height = visualViewport?.height ?? layoutHeight;
  const scale = visualViewport?.scale ?? 1;
  const bottom = Math.max(
    0,
    layoutHeight - height - (visualViewport?.offsetTop ?? 0),
  );
  const keyboardOpen = layoutHeight - height * scale > 100;

  return {
    height,
    bottom,
    // The iOS form accessory bar can overlay the bottom of the visual viewport.
    bottomGap: hasIOSInputFocus && keyboardOpen ? Math.max(16, 64 / scale) : 16,
  };
}
