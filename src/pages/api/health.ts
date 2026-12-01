import type { NextApiRequest, NextApiResponse } from "next";
import { donationReadiness } from "@/server/donation-payments";

export default async function handler(request: NextApiRequest, response: NextApiResponse) {
  if (request.method !== "GET") return response.status(405).end();
  response.setHeader("Cache-Control", "no-store");
  try {
    return response.json({ ok: true, service: "mpt-donate", payment: await donationReadiness() });
  } catch {
    return response.status(503).json({ ok: false, service: "mpt-donate", payment: "unavailable" });
  }
}
