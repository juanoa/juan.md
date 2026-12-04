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
    scale,
    iosKeyboard: hasIOSInputFocus && keyboardOpen,
  };
}
