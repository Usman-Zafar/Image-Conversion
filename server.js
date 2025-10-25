const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const path = require("path");
const fs = require("fs");
const { createCanvas, loadImage, registerFont } = require("canvas");
const FAMILY = "DMSans";
const axios = require("axios");
const cheerio = require("cheerio");
const puppeteer = require("puppeteer");
const dotenv = require("dotenv");
const crypto = require("crypto");

dotenv.config();

const regularPath = path.resolve(
  __dirname,
  "fonts/DM_Sans/static/DMSans-Regular.ttf"
);

const boldPath = path.resolve(
  __dirname,
  "fonts/DM_Sans/static/DMSans-Bold.ttf"
);

const italicPath = path.resolve(
  __dirname,
  "fonts/DM_Sans/static/DMSans-Italic.ttf"
);

[regularPath, boldPath, italicPath].forEach((p) => {
  if (!fs.existsSync(p)) {
    console.error(`[FONT] Not found: ${p}`);
  } else {
    console.log(`[FONT] Found: ${p}`);
  }
});

registerFont(regularPath, {
  family: FAMILY,
  weight: "normal",
  style: "normal",
});
registerFont(boldPath, { family: FAMILY, weight: "bold", style: "normal" });
registerFont(italicPath, { family: FAMILY, weight: "normal", style: "italic" });

console.log("[FONT] DM Sans registered as", FAMILY);

const UPLOAD_DIR = path.join(__dirname, "uploads");

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  console.log(`[INIT] Created uploads directory: ${UPLOAD_DIR}`);
}

function isSvg(buffer) {
  const head = buffer.slice(0, 512).toString("utf8");
  return /<svg[\s>]/i.test(head);
}

const app = express();
const upload = multer({ storage: multer.memoryStorage() });
app.use(express.json());
app.use("/uploads", express.static(UPLOAD_DIR));
app.enable("trust proxy");

app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

app.get("/test", (req, res) => {
  res.send("Hello");
});

app.post("/convert", upload.single("image"), async (req, res) => {
  console.log(
    `[${new Date().toISOString()}] Received image conversion request`
  );

  try {
    if (!req.file) {
      return res.status(400).json({ error: "No image file provided" });
    }

    const targetWidth = parseInt(req.body.width) || 1200;
    const maxSizeKB = parseInt(req.body.size) || 150;
    const maxSizeBytes = maxSizeKB * 1024;

    console.log(
      `[${new Date().toISOString()}] Target width: ${targetWidth}px, Max size: ${maxSizeKB} KB`
    );

    let quality = 90;
    let buffer;

    for (; quality > 10; quality -= 5) {
      buffer = await sharp(req.file.buffer)
        .resize({ width: targetWidth })
        .webp({ quality })
        .toBuffer();

      console.log(
        `[${new Date().toISOString()}] Trying quality ${quality} -> ${Math.round(
          buffer.length / 1024
        )} KB`
      );

      if (buffer.length <= maxSizeBytes) {
        console.log(
          `[${new Date().toISOString()}] Achieved target size with quality ${quality}`
        );
        break;
      }
    }

    res.setHeader("Content-Type", "image/webp");
    res.send(buffer);
  } catch (error) {
    console.error(`[${new Date().toISOString()}] Conversion error:`, error);
    res.status(500).json({ error: "Failed to convert image" });
  }
});

