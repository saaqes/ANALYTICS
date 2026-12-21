import OpenAI, { toFile } from "openai";
import { authed, ApiError } from "@/lib/server/http";
import { env } from "@/lib/server/env";

/** Transcripción alternativa para navegadores sin Web Speech API (p. ej. Firefox o algunos iPhone). */
export const POST = authed({ name: "transcribe", limit: 20 }, async ({ req }) => {
  const key = env().OPENAI_API_KEY;
  if (!key) throw new ApiError(501, "NotConfigured", "Configura OPENAI_API_KEY para la transcripción alternativa");
  const form = await req.formData();
  const file = form.get("audio");
  if (!(file instanceof Blob)) throw new ApiError(400, "ValidationError", "Falta el audio");
  if (file.size > 5 * 1024 * 1024) throw new ApiError(413, "TooLarge", "Audio demasiado largo");
  const lang = form.get("lang") === "en" ? "en" : "es";
  const client = new OpenAI({ apiKey: key });
  const type = file.type || "audio/webm";
  const ext = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : type.includes("wav") ? "wav" : "webm";
  const res = await client.audio.transcriptions.create({
    model: env().OPENAI_TRANSCRIBE_MODEL,
    file: await toFile(Buffer.from(await file.arrayBuffer()), `voice.${ext}`, { type }),
    language: lang,
  });
  return { text: res.text };
});
