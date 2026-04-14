const { google } = require("googleapis");

function getOAuth2Client() {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
    "https://developers.google.com/oauthplayground"
  );
  oauth2Client.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
  return oauth2Client;
}

async function searchMessages(gmail, query, maxResults = 500) {
  const allMessages = [];
  let pageToken = undefined;
  do {
    const res = await gmail.users.messages.list({
      userId: "me", q: query,
      maxResults: Math.min(maxResults - allMessages.length, 500),
      pageToken,
    });
    allMessages.push(...(res.data.messages || []));
    pageToken = res.data.nextPageToken;
  } while (pageToken && allMessages.length < maxResults);
  return allMessages;
}

async function trashMessages(gmail, messageIds) {
  const results = { success: 0, failed: 0 };
  for (let i = 0; i < messageIds.length; i += 50) {
    const batch = messageIds.slice(i, i + 50);
    await Promise.all(batch.map(async (id) => {
      try { await gmail.users.messages.trash({ userId: "me", id }); results.success++; }
      catch { results.failed++; }
    }));
  }
  return results;
}

const TOOLS = [
  {
    name: "gmail_delete_promotions",
    description: "Delete all emails from Gmail Promotions category. Moves them to Trash.",
    inputSchema: { type: "object", properties: { max_emails: { type: "number" } } },
  },
  {
    name: "gmail_delete_social",
    description: "Delete all emails from Gmail Social category. Moves them to Trash.",
    inputSchema: { type: "object", properties: { max_emails: { type: "number" } } },
  },
  {
    name: "gmail_delete_updates",
    description: "Delete all emails from Gmail Updates category. Moves them to Trash.",
    inputSchema: { type: "object", properties: { max_emails: { type: "number" } } },
  },
  {
    name: "gmail_delete_by_query",
    description: "Delete Gmail emails matching a custom search query. Moves them to Trash.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Gmail search query" },
        max_emails: { type: "number" }
      },
      required: ["query"]
    },
  },
  {
    name: "gmail_empty_trash",
    description: "Permanently empty the Gmail Trash folder.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "gmail_storage_info",
    description: "Get Gmail storage and account information.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "gmail_send_email",
    description: "Send an email via Gmail.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email address" },
        subject: { type: "string", description: "Email subject" },
        body: { type: "string", description: "Email body (plain text)" },
        cc: { type: "string", description: "CC email address (optional)" },
      },
      required: ["to", "subject", "body"],
    },
  },
];

async function handleTool(name, input) {
  const auth = getOAuth2Client();
  const gmail = google.gmail({ version: "v1", auth });

  const categoryMap = {
    gmail_delete_promotions: "category:promotions",
    gmail_delete_social: "category:social",
    gmail_delete_updates: "category:updates",
  };

  if (categoryMap[name]) {
    const messages = await searchMessages(gmail, categoryMap[name], input.max_emails || 500);
    if (!messages.length) return { message: `No emails found in ${name.replace("gmail_delete_", "")} category.` };
    const result = await trashMessages(gmail, messages.map(m => m.id));
    return { message: `✅ ${result.success} emails moved to Trash from ${name.replace("gmail_delete_", "")} category.`, ...result };
  }

  if (name === "gmail_delete_by_query") {
    const messages = await searchMessages(gmail, input.query, input.max_emails || 500);
    if (!messages.length) return { message: `No emails found for: "${input.query}"` };
    const result = await trashMessages(gmail, messages.map(m => m.id));
    return { message: `✅ ${result.success} emails moved to Trash matching: "${input.query}"`, ...result };
  }

  if (name === "gmail_empty_trash") {
    const messages = await searchMessages(gmail, "in:trash", 1000);
    if (!messages.length) return { message: "Trash is already empty." };
    await Promise.all(messages.map(m => gmail.users.messages.delete({ userId: "me", id: m.id }).catch(() => {})));
    return { message: `🗑️ Permanently deleted ${messages.length} emails from Trash.` };
  }

  if (name === "gmail_storage_info") {
    const profile = await gmail.users.getProfile({ userId: "me" });
    return { email: profile.data.emailAddress, total_messages: profile.data.messagesTotal, total_threads: profile.data.threadsTotal };
  }

  if (name === "gmail_send_email") {
    const raw = Buffer.from(
      `To: ${input.to}\r\nSubject: ${input.subject}\r\n` +
      (input.cc ? `Cc: ${input.cc}\r\n` : "") +
      `Content-Type: text/plain; charset=utf-8\r\n\r\n${input.body}`
    ).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
    return { message: `✅ Email sent to ${input.to} successfully!` };
  }

  throw new Error(`Unknown tool: ${name}`);
}

async function handleMCPRequest(body) {
  const { method, params, id } = body;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0", id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "gmail-delete-mcp", version: "1.0.0" },
      },
    };
  }

  if (method === "notifications/initialized") return { jsonrpc: "2.0", id, result: {} };

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }

  if (method === "tools/call") {
    const { name, arguments: args } = params;
    try {
      const result = await handleTool(name, args || {});
      return {
        jsonrpc: "2.0", id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
      };
    } catch (err) {
      return { jsonrpc: "2.0", id, error: { code: -32000, message: err.message } };
    }
  }

  return { jsonrpc: "2.0", id, result: {} };
}

exports.handler = async (event) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS, DELETE",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
  };

  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };

  const path = event.path || "";

  // SSE endpoint
  if (event.httpMethod === "GET" && path.includes("/sse")) {
    const proto = event.headers["x-forwarded-proto"] || "https";
    const host = event.headers.host;
    const sessionId = `s_${Date.now()}`;
    const messageUrl = `${proto}://${host}/.netlify/functions/mcp/message?sessionId=${sessionId}`;

    return {
      statusCode: 200,
      headers: {
        ...headers,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
      },
      body: `event: endpoint\ndata: ${messageUrl}\n\n`,
    };
  }

  // Message endpoint
  if (event.httpMethod === "POST" && path.includes("/message")) {
    try {
      const body = JSON.parse(event.body || "{}");
      const response = await handleMCPRequest(body);
      return {
        statusCode: 200,
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(response),
      };
    } catch (err) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
  }

  // Direct POST fallback
  if (event.httpMethod === "POST") {
    try {
      const body = JSON.parse(event.body || "{}");
      const response = await handleMCPRequest(body);
      return {
        statusCode: 200,
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(response),
      };
    } catch (err) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
  }

  // Health check GET
  return {
    statusCode: 200,
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "Gmail MCP Server is running ✅", tools: TOOLS.map(t => t.name) }),
  };
};