app.post("/generate", upload.single("image"), async (req, res) => {
  try {
    if (!req.file)
      return res.status(400).json({ error: "No image file provided" });

    const text = req.body.text || "Default Title";

    const ext = (path.extname(req.file.originalname) || ".png")
      .replace(".", "")
      .toLowerCase();
    const supportedFormats = ["jpeg", "jpg", "png", "webp"];
    const format = supportedFormats.includes(ext)
      ? ext === "jpg"
        ? "jpeg"
        : ext
      : "png";

    let baseBuffer = req.file.buffer;
    if (!isSvg(baseBuffer)) {
      baseBuffer = await sharp(baseBuffer).png().toBuffer();
    }
    const img = await loadImage(baseBuffer);

    const width = img.width;
    const height = img.height;

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.drawImage(img, 0, 0, width, height);

    const gradientHeight = Math.min(0.4 * height, 400);
    const gradient = ctx.createLinearGradient(
      0,
      height - gradientHeight,
      0,
      height
    );
    gradient.addColorStop(0, "rgba(0,0,0,0)");
    gradient.addColorStop(1, "rgba(0,0,0,0.7)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, height - gradientHeight, width, gradientHeight);

    const requestedSize = parseInt(req.body.fontSize, 10);
    const fontSize = Number.isFinite(requestedSize)
      ? requestedSize
      : Math.floor(height * 0.06);

    if (req.body.style === "italic") {
      ctx.font = `italic ${fontSize}px "${FAMILY}"`;
    } else if (
      text.length <= 50 ||
      (req.body.weight || "").toLowerCase() === "bold"
    ) {
      ctx.font = `bold ${fontSize}px "${FAMILY}"`;
    } else {
      ctx.font = `${fontSize}px "${FAMILY}"`;
    }

    console.log("[DEBUG] ctx.font =", ctx.font);

    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";

    const words = text.split(" ");
    let line = "";
    const lines = [];
    const maxWidth = width - 100;

    for (let i = 0; i < words.length; i++) {
      const testLine = line + words[i] + " ";
      const { width: testWidth } = ctx.measureText(testLine);
      if (testWidth > maxWidth && i > 0) {
        lines.push(line);
        line = words[i] + " ";
      } else {
        line = testLine;
      }
    }
    lines.push(line);

    const lineHeight = Math.round(fontSize * 1.25);
    let y = height - 50;
    for (let i = lines.length - 1; i >= 0; i--) {
      ctx.fillText(lines[i], 50, y);
      y -= lineHeight;
    }

    const canvasBuffer = canvas.toBuffer("image/png");
    const sharpInstance = sharp(canvasBuffer);

    let output;
    if (format === "jpeg") {
      output = await sharpInstance.jpeg({ quality: 90 }).toBuffer();
      res.setHeader("Content-Type", "image/jpeg");
    } else if (format === "png") {
      output = await sharpInstance.png().toBuffer();
      res.setHeader("Content-Type", "image/png");
    } else if (format === "webp") {
      output = await sharpInstance.webp({ quality: 90 }).toBuffer();
      res.setHeader("Content-Type", "image/webp");
    } else {
      output = await sharpInstance.png().toBuffer();
      res.setHeader("Content-Type", "image/png");
    }

    res.send(output);
  } catch (error) {
    console.error("Error generating image:", error);
    res.status(500).json({ error: "Image generation failed" });
  }
});

app.post("/scrape", async (req, res) => {
  try {
    const { url } = req.body;
    if (!url) {
      return res.status(400).json({ error: "No URL provided" });
    }

    const { data } = await axios.get(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      },
    });

    const $ = cheerio.load(data);

    let image =
      $('meta[property="og:image"]').attr("content") ||
      $("article img").first().attr("src") ||
      null;

    let articleText = "";
    if ($("article").length) {
      articleText = $("article")
        .find("p")
        .map((_, el) => $(el).text())
        .get()
        .join("\n\n");
    } else {
      articleText = $("p")
        .map((_, el) => $(el).text())
        .get()
        .join("\n\n");
    }

    res.json({ image, article: articleText.trim() });
  } catch (err) {
    console.error("Scrape error:", err.message);
    res.status(500).json({ error: "Failed to scrape content" });
  }
});

app.post("/fetch-html", async (req, res) => {
  let browser;
  try {
    const { url } = req.body;
    if (!url || !/^https?:\/\//i.test(url)) {
      return res.status(400).json({ error: "Invalid URL" });
    }

    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });

    const cleanedText = await page.evaluate(() => {
      document
        .querySelectorAll("script, style, noscript")
        .forEach((el) => el.remove());
      return document.body.innerText.replace(/\s+/g, " ").trim();
    });

    const productUrls = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      const urls = anchors
        .map((a) => a.href)
        .filter(
          (href) =>
            /product|prod|item|p\//i.test(href) && !href.includes("category")
        );
      return Array.from(new Set(urls)).slice(0, 6);
    });

    res.json({ text: cleanedText, products: productUrls });
  } catch (err) {
    console.error("Fetch HTML error:", err.message);
    res.status(500).json({ error: "Failed to fetch rendered content" });
  } finally {
    if (browser) await browser.close();
  }
});

