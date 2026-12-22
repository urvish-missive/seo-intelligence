# Missive SEO Intelligence Platform — AI Assistant Setup Guide

## Phase 8: Local AI Assistant with Ollama & Qwen

This guide outlines how to configure, verify, and maintain the local AI assistant in the Missive Digital SEO Intelligence Platform.

---

## 1. Architecture & Privacy Principles

The AI assistant runs **100% locally** using Ollama and the Qwen family of reasoning models.

- **Zero Cloud AI Leakage (except email summaries, if you turn on Gemini):** Unless a Gemini key is set (see "Gemini for email summaries" below), no client data, credentials, analytics metrics, or SEO findings are ever transmitted to OpenAI, Anthropic, Google Gemini, or any external third-party cloud.
- **Strict Read-Only Advisory:** The assistant functions as an analytical diagnostic partner. It cannot mutate site settings, DNS records, or database configurations.
- **Credential Stripping:** All prompts pass through `aiGuardrailService` to ensure API keys, database hashes, and tokens are scrubbed before inference.

---

## 2. Hardware Recommendations

| Model | Parameters | Minimum RAM | Recommended GPU / VRAM | Use Case |
|---|---|---|---|---|
| **qwen2.5:7b** *(Default)* | 8 Billion | 16 GB RAM | 6-8 GB VRAM (RTX 3060+) | Fast, high-accuracy SEO consultation |
| **qwen2.5:7b** | 7 Billion | 12 GB RAM | 6 GB VRAM | Lightweight / laptop usage |
| **qwen2.5:14b** | 14 Billion | 24 GB RAM | 10-12 GB VRAM (RTX 3080+) | Complex multi-domain audits |
| **qwen2.5:32b** | 32 Billion | 32 GB RAM | 16-24 GB VRAM (RTX 3090/4090) | Deep enterprise analysis |

---

## 3. Installation Guide

### Windows
1. Download the Windows installer from [ollama.com/download/windows](https://ollama.com/download/windows).
2. Run the installer `OllamaSetup.exe`.
3. Open PowerShell or Windows Terminal and start the service:
   ```powershell
   ollama serve
   ```
4. Pull the recommended SEO model:
   ```powershell
   ollama pull qwen2.5:7b
   ```

### macOS
1. Download from [ollama.com/download/mac](https://ollama.com/download/mac) or install via Homebrew:
   ```bash
   brew install ollama
   ollama serve
   ollama pull qwen2.5:7b
   ```

### Linux / Docker
```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama serve
ollama pull qwen2.5:7b
```

---

## 4. Verification

Verify that Ollama is responding on `localhost:11434`:

```bash
# Check installed models
curl http://127.0.0.1:11434/api/tags
```

Expected JSON response:
```json
{
  "models": [
    {
      "name": "qwen2.5:7b",
      "model": "qwen2.5:7b",
      "size": 5200000000
    }
  ]
}
```

---

## 5. Platform Configuration

The platform backend connects to Ollama using environment variables in `backend/.env`:

```env
# Local Ollama AI Engine
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:7b
OLLAMA_TIMEOUT_MS=120000
OLLAMA_MAX_CONTEXT_TOKENS=8000
```

### Workspace Customization
Workspace administrators can customize the active model, temperature, and context length directly in the UI under **AI Assistant** or via API `PUT /api/v1/workspaces/:workspaceId/ai/config`.

---

## 6. Troubleshooting

### 1. "Ollama is not reachable at http://127.0.0.1:11434"
- Ensure Ollama is running (`ollama serve`).
- Verify firewall allows local communication on port `11434`.

### 2. "Model 'qwen2.5:7b' not found in local Ollama"
- Run `ollama pull qwen2.5:7b` from your terminal.
- Refresh the UI page; the indicator pill will turn green.

### 3. Out of Memory (OOM) / CUDA Error
- If your GPU lacks VRAM, Ollama will automatically fall back to CPU inference.
- To reduce memory footprint, switch to `qwen2.5:7b` in workspace settings.

---

## 7. AI summary in client emails on the live server

The daily, weekly and monthly client emails start with an AI summary. The live
server (Hostinger) cannot run Ollama itself, so it calls an Ollama on another
machine that is always on. If that machine can't be reached, the email still goes
out with the standard summary; the log then says
`AI summary unavailable for <client>, using the standard summary`.

### What the machine needs
- Always on, at least on Monday morning in each client's time zone (weekly emails),
  and every morning if daily emails are on.
- At least 8 GB of free memory for `qwen2.5:7b`. A summary takes about 1–3 minutes
  on an ordinary PC without a graphics card.
- Ollama installed and the model pulled: `ollama pull qwen2.5:7b`.

### Make it reachable safely (never open port 11434 to the internet)

**Option A: Cloudflare Tunnel (a PC in the office, no open ports)**
1. Install `cloudflared` on that machine and create a tunnel to `http://localhost:11434`
   with a hostname such as `ollama.missive.digital`.
2. In Cloudflare Zero Trust, protect that hostname with an Access application whose
   only policy is a **Service Token**. Copy the token's Client ID and Secret.
3. On the live server's environment set:
   ```
   OLLAMA_BASE_URL=https://ollama.missive.digital
   OLLAMA_CF_ACCESS_CLIENT_ID=<client id>
   OLLAMA_CF_ACCESS_CLIENT_SECRET=<client secret>
   ```

**Option B: a small server (VPS) with a reverse proxy**
1. Run Ollama on the VPS, listening on localhost only.
2. Put Caddy or nginx in front with HTTPS and require the header
   `Authorization: Bearer <long random key>`.
3. On the live server set `OLLAMA_BASE_URL=https://<your host>` and
   `OLLAMA_API_KEY=<the same key>`.

If a workspace has its own Ollama URL under AI settings, that URL is used instead
of `OLLAMA_BASE_URL` (the key/token above is still sent).

### Other settings
- `OLLAMA_EMAIL_TIMEOUT_MS`: how long a scheduled email waits for the AI (default 180000 = 3 min).
  It tries twice, 20 s apart, before using the standard summary. Preview and Send now
  try once for up to 90 s, so the page doesn't time out.
- `OLLAMA_MODEL`: model name (default `qwen2.5:7b`).

### Gemini for email summaries (optional)
Set these on the server and restart the backend:
```
GEMINI_API_KEY=<your key>
GEMINI_API_KEY_2=<optional backup key>
GEMINI_MODEL=gemini-3.5-flash-lite
```
- Used only for client emails: the report summary, and the explanation and fix steps in alerts.
  Everything else stays on Ollama. For alerts, the alert text and its evidence (page addresses, script
  error messages, traffic sources) are sent to Google.
- Order: Gemini key 1, Gemini key 2, Ollama, then the standard summary.
- The client's name, website names, report numbers, top country, and the main pages, search terms and
  traffic sources behind the changes are sent to Google. So are totals from Missive tracking (visitors,
  forms sent, enquiry rates, page problems), but never anything about a single visitor.
  Use a paid-tier key for client data: Google may use free-tier content to improve its products.
- Google's limits are per project, so a backup key only helps with limits if it is from another project.

### Check it works
After restarting the backend, open **Preview** in a client's email settings (or use
Send now with your own address), or watch the log on the next run: the summary card says **✦ AI summary** when the AI
wrote it, and just **Summary** when the standard one was used.
