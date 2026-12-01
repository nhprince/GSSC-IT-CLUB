export function loader() {
  return Response.json(
    {
      status: "ok",
      service: "gssc-it-club-platform",
      phase: "foundation",
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