app.post("/get-html", async (req, res) => {
  let browser;
  try {
    const { url } = req.body;
    if (!url || !/^https?:\/\//i.test(url)) {
      return res.status(400).json({ error: "Invalid URL" });
    }

    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });

    const rawHtml = await page.content();

    res.json({ html: rawHtml });
  } catch (err) {
    console.error("Fetch HTML error:", err.message);
    res.status(500).json({ error: "Failed to fetch rendered content" });
  } finally {
    if (browser) await browser.close();
  }
});

const sanitizeFilename = (name) => {
  return name
    .replace(/[^\w\d-_.]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
};

const fileStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    let ext = ".jpg";
    if (req.body && req.body.extension) {
      let rawExt = req.body.extension.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (rawExt) ext = "." + rawExt;
    } else {
      const detected = path.extname(file.originalname);
      if (detected) ext = detected;
    }

    const base = path.basename(
      file.originalname,
      path.extname(file.originalname)
    );
    const safeBase = sanitizeFilename(base);
    const unique = Date.now() + "-" + Math.round(Math.random() * 1e6);
    const finalName = `${safeBase}-${unique}${ext}`;
    cb(null, finalName);
  },
});

const uploadToFolder = multer({ storage: fileStorage });

app.post("/upload", uploadToFolder.single("image"), (req, res) => {
  if (!req.file)
    return res.status(400).json({ error: "No image file uploaded" });

  const protocol = req.get("x-forwarded-proto") || "https";
  const publicUrl = `${protocol}://${req.get("host")}/uploads/${
    req.file.filename
  }`;

  res.json({
    success: true,
    filename: req.file.filename,
    extension: path.extname(req.file.filename).replace(".", ""),
    url: publicUrl,
    expires_in: "10 minutes",
  });
});

app.post("/resize", uploadToFolder.single("image"), async (req, res) => {
  try {
  } catch (err) {
    console.error("❌ Resize error:", err);
    res.status(500).send("Image processing failed.");
  }
});

function deleteOldUploads() {
  const now = Date.now();
  const TEN_MINUTES = 10 * 60 * 1000;

  fs.readdir(UPLOAD_DIR, (err, files) => {
    if (err) return console.error("[CLEANUP] Failed to read uploads dir:", err);

    files.forEach((file) => {
      const filePath = path.join(UPLOAD_DIR, file);
      fs.stat(filePath, (err, stats) => {
        if (err) return console.error("[CLEANUP] Failed to stat file:", file);

        if (now - stats.mtimeMs > TEN_MINUTES) {
          fs.unlink(filePath, (err) => {
            if (err) console.error(`[CLEANUP] Failed to delete ${file}:`, err);
            else console.log(`[CLEANUP] Deleted old file: ${file}`);
          });
        }
      });
    });
  });
}

setInterval(deleteOldUploads, 60 * 1000);
console.log("[CRON] Auto-delete job initialized (runs every 60 seconds)");

let lastCodeVerifier = null;

