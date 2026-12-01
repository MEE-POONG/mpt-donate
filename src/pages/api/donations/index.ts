import type { NextApiRequest, NextApiResponse } from "next";
import {
  donationId, minimumSatang, maximumSatang, paymentConfig, readDonation, startDonation,
} from "@/server/donation-payments";

export const config = { api: { bodyParser: { sizeLimit: "4kb" } } };

export default async function handler(request: NextApiRequest, response: NextApiResponse) {
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    return response.status(405).end();
  }

  try {
    const settings = paymentConfig();
    if (!settings) return response.status(503).json({ error: "ขณะนี้ยังไม่เปิดรับชำระเงิน" });
    if (request.method === "POST" && request.headers.origin !== settings.origin) {
      return response.status(403).json({ error: "กรุณาเริ่มรายการจากเว็บไซต์นี้" });
    }
    const id = request.method === "POST" ? request.body?.id : request.query.intent;
    if (typeof id !== "string" || !donationId.test(id)) {
      return response.status(400).json({ error: "เลขรายการไม่ถูกต้อง" });
    }
    if (request.method === "GET") {
      const result = await readDonation(settings, id);
      return result ? response.json(result) : response.status(404).json({ error: "ไม่พบรายการสนับสนุน" });
    }
    const amount = request.body?.amountSatang;
    if (!Number.isSafeInteger(amount) || amount < minimumSatang || amount > maximumSatang) {
      return response.status(422).json({ error: "ยอดสนับสนุนต้องอยู่ระหว่าง 10 ถึง 999,999.99 บาท" });
    }
    const result = await startDonation(settings, id, amount);
    return result ? response.json(result) : response.status(409).json({ error: "ยอดเงินไม่ตรงกับรายการเดิม" });
  } catch {
    return response.status(503).json({ error: "ติดต่อระบบชำระเงินไม่ได้ กรุณาลองอีกครั้ง" });
  }
}
