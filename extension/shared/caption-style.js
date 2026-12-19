export const DEFAULT_STYLE = {
  noteDurationMode: "auto", noteSeconds: 4, noteEnabled: true, notePosition: "top-left", noteSize: 16, noteWidth: 42, noteOpacity: 72,
  fontFamily: "Arial",
  panelFontSize: 12,
  listSize: 15,
  listWeight: 500,
  listLineHeight: 1.5,
  overlayPosition: 8,
  scaleWithPlayer: true,
  originalSize: 22,
  translationSize: 25,
  originalColor: "#ffffff",
  translationColor: "#fff1a8",
  backgroundColor: "#111827",
  backgroundEnabled: true,
  backgroundOpacity: 72,
  backgroundPaddingX: 10,
  backgroundPaddingY: 0,
  textOutline: true,
  textShadow: true,
  originalCommaBreaks: false,
  overlayWidth: 88,
  overlayHorizontalScale: 100,
  overlayLineGap: 0,
  overlayOrder: "original-first",
  ktvEnabled: false,
  learningEnabled: false,
  readingSecondsPerTenChars: 0.5, readingUnitChars: 10, readingLettersPerHan: 2.5,
  learningRevealFromEnd: 1,
  learningVariant: "preview",
  ktvInactiveColor: "#9ca3af",
  ktvActiveColor: "#ffffff",
  overlayFontWeight: 600
};

export function normalizeCaptionStyle(input = {}) {
  const style = { ...DEFAULT_STYLE };
  const ranges = { panelFontSize:[10,16],listSize: [11, 30], listWeight: [300, 800], listLineHeight: [1.1, 2.2], originalSize: [12, 48],
    noteSeconds:[1,15],noteSize:[12,30], noteWidth:[20,90], noteOpacity:[0,100], translationSize: [12, 48], backgroundOpacity: [0, 100], backgroundPaddingX: [0,60], backgroundPaddingY: [0,30], overlayPosition: [0, 100], overlayWidth: [40, 100],
    overlayHorizontalScale: [50, 100], overlayLineGap: [0, 24], readingSecondsPerTenChars: [.1,20],readingLettersPerHan:[1,10],
    learningRevealFromEnd: [1, 20], overlayFontWeight: [300, 800] };
  for (const [key, [min, max]] of Object.entries(ranges)) if (Number.isFinite(Number(input[key]))) style[key] = Math.min(max, Math.max(min, Number(input[key])));
  if(input.readingSecondsPerTenChars === undefined && Number.isFinite(Number(input.learningSecondsPerFiveWords))) style.readingSecondsPerTenChars=Math.min(20,Math.max(.1,Number(input.learningSecondsPerFiveWords)));
  style.readingUnitChars=Number(input.readingUnitChars)===1 ? 1 : 10;
  for (const key of ["originalColor", "translationColor", "backgroundColor", "ktvActiveColor", "ktvInactiveColor"]) if (/^#[0-9a-f]{6}$/iu.test(input[key])) style[key] = input[key];
  for (const key of ["noteEnabled", "ktvEnabled", "learningEnabled", "textShadow", "textOutline", "originalCommaBreaks", "backgroundEnabled"]) if (typeof input[key] === "boolean") style[key] = input[key];
  style.scaleWithPlayer = (input.scaleWithPlayer ?? input.scaleFullscreen) !== false;
  for (const key of ["listWeight","overlayFontWeight"]) style[key] = Math.round(style[key]/100)*100;
  for (const key of ["originalSize","translationSize","panelFontSize","listSize","noteSize","learningRevealFromEnd"]) style[key] = Math.round(style[key]);
  style.noteDurationMode = input.noteDurationMode === "fixed" ? "fixed" : "auto";
  if (style.noteDurationMode === "auto") style.noteSeconds = Math.max(4, style.noteSeconds);
  style.notePosition = ["top-left","top-right","bottom-left","bottom-right"].includes(input.notePosition) ? input.notePosition : "top-left";
  const fonts=["Arial","Microsoft YaHei","SimHei","SimSun","KaiTi","FangSong","Times New Roman","Georgia","Verdana"];
  style.fontFamily = fonts.includes(input.fontFamily) ? input.fontFamily : "Arial";
  style.translationFont = fonts.includes(input.translationFont) ? input.translationFont : style.fontFamily;
  style.learningVariant = input.learningVariant === "delayed" ? "delayed" : "preview";
  style.overlayOrder = input.overlayOrder === "translation-first" ? "translation-first" : "original-first";
  return style;
}
