# Gmail Delete MCP Server

Claude.ai ke liye Gmail delete MCP server — Promotions, Social, Updates bulk delete support ke saath.

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Environment Variables (Netlify Dashboard mein set karo)
```
GMAIL_CLIENT_ID=your_google_oauth_client_id
GMAIL_CLIENT_SECRET=your_google_oauth_client_secret
GMAIL_REFRESH_TOKEN=your_refresh_token
```

### 3. Deploy to Netlify
```bash
# Netlify CLI install
npm install -g netlify-cli

# Login
netlify login

# Deploy
netlify deploy --prod
```

## Claude.ai mein Connect Karo

1. Claude.ai → Settings → Connectors
2. "Add MCP Server" click karo
3. URL daalo: `https://YOUR-SITE.netlify.app/.netlify/functions/mcp`
4. Save karo

## Available Tools

| Tool | Description |
|------|-------------|
| `gmail_delete_promotions` | Promotions tab ke sab mails trash karo |
| `gmail_delete_social` | Social tab ke sab mails trash karo |
| `gmail_delete_updates` | Updates tab ke sab mails trash karo |
| `gmail_delete_by_query` | Custom query se mails delete karo |
| `gmail_empty_trash` | Trash permanently empty karo |
| `gmail_storage_info` | Gmail storage info dekho |
