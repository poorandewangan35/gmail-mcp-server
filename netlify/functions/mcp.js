const { google } = require("googleapis");

function getOAuth2Client() {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
    "https://developers.google.com/oauthplayground"
  );
  oauth2Client.setCredentials({
    refresh_token: process.env.GMAIL_REFRESH_TOKEN,
  });
  return oauth2Client;
}

async function searchMessages(gmail, query, maxResults = 500) {
  const allMessages = [];
  let pageToken = undefined;
  do {
    const res = await gmail.users.messages.list({
      userId: "me",
      q: query,
      maxResults: Math.min(maxResults - allMessages.length, 500),
      pageToken,
    });
    const msgs = res.data.messages || [];
    allMessages.push(...msgs);
    pageToken = res.data.nextPageToken;
  } while (pageToken && allMessages.length < maxResults);
  return allMessages;
}

async function trashMessages(gmail, messageIds) {
  const results = { success: 0, failed: 0, errors: [] };
  const batchSize = 50;
  for (let i = 0; i < messageIds.length; i += batchSize) {
    const batch = messageIds.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (id) => {
        try {
          await gmail.users.messages.trash({ userId: "me", id });
          results.success++;
        } catch (err) {
          results.failed++;
          results.errors.push(`${id}: ${err.message}`);
        }
      })
    );
  }
  return results;
}

const TOOLS = [
  {
    name: "gmail_delete_promotions",
    description: "Delete all emails from Gmail Promotions category (tab). Moves them to Trash.",
    input_schema: { type: "object", properties: { max_emails: { type: "number", description: "Maximum number of emails to delete (default: 500)" } } },
  },
  {
    name: "gmail_delete_social",
    description: "Delete all emails from Gmail Social category (tab). Moves them to Trash.",
    input_schema: { type: "object", properties: { max_emails: { type: "number", description: "Maximum number of emails to delete (default: 500)" } } },
  },
  {
    name: "gmail_delete_updates",
    description: "Delete all emails from Gmail Updates category (tab). Moves them to Trash.",
    input_schema: { type: "object", properties: { max_emails: { type: "number", description: "Maximum number of emails to delete (default: 500)" } } },
  },
  {
    name: "gmail_delete_by_query",
    description: "Delete Gmail emails matching a custom Gmail search query. Moves them to Trash.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Gmail search query" }, max_emails: { type: "number", description: "Maximum number of emails to delete (default: 500)" } }, required: ["query"] },
  },
  {
    name: "gmail_empty_trash",
    description: "Permanently empty the Gmail Trash folder.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "gmail_storage_info",
    description: "Get Gmail storage usage information.",
    input_schema: { type: "object", properties: {} },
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
    const query = categoryMap[name];
    const max = input.max_emails || 500;
    const messages = await searchMessages(gmail, query, max);
    if (messages.length === 0) return { message: `No emails found in ${name.replace("gmail_delete_", "")} category.` };
    const ids = messages.map((m) => m.id);
    const result = await trashMessages(gmail, ids);
    return { message: `✅ ${result.success} emails moved to Trash from ${name.replace("gmail_delete_", "")} category.`, success: result.success, failed: result.failed };
  }
  if (name === "gmail_delete_by_query") {
    const max = input.max_emails || 500;
    const messages = await searchMessages(gmail, input.query, max);
    if (messages.length === 0) return { message: `No emails found for query: "${input.query}"` };
    const ids = messages.map((m) => m.id);
    const result = await trashMessages(gmail, ids);
    return { message: `✅ ${result.success} emails moved to Trash matching: "${input.query}"`, success: result.success, failed: result.failed };
  }
  if (name === "gmail_empty_trash") {
    const messages = await searchMessages(gmail, "in:trash", 1000);
    if (messages.length === 0) return { message: "Trash is already empty." };
    await Promise.all(messages.map((m) => gmail.users.messages.delete({ userId: "me", id: m.id }).catch(() => {})));
    return { message: `🗑️ Permanently deleted ${messages.length} emails from Trash.` };
  }
  if (name === "gmail_storage_info") {
    const profile = await gmail.users.getProfile({ userId: "me" });
    return { email: profile.data.emailAddress, total_messages: profile.data.messagesTotal, total_threads: profile.data.threadsTotal };
  }
  throw new Error(`Unknown tool: ${name}`);
}

async function handleMCPRequest(body) {
  const { method, params, id } = body;
  if (method === "initialize") {
    return { jsonrpc: "2.0", id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "gmail-delete-mcp", version: "1.0.0" } } };
  }
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }
  if (method === "tools/call") {
    const { name, arguments: args } = params;
    try {
      const result = await handleTool(name, args || {});
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } };
    } catch (err) {
      return { jsonrpc: "2.0", id, error: { code: -32000, message: err.message } };
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };
  if (event.httpMethod === "GET") return { statusCode: 200, headers, body: JSON.stringify({ status: "Gmail MCP Server is running ✅" }) };
  if (event.httpMethod === "POST") {
    try {
      const body = JSON.parse(event.body || "{}");
      const response = await handleMCPRequest(body);
      return { statusCode: 200, headers, body: JSON.stringify(response) };
    } catch (err) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
  }
  return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
};
