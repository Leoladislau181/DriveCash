interface ServerlessRequest {
  method?: string;
}

interface ServerlessResponse {
  setHeader(name: string, value: string | string[]): unknown;
  status(code: number): {
    json(body: unknown): unknown;
  };
}

export default function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).json({ error: `Method ${req.method ?? "UNKNOWN"} Not Allowed` });
  }

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({ ok: true, service: "drivecash-api" });
}
