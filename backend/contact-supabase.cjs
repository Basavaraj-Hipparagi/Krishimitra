"use strict";

function openContactSupabase(projectUrl, secretKey) {
  const project = new URL(projectUrl);
  if (project.protocol !== "https:" || !/^[a-z0-9-]+\.supabase\.co$/.test(project.hostname) ||
      project.username || project.password || project.port || project.pathname !== "/" || project.search || project.hash ||
      !secretKey?.startsWith("sb_secret_")) {
    throw new Error("Invalid contact database configuration.");
  }
  const endpoint = new URL("/rest/v1/contact_submissions", project);

  async function request(method, params, body) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams(params);
    const response = await fetch(url, {
      method,
      headers: {
        apikey: secretKey,
        ...(body ? { "Content-Type": "application/json", Prefer: "return=representation" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(6500)
    });
    if (!response.ok) {
      const error = new Error("Contact database request failed.");
      error.code = "SUPABASE_HTTP_" + response.status;
      throw error;
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Invalid contact database response.");
    return rows;
  }

  return {
    async insert(name, message, submittedAt) {
      const [row] = await request("POST", { select: "id" }, { name, message, submitted_at: submittedAt });
      if (!Number.isSafeInteger(row?.id)) throw new Error("Missing saved feedback ID.");
      return row.id;
    },
    async list() {
      const result = [];
      let before;
      for (;;) {
        const rows = await request("GET", {
          select: "id,name,message,submitted_at",
          order: "id.desc",
          limit: "500",
          ...(before ? { id: "lt." + before } : {})
        });
        if (!rows.length) return result;
        const last = rows.at(-1).id;
        if (!Number.isSafeInteger(last) || last <= 0 || (before && last >= before)) throw new Error("Invalid feedback page.");
        result.push(...rows);
        before = last;
      }
    }
  };
}

module.exports = { openContactSupabase };
