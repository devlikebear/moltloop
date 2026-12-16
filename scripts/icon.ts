// Generates the Moltloop app icon with Gemini (nano banana) and derives the .icns.
// Usage: GEMINI_API_KEY=... npx tsx scripts/icon.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MODEL = process.env.GEMINI_IMAGE_MODEL ?? "gemini-2.5-flash-image";
const OUT = "build";
const PNG = join(OUT, "icon.png");
const ICNS = join(OUT, "icon.icns");

const PROMPT = [
  'App icon for a macOS desktop app named "Moltloop".',
  "macOS Big Sur style rounded square (squircle) app icon filling the canvas, with a subtle gradient background.",
  "A single simple, bold loop motif in the center: a smooth continuous looping ribbon or infinity-like loop, clean geometric vector look, soft depth and gentle shadow.",
  "Minimal, modern, no text, no letters, no watermark. Square 1:1, 1024x1024.",
].join(" ");

async function generate(key: string): Promise<Buffer> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT }] }],
        generationConfig: {
          responseModalities: ["IMAGE"],
          imageConfig: { aspectRatio: "1:1" },
        },
      }),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[];
  };
  const data = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
    ?.inlineData?.data;
  if (!data) throw new Error("Gemini returned no image: " + JSON.stringify(body).slice(0, 500));
  return Buffer.from(data, "base64");
}

function icns() {
  const dir = mkdtempSync(join(tmpdir(), "moltloop-icon-"));
  const set = join(dir, "icon.iconset");
  mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = String(size * scale);
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync("sips", ["-z", px, px, PNG, "--out", join(set, name)], { stdio: "ignore" });
    }
  }
  execFileSync("iconutil", ["-c", "icns", set, "-o", ICNS]);
  rmSync(dir, { recursive: true, force: true });
}

const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error("GEMINI_API_KEY is not set; not generating an icon.");
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
writeFileSync(PNG, await generate(key));
// Normalize to a 1024x1024 PNG whatever the model returned.
execFileSync("sips", ["-s", "format", "png", "-z", "1024", "1024", PNG, "--out", PNG], { stdio: "ignore" });
icns();
console.log(`wrote ${PNG} and ${ICNS} (model ${MODEL})`);
