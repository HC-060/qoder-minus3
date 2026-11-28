const headers = { "Cache-Control": "no-store" };

Deno.serve((request) => {
  if (request.method !== "GET") {
    return Response.json(
      { ok: false, error: "method_not_allowed" },
      { status: 405, headers: { ...headers, Allow: "GET" } },
    );
  }

  const name = new URL(request.url).searchParams.get("name")?.trim() || "World";
  if (name.length > 80) {
    return Response.json(
      { ok: false, error: "invalid_name" },
      { status: 400, headers },
    );
  }

  return Response.json(
    { ok: true, hello: name, ts: new Date().toISOString() },
    { headers },
  );
});
