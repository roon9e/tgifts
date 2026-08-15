require("dotenv").config({ quiet: true });
const { TelegramClient, Api } = require("teleproto");
const { StringSession } = require("teleproto/sessions");
const input = require("input");
const readline = require("readline");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

// --- Safe .env updater that never corrupts or deletes existing keys ---
function updateEnvKey(key, value) {
  const envPath = path.resolve(process.cwd(), ".env");
  let lines = [];
  if (fs.existsSync(envPath)) {
    lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  }

  let found = false;
  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith(`${key}=`)) {
      found = true;
      return `${key}=${value}`;
    }
    return line;
  });

  if (!found) {
    updatedLines.push(`${key}=${value}`);
  }

  // Remove trailing empty lines and save
  const cleanContent = updatedLines.filter((l, idx, arr) => !(idx === arr.length - 1 && l === "")).join("\n") + "\n";
  fs.writeFileSync(envPath, cleanContent, "utf-8");
}

class TerminalUI {
  constructor() {
    this.total = 0;
    this.current = 0;
    this.statusText = "";
    this.barLength = 25;
    this.initialized = false;
  }

  init(total) {
    this.total = total;
    this.current = 0;
    this.statusText = "Starting...";
    this.initialized = true;
    process.stdout.write("\n\n");
    this.render();
  }

  update(current, statusText) {
    this.current = current;
    if (statusText) this.statusText = statusText;
    this.render();
  }

  render() {
    if (!this.initialized) return;
    const percent = this.total > 0 ? Math.round((this.current / this.total) * 100) : 0;
    const filled = this.total > 0 ? Math.round((this.barLength * this.current) / this.total) : 0;
    const bar = "█".repeat(filled) + "░".repeat(Math.max(0, this.barLength - filled));

    const cols = process.stdout.columns || 80;
    const progressLine = `[${bar}] ${percent}% (${this.current}/${this.total})`.padEnd(cols - 1);
    const rawStatus = `Status: ${this.statusText}`;
    const statusLine = (rawStatus.length >= cols ? rawStatus.slice(0, cols - 4) + "..." : rawStatus).padEnd(cols - 1);

    readline.cursorTo(process.stdout, 0);
    readline.moveCursor(process.stdout, 0, -1);
    readline.clearLine(process.stdout, 0);
    process.stdout.write(progressLine + "\n");
    readline.clearLine(process.stdout, 0);
    process.stdout.write(statusLine);
  }

  finish(message) {
    if (!this.initialized) return;
    readline.cursorTo(process.stdout, 0);
    readline.moveCursor(process.stdout, 0, -1);
    readline.clearScreenDown(process.stdout);
    console.log(`✓ ${message}\n`);
    this.initialized = false;
  }
}

async function saveMedia(client, document, filenamePrefix, outputDir, ui) {
  if (!document) return;

  const tgsPath = path.join(outputDir, `${filenamePrefix}.tgs`);
  const jsonPath = path.join(outputDir, `${filenamePrefix}.json`);

  if (fs.existsSync(tgsPath) && fs.statSync(tgsPath).size > 0) {
    ui.update(ui.current, `[Cached] Skipping ${filenamePrefix}`);
    return;
  }

  ui.update(ui.current, `Downloading ${filenamePrefix}...`);

  try {
    const buffer = await client.downloadMedia(document);
    if (buffer && buffer.length > 0) {
      fs.writeFileSync(tgsPath, buffer);

      try {
        const jsonBuffer = zlib.gunzipSync(buffer);
        fs.writeFileSync(jsonPath, jsonBuffer);
      } catch {
        fs.writeFileSync(jsonPath, buffer);
      }

      ui.update(ui.current, `[Saved] ${filenamePrefix}`);
    }
  } catch (err) {
    ui.update(ui.current, `[Failed] ${filenamePrefix}: ${err.message}`);
  }
}

