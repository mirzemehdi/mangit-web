// On-device translation through Chrome's own model (the browser's LanguageModel), for mangit.app and the
// extension. It has the shape
// translateCanvas (pipeline.js) expects from a translator, and no way to reach a server.
import { needsSecondOpinion } from "./secondOpinion.js";

const MAX_NAMES = 40;
const TIMEOUT_MS = 90_000; // the model sometimes never answers
export const DEVICE_LANGUAGES = { English: "en", Spanish: "es", Japanese: "ja" };
const NAMES = Object.fromEntries(Object.entries(DEVICE_LANGUAGES).map(([name, code]) => [code, name]));

const SCHEMA = {
  type: "object",
  properties: {
    original: { type: "string", description: "Text exactly as written in the image." },
    translation: { type: "string" },
    confident: { type: "boolean", description: "false if the text was hard to read or the translation is a guess." },
  },
  required: ["original", "translation", "confident"],
};
const prompt = (target, names) =>
  [
    "This image is one speech bubble or caption cropped from a manga or comic page.",
    "Read all the text in it (it may be Japanese, Korean, Chinese, or another language; Japanese is often vertical, read top-to-bottom, right-to-left).",
    `Translate it into natural, conversational ${NAMES[target]} that fits a comic speech bubble. Keep it short. Keep sound effects as sound effects.`,
    ...(names.length ? [`Write these names like this: ${names.map(([from, to]) => `${from} = ${to}`).join(", ")}.`] : []),
    "If there is no readable text, return empty strings and confident=false.",
    "Answer only with JSON matching the schema.",
  ].join("\n");
const options = (target) => ({
  expectedInputs: [{ type: "image" }, { type: "text", languages: ["en", "ja"] }],
  expectedOutputs: [{ type: "text", languages: [target] }],
});

export class NanoTranslator {
  missed = 0; // bubbles of the current page that have text but no usable translation

  /** "available" | "downloadable" | "downloading" | "unavailable" */
  async state(target = "en") {
    if (!("LanguageModel" in self)) return "unavailable";
    return LanguageModel.availability(options(target)).catch(() => "unavailable");
  }

  canRunOnDevice(target) {
    return target in NAMES;
  }

  cloudAllowed() {
    return false;
  }

  /** Loads the model, downloading it first if needed (Chrome wants a click for that). onProgress: 0..1. */
  async prepare(target, onProgress = () => {}) {
    if (this.target === target && this.session) return;
    this.session?.destroy();
    this.session = null;
    this.session = await LanguageModel.create({
      ...options(target),
      monitor: (m) => m.addEventListener("downloadprogress", (e) => onProgress(e.loaded)),
    });
    this.target = target;
  }

  async translateBubble({ inlineData }, { target, glossary = {} }) {
    const started = performance.now();
    let answer = null;
    try {
      await this.prepare(target);
      const image = await (await fetch(`data:${inlineData.mimeType};base64,${inlineData.data}`)).blob();
      const session = await this.session.clone(); // each bubble starts clean
      try {
        const text = await session.prompt(
          [{ role: "user", content: [{ type: "text", value: prompt(target, Object.entries(glossary).slice(0, MAX_NAMES)) }, { type: "image", value: image }] }],
          { responseConstraint: SCHEMA, signal: AbortSignal.timeout(TIMEOUT_MS) },
        );
        answer = JSON.parse(text);
      } finally {
        session.destroy();
      }
    } catch (err) {
      console.warn("on-device bubble failed", err);
      this.session?.destroy();
      this.session = null; // the next bubble starts a new one
    }
    const r = {
      original: answer?.original?.trim() ?? "",
      translation: answer?.translation?.trim() ?? "",
      confident: answer?.confident !== false,
      source: "device",
      ms: Math.round(performance.now() - started),
    };
    if (!answer || (r.original && needsSecondOpinion(r, target))) this.missed++;
    return r;
  }
}
/** Why on-device translation can't run here, in one sentence for the reader. */
export function whyNoDevice() {
  const phone = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/.test(navigator.userAgent);
  if (phone) return "It needs Chrome on a computer.";
  if (!/Chrome\//.test(navigator.userAgent) || /Edg\/|OPR\//.test(navigator.userAgent)) return "It needs the Chrome browser.";
  return "It needs a newer Chrome, 22 GB of free disk space and a strong computer.";
}
