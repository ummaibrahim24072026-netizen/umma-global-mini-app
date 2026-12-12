const APP = new URL("https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/");
const PREFIXES = ["/functions/v1/umma-app", "/umma-app"];

Deno.serve((request: Request) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const url = new URL(request.url);
  const prefix = PREFIXES.find((value) => url.pathname === value || url.pathname.startsWith(value + "/"));
  if (!prefix) return new Response("Not found", { status: 404 });

  const path = url.pathname.slice(prefix.length).replace(/^\//, "");
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
  } catch {
    return new Response("Bad path", { status: 400 });
  }
  if (segments.some((part) => part.startsWith(".") || /[/\\]/.test(part))) {
    return new Response("Not found", { status: 404 });
  }

  const target = new URL(APP);
  target.pathname += path;
  target.search = url.search;
  return new Response(null, {
    status: 302,
    headers: { Location: target.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
});