(async () => {
  console.log("=========================================");
  console.log("       Telegram Asset Downloader         ");
  console.log("=========================================\n");

  // 1. Credentials (read from .env or prompt and store; refuse if empty)
  let apiIdStr = (process.env.API_ID || "").trim();
  if (!apiIdStr) {
    apiIdStr = (await input.text("Enter your custom API ID (from my.telegram.org): ")).trim();
    if (!apiIdStr || isNaN(parseInt(apiIdStr, 10))) {
      console.error("\n[Error] Valid API_ID is required to run. Aborting.");
      process.exit(1);
    }
    updateEnvKey("API_ID", apiIdStr);
  }
  const apiId = parseInt(apiIdStr, 10);

  let apiHash = (process.env.API_HASH || "").trim();
  if (!apiHash) {
    apiHash = (await input.text("Enter your custom API Hash (from my.telegram.org): ")).trim();
    if (!apiHash) {
      console.error("\n[Error] API_HASH is required to run. Aborting.");
      process.exit(1);
    }
    updateEnvKey("API_HASH", apiHash);
  }

  // 2. Proxy handling
  let proxyConfig = undefined;
  let useProxy = false;

  if (process.env.USE_PROXY !== undefined && process.env.USE_PROXY.trim() !== "") {
    useProxy = process.env.USE_PROXY.trim().toLowerCase() === "true";
  } else {
    const useProxyChoice = await input.text("Use SOCKS5 Proxy? (y/N) [default: N]: ");
    useProxy = useProxyChoice.trim().toLowerCase() === "y";
    updateEnvKey("USE_PROXY", useProxy ? "true" : "false");
  }

  if (useProxy) {
    let proxyIp = (process.env.PROXY_IP || "").trim();
    if (!proxyIp) {
      proxyIp = (await input.text("Enter SOCKS5 Proxy IP [default: 127.0.0.1]: ")).trim() || "127.0.0.1";
      updateEnvKey("PROXY_IP", proxyIp);
    }

    let proxyPort = (process.env.PROXY_PORT || "").trim();
    if (!proxyPort) {
      proxyPort = (await input.text("Enter SOCKS5 Proxy Port [default: 1080]: ")).trim() || "1080";
      updateEnvKey("PROXY_PORT", proxyPort);
    }

    proxyConfig = {
      ip: proxyIp,
      port: parseInt(proxyPort, 10),
      socksType: 5,
    };
    console.log(`[Proxy] SOCKS5 configured: ${proxyConfig.ip}:${proxyConfig.port}`);
  }

  // 3. Download Mode Choice
  const defaultMode = (process.env.DOWNLOAD_MODE || "3").trim();
  console.log("\nSelect Download Mode:");
  console.log("  [1] Regular Gifts only (149 standard items)");
  console.log("  [2] NFT Models & Patterns only (Collectible attributes)");
  console.log("  [3] Both (Regular Gifts + NFT Models)");
  const chosenMode = await input.text(`Choose mode (1/2/3) [default: ${defaultMode}]: `);
  const mode = chosenMode.trim() || defaultMode;
  console.log("");

  // 4. Session & Client Initialization
  const savedSession = (process.env.SESSION_STRING || "").trim();
  const stringSession = new StringSession(savedSession);

  const client = new TelegramClient(stringSession, apiId, apiHash, {
    proxy: proxyConfig,
    connectionRetries: 5,
    timeout: 30,
  });

  client.setLogLevel("error");

  try {
    console.log("Connecting to Telegram...");
    await client.start({
      phoneNumber: async () => {
        let phone = (process.env.PHONE_NUMBER || "").trim();
        if (!phone) {
          phone = (await input.text("Enter phone number: ")).trim();
          updateEnvKey("PHONE_NUMBER", phone);
        }
        return phone;
      },
      password: async () => {
        let pwd = process.env.PASSWORD_2FA !== undefined ? process.env.PASSWORD_2FA : "";
        if (pwd === "" && !savedSession) {
          pwd = await input.text("Enter 2FA password (if set): ");
          if (pwd) updateEnvKey("PASSWORD_2FA", pwd);
        }
        return pwd;
      },
      phoneCode: async () => await input.text("Enter Telegram verification code: "),
      onError: (err) => console.error("Client error callback:", err),
    });
  } catch (err) {
    console.error("\n[Authentication Error]:", err.message || err);
    if (err.errorMessage) {
      console.error("[Telegram Error Code]:", err.errorMessage);
    }
    process.exit(1);
  }

  // Save session token so verification is never asked again
  const currentSession = client.session.save();
  if (currentSession && currentSession !== savedSession) {
    updateEnvKey("SESSION_STRING", currentSession);
    console.log("Session saved to .env for future passwordless runs.");
  }

  console.log("Authenticated successfully!");
  console.log("Fetching catalog from Telegram...");
  const catalog = await client.invoke(new Api.payments.GetStarGifts({ hash: 0 }));

  const ui = new TerminalUI();

  // Mode 1 or 3: Regular Gifts
  if (mode === "1" || mode === "3") {
    const outputDir = "./regular_gifts";
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

    console.log(`\n--- Processing Regular Gifts (${catalog.gifts.length} total) ---`);
    ui.init(catalog.gifts.length);

    for (let i = 0; i < catalog.gifts.length; i++) {
      const gift = catalog.gifts[i];
      ui.update(i + 1, `Checking gift ${gift.id}`);

      if (gift.sticker) {
        await saveMedia(client, gift.sticker, `gift_${gift.id}`, outputDir, ui);
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    ui.finish("Regular Gifts completed!");
  }

  // Mode 2 or 3: NFT Models & Patterns
  if (mode === "2" || mode === "3") {
    const outputDir = "./nft_models";
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

    console.log(`\n--- Processing NFT Models & Patterns (${catalog.gifts.length} catalog items) ---`);
    ui.init(catalog.gifts.length);

    for (let i = 0; i < catalog.gifts.length; i++) {
      const gift = catalog.gifts[i];
      ui.update(i + 1, `Checking gift ${gift.id}`);

      if (gift.upgradeStars || gift.canUpgrade) {
        try {
          const upgradeInfo = await client.invoke(
            new Api.payments.GetStarGiftUpgradeAttributes({ giftId: gift.id })
          );

          if (upgradeInfo && upgradeInfo.attributes) {
            for (const attr of upgradeInfo.attributes) {
              if (attr.className === "StarGiftAttributeModel" && attr.document) {
                const name = (attr.name || `model_${attr.document.id}`).replace(/[^a-zA-Z0-9_-]/g, "_");
                await saveMedia(client, attr.document, `nft_model_${gift.id}_${name}`, outputDir, ui);
              }
              if (attr.className === "StarGiftAttributePattern" && attr.document) {
                const name = (attr.name || `pattern_${attr.document.id}`).replace(/[^a-zA-Z0-9_-]/g, "_");
                await saveMedia(client, attr.document, `nft_pattern_${gift.id}_${name}`, outputDir, ui);
              }
            }
          }
        } catch (err) {
          if (!err.message.includes("STARGIFT_INVALID")) {
            ui.update(i + 1, `Notice (${gift.id}): ${err.message}`);
          }
        }
      } else {
        ui.update(i + 1, `[Skipped non-NFT] Gift ${gift.id}`);
      }

      await new Promise((r) => setTimeout(r, 60));
    }
    ui.finish("NFT Models & Patterns completed!");
  }

  console.log("Finished successfully. Exiting.");
  process.exit(0);
})();