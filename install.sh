#!/usr/bin/env bash
set -e

REPO_RAW_URL="https://raw.githubusercontent.com/roon9e/tgifts/main"

echo "======================================================"
echo "    Telegram Gifts & NFT Downloader Setup (Bash)     "
echo "======================================================"

# ======================================================
# 0. Check system dependencies
# ======================================================

echo "[-] Checking system dependencies..."

# Check apt
if ! command -v apt >/dev/null 2>&1; then
    echo "[!] apt not found."
    echo "[!] This installer currently supports Debian/Ubuntu systems."
    exit 1
fi

# Check root
if [ "$EUID" -ne 0 ]; then
    echo "[!] Please run this installer as root."
    echo "[!] Example: sudo bash install.sh"
    exit 1
fi

# Install missing system packages
MISSING_PACKAGES=()

if ! command -v node >/dev/null 2>&1; then
    MISSING_PACKAGES+=("nodejs")
fi

if ! command -v npm >/dev/null 2>&1; then
    MISSING_PACKAGES+=("npm")
fi

if ! command -v curl >/dev/null 2>&1; then
    MISSING_PACKAGES+=("curl")
fi

if [ ${#MISSING_PACKAGES[@]} -gt 0 ]; then
    echo "[!] Missing packages: ${MISSING_PACKAGES[*]}"
    echo "[-] Updating apt..."

    apt update

    echo "[-] Installing missing packages..."
    apt install -y "${MISSING_PACKAGES[@]}"
fi

# Verify everything actually installed
echo "[-] Verifying system dependencies..."

FAILED=0

for CMD in node npm curl; do
    if command -v "$CMD" >/dev/null 2>&1; then
        echo "[OK] $CMD: $(command -v "$CMD")"
    else
        echo "[FAIL] $CMD is still missing!"
        FAILED=1
    fi
done

if [ "$FAILED" -ne 0 ]; then
    echo "[!] Some system dependencies could not be installed."
    exit 1
fi

echo "[OK] Node.js version: $(node --version)"
echo "[OK] npm version: $(npm --version)"

# ======================================================
# 1. Initialize npm project
# ======================================================

if [ ! -f "package.json" ]; then
    echo "[-] Initializing package.json..."
    npm init -y > /dev/null 2>&1
fi

# ======================================================
# 2. Install npm dependencies
# ======================================================

echo "[-] Installing npm dependencies..."

if ! npm install teleproto input socks dotenv --no-audit --no-fund; then
    echo "[!] Failed to install npm dependencies."
    exit 1
fi

# Verify npm packages
echo "[-] Verifying npm dependencies..."

NPM_PACKAGES=("teleproto" "input" "socks" "dotenv")

for PACKAGE in "${NPM_PACKAGES[@]}"; do
    if npm list "$PACKAGE" --depth=0 >/dev/null 2>&1; then
        VERSION=$(node -p "require('./node_modules/$PACKAGE/package.json').version" 2>/dev/null || echo "unknown")
        echo "[OK] $PACKAGE: $VERSION"
    else
        echo "[FAIL] npm package missing: $PACKAGE"
        FAILED=1
    fi
done

if [ "$FAILED" -ne 0 ]; then
    echo "[!] Some npm dependencies are missing."
    exit 1
fi

echo "[OK] All npm dependencies installed."

# ======================================================
# 3. Setup .gitignore
# ======================================================

if [ ! -f ".gitignore" ]; then
    cat << 'EOF' > .gitignore
.env
*.session
regular_gifts/
nft_models/
node_modules/
EOF

    echo "[-] Created .gitignore"
fi

# ======================================================
# 4. Download fetch.js
# ======================================================

if [ -f "fetch.js" ]; then
    echo "[-] Found local fetch.js, skipping remote download."
else
    echo "[-] Local fetch.js not found. Downloading from repository..."

    if ! curl -fsSL "${REPO_RAW_URL}/fetch.js" -o fetch.js; then
        echo "[!] Failed to download fetch.js from repository."
        exit 1
    fi

    echo "[OK] fetch.js downloaded."
fi

# ======================================================
# 5. Check fetch.js
# ======================================================

if [ ! -s "fetch.js" ]; then
    echo "[!] fetch.js is empty or missing."
    exit 1
fi

echo "[OK] fetch.js exists."

# Check JavaScript syntax
echo "[-] Checking fetch.js syntax..."

if ! node --check fetch.js; then
    echo "[!] fetch.js contains a JavaScript syntax error."
    exit 1
fi

echo "[OK] fetch.js syntax is valid."

# ======================================================
# 6. Interactive .env Setup
# ======================================================

if [ ! -f ".env" ]; then
    echo ""
    echo "======================================================"
    echo "              API CREDENTIALS REQUIRED                "
    echo "======================================================"

    read -p "Enter API_ID: " INPUT_API_ID < /dev/tty || true

    if [ -z "$INPUT_API_ID" ]; then
        echo "[!] API_ID cannot be empty."
        exit 1
    fi

    read -p "Enter API_HASH: " INPUT_API_HASH < /dev/tty || true

    if [ -z "$INPUT_API_HASH" ]; then
        echo "[!] API_HASH cannot be empty."
        exit 1
    fi

    read -p "Enter Phone Number (e.g. +79...): " PHONE_NUMBER < /dev/tty || true
    read -p "Enter 2FA Password (leave empty if none): " PASSWORD_2FA < /dev/tty || true

    read -p "Use SOCKS5 Proxy? (y/N): " USE_PROXY_CHOICE < /dev/tty || true

    if [[ "$USE_PROXY_CHOICE" =~ ^[Yy]$ ]]; then
        USE_PROXY="true"

        read -p "Enter Proxy IP [127.0.0.1]: " INPUT_PROXY_IP < /dev/tty || true
        PROXY_IP=${INPUT_PROXY_IP:-127.0.0.1}

        read -p "Enter Proxy Port [1080]: " INPUT_PROXY_PORT < /dev/tty || true
        PROXY_PORT=${INPUT_PROXY_PORT:-1080}
    else
        USE_PROXY="false"
        PROXY_IP="127.0.0.1"
        PROXY_PORT="1080"
    fi

    cat <<EOF > .env
API_ID=$INPUT_API_ID
API_HASH=$INPUT_API_HASH
PHONE_NUMBER=$PHONE_NUMBER
PASSWORD_2FA=$PASSWORD_2FA
USE_PROXY=$USE_PROXY
PROXY_IP=$PROXY_IP
PROXY_PORT=$PROXY_PORT
DOWNLOAD_MODE=3
SESSION_STRING=
EOF

    chmod 600 .env

    echo "[OK] Saved credentials to .env"
else
    echo "[-] .env already exists, skipping configuration."
fi

# ======================================================
# 7. Start downloader
# ======================================================

echo ""
echo "======================================================"
echo "              Starting downloader                     "
echo "======================================================"

node fetch.js < /dev/tty