async function getValidAccessToken() {
  const tokens = JSON.parse(fs.readFileSync("tokens.json", "utf8"));
  const now = Math.floor(Date.now() / 1000);

  // Optionally, store expiry time when saving token
  if (tokens.expiry && now < tokens.expiry - 60) {
    return tokens.access_token; // still valid
  }

  console.log("🔄 Refreshing Canva access token...");
  const creds = Buffer.from(
    `${process.env.CANVA_CLIENT_ID}:${process.env.CANVA_CLIENT_SECRET}`
  ).toString("base64");

  const params = new URLSearchParams();
  params.append("grant_type", "refresh_token");
  params.append("refresh_token", tokens.refresh_token);

  const response = await axios.post(
    "https://www.canva.com/api/oauth/token",
    params,
    {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${creds}`,
      },
    }
  );

  const newTokens = {
    ...tokens,
    access_token: response.data.access_token,
    expires_in: response.data.expires_in,
    expiry: now + response.data.expires_in,
  };

  fs.writeFileSync("tokens.json", JSON.stringify(newTokens, null, 2));
  console.log("✅ Token refreshed!");

  return newTokens.access_token;
}

function generatePKCE() {
  const codeVerifier = crypto.randomBytes(64).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  return { codeVerifier, codeChallenge };
}

app.get("/auth", (req, res) => {
  // Generate PKCE pair
  const codeVerifier = crypto.randomBytes(64).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  // Store codeVerifier securely
  lastCodeVerifier = codeVerifier;

  const authUrl = new URL("https://www.canva.com/api/oauth/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", process.env.CANVA_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", process.env.CANVA_REDIRECT_URI);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set(
    "scope",
    "asset:read asset:write design:meta:read design:content:write"
  );

  res.redirect(authUrl.toString());
});

app.get("/auth/callback", async (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).send("Missing ?code");

  try {
    const creds = Buffer.from(
      `${process.env.CANVA_CLIENT_ID}:${process.env.CANVA_CLIENT_SECRET}`
    ).toString("base64");

    const body = [
      `grant_type=authorization_code`,
      `code=${encodeURIComponent(code)}`,
      `redirect_uri=${encodeURIComponent(process.env.CANVA_REDIRECT_URI)}`,
      `code_verifier=${encodeURIComponent(lastCodeVerifier)}`,
    ].join("&");

    const tokenRes = await axios.post(
      "https://www.canva.com/api/oauth/token",
      body,
      {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${creds}`,
        },
      }
    );

    const tokens = tokenRes.data;
    const now = Math.floor(Date.now() / 1000);
    tokens.expiry = now + tokens.expires_in;

    fs.writeFileSync("tokens.json", JSON.stringify(tokens, null, 2));
    console.log("✅ Canva Access Token saved to tokens.json");

    res.send("✅ Canva Authorization Success! Token saved, check console.");
  } catch (err) {
    console.error(
      "❌ Token exchange error:",
      err.response?.data || err.message,
      err.response?.status || ""
    );
    res.status(500).send("OAuth exchange failed. Check server logs.");
  }
});

app.get("/canva/designs", async (req, res) => {
  try {
    const accessToken = await getValidAccessToken();
    const response = await axios.get("https://api.canva.com/rest/v1/designs", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    res.json(response.data);
  } catch (err) {
    console.error("❌ Canva designs error:", err.response?.data || err.message);
    res.status(500).send("Failed to fetch designs.");
  }
});

app.post("/canva/generate", async (req, res) => {
  const { template_id, text, image_url } = req.body;
  if (!template_id)
    return res.status(400).json({ error: "Missing template_id" });

  // Placeholder for actual Canva API interaction
  console.log(`[CANVA] Generating design for template ${template_id}`);
  console.log(`[CANVA] Text: ${text}`);
  console.log(`[CANVA] Image URL: ${image_url}`);

  // Mock response for now
  res.json({
    success: true,
    message: "Simulated Canva design generated.",
    template_id,
    filled_text: text,
    filled_image: image_url,
    output_url: "https://example.com/generated-image.png",
  });
});

app.post("/canva/duplicate", async (req, res) => {
  try {
    const { text, image, contextual_bubble_1, contextual_bubble_2 } = req.body;

    let template_id;
    if (contextual_bubble_1 && contextual_bubble_2) {
      template_id = process.env.CANVA_TEMPLATE_TWO_BUBBLE;
    } else if (contextual_bubble_1 || contextual_bubble_2) {
      template_id = process.env.CANVA_TEMPLATE_ONE_BUBBLE;
    } else {
      template_id = process.env.CANVA_TEMPLATE_NO_BUBBLE;
    }

    const accessToken = await getValidAccessToken();

    const response = await axios.post(
      `https://api.canva.com/rest/v1/designs/${template_id}/duplicate`,
      { title: `Auto-generated ${Date.now()}` },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      }
    );

    const newDesign = response.data;

    console.log("✅ Duplicated design:", newDesign);
    res.json({
      success: true,
      design_id: newDesign.id,
      edit_url: newDesign.urls?.edit_url,
      view_url: newDesign.urls?.view_url,
      template_used: template_id,
      message: "Design duplicated successfully",
    });
  } catch (err) {
    console.error("❌ Canva duplicate error:", {
      status: err.response?.status,
      headers: err.response?.headers,
      data: err.response?.data?.error || err.response?.data || err.message,
    });

    res.status(500).send("Failed to duplicate design.");
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`[${new Date().toISOString()}] Server running on port ${PORT}`);
  console.log(`[${new Date().toISOString()}] Ready to accept image requests`);
});
